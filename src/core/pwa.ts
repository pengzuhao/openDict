export const PWA_DISMISSED_STORAGE_KEY = 'opendict-pwa-dismissed';

interface CapacitorWindowLike {
  Capacitor?: {
    isNativePlatform?: () => boolean;
  };
}

export interface IosSafariEnv {
  userAgent?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  matchMediaStandalone?: boolean;
  isCapacitorNative?: boolean;
}

export function isCapacitorNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as CapacitorWindowLike).Capacitor?.isNativePlatform?.(),
  );
}

export function isIosSafariNotStandalone(env?: IosSafariEnv): boolean {
  if (typeof window === 'undefined' && !env) return false;

  const isNative =
    env?.isCapacitorNative ?? isCapacitorNativePlatform();
  if (isNative) return false;

  const ua =
    env?.userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const maxTouchPoints =
    env?.maxTouchPoints ??
    (typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);

  const isIosDevice =
    /iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && maxTouchPoints > 1);
  if (!isIosDevice) return false;

  const isSafari =
    /Safari/i.test(ua) &&
    !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|MicroMessenger|Weibo/i.test(ua);
  if (!isSafari) return false;

  const navStandalone =
    env?.standalone ??
    (typeof navigator !== 'undefined'
      ? Boolean(
          (navigator as Navigator & { standalone?: boolean }).standalone,
        )
      : false);

  const mediaStandalone =
    env?.matchMediaStandalone ??
    (typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(display-mode: standalone)').matches
      : false);

  return !(navStandalone || mediaStandalone);
}

export function registerPwaServiceWorker(): void {
  if (!import.meta.env.PROD) return;
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;
  if (isCapacitorNativePlatform()) return;

  const { protocol, hostname } = window.location;
  const isAllowedOrigin =
    protocol === 'https:' ||
    hostname === 'localhost' ||
    hostname === '127.0.0.1';
  if (!isAllowedOrigin) return;

  const register = () => {
    try {
      void navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .catch(() => {
          // Silently ignore registration errors (e.g., private browsing or restricted hosts)
        });
    } catch {
      // Silently ignore synchronous registration errors
    }
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}
