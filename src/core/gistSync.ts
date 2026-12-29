import { DEFAULT_PACK_ID, db, getSettings, saveSettings, type OpenDictDB } from '../db';
import type {
  AdminDraftWord,
  AiCacheEntry,
  AiCheckPlan,
  ArchivedWordProgress,
  CloudSyncConfig,
  ExportBackupPayload,
  GistSyncBackupV3,
  InstalledPackRecord,
  PackId,
  QuizSessionRecord,
  SrsState,
  WordEntry,
  WordMnemonic,
  WordProgressSyncItem,
} from '../types';
import { buildGistSyncBackupV3 } from './exporter';

export const GIST_SYNC_FILENAME = 'opendict-sync.json';
export const GIST_SYNC_DESCRIPTION = 'openDict Private Sync Backup (auto-managed)';

const GITHUB_API_BASE = 'https://api.github.com';

/**
 * Strictly validate that a GitHub Gist raw file URL uses `https://` and resolves
 * exclusively to `gist.githubusercontent.com` (with no embedded credentials).
 */
export function isAllowedGistRawUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.hostname.toLowerCase() !== 'gist.githubusercontent.com') return false;
  if (parsed.username || parsed.password) return false;
  return true;
}

export type GistSyncErrorCode =
  | 'MISSING_TOKEN'
  | 'AUTH_ERROR'
  | 'NOT_FOUND'
  | 'RATE_LIMIT'
  | 'NETWORK_ERROR'
  | 'INVALID_BACKUP'
  | 'HTTP_ERROR';

export class GistSyncError extends Error {
  readonly code: GistSyncErrorCode;
  readonly status?: number;
  readonly hint: string;

