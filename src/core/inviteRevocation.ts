import { DEFAULT_AI_FALLBACK_CONFIG, db, getSettings, saveSettings, type OpenDictDB } from '../db';
import { isAllowedGistRawUrl } from './gistSync';
import { isAllowedRevocationUrl } from './shareConfigCrypto';

export const REVOCATION_GIST_FILENAME = 'opendict-revocations.json';
export const REVOCATION_GIST_DESCRIPTION =
  'openDict Invite Revocation List (opaque IDs only, zero secrets)';
export const INVITE_ID_PATTERN = /^inv_[a-zA-Z0-9_-]{4,32}$/;

const GITHUB_API_BASE = 'https://api.github.com';
const REVOCATION_CHECK_TIMEOUT_MS = 5_000;

export interface RevocationListPayload {
  schemaVersion: 1;
  updatedAt: string;
  revokedIds: string[];
}

export function isValidInviteId(value: unknown): value is string {
  return typeof value === 'string' && INVITE_ID_PATTERN.test(value.trim());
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

function validateAndDeduplicateRevokedIds(revokedIds: string[]): string[] {
  if (!Array.isArray(revokedIds)) {
    throw new Error('吊销列表格式无效，必须为邀请 ID 数组');
  }
  const seen = new Set<string>();
  const clean: string[] = [];

  for (const rawId of revokedIds) {
    if (typeof rawId !== 'string' || !INVITE_ID_PATTERN.test(rawId.trim())) {
      throw new Error(
        '吊销列表包含无效的邀请 ID，已拒绝上传（仅允许不含任何密钥的 inv_ 随机编号）',
      );
    }
    const normalized = rawId.trim();
    if (!seen.has(normalized)) {
      seen.add(normalized);
      clean.push(normalized);
    }
  }
  return clean;
}

function extractOwnerLoginFromGistResponse(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const obj = data as {
    owner?: { login?: unknown };
    files?: Record<string, { raw_url?: unknown } | undefined>;
  };

  if (typeof obj.owner?.login === 'string' && obj.owner.login.trim()) {
    return obj.owner.login.trim();
  }

  const rawUrl = obj.files?.[REVOCATION_GIST_FILENAME]?.raw_url;
  if (typeof rawUrl === 'string' && isAllowedGistRawUrl(rawUrl)) {
    try {
      const parsed = new URL(rawUrl);
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments.length >= 2 && segments[0]) {
        return segments[0];
      }
    } catch {
      // Fall through to /user lookup
    }
  }

  return '';
}

async function fetchOwnerLogin(token: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(`${GITHUB_API_BASE}/user`, {
    method: 'GET',
    headers: buildGitHubHeaders(token),
    signal,
  });
  if (!response.ok) {
    throw new Error(`无法获取 GitHub 用户名（HTTP ${response.status}）`);
  }
  const data = (await response.json()) as { login?: unknown };
  const login = typeof data?.login === 'string' ? data.login.trim() : '';
  if (!login) {
    throw new Error('无法解析 GitHub 用户名，无法构造吊销列表地址');
  }
  return login;
}

/**
 * Create or update a lightweight public GitHub Gist storing ONLY opaque random `inviteId`
 * strings (`opendict-revocations.json`, ZERO secrets, ZERO keys, ZERO personal data).
 * Returns a commit-SHA-free stable raw URL so invited devices always fetch the latest list
 * without needing any GitHub Token.
 */
