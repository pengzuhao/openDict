import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { enrichMock } = vi.hoisted(() => ({
  enrichMock: vi.fn(),
}));

vi.mock('../../../src/core/aiCacheService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/core/aiCacheService')>();
  return {
    ...actual,
    enrichWordAttributesWithAi: enrichMock,
  };
});

import { OpenDictDB, getArchivedProgressForPack } from '../../../src/db';
import { buildGistSyncBackupV3, hasUserWordProgress } from '../../../src/core/exporter';
import { mergeSyncBackupIntoDb } from '../../../src/core/gistSync';
import {
  downloadOptionalPack,
  sha256Hex,
  uninstallOptionalPack,
} from '../../../src/core/packManager';
import {
  buildTodayQueue,
  createInitialSrs,
  isWordLearned,
  restoreChoppedWord,
  toggleChopWord,
} from '../../../src/core/srs';
import {
  collectDerivativeToCustomPack,
  enrichWordInlineAndPersist,
  findWordByDerivativeTerm,
  saveWordMnemonic,
} from '../../../src/core/wordActions';
import type {
  AiProviderConfig,
  PackId,
  PackShardFile,
  PackShardWord,
  VocabPacksManifest,
  WordEntry,
} from '../../../src/types';

function makeWord(overrides: Partial<WordEntry> = {}): WordEntry {
  return {
    id: 'alleviate',
    word: 'alleviate',
    chapter: 1,
    orderInChapter: 1,
    packId: 'ielts-core',
    sourcePackIds: ['ielts-core'],
    examSkills: ['reading', 'writing'],
    examSceneTag: '读 高频',
    examBoard: '学术阅读',
    letterStructure: 'al · le · vi · ate',
    phonetics: { uk: '/əˈliːvieɪt/' },
    pos: ['vt.'],
    posMeanings: [{ pos: 'vt.', meaning: '缓解，减轻' }],
    frequency: 'high',
    isHighFreq: true,
    topics: ['environment'],
    collocations: [],
    examples: [],
    derivatives: [{ word: 'alleviation', pos: 'n.', meaning: '缓解' }],
    learnedInChapter: false,
    inWordbook: false,
    bookStatus: 'new',
    srs: createInitialSrs('2026-12-29'),
    source: 'builtin',
    publishedBy: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

const dummyAiConfig: AiProviderConfig = {
  provider: 'openai_compatible',
  baseUrl: 'https://api.example.com/v1',
  apiKey: 'sk-test',
  model: 'test-model',
};

async function buildPackManifestAndFetch(packId: PackId, words: PackShardWord[]) {
  const payload: PackShardFile = { packId, shardId: `${packId}-01`, words };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const sha256 = await sha256Hex(bytes);
  const path = `${packId}/shard-01.json`;
  const manifest: VocabPacksManifest = {
    schemaVersion: 1,
    generatedAt: '2026-12-29T00:00:00.000Z',
    packs: [
      {
        packId,
        name: '测试词包',
        description: '',
        builtIn: false,
        version: '1.0.0',
        license: 'MIT',
        examSkills: ['listening'],
        totalCoveredWords: words.length,
        overlapCount: 0,
        uniqueNewWords: words.length,
        chapterCount: 1,
        bytes: bytes.byteLength,
        compressedBytes: bytes.byteLength,
        shards: [
          {
            id: `${packId}-01`,
            path,
            count: words.length,
            bytes: bytes.byteLength,
            compressedBytes: bytes.byteLength,
            sha256,
          },
        ],
      },
    ],
  };

  const fetchImpl = vi.fn(async () => new Response(new Uint8Array(bytes), { status: 200 })) as unknown as typeof fetch;
  return { manifest, fetchImpl };
}

describe('wordActions, chop SRS, sync & pack archive (NN-12 / NN-13 / NN-14)', () => {
  let testDb: OpenDictDB;
  let otherDb: OpenDictDB;

  beforeEach(() => {
    enrichMock.mockReset();
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
    testDb = new OpenDictDB(`OpenDictWordActions_${suffix}`);
    otherDb = new OpenDictDB(`OpenDictWordActionsOther_${suffix}`);
  });

  afterEach(async () => {
    await testDb.delete();
    await otherDb.delete();
  });

  it('saves and clears word mnemonic without setting isUserEdited: true', async () => {
    await testDb.words.put(makeWord());

    const saved = await saveWordMnemonic(
      'alleviate',
      { type: 'root', text: 'al(去) + levi(轻) + ate -> 使减轻' },
      testDb,
      new Date('2026-12-29T08:00:00.000Z'),
    );
    expect(saved?.mnemonic).toEqual({
      type: 'root',
      text: 'al(去) + levi(轻) + ate -> 使减轻',
      updatedAt: '2026-12-29T08:00:00.000Z',
    });
    expect(saved?.isUserEdited).toBeUndefined();
    expect(hasUserWordProgress(saved!)).toBe(true);

    // Clearing via whitespace-only text removes the mnemonic property cleanly
    const clearedWhitespace = await saveWordMnemonic(
      'alleviate',
      { type: 'custom', text: '   ' },
      testDb,
      new Date('2026-12-29T08:05:00.000Z'),
    );
    expect(clearedWhitespace?.mnemonic).toBeUndefined();
    expect('mnemonic' in (clearedWhitespace ?? {})).toBe(false);
    expect(clearedWhitespace?.isUserEdited).toBeUndefined();

    // Save again then clear via null
    await saveWordMnemonic(
      'alleviate',
      { type: 'assoc', text: '谐音记法' },
      testDb,
      new Date('2026-12-29T08:06:00.000Z'),
    );
    const clearedNull = await saveWordMnemonic(
      'alleviate',
      null,
      testDb,
      new Date('2026-12-29T08:07:00.000Z'),
    );
    expect(clearedNull?.mnemonic).toBeUndefined();
    expect('mnemonic' in (clearedNull ?? {})).toBe(false);

    // Non-existent word returns undefined safely
    expect(
      await saveWordMnemonic('missing-word', { type: 'custom', text: 'test' }, testDb),
    ).toBeUndefined();
  });

  it('chops word, excludes it from dueQueue, counts it as learned, unchops cleanly, and restores losslessly', async () => {
    const dueWord = makeWord({
      id: 'mitigate',
      word: 'mitigate',
      learnedInChapter: false,
      inWordbook: true,
      bookStatus: 'forgot',
      srs: { reps: 1, intervalDays: 1, easeFactor: 2.3, dueDate: '2026-12-28', lapses: 1 },
    });
    await testDb.words.put(dueWord);

    const { updated: chopped, prev } = await toggleChopWord(
      'mitigate',
      true,
      testDb,
      new Date('2026-12-29T09:00:00.000Z'),
    );
    expect(chopped?.chopped).toBe(true);
    expect(chopped?.learnedInChapter).toBe(true);
    expect(chopped?.inWordbook).toBe(false);
    expect(prev).toEqual({
      chopped: false,
      learnedInChapter: false,
      inWordbook: true,
      bookStatus: 'forgot',
    });

    expect(isWordLearned(chopped!)).toBe(true);
    expect(isWordLearned(makeWord({ chopped: true, learnedInChapter: false, bookStatus: 'new' }))).toBe(true);

    const queue = buildTodayQueue([chopped!], { today: '2026-12-29' });
    expect(queue.dueQueue).toHaveLength(0);
    expect(queue.newChapterQueue).toHaveLength(0);

    // Unchopping preserves learnedInChapter / inWordbook / bookStatus
    const { updated: unchopped } = await toggleChopWord(
      'mitigate',
      false,
      testDb,
      new Date('2026-12-29T09:01:00.000Z'),
    );
    expect(unchopped?.chopped).toBe(false);
    expect(unchopped?.learnedInChapter).toBe(true);
    expect(unchopped?.inWordbook).toBe(false);
    expect(unchopped?.bookStatus).toBe('forgot');

    // Lossless undo restores exact 4 fields from prev snapshot
    const restored = await restoreChoppedWord(
      'mitigate',
      prev!,
      testDb,
      new Date('2026-12-29T09:02:00.000Z'),
    );
    expect(restored?.chopped).toBe(false);
    expect(restored?.learnedInChapter).toBe(false);
    expect(restored?.inWordbook).toBe(true);
    expect(restored?.bookStatus).toBe('forgot');

    const queueAfterRestore = buildTodayQueue([restored!], { today: '2026-12-29' });
    expect(queueAfterRestore.dueQueue.map((w) => w.id)).toEqual(['mitigate']);

    // Negative cases: missing IDs
    expect(await toggleChopWord('ghost', true, testDb)).toEqual({});
    expect(await restoreChoppedWord('ghost', prev!, testDb)).toBeUndefined();
  });

  it('collectDerivativeToCustomPack creates in custom pack (20/chapter) and deduplicates globally without overwriting', async () => {
    // Seed 20 existing custom words in chapter 1 so next derivative goes to chapter 2, order 1
    const existingCustom: WordEntry[] = Array.from({ length: 20 }, (_, i) =>
      makeWord({
        id: `custom-${i + 1}`,
        word: `custom${i + 1}`,
        packId: 'custom',
        sourcePackIds: ['custom'],
        chapter: 1,
        orderInChapter: i + 1,
        source: 'manual',
        publishedBy: 'admin_manual',
        isUserEdited: true,
      }),
    );
    const existingBuiltin = makeWord({
      id: 'resilient',
      word: 'resilient',
      posMeanings: [{ pos: 'adj.', meaning: '原始内置释义' }],
      inWordbook: false,
    });
    await testDb.words.bulkPut([...existingCustom, existingBuiltin]);

    expect((await findWordByDerivativeTerm('  Resilient! ', testDb))?.id).toBe('resilient');
    expect(await findWordByDerivativeTerm('alleviation', testDb)).toBeUndefined();

    // Positive: create new derivative word in custom pack chapter 2, order 1
    const createdRes = await collectDerivativeToCustomPack(
      { word: 'Alleviation', pos: 'n.', meaning: '缓解，减轻' },
      {
        enriched: { phonetics: { uk: '/əˌliːviˈeɪʃn/' } },
        addToWordbook: true,
        database: testDb,
        now: new Date('2026-12-29T10:00:00.000Z'),
      },
    );
    expect(createdRes.created).toBe(true);
    expect(createdRes.word).toMatchObject({
      id: 'alleviation',
      word: 'Alleviation',
      packId: 'custom',
      sourcePackIds: ['custom'],
      chapter: 2,
      orderInChapter: 1,
      source: 'manual',
      publishedBy: 'admin_manual',
      isUserEdited: true,
      inWordbook: true,
    });
    expect(createdRes.word.phonetics.uk).toBe('/əˌliːviˈeɪʃn/');

    // Negative / Dedup: existing word MUST NOT be overwritten; addToWordbook adds cleanly
    const dupRes = await collectDerivativeToCustomPack(
      { word: 'Resilient', pos: 'n.', meaning: '试图覆盖的释义' },
      {
        enriched: { aiExplanation: '不应写入已有词条' },
        addToWordbook: true,
        database: testDb,
        now: new Date('2026-12-29T10:01:00.000Z'),
      },
    );
    expect(dupRes.created).toBe(false);
    expect(dupRes.word.id).toBe('resilient');
    expect(dupRes.word.posMeanings[0].meaning).toBe('原始内置释义');
    expect(dupRes.word.aiExplanation).toBeUndefined();
    expect(dupRes.word.packId).toBe('ielts-core');
    expect(dupRes.word.inWordbook).toBe(true);

    // Empty term rejects honestly
    await expect(
      collectDerivativeToCustomPack({ word: '   ', pos: 'n.', meaning: '空' }, { database: testDb }),
    ).rejects.toThrow(/不能为空/);
  });

  it('preserves mnemonic & chopped across Gist v3 export/merge and pack uninstall/reinstall without leaking built-in words into customWords', async () => {
    const builtinMnemonicOnly = makeWord({
      id: 'sustainable',
      word: 'sustainable',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await testDb.words.put(builtinMnemonicOnly);
    await saveWordMnemonic(
      'sustainable',
      { type: 'root', text: 'sus(在下面) + tain(保持) + able -> 可持续的' },
      testDb,
      new Date('2026-12-29T11:00:00.000Z'),
    );

    const builtinChopped = makeWord({
      id: 'ubiquitous',
      word: 'ubiquitous',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    await testDb.words.put(builtinChopped);
    await toggleChopWord('ubiquitous', true, testDb, new Date('2026-12-29T11:01:00.000Z'));

    // Build Gist v3 backup: NEITHER built-in word may leak into customWords!
    const backup = await buildGistSyncBackupV3({ database: testDb });
    expect(backup.customWords).toHaveLength(0);

    const susProgress = backup.progressItems.find((p) => p.id === 'sustainable');
    const ubiProgress = backup.progressItems.find((p) => p.id === 'ubiquitous');
    expect(susProgress?.mnemonic).toEqual({
      type: 'root',
      text: 'sus(在下面) + tain(保持) + able -> 可持续的',
      updatedAt: '2026-12-29T11:00:00.000Z',
    });
    expect(ubiProgress?.chopped).toBe(true);
    expect(ubiProgress?.learnedInChapter).toBe(true);

    // Merge into second DB where words already exist (older timestamps)
    await otherDb.words.bulkPut([
      makeWord({ id: 'sustainable', word: 'sustainable', updatedAt: '2026-01-01T00:00:00.000Z' }),
      makeWord({ id: 'ubiquitous', word: 'ubiquitous', updatedAt: '2026-01-01T00:00:00.000Z' }),
    ]);
    await mergeSyncBackupIntoDb(backup, otherDb);

    expect((await otherDb.words.get('sustainable'))?.mnemonic?.text).toContain('可持续的');
    expect((await otherDb.words.get('ubiquitous'))?.chopped).toBe(true);

    // Optional pack uninstall/reinstall preserves mnemonic & chopped via archivedProgress
    const packId: PackId = 'ielts-listening-scenarios';
    const { manifest, fetchImpl } = await buildPackManifestAndFetch(packId, [
      {
        id: 'itinerary',
        word: 'itinerary',
        packId,
        chapter: 1,
        orderInChapter: 1,
        letterStructure: 'itinerary',
        pos: ['n.'],
        posMeanings: [{ pos: 'n.', meaning: '行程单' }],
        frequency: 'high',
        topics: ['general'],
      },
      {
        id: 'deposit',
        word: 'deposit',
        packId,
        chapter: 1,
        orderInChapter: 2,
        letterStructure: 'deposit',
        pos: ['n.'],
        posMeanings: [{ pos: 'n.', meaning: '押金' }],
        frequency: 'high',
        topics: ['general'],
      },
    ]);

    await downloadOptionalPack(packId, { manifest, database: testDb, fetchImpl });
    await saveWordMnemonic(
      'itinerary',
      { type: 'confusable', text: '别与 literary 混淆' },
      testDb,
      new Date('2026-12-29T12:00:00.000Z'),
    );
    await toggleChopWord('deposit', true, testDb, new Date('2026-12-29T12:01:00.000Z'));

    const uninstallRes = await uninstallOptionalPack(packId, { database: testDb });
    expect(uninstallRes.keptCustomWords).toBe(0);
    expect(uninstallRes.archivedProgressCount).toBe(2);

    const archived = await getArchivedProgressForPack(packId, testDb);
    expect(archived.find((a) => a.id === 'itinerary')?.mnemonic?.text).toBe('别与 literary 混淆');
    expect(archived.find((a) => a.id === 'deposit')?.chopped).toBe(true);

    // Reinstall restores both mnemonic & chopped cleanly
    const reinstallRes = await downloadOptionalPack(packId, { manifest, database: testDb, fetchImpl });
    expect(reinstallRes.restoredProgress).toBe(2);
    expect((await testDb.words.get('itinerary'))?.mnemonic).toMatchObject({
      type: 'confusable',
      text: '别与 literary 混淆',
    });
    expect((await testDb.words.get('deposit'))?.chopped).toBe(true);
  });

  it('enrichWordInlineAndPersist merges only missing fields, preserves user mnemonic/examples, and leaves word intact on AI failure', async () => {
    // Case 1: word has NO mnemonic & NO examples -> fills missing fields + derives root mnemonic (<=120 chars)
    const bareWord = makeWord({
      id: 'deteriorate',
      word: 'deteriorate',
      letterStructure: 'deteriorate',
      phonetics: { uk: '/dɪˈtɪəriəreɪt/' },
      examples: [],
      collocations: [],
      derivatives: [],
      notes: '个人重要笔记',
      inWordbook: true,
      bookStatus: 'fuzzy',
      srs: { reps: 2, intervalDays: 3, easeFactor: 2.4, dueDate: '2026-12-30', lapses: 1 },
    });
    await testDb.words.put(bareWord);

    const longExplanation =
      '词根 de-(向下) + terior(更差) + -ate(动词后缀)，表示环境、局势或健康状况逐步恶化。写作中常与 environment / air quality 搭配使用，替代 become worse 提升雅思词汇评分。请注意它是不及物动词，通常不接宾语。';
    enrichMock.mockResolvedValueOnce({
      letterStructure: 'de(向下) · terior(更差) · ate',
      phonetics: { uk: '/SHOULD_NOT_OVERWRITE/', us: '/dɪˈtɪriəreɪt/' },
      posMeanings: [{ pos: 'vt.', meaning: '不应覆盖中文', englishDef: 'to become worse' }],
      collocations: [{ phrase: 'deteriorate rapidly', meaning: '迅速恶化' }],
      examples: [{ sentence: 'Air quality deteriorated rapidly.', translation: '空气质量迅速恶化。' }],
      derivatives: [{ word: 'deterioration', pos: 'n.', meaning: '恶化' }],
      aiExplanation: longExplanation,
    });

    const enriched = await enrichWordInlineAndPersist(bareWord, dummyAiConfig, {
      database: testDb,
      now: new Date('2026-12-29T13:00:00.000Z'),
    });
    expect(enriched.letterStructure).toBe('de(向下) · terior(更差) · ate');
    expect(enriched.phonetics).toEqual({ uk: '/dɪˈtɪəriəreɪt/', us: '/dɪˈtɪriəreɪt/' });
    expect(enriched.posMeanings[0]).toMatchObject({
      pos: 'vt.',
      meaning: '缓解，减轻',
      englishDef: 'to become worse',
    });
    expect(enriched.examples).toHaveLength(1);
    expect(enriched.collocations).toHaveLength(1);
    expect(enriched.derivatives).toHaveLength(1);
    expect(enriched.aiExplanation).toBe(longExplanation);
    expect(enriched.mnemonic?.type).toBe('root');
    expect(enriched.mnemonic?.text.length).toBeLessThanOrEqual(120);
    expect(enriched.aiEnrichedAt).toBe('2026-12-29T13:00:00.000Z');
    // Preserved identity / progress / notes / isUserEdited
    expect(enriched.packId).toBe('ielts-core');
    expect(enriched.notes).toBe('个人重要笔记');
    expect(enriched.inWordbook).toBe(true);
    expect(enriched.bookStatus).toBe('fuzzy');
    expect(enriched.srs).toEqual(bareWord.srs);
    expect(enriched.isUserEdited).toBeUndefined();

    // Case 2: word already has user mnemonic & examples -> MUST NOT overwrite them
    const customWord = makeWord({
      id: 'exacerbate',
      word: 'exacerbate',
      examples: [{ sentence: 'Original example sentence.', translation: '原始例句。' }],
      mnemonic: { type: 'custom', text: '用户手写助记，严禁覆盖', updatedAt: '2026-12-01T00:00:00.000Z' },
    });
    await testDb.words.put(customWord);

    enrichMock.mockResolvedValueOnce({
      examples: [{ sentence: 'AI replacement example.', translation: 'AI 例句。' }],
      aiExplanation: '新的 AI 解释。',
    });

    const enrichedCustom = await enrichWordInlineAndPersist(customWord, dummyAiConfig, {
      database: testDb,
      now: new Date('2026-12-29T13:05:00.000Z'),
    });
    expect(enrichedCustom.examples).toEqual(customWord.examples);
    expect(enrichedCustom.mnemonic).toEqual(customWord.mnemonic);
    expect(enrichedCustom.aiExplanation).toBe('新的 AI 解释。');

    // Case 3 (Negative): AI throws -> rejects and leaves DB record completely untouched
    const beforeFailure = await testDb.words.get('exacerbate');
    enrichMock.mockRejectedValueOnce(new Error('AI timeout'));
    await expect(
      enrichWordInlineAndPersist(beforeFailure!, dummyAiConfig, { database: testDb }),
    ).rejects.toThrow('AI timeout');
    expect(await testDb.words.get('exacerbate')).toEqual(beforeFailure);
  });
});
