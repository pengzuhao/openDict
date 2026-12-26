import { db, getSettings, saveSettings, type OpenDictDB } from '../db';
import type { AppSettings, ExportBackupPayload, WordEntry } from '../types';

export const BACKUP_SCHEMA_VERSION = 2;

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

  const sanitizedSettings: AppSettings = {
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
    settings: sanitizedSettings,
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
