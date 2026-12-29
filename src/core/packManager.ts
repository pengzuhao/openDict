import {
  DEFAULT_PACK_ID,
  db,
  normalizeWordId,
  type OpenDictDB,
} from '../db';
import {
  BUILTIN_CHAPTER_TITLES,
  type ArchivedWordProgress,
  type ExamSkill,
  type PackChapterMeta,
  type PackId,
  type PackShardFile,
  type PackShardWord,
  type VocabPackManifestEntry,
  type VocabPacksManifest,
  type WordEntry,
} from '../types';
import { httpFetch } from './nativeHttp';
import { isCapacitorNativePlatform } from './pwa';
import { createInitialSrs, formatLocalDate } from './srs';

export { DEFAULT_PACK_ID };

export const OPTIONAL_PACK_IDS: readonly PackId[] = [
  'ielts-listening-scenarios',
  'ielts-writing-speaking',
  'ielts-foundation-cet',
  'ielts-academic-75',
] as const;

export const ALL_PACK_IDS: readonly PackId[] = [
  DEFAULT_PACK_ID,
  ...OPTIONAL_PACK_IDS,
] as const;

export const DEFAULT_LOCAL_PACK_BASE_URL = './data/packs';
export const DEFAULT_REMOTE_PACK_BASE_URL =
  'https://pengzuhao.github.io/openDict/data/packs';
export const MANIFEST_CACHE_STORAGE_KEY = 'opendict_packs_manifest_cache_v1';

const DEFAULT_FETCH_TIMEOUT_MS = 30_000;

/**
 * Convert raw browser/network errors (such as `Failed to fetch`) into friendly Chinese copy.
 */
