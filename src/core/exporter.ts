import {
  DEFAULT_PACK_ID,
  db,
  getInstalledPacks,
  getSettings,
  isProtectedFromSeedOverwrite,
  saveSettings,
  type OpenDictDB,
} from '../db';
import type {
  AppSettings,
  ArchivedWordProgress,
  ExportBackupPayload,
  GistSyncBackupV3,
  PackId,
  WordEntry,
  WordProgressSyncItem,
} from '../types';

export const BACKUP_SCHEMA_VERSION = 2;
export const GIST_SYNC_SCHEMA_VERSION = 3;

function parseIsoMs(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function sanitizeSettingsForBackup(settings: AppSettings, includeApiKey: boolean): AppSettings {
  return {
    ...settings,
    ai: {
      ...settings.ai,
      apiKey: includeApiKey ? settings.ai.apiKey : '',
      providerKeys: includeApiKey ? { ...(settings.ai.providerKeys ?? {}) } : {},
      ...(settings.ai.fallback
        ? {
            fallback: {
              ...settings.ai.fallback,
              apiKey: includeApiKey ? settings.ai.fallback.apiKey : '',
            },
          }
        : {}),
    },
    cloudSync: {
      ...settings.cloudSync,
      token: includeApiKey ? settings.cloudSync.token : '',
    },
  };
}

/**
 * Determine whether a word carries any user learning/wordbook/note state that must sync.
 */
export function hasUserWordProgress(word: WordEntry): boolean {
  return Boolean(
    word.learnedInChapter === true ||
      word.chopped === true ||
      word.inWordbook === true ||
      word.bookStatus !== 'new' ||
      (word.srs?.reps ?? 0) > 0 ||
      (word.srs?.lapses ?? 0) > 0 ||
      Boolean(word.notes?.trim()) ||
      Boolean(word.mnemonic?.text?.trim()),
  );
}

function isCustomOrEditedWord(word: WordEntry): boolean {
  if (word.isUserEdited === true) return true;
  if (word.source !== 'builtin') return true;
  if (
    word.publishedBy === 'admin_manual' ||
    word.publishedBy === 'admin_pipeline' ||
    word.publishedBy === 'import'
  ) {
    return true;
  }
  // Fallback for legacy edits made before `isUserEdited` existed
  if (!hasUserWordProgress(word) && isProtectedFromSeedOverwrite(word)) {
    return true;
  }
  return false;
}

function isOptionalPackId(packId?: string): packId is PackId {
  return Boolean(packId && packId !== DEFAULT_PACK_ID && packId !== 'custom');
}

function toWordProgressSyncItem(
  word: WordEntry | ArchivedWordProgress,
): WordProgressSyncItem {
  const hasNotes = Boolean(word.notes?.trim());
  const hasMnemonic = Boolean(word.mnemonic?.text?.trim());
  return {
    id: word.id,
    ...(word.packId ? { packId: word.packId } : {}),
    learnedInChapter: Boolean(word.learnedInChapter),
    inWordbook: Boolean(word.inWordbook),
    bookStatus: word.bookStatus,
    srs: { ...word.srs },
    ...(hasNotes ? { notes: word.notes } : {}),
    ...(hasMnemonic && word.mnemonic ? { mnemonic: { ...word.mnemonic } } : {}),
    ...(typeof word.chopped === 'boolean' ? { chopped: word.chopped } : {}),
    updatedAt: word.updatedAt,
  };
}

function buildWordbookFallbackSnapshot(word: WordEntry): WordEntry {
  return {
    id: word.id,
    word: word.word,
    chapter: word.chapter,
    orderInChapter: word.orderInChapter,
    packId: word.packId,
    ...(Array.isArray(word.sourcePackIds) && word.sourcePackIds.length > 0
      ? { sourcePackIds: [...word.sourcePackIds] }
      : {}),
    ...(Array.isArray(word.examSkills) && word.examSkills.length > 0
      ? { examSkills: [...word.examSkills] }
      : {}),
    ...(word.examSceneTag ? { examSceneTag: word.examSceneTag } : {}),
    ...(word.examBoard ? { examBoard: word.examBoard } : {}),
    letterStructure: word.letterStructure,
    phonetics: {
      ...(word.phonetics?.uk ? { uk: word.phonetics.uk } : {}),
      ...(word.phonetics?.us ? { us: word.phonetics.us } : {}),
    },
    pos: Array.isArray(word.pos) ? [...word.pos] : [],
    posMeanings: Array.isArray(word.posMeanings)
      ? word.posMeanings.map((m) => ({
          pos: m.pos,
          meaning: m.meaning,
          ...(m.pattern ? { pattern: m.pattern } : {}),
        }))
      : [],
    frequency: word.frequency,
    isHighFreq: word.isHighFreq,
    topics: Array.isArray(word.topics) ? [...word.topics] : [],
    collocations: Array.isArray(word.collocations)
      ? word.collocations.slice(0, 2).map((c) => ({ ...c }))
      : [],
    examples: Array.isArray(word.examples)
      ? word.examples.slice(0, 1).map((e) => ({ ...e }))
      : [],
    derivatives: [],
    learnedInChapter: Boolean(word.learnedInChapter),
    inWordbook: true,
    bookStatus: word.bookStatus,
    srs: { ...word.srs },
    source: word.source,
    ...(word.publishedBy ? { publishedBy: word.publishedBy } : {}),
    ...(word.notes !== undefined ? { notes: word.notes } : {}),
    ...(word.mnemonic?.text?.trim() ? { mnemonic: { ...word.mnemonic } } : {}),
    ...(typeof word.chopped === 'boolean' ? { chopped: word.chopped } : {}),
    createdAt: word.createdAt,
    updatedAt: word.updatedAt,
  };
}

/**
 * Build a full OpenDict JSON backup payload (v2: includes 9-attribute words,
 * AI cache, quiz sessions, admin draft words, AI check plans, and settings).
 * By default, STRIPS `settings.ai.apiKey`, `settings.ai.fallback.apiKey`,
 * AND `settings.cloudSync.token` so exported files and cloud sync payloads
 * never leak secrets.
 */
export async function buildExportBackup(
  options: {
    includeApiKey?: boolean;
    database?: OpenDictDB;
  } = {},
  databaseArg?: OpenDictDB,
): Promise<ExportBackupPayload> {
  const database = databaseArg ?? options.database ?? db;
  const includeApiKey = Boolean(options.includeApiKey);

  const [words, aiCache, quizSessions, draftWords, checkPlans, settings] = await Promise.all([
    database.words.toArray(),
    database.aiCache.toArray(),
    database.quizSessions.toArray(),
    database.draftWords.toArray(),
    database.checkPlans.toArray(),
    getSettings(database),
  ]);

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    app: 'OpenDict',
    exportedAt: new Date().toISOString(),
    includesApiKey: includeApiKey,
    words,
    aiCache,
    quizSessions,
    draftWords,
    checkPlans,
    settings: sanitizeSettingsForBackup(settings, includeApiKey),
  };
}

