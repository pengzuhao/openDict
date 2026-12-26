import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  GistSyncError,
  pullSyncFromGist,
  requestPersistentStorage,
  syncWithGist,
} from '../core/gistSync';
import { db, getSettings } from '../db';
import type { AppSettings, CloudSyncConfig } from '../types';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';

export interface ManualSyncResult {
  ok: boolean;
  gistId?: string;
  syncedAt?: string;
  wordCount?: number;
  pulledWords?: number;
  createdNewGist?: boolean;
  message: string;
  hint?: string;
}

export interface ManualPullResult {
  ok: boolean;
  gistId?: string;
  syncedAt?: string;
  mergedWords?: number;
  mergedAiCache?: number;
  mergedCheckPlans?: number;
  foundRemote?: boolean;
  message: string;
  hint?: string;
}

export interface UseCloudAutoSyncOptions {
  settings: AppSettings;
  bootReady: boolean;
  paused?: boolean;
}

export interface UseCloudAutoSyncResult {
  storagePersisted: boolean | null;
  syncStatus: CloudSyncStatus;
  syncMessage: string | null;
  triggerManualSync: (overrideConfig?: CloudSyncConfig) => Promise<ManualSyncResult>;
  triggerManualPull: (overrideConfig?: CloudSyncConfig) => Promise<ManualPullResult>;
}

const DEBOUNCE_DELAY_MS = 4000;
const INITIAL_AUTO_SYNC_DELAY_MS = 1200;

async function computeLocalDataSignature(): Promise<string> {
  const [words, aiCacheCount, checkPlansCount, quizCount] = await Promise.all([
    db.words.toArray(),
    db.aiCache.count(),
    db.checkPlans.count(),
    db.quizSessions.count(),
  ]);
  let maxUpdated = '';
  let learnedCount = 0;
  let wordbookCount = 0;
  for (const w of words) {
    if (w.updatedAt && w.updatedAt > maxUpdated) {
      maxUpdated = w.updatedAt;
    }
    if (w.learnedInChapter) learnedCount += 1;
    if (w.inWordbook) wordbookCount += 1;
  }
  return `${words.length}|${learnedCount}|${wordbookCount}|${maxUpdated}|${aiCacheCount}|${checkPlansCount}|${quizCount}`;
}

function formatSyncError(err: unknown, fallbackMessage: string): { message: string; hint?: string } {
  if (err instanceof GistSyncError) {
    return {
      message: err.hint || err.message || fallbackMessage,
      hint: err.hint && err.hint !== err.message ? err.message : undefined,
    };
  }
  return {
    message: err instanceof Error && err.message ? err.message : fallbackMessage,
  };
}

