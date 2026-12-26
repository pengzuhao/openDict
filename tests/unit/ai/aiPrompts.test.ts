import { describe, expect, it } from 'vitest';
import {
  buildStoryPassagePrompt,
  buildWordAnalysisPrompt,
  buildWordParaphrasePrompt,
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

describe('aiPrompts builders & validators', () => {
  it('builds structured prompts containing POS and context metadata', () => {
    const analysis = buildWordAnalysisPrompt(WORD);
    expect(analysis.userPrompt).toContain('comply');
    expect(analysis.userPrompt).toContain('vi.');
    expect(analysis.userPrompt).toContain('vi. + with sth.');

    const paraphrase = buildWordParaphrasePrompt(WORD);
    expect(paraphrase.userPrompt).toContain('vi.');
    expect(paraphrase.systemPrompt).toContain('advancedParaphrases');

    const serial = buildStoryPassagePrompt(2, [WORD], 'serial_story', {
      previousWords: [{ ...WORD, id: 'alleviate', word: 'alleviate', chapter: 1 }],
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
  });
});