  constructor(
    code: GistSyncErrorCode,
    message: string,
    options?: { status?: number; hint?: string; cause?: unknown },
  ) {
    super(message);
    this.name = 'GistSyncError';
    this.code = code;
    this.status = options?.status;
    this.hint = options?.hint ?? message;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

/**
 * Safely request persistent browser storage via `navigator.storage.persist()`
 * to reduce IndexedDB eviction risk on mobile/Safari/Chrome.
 * Never throws in unsupported or restricted environments.
 */
export async function requestPersistentStorage(): Promise<{
  supported: boolean;
  persisted: boolean;
}> {
  let supported = false;
  try {
    const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    if (!storage || typeof storage.persisted !== 'function') {
      return { supported: false, persisted: false };
    }
    supported = true;
    const alreadyPersisted = await storage.persisted();
    if (alreadyPersisted) {
      return { supported: true, persisted: true };
    }
    if (typeof storage.persist !== 'function') {
      return { supported: true, persisted: false };
    }
    const granted = await storage.persist();
    return { supported: true, persisted: Boolean(granted) };
  } catch {
    return { supported, persisted: false };
  }
}

function requireToken(rawToken: string): string {
  const token = (rawToken ?? '').trim();
  if (!token) {
    throw new GistSyncError(
      'MISSING_TOKEN',
      'Missing GitHub Personal Access Token',
      {
        hint: '请先填写具备 gist 权限的 GitHub Personal Access Token',
      },
    );
  }
  return token;
}

function buildGitHubHeaders(token: string, withJsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
  };
  if (withJsonBody) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

async function parseErrorDetail(response: Response): Promise<string> {
  try {
    const text = await response.text();
    if (!text) return '';
    try {
      const parsed = JSON.parse(text) as { message?: unknown };
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      // Plain text error body
    }
    return text.slice(0, 200).trim();
  } catch {
    return '';
  }
}

async function mapHttpError(response: Response): Promise<GistSyncError> {
  const status = response.status;
  const detail = await parseErrorDetail(response);
  const lowerDetail = detail.toLowerCase();
  const remaining = response.headers?.get?.('x-ratelimit-remaining');

  if (status === 401) {
    return new GistSyncError('AUTH_ERROR', detail || 'GitHub authentication failed (401)', {
      status,
      hint: 'GitHub Token 无效或已过期，请核对后重新粘贴具备 gist 权限的 Token',
    });
  }

  if (status === 429 || (status === 403 && (remaining === '0' || lowerDetail.includes('rate limit')))) {
    return new GistSyncError('RATE_LIMIT', detail || `GitHub API rate limit exceeded (${status})`, {
      status,
      hint: '已触发 GitHub API 请求速率限制，请稍后再试',
    });
  }

  if (status === 403) {
    return new GistSyncError('AUTH_ERROR', detail || 'GitHub forbidden (403)', {
      status,
      hint: 'Token 权限不足，请确认已为该 Token 勾选 gist 读写权限',
    });
  }

  if (status === 404) {
    return new GistSyncError('NOT_FOUND', detail || 'GitHub Gist not found (404)', {
      status,
      hint: '未找到对应的私有 Gist（可能已在 GitHub 删除），请清空 Gist ID 后重新同步以自动新建',
    });
  }

  return new GistSyncError(
    'HTTP_ERROR',
    detail || `GitHub API returned HTTP ${status}`,
    {
      status,
      hint: detail
        ? `GitHub API 返回异常（HTTP ${status}）：${detail}`
        : `GitHub API 返回异常（HTTP ${status}），请稍后重试`,
    },
  );
}

async function fetchGitHub(
  url: string,
  init: RequestInit,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    throw new GistSyncError(
      'NETWORK_ERROR',
      err instanceof Error ? err.message : 'Network error connecting to GitHub API',
      {
        cause: err,
        hint: isAbort
          ? '同步请求已取消'
          : '无法连接 GitHub API，请检查网络连接或代理设置后重试',
      },
    );
  }

  if (!response.ok) {
    throw await mapHttpError(response);
  }

  return response;
}

/**
 * Validate a GitHub Personal Access Token by calling `GET https://api.github.com/user`.
 */
export async function validateGistToken(
  token: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; login: string }> {
  const cleanToken = requireToken(token);
  const response = await fetchGitHub(`${GITHUB_API_BASE}/user`, {
    method: 'GET',
    headers: buildGitHubHeaders(cleanToken),
    signal,
  });

  let data: unknown;
  try {
    data = await response.json();
  } catch (err) {
    throw new GistSyncError('HTTP_ERROR', 'Invalid JSON from GitHub /user endpoint', {
      cause: err,
      hint: 'GitHub 返回了无法解析的用户信息，请稍后重试',
    });
  }

  const login =
    data && typeof data === 'object' && typeof (data as { login?: unknown }).login === 'string'
      ? (data as { login: string }).login.trim()
      : '';

  if (!login) {
    throw new GistSyncError('AUTH_ERROR', 'GitHub /user response missing login', {
      hint: '无法识别当前 GitHub 账号，请检查 Token 是否有效',
    });
  }

  return { ok: true, login };
}

interface GitHubGistFile {
  filename?: string;
  content?: string;
  truncated?: boolean;
  raw_url?: string;
}

interface GitHubGistResponse {
  id?: string;
  public?: boolean;
  files?: Record<string, GitHubGistFile | undefined>;
}

/**
 * Auto-discover an existing openDict sync Gist by listing recent gists
 * (`GET https://api.github.com/gists?per_page=30`) and returning the first gist ID
 * containing `opendict-sync.json`.
 */
export async function findExistingSyncGist(
  token: string,
  signal?: AbortSignal,
): Promise<string | null> {
  const cleanToken = requireToken(token);
  const response = await fetchGitHub(`${GITHUB_API_BASE}/gists?per_page=30`, {
    method: 'GET',
    headers: buildGitHubHeaders(cleanToken),
    signal,
  });

  let gists: unknown;
  try {
    gists = await response.json();
  } catch (err) {
    throw new GistSyncError('HTTP_ERROR', 'Invalid JSON from GitHub /gists endpoint', {
      cause: err,
      hint: 'GitHub Gist 列表返回格式异常，请稍后重试',
    });
  }

  if (!Array.isArray(gists)) {
    return null;
  }

  for (const item of gists) {
    if (!item || typeof item !== 'object') continue;
    const gist = item as GitHubGistResponse;
    if (
      typeof gist.id === 'string' &&
      gist.id.trim().length > 0 &&
      gist.files &&
      Object.prototype.hasOwnProperty.call(gist.files, GIST_SYNC_FILENAME)
    ) {
      return gist.id.trim();
    }
  }

  return null;
}

function parseTimestampMs(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function getWordFreshnessMs(word: WordEntry): number {
  return Math.max(
    parseTimestampMs(word.updatedAt),
    parseTimestampMs(word.srs?.lastReviewedAt),
  );
}

function getCheckPlanFreshnessMs(plan: AiCheckPlan): number {
  return Math.max(
    parseTimestampMs(plan.completedAt),
    parseTimestampMs(plan.createdAt),
  );
}

function getDraftFreshnessMs(draft: AdminDraftWord): number {
  return Math.max(
    parseTimestampMs(draft.updatedAt),
    parseTimestampMs(draft.createdAt),
  );
}

function getProgressFreshnessMs(item: { updatedAt?: string; srs?: SrsState }): number {
  return Math.max(
    parseTimestampMs(item.updatedAt),
    parseTimestampMs(item.srs?.lastReviewedAt),
  );
}

function isGistSyncBackupV3(
  backup: ExportBackupPayload | GistSyncBackupV3,
): backup is GistSyncBackupV3 {
  return backup.schemaVersion === 3;
}

function isValidWordEntry(candidate: unknown): candidate is WordEntry {
  if (!candidate || typeof candidate !== 'object') return false;
  const word = candidate as Partial<WordEntry>;
  return (
    typeof word.id === 'string' &&
    word.id.trim().length > 0 &&
    typeof word.word === 'string' &&
    word.word.trim().length > 0
  );
}

function isValidProgressSyncItem(candidate: unknown): candidate is WordProgressSyncItem {
  if (!candidate || typeof candidate !== 'object') return false;
  const item = candidate as Partial<WordProgressSyncItem>;
  return typeof item.id === 'string' && item.id.trim().length > 0;
}

function cloneSrsOrDefault(srs?: SrsState): SrsState {
  if (srs && typeof srs === 'object') {
    return {
      reps: typeof srs.reps === 'number' ? srs.reps : 0,
      intervalDays: typeof srs.intervalDays === 'number' ? srs.intervalDays : 0,
      easeFactor: typeof srs.easeFactor === 'number' ? srs.easeFactor : 2.5,
      dueDate: typeof srs.dueDate === 'string' && srs.dueDate ? srs.dueDate : '2025-01-01',
      ...(srs.lastReviewedAt ? { lastReviewedAt: srs.lastReviewedAt } : {}),
      lapses: typeof srs.lapses === 'number' ? srs.lapses : 0,
    };
  }
  return {
    reps: 0,
    intervalDays: 0,
    easeFactor: 2.5,
    dueDate: '2025-01-01',
    lapses: 0,
  };
}

function validateBackupPayload(raw: unknown): ExportBackupPayload | GistSyncBackupV3 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new GistSyncError('INVALID_BACKUP', 'Backup payload is not a JSON object', {
      hint: '云端 Gist 中的同步文件格式无效，未修改本地数据',
    });
  }
  const obj = raw as Record<string, unknown>;
  if (obj.app !== undefined && obj.app !== 'OpenDict') {
    throw new GistSyncError(
      'INVALID_BACKUP',
      `Unexpected backup app identifier: ${String(obj.app)}`,
      {
        hint: '云端 Gist 文件不是有效的 openDict 同步备份，未修改本地数据',
      },
    );
  }

