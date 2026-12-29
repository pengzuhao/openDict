import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listCheckPlans, OpenDictDB } from '../../../src/db';
import { AiClientError } from '../../../src/core/aiClient';
import {
  buildDistractorMeanings,
  buildLocalCheckPlan,
  CHECK_QUESTION_TYPE_LABELS,
  generateCheckPlan,
  resetCheckPlanProgress,
  updateCheckPlanItemResult,
} from '../../../src/core/checkPlanEngine';
import type { AiProviderConfig, WordEntry } from '../../../src/types';

const VALID_AI_CONFIG: AiProviderConfig = {
  provider: 'openai_compatible',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-test-checkplan-key',
  model: 'gpt-4o-mini',
  label: 'OpenAI',
  timeoutMs: 5000,
};

const EMPTY_AI_CONFIG: AiProviderConfig = {
  provider: 'openai_compatible',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  timeoutMs: 5000,
};

const OLLAMA_CONFIG: AiProviderConfig = {
  provider: 'ollama',
  baseUrl: 'http://localhost:11434',
  apiKey: '',
  model: 'qwen2.5:7b',
  timeoutMs: 5000,
};

function makeWord(
  overrides: Partial<WordEntry> & Pick<WordEntry, 'id' | 'word'>,
): WordEntry {
  const freq = overrides.frequency ?? 'medium';
  return {
    chapter: 1,
    orderInChapter: 1,
    letterStructure: overrides.word,
    phonetics: { uk: '/test/', us: '/test/' },
    pos: ['vt.'],
    posMeanings: [{ pos: 'vt.', meaning: `${overrides.word} 的中文释义` }],
    frequency: freq,
    isHighFreq: freq === 'high',
    topics: ['environment'],
    collocations: [],
    examples: [],
    derivatives: [],
    learnedInChapter: false,
    inWordbook: false,
    bookStatus: 'new',
    srs: {
      reps: 0,
      intervalDays: 0,
      easeFactor: 2.5,
      dueDate: '2026-01-01',
      lapses: 0,
    },
    source: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function mockOpenAiPayload(payload: unknown): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify(payload) } }],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

let testDb: OpenDictDB;

beforeEach(async () => {
  testDb = new OpenDictDB(`OpenDictCheckPlanTest_${Math.random().toString(36).slice(2)}`);
  await testDb.open();
});

afterEach(async () => {
  vi.restoreAllMocks();
  testDb.close();
  await testDb.delete();
});

