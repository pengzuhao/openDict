import { describe, expect, it } from 'vitest';
import {
  buildAdminWordEnrichPrompt,
  buildStoryPassagePrompt,
  buildWordAnalysisPrompt,
  buildWordParaphrasePrompt,
  validateAdminWordEnrichPayload,
  validateStoryPassagePayload,
  validateWordAnalysisPayload,
  validateWordParaphrasePayload,
} from '../../../src/core/aiPrompts';
import { AiClientError } from '../../../src/core/aiClient';
import { CURATED_AI_CACHE } from '../../../src/data/curatedAiCache';
import type { WordEntry } from '../../../src/types';

const WORD: WordEntry = {
  id: 'comply',
  word: 'comply',
  chapter: 4,
  orderInChapter: 1,
  letterStructure: 'com · ply (com- 共同 + plere 填满 -> 顺从遵守)',
  frequency: 'high',
  isHighFreq: true,
  topics: ['government'],
  pos: ['vi.'],
  posMeanings: [
    {
      pos: 'vi.',
      meaning: '遵守，服从（规则、法律等）',
      pattern: 'vi. + with sth.',
      englishDef: 'to obey a rule, an order, etc.',
    },
  ],
  phonetics: { uk: '/kəmˈplaɪ/', us: '/kəmˈplaɪ/' },
  collocations: [
    { phrase: 'comply with regulations', meaning: '遵守法规' },
  ],
  examples: [
    {
      sentence: 'All factories must comply with strict environmental standards.',
      translation: '所有工厂必须遵守严格的环保标准。',
    },
  ],
  derivatives: [
    { word: 'compliance', pos: 'n.', meaning: '遵守，顺从' },
  ],
  aiExplanation: '不及物动词 vi.，必配介词 with 使用（comply with）。',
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

const CH1_WORD: WordEntry = {
  ...WORD,
  id: 'alleviate',
  word: 'alleviate',
  chapter: 1,
  pos: ['vt.'],
  posMeanings: [
    {
      pos: 'vt.',
      meaning: '缓解，减轻',
      pattern: 'vt. + pain / poverty',
    },
  ],
  collocations: [{ phrase: 'alleviate poverty', meaning: '缓解贫困' }],
};

describe('aiPrompts builders & validators', () => {
  it('builds structured prompts containing POS, usage patterns, and collocation metadata', () => {
    const analysis = buildWordAnalysisPrompt(WORD);
    expect(analysis.userPrompt).toContain('comply');
    expect(analysis.userPrompt).toContain('vi.');
    expect(analysis.userPrompt).toContain('vi. + with sth.');

    const paraphrase = buildWordParaphrasePrompt(WORD);
    expect(paraphrase.userPrompt).toContain('vi.');
    expect(paraphrase.systemPrompt).toContain('advancedParaphrases');

    const chapterStory = buildStoryPassagePrompt(1, [CH1_WORD], 'chapter_story');
    expect(chapterStory.userPrompt).toContain('用法串联故事');
    expect(chapterStory.userPrompt).toContain('vt. + pain / poverty');
    expect(chapterStory.userPrompt).toContain('alleviate poverty');

    const newsStory = buildStoryPassagePrompt(1, [CH1_WORD], 'chapter_news', {
      topicHint: '2026 全球碳关税政策',
    });
    expect(newsStory.userPrompt).toContain('热点关联故事');
    expect(newsStory.userPrompt).toContain('2026 全球碳关税政策');

    const globalStory = buildStoryPassagePrompt(4, [WORD], 'global_story', {
      learnedChapters: [1, 4],
      learnedWords: [CH1_WORD, WORD],
    });
    expect(globalStory.userPrompt).toContain('全局故事');
    expect(globalStory.userPrompt).toContain('第 1 章');
    expect(globalStory.userPrompt).toContain('第 4 章');
    expect(globalStory.userPrompt).toContain('alleviate');
    expect(globalStory.userPrompt).toContain('comply');
    expect(globalStory.systemPrompt).toContain('[1,4]');

    const serial = buildStoryPassagePrompt(2, [WORD], 'serial_story', {
      previousWords: [CH1_WORD],
      previousTitle: 'Episode 1',
    });
    expect(serial.userPrompt).toContain('Episode 1');
    expect(serial.userPrompt).toContain('alleviate');
    expect(serial.userPrompt).toContain('comply');
  });

  it('validates every built-in curated AI cache payload against strict runtime schemas', () => {
    expect(CURATED_AI_CACHE.length).toBeGreaterThan(0);

    for (const entry of CURATED_AI_CACHE) {
      if (entry.type === 'word_analysis') {
        const validated = validateWordAnalysisPayload(entry.payload);
        expect(validated.collocations.length).toBeGreaterThan(0);
      } else if (entry.type === 'word_paraphrase') {
        const validated = validateWordParaphrasePayload(entry.payload);
        expect(validated.advancedParaphrases.length).toBeGreaterThan(0);
      } else {
        const validated = validateStoryPassagePayload(entry.payload);
        expect(validated.paragraphs.length).toBeGreaterThan(0);
      }
    }
  });

  it('strips accidental markdown bold wrappers from story paragraphs', () => {
    const validated = validateStoryPassagePayload({
      title: 'Clean Passage',
      level: 'B2-C1',
      chapters: [1],
      targetWords: ['alleviate'],
      paragraphs: ['Policies **alleviate** poverty effectively.'],
    });
    expect(validated.paragraphs[0]).toBe('Policies alleviate poverty effectively.');
  });

  it('builds and validates Admin 9-attribute word enrichment payloads strictly', () => {
    const prompt = buildAdminWordEnrichPrompt('mitigate', {
      phonetics: { uk: '/ˈmɪtɪɡeɪt/' },
      pos: ['vt.'],
    });
    expect(prompt.userPrompt).toContain('mitigate');
    expect(prompt.systemPrompt).toContain('letterStructure');
    expect(prompt.systemPrompt).toContain('aiExplanation');

    const validated = validateAdminWordEnrichPayload(
      {
        letterStructure: 'mit · i · gate (mitis 柔和 + -ate 动词后缀)',
        phonetics: { uk: '/ˈmɪtɪɡeɪt/', us: '/ˈmɪtɪɡeɪt/' },
        pos: ['vt'],
        posMeanings: [
          {
            pos: 'transitive verb',
            meaning: '缓和，减轻（危害、风险）',
            pattern: 'vt. + risk / impact',
          },
        ],
        frequency: 'HIGH',
        topics: ['environment', 'invalid_topic'],
        collocations: [
          { phrase: 'mitigate climate risks', meaning: '缓解气候风险' },
        ],
        examples: [
          {
            sentence: 'Early warning systems help mitigate disaster losses.',
            translation: '预警系统有助于减轻灾害损失。',
          },
        ],
        derivatives: [
          { word: 'mitigation', pos: 'n.', meaning: '缓解，减轻' },
        ],
        aiExplanation: '雅思环保与政府治理高频及物动词，常接 risk/damage/impact。',
      },
      'mitigate',
    );

    expect(validated.pos).toEqual(['vt.']);
    expect(validated.posMeanings?.[0]?.pos).toBe('vt.');
    expect(validated.frequency).toBe('high');
    expect(validated.isHighFreq).toBe(true);
    expect(validated.topics).toEqual(['environment']);
    expect(validated.collocations).toHaveLength(1);
    expect(validated.examples).toHaveLength(1);
    expect(validated.derivatives).toHaveLength(1);
    expect(validated.aiExplanation).toContain('及物动词');
  });

  it('rejects malformed payloads with AiClientError(SCHEMA_MISMATCH)', () => {
    expect(() => validateWordAnalysisPayload({})).toThrowError(AiClientError);
    expect(() =>
      validateWordAnalysisPayload({
        word: 'comply',
        etymology: 'com + plere',
        memoryTip: 'tip',
        derivatives: [],
        collocations: [],
        ieltsContext: 'ctx',
      }),
    ).toThrowError(AiClientError);

    expect(() =>
      validateWordParaphrasePayload({
        word: 'comply',
        pos: 'vi.',
        basicSynonyms: ['obey'],
        advancedParaphrases: [],
      }),
    ).toThrowError(AiClientError);

    expect(() =>
      validateStoryPassagePayload({
        title: 'Missing paragraphs',
        paragraphs: [],
        targetWords: ['comply'],
        chapters: [1],
      }),
    ).toThrowError(AiClientError);

    // Admin enricher negative checks
    expect(() => validateAdminWordEnrichPayload({}, 'mitigate')).toThrowError(AiClientError);
    expect(() =>
      validateAdminWordEnrichPayload({ frequency: 'super_high' }, 'mitigate'),
    ).toThrowError(AiClientError);
    expect(() =>
      validateAdminWordEnrichPayload({ pos: ['unknown_pos'] }, 'mitigate'),
    ).toThrowError(AiClientError);
    expect(() =>
      validateAdminWordEnrichPayload(
        { posMeanings: [{ pos: 'vt.', meaning: '' }] },
        'mitigate',
      ),
    ).toThrowError(AiClientError);
  });
});
