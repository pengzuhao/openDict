import { Capacitor } from '@capacitor/core';
import { HttpAbortedError, HttpTimeoutError, httpFetch } from './nativeHttp';
import { isCapacitorNativePlatform } from './pwa';

export const GITHUB_REPO_OWNER = 'pengzuhao';
export const GITHUB_REPO_NAME = 'openDict';
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`;
export const LATEST_RELEASE_PAGE_URL = `${RELEASES_PAGE_URL}/latest`;
export const LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`;
export const LATEST_RELEASE_PAGES_FALLBACK_URL = `https://${GITHUB_REPO_OWNER}.github.io/${GITHUB_REPO_NAME}/latest-release.json`;

export const APP_VERSION: string =
  typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()
    ? __APP_VERSION__.trim()
    : '1.2.1';

export const LAST_UPDATE_CHECK_KEY = 'opendict-last-update-check-at';
export const DISMISSED_UPDATE_VERSION_KEY = 'opendict-dismissed-update-version';
export const AUTO_UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type ClientPlatform = 'android_app' | 'ios_app' | 'web';

export interface ReleaseAssetInfo {
  name: string;
  url: string;
  size: number;
}

export interface AppUpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  tagName: string;
  hasUpdate: boolean;
  releaseName: string;
  releaseUrl: string;
  publishedAt: string | null;
  releaseNotes: string;
  androidApk: ReleaseAssetInfo | null;
  iosIpa: ReleaseAssetInfo | null;
  checkedAt: string;
}

export interface SemverParts {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
}

export function parseSemver(raw: string): SemverParts | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3] ?? '0'),
    prerelease: match[4] ?? '',
  };
}

/**
 * Compare two semver strings.
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    return a.trim().replace(/^v/i, '').localeCompare(b.trim().replace(/^v/i, ''));
  }

  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;

  // Release beats prerelease on same major.minor.patch
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease === pb.prerelease) return 0;
  return pa.prerelease < pb.prerelease ? -1 : 1;
}

export function detectClientPlatform(): ClientPlatform {
  try {
    if (Capacitor.isNativePlatform()) {
      const platform = Capacitor.getPlatform();
      if (platform === 'android') return 'android_app';
      if (platform === 'ios') return 'ios_app';
    }
  } catch {
    // Fallback to web
  }
  return 'web';
}

export function isTrustedReleaseDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.hostname === 'github.com') {
      return parsed.pathname.startsWith(`/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/`);
    }
    if (parsed.hostname === 'objects.githubusercontent.com') {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatVersionBadge(version: string): string {
  const clean = version.trim().replace(/^v/i, '');
  return clean ? `v${clean}` : 'v1.0.0';
}

/**
 * Link attributes for opening external Release / APK download URLs safely:
 * - On Web/PWA: open in a new tab with noopener/noreferrer.
 * - On Capacitor Android/iOS native WebView: omit `target="_blank"` so
 *   BridgeWebViewClient intercepts the external HTTPS URL and hands it
 *   directly to the system browser / Android Download Manager.
 */
export function getExternalDownloadLinkProps(isNative: boolean = isCapacitorNativePlatform()): {
  target?: '_blank';
  rel: string;
} {
  return isNative
    ? { rel: 'noopener noreferrer' }
    : { target: '_blank', rel: 'noopener noreferrer' };
}

export function shouldAutoCheckUpdate(nowMs = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(LAST_UPDATE_CHECK_KEY);
    if (!raw) return true;
    const lastTs = Number(raw);
    if (!Number.isFinite(lastTs)) return true;
    return nowMs - lastTs >= AUTO_UPDATE_CHECK_INTERVAL_MS;
  } catch {
    return false;
  }
}

export function recordUpdateCheckTimestamp(nowMs = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_UPDATE_CHECK_KEY, String(nowMs));
  } catch {
    // Ignore storage errors in restricted WebViews
  }
}

export function isUpdateVersionDismissed(version: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(DISMISSED_UPDATE_VERSION_KEY) === version.trim();
  } catch {
    return false;
  }
}

export function dismissUpdateVersion(version: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DISMISSED_UPDATE_VERSION_KEY, version.trim());
  } catch {
    // Ignore storage errors
  }
}

interface GitHubReleaseAssetRaw {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
}

interface GitHubReleaseRaw {
  tag_name?: unknown;
  name?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  body?: unknown;
  assets?: unknown;
}

