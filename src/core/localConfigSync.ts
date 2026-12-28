import {
  db,
  DEFAULT_AI_CONFIG,
  DEFAULT_AI_FALLBACK_CONFIG,
  DEFAULT_CLOUD_SYNC_CONFIG,
  DEFAULT_INVITE_REVOCATION_SETTINGS,
  getSettings,
  saveSettings,
  type OpenDictDB,
} from '../db';
import type {
  AiProviderConfig,
  AppSettings,
  CloudSyncConfig,
  InviteRevocationSettings,
  IssuedInviteRecord,
} from '../types';

export const LOCAL_CONFIG_ENDPOINT = '/api/local-config';
export const LOCAL_CONFIG_FILENAME = 'opendict.local.json';
export const LOCAL_CONFIG_HEADER_NAME = 'X-OpenDict-Local-Config';
export const LOCAL_CONFIG_HEADER_VALUE = '1';

export interface LocalConfigPayload {
  ai?: AiProviderConfig;
  cloudSync?: CloudSyncConfig;
  issuedInvites?: IssuedInviteRecord[];
  inviteRevocation?: InviteRevocationSettings;
}

export interface LocalConfigReadResult {
  available: boolean;
  exists: boolean;
  fileName: string;
  updatedAt: string | null;
  config: LocalConfigPayload | null;
  error?: string;
}

export interface LocalConfigWriteResult {
  ok: boolean;
  fileName: string;
  updatedAt?: string;
  error?: string;
}

export interface LocalConfigBootSyncResult {
  available: boolean;
  action: 'hydrated' | 'seeded_file' | 'noop' | 'error';
  fileName: string;
  updatedAt: string | null;
  error?: string;
}

export function isLocalConfigDevEnv(): boolean {
  return Boolean(import.meta.env?.DEV);
}

export function getEmbeddedLocalConfig(): LocalConfigPayload | null {
  try {
    if (
      typeof __EMBEDDED_LOCAL_CONFIG__ !== 'undefined' &&
      __EMBEDDED_LOCAL_CONFIG__ &&
      typeof __EMBEDDED_LOCAL_CONFIG__ === 'object'
    ) {
      return __EMBEDDED_LOCAL_CONFIG__;
    }
  } catch {
    // Undefined in test or non-Vite environments
  }
  return null;
}

/**
 * Hydrate opt-in local-personal build config (`--local-ai` APK) into IndexedDB on cold start.
 * Always a no-op in public Release / GitHub Pages / standard builds where `__EMBEDDED_LOCAL_CONFIG__` is `null`.
 * Never overwrites existing user-configured keys in IndexedDB.
 */
export async function applyEmbeddedLocalConfigOnBoot(
  database: OpenDictDB = db,
  embedded: LocalConfigPayload | null = getEmbeddedLocalConfig(),
): Promise<{ applied: boolean }> {
  if (!embedded) {
    return { applied: false };
  }

  const current = await getSettings(database);
  const patch: Partial<Omit<AppSettings, 'key'>> = {};

  const embeddedHasAi =
    hasConfiguredAiKeys(embedded.ai) ||
    (embedded.ai?.provider === 'ollama' &&
      Boolean(embedded.ai.baseUrl?.trim()) &&
      Boolean(embedded.ai.model?.trim()));

  if (!hasConfiguredAiKeys(current.ai) && embeddedHasAi && embedded.ai) {
    patch.ai = {
      ...DEFAULT_AI_CONFIG,
      ...embedded.ai,
      fallback: {
        ...DEFAULT_AI_FALLBACK_CONFIG,
        ...(embedded.ai.fallback ?? {}),
      },
      providerKeys: {
        ...(embedded.ai.providerKeys ?? {}),
      },
    };
  }

  if (
    !current.cloudSync?.token?.trim() &&
    embedded.cloudSync?.enabled &&
    embedded.cloudSync.token?.trim()
  ) {
    patch.cloudSync = {
      ...DEFAULT_CLOUD_SYNC_CONFIG,
      ...embedded.cloudSync,
      lastSyncError: undefined,
    };
  }

  if (Object.keys(patch).length === 0) {
    return { applied: false };
  }

  await saveSettings(patch, database);
  return { applied: true };
}

export function hasConfiguredAiKeys(ai?: AiProviderConfig | null): boolean {
  if (!ai) return false;
  if (typeof ai.apiKey === 'string' && ai.apiKey.trim().length > 0) return true;
  if (typeof ai.fallback?.apiKey === 'string' && ai.fallback.apiKey.trim().length > 0) {
    return true;
  }
  if (ai.providerKeys && typeof ai.providerKeys === 'object') {
    return Object.values(ai.providerKeys).some(
      (v) => typeof v === 'string' && v.trim().length > 0,
    );
  }
  return false;
}

