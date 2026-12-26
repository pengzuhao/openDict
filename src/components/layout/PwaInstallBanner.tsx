import { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import {
  isIosSafariNotStandalone,
  PWA_DISMISSED_STORAGE_KEY,
} from '../../core/pwa';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

function readDismissedFlag(): boolean {
  try {
    return window.localStorage.getItem(PWA_DISMISSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function PwaInstallBanner() {
  const [dismissed, setDismissed] = useState<boolean>(() => readDismissedFlag());
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isIosTip] = useState<boolean>(() => isIosSafariNotStandalone());

  useEffect(() => {
    if (dismissed) return;

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setDismissed(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener(
        'beforeinstallprompt',
        handleBeforeInstallPrompt,
      );
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [dismissed]);

  if (dismissed || (!deferredPrompt && !isIosTip)) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    setDeferredPrompt(null);
    try {
      window.localStorage.setItem(PWA_DISMISSED_STORAGE_KEY, '1');
    } catch {
      // Ignore storage errors in restricted contexts
    }
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDismissed(true);
      }
    } catch {
      // Ignore user prompt cancellation errors
    } finally {
      setDeferredPrompt(null);
    }
  };

  return (
    <div
      role="region"
      aria-label="应用安装提示"
      data-testid="pwa-install-banner"
      className="mb-3 flex items-center justify-between gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--ink-secondary)] shadow-2xs"
    >
      <div className="flex min-w-0 items-center gap-2">
        {deferredPrompt ? (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--brand-soft)] text-[var(--brand-ink)]">
              <Download className="h-3.5 w-3.5" />
            </span>
            <p className="truncate text-[12px] text-[var(--ink-primary)]">
              添加到主屏幕，全屏离线背词更顺手
            </p>
          </>
        ) : (
          <>
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--brand-soft)] text-[var(--brand-ink)]">
              <Share className="h-3.5 w-3.5" />
            </span>
            <p className="leading-snug text-[12px] text-[var(--ink-primary)]">
              iPhone 可点 Safari 底部「分享」→「添加到主屏幕」，全屏离线使用
            </p>
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {deferredPrompt && (
          <button
            type="button"
            onClick={handleInstall}
            data-testid="pwa-install-action"
            className="inline-flex min-h-[30px] items-center rounded-lg bg-[var(--brand-primary)] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
          >
            安装到桌面
          </button>
        )}
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="关闭安装提示"
          data-testid="pwa-install-dismiss"
          className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