function extractAsset(
  assets: GitHubReleaseAssetRaw[],
  extension: string,
): ReleaseAssetInfo | null {
  const lowerExt = extension.toLowerCase();
  for (const item of assets) {
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    const url =
      typeof item?.browser_download_url === 'string'
        ? item.browser_download_url.trim()
        : '';
    const size = typeof item?.size === 'number' && Number.isFinite(item.size) ? item.size : 0;
    if (name.toLowerCase().endsWith(lowerExt) && isTrustedReleaseDownloadUrl(url)) {
      return { name, url, size };
    }
  }
  return null;
}

export async function checkForAppUpdate(options?: {
  currentVersion?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<AppUpdateCheckResult> {
  const currentVersion = (options?.currentVersion ?? APP_VERSION).trim().replace(/^v/i, '');
  const timeoutMs = options?.timeoutMs ?? 12_000;

  let res: Response | null = null;
  let primaryError: Error | null = null;

  try {
    const apiRes = await httpFetch(LATEST_RELEASE_API_URL, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
      },
      timeoutMs,
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    });
    if (apiRes.ok) {
      res = apiRes;
    } else if (apiRes.status === 403 || apiRes.status === 429) {
      primaryError = new Error('GitHub API 触发频率限制（HTTP 403/429），请稍后重试或直接前往 Release 页面下载。');
    } else if (apiRes.status === 404) {
      primaryError = new Error('暂未发现已发布的 GitHub Release 版本。');
    } else {
      primaryError = new Error(`检查更新失败（HTTP ${apiRes.status}），请稍后重试。`);
    }
  } catch (err) {
    if (err instanceof HttpTimeoutError) {
      primaryError = new Error('检查更新超时，请确认网络连接正常或直接打开 GitHub Releases 页面下载。');
    } else if (err instanceof HttpAbortedError) {
      throw new Error('已取消更新检查');
    } else {
      primaryError = new Error('无法连接到 GitHub Release 服务，请检查网络后重试。');
    }
  }

  // Fallback to GitHub Pages static CDN JSON when GitHub API rate-limits shared mobile IPs or fails
  if (!res) {
    try {
      const fallbackRes = await httpFetch(LATEST_RELEASE_PAGES_FALLBACK_URL, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
        timeoutMs,
        signal: options?.signal,
        fetchImpl: options?.fetchImpl,
      });
      if (fallbackRes.ok) {
        res = fallbackRes;
      }
    } catch (err) {
      if (err instanceof HttpAbortedError) {
        throw new Error('已取消更新检查');
      }
      // Keep original primaryError below
    }
  }

  if (!res) {
    throw primaryError ?? new Error('无法连接到 GitHub Release 服务，请检查网络后重试。');
  }

  let raw: GitHubReleaseRaw;
  try {
    raw = (await res.json()) as GitHubReleaseRaw;
  } catch {
    throw new Error('更新接口返回的数据格式异常，请稍后重试。');
  }

  const tagName = typeof raw.tag_name === 'string' ? raw.tag_name.trim() : '';
  if (!tagName) {
    throw new Error('Release 信息缺少版本号标签（tag_name）。');
  }

  const latestVersion = tagName.replace(/^v/i, '');
  const releaseName =
    typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `openDict ${tagName}`;
  const rawHtmlUrl = typeof raw.html_url === 'string' ? raw.html_url.trim() : '';
  const releaseUrl = isTrustedReleaseDownloadUrl(rawHtmlUrl)
    ? rawHtmlUrl
    : LATEST_RELEASE_PAGE_URL;
  const publishedAt =
    typeof raw.published_at === 'string' && raw.published_at.trim()
      ? raw.published_at.trim()
      : null;
  const releaseNotes = typeof raw.body === 'string' ? raw.body.trim() : '';

  const assets = Array.isArray(raw.assets) ? (raw.assets as GitHubReleaseAssetRaw[]) : [];
  const androidApk = extractAsset(assets, '.apk');
  const iosIpa = extractAsset(assets, '.ipa');

  const hasUpdate = compareSemver(currentVersion, latestVersion) < 0;

  return {
    currentVersion,
    latestVersion,
    tagName,
    hasUpdate,
    releaseName,
    releaseUrl,
    publishedAt,
    releaseNotes,
    androidApk,
    iosIpa,
    checkedAt: new Date().toISOString(),
  };
}
