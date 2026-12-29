import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import {
  APP_VERSION,
  detectClientPlatform,
  formatFileSize,
  formatVersionBadge,
  getExternalDownloadLinkProps,
  LATEST_RELEASE_PAGE_URL,
  RELEASES_PAGE_URL,
  type AppUpdateCheckResult,
} from '../../core/appUpdate';

export interface AppUpdateCardProps {
  updateInfo: AppUpdateCheckResult | null;
  checking: boolean;
  error: string | null;
  onCheckUpdate: () => Promise<void> | void;
  embedded?: boolean;
}

function formatCheckedTime(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatPublishedDate(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return '';
  }
}

export function AppUpdateCard({
  updateInfo,
  checking,
  error,
  onCheckUpdate,
  embedded = false,
}: AppUpdateCardProps) {
  const [showFullNotes, setShowFullNotes] = useState(false);

  const platform = useMemo(() => detectClientPlatform(), []);
  const externalLinkProps = useMemo(() => getExternalDownloadLinkProps(), []);

  const platformLabel =
    platform === 'android_app'
      ? 'Android 原生 App'
      : platform === 'ios_app'
        ? 'iOS 原生 App'
        : 'Web / PWA';

  const primaryDownload = useMemo(() => {
    if (!updateInfo) return null;
    if (platform === 'android_app' && updateInfo.androidApk) {
      return {
        label: '手动下载新版 APK',
        asset: updateInfo.androidApk,
        url: updateInfo.androidApk.url,
      };
    }
    if (platform === 'ios_app' && updateInfo.iosIpa) {
      return {
        label: '手动下载新版 IPA',
        asset: updateInfo.iosIpa,
        url: updateInfo.iosIpa.url,
      };
    }
    if (updateInfo.androidApk) {
      return {
        label: '下载 Android APK',
        asset: updateInfo.androidApk,
        url: updateInfo.androidApk.url,
      };
    }
    return {
      label: '前往 Release 页面下载',
      asset: null,
      url: updateInfo.releaseUrl,
    };
  }, [platform, updateInfo]);

  const notesPreview = useMemo(() => {
    const body = updateInfo?.releaseNotes?.trim() ?? '';
    if (!body) return '';
    const lines = body
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('<!--'));
    if (showFullNotes || lines.length <= 5) {
      return lines.join('\n');
    }
    return `${lines.slice(0, 5).join('\n')}\n...`;
  }, [updateInfo?.releaseNotes, showFullNotes]);

  const hasLongNotes = useMemo(() => {
    const body = updateInfo?.releaseNotes?.trim() ?? '';
    if (!body) return false;
    const lines = body
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0 && !l.startsWith('<!--'));
    return lines.length > 5;
  }, [updateInfo?.releaseNotes]);

  return (
    <section
      data-testid="app-update-card"
      className={
        embedded
          ? 'min-w-0 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5'
          : 'rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs'
      }
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <ArrowUpCircle className="h-4.5 w-4.5 shrink-0 text-[var(--brand-ink)]" />
            <h2 className="text-base font-bold text-[var(--ink-primary)]">
              应用版本与更新检查
            </h2>
            <span
              data-testid="app-current-version"
              className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ink-primary)]"
            >
              {formatVersionBadge(APP_VERSION)}
            </span>
            <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
              {platformLabel}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
            从 GitHub Releases 检查最新版本，发现新版本后可手动下载安装（绝不强制弹窗或静默覆盖）。
            {updateInfo?.checkedAt && (
              <span className="ml-1 text-[var(--ink-muted)]">
                上次检查：{formatCheckedTime(updateInfo.checkedAt)}
              </span>
            )}
          </p>
        </div>

        <button
          type="button"
          data-testid="btn-check-update"
          onClick={() => void onCheckUpdate()}
          disabled={checking}
          className="inline-flex min-h-[44px] shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 shrink-0 ${checking ? 'animate-spin' : ''}`} />
          <span>{checking ? '正在检查...' : '检查更新'}</span>
        </button>
      </div>

      {/* Update Available State */}
      {updateInfo && updateInfo.hasUpdate && (
        <div
          data-testid="app-update-available"
          className="mt-3 rounded-xl border border-amber-300 bg-amber-50/80 p-3.5 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/35 dark:text-amber-100"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 font-bold">
              <span>发现新版本：</span>
              <span className="rounded-md bg-amber-600 px-2 py-0.5 font-mono text-[11px] text-white">
                {formatVersionBadge(updateInfo.currentVersion)} →{' '}
                {formatVersionBadge(updateInfo.latestVersion)}
              </span>
            </div>
            {updateInfo.publishedAt && (
              <span className="text-[11px] opacity-80">
                发布于 {formatPublishedDate(updateInfo.publishedAt)}
              </span>
            )}
          </div>

          {notesPreview && (
            <div className="mt-2 rounded-lg bg-[var(--bg-card)]/85 p-2.5 text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--ink-secondary)] ring-1 ring-amber-200/70 dark:ring-amber-800/50">
              {notesPreview}
              {hasLongNotes && (
                <button
                  type="button"
                  onClick={() => setShowFullNotes((v) => !v)}
                  className="mt-1.5 block text-[11px] font-semibold text-[var(--brand-ink)] underline underline-offset-2"
                >
                  {showFullNotes ? '收起更新日志' : '展开完整更新日志'}
                </button>
              )}
            </div>
          )}

          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            {primaryDownload && (
              <a
                href={primaryDownload.url}
                data-testid="link-download-update"
                {...externalLinkProps}
                className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>
                  {primaryDownload.label}
                  {primaryDownload.asset && primaryDownload.asset.size > 0
                    ? `（${formatFileSize(primaryDownload.asset.size)}）`
                    : ''}
                </span>
              </a>
            )}

            {platform === 'web' && updateInfo.iosIpa && (
              <a
                href={updateInfo.iosIpa.url}
                {...externalLinkProps}
                className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] dark:border-amber-700"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span>
                  下载 iOS IPA（{formatFileSize(updateInfo.iosIpa.size)}）
                </span>
              </a>
            )}

            <a
              href={updateInfo.releaseUrl}
              data-testid="link-release-page"
              {...externalLinkProps}
              className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--bg-subtle)] dark:border-amber-700"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              <span>查看 Release 详情</span>
            </a>
          </div>

          <p className="mt-2 text-[11px] leading-relaxed opacity-85">
            {platform === 'android_app'
              ? '点击后会唤起系统浏览器下载新版 APK，下载完成后点击安装即可覆盖升级并保留本地词库进度（如旧版提示签名冲突，请先导出 JSON 备份或同步至 GitHub Gist 后重装）。'
              : platform === 'ios_app'
                ? '下载最新 IPA 后可通过 AltStore / Sideloadly / TrollStore 侧载更新，或直接使用 Safari PWA 自动获取最新版。'
                : '网页 / PWA 版刷新页面即可更新；如需 Android 独立安装包可直接点击上方按钮手动下载。'}
          </p>
        </div>
      )}

      {/* Up-to-date State */}
      {updateInfo && !updateInfo.hasUpdate && !error && (
        <div
          role="status"
          data-testid="app-update-latest"
          className="mt-3 flex flex-col gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 p-3 text-xs text-emerald-900 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-800/70 dark:bg-emerald-950/35 dark:text-emerald-200"
        >
          <div className="flex items-start gap-2">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div className="space-y-0.5">
              <p className="font-semibold">
                当前已是最新版本（{formatVersionBadge(updateInfo.currentVersion)}）
              </p>
              <p className="text-[11px] opacity-85">
                GitHub 最新 Release：{updateInfo.tagName}
                {updateInfo.publishedAt ? ` · ${formatPublishedDate(updateInfo.publishedAt)}` : ''}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {updateInfo.androidApk && (
              <a
                href={updateInfo.androidApk.url}
                data-testid="link-manual-redownload-apk"
                {...externalLinkProps}
                className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-emerald-300 bg-[var(--bg-card)] px-2.5 text-[11px] font-semibold text-emerald-900 transition-colors hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-200 dark:hover:bg-emerald-950/60"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span>下载 APK</span>
              </a>
            )}
            <a
              href={updateInfo.releaseUrl || RELEASES_PAGE_URL}
              {...externalLinkProps}
              className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-emerald-300 bg-[var(--bg-card)] px-2.5 text-[11px] font-semibold text-emerald-900 transition-colors hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-200 dark:hover:bg-emerald-950/60"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              <span>Releases</span>
            </a>
          </div>
        </div>
      )}

      {/* Error State (always provides manual Release link fallback) */}
      {error && (
        <div
          role="alert"
          data-testid="app-update-error"
          className="mt-3 flex flex-col gap-2 rounded-xl border border-rose-200 bg-rose-50/80 p-3 text-xs text-rose-900 sm:flex-row sm:items-center sm:justify-between dark:border-rose-800/70 dark:bg-rose-950/35 dark:text-rose-200"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span className="break-words">{error}</span>
          </div>
          <a
            href={LATEST_RELEASE_PAGE_URL}
            data-testid="link-fallback-releases"
            {...externalLinkProps}
            className="inline-flex min-h-[36px] shrink-0 touch-manipulation items-center gap-1 rounded-lg border border-rose-300 bg-[var(--bg-card)] px-2.5 text-[11px] font-semibold text-rose-800 transition-colors hover:bg-rose-50 dark:border-rose-700 dark:text-rose-200 dark:hover:bg-rose-950/60"
          >
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
            <span>手动前往 Releases</span>
          </a>
        </div>
      )}
    </section>
  );
}
