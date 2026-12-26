import { db, getSettings, saveSettings, type OpenDictDB } from '../db';
import type { AppSettings, ExportBackupPayload, WordEntry } from '../types';

export const BACKUP_SCHEMA_VERSION = 1;

/**
 * Build a full OpenDict JSON backup payload.
 * By default, STRIPS `settings.ai.apiKey` so exported files never leak secrets.
 */
export async function buildExportBackup(options: {
  includeApiKey?: boolean;
  database?: OpenDictDB;
} = {}): Promise<ExportBackupPayload> {
  const database = options.database ?? db;
  const includeApiKey = Boolean(options.includeApiKey);

  const [words, aiCache, quizSessions, settings] = await Promise.all([
    database.words.toArray(),
    database.aiCache.toArray(),
    database.quizSessions.toArray(),
    getSettings(database),
  ]);

  const sanitizedSettings: AppSettings = {
    ...settings,
    ai: {
      ...settings.ai,
      apiKey: includeApiKey ? settings.ai.apiKey : '',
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
 * Export vocabulary words to an RFC 4180 CSV string.
 */
export function exportWordsToCsv(words: WordEntry[]): string {
  const headers = [
    'word',
    'pos',
    'meaning',
    'englishDef',
    'pattern',
    'collocations',
    'example',
    'uk',
    'us',
    'chapter',
    'isHighFreq',
    'topics',
    'bookStatus',
    'inWordbook',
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
    const row = [
      w.word,
      posStr,
      meaningStr,
      first?.englishDef ?? '',
      first?.pattern ?? '',
      first?.collocations?.join('; ') ?? '',
      first?.example ?? '',
      w.phonetics.uk ?? '',
      w.phonetics.us ?? '',
      w.chapter,
      w.isHighFreq ? 'true' : 'false',
      w.topics.join(';'),
      w.bookStatus,
      w.inWordbook ? 'true' : 'false',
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
  error?: string;
}

function isLikelyMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
}

/**
 * Cross-platform file export helper:
 * - Mobile (iOS/Android WebView / Safari): tries `navigator.share({ files })` first when supported
 * - Desktop & fallback: triggers `<a download>`
 * - Final fallback: copies content to clipboard
 */
export async function exportFile(options: ExportFileOptions): Promise<ExportFileResult> {
  const { filename, content, mimeType, title } = options;

  // 1. Mobile native share sheet (or explicit preferShare)
  if (
    typeof navigator !== 'undefined' &&
    typeof File !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    (options.preferShare || isLikelyMobileDevice())
  ) {
    try {
      const file = new File([content], filename, { type: mimeType });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: title ?? filename,
          files: [file],
        });
        return { ok: true, method: 'share' };
      }
    } catch (err) {
      // User cancel or unsupported share falls through to download
      if (err instanceof Error && err.name === 'AbortError') {
        return { ok: false, method: 'share', error: '已取消系统分享' };
      }
    }
  }

  // 2. Standard browser download link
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
      return { ok: true, method: 'download' };
    } catch {
      // Fall through to clipboard
    }
  }

  // 3. Clipboard fallback
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(content);
      return { ok: true, method: 'clipboard' };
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
