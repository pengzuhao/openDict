import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenDictDB } from '../../../src/db';
import { AiClientError } from '../../../src/core/aiClient';
import {
  enrichWordAttributesWithAi,
  generateChapterStory,
  generateWordAnalysis,
  generateWordParaphrase,
  getActiveAiArtifact,
  getStoryTargetKey,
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
  letterStructure: 'al · lev · i · ate (al- 向 + levis 轻 + -ate)',
  frequency: 'high',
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
  collocations: [
    { phrase: 'alleviate poverty', meaning: '缓解贫困' },
  ],
  examples: [
    {
      sentence: 'Targeted subsidies can alleviate financial strain on families.',
      translation: '定向补贴可以缓解家庭经济压力。',
    },
  ],
  derivatives: [
    { word: 'alleviation', pos: 'n.', meaning: '缓解，减轻' },
  ],
  aiExplanation: '及物动词 vt.，直接接问题、压力、贫困等名词。',
  learnedInChapter: true,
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
  chapter: 1,
  orderInChapter: 2,
  letterStructure: 'e · mis · sion (e- 出 + miss 送 + -ion)',
  pos: ['n.'],
  posMeanings: [{ pos: 'n.', meaning: '排放物；散发' }],
  collocations: [{ phrase: 'carbon emissions', meaning: '碳排放' }],
  examples: [
    {
      sentence: 'Cutting carbon emissions is urgent.',
      translation: '削减碳排放刻不容缓。',
    },
  ],
  derivatives: [{ word: 'emit', pos: 'vt.', meaning: '排放，发出' }],
};

