import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenDictDB } from '../../../src/db';
import { AiClientError } from '../../../src/core/aiClient';
import {
  generateChapterStory,
  generateWordAnalysis,
  generateWordParaphrase,
  getActiveAiArtifact,
  listAiArtifactVersions,
  setActiveAiVersion,
  toggleAiVersionLock,
} from '../../../src/core/aiCacheService';
import type {
  AiProviderConfig,
  StoryPassagePayload,
  WordAnalysisPayload,
  WordEntry,
  WordParaphrasePayload,
} from '../../../src/types';

const TEST_CONFIG: AiProviderConfig = {
  provider: 'openai_compatible',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-test-cache-key',
  model: 'gpt-4o-mini',
  label: 'OpenAI',
  timeoutMs: 5000,
};

const SAMPLE_WORD: WordEntry = {
  id: 'alleviate',
  word: 'alleviate',
  chapter: 1,
  orderInChapter: 1,
  isHighFreq: true,
  topics: ['environment', 'government'],
  pos: ['vt.'],
  posMeanings: [
    {
      pos: 'vt.',
      meaning: '缓解，减轻（痛苦、贫困、压力等）',
      englishDef: 'to make something bad such as pain or problems less severe',
      pattern: 'vt. + pain / poverty / congestion',
    },
  ],
  phonetics: { uk: '/əˈliːvieɪt/', us: '/əˈliːvieɪt/' },
  bookStatus: 'new',
  inWordbook: false,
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
};

const SECOND_WORD: WordEntry = {
  ...SAMPLE_WORD,
  id: 'emission',
  word: 'emission',
  orderInChapter: 2,
  pos: ['n.'],
  posMeanings: [{ pos: 'n.', meaning: '排放物；散发' }],
};

function makeAnalysisPayload(tag: string): WordAnalysisPayload {
  return {
    word: 'alleviate',
    etymology: `al- (to) + levis (light) [${tag}]`,
    memoryTip: `vt. 直接接宾语，表示减轻压力或贫困 [${tag}]`,
    derivatives: [{ word: 'alleviation', pos: 'n.', meaning: '缓解，减轻' }],
    collocations: [
      {
        phrase: 'alleviate traffic congestion',
        meaning: '缓解交通拥堵',
        example: 'Expanding metro lines can significantly alleviate traffic congestion.',
      },
    ],
    usageWarning: 'vt. 后直接接名词，不要误加介词 of/from。',
    ieltsContext: '雅思写作 Task 2 政府民生与环保高频动词。',
  };
}

const SAMPLE_PARAPHRASE: WordParaphrasePayload = {
  word: 'alleviate',
  pos: 'vt.',
  basicSynonyms: ['ease', 'reduce', 'relieve'],
  advancedParaphrases: [
    {
      word: 'mitigate',
      pos: 'vt.',
      band: 'Band 8.0',
      meaning: '缓和，减轻（风险或危害）',
      nuance: '多搭配 risk / impact / damage，偏政策与学术语境。',
      example: 'Coastal wetlands help mitigate storm surge damage.',
    },
  ],
  writingUpgrade: {
    basicSentence: 'Subsidies can reduce financial stress for families.',
    band8Sentence: 'Targeted subsidies can substantially alleviate financial strain on low-income households.',
  },
};

const SAMPLE_STORY: StoryPassagePayload = {
  title: 'Clearing the Urban Haze',
  subtitle: '第 1 章环境主题短文',
  level: 'B2-C1',
  chapters: [1],
  targetWords: ['alleviate', 'emission'],
  paragraphs: [
    'Strict green-transit policies helped alleviate urban smog and cut industrial emissions by half.',
  ],
  translation: ['严格的绿色交通政策帮助缓解了城市雾霾，并将工业排放削减了一半。'],
  summary: '介绍绿色交通如何削减排放并缓解雾霾。',
};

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
  testDb = new OpenDictDB(`OpenDictAiTest_${Math.random().toString(36).slice(2)}`);
  await testDb.open();
});

afterEach(async () => {
  vi.restoreAllMocks();
  testDb.close();
  await testDb.delete();
});

