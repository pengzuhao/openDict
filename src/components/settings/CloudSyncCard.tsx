import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  Eye,
  EyeOff,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { DEFAULT_CLOUD_SYNC_CONFIG } from '../../db';
import type {
  CloudSyncStatus,
  ManualPullResult,
  ManualSyncResult,
} from '../../hooks/useCloudAutoSync';
import type { AppSettings, CloudSyncConfig } from '../../types';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function normalizeDraftCloudSync(sync?: CloudSyncConfig): CloudSyncConfig {
  return {
    ...DEFAULT_CLOUD_SYNC_CONFIG,
    ...(sync ?? {}),
    provider: 'github_gist',
    token: sync?.token ?? '',
    gistId: sync?.gistId ?? '',
    autoSync: sync?.autoSync ?? true,
  };
}

function formatSyncTime(iso?: string): string {
  if (!iso) return '尚未同步';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '尚未同步';
    return d.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function isLocalBackupStale(lastBackupAt?: string): boolean {
  if (!lastBackupAt) return true;
  const ts = Date.parse(lastBackupAt);
  if (!Number.isFinite(ts)) return true;
  return Date.now() - ts > SEVEN_DAYS_MS;
}

export interface CloudSyncCardProps {
  settings: AppSettings;
  storagePersisted: boolean | null;
  cloudSyncStatus: CloudSyncStatus;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onTriggerSync: (overrideConfig?: CloudSyncConfig) => Promise<ManualSyncResult>;
  onTriggerPull: (overrideConfig?: CloudSyncConfig) => Promise<ManualPullResult>;
  hideBackupWarnings?: boolean;
  embedded?: boolean;
}

export function CloudSyncCard({
  settings,
  storagePersisted,
  cloudSyncStatus,
  onUpdateSettings,
  onTriggerSync,
  onTriggerPull,
  hideBackupWarnings = false,
  embedded = false,
}: CloudSyncCardProps) {
  const [draftSync, setDraftSync] = useState<CloudSyncConfig>(() =>
    normalizeDraftCloudSync(settings.cloudSync),
  );
  const [isSyncDirty, setIsSyncDirty] = useState(false);
  const isSyncDirtyRef = useRef(false);
  const lastSyncedJsonRef = useRef(
    JSON.stringify({
      enabled: normalizeDraftCloudSync(settings.cloudSync).enabled,
      token: normalizeDraftCloudSync(settings.cloudSync).token,
      gistId: normalizeDraftCloudSync(settings.cloudSync).gistId,
      autoSync: normalizeDraftCloudSync(settings.cloudSync).autoSync,
    }),
  );

  const [showToken, setShowToken] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{
    ok: boolean;
    message: string;
    detail?: string;
  } | null>(null);

  // Sync external updates (e.g., gistId discovered by syncWithGist or #cfg= unlock)
  // while NEVER clobbering unsaved user edits via isSyncDirtyRef.
  useEffect(() => {
    const normalized = normalizeDraftCloudSync(settings.cloudSync);
    const serialized = JSON.stringify({
      enabled: normalized.enabled,
      token: normalized.token,
      gistId: normalized.gistId,
      autoSync: normalized.autoSync,
    });
    if (serialized === lastSyncedJsonRef.current) {
      return;
    }
    lastSyncedJsonRef.current = serialized;
    if (!isSyncDirtyRef.current) {
      setDraftSync(normalized);
    }
  }, [settings.cloudSync]);

  const updateDraftSync = (updater: (prev: CloudSyncConfig) => CloudSyncConfig) => {
    isSyncDirtyRef.current = true;
    setIsSyncDirty(true);
    setSavedNotice(null);
    setDraftSync((prev) => normalizeDraftCloudSync(updater(normalizeDraftCloudSync(prev))));
  };

  const buildCleanedSyncConfig = (): CloudSyncConfig => {
    return {
      ...normalizeDraftCloudSync(settings.cloudSync),
      enabled: Boolean(draftSync.enabled),
      provider: 'github_gist',
      token: draftSync.token.trim(),
      gistId: draftSync.gistId.trim(),
      autoSync: Boolean(draftSync.autoSync),
    };
  };

  const commitDraftToSettings = async (cleaned: CloudSyncConfig) => {
    isSyncDirtyRef.current = false;
    setIsSyncDirty(false);
    lastSyncedJsonRef.current = JSON.stringify({
      enabled: cleaned.enabled,
      token: cleaned.token,
      gistId: cleaned.gistId,
      autoSync: cleaned.autoSync,
    });
    setDraftSync(cleaned);
    await onUpdateSettings({ cloudSync: cleaned });
  };

  const handleSaveCloudSync = async () => {
    setActionBanner(null);
    const cleaned = buildCleanedSyncConfig();
    await commitDraftToSettings(cleaned);
    setSavedNotice('云同步配置已保存至本机 IndexedDB');
  };

  const handleManualSync = async () => {
    setIsBusy(true);
    setSavedNotice(null);
    setActionBanner(null);
    try {
      const cleaned = buildCleanedSyncConfig();
      if (isSyncDirtyRef.current) {
        await commitDraftToSettings(cleaned);
      }
      const res = await onTriggerSync(cleaned);
      if (res.ok) {
        if (res.gistId) {
          const nextDraft = {
            ...cleaned,
            gistId: res.gistId,
            lastSyncedAt: res.syncedAt,
            lastSyncError: undefined,
          };
          isSyncDirtyRef.current = false;
          setIsSyncDirty(false);
          lastSyncedJsonRef.current = JSON.stringify({
            enabled: nextDraft.enabled,
            token: nextDraft.token,
            gistId: nextDraft.gistId,
            autoSync: nextDraft.autoSync,
          });
          setDraftSync(nextDraft);
        }
        setActionBanner({
          ok: true,
          message: res.message,
          detail: res.syncedAt
            ? `同步时间：${formatSyncTime(res.syncedAt)}${res.gistId ? ` · Gist: ${res.gistId}` : ''}`
            : undefined,
        });
      } else {
        setActionBanner({
          ok: false,
          message: res.message,
          detail: res.hint,
        });
      }
    } finally {
      setIsBusy(false);
    }
  };

  const handleManualPull = async () => {
    setIsBusy(true);
    setSavedNotice(null);
    setActionBanner(null);
    try {
      const cleaned = buildCleanedSyncConfig();
      if (isSyncDirtyRef.current) {
        await commitDraftToSettings(cleaned);
      }
      const res = await onTriggerPull(cleaned);
      if (res.ok) {
        if (res.gistId) {
          const nextDraft = {
            ...cleaned,
            gistId: res.gistId,
            lastSyncedAt: res.syncedAt,
            lastSyncError: undefined,
          };
          isSyncDirtyRef.current = false;
          setIsSyncDirty(false);
          lastSyncedJsonRef.current = JSON.stringify({
            enabled: nextDraft.enabled,
            token: nextDraft.token,
            gistId: nextDraft.gistId,
            autoSync: nextDraft.autoSync,
          });
          setDraftSync(nextDraft);
        }
        setActionBanner({
          ok: true,
          message: res.message,
          detail: res.syncedAt
            ? `恢复时间：${formatSyncTime(res.syncedAt)}${res.gistId ? ` · Gist: ${res.gistId}` : ''}`
            : undefined,
        });
      } else {
        setActionBanner({
          ok: false,
          message: res.message,
          detail: res.hint,
        });
      }
    } finally {
      setIsBusy(false);
    }
  };

  const showSevenDayReminder =
    !hideBackupWarnings && !settings.cloudSync.enabled && isLocalBackupStale(settings.lastBackupAt);
  const isSyncingNow = isBusy || cloudSyncStatus === 'syncing';
  const isAutoSyncActive = draftSync.enabled && draftSync.autoSync;

  return (
    <section
      data-testid="cloud-sync-card"
      className={
        embedded
          ? 'min-w-0'
          : 'rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs'
      }
    >
      {/* Header */}
      {!embedded && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Cloud className="h-4.5 w-4.5 shrink-0 text-[var(--brand-ink)]" />
            <h2 className="text-base font-bold text-[var(--ink-primary)]">
              GitHub 私有 Gist 云同步（$0 免费 · 换机/清缓存防丢）
            </h2>
          </div>
          <span className="shrink-0 text-[11px] text-[var(--ink-muted)]">
            {isSyncDirty ? '有未保存更改' : 'Token 仅存本机'}
          </span>
        </div>
      )}

      {/* Persistent Storage Durability Badge */}
      {!hideBackupWarnings && (
        <div
          data-testid="storage-persisted-badge"
          className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
            storagePersisted === true
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-200'
              : storagePersisted === false
                ? 'border-amber-200 bg-amber-50/80 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200'
                : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
          }`}
        >
          {storagePersisted === true ? (
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
          )}
          <span className="leading-snug font-medium">
            {storagePersisted === true
              ? '本地存储已受系统持久保护'
              : storagePersisted === false
                ? '未启用系统持久保护，建议开启云同步'
                : '正在检测本地持久存储保护状态...'}
          </span>
        </div>
      )}

      {/* Gentle 7-day backup reminder when cloud sync is OFF */}
      {showSevenDayReminder && (
        <div
          data-testid="backup-reminder-banner"
          className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-200/80 bg-amber-50/60 px-3 py-2 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/25 dark:text-amber-200"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
          <p className="leading-relaxed">
            {settings.lastBackupAt
              ? '距离上次本地备份已超过 7 天且尚未开启云同步，建议开启下方 GitHub 私有云同步或定期导出本地备份。'
              : '尚未备份且未开启云同步，建议开启下方 GitHub 私有云同步（仅备份词库与进度，绝不上传 API Key），防止清缓存丢进度。'}
          </p>
        </div>
      )}

      {/* Toggles */}
      <div className={`${embedded && hideBackupWarnings ? '' : 'mt-3'} space-y-2.5`}>
        {embedded && isSyncDirty && (
          <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
            有未保存更改，点击下方「保存云同步配置」后生效。
          </p>
        )}
        <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-[var(--ink-primary)]">
              启用 GitHub 私有云同步
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-[var(--ink-secondary)]">
              同步至你自己的私有 Secret Gist（仅自己可见，自动剔除 AI 密钥与 Token）。
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={draftSync.enabled}
            aria-label="启用 GitHub 私有云同步"
            data-testid="toggle-cloud-sync"
            onClick={() =>
              updateDraftSync((prev) => ({
                ...prev,
                enabled: !prev.enabled,
              }))
            }
            className={`relative inline-flex h-7 w-12 shrink-0 touch-manipulation items-center rounded-full border transition-colors ${
              draftSync.enabled
                ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                draftSync.enabled ? 'translate-x-5.5' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div
          className={`flex items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] px-3 py-2.5 transition-opacity ${
            draftSync.enabled
              ? 'bg-[var(--bg-elevated)]'
              : 'cursor-not-allowed bg-[var(--bg-subtle)] opacity-55'
          }`}
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[var(--ink-primary)]">
              学习后自动静默同步
            </p>
            <p className="mt-0.5 text-[11px] leading-snug text-[var(--ink-muted)]">
              {draftSync.enabled
                ? '背词或切后台后自动防抖同步（4 秒合并），无感知保护进度。'
                : '需先开启上方「启用 GitHub 私有云同步」开关后方可启用。'}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            disabled={!draftSync.enabled}
            aria-checked={isAutoSyncActive}
            aria-disabled={!draftSync.enabled}
            aria-label="学习后自动静默同步"
            data-testid="toggle-cloud-autosync"
            onClick={() => {
              if (!draftSync.enabled) return;
              updateDraftSync((prev) => ({
                ...prev,
                autoSync: !prev.autoSync,
              }));
            }}
            className={`relative inline-flex h-7 w-12 shrink-0 touch-manipulation items-center rounded-full border transition-colors disabled:cursor-not-allowed ${
              isAutoSyncActive
                ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full shadow-xs transition-transform ${
                isAutoSyncActive
                  ? 'translate-x-5.5 bg-white'
                  : draftSync.enabled
                    ? 'translate-x-1 bg-white'
                    : 'translate-x-1 bg-[var(--ink-muted)]/60'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Token & Gist ID Inputs */}
      <div className="mt-3 space-y-3">
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label
              htmlFor="cloud-sync-token"
              className="text-xs font-semibold text-[var(--ink-secondary)]"
            >
              GitHub Personal Access Token
            </label>
            <span className="text-[11px] text-[var(--ink-muted)]">仅需 gist 权限</span>
          </div>
          <div className="relative flex items-center">
            <input
              id="cloud-sync-token"
              data-testid="input-gist-token"
              type={showToken ? 'text' : 'password'}
              value={draftSync.token}
              onChange={(e) => {
                const value = e.target.value;
                updateDraftSync((prev) => ({ ...prev, token: value }));
              }}
              autoComplete="off"
              placeholder="ghp_..."
              className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] py-2 pr-11 pl-3 font-mono text-base text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
            />
            <button
              type="button"
              onClick={() => setShowToken((v) => !v)}
              aria-label={showToken ? '隐藏 GitHub Token' : '显示 GitHub Token'}
              className="absolute right-1 inline-flex h-10 w-10 touch-manipulation items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
            >
              {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ink-secondary)]">
            在 GitHub → Settings → Developer settings → Personal access tokens (classic) 新建
            Token，仅勾选「gist」一项权限即可（完全碰不到你的代码仓库，免费且仅自己可见）。
          </p>
        </div>

        <div>
          <label
            htmlFor="cloud-sync-gist-id"
            className="mb-1 block text-xs font-semibold text-[var(--ink-secondary)]"
          >
            私有 Gist ID（可选）
          </label>
          <input
            id="cloud-sync-gist-id"
            data-testid="input-gist-id"
            type="text"
            value={draftSync.gistId}
            onChange={(e) => {
              const value = e.target.value;
              updateDraftSync((prev) => ({ ...prev, gistId: value }));
            }}
            autoComplete="off"
            placeholder="留空：首次同步自动创建私有 Secret Gist 或自动找回已有备份"
            className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 font-mono text-base text-[var(--ink-primary)] placeholder:font-sans placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none sm:text-sm"
          />
        </div>
      </div>

      {/* Last synced meta */}
      {settings.cloudSync.lastSyncedAt && (
        <p className="mt-2.5 text-[11px] text-[var(--ink-muted)]">
          上次云同步：{formatSyncTime(settings.cloudSync.lastSyncedAt)}
        </p>
      )}

      {/* Action Buttons */}
      <div className="mt-3.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
        <button
          type="button"
          data-testid="btn-save-cloud-sync"
          onClick={() => void handleSaveCloudSync()}
          disabled={isSyncingNow}
          className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
        >
          <Save className="h-4 w-4 shrink-0" />
          <span>保存云同步配置</span>
        </button>

        <button
          type="button"
          data-testid="btn-gist-sync"
          onClick={() => void handleManualSync()}
          disabled={isSyncingNow || !draftSync.token.trim()}
          className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-3 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 shrink-0 ${isSyncingNow ? 'animate-spin' : ''}`} />
          <span>{isSyncingNow ? '正在同步...' : '立即双向同步'}</span>
        </button>

        <button
          type="button"
          data-testid="btn-gist-pull"
          onClick={() => void handleManualPull()}
          disabled={isSyncingNow || !draftSync.token.trim()}
          className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
        >
          <CloudDownload className="h-4 w-4 shrink-0" />
          <span>仅从云端恢复</span>
        </button>
      </div>

      {savedNotice && (
        <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{savedNotice}</span>
        </p>
      )}

      {actionBanner && (
        <div
          role={actionBanner.ok ? 'status' : 'alert'}
          data-testid="cloud-sync-status"
          className={`mt-2.5 flex items-start gap-2 rounded-xl border p-3 text-xs ${
            actionBanner.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200'
          }`}
        >
          {actionBanner.ok ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          )}
          <div className="min-w-0 space-y-0.5">
            <p className="font-semibold break-words">{actionBanner.message}</p>
            {actionBanner.detail && (
              <p className="opacity-90 break-words">{actionBanner.detail}</p>
            )}
          </div>
        </div>
      )}

      {!actionBanner && settings.cloudSync.lastSyncError && (
        <div
          role="alert"
          data-testid="cloud-sync-status"
          className="mt-2.5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <span className="break-words">{settings.cloudSync.lastSyncError}</span>
        </div>
      )}
    </section>
  );
}
