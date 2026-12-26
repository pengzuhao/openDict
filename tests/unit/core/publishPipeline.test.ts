import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_ADMIN_PIPELINE_CONFIG,
  OpenDictDB,
  ensureSeedData,
  getSettings,
  saveSettings,
} from '../../../src/db';
import {
  ADMIN_PIPELINE_DISABLED_ERROR,
  buildDefaultWordAttributes,
  buildLetterStructureHeuristic,
  buildVerifyWordResponse,
  computeVerificationConsensus,
  createAdminDraftWord,
  deleteAdminDraft,
  estimateFrequencyFromDatamuse,
  listAdminDrafts,
  publishDraftToLexicon,
  saveAdminDraft,
  searchGithubCandidates,
  verifyWordMultiSource,
} from '../../../src/core/publishPipeline';
import type { AdminPipelineConfig, VerificationSourceResult } from '../../../src/types';

let testDb: OpenDictDB;

beforeEach(() => {
  testDb = new OpenDictDB(`OpenDictAdmin_${Date.now()}_${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await testDb.delete();
});

describe('Admin Pipeline persistent default-OFF switch', () => {
  it('defaults adminPipeline.enabled to false and persists toggle reliably across reads', async () => {
    const cold = await getSettings(testDb);
    expect(cold.adminPipeline.enabled).toBe(false);
    expect(cold.adminPipeline).toEqual(DEFAULT_ADMIN_PIPELINE_CONFIG);

    await ensureSeedData(testDb);
    const afterSeed = await getSettings(testDb);
    expect(afterSeed.adminPipeline.enabled).toBe(false);

    await saveSettings(
      {
        adminPipeline: {
          ...afterSeed.adminPipeline,
          enabled: true,
          githubQuery: 'ielts core wordlist json',
        },
      },
      testDb,
    );
    const afterEnable = await getSettings(testDb);
    expect(afterEnable.adminPipeline.enabled).toBe(true);
    expect(afterEnable.adminPipeline.githubQuery).toBe('ielts core wordlist json');

    await saveSettings(
      {
        adminPipeline: {
          ...afterEnable.adminPipeline,
          enabled: false,
        },
      },
      testDb,
    );
    const afterDisable = await getSettings(testDb);
    expect(afterDisable.adminPipeline.enabled).toBe(false);
    expect(afterDisable.adminPipeline.githubQuery).toBe('ielts core wordlist json');
  });

  it('strictly blocks GitHub search and multi-source verification with ZERO network calls when OFF', async () => {
    const fetchMock = vi.fn();
    const offConfig: AdminPipelineConfig = {
      enabled: false,
      githubQuery: 'ielts vocabulary',
      autoEnrichWithAi: false,
    };

    await expect(
      searchGithubCandidates('ielts vocabulary', offConfig, { fetchImpl: fetchMock }),
    ).rejects.toThrow(ADMIN_PIPELINE_DISABLED_ERROR);

    await expect(
      verifyWordMultiSource('ameliorate', offConfig, { fetchImpl: fetchMock }),
    ).rejects.toThrow(ADMIN_PIPELINE_DISABLED_ERROR);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('Multi-source verification consensus & frequency heuristics', () => {
  it('computes verified / partial / unverified consensus accurately', () => {
    const okFound = (source: VerificationSourceResult['source']): VerificationSourceResult => ({
      source,
      ok: true,
      wordFound: true,
    });
    const notFound = (source: VerificationSourceResult['source']): VerificationSourceResult => ({
      source,
      ok: true,
      wordFound: false,
    });

    expect(
      computeVerificationConsensus([
        okFound('free_dictionary'),
        okFound('wiktionary'),
        okFound('datamuse'),
      ]),
    ).toBe('verified');
    expect(
      computeVerificationConsensus([
        okFound('free_dictionary'),
        notFound('wiktionary'),
        okFound('datamuse'),
      ]),
    ).toBe('verified');
    expect(
      computeVerificationConsensus([
        okFound('free_dictionary'),
        notFound('wiktionary'),
        notFound('datamuse'),
      ]),
    ).toBe('partial');
    expect(
      computeVerificationConsensus([
        notFound('free_dictionary'),
        notFound('wiktionary'),
        notFound('datamuse'),
      ]),
    ).toBe('unverified');
  });

  it('maps Datamuse frequency scores (>=10 high, >=2 medium, <2 low) and builds letter structures', () => {
    expect(estimateFrequencyFromDatamuse(25.4)).toBe('high');
    expect(estimateFrequencyFromDatamuse(10)).toBe('high');
    expect(estimateFrequencyFromDatamuse(4.8)).toBe('medium');
    expect(estimateFrequencyFromDatamuse(2)).toBe('medium');
    expect(estimateFrequencyFromDatamuse(0.9)).toBe('low');
    expect(estimateFrequencyFromDatamuse(undefined)).toBe('medium');

    const structure = buildLetterStructureHeuristic('interdisciplinary');
    expect(structure).toContain('·');
    expect(structure).toContain('inter-');
    expect(structure).toContain('-ary');
  });

  it('verifies words via 3 direct fallback sources when middleware returns 404', async () => {
    const onConfig: AdminPipelineConfig = {
      enabled: true,
      githubQuery: 'ielts vocabulary',
      autoEnrichWithAi: false,
    };

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/admin/verify-word')) {
        return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });
      }
      if (url.includes('dictionaryapi.dev')) {
        return new Response(
          JSON.stringify([
            {
              phonetics: [
                { text: '/əˈmiːliəreɪt/', audio: 'https://example.com/ameliorate-uk.mp3' },
                { text: '/əˈmiːljəreɪt/', audio: 'https://example.com/ameliorate-us.mp3' },
              ],
              meanings: [
                {
                  partOfSpeech: 'verb',
                  definitions: [
                    {
                      definition: 'to make something bad or unsatisfactory better',
                      example: 'Targeted housing grants helped ameliorate living conditions.',
                    },
                  ],
                },
              ],
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('wiktionary.org')) {
        return new Response(
          JSON.stringify({
            en: [
              {
                partOfSpeech: 'Verb',
                definitions: [
                  {
                    definition: 'To make <b>better</b>, or improve.',
                    parsedExamples: [{ example: 'Reforms can ameliorate working conditions.' }],
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('datamuse.com')) {
        return new Response(
          JSON.stringify([
            {
              word: 'ameliorate',
              tags: ['v', 'f:1.45'],
              defs: ['v\tto make better'],
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const result = await verifyWordMultiSource('ameliorate', onConfig, { fetchImpl: mockFetch });
    expect(result.consensus).toBe('verified');
    expect(result.sources).toHaveLength(3);
    expect(result.merged.ukPhonetic).toBe('/əˈmiːliəreɪt/');
    expect(result.merged.usPhonetic).toBe('/əˈmiːljəreɪt/');
    expect(result.merged.pos).toContain('v.');
    expect(result.merged.frequency).toBe('low'); // f:1.45 < 2
    expect(result.merged.examples.length).toBeGreaterThanOrEqual(1);

    const attrs = buildDefaultWordAttributes('ameliorate', result);
    expect(attrs.frequency).toBe('low');
    expect(attrs.isHighFreq).toBe(false);
    expect(attrs.verificationSummary?.consensus).toBe('verified');
  });
});

describe('Admin draft CRUD & 20-word chapter publishing', () => {
  it('saves, lists, deletes drafts and publishes validated words into Chapter 6 once 100 built-in words fill Chapters 1-5', async () => {
    await ensureSeedData(testDb);
    expect(await testDb.words.count()).toBe(100);

    const verification = buildVerifyWordResponse('ameliorate', [
      {
        source: 'free_dictionary',
        ok: true,
        wordFound: true,
        ukPhonetic: '/əˈmiːliəreɪt/',
        usPhonetic: '/əˈmiːljəreɪt/',
        pos: ['vt.'],
        definitions: ['to make a bad situation better'],
        examples: ['Reforms helped ameliorate urban poverty.'],
      },
      {
        source: 'datamuse',
        ok: true,
        wordFound: true,
        pos: ['vt.'],
        frequencyScore: 12.5,
      },
    ]);

    const draft = createAdminDraftWord(
      {
        word: 'ameliorate',
        sourceRepo: 'ielts-org/core-vocab',
        sourceUrl: 'https://github.com/ielts-org/core-vocab',
      },
      verification,
    );
    draft.attributes.pos = ['vt.'];
    draft.attributes.posMeanings = [
      {
        pos: 'vt.',
        meaning: '改善，改良（恶劣处境）',
        englishDef: 'to make a bad situation better',
      },
    ];
    draft.attributes.collocations = [{ phrase: 'ameliorate living conditions', meaning: '改善生活条件' }];
    draft.attributes.examples = [
      {
        sentence: 'Reforms helped ameliorate urban poverty.',
        translation: '改革有助于改善城市贫困状况。',
      },
    ];
    draft.attributes.derivatives = [{ word: 'amelioration', pos: 'n.', meaning: '改善，改良' }];
    draft.attributes.aiExplanation = '8 分正式写作动词，适合替换 improve 修饰恶劣社会条件。';

    await saveAdminDraft(draft, testDb);
    const listBefore = await listAdminDrafts(testDb);
    expect(listBefore).toHaveLength(1);

    const published = await publishDraftToLexicon(draft.id, testDb);
    expect(published.id).toBe('ameliorate');
    expect(published.chapter).toBe(6);
    expect(published.orderInChapter).toBe(1);
    expect(published.frequency).toBe('high');
    expect(published.isHighFreq).toBe(true);
    expect(published.publishedBy).toBe('admin_pipeline');
    expect(published.verificationSummary?.consensus).toBe('verified');
    expect(published.learnedInChapter).toBe(false);

    // Second published word lands in Chapter 6, slot 2
    const secondDraft = createAdminDraftWord({ word: 'pragmatic' });
    secondDraft.attributes.pos = ['adj.'];
    secondDraft.attributes.posMeanings = [{ pos: 'adj.', meaning: '务实的，实用主义的' }];
    await saveAdminDraft(secondDraft, testDb);

    const published2 = await publishDraftToLexicon(secondDraft.id, testDb);
    expect(published2.chapter).toBe(6);
    expect(published2.orderInChapter).toBe(2);
    expect(published2.publishedBy).toBe('admin_manual');

    // Draft status updated to published
    const updatedDraft = await testDb.draftWords.get(draft.id);
    expect(updatedDraft?.status).toBe('published');
    expect(updatedDraft?.publishedChapter).toBe(6);

    // Delete draft works cleanly
    await deleteAdminDraft(secondDraft.id, testDb);
    expect(await testDb.draftWords.get(secondDraft.id)).toBeUndefined();
  });

  it('rejects publishing a draft with missing POS or empty meaning', async () => {
    const incomplete = createAdminDraftWord({ word: 'nuance' });
    incomplete.attributes.pos = [];
    incomplete.attributes.posMeanings = [];
    await saveAdminDraft(incomplete, testDb);

    await expect(publishDraftToLexicon(incomplete.id, testDb)).rejects.toThrow(/缺少词性标注/);
  });
});