export function hasAnyPersistableLocalConfig(settings: AppSettings): boolean {
  return (
    hasConfiguredAiKeys(settings.ai) ||
    Boolean(settings.cloudSync?.token?.trim()) ||
    Boolean(settings.inviteRevocation?.revocationRawUrl?.trim()) ||
    (settings.issuedInvites?.length ?? 0) > 0
  );
}

export function extractLocalConfigPayload(settings: AppSettings): LocalConfigPayload {
  return {
    ai: {
      ...DEFAULT_AI_CONFIG,
      ...settings.ai,
      fallback: {
        ...DEFAULT_AI_FALLBACK_CONFIG,
        ...(settings.ai?.fallback ?? {}),
      },
      providerKeys: {
        ...(settings.ai?.providerKeys ?? {}),
      },
    },
    cloudSync: {
      ...DEFAULT_CLOUD_SYNC_CONFIG,
      ...(settings.cloudSync ?? {}),
      lastSyncError: undefined,
    },
    issuedInvites: (settings.issuedInvites ?? []).map((item) => ({ ...item })),
    inviteRevocation: {
      ...DEFAULT_INVITE_REVOCATION_SETTINGS,
      ...(settings.inviteRevocation ?? {}),
    },
  };
}

export function mergeIssuedInvites(
  currentList: IssuedInviteRecord[] = [],
  incomingList: IssuedInviteRecord[] = [],
): IssuedInviteRecord[] {
  const byId = new Map<string, IssuedInviteRecord>();
  for (const item of incomingList) {
    if (item?.inviteId) {
      byId.set(item.inviteId, { ...item });
    }
  }
  for (const item of currentList) {
    if (!item?.inviteId) continue;
    const prev = byId.get(item.inviteId);
    if (!prev) {
      byId.set(item.inviteId, { ...item });
      continue;
    }
    // Revocation always wins so a revoked invite never silently resurrects
    if (prev.status === 'revoked' || item.status === 'revoked') {
      byId.set(item.inviteId, {
        ...prev,
        ...item,
        status: 'revoked',
        revokedAt: item.revokedAt || prev.revokedAt,
      });
    } else {
      byId.set(item.inviteId, { ...prev, ...item });
    }
  }
  return Array.from(byId.values()).sort((a, b) =>
    (b.createdAt || '').localeCompare(a.createdAt || ''),
  );
}

export async function fetchLocalConfig(
  fetchImpl: typeof fetch = fetch,
): Promise<LocalConfigReadResult> {
  try {
    const response = await fetchImpl(LOCAL_CONFIG_ENDPOINT, {
      method: 'GET',
      headers: {
        [LOCAL_CONFIG_HEADER_NAME]: LOCAL_CONFIG_HEADER_VALUE,
      },
      cache: 'no-store',
    });

    if (response.status === 404 || response.status === 405 || response.status === 403) {
      return {
        available: false,
        exists: false,
        fileName: LOCAL_CONFIG_FILENAME,
        updatedAt: null,
        config: null,
      };
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.toLowerCase().includes('application/json')) {
      return {
        available: false,
        exists: false,
        fileName: LOCAL_CONFIG_FILENAME,
        updatedAt: null,
        config: null,
      };
    }

    const data = (await response.json()) as Partial<LocalConfigReadResult>;
    if (!response.ok) {
      return {
        available: Boolean(data.available ?? true),
        exists: Boolean(data.exists),
        fileName: data.fileName || LOCAL_CONFIG_FILENAME,
        updatedAt: data.updatedAt ?? null,
        config: null,
        error: data.error || `读取本地配置失败（HTTP ${response.status}）`,
      };
    }

    return {
      available: Boolean(data.available),
      exists: Boolean(data.exists),
      fileName: data.fileName || LOCAL_CONFIG_FILENAME,
      updatedAt: data.updatedAt ?? null,
      config: data.config ?? null,
    };
  } catch {
    return {
      available: false,
      exists: false,
      fileName: LOCAL_CONFIG_FILENAME,
      updatedAt: null,
      config: null,
    };
  }
}

export async function writeLocalConfig(
  payload: LocalConfigPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<LocalConfigWriteResult> {
  try {
    const response = await fetchImpl(LOCAL_CONFIG_ENDPOINT, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        [LOCAL_CONFIG_HEADER_NAME]: LOCAL_CONFIG_HEADER_VALUE,
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });

    const contentType = response.headers.get('content-type') ?? '';
    const data = contentType.toLowerCase().includes('application/json')
      ? ((await response.json()) as {
          ok?: boolean;
          fileName?: string;
          updatedAt?: string;
          error?: string;
        })
      : {};

    if (!response.ok || !data.ok) {
      return {
        ok: false,
        fileName: data.fileName || LOCAL_CONFIG_FILENAME,
        error: data.error || `写入本地配置失败（HTTP ${response.status}）`,
      };
    }

    return {
      ok: true,
      fileName: data.fileName || LOCAL_CONFIG_FILENAME,
      updatedAt: data.updatedAt,
    };
  } catch (err) {
    return {
      ok: false,
      fileName: LOCAL_CONFIG_FILENAME,
      error: err instanceof Error ? err.message : '写入本地配置文件失败',
    };
  }
}