const CHAPTER_2_WORD: WordEntry = {
  ...SAMPLE_WORD,
  id: 'algorithm',
  word: 'algorithm',
  chapter: 2,
  orderInChapter: 1,
  letterStructure: 'al · go · rithm',
  topics: ['technology'],
  pos: ['n.'],
  posMeanings: [{ pos: 'n.', meaning: '算法' }],
  collocations: [{ phrase: 'predictive algorithm', meaning: '预测算法' }],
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
    band8Sentence:
      'Targeted subsidies can substantially alleviate financial strain on low-income households.',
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

describe('getStoryTargetKey', () => {
  it('computes canonical keys for chapter_story, chapter_news, global_story, and legacy serial_story', () => {
    expect(getStoryTargetKey('chapter_story', 1)).toBe('chapter:1');
    expect(getStoryTargetKey('chapter_news', 3)).toBe('chapter:3');
    expect(getStoryTargetKey('global_story', 1, [3, 1, 2, 1])).toBe('global:1-2-3');
    expect(getStoryTargetKey('global_story', 1, [])).toBe('global:1-2');
    expect(getStoryTargetKey('global_story', 1)).toBe('global:1-2');
    expect(getStoryTargetKey('serial_story', 2)).toBe('serial:1-2');
    expect(getStoryTargetKey('serial_story', 1)).toBe('serial:1');
    // Legacy (chapter, mode) overload remains compatible
    expect(getStoryTargetKey(2, 'chapter_story')).toBe('chapter:2');
    expect(getStoryTargetKey(2, 'serial_story')).toBe('serial:1-2');
  });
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

  it('generates and caches chapter_story, chapter_news, global_story (with lock protection), and legacy serial_story', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockOpenAiPayload(SAMPLE_PARAPHRASE))
      .mockResolvedValueOnce(mockOpenAiPayload(SAMPLE_STORY))
      .mockResolvedValueOnce(
        mockOpenAiPayload({
          ...SAMPLE_STORY,
          title: 'Global Climate & Algorithms',
          chapters: [1, 2],
          targetWords: ['alleviate', 'emission', 'algorithm'],
          paragraphs: [
            'Smart algorithms now track industrial emissions and help cities alleviate air pollution.',
          ],
        }),
      )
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

    const globalStory = await generateChapterStory(
      2,
      [CHAPTER_2_WORD],
      'global_story',
      TEST_CONFIG,
      {
        learnedChapters: [2, 1],
        learnedWords: [SAMPLE_WORD, SECOND_WORD, CHAPTER_2_WORD],
        database: testDb,
      },
    );
    expect(globalStory.id).toBe('global_story:global:1-2:v1');
    expect(globalStory.targetKey).toBe('global:1-2');
    expect(globalStory.payload.chapters).toEqual([1, 2]);
    expect(globalStory.payload.targetWords).toContain('algorithm');

    // Version lock protects global_story against force regeneration
    await toggleAiVersionLock(globalStory.id, true, testDb);
    await expect(
      generateChapterStory(2, [CHAPTER_2_WORD], 'global_story', TEST_CONFIG, {
        learnedChapters: [1, 2],
        learnedWords: [SAMPLE_WORD, CHAPTER_2_WORD],
        force: true,
        database: testDb,
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof AiClientError && err.code === 'LOCKED');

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
    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('caps global_story prompt words via selectGlobalStoryWords (<= 24 learned words across 5 chapters, excluding unlearned)', async () => {
    const hundredLearned: WordEntry[] = [];
    for (let ch = 1; ch <= 5; ch++) {
      for (let i = 1; i <= 20; i++) {
        hundredLearned.push({
          ...SAMPLE_WORD,
          id: `g-ch${ch}-${i}`,
          word: `gword${ch}n${i}`,
          chapter: ch,
          orderInChapter: i,
          learnedInChapter: true,
          inWordbook: ch === 5 && i === 20,
          bookStatus: ch === 5 && i === 20 ? 'forgot' : 'new',
        });
      }
    }
    const unlearnedWord: WordEntry = {
      ...SAMPLE_WORD,
      id: 'g-unlearned',
      word: 'neverinclude',
      chapter: 5,
      orderInChapter: 21,
      learnedInChapter: false,
    };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockOpenAiPayload({
        ...SAMPLE_STORY,
        title: 'Five-Chapter Synthesis',
        chapters: [1, 2, 3, 4, 5],
        targetWords: [], // force fallbackTargetWords from sampled pool
        paragraphs: ['Cross-chapter review passage covering gword5n20.'],
      }),
    );

    const entry = await generateChapterStory(
      5,
      [...hundredLearned, unlearnedWord],
      'global_story',
      TEST_CONFIG,
      {
        learnedWords: [...hundredLearned, unlearnedWord],
        learnedChapters: [1, 2, 3, 4, 5],
        database: testDb,
      },
    );

    expect(entry.targetKey).toBe('global:1-2-3-4-5');
    expect(entry.payload.targetWords.length).toBeLessThanOrEqual(24);
    expect(entry.payload.targetWords).toContain('gword5n20');
    expect(entry.payload.targetWords).not.toContain('neverinclude');

    const sentBody = JSON.parse(String(fetchSpy.mock.calls[0]![1]?.body));
    const userPrompt = String(sentBody.messages[1].content);
    expect(userPrompt).toContain('gword5n20');
    expect(userPrompt).not.toContain('neverinclude');
    const promptWordCount = userPrompt
      .split('\n')
      .filter((line) => line.startsWith('- gword')).length;
    expect(promptWordCount).toBe(24);
  });
});

describe('enrichWordAttributesWithAi', () => {
  it('fills missing and placeholder attributes while preserving verified phonetics and frequency', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockOpenAiPayload({
        letterStructure: 'a · mel · io · rate (a- 加强 + melior 更好 + -ate)',
        phonetics: { uk: '/əˈmiːliəreɪt/', us: '/əˈmiːljəreɪt/' },
        pos: ['vt.'],
        posMeanings: [
          {
            pos: 'vt.',
            meaning: '改善，减轻（恶劣状况）',
            englishDef: 'to make a bad situation better',
            pattern: 'vt. + conditions / poverty',
          },
        ],
        frequency: 'low',
        topics: ['government', 'society'],
        collocations: [
          { phrase: 'ameliorate living conditions', meaning: '改善居住条件' },
        ],
        examples: [
          {
            sentence: 'Welfare reforms aim to ameliorate social inequality.',
            translation: '福利改革旨在缓解社会不平等。',
          },
        ],
        derivatives: [
          { word: 'amelioration', pos: 'n.', meaning: '改善，改良' },
        ],
        aiExplanation: 'Band 8.0+ 正式写作升级词，常作 alleviate 的高阶同义替换。',
      }),
    );

    const enriched = await enrichWordAttributesWithAi(
      'ameliorate',
      {
        word: 'ameliorate',
        letterStructure: 'a · mel · io · rate (-ate)', // rough heuristic without Chinese gloss
        phonetics: { uk: '/əˈmiː.li.ə.reɪt/', us: '' }, // uk already verified, us missing
        pos: ['v.'],
        posMeanings: [{ pos: 'v.', meaning: '待补全中文释义（make better）' }],
        frequency: 'medium',
        isHighFreq: false,
        topics: ['general'],
        collocations: [],
        examples: [{ sentence: 'Old example.', translation: '待补全例句中文翻译' }],
        derivatives: [],
        aiExplanation: '多源核验释义参考：to make better',
      },
      TEST_CONFIG,
    );

    // Verified UK phonetic preserved, missing US phonetic filled by AI
    expect(enriched.phonetics).toEqual({
      uk: '/əˈmiː.li.ə.reɪt/',
      us: '/əˈmiːljəreɪt/',
    });
    // Rough / placeholder fields upgraded by AI
    expect(enriched.letterStructure).toContain('melior 更好');
    expect(enriched.pos).toEqual(['vt.']);
    expect(enriched.posMeanings?.[0]?.meaning).toBe('改善，减轻（恶劣状况）');
    expect(enriched.collocations?.[0]?.phrase).toBe('ameliorate living conditions');
    expect(enriched.examples?.[0]?.translation).toBe('福利改革旨在缓解社会不平等。');
    expect(enriched.derivatives?.[0]?.word).toBe('amelioration');
    expect(enriched.aiExplanation).toContain('Band 8.0+');
    // Existing verified frequency preserved & synced
    expect(enriched.frequency).toBe('medium');
    expect(enriched.isHighFreq).toBe(false);
    expect(enriched.topics).toEqual(['government', 'society']);
  });

  it('throws honest AiClientError on empty word, HTTP 401, or invalid schema', async () => {
    await expect(
      enrichWordAttributesWithAi('   ', {}, TEST_CONFIG),
    ).rejects.toMatchObject({ code: 'SCHEMA_MISMATCH' });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'Unauthorized' } }), { status: 401 }),
    );
    await expect(
      enrichWordAttributesWithAi('ameliorate', {}, TEST_CONFIG),
    ).rejects.toMatchObject({ code: 'AUTH_ERROR', status: 401 });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockOpenAiPayload({ frequency: 'ultra-rare' }),
    );
    await expect(
      enrichWordAttributesWithAi('ameliorate', {}, TEST_CONFIG),
    ).rejects.toMatchObject({ code: 'SCHEMA_MISMATCH' });
  });
});