describe('aiCacheService', () => {
  it('caches word analysis on first call and returns cache hit without fetching on second call', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockOpenAiPayload(makeAnalysisPayload('v1')));

    const first = await generateWordAnalysis(SAMPLE_WORD, TEST_CONFIG, { database: testDb });
    expect(first.version).toBe(1);
    expect(first.isActive).toBe(true);
    expect(first.isLocked).toBe(false);
    expect(first.origin).toBe('ai');
    expect(first.id).toBe('word_analysis:alleviate:v1');
    expect(first.payload.etymology).toContain('[v1]');
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const second = await generateWordAnalysis(SAMPLE_WORD, TEST_CONFIG, { database: testDb });
    expect(second.id).toBe(first.id);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('creates v2 on force regenerate, preserves v1, and supports rollback to v1', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockOpenAiPayload(makeAnalysisPayload('v1')))
      .mockResolvedValueOnce(mockOpenAiPayload(makeAnalysisPayload('v2')));

    const v1 = await generateWordAnalysis(SAMPLE_WORD, TEST_CONFIG, { database: testDb });
    const v2 = await generateWordAnalysis(SAMPLE_WORD, TEST_CONFIG, {
      force: true,
      database: testDb,
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(v2.version).toBe(2);
    expect(v2.isActive).toBe(true);
    expect(v2.payload.etymology).toContain('[v2]');

    const versions = await listAiArtifactVersions<WordAnalysisPayload>(
      'word_analysis',
      'alleviate',
      testDb,
    );
    expect(versions.map((v) => v.version)).toEqual([2, 1]);
    expect(versions[0]!.isActive).toBe(true);
    expect(versions[1]!.isActive).toBe(false);

    // Roll back to v1
    await setActiveAiVersion(v1.id, testDb);
    const active = await getActiveAiArtifact<WordAnalysisPayload>(
      'word_analysis',
      'alleviate',
      testDb,
    );
    expect(active?.id).toBe(v1.id);
    expect(active?.isActive).toBe(true);

    const afterRollback = await listAiArtifactVersions<WordAnalysisPayload>(
      'word_analysis',
      'alleviate',
      testDb,
    );
    expect(afterRollback.find((x) => x.version === 2)?.isActive).toBe(false);
    expect(afterRollback.find((x) => x.version === 1)?.isActive).toBe(true);
  });

  it('blocks force regeneration with AiClientError(LOCKED) when active version is locked, then allows after unlock', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockOpenAiPayload(makeAnalysisPayload('v1')))
      .mockResolvedValueOnce(mockOpenAiPayload(makeAnalysisPayload('v2')));

    const v1 = await generateWordAnalysis(SAMPLE_WORD, TEST_CONFIG, { database: testDb });
    const lockedState = await toggleAiVersionLock(v1.id, true, testDb);
    expect(lockedState).toBe(true);

    await expect(
      generateWordAnalysis(SAMPLE_WORD, TEST_CONFIG, { force: true, database: testDb }),
    ).rejects.toSatisfy((err: unknown) => err instanceof AiClientError && err.code === 'LOCKED');

    // Must not have called fetch while locked
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Unlock and regenerate -> creates v2
    const unlockedState = await toggleAiVersionLock(v1.id, false, testDb);
    expect(unlockedState).toBe(false);

    const v2 = await generateWordAnalysis(SAMPLE_WORD, TEST_CONFIG, {
      force: true,
      database: testDb,
    });
    expect(v2.version).toBe(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('preserves existing active cache untouched when AI API fails during force regeneration', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockOpenAiPayload(makeAnalysisPayload('stable-v1')))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'Invalid key' } }), { status: 401 }),
      );

    const v1 = await generateWordAnalysis(SAMPLE_WORD, TEST_CONFIG, { database: testDb });

    await expect(
      generateWordAnalysis(SAMPLE_WORD, TEST_CONFIG, { force: true, database: testDb }),
    ).rejects.toMatchObject({ code: 'AUTH_ERROR', status: 401 });

    const active = await getActiveAiArtifact<WordAnalysisPayload>(
      'word_analysis',
      'alleviate',
      testDb,
    );
    expect(active?.id).toBe(v1.id);
    expect(active?.isActive).toBe(true);
    expect(active?.payload.etymology).toContain('[stable-v1]');

    const allVersions = await listAiArtifactVersions('word_analysis', 'alleviate', testDb);
    expect(allVersions).toHaveLength(1);
  });

  it('generates and caches word paraphrases and chapter/news/serial stories with matching targetKeys', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockOpenAiPayload(SAMPLE_PARAPHRASE))
      .mockResolvedValueOnce(mockOpenAiPayload(SAMPLE_STORY))
      .mockResolvedValueOnce(
        mockOpenAiPayload({
          ...SAMPLE_STORY,
          chapters: [1, 2],
          episodeNumber: 2,
          title: 'Episode 2: Beyond the River',
        }),
      );

    const paraphrase = await generateWordParaphrase(SAMPLE_WORD, TEST_CONFIG, {
      database: testDb,
    });
    expect(paraphrase.id).toBe('word_paraphrase:alleviate:v1');
    expect(paraphrase.payload.advancedParaphrases[0]?.word).toBe('mitigate');

    const story = await generateChapterStory(
      1,
      [SAMPLE_WORD, SECOND_WORD],
      'chapter_story',
      TEST_CONFIG,
      { database: testDb },
    );
    expect(story.id).toBe('chapter_story:chapter:1:v1');
    expect(story.targetKey).toBe('chapter:1');

    const serial = await generateChapterStory(
      2,
      [SECOND_WORD],
      'serial_story',
      TEST_CONFIG,
      {
        previousWords: [SAMPLE_WORD],
        previousTitle: 'Clearing the Urban Haze',
        database: testDb,
      },
    );
    expect(serial.id).toBe('serial_story:serial:1-2:v1');
    expect(serial.targetKey).toBe('serial:1-2');
    expect(serial.payload.episodeNumber).toBe(2);
  });
});