describe('buildLocalCheckPlan', () => {
  it('strictly prioritizes wordbook forgot > fuzzy > known/new > learnedInChapter and covers all 3 question modes', () => {
    const words: WordEntry[] = [
      makeWord({
        id: 'unlearned-word',
        word: 'unlearned',
        chapter: 2,
        learnedInChapter: false,
        inWordbook: false,
      }),
      makeWord({
        id: 'learned-word',
        word: 'conserve',
        chapter: 1,
        orderInChapter: 5,
        learnedInChapter: true,
        inWordbook: false,
      }),
      makeWord({
        id: 'wb-known',
        word: 'sustainable',
        chapter: 1,
        orderInChapter: 4,
        learnedInChapter: true,
        inWordbook: true,
        bookStatus: 'known',
      }),
      makeWord({
        id: 'wb-new',
        word: 'habitat',
        chapter: 1,
        orderInChapter: 6,
        learnedInChapter: true,
        inWordbook: true,
        bookStatus: 'new',
      }),
      makeWord({
        id: 'wb-fuzzy',
        word: 'erode',
        chapter: 1,
        orderInChapter: 3,
        learnedInChapter: true,
        inWordbook: true,
        bookStatus: 'fuzzy',
      }),
      makeWord({
        id: 'wb-forgot-1',
        word: 'alleviate',
        chapter: 1,
        orderInChapter: 1,
        learnedInChapter: true,
        inWordbook: true,
        bookStatus: 'forgot',
        srs: { reps: 1, intervalDays: 1, easeFactor: 2.1, dueDate: '2026-01-01', lapses: 3 },
      }),
      makeWord({
        id: 'wb-forgot-2',
        word: 'mitigate',
        chapter: 1,
        orderInChapter: 2,
        learnedInChapter: true,
        inWordbook: true,
        bookStatus: 'forgot',
        srs: { reps: 1, intervalDays: 1, easeFactor: 2.3, dueDate: '2026-01-01', lapses: 1 },
      }),
    ];

    const plan = buildLocalCheckPlan(words, 12);

    expect(plan.origin).toBe('local');
    // Unlearned word outside wordbook must NOT be included when learned/wordbook words exist
    expect(plan.items.map((i) => i.wordId)).toEqual([
      'wb-forgot-1',
      'wb-forgot-2',
      'wb-fuzzy',
      'wb-known',
      'wb-new',
      'learned-word',
    ]);

    // Verify exact priority and reason strings for each tier
    expect(plan.items[0]).toMatchObject({
      priority: 'high',
      reason: '生词本标记「忘记」，高优先抽查',
    });
    expect(plan.items[2]).toMatchObject({
      priority: 'high',
      reason: '生词本标记「模糊」，巩固防遗忘',
    });
    expect(plan.items[3]).toMatchObject({
      priority: 'medium',
      reason: '生词本复习抽查',
    });
    expect(plan.items[5]).toMatchObject({
      priority: 'normal',
      reason: '已学章节回溯抽查',
    });

    // Verify all 3 V1 question types are evenly balanced
    const types = plan.items.map((i) => i.type);
    expect(types).toEqual([
      'audio_spelling',
      'en_to_meaning',
      'meaning_to_spelling',
      'audio_spelling',
      'en_to_meaning',
      'meaning_to_spelling',
    ]);
  });

  it('falls back to first-chapter demo words when user has not learned any words yet', () => {
    const words = [
      makeWord({ id: 'ch2-a', word: 'algorithm', chapter: 2, orderInChapter: 1 }),
      makeWord({ id: 'ch1-a', word: 'alleviate', chapter: 1, orderInChapter: 1 }),
      makeWord({ id: 'ch1-b', word: 'mitigate', chapter: 1, orderInChapter: 2 }),
      makeWord({ id: 'ch1-c', word: 'curb', chapter: 1, orderInChapter: 3 }),
    ];

    const plan = buildLocalCheckPlan(words, 6);
    expect(plan.items).toHaveLength(3);
    expect(plan.items.every((item) => item.reason === '体验抽查示例')).toBe(true);
    expect(plan.items.map((item) => item.wordId)).toEqual(['ch1-a', 'ch1-b', 'ch1-c']);
    expect(new Set(plan.items.map((item) => item.type))).toEqual(
      new Set(['audio_spelling', 'en_to_meaning', 'meaning_to_spelling']),
    );
  });

  it('respects maxItems and handles empty vocabulary without crashing', () => {
    const words = Array.from({ length: 10 }, (_, idx) =>
      makeWord({
        id: `w-${idx}`,
        word: `word${idx}`,
        orderInChapter: idx + 1,
        learnedInChapter: true,
      }),
    );

    expect(buildLocalCheckPlan(words, 3).items).toHaveLength(3);
    expect(buildLocalCheckPlan([], 6).items).toEqual([]);
  });

  it('uses unified quiz mode labels across labels map and plan summary', () => {
    expect(CHECK_QUESTION_TYPE_LABELS).toEqual({
      audio_spelling: '听音拼写',
      en_to_meaning: '看英释义',
      meaning_to_spelling: '看义拼写',
    });

    const plan = buildLocalCheckPlan([
      makeWord({ id: 'w1', word: 'alleviate', learnedInChapter: true }),
    ]);
    expect(plan.summary).toContain('听音拼写');
    expect(plan.summary).toContain('看英释义');
    expect(plan.summary).toContain('看义拼写');
    expect(plan.summary).not.toContain('听发音拼写');
    expect(plan.summary).not.toContain('看英语复习语义');
    expect(plan.summary).not.toContain('看语义拼写');
    expect(plan.summary).not.toContain('看英复义');
  });
});