export async function syncRevocationListToGist(
  token: string,
  revokedIds: string[],
  existingGistId?: string,
  signal?: AbortSignal,
): Promise<{ gistId: string; rawUrl: string; updatedAt: string }> {
  const cleanToken = (token ?? '').trim();
  if (!cleanToken) {
    throw new Error('请先填写具备 gist 权限的 GitHub Token 后再同步吊销列表');
  }

  const sanitizedIds = validateAndDeduplicateRevokedIds(revokedIds);
  const updatedAt = new Date().toISOString();

  // Strictly secret-free payload containing ONLY schemaVersion, updatedAt, and validated inv_* IDs
  const payload: RevocationListPayload = {
    schemaVersion: 1,
    updatedAt,
    revokedIds: sanitizedIds,
  };
  const content = JSON.stringify(payload, null, 2);

  // Belt-and-suspenders guard: guarantee zero token leakage into the public revocation Gist
  if (cleanToken.length >= 6 && content.includes(cleanToken)) {
    throw new Error('安全检查未通过：吊销列表载荷异常，已中止上传');
  }

  const cleanExistingGistId = (existingGistId ?? '').trim();
  let response: Response;
  try {
    if (!cleanExistingGistId) {
      response = await fetch(`${GITHUB_API_BASE}/gists`, {
        method: 'POST',
        headers: buildGitHubHeaders(cleanToken, true),
        body: JSON.stringify({
          description: REVOCATION_GIST_DESCRIPTION,
          public: true,
          files: {
            [REVOCATION_GIST_FILENAME]: { content },
          },
        }),
        signal,
      });
    } else {
      response = await fetch(
        `${GITHUB_API_BASE}/gists/${encodeURIComponent(cleanExistingGistId)}`,
        {
          method: 'PATCH',
          headers: buildGitHubHeaders(cleanToken, true),
          body: JSON.stringify({
            description: REVOCATION_GIST_DESCRIPTION,
            files: {
              [REVOCATION_GIST_FILENAME]: { content },
            },
          }),
          signal,
        },
      );
    }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    throw new Error(
      isAbort ? '吊销列表同步已取消' : '无法连接 GitHub API，请检查网络连接后重试',
    );
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new Error(`GitHub Token 无效或缺少 gist 权限（HTTP ${response.status}）`);
    }
    if (response.status === 404) {
      throw new Error('未找到对应的吊销列表 Gist（可能已在 GitHub 删除），请重新同步以自动新建');
    }
    throw new Error(`同步吊销列表失败（HTTP ${response.status}）`);
  }

  const data = (await response.json()) as {
    id?: unknown;
    owner?: { login?: unknown };
    files?: Record<string, { raw_url?: unknown } | undefined>;
  };

  const resolvedGistId =
    typeof data?.id === 'string' && data.id.trim() ? data.id.trim() : cleanExistingGistId;
  if (!resolvedGistId) {
    throw new Error('GitHub Gist 响应缺少 ID，无法生成吊销列表地址');
  }

  let ownerLogin = extractOwnerLoginFromGistResponse(data);
  if (!ownerLogin) {
    ownerLogin = await fetchOwnerLogin(cleanToken, signal);
  }

  // Commit-SHA-free stable raw URL so clients always read the latest list
  const rawUrl = `https://gist.githubusercontent.com/${encodeURIComponent(ownerLogin)}/${encodeURIComponent(resolvedGistId)}/raw/${REVOCATION_GIST_FILENAME}`;
  if (!isAllowedGistRawUrl(rawUrl)) {
    throw new Error('生成的吊销列表 raw URL 未通过安全白名单校验');
  }

  return {
    gistId: resolvedGistId,
    rawUrl,
    updatedAt,
  };
}

/**
 * Check whether an invite ID has been revoked, checking local revoked IDs first and then
 * optionally fetching the secret-free remote revocation JSON (no Authorization header, 5s timeout).
 * Fails open cleanly when offline or unreachable so offline study never breaks.
 */
export async function checkInviteRevoked(
  inviteId: string,
  revocationUrl?: string,
  localRevokedIds?: string[],
  signal?: AbortSignal,
): Promise<{ revoked: boolean; checkedRemote: boolean; error?: string }> {
  const cleanId = (inviteId ?? '').trim();
  if (!cleanId) {
    return { revoked: false, checkedRemote: false };
  }

  // 1. Local check first (instant, works offline)
  if (
    Array.isArray(localRevokedIds) &&
    localRevokedIds.some((id) => typeof id === 'string' && id.trim() === cleanId)
  ) {
    return { revoked: true, checkedRemote: false };
  }

  // 2. Remote check if revocationUrl is configured
  const cleanUrl = (revocationUrl ?? '').trim();
  if (!cleanUrl) {
    return { revoked: false, checkedRemote: false };
  }

  if (!isAllowedRevocationUrl(cleanUrl)) {
    return {
      revoked: false,
      checkedRemote: false,
      error: '无效的吊销列表地址（仅允许 HTTPS）',
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REVOCATION_CHECK_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      return { revoked: false, checkedRemote: false, error: '吊销检查已取消' };
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    // Plain GET without Authorization header and with cache: 'no-store'
    const response = await fetch(cleanUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        revoked: false,
        checkedRemote: false,
        error: `吊销列表请求返回 HTTP ${response.status}`,
      };
    }

    const parsed = (await response.json()) as { revokedIds?: unknown };
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.revokedIds)) {
      return {
        revoked: false,
        checkedRemote: false,
        error: '吊销列表 JSON 格式无效',
      };
    }

    const revoked = parsed.revokedIds.some(
      (id) => typeof id === 'string' && id.trim() === cleanId,
    );
    return {
      revoked,
      checkedRemote: true,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      revoked: false,
      checkedRemote: false,
      error: isAbort
        ? '检查吊销状态超时'
        : err instanceof Error
          ? err.message
          : '无法连接吊销列表',
    };
  } finally {
    clearTimeout(timeoutId);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Revoke and purge AI credentials on a device whose active invite grant has been revoked:
 * clears `ai.apiKey`, disables `ai.fallback` + clears `ai.fallback.apiKey`, clears `ai.providerKeys`,
 * and clears `activeInviteGrant`, while preserving all user vocabulary & study progress.
 */
export async function revokeActiveInviteGrant(database: OpenDictDB = db): Promise<void> {
  const current = await getSettings(database);
  await saveSettings(
    {
      ai: {
        ...current.ai,
        apiKey: '',
        fallback: {
          ...DEFAULT_AI_FALLBACK_CONFIG,
          ...(current.ai.fallback ?? {}),
          enabled: false,
          apiKey: '',
        },
        providerKeys: {},
      },
      activeInviteGrant: null,
    },
    database,
  );
}