  if (obj.schemaVersion === 3) {
    if (!Array.isArray(obj.progressItems)) {
      throw new GistSyncError('INVALID_BACKUP', 'V3 backup payload missing progressItems array', {
        hint: '云端 Gist v3 同步文件缺少 progressItems 数组，未修改本地数据',
      });
    }
    return {
      ...(obj as unknown as GistSyncBackupV3),
      installedPacks: Array.isArray(obj.installedPacks)
        ? (obj.installedPacks as InstalledPackRecord[])
        : [],
      progressItems: obj.progressItems as WordProgressSyncItem[],
      customWords: Array.isArray(obj.customWords) ? (obj.customWords as WordEntry[]) : [],
      wordbookFallbackWords: Array.isArray(obj.wordbookFallbackWords)
        ? (obj.wordbookFallbackWords as WordEntry[])
        : [],
      aiCache: Array.isArray(obj.aiCache) ? (obj.aiCache as AiCacheEntry[]) : [],
      checkPlans: Array.isArray(obj.checkPlans) ? (obj.checkPlans as AiCheckPlan[]) : [],
      quizSessions: Array.isArray(obj.quizSessions)
        ? (obj.quizSessions as QuizSessionRecord[])
        : [],
      draftWords: Array.isArray(obj.draftWords) ? (obj.draftWords as AdminDraftWord[]) : [],
    };
  }

  const v2 = obj as Partial<ExportBackupPayload>;
  if (!Array.isArray(v2.words)) {
    throw new GistSyncError('INVALID_BACKUP', 'Backup payload missing words array', {
      hint: '云端 Gist 同步文件缺少词库数组（words），未修改本地数据',
    });
  }
  return v2 as ExportBackupPayload;
}

function cloneMnemonic(mnemonic?: WordMnemonic): WordMnemonic | undefined {
  if (!mnemonic || typeof mnemonic !== 'object') return undefined;
  const text = typeof mnemonic.text === 'string' ? mnemonic.text.trim() : '';
  if (!text) return undefined;
  return {
    type: mnemonic.type,
    text,
    ...(mnemonic.updatedAt ? { updatedAt: mnemonic.updatedAt } : {}),
  };
}

function mergeSingleWordEntry(
  existing: WordEntry | undefined,
  incoming: WordEntry,
  options?: { preserveExistingContent?: boolean },
): { next: WordEntry; changed: boolean } {
  if (!existing) {
    return { next: incoming, changed: true };
  }

  const incomingTs = getWordFreshnessMs(incoming);
  const existingTs = getWordFreshnessMs(existing);

  if (options?.preserveExistingContent) {
    const incomingMnemonic = cloneMnemonic(incoming.mnemonic);
    if (incomingTs > existingTs) {
      const next: WordEntry = {
        ...existing,
        learnedInChapter: Boolean(existing.learnedInChapter || incoming.learnedInChapter),
        inWordbook: Boolean(incoming.inWordbook),
        bookStatus: incoming.bookStatus,
        srs: cloneSrsOrDefault(incoming.srs),
        ...(incoming.notes !== undefined ? { notes: incoming.notes } : {}),
        ...(incomingMnemonic ? { mnemonic: incomingMnemonic } : {}),
        ...(typeof incoming.chopped === 'boolean' ? { chopped: incoming.chopped } : {}),
        updatedAt: incoming.updatedAt || existing.updatedAt,
      };
      return { next, changed: JSON.stringify(existing) !== JSON.stringify(next) };
    }
    if (incomingTs === existingTs) {
      const nextLearned = Boolean(existing.learnedInChapter || incoming.learnedInChapter);
      const nextInWordbook = Boolean(existing.inWordbook || incoming.inWordbook);
      const hasExistingMnemonic = Boolean(existing.mnemonic?.text?.trim());
      const next: WordEntry = {
        ...existing,
        learnedInChapter: nextLearned,
        inWordbook: nextInWordbook,
        ...(!hasExistingMnemonic && incomingMnemonic ? { mnemonic: incomingMnemonic } : {}),
        ...(existing.chopped === undefined && typeof incoming.chopped === 'boolean'
          ? { chopped: incoming.chopped }
          : {}),
      };
      return { next, changed: JSON.stringify(existing) !== JSON.stringify(next) };
    }
    const nextLearned = Boolean(existing.learnedInChapter || incoming.learnedInChapter);
    if (nextLearned !== existing.learnedInChapter) {
      return {
        next: { ...existing, learnedInChapter: nextLearned },
        changed: true,
      };
    }
    return { next: existing, changed: false };
  }

  if (incomingTs > existingTs) {
    return {
      next: {
        ...incoming,
        createdAt: incoming.createdAt || existing.createdAt,
      },
      changed: true,
    };
  }
  if (incomingTs === existingTs) {
    const nextLearned = Boolean(existing.learnedInChapter || incoming.learnedInChapter);
    const adopted: WordEntry = {
      ...incoming,
      learnedInChapter: nextLearned,
      createdAt: incoming.createdAt || existing.createdAt,
    };
    return { next: adopted, changed: JSON.stringify(existing) !== JSON.stringify(adopted) };
  }

  // Remote is older: preserve local newer version, while keeping OR-merged learnedInChapter
  const nextLearned = Boolean(existing.learnedInChapter || incoming.learnedInChapter);
  if (nextLearned !== existing.learnedInChapter) {
    return {
      next: { ...existing, learnedInChapter: nextLearned },
      changed: true,
    };
  }
  return { next: existing, changed: false };
}

