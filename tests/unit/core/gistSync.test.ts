import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OpenDictDB,
  ensureSeedData,
  getSettings,
  saveCheckPlan,
  saveSettings,
} from '../../../src/db';
import {
  GIST_SYNC_DESCRIPTION,
  GIST_SYNC_FILENAME,
  GistSyncError,
  findExistingSyncGist,
  isAllowedGistRawUrl,
  mergeSyncBackupIntoDb,
  pullSyncFromGist,
  pushSyncToGist,
  requestPersistentStorage,
  syncWithGist,
  validateGistToken,
} from '../../../src/core/gistSync';
import { buildExportBackup, buildGistSyncBackupV3 } from '../../../src/core/exporter';
import { applyReviewToWord } from '../../../src/core/srs';
import type {
  AiCacheEntry,
  AiCheckPlan,
  ArchivedWordProgress,
  CloudSyncConfig,
  ExportBackupPayload,
  GistSyncBackupV3,
  InstalledPackRecord,
  QuizSessionRecord,
  WordEntry,
} from '../../../src/types';

let testDb: OpenDictDB;

function makeJsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...(headers ?? {}),
    },
  });
}

function makeWord(overrides: Partial<WordEntry> & { id: string; word: string }): WordEntry {
  return {
    chapter: 1,
    orderInChapter: 1,
    letterStructure: overrides.word,
    phonetics: { uk: '/tɛst/', us: '/tɛst/' },
    pos: ['vt.'],
    posMeanings: [{ pos: 'vt.', meaning: '测试词义' }],
    frequency: 'high',
    isHighFreq: true,
    topics: ['general'],
    collocations: [{ phrase: `${overrides.word} case`, meaning: '测试搭配' }],
    examples: [{ sentence: `This is ${overrides.word}.`, translation: '这是测试例句。' }],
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
    source: 'import',
    publishedBy: 'import',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const BASE_SYNC_CONFIG: CloudSyncConfig = {
  enabled: true,
  provider: 'github_gist',
  token: 'ghp_test_token_1234567890',
  gistId: '',
  autoSync: true,
};

beforeEach(() => {
  testDb = new OpenDictDB(`OpenDictGistSync_${Date.now()}_${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await testDb.delete();
});

describe('requestPersistentStorage', () => {
  it('returns unsupported cleanly when navigator.storage is unavailable', async () => {
    const originalStorage = navigator.storage;
    Object.defineProperty(navigator, 'storage', {
      value: undefined,
      configurable: true,
    });
    try {
      const res = await requestPersistentStorage();
      expect(res).toEqual({ supported: false, persisted: false });
    } finally {
      Object.defineProperty(navigator, 'storage', {
        value: originalStorage,
        configurable: true,
      });
    }
  });

  it('skips persist() when already persisted, and calls persist() otherwise', async () => {
    const originalStorage = navigator.storage;
    const persisted = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const persist = vi.fn().mockResolvedValueOnce(true);

    Object.defineProperty(navigator, 'storage', {
      value: { persisted, persist },
      configurable: true,
    });
    try {
      const res1 = await requestPersistentStorage();
      expect(res1).toEqual({ supported: true, persisted: true });
      expect(persist).not.toHaveBeenCalled();

      const res2 = await requestPersistentStorage();
      expect(res2).toEqual({ supported: true, persisted: true });
      expect(persist).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(navigator, 'storage', {
        value: originalStorage,
        configurable: true,
      });
    }
  });

  it('catches storage API exceptions cleanly without throwing', async () => {
    const originalStorage = navigator.storage;
    Object.defineProperty(navigator, 'storage', {
      value: {
        persisted: vi.fn().mockRejectedValue(new Error('SecurityError')),
        persist: vi.fn(),
      },
      configurable: true,
    });
    try {
      const res = await requestPersistentStorage();
      expect(res).toEqual({ supported: true, persisted: false });
    } finally {
      Object.defineProperty(navigator, 'storage', {
        value: originalStorage,
        configurable: true,
      });
    }
  });
});

describe('validateGistToken & findExistingSyncGist', () => {
  it('throws MISSING_TOKEN when token is empty', async () => {
    await expect(validateGistToken('   ')).rejects.toMatchObject({
      name: 'GistSyncError',
      code: 'MISSING_TOKEN',
    });
  });

  it('validates token against GET /user with Bearer auth header and maps HTTP errors', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makeJsonResponse({ login: 'octocat' }, 200))
      .mockResolvedValueOnce(makeJsonResponse({ message: 'Bad credentials' }, 401))
      .mockResolvedValueOnce(
        makeJsonResponse({ message: 'API rate limit exceeded' }, 403, {
          'x-ratelimit-remaining': '0',
        }),
      )
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const ok = await validateGistToken('ghp_valid_token_999');
    expect(ok).toEqual({ ok: true, login: 'octocat' });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://api.github.com/user',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer ghp_valid_token_999',
          Accept: 'application/vnd.github+json',
        }),
      }),
    );

    await expect(validateGistToken('ghp_bad')).rejects.toMatchObject({
      code: 'AUTH_ERROR',
      status: 401,
    });

    await expect(validateGistToken('ghp_limited')).rejects.toMatchObject({
      code: 'RATE_LIMIT',
      status: 403,
    });

    await expect(validateGistToken('ghp_offline')).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
  });

  it('auto-discovers existing sync gist containing opendict-sync.json or returns null', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        makeJsonResponse([
          { id: 'other-gist', files: { 'notes.md': {} } },
          { id: 'sync-gist-42', files: { [GIST_SYNC_FILENAME]: { filename: GIST_SYNC_FILENAME } } },
        ]),
      )
      .mockResolvedValueOnce(makeJsonResponse([{ id: 'only-other', files: { 'a.txt': {} } }]));

    const found = await findExistingSyncGist('ghp_valid_token_999');
    expect(found).toBe('sync-gist-42');

    const notFound = await findExistingSyncGist('ghp_valid_token_999');
    expect(notFound).toBeNull();
  });
});

describe('mergeSyncBackupIntoDb - timestamp-based smart merge & secret isolation', () => {
  it('merges newer incoming words, preserves local newer words with OR-merged learnedInChapter, upserts cache/plans/sessions, and never touches secrets', async () => {
    await saveSettings(
      {
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api-inference.modelscope.cn/v1',
          apiKey: 'ms-local-device-secret',
          model: 'Qwen/Qwen3.8-Flash-Next',
          fallback: {
            enabled: true,
            provider: 'openai_compatible',
            baseUrl: 'https://api.siliconflow.cn/v1',
            apiKey: 'sf-local-fallback-secret',
            model: 'Qwen/Qwen2.5-7B-Instruct',
          },
        },
        cloudSync: {
          enabled: true,
          provider: 'github_gist',
          token: 'ghp_local_token_keep_me',
          gistId: 'local-gist-id',
          autoSync: true,
        },
        adminPipeline: {
          enabled: false,
          githubQuery: 'ielts',
          autoEnrichWithAi: false,
        },
      },
      testDb,
    );

    // Local word A: older than remote -> should adopt remote
    const localOlder = makeWord({
      id: 'alleviate',
      word: 'alleviate',
      bookStatus: 'new',
      inWordbook: false,
      learnedInChapter: false,
      updatedAt: '2026-05-01T10:00:00.000Z',
    });
    // Local word B: newer than remote, but remote had learnedInChapter: true -> keep local SRS, OR-merge learnedInChapter
    const localNewer = makeWord({
      id: 'mitigate',
      word: 'mitigate',
      bookStatus: 'known',
      inWordbook: true,
      learnedInChapter: false,
      srs: {
        reps: 5,
        intervalDays: 21,
        easeFactor: 2.6,
        dueDate: '2026-06-20',
        lastReviewedAt: '2026-05-10T12:00:00.000Z',
        lapses: 0,
      },
      updatedAt: '2026-05-10T12:00:00.000Z',
    });
    // Local-only word C: must NEVER be deleted
    const localOnly = makeWord({
      id: 'localonly',
      word: 'localonly',
      updatedAt: '2026-05-05T00:00:00.000Z',
    });
    await testDb.words.bulkPut([localOlder, localNewer, localOnly]);

    // Remote backup
    const remoteNewer = makeWord({
      id: 'alleviate',
      word: 'alleviate',
      bookStatus: 'forgot',
      inWordbook: true,
      learnedInChapter: true,
      aiExplanation: '来自 iPhone 的精炼 AI 记忆要点',
      srs: {
        reps: 2,
        intervalDays: 1,
        easeFactor: 2.3,
        dueDate: '2026-05-12',
        lastReviewedAt: '2026-05-11T08:00:00.000Z',
        lapses: 1,
      },
      updatedAt: '2026-05-11T08:00:00.000Z',
    });
    const remoteOlder = makeWord({
      id: 'mitigate',
      word: 'mitigate',
      bookStatus: 'fuzzy',
      inWordbook: true,
      learnedInChapter: true,
      srs: {
        reps: 1,
        intervalDays: 1,
        easeFactor: 2.5,
        dueDate: '2026-05-03',
        lastReviewedAt: '2026-05-02T08:00:00.000Z',
        lapses: 1,
      },
      updatedAt: '2026-05-02T08:00:00.000Z',
    });
    const remoteOnly = makeWord({
      id: 'corroborate',
      word: 'corroborate',
      learnedInChapter: true,
      updatedAt: '2026-05-09T09:00:00.000Z',
    });

    const remoteCache: AiCacheEntry = {
      id: 'cache-remote-1',
      type: 'word_analysis',
      targetKey: 'corroborate',
      version: 1,
      isActive: true,
      isLocked: false,
      origin: 'ai',
      payload: { word: 'corroborate' },
      createdAt: '2026-05-09T10:00:00.000Z',
    };
    const remotePlan: AiCheckPlan = {
      id: 'plan-remote-1',
      title: '远程抽查计划',
      summary: '来自另一设备',
      createdAt: '2026-05-09T10:00:00.000Z',
      origin: 'local',
      items: [],
    };
    const remoteQuiz: QuizSessionRecord = {
      id: 'quiz-remote-1',
      mode: 'dictation',
      totalCount: 10,
      correctCount: 9,
      wrongWordIds: ['alleviate'],
      durationSec: 45,
      createdAt: '2026-05-09T10:00:00.000Z',
    };

    const backup: ExportBackupPayload = {
      schemaVersion: 2,
      app: 'OpenDict',
      exportedAt: '2026-05-11T09:00:00.000Z',
      includesApiKey: false,
      words: [remoteNewer, remoteOlder, remoteOnly],
      aiCache: [remoteCache],
      quizSessions: [remoteQuiz],
      checkPlans: [remotePlan],
      draftWords: [],
      settings: {
        ...(await getSettings(testDb)),
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://evil.example/v1',
          apiKey: 'hijack-key',
          model: 'evil-model',
          fallback: {
            enabled: true,
            provider: 'openai_compatible',
            baseUrl: 'https://evil.example/v1',
            apiKey: 'hijack-fallback',
            model: 'evil',
          },
        },
        cloudSync: {
          enabled: false,
          provider: 'github_gist',
          token: 'hijack-token',
          gistId: 'hijack-gist',
          autoSync: false,
        },
        adminPipeline: {
          enabled: true,
          githubQuery: 'evil',
          autoEnrichWithAi: true,
        },
      },
    };

    const result = await mergeSyncBackupIntoDb(backup, testDb);
    expect(result).toEqual({
      mergedWords: 3,
      mergedAiCache: 1,
      mergedCheckPlans: 1,
    });

    const afterAlleviate = (await testDb.words.get('alleviate'))!;
    expect(afterAlleviate.bookStatus).toBe('forgot');
    expect(afterAlleviate.inWordbook).toBe(true);
    expect(afterAlleviate.learnedInChapter).toBe(true);
    expect(afterAlleviate.aiExplanation).toBe('来自 iPhone 的精炼 AI 记忆要点');
    expect(afterAlleviate.srs.reps).toBe(2);

    const afterMitigate = (await testDb.words.get('mitigate'))!;
    expect(afterMitigate.bookStatus).toBe('known');
    expect(afterMitigate.srs.reps).toBe(5);
    expect(afterMitigate.srs.intervalDays).toBe(21);
    expect(afterMitigate.learnedInChapter).toBe(true); // OR-preserved from older remote!

    expect(await testDb.words.get('localonly')).toBeDefined();
    expect(await testDb.words.get('corroborate')).toBeDefined();
    expect(await testDb.aiCache.get('cache-remote-1')).toBeDefined();
    expect(await testDb.checkPlans.get('plan-remote-1')).toBeDefined();
    expect(await testDb.quizSessions.get('quiz-remote-1')).toBeDefined();

    // Local secrets & adminPipeline MUST be completely untouched
    const settingsAfter = await getSettings(testDb);
    expect(settingsAfter.ai.apiKey).toBe('ms-local-device-secret');
    expect(settingsAfter.ai.fallback?.apiKey).toBe('sf-local-fallback-secret');
    expect(settingsAfter.cloudSync.token).toBe('ghp_local_token_keep_me');
    expect(settingsAfter.adminPipeline.enabled).toBe(false);
  });
});

describe('pushSyncToGist, pullSyncFromGist & syncWithGist', () => {
  it('creates a strictly PRIVATE gist on first push, strips all secrets, and persists gistId + lastSyncedAt', async () => {
    await ensureSeedData(testDb);
    await saveSettings(
      {
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api-inference.modelscope.cn/v1',
          apiKey: 'ms-secret-must-not-upload-111',
          model: 'Qwen/Qwen3.8-Flash-Next',
          fallback: {
            enabled: true,
            provider: 'openai_compatible',
            baseUrl: 'https://api.siliconflow.cn/v1',
            apiKey: 'sf-secret-must-not-upload-222',
            model: 'Qwen/Qwen2.5-7B-Instruct',
          },
        },
        cloudSync: {
          ...BASE_SYNC_CONFIG,
          token: 'ghp_secret_must_not_upload_333',
          lastSyncError: '旧的错误信息',
        },
      },
      testDb,
    );

    let capturedBody = '';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      capturedBody = String(init?.body ?? '');
      return makeJsonResponse({ id: 'new-private-gist-999', public: false }, 201);
    });

    const res = await pushSyncToGist(
      { ...BASE_SYNC_CONFIG, token: 'ghp_secret_must_not_upload_333', gistId: '' },
      testDb,
    );

    expect(res.gistId).toBe('new-private-gist-999');
    expect(res.wordCount).toBe(0); // Untouched static builtin words MUST NOT be uploaded in v3
    expect(res.sizeBytes).toBeGreaterThan(100);
    expect(res.sizeBytes).toBeLessThan(10_000);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/gists',
      expect.objectContaining({ method: 'POST' }),
    );

    const parsedRequest = JSON.parse(capturedBody);
    expect(parsedRequest.public).toBe(false);
    expect(parsedRequest.description).toBe(GIST_SYNC_DESCRIPTION);
    expect(parsedRequest.files[GIST_SYNC_FILENAME]).toBeDefined();

    const uploadedContent = String(parsedRequest.files[GIST_SYNC_FILENAME].content);
    expect(uploadedContent).not.toContain('ms-secret-must-not-upload-111');
    expect(uploadedContent).not.toContain('sf-secret-must-not-upload-222');
    expect(uploadedContent).not.toContain('ghp_secret_must_not_upload_333');
    const uploadedJson = JSON.parse(uploadedContent) as GistSyncBackupV3;
    expect(uploadedJson.schemaVersion).toBe(3);
    expect(uploadedJson.includesApiKey).toBe(false);
    expect(uploadedJson.progressItems).toHaveLength(0);
    expect(uploadedJson.customWords).toHaveLength(0);
    expect(uploadedJson.wordbookFallbackWords).toHaveLength(0);
    expect(uploadedJson.settings.ai.apiKey).toBe('');
    expect(uploadedJson.settings.ai.fallback?.apiKey).toBe('');
    expect(uploadedJson.settings.ai.providerKeys).toEqual({});
    expect(uploadedJson.settings.cloudSync.token).toBe('');

    const saved = await getSettings(testDb);
    expect(saved.cloudSync.gistId).toBe('new-private-gist-999');
    expect(saved.cloudSync.lastSyncedAt).toBe(res.syncedAt);
    expect(saved.cloudSync.lastSyncError).toBeUndefined();
  });

  it('throws NOT_FOUND with clear Chinese hint on 404 during PATCH and records lastSyncError', async () => {
    await saveSettings({ cloudSync: { ...BASE_SYNC_CONFIG, gistId: 'deleted-gist' } }, testDb);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse({ message: 'Not Found' }, 404),
    );

    await expect(
      pushSyncToGist({ ...BASE_SYNC_CONFIG, gistId: 'deleted-gist' }, testDb),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof GistSyncError &&
        err.code === 'NOT_FOUND' &&
        err.status === 404 &&
        err.hint.includes('清空 Gist ID')
      );
    });

    const settingsAfter = await getSettings(testDb);
    expect(settingsAfter.cloudSync.lastSyncError).toContain('清空 Gist ID');
  });

  it('pulls truncated remote Gist backup via raw_url after auto-discovering gistId', async () => {
    const remoteDb = new OpenDictDB(`OpenDictRemote_${Date.now()}_${Math.random()}`);
    try {
      await remoteDb.words.put(
        makeWord({
          id: 'ubiquitous',
          word: 'ubiquitous',
          learnedInChapter: true,
          bookStatus: 'known',
          updatedAt: '2026-05-12T10:00:00.000Z',
        }),
      );
      await saveCheckPlan(
        {
          id: 'plan-truncated',
          title: '大文件抽查计划',
          summary: 'via raw_url',
          createdAt: '2026-05-12T10:00:00.000Z',
          origin: 'local',
          items: [],
        },
        remoteDb,
      );
      const remoteBackup = await buildExportBackup({ includeApiKey: false }, remoteDb);
      const remoteJson = JSON.stringify(remoteBackup);

      const fetchMock = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          // 1. findExistingSyncGist
          makeJsonResponse([
            { id: 'discovered-gist-77', files: { [GIST_SYNC_FILENAME]: {} } },
          ]),
        )
        .mockResolvedValueOnce(
          // 2. GET /gists/discovered-gist-77 (truncated!)
          makeJsonResponse({
            id: 'discovered-gist-77',
            files: {
              [GIST_SYNC_FILENAME]: {
                filename: GIST_SYNC_FILENAME,
                truncated: true,
                content: '{"truncated":',
                raw_url: 'https://gist.githubusercontent.com/user/discovered-gist-77/raw/opendict-sync.json',
              },
            },
          }),
        )
        .mockResolvedValueOnce(
          // 3. GET raw_url
          new Response(remoteJson, { status: 200 }),
        );

      const pullRes = await pullSyncFromGist({ ...BASE_SYNC_CONFIG, gistId: '' }, testDb);
      expect(pullRes.foundRemote).toBe(true);
      expect(pullRes.gistId).toBe('discovered-gist-77');
      expect(pullRes.mergedWords).toBe(1);
      expect(pullRes.mergedCheckPlans).toBe(1);

      expect(fetchMock).toHaveBeenNthCalledWith(
        3,
        'https://gist.githubusercontent.com/user/discovered-gist-77/raw/opendict-sync.json',
        expect.objectContaining({ method: 'GET' }),
      );
      // Must NOT send Authorization header to raw_url
      const rawFetchInit = fetchMock.mock.calls[2]?.[1] as RequestInit | undefined;
      expect(rawFetchInit?.headers).toBeUndefined();

      expect((await testDb.words.get('ubiquitous'))?.bookStatus).toBe('known');
      expect(await testDb.checkPlans.get('plan-truncated')).toBeDefined();
      const savedSettings = await getSettings(testDb);
      expect(savedSettings.cloudSync.gistId).toBe('discovered-gist-77');
      expect(savedSettings.cloudSync.lastSyncedAt).toBe(pullRes.syncedAt);
    } finally {
      await remoteDb.delete();
    }
  });

  it('strictly enforces gist.githubusercontent.com HTTPS allowlist for truncated raw_url and never fetches untrusted hosts', async () => {
    expect(
      isAllowedGistRawUrl(
        'https://gist.githubusercontent.com/octocat/gist-1/raw/opendict-sync.json',
      ),
    ).toBe(true);
    expect(isAllowedGistRawUrl('http://gist.githubusercontent.com/octocat/gist-1/raw/a.json')).toBe(
      false,
    );
    expect(isAllowedGistRawUrl('https://evil.example.com/opendict-sync.json')).toBe(false);
    expect(
      isAllowedGistRawUrl('https://gist.githubusercontent.com.evil.com/raw/opendict-sync.json'),
    ).toBe(false);
    expect(
      isAllowedGistRawUrl('https://user:pass@gist.githubusercontent.com/octocat/raw/a.json'),
    ).toBe(false);
    expect(isAllowedGistRawUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedGistRawUrl('')).toBe(false);

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse({
        id: 'evil-gist-1',
        files: {
          [GIST_SYNC_FILENAME]: {
            filename: GIST_SYNC_FILENAME,
            truncated: true,
            content: '{"truncated":',
            raw_url: 'https://attacker.example.com/steal-token.json',
          },
        },
      }),
    );

    await expect(
      pullSyncFromGist({ ...BASE_SYNC_CONFIG, gistId: 'evil-gist-1' }, testDb),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof GistSyncError &&
        err.code === 'INVALID_BACKUP' &&
        err.hint.includes('gist.githubusercontent.com')
      );
    });

    // Only the initial GET /gists/evil-gist-1 call happened; untrusted raw_url was NEVER fetched!
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns foundRemote: false on pull when no sync gist exists, and syncWithGist creates a new private gist', async () => {
    await testDb.words.put(makeWord({ id: 'resilient', word: 'resilient' }));

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makeJsonResponse([])) // findExistingSyncGist -> null
      .mockResolvedValueOnce(makeJsonResponse({ id: 'brand-new-gist-1', public: false }, 201)); // POST /gists

    const syncRes = await syncWithGist({ ...BASE_SYNC_CONFIG, gistId: '' }, testDb);
    expect(syncRes.createdNewGist).toBe(true);
    expect(syncRes.pulledWords).toBe(0);
    expect(syncRes.gistId).toBe('brand-new-gist-1');
    expect(syncRes.wordCount).toBe(1);
  });

  it('syncWithGist performs safe two-way sync: pulls Mac/iPhone remote changes before pushing unified snapshot', async () => {
    // Device A (local): reviewed word 'alleviate'
    const baseAlleviate = makeWord({
      id: 'alleviate',
      word: 'alleviate',
      updatedAt: '2026-05-01T00:00:00.000Z',
    });
    const localReviewed = applyReviewToWord(baseAlleviate, 'known', new Date('2026-05-12T10:00:00.000Z')).updated;
    localReviewed.updatedAt = '2026-05-12T10:00:00.000Z';
    await testDb.words.put(localReviewed);

    // Remote Gist (from Device B): reviewed word 'comply' + older 'alleviate'
    const remoteDb = new OpenDictDB(`OpenDictRemoteTwoWay_${Date.now()}_${Math.random()}`);
    try {
      const remoteComply = makeWord({
        id: 'comply',
        word: 'comply',
        bookStatus: 'forgot',
        inWordbook: true,
        learnedInChapter: true,
        updatedAt: '2026-05-12T11:00:00.000Z',
      });
      await remoteDb.words.bulkPut([baseAlleviate, remoteComply]);
      const remoteBackup = await buildExportBackup({ includeApiKey: false }, remoteDb);

      let patchedPayload = '';
      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          // GET /gists/existing-gist-88
          makeJsonResponse({
            id: 'existing-gist-88',
            files: {
              [GIST_SYNC_FILENAME]: {
                filename: GIST_SYNC_FILENAME,
                truncated: false,
                content: JSON.stringify(remoteBackup),
              },
            },
          }),
        )
        .mockImplementationOnce(async (_url, init) => {
          // PATCH /gists/existing-gist-88
          patchedPayload = String(init?.body ?? '');
          return makeJsonResponse({ id: 'existing-gist-88' }, 200);
        });

      const res = await syncWithGist({ ...BASE_SYNC_CONFIG, gistId: 'existing-gist-88' }, testDb);
      expect(res.createdNewGist).toBe(false);
      expect(res.pulledWords).toBe(1); // 'comply' pulled; older remote 'alleviate' did not overwrite local
      expect(res.wordCount).toBe(2);

      // Verify pushed v3 snapshot contains BOTH local 'alleviate' progress AND remote 'comply'
      const parsedPatch = JSON.parse(patchedPayload);
      const pushedBackup = JSON.parse(parsedPatch.files[GIST_SYNC_FILENAME].content) as GistSyncBackupV3;
      expect(pushedBackup.schemaVersion).toBe(3);
      const pushedAlleviate = pushedBackup.progressItems.find((w) => w.id === 'alleviate');
      const pushedComply = pushedBackup.progressItems.find((w) => w.id === 'comply');
      expect(pushedAlleviate?.bookStatus).toBe('known');
      expect(pushedComply?.bookStatus).toBe('forgot');
      expect(pushedComply?.inWordbook).toBe(true);
      expect(pushedBackup.customWords.find((w) => w.id === 'alleviate')).toBeDefined();
      expect(pushedBackup.customWords.find((w) => w.id === 'comply')).toBeDefined();
    } finally {
      await remoteDb.delete();
    }
  });
});

describe('schemaVersion 3 slim cloud sync', () => {
  it('buildGistSyncBackupV3 excludes 400+ untouched static words, keeps only 5 studied progressItems, filters aiCache, builds optional wordbook fallback, merges archivedProgress, and ALWAYS strips secrets', async () => {
    await saveSettings(
      {
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api-inference.modelscope.cn/v1',
          apiKey: 'ms-v3-secret-key-alpha',
          model: 'Qwen/Qwen3.8-Flash-Next',
          fallback: {
            enabled: true,
            provider: 'openai_compatible',
            baseUrl: 'https://qianfan.baidubce.com/v2',
            apiKey: 'qf-v3-fallback-secret-beta',
            model: 'ernie-5.5-flash-preview',
          },
          providerKeys: {
            modelscope: 'ms-vault-secret-gamma',
            deepseek: 'ds-vault-secret-delta',
          },
        },
        cloudSync: {
          ...BASE_SYNC_CONFIG,
          token: 'ghp_v3_token_secret_epsilon',
        },
      },
      testDb,
    );

    const staticWords: WordEntry[] = [];
    for (let i = 0; i < 420; i += 1) {
      const isOptional = i >= 220;
      const isStudied = i < 3 || i === 250 || i === 251;
      const isWordbookOptional = i === 250;
      const isWordbookCore = i === 1;
      const isNoted = i === 2;
      staticWords.push(
        makeWord({
          id: `static-word-${i}`,
          word: `staticword${i}`,
          packId: isOptional ? 'ielts-listening-scenarios' : 'ielts-core',
          chapter: Math.floor(i / 20) + 1,
          orderInChapter: (i % 20) + 1,
          source: 'builtin',
          publishedBy: 'builtin',
          collocations: [
            { phrase: `collocation-${i}-a`, meaning: '长搭配释义'.repeat(4) },
            { phrase: `collocation-${i}-b`, meaning: '长搭配释义'.repeat(4) },
            { phrase: `collocation-${i}-c`, meaning: '长搭配释义'.repeat(4) },
          ],
          examples: [
            {
              sentence: `Long static dictionary example sentence number ${i} for testing slim sync size.`,
              translation: '非常长的静态例句中文翻译内容用于验证瘦身同步体积。',
            },
          ],
          derivatives: [{ word: `deriv${i}`, pos: 'n.', meaning: '派生词' }],
          learnedInChapter: isStudied && !isNoted,
          inWordbook: isWordbookOptional || isWordbookCore,
          bookStatus: i === 0 ? 'known' : i === 250 ? 'forgot' : 'new',
          notes: isNoted ? '容易拼错，重点记忆' : undefined,
          createdAt: '2025-01-01T00:00:00.000Z',
          updatedAt: isStudied ? '2026-06-01T08:00:00.000Z' : '2025-01-01T00:00:00.000Z',
        }),
      );
    }

    const customWord = makeWord({
      id: 'my-custom-word',
      word: 'perspicacious',
      packId: 'custom',
      source: 'manual',
      publishedBy: 'admin_manual',
    });

    await testDb.words.bulkPut([...staticWords, customWord]);

    const archivedItem: ArchivedWordProgress = {
      id: 'archived-reading-word',
      packId: 'ielts-academic-75',
      learnedInChapter: true,
      inWordbook: false,
      bookStatus: 'known',
      srs: {
        reps: 3,
        intervalDays: 10,
        easeFactor: 2.5,
        dueDate: '2026-07-01',
        lastReviewedAt: '2026-06-02T00:00:00.000Z',
        lapses: 0,
      },
      updatedAt: '2026-06-02T00:00:00.000Z',
    };
    await testDb.archivedProgress.put(archivedItem);

    await testDb.installedPacks.bulkPut([
      {
        packId: 'ielts-core',
        version: '1.0.0',
        status: 'installed',
        installedAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
        installedShards: ['s01'],
        totalShards: 12,
        loadedWords: 4000,
        totalWords: 4000,
      },
      {
        packId: 'ielts-listening-scenarios',
        version: '1.0.0',
        status: 'installed',
        installedAt: '2026-05-02T00:00:00.000Z',
        updatedAt: '2026-05-02T00:00:00.000Z',
        installedShards: ['l01'],
        totalShards: 4,
        loadedWords: 1200,
        totalWords: 1200,
      },
      {
        packId: 'ielts-foundation-cet',
        version: '1.0.0',
        status: 'uninstalled',
        updatedAt: '2026-05-03T00:00:00.000Z',
        installedShards: [],
        totalShards: 7,
        loadedWords: 0,
        totalWords: 2500,
      },
    ]);

    await testDb.aiCache.bulkPut([
      {
        id: 'curated-unlocked',
        type: 'word_analysis',
        targetKey: 'static-word-0',
        version: 1,
        isActive: true,
        isLocked: false,
        origin: 'curated',
        payload: { big: 'x'.repeat(2000) },
        createdAt: '2025-01-01T00:00:00.000Z',
      },
      {
        id: 'curated-locked',
        type: 'word_analysis',
        targetKey: 'static-word-1',
        version: 1,
        isActive: true,
        isLocked: true,
        origin: 'curated',
        payload: { locked: true },
        createdAt: '2026-05-01T00:00:00.000Z',
      },
      {
        id: 'user-ai',
        type: 'word_paraphrase',
        targetKey: 'static-word-2',
        version: 1,
        isActive: true,
        isLocked: false,
        origin: 'ai',
        payload: { generated: true },
        createdAt: '2026-05-02T00:00:00.000Z',
      },
    ]);

    // Even if includeApiKey: true is passed, Gist v3 sync MUST strip all secrets
    const payload = await buildGistSyncBackupV3({ database: testDb, includeApiKey: true });
    const serialized = JSON.stringify(payload);

    expect(payload.schemaVersion).toBe(3);
    expect(payload.app).toBe('OpenDict');
    expect(payload.includesApiKey).toBe(false);
    expect(payload.settings.ai.apiKey).toBe('');
    expect(payload.settings.ai.fallback?.apiKey).toBe('');
    expect(payload.settings.ai.providerKeys).toEqual({});
    expect(payload.settings.cloudSync.token).toBe('');
    expect(serialized).not.toContain('ms-v3-secret-key-alpha');
    expect(serialized).not.toContain('qf-v3-fallback-secret-beta');
    expect(serialized).not.toContain('ms-vault-secret-gamma');
    expect(serialized).not.toContain('ds-vault-secret-delta');
    expect(serialized).not.toContain('ghp_v3_token_secret_epsilon');

    // Only the 5 studied static words + 1 archived progress item
    expect(payload.progressItems).toHaveLength(6);
    expect(payload.progressItems.map((p) => p.id).sort()).toEqual([
      'archived-reading-word',
      'static-word-0',
      'static-word-1',
      'static-word-2',
      'static-word-250',
      'static-word-251',
    ]);
    // Untouched static dictionary bodies MUST NOT appear
    expect(serialized).not.toContain('staticword400');
    expect(serialized).not.toContain('Long static dictionary example sentence number 300');

    // Only custom/admin word in customWords (NOT the 5 studied builtin words!)
    expect(payload.customWords.map((w) => w.id)).toEqual(['my-custom-word']);

    // wordbookFallbackWords includes optional pack wordbook item only (not ielts-core)
    expect(payload.wordbookFallbackWords.map((w) => w.id)).toEqual(['static-word-250']);
    expect(payload.wordbookFallbackWords[0].derivatives).toEqual([]);
    expect(payload.wordbookFallbackWords[0].collocations.length).toBeLessThanOrEqual(2);
    expect(payload.wordbookFallbackWords[0].examples.length).toBeLessThanOrEqual(1);

    // installedPacks excludes 'uninstalled'
    expect(payload.installedPacks.map((p) => p.packId).sort()).toEqual([
      'ielts-core',
      'ielts-listening-scenarios',
    ]);

    // aiCache includes only origin === 'ai' or isLocked === true
    expect(payload.aiCache.map((c) => c.id).sort()).toEqual(['curated-locked', 'user-ai']);

    // Payload stays tiny despite 420+ static words
    expect(new TextEncoder().encode(serialized).byteLength).toBeLessThan(12_000);
  });

  it('includes learned AND isUserEdited builtin/optional words in customWords during Gist v3 export', async () => {
    await testDb.words.put(
      makeWord({
        id: 'edited-studied-core',
        word: 'editedstudiedcore',
        packId: 'ielts-core',
        source: 'builtin',
        publishedBy: 'builtin',
        learnedInChapter: true,
        isUserEdited: true,
        posMeanings: [{ pos: 'vt.', meaning: '已学后手动修订的释义' }],
        updatedAt: '2026-12-30T00:00:00.000Z',
      }),
    );
    const payload = await buildGistSyncBackupV3({ database: testDb });
    expect(payload.customWords.some((w) => w.id === 'edited-studied-core')).toBe(true);
    expect(payload.progressItems.some((p) => p.id === 'edited-studied-core')).toBe(true);
  });

  it('v3 pull restores progress, customWords, wordbookFallbackWords, archives uninstalled optional pack progress, and marks missing packs as missing_from_sync', async () => {
    // Seed local DB with 1 core word (newer than remote) + 1 core word (older than remote)
    // + 1 already-installed optional pack (`ielts-writing-speaking`)
    await testDb.words.bulkPut([
      makeWord({
        id: 'core-newer',
        word: 'corenewer',
        packId: 'ielts-core',
        source: 'builtin',
        publishedBy: 'builtin',
        bookStatus: 'known',
        inWordbook: true,
        learnedInChapter: false,
        updatedAt: '2026-06-10T10:00:00.000Z',
        posMeanings: [{ pos: 'n.', meaning: '本地完整释义保留' }],
      }),
      makeWord({
        id: 'core-older',
        word: 'coreolder',
        packId: 'ielts-core',
        source: 'builtin',
        publishedBy: 'builtin',
        bookStatus: 'new',
        inWordbook: false,
        learnedInChapter: false,
        updatedAt: '2026-05-01T00:00:00.000Z',
        posMeanings: [{ pos: 'vt.', meaning: '本地完整静态释义必须保留' }],
      }),
      makeWord({
        id: 'writing-full',
        word: 'writingfull',
        packId: 'ielts-writing-speaking',
        source: 'builtin',
        publishedBy: 'builtin',
        bookStatus: 'new',
        inWordbook: true,
        updatedAt: '2026-05-01T00:00:00.000Z',
        posMeanings: [{ pos: 'adj.', meaning: '本地已装完整词条不应被回退快照覆盖' }],
      }),
    ]);

    const installedWriting: InstalledPackRecord = {
      packId: 'ielts-writing-speaking',
      version: '1.0.0',
      status: 'installed',
      installedAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      installedShards: ['w01'],
      totalShards: 5,
      loadedWords: 1500,
      totalWords: 1500,
    };
    await testDb.installedPacks.put(installedWriting);

    const remoteV3: GistSyncBackupV3 = {
      schemaVersion: 3,
      app: 'OpenDict',
      exportedAt: '2026-06-11T00:00:00.000Z',
      includesApiKey: false,
      installedPacks: [
        {
          packId: 'ielts-core',
          version: '1.0.0',
          status: 'installed',
          installedAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
          installedShards: ['c01'],
          totalShards: 12,
          loadedWords: 4000,
          totalWords: 4000,
        },
        {
          packId: 'ielts-listening-scenarios',
          version: '1.2.0',
          status: 'installed',
          installedAt: '2026-06-05T00:00:00.000Z',
          updatedAt: '2026-06-05T00:00:00.000Z',
          installedShards: ['l01', 'l02', 'l03', 'l04'],
          totalShards: 4,
          loadedWords: 1200,
          totalWords: 1200,
        },
        {
          packId: 'ielts-writing-speaking',
          version: '1.0.0',
          status: 'installed',
          installedAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-06-05T00:00:00.000Z',
          installedShards: ['w01'],
          totalShards: 5,
          loadedWords: 1500,
          totalWords: 1500,
        },
      ],
      progressItems: [
        {
          id: 'core-newer',
          packId: 'ielts-core',
          learnedInChapter: true,
          inWordbook: false,
          bookStatus: 'forgot',
          srs: { reps: 1, intervalDays: 1, easeFactor: 2.5, dueDate: '2026-05-10', lapses: 1 },
          updatedAt: '2026-05-09T00:00:00.000Z',
        },
        {
          id: 'core-older',
          packId: 'ielts-core',
          learnedInChapter: true,
          inWordbook: true,
          bookStatus: 'fuzzy',
          srs: { reps: 2, intervalDays: 3, easeFactor: 2.4, dueDate: '2026-06-15', lapses: 0 },
          notes: '来自 Mac 的备注',
          updatedAt: '2026-06-09T00:00:00.000Z',
        },
        {
          id: 'listen-uninstalled-word',
          packId: 'ielts-listening-scenarios',
          learnedInChapter: true,
          inWordbook: false,
          bookStatus: 'known',
          srs: { reps: 4, intervalDays: 14, easeFactor: 2.6, dueDate: '2026-06-25', lapses: 0 },
          notes: '听力常考拼写',
          updatedAt: '2026-06-08T00:00:00.000Z',
        },
      ],
      customWords: [
        makeWord({
          id: 'remote-custom-1',
          word: 'serendipity',
          packId: 'custom',
          source: 'manual',
          publishedBy: 'admin_manual',
          updatedAt: '2026-06-07T00:00:00.000Z',
        }),
      ],
      wordbookFallbackWords: [
        makeWord({
          id: 'listen-wordbook-fallback',
          word: 'accommodation',
          packId: 'ielts-listening-scenarios',
          source: 'builtin',
          publishedBy: 'builtin',
          inWordbook: true,
          bookStatus: 'forgot',
          updatedAt: '2026-06-06T00:00:00.000Z',
        }),
        makeWord({
          id: 'writing-full',
          word: 'writingfull',
          packId: 'ielts-writing-speaking',
          source: 'builtin',
          publishedBy: 'builtin',
          inWordbook: true,
          bookStatus: 'fuzzy',
          posMeanings: [{ pos: 'adj.', meaning: '精简快照' }],
          updatedAt: '2026-06-06T00:00:00.000Z',
        }),
      ],
      aiCache: [],
      checkPlans: [],
      quizSessions: [],
      draftWords: [],
      settings: await getSettings(testDb),
    };

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse({
        id: 'v3-gist-1',
        files: {
          [GIST_SYNC_FILENAME]: {
            filename: GIST_SYNC_FILENAME,
            truncated: false,
            content: JSON.stringify(remoteV3),
          },
        },
      }),
    );

    const pullRes = await pullSyncFromGist({ ...BASE_SYNC_CONFIG, gistId: 'v3-gist-1' }, testDb);
    expect(pullRes.foundRemote).toBe(true);
    expect(pullRes.mergedWords).toBe(6);
    expect(fetchMock).toHaveBeenCalledTimes(1); // NEVER auto-downloads packs!

    // Newer local word keeps local bookStatus/inWordbook, OR-merges learnedInChapter
    const coreNewer = (await testDb.words.get('core-newer'))!;
    expect(coreNewer.bookStatus).toBe('known');
    expect(coreNewer.inWordbook).toBe(true);
    expect(coreNewer.learnedInChapter).toBe(true);
    expect(coreNewer.posMeanings[0].meaning).toBe('本地完整释义保留');

    // Older local word adopts remote progress while preserving full local dictionary content
    const coreOlder = (await testDb.words.get('core-older'))!;
    expect(coreOlder.bookStatus).toBe('fuzzy');
    expect(coreOlder.inWordbook).toBe(true);
    expect(coreOlder.learnedInChapter).toBe(true);
    expect(coreOlder.notes).toBe('来自 Mac 的备注');
    expect(coreOlder.posMeanings[0].meaning).toBe('本地完整静态释义必须保留');

    // Custom word & wordbook fallback word are immediately usable offline
    expect(await testDb.words.get('remote-custom-1')).toBeDefined();
    const fallbackWord = (await testDb.words.get('listen-wordbook-fallback'))!;
    expect(fallbackWord.inWordbook).toBe(true);
    expect(fallbackWord.bookStatus).toBe('forgot');

    // Existing full optional pack word keeps its full definition even when fallback snapshot is newer
    const writingFull = (await testDb.words.get('writing-full'))!;
    expect(writingFull.bookStatus).toBe('fuzzy');
    expect(writingFull.posMeanings[0].meaning).toBe('本地已装完整词条不应被回退快照覆盖');

    // Uninstalled optional pack word progress is archived for later restore
    const archived = await testDb.archivedProgress.get('listen-uninstalled-word');
    expect(archived).toBeDefined();
    expect(archived?.packId).toBe('ielts-listening-scenarios');
    expect(archived?.bookStatus).toBe('known');
    expect(archived?.notes).toBe('听力常考拼写');
    expect(await testDb.words.get('listen-uninstalled-word')).toBeUndefined();

    // Missing optional pack is marked `missing_from_sync`, existing installed pack stays `installed`, core untouched
    const listeningPack = await testDb.installedPacks.get('ielts-listening-scenarios');
    expect(listeningPack).toMatchObject({
      packId: 'ielts-listening-scenarios',
      status: 'missing_from_sync',
      version: '1.2.0',
      installedShards: [],
      loadedWords: 0,
      totalWords: 1200,
    });
    const writingPack = await testDb.installedPacks.get('ielts-writing-speaking');
    expect(writingPack?.status).toBe('installed');
    expect(await testDb.installedPacks.get('ielts-core')).toBeUndefined();

    // Re-exporting from this fresh device MUST preserve `missing_from_sync` and `archivedProgress`
    const reExport = await buildGistSyncBackupV3({ database: testDb });
    expect(reExport.installedPacks.find((p) => p.packId === 'ielts-listening-scenarios')?.status).toBe(
      'missing_from_sync',
    );
    expect(reExport.progressItems.find((p) => p.id === 'listen-uninstalled-word')?.bookStatus).toBe(
      'known',
    );
  });

  it('keeps legacy schemaVersion 2 backup pull fully compatible', async () => {
    const legacyV2: ExportBackupPayload = {
      schemaVersion: 2,
      app: 'OpenDict',
      exportedAt: '2026-04-01T00:00:00.000Z',
      includesApiKey: false,
      words: [
        makeWord({
          id: 'legacy-word',
          word: 'legacyword',
          bookStatus: 'known',
          learnedInChapter: true,
          updatedAt: '2026-04-01T00:00:00.000Z',
        }),
      ],
      aiCache: [],
      quizSessions: [],
      checkPlans: [],
      draftWords: [],
      settings: await getSettings(testDb),
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      makeJsonResponse({
        id: 'legacy-v2-gist',
        files: {
          [GIST_SYNC_FILENAME]: {
            filename: GIST_SYNC_FILENAME,
            truncated: false,
            content: JSON.stringify(legacyV2),
          },
        },
      }),
    );

    const res = await pullSyncFromGist({ ...BASE_SYNC_CONFIG, gistId: 'legacy-v2-gist' }, testDb);
    expect(res.foundRemote).toBe(true);
    expect(res.mergedWords).toBe(1);
    expect((await testDb.words.get('legacy-word'))?.bookStatus).toBe('known');
  });
});