describe('generateCheckPlan & persistence', () => {
  const POOL = [
    makeWord({
      id: 'alleviate',
      word: 'alleviate',
      inWordbook: true,
      bookStatus: 'forgot',
      learnedInChapter: true,
    }),
    makeWord({
      id: 'erode',
      word: 'erode',
      inWordbook: true,
      bookStatus: 'fuzzy',
      learnedInChapter: true,
    }),
    makeWord({
      id: 'conserve',
      word: 'conserve',
      inWordbook: false,
      learnedInChapter: true,
    }),
  ];

  it('generates and persists a local plan when preferAi is false or AI is unconfigured', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const localPlan = await generateCheckPlan(POOL, VALID_AI_CONFIG, {
      preferAi: false,
      database: testDb,
    });
    expect(localPlan.origin).toBe('local');
    expect(fetchSpy).not.toHaveBeenCalled();

    const fallbackPlan = await generateCheckPlan(POOL, EMPTY_AI_CONFIG, {
      preferAi: true,
      database: testDb,
    });
    expect(fallbackPlan.origin).toBe('local');
    expect(fetchSpy).not.toHaveBeenCalled();

    const persisted = await listCheckPlans(testDb);
    expect(persisted).toHaveLength(2);
  });

  it('throws MISSING_CONFIG when requireAi is true and API key is missing', async () => {
    await expect(
      generateCheckPlan(POOL, EMPTY_AI_CONFIG, {
        preferAi: true,
        requireAi: true,
        database: testDb,
      }),
    ).rejects.toMatchObject({ code: 'MISSING_CONFIG' });
  });

  it('calls BYOK AI when preferAi is true with valid config (or Ollama), validates wordIds, and persists plan', async () => {
    const aiPayload = {
      title: '薄弱词精准攻坚抽查计划',
      summary: '优先抽查生词本中忘记与模糊词条，覆盖听写、辨义、拼写三种题型。',
      items: [
        {
          wordId: 'alleviate',
          type: 'audio_spelling',
          reason: '生词本忘记词，强化听音拼写',
          priority: 'high',
        },
        {
          wordId: 'erode',
          type: 'en_to_meaning',
          reason: '生词本模糊词，巩固词义辨析',
          priority: 'high',
        },
        {
          wordId: 'conserve',
          type: 'meaning_to_spelling',
          reason: '已学章节回溯拼写巩固',
          priority: 'normal',
        },
      ],
    };

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockOpenAiPayload(aiPayload))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ message: { content: JSON.stringify(aiPayload) } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const aiPlan = await generateCheckPlan(POOL, VALID_AI_CONFIG, {
      preferAi: true,
      maxItems: 6,
      database: testDb,
    });
    expect(aiPlan.origin).toBe('ai');
    expect(aiPlan.title).toBe('薄弱词精准攻坚抽查计划');
    expect(aiPlan.items.map((i) => [i.wordId, i.type])).toEqual([
      ['alleviate', 'audio_spelling'],
      ['erode', 'en_to_meaning'],
      ['conserve', 'meaning_to_spelling'],
    ]);

    // Also works with key-less Ollama
    const ollamaPlan = await generateCheckPlan(POOL, OLLAMA_CONFIG, {
      preferAi: true,
      database: testDb,
    });
    expect(ollamaPlan.origin).toBe('ai');
    expect(ollamaPlan.providerLabel).toContain('Ollama');
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const savedPlans = await listCheckPlans(testDb);
    expect(savedPlans).toHaveLength(2);
  });

  it('normalizes AI-returned wordId casing/spacing against existing vocabulary', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockOpenAiPayload({
        title: '大小写容错抽查',
        summary: '验证 wordId 规范化匹配。',
        items: [
          {
            wordId: 'Alleviate',
            type: 'audio_spelling',
            reason: '忘记词优先',
            priority: 'high',
          },
        ],
      }),
    );

    const plan = await generateCheckPlan(POOL, VALID_AI_CONFIG, {
      preferAi: true,
      database: testDb,
    });
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]?.wordId).toBe('alleviate');
  });

  it('throws honest AiClientError on HTTP 401 or hallucinated wordId without persisting broken plan', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 401 }),
    );

    await expect(
      generateCheckPlan(POOL, VALID_AI_CONFIG, { preferAi: true, database: testDb }),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AiClientError && err.code === 'AUTH_ERROR' && err.status === 401,
    );

    // Hallucinated wordId not in vocabulary
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockOpenAiPayload({
        title: 'Bad Plan',
        summary: 'Contains non-existent wordId',
        items: [
          {
            wordId: 'non-existent-word-id',
            type: 'audio_spelling',
            reason: 'Hallucinated',
            priority: 'high',
          },
        ],
      }),
    );

    await expect(
      generateCheckPlan(POOL, VALID_AI_CONFIG, { preferAi: true, database: testDb }),
    ).rejects.toMatchObject({ code: 'SCHEMA_MISMATCH' });

    // Invalid question type
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockOpenAiPayload({
        title: 'Bad Type Plan',
        summary: 'Unsupported question type',
        items: [
          {
            wordId: 'alleviate',
            type: 'multiple_choice_invalid',
            reason: 'Bad type',
            priority: 'high',
          },
        ],
      }),
    );

    await expect(
      generateCheckPlan(POOL, VALID_AI_CONFIG, { preferAi: true, database: testDb }),
    ).rejects.toMatchObject({ code: 'SCHEMA_MISMATCH' });

    expect(await listCheckPlans(testDb)).toHaveLength(0);
  });
});