/**
 * Timestamp-based smart merge of a remote cloud backup (v2 legacy OR v3 slim) into local IndexedDB.
 * - Never wipes newer local progress or deletes local-only words.
 * - Preserves `learnedInChapter = existing.learnedInChapter || incoming.learnedInChapter`
 *   even when the remote record has an older timestamp.
 * - For v3 backups:
 *   - Merges `customWords` and `wordbookFallbackWords` safely (never clobbering full local words).
 *   - Applies `progressItems` onto matching local words or archives them into `archivedProgress`
 *     when the optional pack isn't installed locally.
 *   - Marks remotely installed optional packs missing locally as `status: 'missing_from_sync'`
 *     (NEVER auto-downloads silently!).
 * - Upserts missing or newer `aiCache`, `checkPlans`, `draftWords`, and `quizSessions`.
 * - NEVER modifies local `ai` API keys, `cloudSync.token`, or `adminPipeline.enabled`.
 */
export async function mergeSyncBackupIntoDb(
  backup: ExportBackupPayload | GistSyncBackupV3,
  database: OpenDictDB = db,
): Promise<{ mergedWords: number; mergedAiCache: number; mergedCheckPlans: number }> {
  const validBackup = validateBackupPayload(backup);

  let mergedWords = 0;
  let mergedAiCache = 0;
  let mergedCheckPlans = 0;

  await database.transaction(
    'rw',
    [
      database.words,
      database.aiCache,
      database.checkPlans,
      database.draftWords,
      database.quizSessions,
      database.installedPacks,
      database.archivedProgress,
    ],
    async () => {
      // 1. Merge words / progress
      const existingWords = await database.words.toArray();
      const existingWordMap = new Map<string, WordEntry>(existingWords.map((w) => [w.id, w]));
      const wordsToPutMap = new Map<string, WordEntry>();
      const changedWordIds = new Set<string>();

      const recordWordChange = (word: WordEntry) => {
        existingWordMap.set(word.id, word);
        wordsToPutMap.set(word.id, word);
        changedWordIds.add(word.id);
      };

      if (isGistSyncBackupV3(validBackup)) {
        // 1a. Merge customWords (full timestamp merge)
        for (const incoming of validBackup.customWords) {
          if (!isValidWordEntry(incoming)) continue;
          const existing = existingWordMap.get(incoming.id);
          const { next, changed } = mergeSingleWordEntry(existing, incoming);
          if (changed) {
            recordWordChange(next);
          }
        }

        // 1b. Merge wordbookFallbackWords (insert if missing, never clobber existing full word content)
        for (const incoming of validBackup.wordbookFallbackWords) {
          if (!isValidWordEntry(incoming)) continue;
          const existing = existingWordMap.get(incoming.id);
          const { next, changed } = mergeSingleWordEntry(existing, incoming, {
            preserveExistingContent: Boolean(existing),
          });
          if (changed) {
            recordWordChange(next);
          }
        }

        // 1c. Apply compact progressItems (onto local words, or archive if optional pack isn't installed)
        const existingArchived = await database.archivedProgress.toArray();
        const archivedMap = new Map<string, ArchivedWordProgress>(
          existingArchived.map((a) => [a.id, a]),
        );
        const archivedToPutMap = new Map<string, ArchivedWordProgress>();
        const changedArchivedIds = new Set<string>();

        for (const item of validBackup.progressItems) {
          if (!isValidProgressSyncItem(item)) continue;
          const existing = existingWordMap.get(item.id);
          const incomingTs = getProgressFreshnessMs(item);

          if (existing) {
            const existingTs = getWordFreshnessMs(existing);
            const incomingMnemonic = cloneMnemonic(item.mnemonic);
            if (incomingTs > existingTs) {
              const next: WordEntry = {
                ...existing,
                learnedInChapter: Boolean(existing.learnedInChapter || item.learnedInChapter),
                inWordbook: Boolean(item.inWordbook),
                bookStatus: item.bookStatus,
                srs: cloneSrsOrDefault(item.srs),
                ...(item.notes !== undefined ? { notes: item.notes } : {}),
                ...(incomingMnemonic ? { mnemonic: incomingMnemonic } : {}),
                ...(typeof item.chopped === 'boolean' ? { chopped: item.chopped } : {}),
                updatedAt: item.updatedAt || existing.updatedAt,
              };
              if (JSON.stringify(existing) !== JSON.stringify(next)) {
                recordWordChange(next);
              }
            } else if (incomingTs === existingTs) {
              const nextLearned = Boolean(existing.learnedInChapter || item.learnedInChapter);
              const hasExistingMnemonic = Boolean(existing.mnemonic?.text?.trim());
              const next: WordEntry = {
                ...existing,
                learnedInChapter: nextLearned,
                inWordbook: Boolean(existing.inWordbook || item.inWordbook),
                bookStatus:
                  existing.bookStatus === 'new' && item.bookStatus !== 'new'
                    ? item.bookStatus
                    : existing.bookStatus,
                ...(existing.notes === undefined && item.notes !== undefined
                  ? { notes: item.notes }
                  : {}),
                ...(!hasExistingMnemonic && incomingMnemonic
                  ? { mnemonic: incomingMnemonic }
                  : {}),
                ...(existing.chopped === undefined && typeof item.chopped === 'boolean'
                  ? { chopped: item.chopped }
                  : {}),
              };
              if (JSON.stringify(existing) !== JSON.stringify(next)) {
                recordWordChange(next);
              }
            } else {
              const nextLearned = Boolean(existing.learnedInChapter || item.learnedInChapter);
              if (nextLearned !== existing.learnedInChapter) {
                recordWordChange({
                  ...existing,
                  learnedInChapter: nextLearned,
                });
              }
            }
          } else {
            // Word is absent locally -> archive progress for later pack download/hydration restore
            const existingArch = archivedMap.get(item.id);
            const resolvedPackId: PackId =
              item.packId && item.packId !== 'custom' ? item.packId : DEFAULT_PACK_ID;
            const incomingMnemonic = cloneMnemonic(item.mnemonic);

            if (!existingArch) {
              const archived: ArchivedWordProgress = {
                id: item.id,
                packId: resolvedPackId,
                learnedInChapter: Boolean(item.learnedInChapter),
                inWordbook: Boolean(item.inWordbook),
                bookStatus: item.bookStatus,
                srs: cloneSrsOrDefault(item.srs),
                ...(item.notes !== undefined ? { notes: item.notes } : {}),
                ...(incomingMnemonic ? { mnemonic: incomingMnemonic } : {}),
                ...(typeof item.chopped === 'boolean' ? { chopped: item.chopped } : {}),
                updatedAt: item.updatedAt || new Date().toISOString(),
              };
              archivedMap.set(archived.id, archived);
              archivedToPutMap.set(archived.id, archived);
              changedArchivedIds.add(archived.id);
            } else {
              const existingArchTs = getProgressFreshnessMs(existingArch);
              if (incomingTs > existingArchTs) {
                const archived: ArchivedWordProgress = {
                  ...existingArch,
                  packId: resolvedPackId,
                  learnedInChapter: Boolean(existingArch.learnedInChapter || item.learnedInChapter),
                  inWordbook: Boolean(item.inWordbook),
                  bookStatus: item.bookStatus,
                  srs: cloneSrsOrDefault(item.srs),
                  ...(item.notes !== undefined ? { notes: item.notes } : {}),
                  ...(incomingMnemonic ? { mnemonic: incomingMnemonic } : {}),
                  ...(typeof item.chopped === 'boolean' ? { chopped: item.chopped } : {}),
                  updatedAt: item.updatedAt || existingArch.updatedAt,
                };
                if (JSON.stringify(existingArch) !== JSON.stringify(archived)) {
                  archivedMap.set(archived.id, archived);
                  archivedToPutMap.set(archived.id, archived);
                  changedArchivedIds.add(archived.id);
                }
              } else if (!existingArch.learnedInChapter && item.learnedInChapter) {
                const archived: ArchivedWordProgress = {
                  ...existingArch,
                  learnedInChapter: true,
                };
                archivedMap.set(archived.id, archived);
                archivedToPutMap.set(archived.id, archived);
                changedArchivedIds.add(archived.id);
              }
            }
          }
        }

        if (archivedToPutMap.size > 0) {
          await database.archivedProgress.bulkPut(Array.from(archivedToPutMap.values()));
        }

        // 1d. Mark remotely installed optional packs absent locally as `missing_from_sync` (never auto-download!)
        if (Array.isArray(validBackup.installedPacks) && validBackup.installedPacks.length > 0) {
          const existingPacks = await database.installedPacks.toArray();
          const packMap = new Map<PackId, InstalledPackRecord>(
            existingPacks.map((p) => [p.packId, p]),
          );
          const packsToPut: InstalledPackRecord[] = [];

          for (const remotePack of validBackup.installedPacks) {
            if (
              !remotePack ||
              typeof remotePack !== 'object' ||
              !remotePack.packId ||
              remotePack.packId === DEFAULT_PACK_ID
            ) {
              continue;
            }
            if (remotePack.status !== 'installed' && remotePack.status !== 'missing_from_sync') {
              continue;
            }
            const localPack = packMap.get(remotePack.packId);
            if (!localPack || localPack.status === 'uninstalled') {
              const missingRecord: InstalledPackRecord = {
                packId: remotePack.packId,
                version: remotePack.version || '1.0.0',
                status: 'missing_from_sync',
                installedAt: remotePack.installedAt,
                updatedAt: remotePack.updatedAt || new Date().toISOString(),
                installedShards: [],
                totalShards: typeof remotePack.totalShards === 'number' ? remotePack.totalShards : 0,
                loadedWords: 0,
                totalWords: typeof remotePack.totalWords === 'number' ? remotePack.totalWords : 0,
              };
              packMap.set(missingRecord.packId, missingRecord);
              packsToPut.push(missingRecord);
            }
          }

          if (packsToPut.length > 0) {
            await database.installedPacks.bulkPut(packsToPut);
          }
        }

        mergedWords = changedWordIds.size + changedArchivedIds.size;
      } else {
        // Legacy v1/v2 full backup merge
        for (const incoming of validBackup.words) {
          if (!isValidWordEntry(incoming)) continue;
          const existing = existingWordMap.get(incoming.id);
          const { next, changed } = mergeSingleWordEntry(existing, incoming);
          if (changed) {
            recordWordChange(next);
          }
        }
        mergedWords = changedWordIds.size;
      }

      if (wordsToPutMap.size > 0) {
        await database.words.bulkPut(Array.from(wordsToPutMap.values()));
      }

      // 2. Merge aiCache
      if (Array.isArray(validBackup.aiCache) && validBackup.aiCache.length > 0) {
        const existingCache = await database.aiCache.toArray();
        const cacheMap = new Map<string, AiCacheEntry>(existingCache.map((c) => [c.id, c]));
        const cacheToPut: AiCacheEntry[] = [];

        for (const incoming of validBackup.aiCache) {
          if (!incoming || typeof incoming !== 'object' || typeof incoming.id !== 'string' || !incoming.id.trim()) {
            continue;
          }
          const existing = cacheMap.get(incoming.id);
          if (!existing) {
            cacheToPut.push(incoming);
            cacheMap.set(incoming.id, incoming);
            mergedAiCache += 1;
          } else if (parseTimestampMs(incoming.createdAt) > parseTimestampMs(existing.createdAt)) {
            cacheToPut.push(incoming);
            cacheMap.set(incoming.id, incoming);
            mergedAiCache += 1;
          }
        }

        if (cacheToPut.length > 0) {
          await database.aiCache.bulkPut(cacheToPut);
        }
      }

      // 3. Merge checkPlans
      if (Array.isArray(validBackup.checkPlans) && validBackup.checkPlans.length > 0) {
        const existingPlans = await database.checkPlans.toArray();
        const planMap = new Map<string, AiCheckPlan>(existingPlans.map((p) => [p.id, p]));
        const plansToPut: AiCheckPlan[] = [];

        for (const incoming of validBackup.checkPlans) {
          if (!incoming || typeof incoming !== 'object' || typeof incoming.id !== 'string' || !incoming.id.trim()) {
            continue;
          }
          const existing = planMap.get(incoming.id);
          if (!existing) {
            plansToPut.push(incoming);
            planMap.set(incoming.id, incoming);
            mergedCheckPlans += 1;
          } else {
            const incomingTs = getCheckPlanFreshnessMs(incoming);
            const existingTs = getCheckPlanFreshnessMs(existing);
            const incomingDone = Array.isArray(incoming.items)
              ? incoming.items.filter((i) => i.completed).length
              : 0;
            const existingDone = Array.isArray(existing.items)
              ? existing.items.filter((i) => i.completed).length
              : 0;
            if (incomingTs > existingTs || (incomingTs === existingTs && incomingDone > existingDone)) {
              plansToPut.push(incoming);
              planMap.set(incoming.id, incoming);
              mergedCheckPlans += 1;
            }
          }
        }

        if (plansToPut.length > 0) {
          await database.checkPlans.bulkPut(plansToPut);
        }
      }

      // 4. Merge draftWords
      if (Array.isArray(validBackup.draftWords) && validBackup.draftWords.length > 0) {
        const existingDrafts = await database.draftWords.toArray();
        const draftMap = new Map<string, AdminDraftWord>(existingDrafts.map((d) => [d.id, d]));
        const draftsToPut: AdminDraftWord[] = [];

        for (const incoming of validBackup.draftWords) {
          if (!incoming || typeof incoming !== 'object' || typeof incoming.id !== 'string' || !incoming.id.trim()) {
            continue;
          }
          const existing = draftMap.get(incoming.id);
          if (!existing || getDraftFreshnessMs(incoming) > getDraftFreshnessMs(existing)) {
            draftsToPut.push(incoming);
            draftMap.set(incoming.id, incoming);
          }
        }

        if (draftsToPut.length > 0) {
          await database.draftWords.bulkPut(draftsToPut);
        }
      }

      // 5. Merge quizSessions
      if (Array.isArray(validBackup.quizSessions) && validBackup.quizSessions.length > 0) {
        const existingSessions = await database.quizSessions.toArray();
        const sessionMap = new Map<string, QuizSessionRecord>(
          existingSessions.map((q) => [q.id, q]),
        );
        const sessionsToPut: QuizSessionRecord[] = [];

        for (const incoming of validBackup.quizSessions) {
          if (!incoming || typeof incoming !== 'object' || typeof incoming.id !== 'string' || !incoming.id.trim()) {
            continue;
          }
          const existing = sessionMap.get(incoming.id);
          if (!existing || parseTimestampMs(incoming.createdAt) > parseTimestampMs(existing.createdAt)) {
            sessionsToPut.push(incoming);
            sessionMap.set(incoming.id, incoming);
          }
        }

        if (sessionsToPut.length > 0) {
          await database.quizSessions.bulkPut(sessionsToPut);
        }
      }
    },
  );

  return { mergedWords, mergedAiCache, mergedCheckPlans };
}