export function toFriendlyNetworkError(err: unknown, fallback = '当前处于离线或网络受限状态，请联网后重试。'): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (/failed to fetch|load failed|networkerror|network request failed|err_internet_disconnected|err_failed|fetch failed|aborted|timeout/i.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

export function readCachedPacksManifest(): VocabPacksManifest | null {
  try {
    const raw = globalThis.localStorage?.getItem(MANIFEST_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return isValidManifest(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedPacksManifest(manifest: VocabPacksManifest): void {
  try {
    globalThis.localStorage?.setItem(MANIFEST_CACHE_STORAGE_KEY, JSON.stringify(manifest));
  } catch {
    // Best-effort cache; ignore storage quota errors
  }
}

function trimTrailingSlashes(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function resolvePackUrl(baseUrl: string, relativePath: string): string {
  const cleanBase = trimTrailingSlashes(baseUrl);
  const cleanPath = relativePath.replace(/^\/+/, '');
  return `${cleanBase}/${cleanPath}`;
}

function isNativeRuntime(): boolean {
  try {
    return isCapacitorNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Compute lowercase SHA-256 hex digest using WebCrypto `crypto.subtle.digest`.
 */
export async function sha256Hex(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前环境不支持 WebCrypto SHA-256 校验。');
  }
  const input =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : new Uint8Array(buffer);

  const digest = await subtle.digest('SHA-256', input);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Return the display title for a pack chapter, preferring manifest `chapterMeta`.
 */
export function getPackChapterTitle(chapter: number, meta?: PackChapterMeta[]): string {
  const matched = meta?.find((entry) => entry.chapter === chapter);
  if (matched?.title && matched.title.trim()) {
    return matched.title.trim();
  }
  return BUILTIN_CHAPTER_TITLES[chapter] ?? `第 ${chapter} 章`;
}

function isValidManifest(value: unknown): value is VocabPacksManifest {
  if (!value || typeof value !== 'object') return false;
  const obj = value as Record<string, unknown>;
  return Array.isArray(obj.packs);
}

async function fetchManifestFromBase(
  baseUrl: string,
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<VocabPacksManifest> {
  const url = resolvePackUrl(baseUrl, 'manifest.json');
  const res = await httpFetch(url, {
    timeoutMs: options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  });
  if (!res.ok) {
    throw new Error(`无法加载词库清单（HTTP ${res.status}）：${url}`);
  }
  const data = (await res.json()) as unknown;
  if (!isValidManifest(data)) {
    throw new Error('词库清单格式无效。');
  }
  writeCachedPacksManifest(data);
  return data;
}

export interface FetchPacksManifestOptions {
  baseUrl?: string;
  preferRemote?: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Fetch `manifest.json` describing all vocabulary packs and shards.
 * - Web/PWA defaults to local `./data/packs/manifest.json`.
 * - Capacitor native prefers `${baseUrl}/manifest.json` (default GitHub Pages HTTPS) via `httpFetch`,
 *   falling back to `./data/packs/manifest.json` so `ielts-core` remains offline-safe.
 */
export async function fetchPacksManifest(
  options: FetchPacksManifestOptions = {},
): Promise<VocabPacksManifest> {
  const preferRemote = options.preferRemote ?? isNativeRuntime();
  const requestedBase = options.baseUrl ? trimTrailingSlashes(options.baseUrl) : undefined;

  if (preferRemote) {
    const remoteBase = requestedBase ?? DEFAULT_REMOTE_PACK_BASE_URL;
    try {
      return await fetchManifestFromBase(remoteBase, options);
    } catch (remoteErr) {
      if (options.signal?.aborted) {
        throw remoteErr;
      }
      if (remoteBase !== DEFAULT_LOCAL_PACK_BASE_URL) {
        try {
          return await fetchManifestFromBase(DEFAULT_LOCAL_PACK_BASE_URL, options);
        } catch {
          throw remoteErr;
        }
      }
      throw remoteErr;
    }
  }

  const localBase = requestedBase ?? DEFAULT_LOCAL_PACK_BASE_URL;
  return fetchManifestFromBase(localBase, options);
}

function unionStrings(existing?: string[], additions?: string[]): string[] {
  const set = new Set<string>();
  if (Array.isArray(existing)) {
    for (const item of existing) {
      if (item && typeof item === 'string') set.add(item);
    }
  }
  if (Array.isArray(additions)) {
    for (const item of additions) {
      if (item && typeof item === 'string') set.add(item);
    }
  }
  return Array.from(set);
}

function mergeExamSkills(existing?: ExamSkill[], additions?: ExamSkill[]): ExamSkill[] | undefined {
  const set = new Set<ExamSkill>();
  if (Array.isArray(existing)) {
    for (const s of existing) set.add(s);
  }
  if (Array.isArray(additions)) {
    for (const s of additions) set.add(s);
  }
  return set.size > 0 ? Array.from(set) : undefined;
}

function materializeShardWord(
  shardWord: PackShardWord,
  packId: PackId,
  nowIso: string,
  today: string,
  archived?: ArchivedWordProgress,
): WordEntry {
  const id = normalizeWordId(shardWord.id || shardWord.word);
  const frequency = shardWord.frequency ?? 'medium';
  const baseWord: WordEntry = {
    id,
    word: shardWord.word,
    chapter: shardWord.chapter,
    orderInChapter: shardWord.orderInChapter,
    packId,
    sourcePackIds: [packId],
    examSkills:
      Array.isArray(shardWord.examSkills) && shardWord.examSkills.length > 0
        ? [...shardWord.examSkills]
        : undefined,
    examSceneTag: shardWord.examSceneTag,
    examBoard: shardWord.examBoard,
    letterStructure: shardWord.letterStructure?.trim() || shardWord.word,
    phonetics: {
      ...(shardWord.phonetics?.uk ? { uk: shardWord.phonetics.uk } : {}),
      ...(shardWord.phonetics?.us ? { us: shardWord.phonetics.us } : {}),
    },
    pos: Array.isArray(shardWord.pos) ? [...shardWord.pos] : [],
    posMeanings: Array.isArray(shardWord.posMeanings)
      ? shardWord.posMeanings.map((m) => ({ ...m }))
      : [],
    frequency,
    isHighFreq: typeof shardWord.isHighFreq === 'boolean' ? shardWord.isHighFreq : frequency === 'high',
    topics:
      Array.isArray(shardWord.topics) && shardWord.topics.length > 0
        ? [...shardWord.topics]
        : ['general'],
    collocations: Array.isArray(shardWord.collocations)
      ? shardWord.collocations.map((c) => ({ ...c }))
      : [],
    examples: Array.isArray(shardWord.examples)
      ? shardWord.examples.map((e) => ({ ...e }))
      : [],
    derivatives: Array.isArray(shardWord.derivatives)
      ? shardWord.derivatives.map((d) => ({ ...d }))
      : [],
    aiExplanation: shardWord.aiExplanation,
    learnedInChapter: false,
    inWordbook: false,
    bookStatus: 'new',
    srs: createInitialSrs(today),
    source: 'builtin',
    publishedBy: 'builtin',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (archived) {
    return {
      ...baseWord,
      learnedInChapter: archived.learnedInChapter,
      inWordbook: archived.inWordbook,
      bookStatus: archived.bookStatus,
      srs: archived.srs ? { ...archived.srs } : baseWord.srs,
      notes: archived.notes,
      ...(archived.mnemonic?.text?.trim() ? { mnemonic: { ...archived.mnemonic } } : {}),
      ...(typeof archived.chopped === 'boolean' ? { chopped: archived.chopped } : {}),
      updatedAt: archived.updatedAt || nowIso,
    };
  }

  return baseWord;
}

/**
 * Merge only pack provenance & missing exam metadata into an existing word,
 * strictly preserving ALL user progress, SM-2 state, wordbook flag, notes, and content edits.
 */
function mergeProvenanceIntoExisting(
  existing: WordEntry,
  shardWord: PackShardWord,
  packId: PackId,
): WordEntry | null {
  const existingSources = Array.isArray(existing.sourcePackIds) ? existing.sourcePackIds : [];
  const nextSources = unionStrings(
    existingSources.length > 0
      ? existingSources
      : existing.packId
        ? [existing.packId]
        : [],
    [packId],
  );
  const sourcesChanged =
    nextSources.length !== existingSources.length ||
    nextSources.some((s, idx) => s !== existingSources[idx]);

  const hasExamSkills = Array.isArray(existing.examSkills) && existing.examSkills.length > 0;
  const nextExamSkills = hasExamSkills
    ? existing.examSkills
    : mergeExamSkills(existing.examSkills, shardWord.examSkills);
  const skillsChanged = !hasExamSkills && Boolean(nextExamSkills && nextExamSkills.length > 0);

  const nextExamSceneTag = existing.examSceneTag || shardWord.examSceneTag;
  const sceneChanged = !existing.examSceneTag && Boolean(shardWord.examSceneTag);

  const nextExamBoard = existing.examBoard || shardWord.examBoard;
  const boardChanged = !existing.examBoard && Boolean(shardWord.examBoard);

  if (!sourcesChanged && !skillsChanged && !sceneChanged && !boardChanged) {
    return null;
  }

  return {
    ...existing,
    sourcePackIds: nextSources,
    ...(skillsChanged ? { examSkills: nextExamSkills } : {}),
    ...(sceneChanged ? { examSceneTag: nextExamSceneTag } : {}),
    ...(boardChanged ? { examBoard: nextExamBoard } : {}),
  };
}

function parseShardPayload(bytes: ArrayBuffer, expectedPackId: PackId): PackShardFile {
  const decoder = new TextDecoder('utf-8');
  const text = decoder.decode(bytes);
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`分片数据格式无效（${expectedPackId}）。`);
  }
  const obj = parsed as Partial<PackShardFile>;
  if (!Array.isArray(obj.words)) {
    throw new Error(`分片缺少 words 数组（${expectedPackId}）。`);
  }
  return {
    packId: (obj.packId as PackId) ?? expectedPackId,
    shardId: String(obj.shardId ?? ''),
    words: obj.words,
  };
}

function findPackEntry(manifest: VocabPacksManifest, packId: PackId): VocabPackManifestEntry {
  const entry = manifest.packs.find((p) => p.packId === packId);
  if (!entry) {
    throw new Error(`词库清单中未找到词包：${packId}`);
  }
  return entry;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function countPackTargetWords(entry: VocabPackManifestEntry): number {
  const shardSum = entry.shards.reduce((acc, s) => acc + (s.count || 0), 0);
  return shardSum > 0 ? shardSum : entry.uniqueNewWords;
}

export interface HydrateCorePackProgress {
  loadedShards: number;
  totalShards: number;
  loadedWords: number;
  totalWords: number;
  shardId?: string;
}

export interface HydrateCorePackOptions {
  manifest?: VocabPacksManifest;
  baseUrl?: string;
  database?: OpenDictDB;
  onProgress?: (progress: HydrateCorePackProgress) => void;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface HydrateCorePackResult {
  loadedShards: number;
  totalShards: number;
  addedWords: number;
  skippedWords: number;
  errors: string[];
}

/**
 * Lazily hydrate the remaining shards of `ielts-core` (Ch.6–200) into IndexedDB in the background.
 * Resumes from `installedShards`, verifies SHA-256 when provided, isolates shard errors so Ch.1–5
 * stay untouched, and yields between shards.
 */
export async function hydrateCorePackBackground(
  options: HydrateCorePackOptions = {},
): Promise<HydrateCorePackResult> {
  const database = options.database ?? db;
  const baseUrl = trimTrailingSlashes(options.baseUrl ?? DEFAULT_LOCAL_PACK_BASE_URL);
  const manifest =
    options.manifest ??
    (await fetchPacksManifest({
      baseUrl: options.baseUrl,
      preferRemote: false,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    }));

  const packEntry = findPackEntry(manifest, DEFAULT_PACK_ID);
  const totalShards = packEntry.shards.length;
  const totalWords = countPackTargetWords(packEntry);

  const existingRecord = await database.installedPacks.get(DEFAULT_PACK_ID);
  const installedShardsSet = new Set<string>(existingRecord?.installedShards ?? []);
  const shardCountById = new Map(packEntry.shards.map((s) => [s.id, s.count || 0]));

  let loadedWords = Array.from(installedShardsSet).reduce(
    (sum, id) => sum + (shardCountById.get(id) ?? 0),
    0,
  );
  let loadedShards = installedShardsSet.size;
  let addedWords = 0;
  let skippedWords = 0;
  const errors: string[] = [];

  if (totalShards === 0) {
    const nowIso = new Date().toISOString();
    await database.installedPacks.put({
      packId: DEFAULT_PACK_ID,
      version: packEntry.version,
      status: 'installed',
      installedAt: existingRecord?.installedAt ?? nowIso,
      updatedAt: nowIso,
      installedShards: [],
      totalShards: 0,
      loadedWords: packEntry.builtinIncludedWords ?? 0,
      totalWords: packEntry.totalCoveredWords ?? packEntry.uniqueNewWords,
    });
    return { loadedShards: 0, totalShards: 0, addedWords: 0, skippedWords: 0, errors: [] };
  }

  // Mark hydrating if shards remain
  if (loadedShards < totalShards) {
    await database.installedPacks.put({
      packId: DEFAULT_PACK_ID,
      version: packEntry.version,
      status: 'hydrating',
      installedAt: existingRecord?.installedAt,
      updatedAt: new Date().toISOString(),
      installedShards: Array.from(installedShardsSet),
      totalShards,
      loadedWords,
      totalWords,
    });
  }

  for (const shard of packEntry.shards) {
    if (options.signal?.aborted) {
      break;
    }
    if (installedShardsSet.has(shard.id)) {
      options.onProgress?.({
        loadedShards,
        totalShards,
        loadedWords,
        totalWords,
        shardId: shard.id,
      });
      continue;
    }

    try {
      const shardUrl = resolvePackUrl(baseUrl, shard.path);
      const res = await httpFetch(shardUrl, {
        timeoutMs: options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
        signal: options.signal,
        fetchImpl: options.fetchImpl,
        rawBytes: true,
      });
      if (!res.ok) {
        throw new Error(`核心分片 ${shard.id} 加载失败（HTTP ${res.status}）。`);
      }

      const buffer = await res.arrayBuffer();
      if (shard.sha256 && shard.sha256.trim()) {
        const actualHash = await sha256Hex(buffer);
        if (actualHash !== shard.sha256.trim().toLowerCase()) {
          throw new Error(`核心分片 ${shard.id} 校验失败。`);
        }
      }

      const shardFile = parseShardPayload(buffer, DEFAULT_PACK_ID);
      const nowIso = new Date().toISOString();
      const today = formatLocalDate();
      let shardAdded = 0;
      let shardSkipped = 0;

      await database.transaction(
        'rw',
        database.words,
        database.installedPacks,
        async () => {
          const ids = shardFile.words
            .map((w) => normalizeWordId(w.id || w.word))
            .filter(Boolean);
          const existingList = await database.words.bulkGet(ids);
          const existingById = new Map<string, WordEntry>();
          for (const item of existingList) {
            if (item) existingById.set(item.id, item);
          }

          const toPut: WordEntry[] = [];
          for (const shardWord of shardFile.words) {
            const id = normalizeWordId(shardWord.id || shardWord.word);
            if (!id) {
              shardSkipped += 1;
              continue;
            }
            const existing = existingById.get(id);
            if (existing) {
              const merged = mergeProvenanceIntoExisting(existing, shardWord, DEFAULT_PACK_ID);
              if (merged) {
                toPut.push(merged);
              }
              shardSkipped += 1;
            } else {
              const created = materializeShardWord(shardWord, DEFAULT_PACK_ID, nowIso, today);
              toPut.push(created);
              existingById.set(id, created);
              shardAdded += 1;
            }
          }

          if (toPut.length > 0) {
            await database.words.bulkPut(toPut);
          }

          installedShardsSet.add(shard.id);
          loadedShards = installedShardsSet.size;
          loadedWords += shard.count || shardFile.words.length;

          await database.installedPacks.put({
            packId: DEFAULT_PACK_ID,
            version: packEntry.version,
            status: loadedShards >= totalShards ? 'installed' : 'hydrating',
            installedAt: existingRecord?.installedAt ?? nowIso,
            updatedAt: nowIso,
            installedShards: Array.from(installedShardsSet),
            totalShards,
            loadedWords,
            totalWords,
            ...(errors.length > 0 ? { errorMessage: errors[0] } : {}),
          });
        },
      );

      addedWords += shardAdded;
      skippedWords += shardSkipped;

      options.onProgress?.({
        loadedShards,
        totalShards,
        loadedWords,
        totalWords,
        shardId: shard.id,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(message);
    }

    await yieldToEventLoop();
  }

  const finalNow = new Date().toISOString();
  const isComplete = installedShardsSet.size >= totalShards;
  await database.installedPacks.put({
    packId: DEFAULT_PACK_ID,
    version: packEntry.version,
    status: isComplete ? 'installed' : errors.length > 0 ? 'error' : 'hydrating',
    installedAt: existingRecord?.installedAt ?? (isComplete ? finalNow : undefined),
    updatedAt: finalNow,
    installedShards: Array.from(installedShardsSet),
    totalShards,
    loadedWords,
    totalWords,
    ...(errors.length > 0 ? { errorMessage: errors[0] } : {}),
  });

  return {
    loadedShards: installedShardsSet.size,
    totalShards,
    addedWords,
    skippedWords,
    errors,
  };
}

export interface DownloadOptionalPackProgress {
  loadedShards: number;
  totalShards: number;
  loadedWords: number;
  totalWords: number;
  currentShard?: string;
}

export interface DownloadOptionalPackOptions {
  manifest?: VocabPacksManifest;
  baseUrl?: string;
  database?: OpenDictDB;
  onProgress?: (progress: DownloadOptionalPackProgress) => void;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface DownloadOptionalPackResult {
  addedWords: number;
  mergedWords: number;
  restoredProgress: number;
  totalShards: number;
}

/**
 * Download and verify an optional vocabulary expansion pack shard-by-shard.
 * - Rejects calling on `ielts-core`.
 * - Resumes cleanly from `installedShards` on retry.
 * - Strictly validates WebCrypto SHA-256 against `shard.sha256`.
 * - Preserves existing words/progress/edits (only merging `sourcePackIds` & missing exam metadata).
 * - Automatically restores and clears matching `archivedProgress` rows.
 */
export async function downloadOptionalPack(
  packId: PackId,
  options: DownloadOptionalPackOptions = {},
): Promise<DownloadOptionalPackResult> {
  if (packId === DEFAULT_PACK_ID) {
    throw new Error('「雅思核心」为默认内置词库，无需手动下载。');
  }

  const database = options.database ?? db;
  const preferRemote = isNativeRuntime();
  const baseUrl = trimTrailingSlashes(
    options.baseUrl ?? (preferRemote ? DEFAULT_REMOTE_PACK_BASE_URL : DEFAULT_LOCAL_PACK_BASE_URL),
  );

  const manifest =
    options.manifest ??
    (await fetchPacksManifest({
      baseUrl: options.baseUrl,
      preferRemote,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs,
    }));

  const packEntry = findPackEntry(manifest, packId);
  const totalShards = packEntry.shards.length;
  const totalWords = countPackTargetWords(packEntry);

  const existingRecord = await database.installedPacks.get(packId);
  const installedShardsSet = new Set<string>(existingRecord?.installedShards ?? []);
  const shardCountById = new Map(packEntry.shards.map((s) => [s.id, s.count || 0]));

  let loadedShards = installedShardsSet.size;
  let loadedWords = Array.from(installedShardsSet).reduce(
    (sum, id) => sum + (shardCountById.get(id) ?? 0),
    0,
  );
  let addedWords = 0;
  let mergedWords = 0;
  let restoredProgress = 0;

  await database.installedPacks.put({
    packId,
    version: packEntry.version,
    status: 'downloading',
    installedAt: existingRecord?.installedAt,
    updatedAt: new Date().toISOString(),
    installedShards: Array.from(installedShardsSet),
    totalShards,
    loadedWords,
    totalWords,
  });

  for (const shard of packEntry.shards) {
    if (options.signal?.aborted) {
      const abortErr = new Error('下载已取消，已保留已完成分片，可随时点击继续重试。');
      await database.installedPacks.put({
        packId,
        version: packEntry.version,
        status: 'error',
        installedAt: existingRecord?.installedAt,
        updatedAt: new Date().toISOString(),
        installedShards: Array.from(installedShardsSet),
        totalShards,
        loadedWords,
        totalWords,
        errorMessage: abortErr.message,
      });
      throw abortErr;
    }

    if (installedShardsSet.has(shard.id)) {
      options.onProgress?.({
        loadedShards,
        totalShards,
        loadedWords,
        totalWords,
        currentShard: shard.id,
      });
      continue;
    }

    const shardUrl = resolvePackUrl(baseUrl, shard.path);
    let buffer: ArrayBuffer;

    try {
      const res = await httpFetch(shardUrl, {
        timeoutMs: options.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS,
        signal: options.signal,
        fetchImpl: options.fetchImpl,
        rawBytes: true,
      });
      if (!res.ok) {
        throw new Error(`分片下载失败（HTTP ${res.status}），已保留已完成分片，请点击一键重试。`);
      }
      buffer = await res.arrayBuffer();
    } catch (err) {
      const message =
        err instanceof Error && err.message.includes('已保留已完成分片')
          ? err.message
          : `网络异常导致分片下载失败，已保留已完成分片，请点击一键重试。`;
      await database.installedPacks.put({
        packId,
        version: packEntry.version,
        status: 'error',
        installedAt: existingRecord?.installedAt,
        updatedAt: new Date().toISOString(),
        installedShards: Array.from(installedShardsSet),
        totalShards,
        loadedWords,
        totalWords,
        errorMessage: message,
      });
      throw new Error(message);
    }

    const expectedHash = shard.sha256?.trim().toLowerCase();
    if (!expectedHash) {
      const msg = '分片缺少校验签名，已保留已完成分片，请点击一键重试。';
      await database.installedPacks.put({
        packId,
        version: packEntry.version,
        status: 'error',
        installedAt: existingRecord?.installedAt,
        updatedAt: new Date().toISOString(),
        installedShards: Array.from(installedShardsSet),
        totalShards,
        loadedWords,
        totalWords,
        errorMessage: msg,
      });
      throw new Error(msg);
    }

    const actualHash = await sha256Hex(buffer);
    if (actualHash !== expectedHash) {
      const msg = '分片校验失败，已保留已完成分片，请点击一键重试。';
      await database.installedPacks.put({
        packId,
        version: packEntry.version,
        status: 'error',
        installedAt: existingRecord?.installedAt,
        updatedAt: new Date().toISOString(),
        installedShards: Array.from(installedShardsSet),
        totalShards,
        loadedWords,
        totalWords,
        errorMessage: msg,
      });
      throw new Error(msg);
    }

    const shardFile = parseShardPayload(buffer, packId);
    const nowIso = new Date().toISOString();
    const today = formatLocalDate();

    let shardAdded = 0;
    let shardMerged = 0;
    let shardRestored = 0;

    await database.transaction(
      'rw',
      database.words,
      database.archivedProgress,
      database.installedPacks,
      async () => {
        const ids = shardFile.words
          .map((w) => normalizeWordId(w.id || w.word))
          .filter(Boolean);

        const [existingList, archivedList] = await Promise.all([
          database.words.bulkGet(ids),
          database.archivedProgress.bulkGet(ids),
        ]);

        const existingById = new Map<string, WordEntry>();
        for (const item of existingList) {
          if (item) existingById.set(item.id, item);
        }

        const archivedById = new Map<string, ArchivedWordProgress>();
        for (const arch of archivedList) {
          if (arch) archivedById.set(arch.id, arch);
        }

        const toPut: WordEntry[] = [];
        const restoredIds: string[] = [];

        for (const shardWord of shardFile.words) {
          const id = normalizeWordId(shardWord.id || shardWord.word);
          if (!id) continue;

          const existing = existingById.get(id);
          if (existing) {
            const merged = mergeProvenanceIntoExisting(existing, shardWord, packId);
            if (merged) {
              toPut.push(merged);
            }
            shardMerged += 1;
          } else {
            const archived = archivedById.get(id);
            const created = materializeShardWord(shardWord, packId, nowIso, today, archived);
            toPut.push(created);
            existingById.set(id, created);
            shardAdded += 1;
            if (archived) {
              restoredIds.push(id);
              archivedById.delete(id);
              shardRestored += 1;
            }
          }
        }

        if (toPut.length > 0) {
          await database.words.bulkPut(toPut);
        }
        if (restoredIds.length > 0) {
          await database.archivedProgress.bulkDelete(restoredIds);
        }

        installedShardsSet.add(shard.id);
        loadedShards = installedShardsSet.size;
        loadedWords += shard.count || shardFile.words.length;

        const done = loadedShards >= totalShards;
        await database.installedPacks.put({
          packId,
          version: packEntry.version,
          status: done ? 'installed' : 'downloading',
          installedAt: done ? (existingRecord?.installedAt ?? nowIso) : existingRecord?.installedAt,
          updatedAt: nowIso,
          installedShards: Array.from(installedShardsSet),
          totalShards,
          loadedWords,
          totalWords,
        });
      },
    );

    addedWords += shardAdded;
    mergedWords += shardMerged;
    restoredProgress += shardRestored;

    options.onProgress?.({
      loadedShards,
      totalShards,
      loadedWords,
      totalWords,
      currentShard: shard.id,
    });
  }

  const finalNow = new Date().toISOString();
  await database.installedPacks.put({
    packId,
    version: packEntry.version,
    status: 'installed',
    installedAt: existingRecord?.installedAt ?? finalNow,
    updatedAt: finalNow,
    installedShards: Array.from(installedShardsSet),
    totalShards,
    loadedWords: totalWords,
    totalWords,
  });

  return {
    addedWords,
    mergedWords,
    restoredProgress,
    totalShards,
  };
}

export interface UninstallOptionalPackOptions {
  database?: OpenDictDB;
}

export interface UninstallOptionalPackResult {
  removedWords: number;
  keptWordbookWords: number;
  keptCustomWords: number;
  archivedProgressCount: number;
}

function hasWordLearningProgress(word: WordEntry): boolean {
  return Boolean(
    word.learnedInChapter ||
      word.chopped ||
      word.bookStatus !== 'new' ||
      (word.srs?.reps ?? 0) > 0 ||
      (word.srs?.lapses ?? 0) > 0 ||
      Boolean(word.mnemonic?.text?.trim()),
  );
}

function isCustomOrAdminWord(word: WordEntry): boolean {
  if (word.isUserEdited === true) return true;
  if (word.source !== 'builtin') return true;
  if (
    word.publishedBy === 'admin_manual' ||
    word.publishedBy === 'admin_pipeline' ||
    word.publishedBy === 'import'
  ) {
    return true;
  }
  return false;
}

/**
 * Uninstall an optional vocabulary pack safely without losing user learning history or wordbook items.
 * - HARD BLOCKS uninstalling `ielts-core`.
 * - Keeps `inWordbook === true`, custom/import/admin words, noted words, and content-edited words.
 * - Archives learned / SRS words to `archivedProgress` before deleting their static rows to free space.
 */
export async function uninstallOptionalPack(
  packId: PackId,
  options: UninstallOptionalPackOptions = {},
): Promise<UninstallOptionalPackResult> {
  if (packId === DEFAULT_PACK_ID) {
    throw new Error('默认内置的「雅思核心」词库禁止卸载。');
  }

  const database = options.database ?? db;
  let removedWords = 0;
  let keptWordbookWords = 0;
  let keptCustomWords = 0;
  let archivedProgressCount = 0;

  await database.transaction(
    'rw',
    database.words,
    database.archivedProgress,
    database.installedPacks,
    async () => {
      const ownedWords = await database.words.where('packId').equals(packId).toArray();
      const toArchive: ArchivedWordProgress[] = [];
      const toDeleteIds: string[] = [];
      const nowIso = new Date().toISOString();

      for (const word of ownedWords) {
        if (word.inWordbook) {
          keptWordbookWords += 1;
          continue;
        }

        const hasNotes = Boolean(word.notes && word.notes.trim());
        const hasProgress = hasWordLearningProgress(word);
        const contentEditedWithoutProgress =
          !hasProgress &&
          Boolean(word.createdAt && word.updatedAt && word.updatedAt > word.createdAt);

        if (isCustomOrAdminWord(word) || hasNotes || contentEditedWithoutProgress) {
          keptCustomWords += 1;
          continue;
        }

        if (hasProgress) {
          toArchive.push({
            id: word.id,
            packId,
            chapter: word.chapter,
            orderInChapter: word.orderInChapter,
            learnedInChapter: Boolean(word.learnedInChapter),
            inWordbook: false,
            bookStatus: word.bookStatus,
            srs: { ...word.srs },
            ...(word.notes ? { notes: word.notes } : {}),
            ...(word.mnemonic?.text?.trim() ? { mnemonic: { ...word.mnemonic } } : {}),
            ...(typeof word.chopped === 'boolean' ? { chopped: word.chopped } : {}),
            updatedAt: word.updatedAt || nowIso,
          });
          archivedProgressCount += 1;
        }

        toDeleteIds.push(word.id);
        removedWords += 1;
      }

      if (toArchive.length > 0) {
        await database.archivedProgress.bulkPut(toArchive);
      }
      if (toDeleteIds.length > 0) {
        await database.words.bulkDelete(toDeleteIds);
      }

      const existingRecord = await database.installedPacks.get(packId);
      await database.installedPacks.put({
        packId,
        version: existingRecord?.version ?? '1.0.0',
        status: 'uninstalled',
        updatedAt: nowIso,
        installedShards: [],
        totalShards: existingRecord?.totalShards ?? 0,
        loadedWords: 0,
        totalWords: existingRecord?.totalWords ?? 0,
      });
    },
  );

  return {
    removedWords,
    keptWordbookWords,
    keptCustomWords,
    archivedProgressCount,
  };
}