describe('buildDistractorMeanings', () => {
  it('returns distinct plausible Chinese meanings excluding the target word meaning and placeholders', () => {
    const target = makeWord({
      id: 'alleviate',
      word: 'alleviate',
      chapter: 1,
      pos: ['vt.'],
      posMeanings: [{ pos: 'vt.', meaning: '缓解，减轻' }],
    });

    const allWords: WordEntry[] = [
      target,
      makeWord({
        id: 'mitigate',
        word: 'mitigate',
        chapter: 1,
        pos: ['vt.'],
        posMeanings: [{ pos: 'vt.', meaning: '缓解，减轻' }], // duplicate meaning as target -> must skip
      }),
      makeWord({
        id: 'curb',
        word: 'curb',
        chapter: 1,
        pos: ['vt.'],
        posMeanings: [{ pos: 'vt.', meaning: '抑制，控制' }],
      }),
      makeWord({
        id: 'deplete',
        word: 'deplete',
        chapter: 1,
        pos: ['vt.'],
        posMeanings: [{ pos: 'vt.', meaning: '耗尽，枯竭' }],
      }),
      makeWord({
        id: 'conserve',
        word: 'conserve',
        chapter: 1,
        pos: ['vt.'],
        posMeanings: [{ pos: 'vt.', meaning: '保护，节约' }],
      }),
      makeWord({
        id: 'rough-draft',
        word: 'rough',
        chapter: 1,
        pos: ['vt.'],
        posMeanings: [{ pos: 'vt.', meaning: '待补全中文释义' }], // placeholder -> must skip
      }),
      makeWord({
        id: 'algorithm',
        word: 'algorithm',
        chapter: 2,
        pos: ['n.'],
        topics: ['technology'],
        posMeanings: [{ pos: 'n.', meaning: '算法' }],
      }),
    ];

    const distractors = buildDistractorMeanings(target, allWords, 3);
    expect(distractors).toHaveLength(3);
    expect(new Set(distractors).size).toBe(3);
    expect(distractors).not.toContain('缓解，减轻');
    expect(distractors).not.toContain('待补全中文释义');
    // Same POS + same chapter words should be prioritized over Ch.2 noun
    expect(new Set(distractors)).toEqual(new Set(['抑制，控制', '耗尽，枯竭', '保护，节约']));
  });

  it('safely handles tiny vocabularies (< 4 words) without infinite loops or duplicating target meanings', () => {
    const target = makeWord({
      id: 'alleviate',
      word: 'alleviate',
      posMeanings: [
        { pos: 'vt.', meaning: '缓解，减轻' },
        { pos: 'vt.', meaning: '缓和' },
      ],
    });
    const other1 = makeWord({
      id: 'curb',
      word: 'curb',
      posMeanings: [{ pos: 'vt.', meaning: '抑制，控制' }],
    });
    const otherSameAsSecondary = makeWord({
      id: 'ease',
      word: 'ease',
      posMeanings: [{ pos: 'vt.', meaning: '缓和' }],
    });
    const other2 = makeWord({
      id: 'deplete',
      word: 'deplete',
      posMeanings: [{ pos: 'vt.', meaning: '耗尽，枯竭' }],
    });

    expect(buildDistractorMeanings(target, [], 3)).toEqual([]);
    expect(buildDistractorMeanings(target, [target], 3)).toEqual([]);
    expect(buildDistractorMeanings(target, [target, other1], 3)).toEqual(['抑制，控制']);
    expect(buildDistractorMeanings(target, [target, other1, otherSameAsSecondary], 3)).toEqual([
      '抑制，控制',
    ]);
    const twoDistractors = buildDistractorMeanings(target, [target, other1, other2], 3);
    expect(twoDistractors).toHaveLength(2);
    expect(new Set(twoDistractors)).toEqual(new Set(['抑制，控制', '耗尽，枯竭']));
  });
});