async function recordSyncSuccess(
  gistId: string,
  syncedAt: string,
  database: OpenDictDB,
): Promise<void> {
  const current = await getSettings(database);
  await saveSettings(
    {
      cloudSync: {
        ...current.cloudSync,
        gistId,
        lastSyncedAt: syncedAt,
        lastSyncError: undefined,
      },
    },
    database,
  );
}

async function recordSyncFailure(err: unknown, database: OpenDictDB): Promise<void> {
  try {
    const current = await getSettings(database);
    const errorText =
      err instanceof GistSyncError
        ? err.hint
        : err instanceof Error
          ? err.message
          : '云同步失败';
    await saveSettings(
      {
        cloudSync: {
          ...current.cloudSync,
          lastSyncError: errorText,
        },
      },
      database,
    );
  } catch {
    // Never mask original sync error
  }
}

function assertZeroSecretsInPayload(
  backup: ExportBackupPayload | GistSyncBackupV3,
  serialized: string,
  secretsToCheck: string[],
): void {
  if (
    backup.includesApiKey !== false ||
    backup.settings.ai.apiKey !== '' ||
    Object.keys(backup.settings.ai.providerKeys ?? {}).length > 0 ||
    (backup.settings.ai.fallback && backup.settings.ai.fallback.apiKey !== '') ||
    backup.settings.cloudSync.token !== ''
  ) {
    throw new GistSyncError('INVALID_BACKUP', 'Refused to upload unstripped secrets to Gist', {
      hint: '安全检查未通过：检测到未脱敏的密钥字段，已中止上传',
    });
  }

  for (const secret of secretsToCheck) {
    const trimmed = secret.trim();
    if (trimmed.length >= 6 && serialized.includes(trimmed)) {
      throw new GistSyncError('INVALID_BACKUP', 'Detected secret value in serialized Gist backup', {
        hint: '安全检查未通过：备份内容中包含敏感密钥，已中止上传',
      });
    }
  }
}