export function useCloudAutoSync({
  settings,
  bootReady,
  paused = false,
}: UseCloudAutoSyncOptions): UseCloudAutoSyncResult {
  const [storagePersisted, setStoragePersisted] = useState<boolean | null>(null);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('idle');
  const [syncMessage, setSyncMessage] = useState<string | null>(null);

  const inFlightRef = useRef<boolean>(false);
  const inFlightPromiseRef = useRef<Promise<unknown> | null>(null);
  const initialSyncRanKeyRef = useRef<string>('');
  const lastSyncedSignatureRef = useRef<string | null>(null);
  const lastAttemptedSignatureRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const initialTimerRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(true);
  const latestSettingsRef = useRef<AppSettings>(settings);
  const latestSignatureRef = useRef<string | null>(null);

  latestSettingsRef.current = settings;

  const isCloudEnabled = Boolean(
    settings.cloudSync?.enabled && settings.cloudSync?.token?.trim(),
  );
  const isAutoSyncActive = Boolean(
    bootReady && !paused && isCloudEnabled && settings.cloudSync?.autoSync,
  );

  // Request persistent storage once on mount
  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    void requestPersistentStorage().then((res) => {
      if (active) {
        setStoragePersisted(res.persisted);
      }
    });
    return () => {
      active = false;
      mountedRef.current = false;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (initialTimerRef.current !== null) {
        window.clearTimeout(initialTimerRef.current);
        initialTimerRef.current = null;
      }
    };
  }, []);

  // Reset status back to idle if user turns off cloud sync
  useEffect(() => {
    if (!isCloudEnabled) {
      initialSyncRanKeyRef.current = '';
      setSyncStatus('idle');
      setSyncMessage(null);
    }
  }, [isCloudEnabled]);

  // Lightweight live signature of local learning data (only subscribed when auto-sync is active)
  const localSignature = useLiveQuery<string | null>(
    async () => {
      if (!isAutoSyncActive) return null;
      return computeLocalDataSignature();
    },
    [isAutoSyncActive],
  );

  useEffect(() => {
    if (localSignature !== undefined && localSignature !== null) {
      latestSignatureRef.current = localSignature;
    }
  }, [localSignature]);

  const executeSync = useCallback(
    async (
      mode: 'auto' | 'manual',
      overrideConfig?: CloudSyncConfig,
    ): Promise<ManualSyncResult> => {
      if (inFlightRef.current) {
        if (mode === 'auto') {
          return { ok: false, message: '云同步正在进行中' };
        }
        // Manual trigger waits for any active background sync to finish before running cleanly
        if (inFlightPromiseRef.current) {
          await inFlightPromiseRef.current.catch(() => undefined);
        }
      }

      // Cancel any pending debounced/initial auto-sync timers since we are syncing now
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (mode === 'manual' && initialTimerRef.current !== null) {
        window.clearTimeout(initialTimerRef.current);
        initialTimerRef.current = null;
      }

      const freshSettings = await getSettings();
      const targetConfig: CloudSyncConfig = overrideConfig
        ? { ...freshSettings.cloudSync, ...overrideConfig }
        : freshSettings.cloudSync;

      if (!targetConfig.token.trim()) {
        const msg = '请先填写具备 gist 权限的 GitHub Personal Access Token';
        if (mountedRef.current) {
          setSyncStatus('error');
          setSyncMessage(msg);
        }
        return { ok: false, message: msg };
      }

      inFlightRef.current = true;
      if (mountedRef.current) {
        setSyncStatus('syncing');
        setSyncMessage('正在与 GitHub 私有 Gist 双向同步...');
      }

      const syncTask = (async (): Promise<ManualSyncResult> => {
        try {
          const res = await syncWithGist(targetConfig);
          const nextSig = await computeLocalDataSignature();
          lastSyncedSignatureRef.current = nextSig;
          lastAttemptedSignatureRef.current = nextSig;
          latestSignatureRef.current = nextSig;
          initialSyncRanKeyRef.current = `${targetConfig.token.trim()}::${targetConfig.enabled}`;

          const message = res.createdNewGist
            ? `已创建私有 Gist 并同步 ${res.wordCount} 词`
            : res.pulledWords > 0
              ? `已双向同步 ${res.wordCount} 词（合并云端 ${res.pulledWords} 条变更）`
              : `已双向同步 ${res.wordCount} 词`;

          if (mountedRef.current) {
            setSyncStatus('synced');
            setSyncMessage(message);
          }

          return {
            ok: true,
            gistId: res.gistId,
            syncedAt: res.syncedAt,
            wordCount: res.wordCount,
            pulledWords: res.pulledWords,
            createdNewGist: res.createdNewGist,
            message,
          };
        } catch (err) {
          lastAttemptedSignatureRef.current = latestSignatureRef.current;
          const formatted = formatSyncError(err, '云同步失败，请稍后重试');
          if (mountedRef.current) {
            setSyncStatus('error');
            setSyncMessage(formatted.message);
          }
          return {
            ok: false,
            message: formatted.message,
            hint: formatted.hint,
          };
        } finally {
          inFlightRef.current = false;
          inFlightPromiseRef.current = null;
        }
      })();

      inFlightPromiseRef.current = syncTask;
      return syncTask;
    },
    [],
  );

  const triggerManualSync = useCallback(
    async (overrideConfig?: CloudSyncConfig): Promise<ManualSyncResult> => {
      return executeSync('manual', overrideConfig);
    },
    [executeSync],
  );

  const triggerManualPull = useCallback(
    async (overrideConfig?: CloudSyncConfig): Promise<ManualPullResult> => {
      if (inFlightRef.current && inFlightPromiseRef.current) {
        await inFlightPromiseRef.current.catch(() => undefined);
      }

      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (initialTimerRef.current !== null) {
        window.clearTimeout(initialTimerRef.current);
        initialTimerRef.current = null;
      }

      const freshSettings = await getSettings();
      const targetConfig: CloudSyncConfig = overrideConfig
        ? { ...freshSettings.cloudSync, ...overrideConfig }
        : freshSettings.cloudSync;

      if (!targetConfig.token.trim()) {
        const msg = '请先填写具备 gist 权限的 GitHub Personal Access Token';
        if (mountedRef.current) {
          setSyncStatus('error');
          setSyncMessage(msg);
        }
        return { ok: false, message: msg };
      }

      inFlightRef.current = true;
      if (mountedRef.current) {
        setSyncStatus('syncing');
        setSyncMessage('正在从 GitHub 私有 Gist 拉取云端备份...');
      }

      const pullTask = (async (): Promise<ManualPullResult> => {
        try {
          const res = await pullSyncFromGist(targetConfig);
          const nextSig = await computeLocalDataSignature();
          lastSyncedSignatureRef.current = nextSig;
          lastAttemptedSignatureRef.current = nextSig;
          latestSignatureRef.current = nextSig;
          initialSyncRanKeyRef.current = `${targetConfig.token.trim()}::${targetConfig.enabled}`;

          if (!res.foundRemote) {
            const msg = '云端尚未发现 openDict 私有 Gist 备份，请先执行一次双向同步创建。';
            if (mountedRef.current) {
              setSyncStatus('idle');
              setSyncMessage(msg);
            }
            return {
              ok: true,
              foundRemote: false,
              gistId: '',
              mergedWords: 0,
              mergedAiCache: 0,
              mergedCheckPlans: 0,
              message: msg,
            };
          }

          const message =
            res.mergedWords > 0 || res.mergedAiCache > 0 || res.mergedCheckPlans > 0
              ? `已从云端恢复（合并 ${res.mergedWords} 条词条、${res.mergedAiCache} 条 AI 缓存）`
              : '已从云端检查完毕，本地数据已是最新';

          if (mountedRef.current) {
            setSyncStatus('synced');
            setSyncMessage(message);
          }

          return {
            ok: true,
            foundRemote: true,
            gistId: res.gistId,
            syncedAt: res.syncedAt,
            mergedWords: res.mergedWords,
            mergedAiCache: res.mergedAiCache,
            mergedCheckPlans: res.mergedCheckPlans,
            message,
          };
        } catch (err) {
          const formatted = formatSyncError(err, '从云端恢复失败，请稍后重试');
          if (mountedRef.current) {
            setSyncStatus('error');
            setSyncMessage(formatted.message);
          }
          return {
            ok: false,
            message: formatted.message,
            hint: formatted.hint,
          };
        } finally {
          inFlightRef.current = false;
          inFlightPromiseRef.current = null;
        }
      })();

      inFlightPromiseRef.current = pullTask;
      return pullTask;
    },
    [],
  );

  // 1. One safe initial sync on mount / token-enable activation (never spams on errors)
  useEffect(() => {
    if (!isAutoSyncActive) return;

    const token = settings.cloudSync.token.trim();
    const runKey = `${token}::${settings.cloudSync.enabled}`;
    if (initialSyncRanKeyRef.current === runKey) {
      return;
    }

    if (initialTimerRef.current !== null) {
      window.clearTimeout(initialTimerRef.current);
    }

    initialTimerRef.current = window.setTimeout(() => {
      initialTimerRef.current = null;
      if (!mountedRef.current) return;
      if (initialSyncRanKeyRef.current === runKey) return;
      initialSyncRanKeyRef.current = runKey;
      void executeSync('auto');
    }, INITIAL_AUTO_SYNC_DELAY_MS);

    return () => {
      if (initialTimerRef.current !== null) {
        window.clearTimeout(initialTimerRef.current);
        initialTimerRef.current = null;
      }
    };
  }, [isAutoSyncActive, settings.cloudSync.token, settings.cloudSync.enabled, executeSync]);

  // 2. Debounced silent sync (4s) after local learning changes
  useEffect(() => {
    if (!isAutoSyncActive || !localSignature) return;

    // Seed baseline signature before scheduling change-based debounced syncs
    if (lastSyncedSignatureRef.current === null) {
      lastSyncedSignatureRef.current = localSignature;
      return;
    }

    if (
      localSignature === lastSyncedSignatureRef.current ||
      localSignature === lastAttemptedSignatureRef.current
    ) {
      return;
    }

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      if (!mountedRef.current) return;
      const cur = latestSettingsRef.current.cloudSync;
      if (!cur.enabled || !cur.autoSync || !cur.token.trim()) return;
      void executeSync('auto');
    }, DEBOUNCE_DELAY_MS);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [isAutoSyncActive, localSignature, executeSync]);

  // 3. Silent sync on page visibility hidden when local changes are pending
  useEffect(() => {
    if (!isAutoSyncActive || typeof document === 'undefined') return;

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') return;
      if (inFlightRef.current) return;
      const currentSig = latestSignatureRef.current;
      if (
        !currentSig ||
        currentSig === lastSyncedSignatureRef.current ||
        currentSig === lastAttemptedSignatureRef.current
      ) {
        return;
      }
      const cur = latestSettingsRef.current.cloudSync;
      if (!cur.enabled || !cur.autoSync || !cur.token.trim()) return;
      void executeSync('auto');
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [isAutoSyncActive, executeSync]);

  return {
    storagePersisted,
    syncStatus,
    syncMessage,
    triggerManualSync,
    triggerManualPull,
  };
}
