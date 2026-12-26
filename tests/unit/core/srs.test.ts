import { describe, expect, it } from 'vitest';
import {
  addDaysToLocalDate,
  applyReviewToWord,
  buildChapterSummaries,
  buildTodayQueue,
  calculateNextSrs,
  createInitialSrs,
  formatLocalDate,
  requeueForgottenWord,
} from '../../../src/core/srs';
import type { SrsState, WordEntry } from '../../../src/types';

function makeWordFixture(overrides: Partial<WordEntry> = {}): WordEntry {
  return {
    id: 'alleviate',
    word: 'alleviate',
    chapter: 1,
    orderInChapter: 1,
    isHighFreq: true,
    topics: ['environment'],
    pos: ['vt.'],
    posMeanings: [{ pos: 'vt.', meaning: '缓解' }],
    phonetics: { uk: '/əˈliːvieɪt/', us: '/əˈliːvieɪt/' },
    bookStatus: 'new',
    inWordbook: false,
    srs: createInitialSrs('2025-02-28'),
    source: 'builtin',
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

  it('progresses intervals 1 -> 4 -> round(interval * EF) and caps at 90 days', () => {
    let srs: SrsState = createInitialSrs('2025-05-10');

    const r1 = calculateNextSrs(srs, 'known', fixedNow);
    expect(r1.srs.reps).toBe(1);
    expect(r1.srs.intervalDays).toBe(1);
    expect(r1.srs.dueDate).toBe('2025-05-11');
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
      makeWordFixture({ id: 'w1', chapter: 1, bookStatus: 'known', srs: { reps: 2, intervalDays: 4, easeFactor: 2.5, dueDate: '2025-06-01', lapses: 0 } }),
      makeWordFixture({ id: 'w2', chapter: 1, bookStatus: 'forgot', srs: { reps: 0, intervalDays: 0, easeFactor: 2.3, dueDate: '2025-05-10', lapses: 1 } }),
      makeWordFixture({ id: 'w3', chapter: 2, bookStatus: 'new', isHighFreq: false }),
    ];

    const summaries = buildChapterSummaries(words, '2025-05-10');
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toMatchObject({
      chapter: 1,
      total: 2,
      knownCount: 1,
      forgotCount: 1,
      dueCount: 1,
      masteryPercent: 50,
      isCompleted: true,
    });
    expect(summaries[1]).toMatchObject({
      chapter: 2,
      total: 1,
      newCount: 1,
      isCompleted: false,
    });
  });
});