/**
 * Push a slim v3 secret-stripped snapshot of the local openDict DB to a strictly PRIVATE GitHub Gist.
 * - NEVER uploads untouched static dictionary bodies, curated AI cache, or API keys/tokens.
 * - Creates a brand-new private (`public: false`) Gist when `config.gistId` is empty.
 * - Patches the existing Gist when `config.gistId` is set (throws `NOT_FOUND` on 404).
 * - Persists `gistId`, `lastSyncedAt`, and clears `lastSyncError` in `settings.cloudSync`.
 */
export async function pushSyncToGist(
  config: CloudSyncConfig,
  database: OpenDictDB = db,
  signal?: AbortSignal,
): Promise<{ gistId: string; syncedAt: string; wordCount: number; sizeBytes: number }> {
  try {
    const token = requireToken(config.token);
    const currentSettings = await getSettings(database);
    const backup = await buildGistSyncBackupV3({ database, includeApiKey: false });

    // Belt-and-suspenders secret stripping before serialization
    backup.includesApiKey = false;
    backup.settings.ai.apiKey = '';
    backup.settings.ai.providerKeys = {};
    if (backup.settings.ai.fallback) {
      backup.settings.ai.fallback.apiKey = '';
    }
    backup.settings.cloudSync = {
      ...backup.settings.cloudSync,
      token: '',
    };

    const content = JSON.stringify(backup);
    assertZeroSecretsInPayload(backup, content, [
      token,
      currentSettings.cloudSync.token,
      currentSettings.ai.apiKey,
      currentSettings.ai.fallback?.apiKey ?? '',
      ...Object.values(currentSettings.ai.providerKeys ?? {}),
    ]);

    const sizeBytes = new TextEncoder().encode(content).byteLength;
    const existingGistId = (config.gistId ?? '').trim();

    let resolvedGistId = existingGistId;

    if (!existingGistId) {
      const response = await fetchGitHub(`${GITHUB_API_BASE}/gists`, {
        method: 'POST',
        headers: buildGitHubHeaders(token, true),
        body: JSON.stringify({
          description: GIST_SYNC_DESCRIPTION,
          public: false,
          files: {
            [GIST_SYNC_FILENAME]: { content },
          },
        }),
        signal,
      });

      const created = (await response.json()) as GitHubGistResponse;
      if (!created?.id || typeof created.id !== 'string') {
        throw new GistSyncError('HTTP_ERROR', 'GitHub Gist creation response missing id', {
          hint: '私有 Gist 创建响应缺少 ID，请稍后重试',
        });
      }
      resolvedGistId = created.id.trim();
    } else {
      const response = await fetchGitHub(
        `${GITHUB_API_BASE}/gists/${encodeURIComponent(existingGistId)}`,
        {
          method: 'PATCH',
          headers: buildGitHubHeaders(token, true),
          body: JSON.stringify({
            description: GIST_SYNC_DESCRIPTION,
            files: {
              [GIST_SYNC_FILENAME]: { content },
            },
          }),
          signal,
        },
      );

      const updated = (await response.json()) as GitHubGistResponse;
      if (updated?.id && typeof updated.id === 'string') {
        resolvedGistId = updated.id.trim();
      }
    }

    const syncedAt = new Date().toISOString();
    await recordSyncSuccess(resolvedGistId, syncedAt, database);

    const syncedWordCount = new Set([
      ...backup.progressItems.map((p) => p.id),
      ...backup.customWords.map((w) => w.id),
      ...backup.wordbookFallbackWords.map((w) => w.id),
    ]).size;

    return {
      gistId: resolvedGistId,
      syncedAt,
      wordCount: syncedWordCount,
      sizeBytes,
    };
  } catch (err) {
    await recordSyncFailure(err, database);
    throw err;
  }
}

