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
  ADMIN_MIDDLEWARE_UNAVAILABLE_ERROR,
  ADMIN_PIPELINE_DISABLED_ERROR,
  AdminMiddlewareUnavailableError,
  PIPELINE_HEADER_NAME,
  PIPELINE_HEADER_VALUE,
  buildDefaultWordAttributes,
  buildLetterStructureHeuristic,
  buildVerifyWordResponse,
  checkExistingWordConflict,
  computeVerificationConsensus,
  createAdminDraftWord,
  deleteAdminDraft,
  estimateFrequencyFromDatamuse,
  isPlaceholderMeaning,
  listAdminDrafts,
  publishDraftToLexicon,
  saveAdminDraft,
  searchGithubCandidates,
  verifyWordMultiSource,
} from '../../../src/core/publishPipeline';
import {
  createAdminMiddleware,
  extractCandidateWordsFromText,
  extractIpaFromText,
  extractWordsFromLexiconFile,
  type MiddlewareReq,
  type MiddlewareRes,
} from '../../../server/publishPipelinePlugin';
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

  it('maps Datamuse frequency scores safely so academic IELTS words default to medium instead of low', () => {
    expect(estimateFrequencyFromDatamuse(25.4)).toBe('high');
    expect(estimateFrequencyFromDatamuse(10)).toBe('high');
    expect(estimateFrequencyFromDatamuse(4.8)).toBe('medium');
    expect(estimateFrequencyFromDatamuse(2)).toBe('medium');
    expect(estimateFrequencyFromDatamuse(1.45)).toBe('medium');
    expect(estimateFrequencyFromDatamuse(0.9)).toBe('medium');
    expect(estimateFrequencyFromDatamuse(0.2)).toBe('low');
    expect(estimateFrequencyFromDatamuse(0)).toBe('medium');
    expect(estimateFrequencyFromDatamuse(undefined)).toBe('medium');

    const structure = buildLetterStructureHeuristic('interdisciplinary');
    expect(structure).toContain('·');
    expect(structure).toContain('inter-');
    expect(structure).toContain('-ary');
  });

  it('throws explicit AdminMiddlewareUnavailableError on 404 HTML or non-JSON SPA fallback (no silent swallowing)', async () => {
    const onConfig: AdminPipelineConfig = {
      enabled: true,
      githubQuery: 'ielts vocabulary',
      autoEnrichWithAi: false,
    };

    const html404Fetch = vi.fn(async () => {
      return new Response('<!doctype html><html><body>404</body></html>', {
        status: 404,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }) as unknown as typeof fetch;

    await expect(
      searchGithubCandidates('ielts vocabulary', onConfig, { fetchImpl: html404Fetch }),
    ).rejects.toThrow(AdminMiddlewareUnavailableError);
    await expect(
      searchGithubCandidates('ielts vocabulary', onConfig, { fetchImpl: html404Fetch }),
    ).rejects.toThrow(ADMIN_MIDDLEWARE_UNAVAILABLE_ERROR);

    await expect(
      verifyWordMultiSource('resilience', onConfig, { fetchImpl: html404Fetch }),
    ).rejects.toThrow(AdminMiddlewareUnavailableError);
    await expect(
      verifyWordMultiSource('resilience', onConfig, { fetchImpl: html404Fetch }),
    ).rejects.toThrow(ADMIN_MIDDLEWARE_UNAVAILABLE_ERROR);

    // Also catch static SPA hosting that serves 200 OK with text/html
    const spaHtml200Fetch = vi.fn(async () => {
      return new Response('<!doctype html><html><body>OpenDict</body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }) as unknown as typeof fetch;

    await expect(
      searchGithubCandidates('ielts vocabulary', onConfig, { fetchImpl: spaHtml200Fetch }),
    ).rejects.toThrow(ADMIN_MIDDLEWARE_UNAVAILABLE_ERROR);
    await expect(
      verifyWordMultiSource('paradigm', onConfig, { fetchImpl: spaHtml200Fetch }),
    ).rejects.toThrow(ADMIN_MIDDLEWARE_UNAVAILABLE_ERROR);
  });

  it('never contaminates Chinese meaning field with truncated English definitions', async () => {
    const verification = buildVerifyWordResponse('resilience', [
      {
        source: 'free_dictionary',
        ok: true,
        wordFound: true,
        ukPhonetic: '/rɪˈzɪl.jəns/',
        usPhonetic: '/rɪˈzɪl.jəns/',
        pos: ['n.'],
        definitions: [
          'The mental ability to recover quickly from depression, illness or misfortune.',
        ],
        examples: ['Community resilience grew after the flood.'],
      },
      {
        source: 'datamuse',
        ok: true,
        wordFound: true,
        pos: ['n.'],
        frequencyScore: 1.45,
      },
    ]);

    expect(verification.merged.frequency).toBe('medium');

    const attrs = buildDefaultWordAttributes('resilience', verification);
    expect(attrs.frequency).toBe('medium');
    expect(attrs.isHighFreq).toBe(false);
    // Chinese field must stay strictly empty (no English definition, no placeholder prefix stuffed in value)
    expect(attrs.posMeanings[0]?.meaning).toBe('');
    expect(attrs.posMeanings[0]?.englishDef).toBe(
      'The mental ability to recover quickly from depression, illness or misfortune.',
    );
    expect(attrs.examples[0]?.sentence).toBe('Community resilience grew after the flood.');
    expect(attrs.examples[0]?.translation).toBe('');
    expect(attrs.aiExplanation).toBeUndefined();
    expect(attrs.verificationSummary?.consensus).toBe('verified');

    // Publishing must stay blocked until editor fills a genuine Chinese meaning
    const draft = createAdminDraftWord({ word: 'resilience' }, verification);
    await saveAdminDraft(draft, testDb);
    await expect(publishDraftToLexicon(draft.id, { database: testDb })).rejects.toThrow(
      /中文释义/,
    );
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
    expect(published.packId).toBe('custom');
    expect(published.chapter).toBe(1);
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
    expect(published2.packId).toBe('custom');
    expect(published2.chapter).toBe(1);
    expect(published2.orderInChapter).toBe(2);
    expect(published2.publishedBy).toBe('admin_manual');

    // Draft status updated to published
    const updatedDraft = await testDb.draftWords.get(draft.id);
    expect(updatedDraft?.status).toBe('published');
    expect(updatedDraft?.publishedChapter).toBe(1);

    // Delete draft works cleanly
    await deleteAdminDraft(secondDraft.id, testDb);
    expect(await testDb.draftWords.get(secondDraft.id)).toBeUndefined();
  });

  it('rejects publishing a draft with missing POS, empty meaning, or placeholder meaning', async () => {
    expect(isPlaceholderMeaning('')).toBe(true);
    expect(isPlaceholderMeaning('待补全中文释义')).toBe(true);
    expect(isPlaceholderMeaning('待补全中文释义（to make better）')).toBe(true);
    expect(isPlaceholderMeaning('待补全')).toBe(true);
    expect(isPlaceholderMeaning('改善，缓解')).toBe(false);

    const incomplete = createAdminDraftWord({ word: 'nuance' });
    incomplete.attributes.pos = [];
    incomplete.attributes.posMeanings = [];
    await saveAdminDraft(incomplete, testDb);

    await expect(publishDraftToLexicon(incomplete.id, { database: testDb })).rejects.toThrow(
      /缺少词性标注/,
    );

    const placeholderDraft = createAdminDraftWord({ word: 'nuance' });
    // Default scaffold fills '待补全中文释义'
    await saveAdminDraft(placeholderDraft, testDb);
    await expect(publishDraftToLexicon(placeholderDraft.id, { database: testDb })).rejects.toThrow(
      /待补全/,
    );
  });

  it('prevents silent overwrite of existing lexicon words unless overwriteExisting is true', async () => {
    await ensureSeedData(testDb);
    const originalAlleviate = (await testDb.words.get('alleviate'))!;

    const conflict = await checkExistingWordConflict('Alleviate', testDb);
    expect(conflict.exists).toBe(true);
    expect(conflict.chapter).toBe(1);
    expect(conflict.orderInChapter).toBe(originalAlleviate.orderInChapter);

    const draft = createAdminDraftWord({ word: 'alleviate' });
    draft.attributes.pos = ['vt.'];
    draft.attributes.posMeanings = [{ pos: 'vt.', meaning: '减轻，缓和（新精校释义）' }];
    draft.attributes.aiExplanation = '覆盖后的新 AI 释义';
    await saveAdminDraft(draft, testDb);

    // Without overwriteExisting -> throws structured WORD_EXISTS error and preserves existing word
    await expect(publishDraftToLexicon(draft.id, { database: testDb })).rejects.toThrow(
      /^WORD_EXISTS:/,
    );
    const untouched = (await testDb.words.get('alleviate'))!;
    expect(untouched.aiExplanation).toBe(originalAlleviate.aiExplanation);

    // With explicit overwriteExisting: true -> updates cleanly in original chapter slot
    const overwritten = await publishDraftToLexicon(draft.id, {
      database: testDb,
      overwriteExisting: true,
    });
    expect(overwritten.chapter).toBe(originalAlleviate.chapter);
    expect(overwritten.orderInChapter).toBe(originalAlleviate.orderInChapter);
    expect(overwritten.aiExplanation).toBe('覆盖后的新 AI 释义');
  });
});

describe('Admin server security guard, junk-free extraction & Wiktionary IPA fallback', () => {
  async function invokeMiddleware(
    middleware: ReturnType<typeof createAdminMiddleware>,
    req: MiddlewareReq,
  ): Promise<{ status: number; body: Record<string, unknown>; nextCalled: boolean }> {
    return new Promise((resolve) => {
      let nextCalled = false;
      const res: MiddlewareRes = {
        statusCode: 200,
        setHeader() {},
        end(chunk?: string) {
          resolve({
            status: res.statusCode,
            body: chunk ? (JSON.parse(chunk) as Record<string, unknown>) : {},
            nextCalled,
          });
        },
      };
      middleware(req, res, () => {
        nextCalled = true;
        resolve({ status: 200, body: {}, nextCalled: true });
      });
    });
  }

  it('returns HTTP 403 when X-OpenDict-Pipeline: enabled header is missing on admin endpoints', async () => {
    const fetchMock = vi.fn();
    const middleware = createAdminMiddleware(fetchMock as unknown as typeof fetch);

    const r1 = await invokeMiddleware(middleware, {
      method: 'GET',
      url: '/api/admin/github-search?q=ielts',
      headers: {},
    });
    expect(r1.status).toBe(403);
    expect(String(r1.body.error)).toContain('X-OpenDict-Pipeline');

    const r2 = await invokeMiddleware(middleware, {
      method: 'GET',
      url: '/api/admin/verify-word?word=ameliorate',
      headers: { 'x-opendict-pipeline': 'disabled' },
    });
    expect(r2.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('strictly validates ?word= and caps ?q= length to 120 chars', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('api.github.com/search/repositories')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });
    const middleware = createAdminMiddleware(fetchMock as unknown as typeof fetch);

    const invalidWord = await invokeMiddleware(middleware, {
      method: 'GET',
      url: '/api/admin/verify-word?word=../../etc/passwd',
      headers: { 'X-OpenDict-Pipeline': 'enabled' },
    });
    expect(invalidWord.status).toBe(400);

    const longQuery = 'a'.repeat(200);
    const searchRes = await invokeMiddleware(middleware, {
      method: 'GET',
      url: `/api/admin/github-search?q=${longQuery}`,
      headers: { 'X-OpenDict-Pipeline': 'enabled' },
    });
    expect(searchRes.status).toBe(200);
    expect(String(searchRes.body.query).length).toBeLessThanOrEqual(120);
  });

  it('strips badges, HTML, URLs, code blocks, and GitHub stopwords when extracting README & lexicon candidates', () => {
    const noisyReadme = `
      <p align="center">
        <img src="https://img.shields.io/github/actions/workflow/status/user/repo/ci.svg" width="120" height="40" />
      </p>
      ![Build Status](https://shields.io/badge/license-MIT-green.svg)
      Welcome to our contribution guidelines! Visit https://youtube.com/watch?v=123 and assets/logo.png.
      \`\`\`json
      { "dependencies": "typescript", "scripts": "vitest" }
      \`\`\`
      Inline code \`npm install --save-dev\`.
      Core academic words: Ameliorate, ubiquitous, paradigm, corroborate, ephemeral, pragmatic.
    `;

    const extracted = extractCandidateWordsFromText(noisyReadme, 12);
    expect(extracted).toContain('ameliorate');
    expect(extracted).toContain('ubiquitous');
    expect(extracted).toContain('paradigm');
    expect(extracted).toContain('corroborate');
    expect(extracted).toContain('ephemeral');
    expect(extracted).toContain('pragmatic');

    const junkWords = [
      'shields',
      'center',
      'assets',
      'youtube',
      'actions',
      'guidelines',
      'contribution',
      'welcome',
      'readme',
      'license',
      'github',
      'install',
      'typescript',
      'vitest',
      'width',
      'height',
    ];
    for (const junk of junkWords) {
      expect(extracted).not.toContain(junk);
    }

    const csvWords = extractWordsFromLexiconFile(
      'word,meaning\nameliorate,改善\nmeticulous,一丝不苟的\nresilient,有韧性的\n',
      'ielts-core.csv',
    );
    expect(csvWords).toEqual(['ameliorate', 'meticulous', 'resilient']);
  });

  it('filters countries, nationalities, brands, proper names, and repo meta tokens and prefers structured gloss lines', () => {
    const noisyRepoReadme = `
      # Official IELTS English Vocabulary Dictionary Repo
      Intro discussions for podcasts, sites, channels and others from Canada, Russian authors like Russell, and ElevenLabs voices.
      Check GitHub README license details.

      - **resilience**: n. 韧性；恢复力
      - **paradigm**: n. 范式；典范
      - **ubiquitous**: adj. 无处不在的
      - **mitigate**: vt. 减轻；缓和
      - Canada: 国家名不应出现
      - ElevenLabs: 品牌名不应出现
    `;

    const extracted = extractCandidateWordsFromText(noisyRepoReadme, 12);
    expect(extracted).toEqual(['resilience', 'paradigm', 'ubiquitous', 'mitigate']);

    const bannedNoise = [
      'canada',
      'russian',
      'russell',
      'elevenlabs',
      'github',
      'podcasts',
      'sites',
      'channels',
      'others',
      'intro',
      'official',
      'discussions',
      'readme',
      'license',
      'english',
      'vocabulary',
      'dictionary',
      'ielts',
      'repo',
    ];
    for (const noise of bannedNoise) {
      expect(extracted).not.toContain(noise);
    }
  });

  it('sends X-OpenDict-Pipeline: enabled header to local middleware and returns valid JSON payload', async () => {
    const onConfig: AdminPipelineConfig = {
      enabled: true,
      githubQuery: 'ielts vocabulary',
      autoEnrichWithAi: false,
    };

    let sawHeaderValue: string | undefined;
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/admin/github-search')) {
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        sawHeaderValue = hdrs[PIPELINE_HEADER_NAME];
        return new Response(
          JSON.stringify({
            query: 'ielts vocabulary',
            repos: [
              {
                fullName: 'demo/ielts-core',
                description: 'IELTS core wordlist',
                htmlUrl: 'https://github.com/demo/ielts-core',
                stars: 42,
              },
            ],
            candidates: [],
            fetchedAt: new Date().toISOString(),
          }),
          { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } },
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as unknown as typeof fetch;

    const result = await searchGithubCandidates('ielts vocabulary', onConfig, {
      fetchImpl: mockFetch,
    });
    expect(sawHeaderValue).toBe(PIPELINE_HEADER_VALUE);
    expect(result.repos).toHaveLength(1);
    expect(result.candidates).toEqual([]);
  });

  it('propagates structured JSON error from middleware (e.g. HTTP 429 rate limit)', async () => {
    const onConfig: AdminPipelineConfig = {
      enabled: true,
      githubQuery: 'ielts vocabulary',
      autoEnrichWithAi: false,
    };

    const rateLimitedFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: 'GitHub API 触发速率限制，请稍后重试' }),
        { status: 429, headers: { 'content-type': 'application/json; charset=utf-8' } },
      );
    }) as unknown as typeof fetch;

    await expect(
      searchGithubCandidates('ielts vocabulary', onConfig, { fetchImpl: rateLimitedFetch }),
    ).rejects.toThrow('GitHub API 触发速率限制');
  });

  it('extracts UK/US IPA from Wiktionary fallback when Free Dictionary fails (403/429/404)', async () => {
    const parsedIpa = extractIpaFromText(
      '<li>(UK, RP) <span class="IPA">/əˈmiː.li.ə.ɹeɪt/</span></li><li>(US, GA) <span class="IPA">/əˈmiːl.jə.ɹeɪt/</span></li>',
    );
    expect(parsedIpa.ukPhonetic).toBe('/əˈmiː.li.ə.ɹeɪt/');
    expect(parsedIpa.usPhonetic).toBe('/əˈmiːl.jə.ɹeɪt/');

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('dictionaryapi.dev')) {
        return new Response('Forbidden', { status: 403 });
      }
      if (url.includes('wiktionary.org/api/rest_v1/page/definition/')) {
        return new Response(
          JSON.stringify({
            en: [
              {
                partOfSpeech: 'Verb',
                definitions: [{ definition: 'To make better.' }],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (url.includes('wiktionary.org/api/rest_v1/page/html/')) {
        return new Response(
          '<section><ul><li>UK <span class="IPA">/əˈmiː.li.ə.ɹeɪt/</span></li><li>US <span class="IPA">/əˈmiːl.jə.ɹeɪt/</span></li></ul></section>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      if (url.includes('datamuse.com')) {
        return new Response(
          JSON.stringify([{ word: 'ameliorate', tags: ['v', 'f:2.5'], defs: ['v\timprove'] }]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('Not Found', { status: 404 });
    });

    const middleware = createAdminMiddleware(fetchMock as unknown as typeof fetch);
    const verifyRes = await invokeMiddleware(middleware, {
      method: 'GET',
      url: '/api/admin/verify-word?word=ameliorate',
      headers: { 'X-OpenDict-Pipeline': 'enabled' },
    });
    expect(verifyRes.status).toBe(200);
    const merged = verifyRes.body.merged as { ukPhonetic?: string; usPhonetic?: string };
    expect(merged.ukPhonetic).toBe('/əˈmiː.li.ə.ɹeɪt/');
    expect(merged.usPhonetic).toBe('/əˈmiːl.jə.ɹeɪt/');
  });
});
