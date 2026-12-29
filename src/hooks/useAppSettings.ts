import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  isLocalConfigDevEnv,
  persistSettingsToLocalFile,
} from '../core/localConfigSync';
import { DEFAULT_SETTINGS, getSettings, saveSettings } from '../db';
import type { AccentType, AppSettings, LayoutMode, ThemeMode } from '../types';

const LAYOUT_MODE_EXPLICIT_KEY = 'opendict-layout-mode-explicit';

function getViewportDefaultLayoutMode(): LayoutMode {
  if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
    return 'wide';
  }
  return 'mobile';
}

function hasExplicitLayoutMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(LAYOUT_MODE_EXPLICIT_KEY) === '1';
  } catch {
    return false;
  }
}

function markExplicitLayoutMode(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAYOUT_MODE_EXPLICIT_KEY, '1');
  } catch {
    // Ignore storage access errors in restricted WebViews
  }
}

function resolveEffectiveDark(theme: ThemeMode): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  try {
    window.localStorage.setItem('opendict-theme', theme);
  } catch {
    // Ignore storage access errors in restricted WebViews
  }
  const isDark = resolveEffectiveDark(theme);
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);

  const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.content = isDark ? '#111315' : '#f7f5f0';
  }
}

export interface UseAppSettingsResult {
  settings: AppSettings;
  isLoaded: boolean;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  toggleAccent: () => Promise<void>;
  cycleTheme: () => Promise<void>;
  setLayoutMode: (mode: LayoutMode) => Promise<void>;
}

export function useAppSettings(): UseAppSettingsResult {
  const liveSettings = useLiveQuery(() => getSettings(), []);
  const isLoaded = liveSettings !== undefined;
  const baseSettings = liveSettings ?? DEFAULT_SETTINGS;
  const [explicitLayout, setExplicitLayout] = useState<boolean>(() => hasExplicitLayoutMode());
  const [viewportDefaultLayout, setViewportDefaultLayout] = useState<LayoutMode>(() =>
    getViewportDefaultLayoutMode(),
  );

  useEffect(() => {
    if (explicitLayout || typeof window === 'undefined') return;
    const onResize = () => {
      setViewportDefaultLayout(getViewportDefaultLayoutMode());
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [explicitLayout]);

  const settings: AppSettings = explicitLayout
    ? baseSettings
    : { ...baseSettings, layoutMode: viewportDefaultLayout };

  useEffect(() => {
    applyThemeToDocument(settings.theme);

    if (settings.theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) {
      return;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyThemeToDocument('system');
    mediaQuery.addEventListener('change', onChange);
    return () => mediaQuery.removeEventListener('change', onChange);
  }, [settings.theme]);

  const updateSettings = useCallback(async (patch: Partial<AppSettings>) => {
    const { key: _ignored, ...rest } = patch;
    void _ignored;
    if ('layoutMode' in rest && rest.layoutMode) {
      markExplicitLayoutMode();
      setExplicitLayout(true);
    }
    const saved = await saveSettings(rest);
    if (
      isLocalConfigDevEnv() &&
      ('ai' in rest ||
        'cloudSync' in rest ||
        'issuedInvites' in rest ||
        'inviteRevocation' in rest)
    ) {
      const writeRes = await persistSettingsToLocalFile(saved);
      if (typeof window !== 'undefined' && writeRes.ok) {
        window.dispatchEvent(
          new CustomEvent('opendict-local-config-updated', { detail: writeRes }),
        );
      }
    }
  }, []);

  const toggleAccent = useCallback(async () => {
    const nextAccent: AccentType = settings.accent === 'uk' ? 'us' : 'uk';
    await saveSettings({ accent: nextAccent });
  }, [settings.accent]);

  const cycleTheme = useCallback(async () => {
    const order: ThemeMode[] = ['light', 'dark', 'system'];
    const currentIndex = order.indexOf(settings.theme);
    const nextTheme = order[(currentIndex + 1) % order.length];
    await saveSettings({ theme: nextTheme });
  }, [settings.theme]);

  const setLayoutMode = useCallback(async (mode: LayoutMode) => {
    markExplicitLayoutMode();
    setExplicitLayout(true);
    await saveSettings({ layoutMode: mode });
  }, []);

  return {
    settings,
    isLoaded,
    updateSettings,
    toggleAccent,
    cycleTheme,
    setLayoutMode,
  };
}