export async function persistSettingsToLocalFile(
  settings: AppSettings,
  fetchImpl: typeof fetch = fetch,
): Promise<LocalConfigWriteResult> {
  return writeLocalConfig(extractLocalConfigPayload(settings), fetchImpl);
}

/**
 * Boot-time synchronization between IndexedDB and local gitignored `opendict.local.json`:
 * - If IndexedDB lost secrets (e.g. cache cleared / fresh browser) and `opendict.local.json` has them,
 *   hydrates them automatically into IndexedDB.
 * - If `opendict.local.json` does not exist yet but IndexedDB already has secrets,
 *   seeds `opendict.local.json` automatically once.
 */
export async function syncLocalConfigOnBoot(
  database: OpenDictDB = db,
  fetchImpl: typeof fetch = fetch,
): Promise<LocalConfigBootSyncResult> {
  const remote = await fetchLocalConfig(fetchImpl);
  if (!remote.available) {
    return {
      available: false,
      action: 'noop',
      fileName: remote.fileName,
      updatedAt: null,
    };
  }
  if (remote.error) {
    return {
      available: true,
      action: 'error',
      fileName: remote.fileName,
      updatedAt: remote.updatedAt,
      error: remote.error,
    };
  }

  const current = await getSettings(database);

  if (remote.exists && remote.config) {
    const patch: Partial<Omit<AppSettings, 'key'>> = {};

    if (!hasConfiguredAiKeys(current.ai) && hasConfiguredAiKeys(remote.config.ai)) {
      patch.ai = remote.config.ai;
    }

    if (!current.cloudSync?.token?.trim() && remote.config.cloudSync?.token?.trim()) {
      patch.cloudSync = remote.config.cloudSync;
    }

    if (
      !current.inviteRevocation?.revocationRawUrl?.trim() &&
      remote.config.inviteRevocation?.revocationRawUrl?.trim()
    ) {
      patch.inviteRevocation = remote.config.inviteRevocation;
    }

    if ((remote.config.issuedInvites?.length ?? 0) > 0) {
      const merged = mergeIssuedInvites(current.issuedInvites, remote.config.issuedInvites);
      if (JSON.stringify(merged) !== JSON.stringify(current.issuedInvites ?? [])) {
        patch.issuedInvites = merged;
      }
    }

    if (Object.keys(patch).length > 0) {
      await saveSettings(patch, database);
      return {
        available: true,
        action: 'hydrated',
        fileName: remote.fileName,
        updatedAt: remote.updatedAt,
      };
    }

    return {
      available: true,
      action: 'noop',
      fileName: remote.fileName,
      updatedAt: remote.updatedAt,
    };
  }

  if (!remote.exists && hasAnyPersistableLocalConfig(current)) {
    const written = await persistSettingsToLocalFile(current, fetchImpl);
    if (written.ok) {
      return {
        available: true,
        action: 'seeded_file',
        fileName: written.fileName,
        updatedAt: written.updatedAt ?? null,
      };
    }
    return {
      available: true,
      action: 'error',
      fileName: written.fileName,
      updatedAt: null,
      error: written.error,
    };
  }

  return {
    available: true,
    action: 'noop',
    fileName: remote.fileName,
    updatedAt: null,
  };
}

/**
 * Force-reload AI keys, Cloud Sync config, and invite lists from `opendict.local.json`
 * into IndexedDB (useful after manually editing `opendict.local.json`).
 */
export async function reloadSettingsFromLocalFile(
  database: OpenDictDB = db,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: boolean; message: string; updatedAt?: string | null }> {
  const remote = await fetchLocalConfig(fetchImpl);
  if (!remote.available) {
    return {
      ok: false,
      message: '当前不在本机开发服务（localhost）环境，无法读取本地配置文件。',
    };
  }
  if (remote.error) {
    return {
      ok: false,
      message: remote.error,
    };
  }
  if (!remote.exists || !remote.config) {
    return {
      ok: false,
      message: `仓库根目录尚未创建 ${remote.fileName}，请先保存一次配置。`,
    };
  }

  const patch: Partial<Omit<AppSettings, 'key'>> = {};
  if (remote.config.ai) patch.ai = remote.config.ai;
  if (remote.config.cloudSync) patch.cloudSync = remote.config.cloudSync;
  if (remote.config.issuedInvites) patch.issuedInvites = remote.config.issuedInvites;
  if (remote.config.inviteRevocation) patch.inviteRevocation = remote.config.inviteRevocation;

  if (Object.keys(patch).length === 0) {
    return {
      ok: false,
      message: `${remote.fileName} 中没有可恢复的配置项。`,
    };
  }

  await saveSettings(patch, database);
  return {
    ok: true,
    message: `已从 ${remote.fileName} 恢复本地配置。`,
    updatedAt: remote.updatedAt,
  };
}