/**
 * Pull and timestamp-merge the remote backup from the user's private GitHub Gist.
 * - Auto-discovers existing sync Gist via `findExistingSyncGist` when `config.gistId` is empty.
 * - Handles truncated Gist files (>1 MB) automatically via `raw_url`.
 * - Persists `gistId`, `lastSyncedAt`, and clears `lastSyncError` when a remote Gist is found.
 */
export async function pullSyncFromGist(
  config: CloudSyncConfig,
  database: OpenDictDB = db,
  signal?: AbortSignal,
): Promise<{
  gistId: string;
  syncedAt: string;
  mergedWords: number;
  mergedAiCache: number;
  mergedCheckPlans: number;
  foundRemote: boolean;
}> {
  try {
    const token = requireToken(config.token);
    let resolvedGistId = (config.gistId ?? '').trim();

    if (!resolvedGistId) {
      resolvedGistId = (await findExistingSyncGist(token, signal)) ?? '';
      if (!resolvedGistId) {
        return {
          gistId: '',
          syncedAt: '',
          mergedWords: 0,
          mergedAiCache: 0,
          mergedCheckPlans: 0,
          foundRemote: false,
        };
      }
    }

    const response = await fetchGitHub(
      `${GITHUB_API_BASE}/gists/${encodeURIComponent(resolvedGistId)}`,
      {
        method: 'GET',
        headers: buildGitHubHeaders(token),
        signal,
      },
    );

    const gist = (await response.json()) as GitHubGistResponse;
    const syncFile = gist?.files?.[GIST_SYNC_FILENAME];
    if (!syncFile) {
      throw new GistSyncError(
        'INVALID_BACKUP',
        `Gist ${resolvedGistId} does not contain ${GIST_SYNC_FILENAME}`,
        {
          hint: `该 Gist 中未找到 ${GIST_SYNC_FILENAME} 同步文件，请确认 Gist ID 是否正确`,
        },
      );
    }

    let rawContent = '';
    if (syncFile.truncated === true) {
      const rawUrl = typeof syncFile.raw_url === 'string' ? syncFile.raw_url.trim() : '';
      if (!isAllowedGistRawUrl(rawUrl)) {
        throw new GistSyncError(
          'INVALID_BACKUP',
          `Rejected untrusted Gist raw_url: ${rawUrl || '(empty)'}`,
          {
            hint: '云端同步文件的 raw_url 不在安全白名单（仅允许 https://gist.githubusercontent.com），已拒绝下载',
          },
        );
      }
      // Plain fetch WITHOUT Authorization header so GitHub Token is never sent outside api.github.com
      let rawResponse: Response;
      try {
        rawResponse = await fetch(rawUrl, {
          method: 'GET',
          signal,
        });
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        throw new GistSyncError(
          'NETWORK_ERROR',
          err instanceof Error ? err.message : 'Network error fetching truncated Gist raw_url',
          {
            cause: err,
            hint: isAbort
              ? '同步请求已取消'
              : '无法下载大型云端同步文件，请检查网络连接后重试',
          },
        );
      }
      if (!rawResponse.ok) {
        throw await mapHttpError(rawResponse);
      }
      rawContent = await rawResponse.text();
    } else if (typeof syncFile.content === 'string') {
      rawContent = syncFile.content;
    } else {
      throw new GistSyncError('INVALID_BACKUP', 'Sync file content is missing', {
        hint: '云端同步文件内容为空，未修改本地数据',
      });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawContent);
    } catch (err) {
      throw new GistSyncError('INVALID_BACKUP', 'Corrupted JSON in remote sync Gist', {
        cause: err,
        hint: '云端同步文件 JSON 格式已损坏，未覆盖本地数据',
      });
    }

    const validBackup = validateBackupPayload(parsed);
    const { mergedWords, mergedAiCache, mergedCheckPlans } = await mergeSyncBackupIntoDb(
      validBackup,
      database,
    );

    const syncedAt = new Date().toISOString();
    await recordSyncSuccess(resolvedGistId, syncedAt, database);

    return {
      gistId: resolvedGistId,
      syncedAt,
      mergedWords,
      mergedAiCache,
      mergedCheckPlans,
      foundRemote: true,
    };
  } catch (err) {
    await recordSyncFailure(err, database);
    throw err;
  }
}

/**
 * Safe two-way cloud sync:
 * 1. Pulls and timestamp-merges from the remote private Gist first (auto-discovering
 *    by filename if `gistId` is empty) so changes from other devices are never lost.
 * 2. Pushes the unified merged local snapshot back to the private Gist (creating a new
 *    strictly private Gist if none existed yet).
 */
export async function syncWithGist(
  config: CloudSyncConfig,
  database: OpenDictDB = db,
  signal?: AbortSignal,
): Promise<{
  gistId: string;
  syncedAt: string;
  wordCount: number;
  pulledWords: number;
  createdNewGist: boolean;
}> {
  const pullRes = await pullSyncFromGist(config, database, signal);
  const createdNewGist = !pullRes.foundRemote;
  const pushConfig: CloudSyncConfig = {
    ...config,
    gistId: pullRes.foundRemote ? pullRes.gistId : '',
  };
  const pushRes = await pushSyncToGist(pushConfig, database, signal);

  return {
    gistId: pushRes.gistId,
    syncedAt: pushRes.syncedAt,
    wordCount: pushRes.wordCount,
    pulledWords: pullRes.mergedWords,
    createdNewGist,
  };
}