/**
 * Build a slim OpenDict v3 cloud sync backup payload for GitHub Private Gist.
 * NEVER includes untouched static dictionary bodies, curated AI cache, or API keys/tokens.
 */
export async function buildGistSyncBackupV3(
  options: {
    database?: OpenDictDB;
    includeApiKey?: boolean;
  } = {},
): Promise<GistSyncBackupV3> {
  const database = options.database ?? db;

  const [
    words,
    aiCache,
    quizSessions,
    draftWords,
    checkPlans,
    settings,
    installedPacksRaw,
    archivedProgress,
  ] = await Promise.all([
    database.words.toArray(),
    database.aiCache.toArray(),
    database.quizSessions.toArray(),
    database.draftWords.toArray(),
    database.checkPlans.toArray(),
    getSettings(database),
    getInstalledPacks(database),
    database.archivedProgress.toArray(),
  ]);

  const installedPacks = installedPacksRaw
    .filter((pack) => pack.status !== 'uninstalled')
    .map((pack) => ({
      ...pack,
      installedShards: Array.isArray(pack.installedShards) ? [...pack.installedShards] : [],
    }));

  const progressMap = new Map<string, WordProgressSyncItem>();
  const customWords: WordEntry[] = [];
  const customWordIds = new Set<string>();
  const wordbookFallbackWords: WordEntry[] = [];

  for (const word of words) {
    const isCustom = isCustomOrEditedWord(word);
    if (isCustom) {
      customWords.push(word);
      customWordIds.add(word.id);
    }

    if (hasUserWordProgress(word)) {
      progressMap.set(word.id, toWordProgressSyncItem(word));
    }

    if (word.inWordbook && isOptionalPackId(word.packId) && !customWordIds.has(word.id)) {
      wordbookFallbackWords.push(buildWordbookFallbackSnapshot(word));
    }
  }

  for (const archived of archivedProgress) {
    const incoming = toWordProgressSyncItem(archived);
    const existing = progressMap.get(archived.id);
    if (!existing) {
      progressMap.set(archived.id, incoming);
      continue;
    }

    const incomingTs = Math.max(
      parseIsoMs(incoming.updatedAt),
      parseIsoMs(incoming.srs?.lastReviewedAt),
    );
    const existingTs = Math.max(
      parseIsoMs(existing.updatedAt),
      parseIsoMs(existing.srs?.lastReviewedAt),
    );
    if (incomingTs > existingTs) {
      progressMap.set(archived.id, {
        ...incoming,
        learnedInChapter: Boolean(existing.learnedInChapter || incoming.learnedInChapter),
      });
    } else if (!existing.learnedInChapter && incoming.learnedInChapter) {
      progressMap.set(archived.id, {
        ...existing,
        learnedInChapter: true,
      });
    }
  }

  const syncedAiCache = aiCache.filter(
    (entry) => entry.origin === 'ai' || entry.isLocked === true,
  );

  // ALWAYS strip secrets for GitHub Gist cloud sync regardless of options.includeApiKey.
  return {
    schemaVersion: GIST_SYNC_SCHEMA_VERSION,
    app: 'OpenDict',
    exportedAt: new Date().toISOString(),
    includesApiKey: false,
    installedPacks,
    progressItems: Array.from(progressMap.values()),
    customWords,
    wordbookFallbackWords,
    aiCache: syncedAiCache,
    checkPlans,
    quizSessions,
    draftWords,
    settings: sanitizeSettingsForBackup(settings, false),
  };
}

