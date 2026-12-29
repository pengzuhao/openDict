import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OpenDictDB } from '../../../src/db';
import {
  addDaysToLocalDate,
  applyReviewToWord,
  autoAddWrongWordToWordbook,
  buildChapterSummaries,
  buildTodayQueue,
  calculateNextSrs,
  createInitialSrs,
  formatLocalDate,
  getCompletedChapters,
  getLearnedChapters,
  markWordLearnedInChapter,
  recordWordbookReview,
  requeueForgottenWord,
  toggleWordbookMembership,
  undoAutoAddedWord,
} from '../../../src/core/srs';
import type { SrsState, WordEntry } from '../../../src/types';

function makeWordFixture(overrides: Partial<WordEntry> = {}): WordEntry {
  const frequency = overrides.frequency ?? (overrides.isHighFreq === false ? 'medium' : 'high');
  return {
    id: 'alleviate',
    word: 'alleviate',
    chapter: 1,
    orderInChapter: 1,
    letterStructure: 'al · le · vi · ate (al- + levis + -ate)',
    frequency,
    isHighFreq: frequency === 'high',
    topics: ['environment'],
    pos: ['vt.'],
    posMeanings: [{ pos: 'vt.', meaning: '缓解' }],
    phonetics: { uk: '/əˈliːvieɪt/', us: '/əˈliːvieɪt/' },
    collocations: [{ phrase: 'alleviate poverty', meaning: '缓解贫困' }],
    examples: [
      {
        sentence: 'Green corridors alleviate urban pollution.',
        translation: '绿色生态廊道缓解城市污染。',
      },
    ],
    derivatives: [{ word: 'alleviation', pos: 'n.', meaning: '缓解' }],
    aiExplanation: '高频及物动词，直接接宾语。',
    learnedInChapter: false,
    bookStatus: 'new',
    inWordbook: false,
    srs: createInitialSrs('2025-02-28'),
    source: 'builtin',
    publishedBy: 'builtin',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('SRS date helpers', () => {
  it('formats local calendar dates without UTC drift', () => {
    const d = new Date(2025, 0, 5, 23, 59, 0);
    expect(formatLocalDate(d)).toBe('2025-01-05');
  });

  it('handles leap years, month boundaries, and year rollovers accurately', () => {
    expect(addDaysToLocalDate('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDaysToLocalDate('2024-02-28', 2)).toBe('2024-03-01');
    expect(addDaysToLocalDate('2025-02-28', 1)).toBe('2025-03-01');
    expect(addDaysToLocalDate('2025-12-31', 1)).toBe('2026-01-01');
    expect(addDaysToLocalDate('2025-03-01', -1)).toBe('2025-02-28');
  });

  it('throws on malformed date strings', () => {
    expect(() => addDaysToLocalDate('2025/01/01', 1)).toThrow(/Invalid local date/);
  });
});

describe('SM-2 tuned scheduler', () => {
  const fixedNow = new Date(2025, 4, 10, 10, 0, 0); // 2025-05-10

  it('progresses intervals 3 -> 4 -> round(interval * EF) and caps at 90 days', () => {
    const srs: SrsState = createInitialSrs('2025-05-10');

    const firstFuzzy = calculateNextSrs(srs, 'fuzzy', fixedNow);
    expect(firstFuzzy.srs.intervalDays).toBe(1);
    expect(firstFuzzy.srs.dueDate).toBe('2025-05-11');

    const r1 = calculateNextSrs(srs, 'known', fixedNow);
    expect(r1.srs.reps).toBe(1);
    expect(r1.srs.intervalDays).toBe(3);
    expect(r1.srs.dueDate).toBe('2025-05-13');
    expect(r1.srs.easeFactor).toBe(2.55);

    const r2 = calculateNextSrs(r1.srs, 'known', fixedNow);
    expect(r2.srs.reps).toBe(2);
    expect(r2.srs.intervalDays).toBe(4);
    expect(r2.srs.dueDate).toBe('2025-05-14');
    expect(r2.srs.easeFactor).toBe(2.6);

    const r3 = calculateNextSrs(r2.srs, 'known', fixedNow);
    expect(r3.srs.reps).toBe(3);
    expect(r3.srs.intervalDays).toBe(10); // round(4 * 2.6) = 10
    expect(r3.srs.dueDate).toBe('2025-05-20');

    const capped = calculateNextSrs(
      { reps: 5, intervalDays: 60, easeFactor: 2.9, dueDate: '2025-05-10', lapses: 0 },
      'known',
      fixedNow,
    );
    expect(capped.srs.intervalDays).toBe(90);
  });

  it('enforces easeFactor bounds [1.3, 3.0]', () => {
    const low = calculateNextSrs(
      { reps: 2, intervalDays: 4, easeFactor: 1.35, dueDate: '2025-05-10', lapses: 3 },
      'forgot',
      fixedNow,
    );
    expect(low.srs.easeFactor).toBe(1.3);
    expect(low.srs.reps).toBe(0);
    expect(low.srs.lapses).toBe(4);
    expect(low.srs.intervalDays).toBe(0);
    expect(low.srs.dueDate).toBe('2025-05-10');
    expect(low.requeueInSession).toBe(true);
    expect(low.shouldAddToWordbook).toBe(true);

    const high = calculateNextSrs(
      { reps: 6, intervalDays: 20, easeFactor: 2.98, dueDate: '2025-05-10', lapses: 0 },
      'known',
      fixedNow,
    );
    expect(high.srs.easeFactor).toBe(3.0);
  });

  it('shortens fuzzy interval without resetting reps to zero', () => {
    const firstFuzzy = calculateNextSrs(createInitialSrs('2025-05-10'), 'fuzzy', fixedNow);
    expect(firstFuzzy.srs.reps).toBe(1);
    expect(firstFuzzy.srs.intervalDays).toBe(1);
    expect(firstFuzzy.shouldAddToWordbook).toBe(true);

    const matureFuzzy = calculateNextSrs(
      { reps: 4, intervalDays: 15, easeFactor: 2.5, dueDate: '2025-05-10', lapses: 0 },
      'fuzzy',
      fixedNow,
    );
    expect(matureFuzzy.srs.reps).toBe(4);
    expect(matureFuzzy.srs.intervalDays).toBe(9); // round(15 * 0.6)
    expect(matureFuzzy.srs.easeFactor).toBe(2.4);
  });

  it('preserves wordbook membership when a wordbook word is later rated known', () => {
    const forgotWord = makeWordFixture({ bookStatus: 'forgot', inWordbook: true });
    const { updated } = applyReviewToWord(forgotWord, 'known', fixedNow);
    expect(updated.bookStatus).toBe('known');
    expect(updated.inWordbook).toBe(true);
    expect(updated.learnedInChapter).toBe(true);
  });
});

describe('Two-stage learning & Wordbook secondary tagging', () => {
  let testDb: OpenDictDB;
  const fixedNow = new Date(2025, 4, 10, 12, 0, 0);

  beforeEach(() => {
    testDb = new OpenDictDB(`OpenDictSrs_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it('marks chapter learning progress without forcing forgot/fuzzy/known rating', async () => {
    const word = makeWordFixture({ id: 'mitigate', word: 'mitigate' });
    await testDb.words.put(word);

    const learned = await markWordLearnedInChapter('mitigate', true, testDb, fixedNow);
    expect(learned?.learnedInChapter).toBe(true);
    expect(learned?.bookStatus).toBe('new');
    expect(learned?.inWordbook).toBe(false);

    const stored = await testDb.words.get('mitigate');
    expect(stored?.learnedInChapter).toBe(true);
    expect(stored?.bookStatus).toBe('new');
  });

  it('adds/removes words in Wordbook and applies secondary forgot/fuzzy/known tags', async () => {
    const word = makeWordFixture({ id: 'comply', word: 'comply', learnedInChapter: true });
    await testDb.words.put(word);

    const added = await toggleWordbookMembership('comply', true, testDb, fixedNow);
    expect(added?.inWordbook).toBe(true);
    expect(added?.bookStatus).toBe('new');
    expect(added?.srs.dueDate).toBe('2025-05-10');

    const reviewedFuzzy = await recordWordbookReview('comply', 'fuzzy', testDb, fixedNow);
    expect(reviewedFuzzy?.inWordbook).toBe(true);
    expect(reviewedFuzzy?.bookStatus).toBe('fuzzy');
    expect(reviewedFuzzy?.srs.intervalDays).toBe(1);

    const reviewedKnown = await recordWordbookReview('comply', 'known', testDb, fixedNow);
    expect(reviewedKnown?.inWordbook).toBe(true);
    expect(reviewedKnown?.bookStatus).toBe('known');
    expect(reviewedKnown?.srs.intervalDays).toBe(4);

    const removed = await toggleWordbookMembership('comply', false, testDb, fixedNow);
    expect(removed?.inWordbook).toBe(false);
    expect(removed?.bookStatus).toBe('new');
  });

  it('resets forgot/fuzzy bookStatus to new when removing a word from Wordbook so stale tags never linger', async () => {
    const forgotWord = makeWordFixture({
      id: 'deteriorate',
      word: 'deteriorate',
      learnedInChapter: true,
      inWordbook: true,
      bookStatus: 'forgot',
      srs: { reps: 0, intervalDays: 0, easeFactor: 2.3, dueDate: '2025-05-10', lapses: 2 },
    });
    const fuzzyWord = makeWordFixture({
      id: 'exacerbate',
      word: 'exacerbate',
      learnedInChapter: true,
      inWordbook: true,
      bookStatus: 'fuzzy',
      srs: { reps: 1, intervalDays: 1, easeFactor: 2.4, dueDate: '2025-05-10', lapses: 0 },
    });
    await testDb.words.bulkPut([forgotWord, fuzzyWord]);

    const removedForgot = await toggleWordbookMembership('deteriorate', false, testDb, fixedNow);
    const removedFuzzy = await toggleWordbookMembership('exacerbate', false, testDb, fixedNow);

    expect(removedForgot?.inWordbook).toBe(false);
    expect(removedForgot?.bookStatus).toBe('new');
    expect(removedFuzzy?.inWordbook).toBe(false);
    expect(removedFuzzy?.bookStatus).toBe('new');

    const summaries = buildChapterSummaries([removedForgot!, removedFuzzy!], '2025-05-10');
    expect(summaries[0].forgotCount).toBe(0);
    expect(summaries[0].fuzzyCount).toBe(0);
    expect(summaries[0].dueCount).toBe(0);
    expect(summaries[0].wordbookCount).toBe(0);
  });

  it('counts learnedInChapter toward chapter completion and returns learned chapters', () => {
    const words: WordEntry[] = [
      makeWordFixture({ id: 'c1w1', chapter: 1, learnedInChapter: true, bookStatus: 'new' }),
      makeWordFixture({ id: 'c1w2', chapter: 1, learnedInChapter: true, bookStatus: 'new', inWordbook: true }),
      makeWordFixture({ id: 'c2w1', chapter: 2, learnedInChapter: true, bookStatus: 'new' }),
      makeWordFixture({ id: 'c2w2', chapter: 2, learnedInChapter: false, bookStatus: 'new' }),
      makeWordFixture({ id: 'c3w1', chapter: 3, learnedInChapter: false, bookStatus: 'new' }),
    ];

    const summaries = buildChapterSummaries(words, '2025-05-10');
    expect(summaries[0]).toMatchObject({
      chapter: 1,
      total: 2,
      learnedCount: 2,
      wordbookCount: 1,
      newCount: 0,
      isCompleted: true,
    });
    expect(summaries[1]).toMatchObject({
      chapter: 2,
      total: 2,
      learnedCount: 1,
      newCount: 1,
      isCompleted: false,
    });

    expect(getLearnedChapters(words)).toEqual([1, 2]);
    expect(getCompletedChapters(words)).toEqual([1]);
  });

  it('auto-adds wrong quiz answers, preserves existing Wordbook SRS, and safely undoes only new additions', async () => {
    const freshWord = makeWordFixture({
      id: 'scarce',
      word: 'scarce',
      inWordbook: false,
      bookStatus: 'new',
    });
    const existingSrs: SrsState = {
      reps: 3,
      intervalDays: 10,
      easeFactor: 2.6,
      dueDate: '2025-05-20',
      lapses: 1,
    };
    const existingWord = makeWordFixture({
      id: 'resilient',
      word: 'resilient',
      inWordbook: true,
      bookStatus: 'known',
      srs: existingSrs,
    });
    await testDb.words.bulkPut([freshWord, existingWord]);

    // 1. Fresh word is auto-added immediately and flagged addedNow=true
    const addedRes = await autoAddWrongWordToWordbook('scarce', testDb, fixedNow);
    expect(addedRes.addedNow).toBe(true);
    expect(addedRes.alreadyInWordbook).toBe(false);
    const storedFresh = await testDb.words.get('scarce');
    expect(storedFresh?.inWordbook).toBe(true);
    expect(storedFresh?.srs.dueDate).toBe('2025-05-10');

    // 2. Pre-existing Wordbook word keeps its exact SRS scheduling & bookStatus untouched
    const existingRes = await autoAddWrongWordToWordbook('resilient', testDb, fixedNow);
    expect(existingRes.addedNow).toBe(false);
    expect(existingRes.alreadyInWordbook).toBe(true);
    const storedExisting = await testDb.words.get('resilient');
    expect(storedExisting?.inWordbook).toBe(true);
    expect(storedExisting?.bookStatus).toBe('known');
    expect(storedExisting?.srs).toEqual(existingSrs);

    // 3. Undo with addedNow=false MUST NOT remove a pre-existing Wordbook entry
    await undoAutoAddedWord('resilient', existingRes.addedNow, testDb, fixedNow);
    const afterBlockedUndo = await testDb.words.get('resilient');
    expect(afterBlockedUndo?.inWordbook).toBe(true);
    expect(afterBlockedUndo?.bookStatus).toBe('known');
    expect(afterBlockedUndo?.srs).toEqual(existingSrs);

    // 4. Undo with addedNow=true removes the newly auto-added word cleanly
    await undoAutoAddedWord('scarce', addedRes.addedNow, testDb, fixedNow);
    const afterValidUndo = await testDb.words.get('scarce');
    expect(afterValidUndo?.inWordbook).toBe(false);
    expect(afterValidUndo?.bookStatus).toBe('new');
  });
});

describe('Today queue, tail requeue & chapter summaries', () => {
  it('prioritizes due reviews (forgot > fuzzy > overdue > highFreq) before new chapter words', () => {
    const words: WordEntry[] = [
      makeWordFixture({
        id: 'new-ch1',
        word: 'newch1',
        chapter: 1,
        orderInChapter: 2,
        bookStatus: 'new',
      }),
      makeWordFixture({
        id: 'due-known-old',
        word: 'dueknown',
        chapter: 1,
        orderInChapter: 1,
        bookStatus: 'known',
        srs: { reps: 2, intervalDays: 4, easeFactor: 2.5, dueDate: '2025-05-08', lapses: 0 },
      }),
      makeWordFixture({
        id: 'due-fuzzy',
        word: 'duefuzzy',
        chapter: 2,
        orderInChapter: 1,
        bookStatus: 'fuzzy',
        srs: { reps: 1, intervalDays: 1, easeFactor: 2.4, dueDate: '2025-05-10', lapses: 0 },
      }),
      makeWordFixture({
        id: 'due-forgot',
        word: 'dueforgot',
        chapter: 2,
        orderInChapter: 2,
        bookStatus: 'forgot',
        srs: { reps: 0, intervalDays: 0, easeFactor: 2.3, dueDate: '2025-05-10', lapses: 2 },
      }),
      makeWordFixture({
        id: 'future-known',
        word: 'futureknown',
        chapter: 1,
        orderInChapter: 3,
        bookStatus: 'known',
        srs: { reps: 3, intervalDays: 10, easeFactor: 2.6, dueDate: '2025-05-20', lapses: 0 },
      }),
    ];

    const result = buildTodayQueue(words, { today: '2025-05-10', dailyNewLimit: 20 });
    expect(result.dueQueue.map((w) => w.id)).toEqual([
      'due-forgot',
      'due-fuzzy',
      'due-known-old',
    ]);
    expect(result.activeChapter).toBe(1);
    expect(result.newChapterQueue.map((w) => w.id)).toEqual(['new-ch1']);
    expect(result.combinedQueue.map((w) => w.id)).toEqual([
      'due-forgot',
      'due-fuzzy',
      'due-known-old',
      'new-ch1',
    ]);
  });

  it('requeues a forgotten word once at the tail of the active session', () => {
    const q = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    const next = requeueForgottenWord(q, 0, q[0]);
    expect(next.map((x) => x.id)).toEqual(['a', 'b', 'c', 'a']);

    // Avoid duplicating if already pending later in queue
    const nextAgain = requeueForgottenWord(next, 0, next[0]);
    expect(nextAgain.map((x) => x.id)).toEqual(['a', 'b', 'c', 'a']);
  });

  it('computes accurate chapter summaries', () => {
    const words: WordEntry[] = [
      makeWordFixture({
        id: 'w1',
        chapter: 1,
        bookStatus: 'known',
        srs: { reps: 2, intervalDays: 4, easeFactor: 2.5, dueDate: '2025-06-01', lapses: 0 },
      }),
      makeWordFixture({
        id: 'w2',
        chapter: 1,
        bookStatus: 'forgot',
        srs: { reps: 0, intervalDays: 0, easeFactor: 2.3, dueDate: '2025-05-10', lapses: 1 },
      }),
      makeWordFixture({ id: 'w3', chapter: 2, bookStatus: 'new', isHighFreq: false }),
    ];

    const summaries = buildChapterSummaries(words, '2025-05-10');
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toMatchObject({
      chapter: 1,
      total: 2,
      learnedCount: 2,
      knownCount: 1,
      forgotCount: 1,
      dueCount: 1,
      masteryPercent: 50,
      isCompleted: true,
    });
    expect(summaries[1]).toMatchObject({
      chapter: 2,
      total: 1,
      learnedCount: 0,
      newCount: 1,
      isCompleted: false,
    });
  });
});
