import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { isNativeMock, capacitorHttpMock } = vi.hoisted(() => ({
  isNativeMock: vi.fn<() => boolean>(() => false),
  capacitorHttpMock: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: isNativeMock,
  },
  CapacitorHttp: {
    request: capacitorHttpMock,
  },
}));
import {
  DEFAULT_PACK_ID,
  OpenDictDB,
  ensureSeedData,
  getArchivedProgressForPack,
  getInstalledPacks,
  saveInstalledPack,
} from '../../../src/db';
import {
  ALL_PACK_IDS,
  OPTIONAL_PACK_IDS,
  downloadOptionalPack,
  fetchPacksManifest,
  getPackChapterTitle,
  hydrateCorePackBackground,
  sha256Hex,
  uninstallOptionalPack,
} from '../../../src/core/packManager';
import {
  buildChapterSummaries,
  createInitialSrs,
  markWordLearnedInChapter,
  recordWordbookReview,
} from '../../../src/core/srs';
import type {
  PackId,
  PackShardFile,
  PackShardWord,
  VocabPacksManifest,
  WordEntry,
} from '../../../src/types';

function encodeJson(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

async function buildShardFixture(
  packId: PackId,
  shardId: string,
  path: string,
  words: PackShardWord[],
): Promise<{
  bytes: Uint8Array;
  sha256: string;
  manifestShard: { id: string; path: string; count: number; bytes: number; compressedBytes: number; sha256: string };
}> {
  const payload: PackShardFile = { packId, shardId, words };
  const bytes = encodeJson(payload);
  const sha256 = await sha256Hex(bytes);
  return {
    bytes,
    sha256,
    manifestShard: {
      id: shardId,
      path,
      count: words.length,
      bytes: bytes.byteLength,
      compressedBytes: bytes.byteLength,
      sha256,
    },
  };
}

function makeShardWord(
  word: string,
  packId: PackId,
  chapter: number,
  orderInChapter: number,
  overrides: Partial<PackShardWord> = {},
): PackShardWord {
  return {
    id: word.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    word,
    packId,
    chapter,
    orderInChapter,
    letterStructure: word,
    phonetics: { uk: '/test/', us: '/test/' },
    pos: ['n.'],
    posMeanings: [{ pos: 'n.', meaning: `${word} 释义` }],
    frequency: 'high',
    topics: ['general'],
    examSkills: packId === 'ielts-listening-scenarios' ? ['listening'] : ['reading'],
    examSceneTag: packId === 'ielts-listening-scenarios' ? '听 P1–2 拼写' : '读 高频',
    examBoard: packId === 'ielts-listening-scenarios' ? '听力生活生存' : '学术阅读',
    collocations: [],
    examples: [],
    derivatives: [],
    ...overrides,
  };
}

function makeMockFetch(
  routes: Record<string, { status?: number; body?: Uint8Array | string } | Error>,
): typeof fetch {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const entry = routes[url];
    if (!entry) {
      return new Response('Not Found', { status: 404 });
    }
    if (entry instanceof Error) {
      throw entry;
    }
    const status = entry.status ?? 200;
    const body =
      entry.body instanceof Uint8Array
        ? Uint8Array.from(entry.body).buffer
        : (entry.body ?? '');
    return new Response(body, {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;
}

describe('OpenDictDB v2 -> v3 upgrade & pack persistence', () => {
  const createdNames: string[] = [];

  function uniqueDbName(prefix: string): string {
    const name = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    createdNames.push(name);
    return name;
  }

  afterEach(async () => {
    for (const name of createdNames.splice(0)) {
      await Dexie.delete(name);
    }
  });

  it('upgrades v2 database to v3 preserving progress/SM-2/notes/custom words and backfilling packId + Ch.1–5 examSkills', async () => {
    const dbName = uniqueDbName('OpenDictV2ToV3');

    // 1. Seed a real v2 schema database
    const legacy = new Dexie(dbName);
    legacy.version(2).stores({
      words:
        '&id, word, chapter, frequency, isHighFreq, *pos, *topics, learnedInChapter, bookStatus, inWordbook, srs.dueDate, publishedBy, updatedAt',
      aiCache: '&id, [type+targetKey], type, targetKey, version, isLocked, createdAt',
      quizSessions: '&id, mode, chapter, createdAt',
      settings: '&key',
      draftWords: '&id, word, status, updatedAt',
      checkPlans: '&id, createdAt',
    });

    const learnedSrs = {
      reps: 3,
      intervalDays: 10,
      easeFactor: 2.6,
      dueDate: '2026-12-30',
      lastReviewedAt: '2026-12-20T00:00:00.000Z',
      lapses: 1,
    };

    await legacy.table('words').bulkPut([
      {
        id: 'alleviate',
        word: 'alleviate',
        chapter: 1,
        orderInChapter: 1,
        letterStructure: 'al·le·vi·ate',
        phonetics: { uk: '/əˈliːvieɪt/', us: '/əˈliːvieɪt/' },
        pos: ['vt.'],
        posMeanings: [{ pos: 'vt.', meaning: '缓解' }],
        frequency: 'high',
        isHighFreq: true,
        topics: ['environment'],
        collocations: [],
        examples: [],
        derivatives: [],
        learnedInChapter: true,
        inWordbook: true,
        bookStatus: 'fuzzy',
        srs: learnedSrs,
        notes: '环保写作高频',
        source: 'builtin',
        publishedBy: 'builtin',
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2026-01-10T00:00:00.000Z',
      },
      {
        id: 'vaccine',
        word: 'vaccine',
        chapter: 5,
        orderInChapter: 1,
        letterStructure: 'vac·cine',
        phonetics: {},
        pos: ['n.'],
        posMeanings: [{ pos: 'n.', meaning: '疫苗' }],
        frequency: 'high',
        isHighFreq: true,
        topics: ['health'],
        collocations: [],
        examples: [],
        derivatives: [],
        learnedInChapter: false,
        inWordbook: false,
        bookStatus: 'new',
        srs: createInitialSrs('2026-12-29'),
        source: 'builtin',
        publishedBy: 'builtin',
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
      },
      {
        id: 'my-custom',
        word: 'my custom',
        chapter: 99,
        orderInChapter: 1,
        letterStructure: 'my custom',
        phonetics: {},
        pos: ['phrase'],
        posMeanings: [{ pos: 'phrase', meaning: '我的自定义词' }],
        frequency: 'medium',
        isHighFreq: false,
        topics: ['general'],
        collocations: [],
        examples: [],
        derivatives: [],
        learnedInChapter: true,
        inWordbook: true,
        bookStatus: 'known',
        srs: learnedSrs,
        notes: '自定义笔记',
        source: 'manual',
        publishedBy: 'import',
        createdAt: '2026-02-01T00:00:00.000Z',
        updatedAt: '2026-02-01T00:00:00.000Z',
      },
    ]);
    legacy.close();

    // 2. Open with OpenDictDB v3
    const upgraded = new OpenDictDB(dbName);
    try {
      await upgraded.open();
      expect(upgraded.verno).toBe(3);

      const alleviate = await upgraded.words.get('alleviate');
      expect(alleviate?.packId).toBe('ielts-core');
      expect(alleviate?.sourcePackIds).toEqual(['ielts-core']);
      expect(alleviate?.examBoard).toBe('生物生态与环境能源');
      expect(alleviate?.examSkills).toEqual(['reading', 'listening', 'writing']);
      expect(alleviate?.examSceneTag).toBe('读 高频 35–40%');
      // Progress preserved 100%
      expect(alleviate?.learnedInChapter).toBe(true);
      expect(alleviate?.inWordbook).toBe(true);
      expect(alleviate?.bookStatus).toBe('fuzzy');
      expect(alleviate?.srs).toEqual(learnedSrs);
      expect(alleviate?.notes).toBe('环保写作高频');

      const vaccine = await upgraded.words.get('vaccine');
      expect(vaccine?.packId).toBe('ielts-core');
      expect(vaccine?.examBoard).toBe('听力 Part 1–2 高频生活生存场景');
      expect(vaccine?.examSkills).toEqual(['listening', 'speaking']);
      expect(vaccine?.examSceneTag).toBe('听 P1–2 拼写');

      const custom = await upgraded.words.get('my-custom');
      expect(custom?.packId).toBe('custom');
      expect(custom?.sourcePackIds).toEqual(['custom']);
      expect(custom?.notes).toBe('自定义笔记');
      expect(custom?.inWordbook).toBe(true);
      expect(custom?.srs).toEqual(learnedSrs);
    } finally {
      upgraded.close();
    }
  });

  it('ensureSeedData registers ielts-core bundled pack without wiping existing installedShards', async () => {
    const testDb = new OpenDictDB(uniqueDbName('OpenDictSeedPack'));
    try {
      await saveInstalledPack(
        {
          packId: DEFAULT_PACK_ID,
          version: '1.0.0',
          status: 'hydrating',
          updatedAt: '2026-12-29T00:00:00.000Z',
          installedShards: ['ielts-core-01'],
          totalShards: 12,
          loadedWords: 325,
          totalWords: 3900,
        },
        testDb,
      );

      await ensureSeedData(testDb);
      const packs = await getInstalledPacks(testDb);
      const core = packs.find((p) => p.packId === DEFAULT_PACK_ID);
      expect(core).toBeDefined();
      expect(core?.installedShards).toEqual(['ielts-core-01']);
      expect(core?.status).toBe('hydrating');

      const words = await testDb.words.toArray();
      expect(words.length).toBe(100);
      expect(words.every((w) => w.packId === 'ielts-core')).toBe(true);
      expect(words.every((w) => w.sourcePackIds?.includes('ielts-core'))).toBe(true);
    } finally {
      await testDb.delete();
    }
  });
});

describe('packManager downloads, verification, merging, archiving & hydration', () => {
  let testDb: OpenDictDB;

  beforeEach(() => {
    testDb = new OpenDictDB(`OpenDictPackMgr_${Date.now()}_${Math.random().toString(36).slice(2)}`);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await testDb.delete();
  });

  it('exposes canonical pack IDs and chapter title fallback helper', () => {
    expect(ALL_PACK_IDS).toEqual([DEFAULT_PACK_ID, ...OPTIONAL_PACK_IDS]);
    expect(OPTIONAL_PACK_IDS).toHaveLength(4);
    expect(
      getPackChapterTitle(1, [{ chapter: 1, title: '租房与生活设施' }]),
    ).toBe('租房与生活设施');
    expect(getPackChapterTitle(1)).toBe('环境与可持续发展');
    expect(getPackChapterTitle(88)).toBe('第 88 章');
  });

  it('fetches manifest with local default and native remote-with-local-fallback', async () => {
    const manifest: VocabPacksManifest = {
      schemaVersion: 1,
      generatedAt: '2026-12-29T00:00:00.000Z',
      packs: [],
    };
    const mockFetch = makeMockFetch({
      './data/packs/manifest.json': { body: encodeJson(manifest) },
      'https://remote.example/packs/manifest.json': new Error('offline'),
    });

    const local = await fetchPacksManifest({ fetchImpl: mockFetch, preferRemote: false });
    expect(local.schemaVersion).toBe(1);

    const fallback = await fetchPacksManifest({
      baseUrl: 'https://remote.example/packs',
      preferRemote: true,
      fetchImpl: mockFetch,
    });
    expect(fallback.schemaVersion).toBe(1);
  });

  it('downloadOptionalPack rejects ielts-core, verifies SHA-256, keeps completed shards on mismatch, and resumes cleanly on retry', async () => {
    await expect(downloadOptionalPack('ielts-core', { database: testDb })).rejects.toThrow(
      /无需手动下载/,
    );

    const packId: PackId = 'ielts-listening-scenarios';
    const shard1 = await buildShardFixture(packId, 'ls-01', `${packId}/shard-01.json`, [
      makeShardWord('deposit', packId, 1, 1),
      makeShardWord('landlord', packId, 1, 2),
    ]);
    const shard2 = await buildShardFixture(packId, 'ls-02', `${packId}/shard-02.json`, [
      makeShardWord('itinerary', packId, 2, 1),
      makeShardWord('reception', packId, 2, 2),
    ]);

    const manifest: VocabPacksManifest = {
      schemaVersion: 1,
      generatedAt: '2026-12-29T00:00:00.000Z',
      packs: [
        {
          packId,
          name: '听力 Part 1–4 拼写场景专项',
          description: '听力高频拼写',
          builtIn: false,
          version: '1.0.0',
          license: 'MIT',
          examSkills: ['listening'],
          totalCoveredWords: 4,
          overlapCount: 0,
          uniqueNewWords: 4,
          chapterCount: 2,
          bytes: shard1.bytes.byteLength + shard2.bytes.byteLength,
          compressedBytes: shard1.bytes.byteLength + shard2.bytes.byteLength,
          shards: [shard1.manifestShard, shard2.manifestShard],
        },
      ],
    };

    // Attempt 1: shard 2 corrupted -> fails SHA-256 check, shard 1 preserved!
    const failingFetch = makeMockFetch({
      [`./data/packs/${shard1.manifestShard.path}`]: { body: shard1.bytes },
      [`./data/packs/${shard2.manifestShard.path}`]: { body: encodeJson({ packId, shardId: 'ls-02', words: [] }) },
    });

    await expect(
      downloadOptionalPack(packId, {
        manifest,
        database: testDb,
        fetchImpl: failingFetch,
      }),
    ).rejects.toThrow('分片校验失败，已保留已完成分片，请点击一键重试。');

    const afterFail = await testDb.installedPacks.get(packId);
    expect(afterFail?.status).toBe('error');
    expect(afterFail?.installedShards).toEqual(['ls-01']);
    expect(await testDb.words.get('deposit')).toBeDefined();
    expect(await testDb.words.get('itinerary')).toBeUndefined();

    // Attempt 2: retry skips already-installed ls-01 and installs ls-02 cleanly
    const retryFetch = makeMockFetch({
      [`./data/packs/${shard1.manifestShard.path}`]: { body: shard1.bytes },
      [`./data/packs/${shard2.manifestShard.path}`]: { body: shard2.bytes },
    });
    const progressEvents: number[] = [];
    const result = await downloadOptionalPack(packId, {
      manifest,
      database: testDb,
      fetchImpl: retryFetch,
      onProgress: (p) => progressEvents.push(p.loadedShards),
    });

    expect(result).toEqual({
      addedWords: 2,
      mergedWords: 0,
      restoredProgress: 0,
      totalShards: 2,
    });
    expect(retryFetch).toHaveBeenCalledTimes(1); // Only fetched ls-02!
    expect(progressEvents[progressEvents.length - 1]).toBe(2);

    const installed = await testDb.installedPacks.get(packId);
    expect(installed?.status).toBe('installed');
    expect(installed?.installedShards).toEqual(['ls-01', 'ls-02']);
    expect(await testDb.words.count()).toBe(4);
  });

  it('protects existing inWordbook, learned, and custom words during pack merge (only merging sourcePackIds)', async () => {
    const existingCustom: WordEntry = {
      id: 'accommodation',
      word: 'accommodation',
      chapter: 99,
      orderInChapter: 1,
      packId: 'custom',
      sourcePackIds: ['custom'],
      letterStructure: 'my-custom-breakdown',
      phonetics: { uk: '/custom/' },
      pos: ['n.'],
      posMeanings: [{ pos: 'n.', meaning: '我的自定义释义' }],
      frequency: 'medium',
      isHighFreq: false,
      topics: ['society'],
      collocations: [],
      examples: [],
      derivatives: [],
      aiExplanation: '绝不可被覆盖',
      learnedInChapter: true,
      inWordbook: true,
      bookStatus: 'known',
      srs: {
        reps: 4,
        intervalDays: 14,
        easeFactor: 2.7,
        dueDate: '2027-01-10',
        lapses: 0,
      },
      notes: '重要个人笔记',
      source: 'manual',
      publishedBy: 'import',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-05T00:00:00.000Z',
    };
    await testDb.words.put(existingCustom);

    const packId: PackId = 'ielts-listening-scenarios';
    const shard = await buildShardFixture(packId, 'ls-01', `${packId}/shard-01.json`, [
      makeShardWord('accommodation', packId, 1, 1, {
        examSkills: ['listening', 'speaking'],
        examSceneTag: '听 P1 拼写易错',
        examBoard: '听力生活生存',
      }),
      makeShardWord('brochure', packId, 1, 2),
    ]);

    const manifest: VocabPacksManifest = {
      schemaVersion: 1,
      generatedAt: '2026-12-29T00:00:00.000Z',
      packs: [
        {
          packId,
          name: '听力专项',
          description: '',
          builtIn: false,
          version: '1.0.0',
          license: 'MIT',
          examSkills: ['listening'],
          totalCoveredWords: 2,
          overlapCount: 1,
          uniqueNewWords: 1,
          chapterCount: 1,
          bytes: shard.bytes.byteLength,
          compressedBytes: shard.bytes.byteLength,
          shards: [shard.manifestShard],
        },
      ],
    };

    const res = await downloadOptionalPack(packId, {
      manifest,
      database: testDb,
      fetchImpl: makeMockFetch({ [`./data/packs/${shard.manifestShard.path}`]: { body: shard.bytes } }),
    });

    expect(res).toEqual({ addedWords: 1, mergedWords: 1, restoredProgress: 0, totalShards: 1 });

    const after = await testDb.words.get('accommodation');
    expect(after?.packId).toBe('custom');
    expect(after?.sourcePackIds).toEqual(['custom', packId]);
    expect(after?.examSkills).toEqual(['listening', 'speaking']);
    expect(after?.examSceneTag).toBe('听 P1 拼写易错');
    // User content & progress untouched
    expect(after?.posMeanings[0].meaning).toBe('我的自定义释义');
    expect(after?.aiExplanation).toBe('绝不可被覆盖');
    expect(after?.notes).toBe('重要个人笔记');
    expect(after?.inWordbook).toBe(true);
    expect(after?.bookStatus).toBe('known');
    expect(after?.srs.reps).toBe(4);
    expect(after?.chapter).toBe(99);
  });

  it('uninstallOptionalPack refuses ielts-core, keeps wordbook/edited words, archives learned/SRS words, and restores on reinstall', async () => {
    await expect(uninstallOptionalPack('ielts-core', { database: testDb })).rejects.toThrow(
      /禁止卸载/,
    );

    const packId: PackId = 'ielts-listening-scenarios';
    const shard = await buildShardFixture(packId, 'ls-01', `${packId}/shard-01.json`, [
      makeShardWord('wordbook-item', packId, 1, 1),
      makeShardWord('learned-item', packId, 1, 2),
      makeShardWord('edited-item', packId, 1, 3),
      makeShardWord('noted-item', packId, 1, 4),
      makeShardWord('untouched-item', packId, 1, 5),
    ]);
    const manifest: VocabPacksManifest = {
      schemaVersion: 1,
      generatedAt: '2026-12-29T00:00:00.000Z',
      packs: [
        {
          packId,
          name: '听力专项',
          description: '',
          builtIn: false,
          version: '1.0.0',
          license: 'MIT',
          examSkills: ['listening'],
          totalCoveredWords: 5,
          overlapCount: 0,
          uniqueNewWords: 5,
          chapterCount: 1,
          bytes: shard.bytes.byteLength,
          compressedBytes: shard.bytes.byteLength,
          shards: [shard.manifestShard],
        },
      ],
    };
    const mockFetch = makeMockFetch({
      [`./data/packs/${shard.manifestShard.path}`]: { body: shard.bytes },
    });

    await downloadOptionalPack(packId, { manifest, database: testDb, fetchImpl: mockFetch });

    // 1. Wordbook item with SRS review
    await recordWordbookReview('wordbook-item', 'fuzzy', testDb, new Date('2026-12-29T10:00:00.000Z'));
    // 2. Learned-only item (NOT in wordbook, updatedAt bumped by markWordLearnedInChapter)
    await markWordLearnedInChapter('learned-item', true, testDb, new Date('2026-12-29T10:05:00.000Z'));
    // 3. Content-edited item without progress
    const edited = (await testDb.words.get('edited-item'))!;
    await testDb.words.put({
      ...edited,
      aiExplanation: '手动编辑的解释',
      updatedAt: new Date(Date.parse(edited.createdAt) + 60_000).toISOString(),
    });
    // 4. Item with user notes
    const noted = (await testDb.words.get('noted-item'))!;
    await testDb.words.put({
      ...noted,
      notes: '听力容易漏写双写字母',
      updatedAt: new Date(Date.parse(noted.createdAt) + 60_000).toISOString(),
    });

    const uninstallRes = await uninstallOptionalPack(packId, { database: testDb });
    expect(uninstallRes).toEqual({
      removedWords: 2, // learned-item + untouched-item
      keptWordbookWords: 1, // wordbook-item
      keptCustomWords: 2, // edited-item + noted-item
      archivedProgressCount: 1, // learned-item
    });

    expect(await testDb.words.get('wordbook-item')).toBeDefined();
    expect(await testDb.words.get('edited-item')).toBeDefined();
    expect(await testDb.words.get('noted-item')).toBeDefined();
    expect(await testDb.words.get('learned-item')).toBeUndefined();
    expect(await testDb.words.get('untouched-item')).toBeUndefined();

    const archived = await getArchivedProgressForPack(packId, testDb);
    expect(archived).toHaveLength(1);
    expect(archived[0]).toMatchObject({
      id: 'learned-item',
      packId,
      learnedInChapter: true,
    });

    const packAfterUninstall = await testDb.installedPacks.get(packId);
    expect(packAfterUninstall?.status).toBe('uninstalled');
    expect(packAfterUninstall?.installedShards).toEqual([]);

    // Reinstall -> restores archivedProgress and deletes archive rows
    const reinstallRes = await downloadOptionalPack(packId, {
      manifest,
      database: testDb,
      fetchImpl: mockFetch,
    });
    expect(reinstallRes).toEqual({
      addedWords: 2,
      mergedWords: 3,
      restoredProgress: 1,
      totalShards: 1,
    });

    const restoredLearned = await testDb.words.get('learned-item');
    expect(restoredLearned?.learnedInChapter).toBe(true);
    expect(await getArchivedProgressForPack(packId, testDb)).toHaveLength(0);
  });

  it('hydrateCorePackBackground resumes from installedShards and isolates corrupt shards without damaging Ch.1–5', async () => {
    await ensureSeedData(testDb);
    const coreShard1 = await buildShardFixture('ielts-core', 'ielts-core-01', 'ielts-core/shard-01.json', [
      makeShardWord('photosynthesis', 'ielts-core', 6, 1),
    ]);
    const coreShard2 = await buildShardFixture('ielts-core', 'ielts-core-02', 'ielts-core/shard-02.json', [
      makeShardWord('archaeology', 'ielts-core', 69, 1),
    ]);

    const manifest: VocabPacksManifest = {
      schemaVersion: 1,
      generatedAt: '2026-12-29T00:00:00.000Z',
      packs: [
        {
          packId: 'ielts-core',
          name: '雅思核心',
          description: '',
          builtIn: true,
          version: '1.0.0',
          license: 'MIT',
          examSkills: ['listening', 'reading', 'writing', 'speaking'],
          totalCoveredWords: 102,
          overlapCount: 0,
          uniqueNewWords: 102,
          builtinIncludedWords: 100,
          chapterCount: 7,
          bytes: coreShard1.bytes.byteLength + coreShard2.bytes.byteLength,
          compressedBytes: coreShard1.bytes.byteLength + coreShard2.bytes.byteLength,
          shards: [coreShard1.manifestShard, coreShard2.manifestShard],
        },
      ],
    };

    // Corrupt shard 1, valid shard 2
    const res1 = await hydrateCorePackBackground({
      manifest,
      database: testDb,
      fetchImpl: makeMockFetch({
        './data/packs/ielts-core/shard-01.json': { body: encodeJson({ broken: true }) },
        './data/packs/ielts-core/shard-02.json': { body: coreShard2.bytes },
      }),
    });

    expect(res1.errors).toHaveLength(1);
    expect(res1.addedWords).toBe(1);
    expect(await testDb.words.get('archaeology')).toBeDefined();
    expect(await testDb.words.get('photosynthesis')).toBeUndefined();
    // Ch.1–5 remain completely intact (100 builtin + 1 hydrated = 101)
    expect(await testDb.words.count()).toBe(101);
    expect((await testDb.installedPacks.get('ielts-core'))?.installedShards).toEqual(['ielts-core-02']);

    // Resume with shard 1 repaired: shard 2 skipped cleanly!
    const retryFetch = makeMockFetch({
      './data/packs/ielts-core/shard-01.json': { body: coreShard1.bytes },
      './data/packs/ielts-core/shard-02.json': { body: coreShard2.bytes },
    });
    const res2 = await hydrateCorePackBackground({
      manifest,
      database: testDb,
      fetchImpl: retryFetch,
    });

    expect(res2.errors).toHaveLength(0);
    expect(res2.addedWords).toBe(1);
    expect(res2.loadedShards).toBe(2);
    expect(retryFetch).toHaveBeenCalledTimes(1);
    expect((await testDb.installedPacks.get('ielts-core'))?.status).toBe('installed');
    expect(await testDb.words.count()).toBe(102);
  });

  it('buildChapterSummaries supports packId filtering, chapterMeta enrichment, and legacy today signature', () => {
    const baseWord = (overrides: Partial<WordEntry>): WordEntry => ({
      id: 'w',
      word: 'w',
      chapter: 1,
      orderInChapter: 1,
      packId: 'ielts-core',
      letterStructure: 'w',
      phonetics: {},
      pos: ['n.'],
      posMeanings: [{ pos: 'n.', meaning: '词' }],
      frequency: 'high',
      isHighFreq: true,
      topics: ['general'],
      collocations: [],
      examples: [],
      derivatives: [],
      learnedInChapter: false,
      inWordbook: false,
      bookStatus: 'new',
      srs: createInitialSrs('2026-12-29'),
      source: 'builtin',
      publishedBy: 'builtin',
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
      ...overrides,
    });

    const words: WordEntry[] = [
      baseWord({ id: 'core-1', packId: 'ielts-core', chapter: 1, learnedInChapter: true }),
      baseWord({ id: 'legacy-undef', packId: undefined, chapter: 201 }),
      baseWord({
        id: 'ls-1',
        packId: 'ielts-listening-scenarios',
        chapter: 1,
        examSkills: ['listening'],
        examSceneTag: '听 P1 拼写',
      }),
    ];

    const coreSummaries = buildChapterSummaries(words, {
      today: '2026-12-29',
      packId: 'ielts-core',
      chapterMeta: [
        {
          chapter: 1,
          title: '生物生态精校',
          examBoard: '生物生态与环境能源',
          examSceneTag: '读 高频 35–40%',
          examSkills: ['reading', 'listening', 'writing'],
        },
      ],
    });
    expect(coreSummaries).toHaveLength(2);
    expect(coreSummaries[0]).toMatchObject({
      chapter: 1,
      title: '生物生态精校',
      packId: 'ielts-core',
      examBoard: '生物生态与环境能源',
      examSceneTag: '读 高频 35–40%',
      examSkills: ['reading', 'listening', 'writing'],
      total: 1,
      learnedCount: 1,
      isCompleted: true,
    });
    expect(coreSummaries[1]).toMatchObject({
      chapter: 201,
      total: 1,
      learnedCount: 0,
      isCompleted: false,
    });

    const allSummaries = buildChapterSummaries(words, { today: '2026-12-29', packId: 'all' });
    expect(allSummaries).toHaveLength(3);
    expect(allSummaries.filter((s) => s.packId === 'ielts-listening-scenarios')).toHaveLength(1);
  });

  it('preserves learned AND content-edited optional pack word (`isUserEdited: true`) during uninstall', async () => {
    const packId = 'ielts-listening-scenarios';
    const shard = await buildShardFixture(packId, `${packId}-01`, `${packId}/shard-01.json`, [
      makeShardWord('edited-and-learned', packId, 1, 1),
      makeShardWord('only-learned', packId, 1, 2),
    ]);
    const manifest: VocabPacksManifest = {
      schemaVersion: 1,
      generatedAt: '2026-12-29T00:00:00.000Z',
      packs: [
        {
          packId,
          name: '听力专项',
          description: '',
          builtIn: false,
          version: '1.1.0',
          license: 'MIT',
          examSkills: ['listening'],
          totalCoveredWords: 2,
          overlapCount: 0,
          uniqueNewWords: 2,
          builtinIncludedWords: 0,
          chapterCount: 1,
          bytes: shard.bytes.byteLength,
          compressedBytes: shard.bytes.byteLength,
          shards: [shard.manifestShard],
        },
      ],
    };

    await downloadOptionalPack(packId, {
      manifest,
      database: testDb,
      fetchImpl: makeMockFetch({ [`./data/packs/${packId}/shard-01.json`]: { body: shard.bytes } }),
    });

    const w1 = (await testDb.words.get('edited-and-learned'))!;
    await testDb.words.put({
      ...w1,
      learnedInChapter: true,
      isUserEdited: true,
      posMeanings: [{ pos: 'n.', meaning: '用户自定义修订释义' }],
      updatedAt: '2026-12-30T00:00:00.000Z',
    });
    const w2 = (await testDb.words.get('only-learned'))!;
    await testDb.words.put({
      ...w2,
      learnedInChapter: true,
      updatedAt: '2026-12-30T00:00:00.000Z',
    });

    const res = await uninstallOptionalPack(packId, { database: testDb });
    expect(res.keptCustomWords).toBe(1);
    expect(res.removedWords).toBe(1);
    expect(res.archivedProgressCount).toBe(1);
    expect((await testDb.words.get('edited-and-learned'))?.posMeanings[0]?.meaning).toBe(
      '用户自定义修订释义',
    );
    expect(await testDb.words.get('only-learned')).toBeUndefined();
  });

  it('toFriendlyNetworkError converts raw Failed to fetch to Chinese copy', async () => {
    const { toFriendlyNetworkError } = await import('../../../src/core/packManager');
    expect(toFriendlyNetworkError(new TypeError('Failed to fetch'))).not.toMatch(/failed to fetch/i);
    expect(toFriendlyNetworkError(new Error('HTTP 500 错误'))).toBe('HTTP 500 错误');
  });

  it('hydrateCorePackBackground keeps ./data/packs on WebView fetch (0 CapacitorHttp calls) when running on Capacitor native', async () => {
    isNativeMock.mockReturnValue(true);
    capacitorHttpMock.mockRejectedValue(
      new Error('MalformedURLException: no protocol: ./data/packs/ielts-core/shard-01.json'),
    );
    const origFetch = globalThis.fetch;

    const shard = await buildShardFixture('ielts-core', 'ielts-core-01', 'ielts-core/shard-01.json', [
      makeShardWord('nativelemma', 'ielts-core', 6, 1),
    ]);
    const manifest: VocabPacksManifest = {
      schemaVersion: 1,
      generatedAt: '2026-12-29T00:00:00.000Z',
      packs: [
        {
          packId: 'ielts-core',
          name: '雅思核心',
          description: '',
          builtIn: true,
          version: '1.1.0',
          license: 'MIT',
          examSkills: ['reading'],
          totalCoveredWords: 101,
          overlapCount: 0,
          uniqueNewWords: 101,
          builtinIncludedWords: 100,
          chapterCount: 6,
          bytes: shard.bytes.byteLength,
          compressedBytes: shard.bytes.byteLength,
          shards: [shard.manifestShard],
        },
      ],
    };

    const webFetchSpy = vi.fn(async () => new Response(new Uint8Array(shard.bytes), { status: 200 }));
    globalThis.fetch = webFetchSpy as unknown as typeof fetch;
    try {
      await ensureSeedData(testDb);
      const res = await hydrateCorePackBackground({
        manifest,
        database: testDb,
      });
      expect(res.errors).toEqual([]);
      expect(res.addedWords).toBe(1);
      expect(capacitorHttpMock).not.toHaveBeenCalled();
      expect(webFetchSpy).toHaveBeenCalledTimes(1);
      expect((await testDb.words.get('nativelemma'))?.word).toBe('nativelemma');
    } finally {
      globalThis.fetch = origFetch;
      capacitorHttpMock.mockReset();
      isNativeMock.mockReturnValue(false);
    }
  });
});