describe('updateCheckPlanItemResult & resetCheckPlanProgress', () => {
  it('persists per-item completion and accuracy, and marks completedAt once all items finish', async () => {
    const words = [
      makeWord({ id: 'w1', word: 'alleviate', inWordbook: true, bookStatus: 'forgot' }),
      makeWord({ id: 'w2', word: 'curb', inWordbook: true, bookStatus: 'fuzzy' }),
    ];

    const plan = await generateCheckPlan(words, EMPTY_AI_CONFIG, { database: testDb });
    expect(plan.completedAt).toBeUndefined();

    const afterFirst = await updateCheckPlanItemResult(
      plan.id,
      plan.items[0]!.id,
      true,
      testDb,
    );
    expect(afterFirst?.items[0]).toMatchObject({ completed: true, isCorrect: true });
    expect(afterFirst?.items[1]?.completed).toBe(false);
    expect(afterFirst?.completedAt).toBeUndefined();

    const afterSecond = await updateCheckPlanItemResult(
      plan.id,
      plan.items[1]!.id,
      false,
      testDb,
    );
    expect(afterSecond?.items[1]).toMatchObject({ completed: true, isCorrect: false });
    expect(afterSecond?.completedAt).toBeTruthy();

    // Verify persisted state in IndexedDB
    const persisted = await testDb.checkPlans.get(plan.id);
    expect(persisted?.completedAt).toBe(afterSecond?.completedAt);
    expect(persisted?.items.map((i) => i.isCorrect)).toEqual([true, false]);

    // Missing planId returns undefined cleanly
    expect(
      await updateCheckPlanItemResult('plan:missing', 'item:0', true, testDb),
    ).toBeUndefined();
  });

  it('resetCheckPlanProgress clears completed, isCorrect, and completedAt cleanly in IndexedDB for rerun', async () => {
    const words = [
      makeWord({ id: 'w1', word: 'alleviate', inWordbook: true, bookStatus: 'forgot' }),
      makeWord({ id: 'w2', word: 'curb', inWordbook: true, bookStatus: 'fuzzy' }),
    ];

    const plan = await generateCheckPlan(words, EMPTY_AI_CONFIG, { database: testDb });
    await updateCheckPlanItemResult(plan.id, plan.items[0]!.id, true, testDb);
    const completed = await updateCheckPlanItemResult(plan.id, plan.items[1]!.id, false, testDb);
    expect(completed?.completedAt).toBeTruthy();

    const reset = await resetCheckPlanProgress(plan.id, testDb);
    expect(reset).toBeDefined();
    expect(reset?.completedAt).toBeUndefined();
    expect(reset?.items).toHaveLength(2);
    for (const item of reset!.items) {
      expect(item.completed).toBe(false);
      expect(item.isCorrect).toBeUndefined();
    }

    // Verify persisted clean state in IndexedDB
    const persisted = await testDb.checkPlans.get(plan.id);
    expect(persisted?.completedAt).toBeUndefined();
    expect(persisted?.items.every((i) => i.completed === false && i.isCorrect === undefined)).toBe(
      true,
    );

    // Rerunning produces completely fresh scores without mixing prior run
    const rerunFirst = await updateCheckPlanItemResult(plan.id, plan.items[0]!.id, false, testDb);
    expect(rerunFirst?.items[0]).toMatchObject({ completed: true, isCorrect: false });
    expect(rerunFirst?.items[1]?.completed).toBe(false);
    expect(rerunFirst?.items[1]?.isCorrect).toBeUndefined();
    expect(rerunFirst?.completedAt).toBeUndefined();

    // Missing planId returns undefined safely
    expect(await resetCheckPlanProgress('plan:does-not-exist', testDb)).toBeUndefined();
  });
});