/**
 * Serialize full backup payload to formatted JSON string.
 */
export async function exportBackupJson(options: {
  includeApiKey?: boolean;
  database?: OpenDictDB;
} = {}): Promise<string> {
  const payload = await buildExportBackup(options);
  return JSON.stringify(payload, null, 2);
}

/**
 * Escape a single CSV cell following RFC 4180.
 */
export function escapeCsvCell(value: string | number | boolean | undefined | null): string {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Export vocabulary words (all 9 attributes + learning state) to an RFC 4180 CSV string.
 */
export function exportWordsToCsv(words: WordEntry[]): string {
  const headers = [
    'word',
    'letterStructure',
    'pos',
    'meaning',
    'englishDef',
    'pattern',
    'frequency',
    'isHighFreq',
    'collocations',
    'example',
    'examples',
    'derivatives',
    'aiExplanation',
    'uk',
    'us',
    'chapter',
    'topics',
    'learnedInChapter',
    'bookStatus',
    'inWordbook',
    'notes',
  ];

  const sorted = [...words].sort((a, b) => {
    if (a.chapter !== b.chapter) return a.chapter - b.chapter;
    if (a.orderInChapter !== b.orderInChapter) return a.orderInChapter - b.orderInChapter;
    return a.word.localeCompare(b.word);
  });

  const lines = [headers.join(',')];
  for (const w of sorted) {
    const posStr = w.pos.join('&');
    const meaningStr = w.posMeanings.map((m) => `${m.pos} ${m.meaning}`).join('; ');
    const first = w.posMeanings[0];
    const hasSecondaryEnglishDef = w.posMeanings.some((m, i) => i > 0 && Boolean(m.englishDef));
    const englishDefStr = hasSecondaryEnglishDef
      ? w.posMeanings.map((m) => m.englishDef ?? '').join(' || ')
      : (first?.englishDef ?? '');
    const hasSecondaryPattern = w.posMeanings.some((m, i) => i > 0 && Boolean(m.pattern));
    const patternStr = hasSecondaryPattern
      ? w.posMeanings.map((m) => m.pattern ?? '').join(' || ')
      : (first?.pattern ?? '');
    const collocationStr =
      w.collocations.length > 0
        ? w.collocations
            .map((c) => {
              if (c.example) return `${c.phrase}::${c.meaning ?? ''}::${c.example}`;
              return c.meaning ? `${c.phrase}::${c.meaning}` : c.phrase;
            })
            .join('; ')
        : (first?.collocations?.join('; ') ?? '');
    const examplesStr = w.examples
      .map((e) => {
        if (e.note) return `${e.sentence}::${e.translation ?? ''}::${e.note}`;
        return e.translation ? `${e.sentence}::${e.translation}` : e.sentence;
      })
      .join(' || ');
    const derivativesStr = w.derivatives
      .map((d) => `${d.word}|${d.pos}|${d.meaning}`)
      .join('; ');
    const frequency = w.frequency ?? (w.isHighFreq ? 'high' : 'medium');

    const row = [
      w.word,
      w.letterStructure ?? '',
      posStr,
      meaningStr,
      englishDefStr,
      patternStr,
      frequency,
      frequency === 'high' ? 'true' : 'false',
      collocationStr,
      first?.example ?? w.examples[0]?.sentence ?? '',
      examplesStr,
      derivativesStr,
      w.aiExplanation ?? '',
      w.phonetics.uk ?? '',
      w.phonetics.us ?? '',
      w.chapter,
      w.topics.join(';'),
      w.learnedInChapter ? 'true' : 'false',
      w.bookStatus,
      w.inWordbook ? 'true' : 'false',
      w.notes ?? '',
    ].map(escapeCsvCell);
    lines.push(row.join(','));
  }

  return lines.join('\n');
}

export interface ExportFileOptions {
  filename: string;
  content: string;
  mimeType: string;
  title?: string;
  preferShare?: boolean;
}

export interface ExportFileResult {
  ok: boolean;
  method: 'share' | 'download' | 'clipboard' | 'failed';
  message?: string;
  error?: string;
}

export const CAPACITOR_CLIPBOARD_EXPORT_MESSAGE =
  '移动端 WebView 不支持直接下载，已复制备份内容到剪贴板，请粘贴保存到备忘录或文件 App';

export function isCapacitorNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());
}

function isLikelyMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
}

/**
 * Honest cross-platform file export helper:
 * - Tries `navigator.share({ files })` first when supported (mobile / Capacitor / preferShare)
 * - In Capacitor native WebView (iOS WKWebView / Android WebView), NEVER falls back to
 *   `<a download="blob:">` (which is silently ignored); instead falls back honestly to
 *   `navigator.clipboard.writeText(content)` or reports failure.
 * - On standard desktop/mobile browsers: triggers `<a download>`
 * - Final fallback: copies content to clipboard
 */
export async function exportFile(options: ExportFileOptions): Promise<ExportFileResult> {
  const { filename, content, mimeType, title } = options;
  const isCapacitorNative = isCapacitorNativePlatform();

  // 1. Native share sheet when file sharing is supported
  if (
    typeof navigator !== 'undefined' &&
    typeof File !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    (options.preferShare || isCapacitorNative || isLikelyMobileDevice())
  ) {
    try {
      const file = new File([content], filename, { type: mimeType });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: title ?? filename,
          files: [file],
        });
        return { ok: true, method: 'share', message: '已唤起系统分享面板' };
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { ok: false, method: 'share', error: '已取消系统分享' };
      }
    }
  }

  // 2. Capacitor native WebView: `<a download="blob:">` is silently ignored by WKWebView & Android WebView.
  //    Fall back honestly to clipboard write, never pretending a file was downloaded.
  if (isCapacitorNative) {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(content);
        return {
          ok: true,
          method: 'clipboard',
          message: CAPACITOR_CLIPBOARD_EXPORT_MESSAGE,
        };
      } catch (err) {
        return {
          ok: false,
          method: 'failed',
          error:
            err instanceof Error
              ? `移动端 WebView 剪贴板写入失败：${err.message}`
              : '移动端 WebView 不支持直接下载且剪贴板写入失败',
        };
      }
    }
    return {
      ok: false,
      method: 'failed',
      error: '移动端 WebView 不支持直接下载，且当前环境无法访问剪贴板，未能完成导出',
    };
  }

  // 3. Standard browser download link (desktop / standard web browsers only)
  if (
    typeof document !== 'undefined' &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function' &&
    typeof Blob !== 'undefined'
  ) {
    try {
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { ok: true, method: 'download', message: '已开始下载文件' };
    } catch {
      // Fall through to clipboard
    }
  }

  // 4. Clipboard fallback
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(content);
      return { ok: true, method: 'clipboard', message: '已将备份内容复制到剪贴板' };
    } catch (err) {
      return {
        ok: false,
        method: 'failed',
        error: err instanceof Error ? err.message : '剪贴板写入失败',
      };
    }
  }

  return {
    ok: false,
    method: 'failed',
    error: '当前环境不支持文件下载、系统分享或剪贴板导出',
  };
}

/**
 * Record the timestamp of the latest local backup in settings.
 */
export async function markBackupCompleted(database: OpenDictDB = db): Promise<AppSettings> {
  return saveSettings({ lastBackupAt: new Date().toISOString() }, database);
}
