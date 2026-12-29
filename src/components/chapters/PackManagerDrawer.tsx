import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  CloudOff,
  Download,
  HardDrive,
  Loader2,
  Package,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  DEFAULT_PACK_ID,
  downloadOptionalPack,
  uninstallOptionalPack,
} from '../../core/packManager';
import {
  EXAM_SKILL_LABELS,
  type ActivePackScope,
  type ExamSkill,
  type InstalledPackRecord,
  type PackId,
  type VocabPackManifestEntry,
  type VocabPacksManifest,
} from '../../types';

export interface PackManagerDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  manifest: VocabPacksManifest | null;
  manifestLoading?: boolean;
  manifestError?: string | null;
  installedPacks: InstalledPackRecord[];
  activePackId: ActivePackScope;
  packBaseUrl?: string;
  onSelectActivePack: (packId: ActivePackScope) => void;
  onRefreshManifest: () => Promise<void> | void;
  onPacksChanged?: () => Promise<void> | void;
}

interface LocalDownloadProgress {
  loadedShards: number;
  totalShards: number;
  loadedWords: number;
  totalWords: number;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`;
}

const SKILL_BADGE_CLASSES: Record<ExamSkill, string> = {
  listening:
    'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/80 dark:bg-sky-950/60 dark:text-sky-300',
  reading:
    'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800/80 dark:bg-blue-950/60 dark:text-blue-300',
  writing:
    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/80 dark:bg-amber-950/60 dark:text-amber-300',
  speaking:
    'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-300',
};

function isPackInstalled(
  pack: VocabPackManifestEntry,
  record?: InstalledPackRecord,
): boolean {
  if (pack.builtIn || pack.packId === DEFAULT_PACK_ID) return true;
  return record?.status === 'installed' || record?.status === 'bundled';
}

export function PackManagerDrawer({
  isOpen,
  onClose,
  manifest,
  manifestLoading = false,
  manifestError = null,
  installedPacks,
  activePackId,
  packBaseUrl,
  onSelectActivePack,
  onRefreshManifest,
  onPacksChanged,
}: PackManagerDrawerProps) {
  const [downloadingMap, setDownloadingMap] = useState<
    Partial<Record<PackId, LocalDownloadProgress>>
  >({});
  const [errorMap, setErrorMap] = useState<Partial<Record<PackId, string>>>({});
  const [noticeMap, setNoticeMap] = useState<Partial<Record<PackId, string>>>({});
  const [confirmUninstallId, setConfirmUninstallId] = useState<PackId | null>(null);
  const [uninstallPreview, setUninstallPreview] = useState<{
    wordbookCount: number;
    archivedCount: number;
    editedCount: number;
  } | null>(null);
  const [uninstallingId, setUninstallingId] = useState<PackId | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (confirmUninstallId) {
          setConfirmUninstallId(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, confirmUninstallId, onClose]);

  const recordByPackId = useMemo(() => {
    const map = new Map<PackId, InstalledPackRecord>();
    for (const rec of installedPacks) {
      map.set(rec.packId, rec);
    }
    return map;
  }, [installedPacks]);

  const packs = manifest?.packs ?? [];

  const installedCount = useMemo(() => {
    if (packs.length === 0) {
      return installedPacks.filter(
        (p) => p.status === 'installed' || p.status === 'bundled' || p.status === 'hydrating',
      ).length;
    }
    return packs.filter((p) => isPackInstalled(p, recordByPackId.get(p.packId))).length;
  }, [packs, installedPacks, recordByPackId]);

  const missingFromSyncCount = useMemo(
    () => installedPacks.filter((p) => p.status === 'missing_from_sync').length,
    [installedPacks],
  );

  const totalUniqueWordsInManifest = useMemo(
    () => packs.reduce((sum, p) => sum + (p.uniqueNewWords || 0), 0),
    [packs],
  );

  const handleDownloadPack = async (pack: VocabPackManifestEntry) => {
    if (pack.builtIn || pack.packId === DEFAULT_PACK_ID) return;
    if (downloadingMap[pack.packId]) return;

    setConfirmUninstallId(null);
    setErrorMap((prev) => {
      const next = { ...prev };
      delete next[pack.packId];
      return next;
    });
    setNoticeMap((prev) => {
      const next = { ...prev };
      delete next[pack.packId];
      return next;
    });

    const existingRecord = recordByPackId.get(pack.packId);
    setDownloadingMap((prev) => ({
      ...prev,
      [pack.packId]: {
        loadedShards: existingRecord?.installedShards.length ?? 0,
        totalShards: pack.shards.length,
        loadedWords: existingRecord?.loadedWords ?? 0,
        totalWords: pack.uniqueNewWords,
      },
    }));

    try {
      const result = await downloadOptionalPack(pack.packId, {
        manifest: manifest ?? undefined,
        baseUrl: packBaseUrl,
        onProgress: (progress) => {
          if (!mountedRef.current) return;
          setDownloadingMap((prev) => ({
            ...prev,
            [pack.packId]: progress,
          }));
        },
      });
      await onPacksChanged?.();
      if (!mountedRef.current) return;
      const parts: string[] = [`已新增 ${result.addedWords.toLocaleString()} 词`];
      if (result.mergedWords > 0) {
        parts.push(`合并重叠 ${result.mergedWords.toLocaleString()} 词`);
      }
      if (result.restoredProgress > 0) {
        parts.push(`自动恢复 ${result.restoredProgress.toLocaleString()} 条进度`);
      }
      setNoticeMap((prev) => ({
        ...prev,
        [pack.packId]: parts.join('，'),
      }));
    } catch (err) {
      await onPacksChanged?.();
      if (!mountedRef.current) return;
      const message =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : '词库下载失败，请检查网络连接后点击一键重试。';
      setErrorMap((prev) => ({
        ...prev,
        [pack.packId]: message,
      }));
    } finally {
      if (mountedRef.current) {
        setDownloadingMap((prev) => {
          const next = { ...prev };
          delete next[pack.packId];
          return next;
        });
      }
    }
  };

  const handleConfirmUninstall = async (pack: VocabPackManifestEntry) => {
    if (pack.builtIn || pack.packId === DEFAULT_PACK_ID) return;
    if (uninstallingId) return;

    setUninstallingId(pack.packId);
    setErrorMap((prev) => {
      const next = { ...prev };
      delete next[pack.packId];
      return next;
    });
    try {
      const result = await uninstallOptionalPack(pack.packId);
      setConfirmUninstallId(null);
      if (activePackId === pack.packId) {
        onSelectActivePack(DEFAULT_PACK_ID);
      }
      await onPacksChanged?.();
      if (!mountedRef.current) return;
      setNoticeMap((prev) => ({
        ...prev,
        [pack.packId]: `已释放 ${result.removedWords.toLocaleString()} 词，保留生词本 ${result.keptWordbookWords.toLocaleString()} 词，归档进度 ${result.archivedProgressCount.toLocaleString()} 条`,
      }));
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMap((prev) => ({
        ...prev,
        [pack.packId]:
          err instanceof Error ? err.message : '卸载词库包失败，请稍后重试。',
      }));
    } finally {
      if (mountedRef.current) {
        setUninstallingId(null);
      }
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-stretch sm:justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pack-manager-title"
      data-testid="pack-manager-drawer"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="关闭词库包抽屉遮罩"
        onClick={onClose}
        className="absolute inset-0 bg-black/45 backdrop-blur-[2px] transition-opacity dark:bg-black/65"
      />

      {/* Mobile Bottom Sheet / Desktop Right Drawer */}
      <div className="relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] shadow-2xl sm:h-full sm:max-h-full sm:max-w-[460px] sm:rounded-t-none sm:rounded-l-2xl sm:border-y-0 sm:border-r-0">
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
        </div>

        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)] text-[var(--brand-ink)]">
                <Package className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <h2
                  id="pack-manager-title"
                  className="truncate text-sm font-bold text-[var(--ink-primary)]"
                >
                  雅思词库包管理
                </h2>
                <p className="truncate text-[11px] text-[var(--ink-muted)]">
                  已装 {installedCount}/{packs.length || 5} 包
                  {totalUniqueWordsInManifest > 0
                    ? ` · 去重总库约 ${totalUniqueWordsInManifest.toLocaleString()} 词`
                    : ''}
                </p>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭词库包管理"
            data-testid="btn-close-pack-manager"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Optional joint view banner when multiple packs are installed */}
        {installedCount >= 2 && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--brand-soft)]/50 px-4 py-2 text-xs">
            <span className="text-[var(--ink-secondary)]">
              已安装 {installedCount} 个词库包，可联合筛选浏览
            </span>
            <button
              type="button"
              onClick={() => {
                onSelectActivePack('all');
                onClose();
              }}
              data-testid="btn-use-pack-all"
              className={`min-h-[34px] shrink-0 rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                activePackId === 'all'
                  ? 'bg-[var(--brand-primary)] text-white'
                  : 'border border-[var(--brand-primary)] bg-[var(--bg-card)] text-[var(--brand-ink)] hover:bg-[var(--brand-soft)]'
              }`}
            >
              {activePackId === 'all' ? '当前：联合浏览' : '联合浏览全部'}
            </button>
          </div>
        )}

        {/* Missing from sync notice */}
        {missingFromSyncCount > 0 && (
          <div className="mx-4 mt-3 flex shrink-0 items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-200">
            <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              云同步检测到 {missingFromSyncCount} 个词库包尚未在本机下载，可下方手动点击补齐（不会偷跑流量）。
            </span>
          </div>
        )}

        {/* Scrollable Content */}
        <div className="safe-bottom flex-1 space-y-3 overflow-y-auto px-4 py-3">
          {manifestLoading && packs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-10 text-center">
              <Loader2 className="h-5 w-5 animate-spin text-[var(--brand-ink)]" />
              <p className="text-xs text-[var(--ink-secondary)]">正在加载词库清单…</p>
            </div>
          ) : manifestError && packs.length === 0 ? (
            <div className="space-y-3 rounded-2xl border border-rose-200 bg-rose-50/80 p-4 text-center dark:border-rose-800/80 dark:bg-rose-950/40">
              <AlertCircle className="mx-auto h-5 w-5 text-rose-600 dark:text-rose-400" />
              <p className="text-xs font-medium text-rose-900 dark:text-rose-200">
                {manifestError}
              </p>
              <button
                type="button"
                onClick={() => void onRefreshManifest()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重试加载清单
              </button>
            </div>
          ) : (
            packs.map((pack) => {
              const record = recordByPackId.get(pack.packId);
              const isCore = pack.builtIn || pack.packId === DEFAULT_PACK_ID;
              const localProgress = downloadingMap[pack.packId];
              const isDownloading = Boolean(localProgress) || record?.status === 'downloading';
              const isHydrating = isCore && record?.status === 'hydrating';
              const isInstalled = isPackInstalled(pack, record);
              const isActive = activePackId === pack.packId;
              const isMissingSync = record?.status === 'missing_from_sync';
              const isUninstalled = record?.status === 'uninstalled';
              const errorMessage = errorMap[pack.packId] ?? (record?.status === 'error' ? record.errorMessage : undefined);
              const noticeMessage = noticeMap[pack.packId];
              const confirmingUninstall = confirmUninstallId === pack.packId;

              const progressLoadedShards =
                localProgress?.loadedShards ?? record?.installedShards.length ?? 0;
              const progressTotalShards =
                localProgress?.totalShards || pack.shards.length || record?.totalShards || 1;
              const progressLoadedWords =
                localProgress?.loadedWords ?? record?.loadedWords ?? 0;
              const progressTotalWords =
                localProgress?.totalWords || pack.uniqueNewWords || record?.totalWords || 1;
              const progressPct = Math.min(
                100,
                Math.max(
                  0,
                  Math.round(
                    (progressTotalShards > 0
                      ? progressLoadedShards / progressTotalShards
                      : progressLoadedWords / progressTotalWords) * 100,
                  ),
                ),
              );

              const statusBadge = (() => {
                if (isCore) {
                  if (isHydrating) {
                    return {
                      label: '后台入库中',
                      cls: 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300',
                    };
                  }
                  if (record?.status === 'error') {
                    return {
                      label: '部分分片待重试',
                      cls: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
                    };
                  }
                  return {
                    label: '已安装',
                    cls: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
                  };
                }
                if (isDownloading) {
                  return {
                    label: '下载中',
                    cls: 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300',
                  };
                }
                if (isInstalled) {
                  return {
                    label: '已安装',
                    cls: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
                  };
                }
                if (errorMessage) {
                  return {
                    label: '下载失败',
                    cls: 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-300',
                  };
                }
                if (isMissingSync) {
                  return {
                    label: '云端待补齐',
                    cls: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
                  };
                }
                if (isUninstalled) {
                  return {
                    label: '已卸载',
                    cls: 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]',
                  };
                }
                return {
                  label: '待下载',
                  cls: 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]',
                };
              })();

              return (
                <article
                  key={pack.packId}
                  data-testid={`pack-card-${pack.packId}`}
                  className={`space-y-2.5 rounded-2xl border bg-[var(--bg-card)] p-3.5 shadow-xs transition-colors ${
                    isActive
                      ? 'border-[var(--brand-primary)] ring-1 ring-[var(--brand-primary)]/20'
                      : 'border-[var(--border-hairline)]'
                  }`}
                >
                  {/* Card Top Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                          {pack.name}
                        </h3>
                        {isCore && (
                          <span className="inline-flex items-center gap-0.5 rounded-md border border-[var(--brand-primary)]/30 bg-[var(--brand-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brand-ink)]">
                            <ShieldCheck className="h-2.5 w-2.5" />
                            内置核心 · 不可卸载
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--ink-secondary)]">
                        {pack.subtitle || pack.description}
                      </p>
                    </div>

                    <span
                      className={`shrink-0 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadge.cls}`}
                    >
                      {statusBadge.label}
                    </span>
                  </div>

                  {/* Exam Skills */}
                  <div className="flex flex-wrap items-center gap-1">
                    {pack.examSkills.map((skill) => (
                      <span
                        key={skill}
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${SKILL_BADGE_CLASSES[skill]}`}
                      >
                        {EXAM_SKILL_LABELS[skill]}
                      </span>
                    ))}
                  </div>

                  {/* Quantitative Metadata */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-[var(--bg-elevated)] px-2.5 py-2 text-[11px] text-[var(--ink-secondary)]">
                    <span className="font-semibold text-[var(--ink-primary)]">
                      +{pack.uniqueNewWords.toLocaleString()} 词
                    </span>
                    <span className="text-[var(--ink-muted)]">
                      （覆盖 {pack.totalCoveredWords.toLocaleString()} / 重叠{' '}
                      {pack.overlapCount.toLocaleString()}）
                    </span>
                    <span className="font-mono">{pack.chapterCount} 章</span>
                    <span className="inline-flex items-center gap-1 whitespace-nowrap font-mono">
                      <HardDrive className="h-3 w-3 shrink-0 text-[var(--ink-muted)]" />
                      {formatBytes(pack.compressedBytes)}
                    </span>
                  </div>

                  {/* Shard Progress Bar */}
                  {(isDownloading || isHydrating) && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-medium text-[var(--brand-ink)]">
                        <span className="inline-flex items-center gap-1">
                          <Loader2 className="h-3 w-3 animate-spin" />
                          {isCore ? '正在后台写入核心词库…' : '正在分片下载并校验 SHA-256…'}
                        </span>
                        <span className="font-mono">
                          {progressLoadedShards}/{progressTotalShards} 片 ({progressPct}%)
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          className="h-full rounded-full bg-[var(--brand-primary)] transition-all duration-300"
                          style={{ width: `${Math.max(progressPct, 4)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Error Banner */}
                  {errorMessage && !isDownloading && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] leading-relaxed text-rose-900 dark:border-rose-800/80 dark:bg-rose-950/50 dark:text-rose-200"
                    >
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                      <span className="min-w-0 flex-1 break-words">{errorMessage}</span>
                    </div>
                  )}

                  {/* Success Feedback */}
                  {noticeMessage && !isDownloading && !errorMessage && (
                    <div
                      role="status"
                      className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-[11px] leading-relaxed text-emerald-900 dark:border-emerald-800/80 dark:bg-emerald-950/45 dark:text-emerald-200"
                    >
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span className="min-w-0 flex-1">{noticeMessage}</span>
                    </div>
                  )}

                  {/* Action Buttons */}
                  {!confirmingUninstall && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {isInstalled && (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectActivePack(pack.packId);
                            onClose();
                          }}
                          disabled={isActive}
                          data-testid={`btn-use-pack-${pack.packId}`}
                          className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                            isActive
                              ? 'border border-[var(--brand-primary)]/40 bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                              : 'bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-hover)]'
                          }`}
                        >
                          {isActive ? (
                            <>
                              <Check className="h-3.5 w-3.5 shrink-0" />
                              <span>当前浏览</span>
                            </>
                          ) : (
                            <span>设为当前</span>
                          )}
                        </button>
                      )}

                      {!isCore && !isInstalled && (
                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={() => void handleDownloadPack(pack)}
                          data-testid={`btn-download-pack-${pack.packId}`}
                          className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-white transition-colors disabled:opacity-60 ${
                            errorMessage
                              ? 'bg-rose-600 hover:bg-rose-700'
                              : 'bg-[var(--brand-primary)] hover:bg-[var(--brand-hover)]'
                          }`}
                        >
                          {isDownloading ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                              <span>下载中…</span>
                            </>
                          ) : errorMessage ? (
                            <>
                              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                              <span>一键重试</span>
                            </>
                          ) : isMissingSync ? (
                            <>
                              <Download className="h-3.5 w-3.5 shrink-0" />
                              <span>立即补齐 ({formatBytes(pack.compressedBytes)})</span>
                            </>
                          ) : isUninstalled ? (
                            <>
                              <Download className="h-3.5 w-3.5 shrink-0" />
                              <span>重新安装 ({formatBytes(pack.compressedBytes)})</span>
                            </>
                          ) : (
                            <>
                              <Download className="h-3.5 w-3.5 shrink-0" />
                              <span>按需下载 ({formatBytes(pack.compressedBytes)})</span>
                            </>
                          )}
                        </button>
                      )}

                      {!isCore && isInstalled && !isDownloading && (
                        <button
                          type="button"
                          onClick={async () => {
                            setConfirmUninstallId(pack.packId);
                            setUninstallPreview(null);
                            try {
                              const { db } = await import('../../db');
                              const owned = await db.words
                                .where('packId')
                                .equals(pack.packId)
                                .toArray();
                              let wordbookCount = 0;
                              let archivedCount = 0;
                              let editedCount = 0;
                              for (const w of owned) {
                                if (w.inWordbook) {
                                  wordbookCount += 1;
                                } else if (w.isUserEdited || Boolean(w.notes?.trim()) || w.source !== 'builtin') {
                                  editedCount += 1;
                                } else if (w.learnedInChapter || w.bookStatus !== 'new' || (w.srs?.reps ?? 0) > 0) {
                                  archivedCount += 1;
                                }
                              }
                              setUninstallPreview({ wordbookCount, archivedCount, editedCount });
                            } catch {
                              // Preview stats are optional
                            }
                          }}
                          data-testid={`btn-uninstall-pack-${pack.packId}`}
                          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--ink-secondary)] hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:hover:border-rose-800 dark:hover:bg-rose-950/50 dark:hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                          <span>卸载释放空间</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Inline Uninstall Confirmation */}
                  {confirmingUninstall && (
                    <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-700/80 dark:bg-amber-950/45">
                      <p className="text-xs leading-relaxed font-medium text-amber-950 dark:text-amber-100">
                        生词本与已编辑词条永久保留，其余已学进度自动归档，重装后无损恢复
                        {uninstallPreview && (
                          <span className="mt-1 block text-[11px] font-normal text-amber-900 dark:text-amber-200">
                            当前将保留生词本 {uninstallPreview.wordbookCount} 词
                            {uninstallPreview.editedCount > 0 ? `、已编辑 ${uninstallPreview.editedCount} 词` : ''}
                            ，归档进度 {uninstallPreview.archivedCount} 条
                          </span>
                        )}
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={uninstallingId === pack.packId}
                          onClick={() => setConfirmUninstallId(null)}
                          className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-amber-300 bg-[var(--bg-card)] px-3 text-xs font-semibold text-amber-900 dark:border-amber-700 dark:text-amber-200"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          disabled={uninstallingId === pack.packId}
                          onClick={() => void handleConfirmUninstall(pack)}
                          data-testid={`btn-confirm-uninstall-${pack.packId}`}
                          className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                        >
                          {uninstallingId === pack.packId ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                          <span>确认卸载</span>
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}

          {/* Licensing & Honesty Footnote */}
          <p className="px-1 pt-1 text-[11px] leading-relaxed text-[var(--ink-muted)]">
            说明：词库源自 MIT 开源 ECDICT，章节与考场标签依据公开的剑桥雅思（C4–C19）高频话题规律编排，零编造真题题号出处；扩展包不打进原生安装包，由你按需下载。
          </p>
        </div>
      </div>
    </div>
  );
}
