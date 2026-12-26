import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isIosSafariNotStandalone,
  PWA_DISMISSED_STORAGE_KEY,
} from '../../../src/core/pwa';
import { PwaInstallBanner } from '../../../src/components/layout/PwaInstallBanner';

const IOS_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP_SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const IOS_CHROME_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.0.0 Mobile/15E148 Safari/604.1';
const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PWA helpers (isIosSafariNotStandalone)', () => {
  it('detects iPhone Safari outside standalone mode', () => {
    expect(
      isIosSafariNotStandalone({
        userAgent: IOS_SAFARI_UA,
        standalone: false,
        matchMediaStandalone: false,
        isCapacitorNative: false,
      }),
    ).toBe(true);
  });

  it('detects iPadOS Safari desktop-class UA with touch points', () => {
    expect(
      isIosSafariNotStandalone({
        userAgent: IPAD_DESKTOP_SAFARI_UA,
        maxTouchPoints: 5,
        standalone: false,
        matchMediaStandalone: false,
        isCapacitorNative: false,
      }),
    ).toBe(true);
  });

  it('returns false when already installed in standalone mode or Capacitor native', () => {
    expect(
      isIosSafariNotStandalone({
        userAgent: IOS_SAFARI_UA,
        standalone: true,
        matchMediaStandalone: false,
        isCapacitorNative: false,
      }),
    ).toBe(false);

    expect(
      isIosSafariNotStandalone({
        userAgent: IOS_SAFARI_UA,
        standalone: false,
        matchMediaStandalone: true,
        isCapacitorNative: false,
      }),
    ).toBe(false);

    expect(
      isIosSafariNotStandalone({
        userAgent: IOS_SAFARI_UA,
        standalone: false,
        matchMediaStandalone: false,
        isCapacitorNative: true,
      }),
    ).toBe(false);
  });

  it('returns false on iOS Chrome and desktop Chromium', () => {
    expect(
      isIosSafariNotStandalone({
        userAgent: IOS_CHROME_UA,
        standalone: false,
        matchMediaStandalone: false,
        isCapacitorNative: false,
      }),
    ).toBe(false);

    expect(
      isIosSafariNotStandalone({
        userAgent: DESKTOP_CHROME_UA,
        maxTouchPoints: 0,
        standalone: false,
        matchMediaStandalone: false,
        isCapacitorNative: false,
      }),
    ).toBe(false);
  });
});

describe('PwaInstallBanner', () => {
  it('renders null on desktop Chromium when beforeinstallprompt has not fired', () => {
    const { container } = render(<PwaInstallBanner />);
    expect(container.firstChild).toBeNull();
  });

  it('renders 1-tap install button when beforeinstallprompt fires and persists dismiss', async () => {
    render(<PwaInstallBanner />);
    expect(screen.queryByTestId('pwa-install-banner')).toBeNull();

    const promptMock = vi.fn().mockResolvedValue(undefined);
    const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
      platforms: string[];
    };
    event.prompt = promptMock;
    event.userChoice = Promise.resolve({ outcome: 'dismissed', platform: 'web' });
    event.platforms = ['web'];

    act(() => {
      window.dispatchEvent(event);
    });

    expect(screen.getByTestId('pwa-install-banner')).toBeTruthy();
    expect(screen.getByTestId('pwa-install-action').textContent).toContain('安装到桌面');

    fireEvent.click(screen.getByTestId('pwa-install-dismiss'));
    expect(screen.queryByTestId('pwa-install-banner')).toBeNull();
    expect(window.localStorage.getItem(PWA_DISMISSED_STORAGE_KEY)).toBe('1');
  });

  it('stays hidden if previously dismissed in localStorage', () => {
    window.localStorage.setItem(PWA_DISMISSED_STORAGE_KEY, '1');
    const { container } = render(<PwaInstallBanner />);
    expect(container.firstChild).toBeNull();
  });
});
