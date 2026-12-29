import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  AUTO_UPDATE_CHECK_INTERVAL_MS,
  LATEST_RELEASE_PAGES_FALLBACK_URL,
  checkForAppUpdate,
  compareSemver,
  dismissUpdateVersion,
  formatFileSize,
  getExternalDownloadLinkProps,
  isTrustedReleaseDownloadUrl,
  isUpdateVersionDismissed,
  recordUpdateCheckTimestamp,
  shouldAutoCheckUpdate,
} from '../../../src/core/appUpdate';
import { extractEncryptedPayloadFromInput } from '../../../src/core/shareConfigCrypto';

describe('appUpdate core', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('compares semver strings accurately including v-prefix and prereleases', () => {
    expect(compareSemver('1.0.0', '1.1.0')).toBe(-1);
    expect(compareSemver('v1.1.0', '1.1.0')).toBe(0);
    expect(compareSemver('1.2.0', '1.1.9')).toBe(1);
    expect(compareSemver('1.1.0-beta.1', '1.1.0')).toBe(-1);
    expect(compareSemver('1.1.0', '1.1.0-beta.1')).toBe(1);
    expect(compareSemver('1.10.0', '1.2.0')).toBe(1);
  });

  it('enforces strict GitHub Release URL allowlist', () => {
    expect(
      isTrustedReleaseDownloadUrl(
        'https://github.com/pengzuhao/openDict/releases/download/v1.1.0/openDict-v1.1.0-android.apk',
      ),
    ).toBe(true);
    expect(
      isTrustedReleaseDownloadUrl('https://objects.githubusercontent.com/github-production-release-asset/123'),
    ).toBe(true);
    expect(
      isTrustedReleaseDownloadUrl('https://github.com/evil/openDict/releases/download/v9.9.9/evil.apk'),
    ).toBe(false);
    expect(
      isTrustedReleaseDownloadUrl('http://github.com/pengzuhao/openDict/releases/latest'),
    ).toBe(false);
    expect(isTrustedReleaseDownloadUrl('javascript:alert(1)')).toBe(false);
  });

  it('detects newer version and extracts trusted Android APK and iOS IPA assets', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v1.2.0',
          name: 'openDict v1.2.0',
          html_url: 'https://github.com/pengzuhao/openDict/releases/tag/v1.2.0',
          published_at: '2026-12-28T06:00:00Z',
          body: '- Fixed AI CORS on Android\n- Added manual update checker',
          assets: [
            {
              name: 'openDict-v1.2.0-android.apk',
              browser_download_url:
                'https://github.com/pengzuhao/openDict/releases/download/v1.2.0/openDict-v1.2.0-android.apk',
              size: 3_670_016,
            },
            {
              name: 'openDict-v1.2.0-ios-unsigned.ipa',
              browser_download_url:
                'https://github.com/pengzuhao/openDict/releases/download/v1.2.0/openDict-v1.2.0-ios-unsigned.ipa',
              size: 920_000,
            },
            {
              name: 'untrusted.apk',
              browser_download_url: 'https://evil.example.com/fake.apk',
              size: 1234,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await checkForAppUpdate({
      currentVersion: '1.1.0',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(res.hasUpdate).toBe(true);
    expect(res.latestVersion).toBe('1.2.0');
    expect(res.tagName).toBe('v1.2.0');
    expect(res.androidApk?.name).toBe('openDict-v1.2.0-android.apk');
    expect(res.androidApk?.size).toBe(3_670_016);
    expect(res.iosIpa?.name).toBe('openDict-v1.2.0-ios-unsigned.ipa');
    expect(formatFileSize(res.androidApk!.size)).toBe('3.5 MB');
  });

  it('reports up-to-date when current version matches or exceeds latest release', async () => {
    const mockFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v1.1.0',
          name: 'openDict v1.1.0',
          html_url: 'https://github.com/pengzuhao/openDict/releases/tag/v1.1.0',
          published_at: '2026-12-28T06:00:00Z',
          body: 'Current release',
          assets: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await checkForAppUpdate({
      currentVersion: '1.1.0',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(res.hasUpdate).toBe(false);
    expect(res.latestVersion).toBe('1.1.0');
  });

  it('falls back to GitHub Pages latest-release.json when GitHub API returns 403 rate limit', async () => {
    const fallbackFetch = vi.fn(async (url: string) => {
      if (url === LATEST_RELEASE_PAGES_FALLBACK_URL) {
        return new Response(
          JSON.stringify({
            tag_name: 'v1.2.1',
            name: 'OpenDict v1.2.1',
            html_url: 'https://github.com/pengzuhao/openDict/releases/tag/v1.2.1',
            body: 'Fallback metadata',
            assets: [
              {
                name: 'openDict-v1.2.1-android.apk',
                browser_download_url:
                  'https://github.com/pengzuhao/openDict/releases/download/v1.2.1/openDict-v1.2.1-android.apk',
                size: 3_800_000,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('rate limit', { status: 403 });
    });

    const res = await checkForAppUpdate({
      currentVersion: '1.2.0',
      fetchImpl: fallbackFetch as unknown as typeof fetch,
    });
    expect(fallbackFetch).toHaveBeenCalledTimes(2);
    expect(res.hasUpdate).toBe(true);
    expect(res.latestVersion).toBe('1.2.1');
    expect(res.androidApk?.name).toBe('openDict-v1.2.1-android.apk');
  });

  it('rejects untrusted asset URLs and returns clear Chinese errors on rate limit or network failure', async () => {
    const rateLimitedFetch = vi.fn(async () => new Response('rate limit', { status: 403 }));
    await expect(
      checkForAppUpdate({
        currentVersion: '1.1.0',
        fetchImpl: rateLimitedFetch as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/频率限制/);

    const offlineFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      checkForAppUpdate({
        currentVersion: '1.1.0',
        fetchImpl: offlineFetch as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/无法连接到 GitHub Release/);

    const evilAssetFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v1.2.0',
          html_url: 'https://evil.example.com/phish',
          assets: [
            {
              name: 'evil.apk',
              browser_download_url: 'https://evil.example.com/evil.apk',
              size: 1000,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const safeRes = await checkForAppUpdate({
      currentVersion: '1.1.0',
      fetchImpl: evilAssetFetch as unknown as typeof fetch,
    });
    expect(safeRes.androidApk).toBeNull();
    expect(safeRes.releaseUrl).toBe('https://github.com/pengzuhao/openDict/releases/latest');
  });

  it('throttles auto-checks to 24h and tracks dismissed versions', () => {
    const now = 1_700_000_000_000;
    expect(shouldAutoCheckUpdate(now)).toBe(true);
    recordUpdateCheckTimestamp(now);
    expect(shouldAutoCheckUpdate(now + 1000)).toBe(false);
    expect(shouldAutoCheckUpdate(now + AUTO_UPDATE_CHECK_INTERVAL_MS + 1)).toBe(true);

    expect(isUpdateVersionDismissed('1.2.0')).toBe(false);
    dismissUpdateVersion('1.2.0');
    expect(isUpdateVersionDismissed('1.2.0')).toBe(true);
    expect(isUpdateVersionDismissed('1.3.0')).toBe(false);
  });

  it('returns native-safe link props (no target=_blank in Capacitor WebView)', () => {
    expect(getExternalDownloadLinkProps(true)).toEqual({ rel: 'noopener noreferrer' });
    expect(getExternalDownloadLinkProps(false)).toEqual({
      target: '_blank',
      rel: 'noopener noreferrer',
    });
  });

  it('extracts #cfg= invite payload from full URL, hash fragment, or raw payload for APK paste import', () => {
    const samplePayload = 'AwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
    expect(
      extractEncryptedPayloadFromInput(`https://pengzuhao.github.io/openDict/#cfg=${samplePayload}`),
    ).toBe(samplePayload);
    expect(extractEncryptedPayloadFromInput(`#cfg=${samplePayload}`)).toBe(samplePayload);
    expect(extractEncryptedPayloadFromInput(samplePayload)).toBe(samplePayload);
    expect(extractEncryptedPayloadFromInput('not a valid link')).toBeNull();
  });
});
