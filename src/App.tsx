import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, ArrowUpCircle, Loader2, RotateCw, ShieldOff, X } from 'lucide-react';
import { AppShell } from './components/layout/AppShell';
import { UnlockInviteModal } from './components/settings/EncryptedInviteModal';
import {
  checkForAppUpdate,
  dismissUpdateVersion,
  formatVersionBadge,
  isUpdateVersionDismissed,
  recordUpdateCheckTimestamp,
  shouldAutoCheckUpdate,
  type AppUpdateCheckResult,
} from './core/appUpdate';
import { warmUpAudio } from './core/audio';
import { checkInviteRevoked, revokeActiveInviteGrant } from './core/inviteRevocation';
import {
  applyEmbeddedLocalConfigOnBoot,
  isLocalConfigDevEnv,
  syncLocalConfigOnBoot,
} from './core/localConfigSync';
import {
  DEFAULT_PACK_ID,
  fetchPacksManifest,
  hydrateCorePackBackground,
  readCachedPacksManifest,
  toFriendlyNetworkError,
  type HydrateCorePackProgress,
} from './core/packManager';
import { isCapacitorNativePlatform } from './core/pwa';
import {
  extractEncryptedHashPayload,
  type EncryptedShareBundle,
} from './core/shareConfigCrypto';
import { buildChapterSummaries } from './core/srs';
import {
  db,
  DEFAULT_AI_FALLBACK_CONFIG,
  DEFAULT_CLOUD_SYNC_CONFIG,
  ensureSeedData,
} from './db';
import { useAppSettings } from './hooks/useAppSettings';
import { useCloudAutoSync } from './hooks/useCloudAutoSync';
import { AdminPublishPage } from './pages/AdminPublishPage';
import { ChaptersPage } from './pages/ChaptersPage';
import { SettingsPage } from './pages/SettingsPage';
import { StudioPage } from './pages/StudioPage';
import { TodayStudyPage } from './pages/TodayStudyPage';
import { WordbookPage } from './pages/WordbookPage';
import type {
  ActivePackScope,
  AppSettings,
  AppTab,
  InstalledPackRecord,
  PackId,
  StoryMode,
  VocabPacksManifest,
  WordEntry,
} from './types';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || '界面渲染遇到未预期异常',
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error captured in state for user-visible recovery UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--ink-primary)]">
          <div className="w-full max-w-md rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-6 text-center shadow-sm">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="text-base font-bold">OpenDict 遇到意外错误</h1>
            <p className="mt-2 break-words text-xs leading-relaxed text-[var(--ink-secondary)]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white"
            >
              <RotateCw className="h-4 w-4" />
              重新加载应用
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function BootSkeleton() {
  return (
    <div
      className="flex min-h-[100dvh] flex-col items-center justify-center bg-[var(--bg-canvas)] px-6"
      data-testid="app-boot-skeleton"
    >
      <div className="w-full max-w-sm space-y-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--brand-primary)] font-oxford text-base font-bold text-white">
            O
          </div>
          <div className="space-y-1.5">
            <div className="h-3.5 w-28 animate-pulse rounded bg-[var(--bg-subtle)]" />
            <div className="h-2.5 w-40 animate-pulse rounded bg-[var(--bg-subtle)]" />
          </div>
        </div>
        <div className="h-52 w-full animate-pulse rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)]" />
        <p className="text-center text-xs text-[var(--ink-muted)]">
          正在准备本地雅思词库...
        </p>
      </div>
    </div>
  );
}

function OpenDictApp() {
  const { settings, updateSettings, toggleAccent, cycleTheme, setLayoutMode } =
    useAppSettings();

  const [bootState, setBootState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [bootError, setBootError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<AppTab>('today');
  const [studyChapter, setStudyChapter] = useState<number | null>(null);
  const [studyPackId, setStudyPackId] = useState<PackId | 'custom' | null>(null);
  const [studioChapter, setStudioChapter] = useState<number | undefined>(1);
  const [studioSubTab, setStudioSubTab] = useState<'story' | 'plan' | undefined>('story');
  const [studioStoryMode, setStudioStoryMode] = useState<StoryMode | undefined>(
    'chapter_story',
  );
  const [studioPackId, setStudioPackId] = useState<PackId | 'custom'>(DEFAULT_PACK_ID);
  const [pendingInvitePayload, setPendingInvitePayload] = useState<string | null>(null);
  const [inviteRevokedNotice, setInviteRevokedNotice] = useState<string | null>(null);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateCheckError, setUpdateCheckError] = useState<string | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);

  // Vocabulary pack manifest & background core hydration state (seeded from localStorage for offline titles)
  const [packsManifest, setPacksManifest] = useState<VocabPacksManifest | null>(() =>
    readCachedPacksManifest(),
  );
  const [manifestLoading, setManifestLoading] = useState(false);
  const [manifestError, setManifestError] = useState<string | null>(null);
  const [hydrateState, setHydrateState] = useState<'idle' | 'hydrating' | 'done' | 'error'>(
    'idle',
  );
  const [hydrateProgress, setHydrateProgress] = useState<HydrateCorePackProgress | null>(
    null,
  );
  const [hydrateError, setHydrateError] = useState<string | null>(null);
  const [hydrateBannerDismissed, setHydrateBannerDismissed] = useState(false);
  const hydrateAbortRef = useRef<AbortController | null>(null);

  const activePackId: ActivePackScope = settings.activePackId ?? DEFAULT_PACK_ID;
  const packBaseUrl = settings.packBaseUrl;

  const localRevokedIds = useMemo(
    () =>
      (settings.issuedInvites ?? [])
        .filter((item) => item.status === 'revoked')
        .map((item) => item.inviteId),
    [settings.issuedInvites],
  );
  const localRevokedIdsKey = useMemo(() => localRevokedIds.join(','), [localRevokedIds]);
  const activeGrantId = settings.activeInviteGrant?.inviteId ?? '';
  const activeGrantRevocationUrl = settings.activeInviteGrant?.revocationUrl ?? '';

  const cloudSync = useCloudAutoSync({
    settings,
    bootReady: bootState === 'ready',
    paused: Boolean(pendingInvitePayload),
  });

  useEffect(() => {
    const consumeEncryptedHash = () => {
      const payload = extractEncryptedHashPayload(window.location.hash);
      if (payload) {
        window.history.replaceState(
          null,
          '',
          window.location.pathname + window.location.search,
        );
        setPendingInvitePayload(payload);
      }
    };

    consumeEncryptedHash();
    window.addEventListener('hashchange', consumeEncryptedHash);
    return () => window.removeEventListener('hashchange', consumeEncryptedHash);
  }, []);

  const handleCheckForUpdate = useCallback(async (options?: { silent?: boolean }) => {
    const silent = Boolean(options?.silent);
    if (!silent) {
      setCheckingUpdate(true);
      setUpdateCheckError(null);
    }
    try {
      const result = await checkForAppUpdate();
      recordUpdateCheckTimestamp();
      setUpdateInfo(result);
      if (result.hasUpdate) {
        if (!silent) {
          setUpdateBannerDismissed(false);
        } else {
          setUpdateBannerDismissed(isUpdateVersionDismissed(result.latestVersion));
        }
      }
    } catch (err) {
      if (!silent) {
        setUpdateCheckError(
          err instanceof Error ? err.message : '检查更新失败，请稍后重试。',
        );
      }
    } finally {
      if (!silent) {
        setCheckingUpdate(false);
      }
    }
  }, []);

  // Gentle 24h auto-check on native Android/iOS app startup (silent offline; zero traffic on web boot)
  useEffect(() => {
    if (bootState !== 'ready') return;
    if (!isCapacitorNativePlatform()) return;
    if (!shouldAutoCheckUpdate()) return;
    void handleCheckForUpdate({ silent: true });
  }, [bootState, handleCheckForUpdate]);

  // Boot-time revocation check for devices activated via a revocable invite grant
  useEffect(() => {
    if (bootState !== 'ready' || !activeGrantId) return;

    const controller = new AbortController();
    const revokedIdsSnapshot = localRevokedIdsKey ? localRevokedIdsKey.split(',') : [];

    void (async () => {
      const result = await checkInviteRevoked(
        activeGrantId,
        activeGrantRevocationUrl || undefined,
        revokedIdsSnapshot,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (result.revoked) {
        await revokeActiveInviteGrant();
        if (!controller.signal.aborted) {
          setInviteRevokedNotice(
            '当前设备使用的共享 AI 授权已被签发者吊销，已自动清除共享密钥，可在「设置管理」重新配置。',
          );
        }
      }
    })();

    return () => controller.abort();
  }, [bootState, activeGrantId, activeGrantRevocationUrl, localRevokedIdsKey]);

  const handleApplyShareBundle = useCallback(
    async (bundle: EncryptedShareBundle) => {
      const patch: Partial<AppSettings> = {
        ai: {
          ...bundle.ai,
          fallback: bundle.ai.fallback
            ? { ...DEFAULT_AI_FALLBACK_CONFIG, ...bundle.ai.fallback }
            : { ...DEFAULT_AI_FALLBACK_CONFIG, enabled: false },
        },
        activeInviteGrant: bundle.inviteId
          ? {
              inviteId: bundle.inviteId,
              ...(bundle.label ? { label: bundle.label } : {}),
              activatedAt: new Date().toISOString(),
              ...(bundle.revocationUrl ? { revocationUrl: bundle.revocationUrl } : {}),
            }
          : null,
      };
      if (bundle.cloudSync) {
        patch.cloudSync = {
          ...DEFAULT_CLOUD_SYNC_CONFIG,
          ...bundle.cloudSync,
          lastSyncError: undefined,
        };
      }
      setInviteRevokedNotice(null);
      await updateSettings(patch);
    },
    [updateSettings],
  );

  const initializeDatabase = useCallback(async () => {
    setBootState('loading');
    setBootError(null);
    try {
      await ensureSeedData();
      try {
        await applyEmbeddedLocalConfigOnBoot();
      } catch {
        // Embedded local config hydration is best-effort and must never block app boot
      }
      if (isLocalConfigDevEnv()) {
        try {
          await syncLocalConfigOnBoot();
        } catch {
          // Local file sync is best-effort and must never block app boot
        }
      }
      setBootState('ready');
    } catch (err) {
      setBootError(
        err instanceof Error
          ? err.message
          : '无法初始化本地 IndexedDB 存储，请确认浏览器未禁用本地存储或隐私模式限制。',
      );
      setBootState('error');
    }
  }, []);

  useEffect(() => {
    warmUpAudio();
    void initializeDatabase();
  }, [initializeDatabase]);

  const allWords = useLiveQuery<WordEntry[]>(
    async () => (bootState === 'ready' ? db.words.toArray() : []),
    [bootState],
  );

  const installedPacksLive = useLiveQuery<InstalledPackRecord[]>(
    async () => (bootState === 'ready' ? db.installedPacks.toArray() : []),
    [bootState],
  );

  const words = allWords ?? [];
  const installedPacks = installedPacksLive ?? [];

  const runPackManifestAndHydration = useCallback(
    async (options?: { forceHydrateBanner?: boolean }) => {
      hydrateAbortRef.current?.abort();
      const controller = new AbortController();
      hydrateAbortRef.current = controller;

      setManifestLoading(true);
      setManifestError(null);
      if (options?.forceHydrateBanner) {
        setHydrateBannerDismissed(false);
        setHydrateError(null);
      }

      try {
        const fetchedManifest = await fetchPacksManifest({
          baseUrl: packBaseUrl,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setPacksManifest(fetchedManifest);
        setManifestLoading(false);

        const coreEntry = fetchedManifest.packs.find((p) => p.packId === DEFAULT_PACK_ID);
        if (!coreEntry || coreEntry.shards.length === 0) return;

        const existingCore = await db.installedPacks.get(DEFAULT_PACK_ID);
        if (controller.signal.aborted) return;

        const alreadyComplete =
          existingCore &&
          existingCore.status === 'installed' &&
          existingCore.version === coreEntry.version &&
          existingCore.installedShards.length >= coreEntry.shards.length;

        if (alreadyComplete) {
          setHydrateState('done');
          setHydrateError(null);
          return;
        }

        const totalWords =
          coreEntry.shards.reduce((acc, s) => acc + (s.count || 0), 0) ||
          coreEntry.uniqueNewWords;
        setHydrateState('hydrating');
        setHydrateError(null);
        setHydrateProgress({
          loadedShards: existingCore?.installedShards.length ?? 0,
          totalShards: coreEntry.shards.length,
          loadedWords: existingCore?.loadedWords ?? 0,
          totalWords,
        });

        const result = await hydrateCorePackBackground({
          manifest: fetchedManifest,
          baseUrl: packBaseUrl,
          signal: controller.signal,
          onProgress: (progress) => {
            if (!controller.signal.aborted) {
              setHydrateProgress(progress);
            }
          },
        });

        if (controller.signal.aborted) return;
        if (result.errors.length > 0 && result.loadedShards < result.totalShards) {
          setHydrateState('error');
          setHydrateError(
            `核心词库后台补齐未完成（已保留前 5 章精校词条）：${result.errors[0]}`,
          );
        } else {
          setHydrateState('done');
          setHydrateError(null);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = toFriendlyNetworkError(
          err,
          '当前处于离线状态，暂无法获取扩展词库列表；已下载词库仍可正常学习。',
        );
        setManifestLoading(false);
        setManifestError(msg);
        // Check if `ielts-core` is already hydrated locally — if so, degrade silently without flashing a red error banner
        try {
          const [existingCore, coreWordCount] = await Promise.all([
            db.installedPacks.get(DEFAULT_PACK_ID),
            db.words.where('packId').equals(DEFAULT_PACK_ID).count(),
          ]);
          const isOfflineComplete =
            existingCore?.status === 'installed' || coreWordCount >= 3900;
          if (isOfflineComplete) {
            setHydrateState('done');
            setHydrateError(null);
            return;
          }
        } catch {
          // Fall through to error banner if DB check itself fails
        }
        setHydrateState('error');
        setHydrateError(msg);
      }
    },
    [packBaseUrl],
  );

  // Trigger non-blocking manifest fetch + background core hydration once Ch.1–5 are ready
  useEffect(() => {
    if (bootState !== 'ready') return;
    void runPackManifestAndHydration();
    return () => {
      hydrateAbortRef.current?.abort();
    };
  }, [bootState, runPackManifestAndHydration]);

  const refreshManifestOnly = useCallback(async () => {
    setManifestLoading(true);
    setManifestError(null);
    try {
      const fetchedManifest = await fetchPacksManifest({ baseUrl: packBaseUrl });
      setPacksManifest(fetchedManifest);
    } catch (err) {
      const msg = toFriendlyNetworkError(
        err,
        '当前处于离线状态，暂无法刷新扩展词库列表，请联网后重试。',
      );
      setManifestError(msg);
    } finally {
      setManifestLoading(false);
    }
  }, [packBaseUrl]);

  const coreManifestEntry = useMemo(
    () => packsManifest?.packs.find((p) => p.packId === DEFAULT_PACK_ID) ?? null,
    [packsManifest],
  );
  const coreBuiltinCount = coreManifestEntry?.builtinIncludedWords ?? 100;
  const coreDisplayTotal =
    coreManifestEntry?.totalCoveredWords ??
    (hydrateProgress ? hydrateProgress.totalWords + coreBuiltinCount : 4000);

  const effectiveStudyPackId: PackId | 'custom' =
    studyPackId ?? (activePackId !== 'all' ? activePackId : DEFAULT_PACK_ID);

  const studyPackChapterMeta = useMemo(() => {
    if (!packsManifest || effectiveStudyPackId === 'custom') return undefined;
    return packsManifest.packs.find((p) => p.packId === effectiveStudyPackId)?.chapters;
  }, [packsManifest, effectiveStudyPackId]);

  const { remainingInActiveChapter, wordbookPendingCount } = useMemo(() => {
    const scopedForBadge = words.filter(
      (w) => (w.packId ?? DEFAULT_PACK_ID) === effectiveStudyPackId,
    );
    const summaries = buildChapterSummaries(scopedForBadge, {
      packId: effectiveStudyPackId === 'custom' ? undefined : effectiveStudyPackId,
      chapterMeta: studyPackChapterMeta,
    });
    const activeSummary =
      (studyChapter !== null
        ? summaries.find((c) => c.chapter === studyChapter)
        : summaries.find((c) => !c.isCompleted)) ?? null;
    const remaining = activeSummary ? activeSummary.newCount : 0;

    let pendingWordbook = 0;
    for (const w of words) {
      if (
        w.inWordbook &&
        (w.bookStatus === 'new' || w.bookStatus === 'forgot' || w.bookStatus === 'fuzzy')
      ) {
        pendingWordbook += 1;
      }
    }
    return {
      remainingInActiveChapter: remaining,
      wordbookPendingCount: pendingWordbook,
    };
  }, [words, studyChapter, effectiveStudyPackId, studyPackChapterMeta]);

  const handleChangeActivePack = useCallback(
    (nextPackId: ActivePackScope) => {
      void updateSettings({ activePackId: nextPackId });
      setStudyPackId(null);
      setStudyChapter(null);
    },
    [updateSettings],
  );

  const handleOpenChapterStory = useCallback(
    (
      chapter: number,
      mode: StoryMode = 'chapter_story',
      packId?: PackId | 'custom',
    ) => {
      const resolvedPack: PackId | 'custom' =
        packId ?? (activePackId !== 'all' ? activePackId : DEFAULT_PACK_ID);
      setStudioPackId(resolvedPack);
      setStudioChapter(chapter);
      setStudioStoryMode(mode);
      setStudioSubTab('story');
      setActiveTab('studio');
    },
    [activePackId],
  );

  // Scroll to top when switching top-level tabs so page headers (e.g. AdminPublishPage) are never clipped under sticky header
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [activeTab]);

  const handleOpenCheckPlan = useCallback(() => {
    setStudioSubTab('plan');
    setActiveTab('studio');
  }, []);

  const handleStartChapterStudy = useCallback(
    (chapter: number, packId?: PackId | 'custom') => {
      setStudyChapter(chapter);
      setStudyPackId(
        packId ?? (activePackId !== 'all' ? activePackId : DEFAULT_PACK_ID),
      );
      setActiveTab('today');
    },
    [activePackId],
  );

  if (bootState === 'loading') {
    return <BootSkeleton />;
  }

  if (bootState === 'error') {
    return (
      <div
        className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg-canvas)] p-6"
        data-testid="app-boot-error"
      >
        <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-[var(--bg-card)] p-6 text-center shadow-sm dark:border-rose-800/80">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-300">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h1 className="text-base font-bold text-[var(--ink-primary)]">
            本地词库初始化失败
          </h1>
          <p className="mt-2 break-words text-xs leading-relaxed text-[var(--ink-secondary)]">
            {bootError}
          </p>
          <button
            type="button"
            onClick={() => void initializeDatabase()}
            className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
          >
            <RotateCw className="h-4 w-4" />
            重试初始化
          </button>
        </div>
      </div>
    );
  }

  const headerCloudSyncStatus =
    settings.cloudSync?.enabled && settings.cloudSync?.token?.trim()
      ? cloudSync.syncStatus
      : 'off';

  return (
    <AppShell
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      onOpenAdmin={() => setActiveTab('admin')}
      dueCount={remainingInActiveChapter}
      wordbookAlertCount={wordbookPendingCount}
      accent={settings.accent}
      onToggleAccent={() => void toggleAccent()}
      theme={settings.theme}
      onCycleTheme={() => void cycleTheme()}
      layoutMode={settings.layoutMode}
      onChangeLayoutMode={(mode) => void setLayoutMode(mode)}
      cloudSyncStatus={headerCloudSyncStatus}
      onTriggerCloudSync={() => void cloudSync.triggerManualSync()}
    >
      {hydrateState === 'hydrating' && hydrateProgress && !hydrateBannerDismissed && (
        <div
          role="status"
          data-testid="core-hydrate-banner"
          className="mb-3 rounded-2xl border border-blue-200 bg-[var(--brand-soft)] px-3.5 py-2.5 text-xs text-[var(--brand-ink)] shadow-xs dark:border-blue-800/70"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              <span className="truncate font-semibold">
                正在准备雅思核心词库{' '}
                {Math.min(
                  hydrateProgress.loadedWords + coreBuiltinCount,
                  coreDisplayTotal,
                ).toLocaleString()}{' '}
                / {coreDisplayTotal.toLocaleString()} 词…
              </span>
            </div>
            <button
              type="button"
              onClick={() => setHydrateBannerDismissed(true)}
              aria-label="收起核心词库准备进度"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg opacity-75 hover:bg-[var(--bg-card)]/60 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-card)]/70">
            <div
              className="h-full rounded-full bg-[var(--brand-primary)] transition-all duration-300"
              style={{
                width: `${Math.min(
                  100,
                  Math.max(
                    5,
                    Math.round(
                      (hydrateProgress.loadedShards /
                        Math.max(1, hydrateProgress.totalShards)) *
                        100,
                    ),
                  ),
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {hydrateState === 'error' && hydrateError && (
        <div
          role="alert"
          data-testid="core-hydrate-error-banner"
          className="mb-3 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 shadow-xs dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="break-words font-medium leading-relaxed">{hydrateError}</p>
            <button
              type="button"
              data-testid="btn-retry-core-hydrate"
              onClick={() => void runPackManifestAndHydration({ forceHydrateBanner: true })}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 text-[11px] font-semibold text-white hover:bg-rose-700"
            >
              <RotateCw className="h-3.5 w-3.5" />
              重试
            </button>
          </div>
          <button
            type="button"
            onClick={() => setHydrateError(null)}
            aria-label="关闭核心词库错误提示"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-rose-600 hover:bg-rose-100 dark:text-rose-300 dark:hover:bg-rose-950/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {updateInfo?.hasUpdate && !updateBannerDismissed && activeTab !== 'settings' && (
        <div
          role="status"
          data-testid="app-update-banner"
          className="mb-3 flex items-center justify-between gap-2.5 rounded-2xl border border-amber-300 bg-amber-50/90 px-3.5 py-2.5 text-xs text-amber-950 shadow-xs dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-100"
        >
          <div className="flex min-w-0 items-center gap-2">
            <ArrowUpCircle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="truncate font-semibold">
              发现新版本 {formatVersionBadge(updateInfo.latestVersion)}，可手动下载更新
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              data-testid="btn-banner-goto-update"
              onClick={() => setActiveTab('settings')}
              className="inline-flex min-h-[34px] touch-manipulation items-center justify-center rounded-lg bg-[var(--brand-primary)] px-2.5 text-[11px] font-semibold text-white hover:bg-[var(--brand-hover)]"
            >
              前往更新
            </button>
            <button
              type="button"
              aria-label="关闭更新提示"
              onClick={() => {
                dismissUpdateVersion(updateInfo.latestVersion);
                setUpdateBannerDismissed(true);
              }}
              className="inline-flex h-8 w-8 touch-manipulation items-center justify-center rounded-lg text-amber-800 hover:bg-amber-100 dark:text-amber-200 dark:hover:bg-amber-900/50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {inviteRevokedNotice && (
        <div
          role="alert"
          data-testid="invite-revoked-banner"
          className="mb-3 flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 shadow-xs dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <ShieldOff className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="leading-relaxed font-medium break-words">{inviteRevokedNotice}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="btn-revoked-goto-settings"
                onClick={() => {
                  setActiveTab('settings');
                  setInviteRevokedNotice(null);
                }}
                className="inline-flex min-h-[36px] touch-manipulation items-center justify-center rounded-lg bg-rose-600 px-3 text-[11px] font-semibold text-white transition-colors hover:bg-rose-700"
              >
                前往设置管理
              </button>
              <button
                type="button"
                data-testid="btn-dismiss-revoked-banner"
                onClick={() => setInviteRevokedNotice(null)}
                className="inline-flex min-h-[36px] touch-manipulation items-center justify-center rounded-lg border border-rose-300 bg-[var(--bg-card)] px-3 text-[11px] font-semibold text-rose-800 transition-colors hover:bg-rose-100 dark:border-rose-700 dark:text-rose-200 dark:hover:bg-rose-950/70"
              >
                知道了
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setInviteRevokedNotice(null)}
            aria-label="关闭吊销提示"
            className="inline-flex h-8 w-8 shrink-0 touch-manipulation items-center justify-center rounded-lg text-rose-600 hover:bg-rose-100 dark:text-rose-300 dark:hover:bg-rose-950/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {activeTab === 'today' && (
        <TodayStudyPage
          words={words}
          settings={settings}
          layoutMode={settings.layoutMode}
          activePackId={activePackId}
          studyPackId={studyPackId}
          packChapterMeta={studyPackChapterMeta}
          selectedChapter={studyChapter}
          onSelectChapter={setStudyChapter}
          onOpenChapterStory={handleOpenChapterStory}
          onOpenWordbook={() => setActiveTab('wordbook')}
          onNavigateSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'chapters' && (
        <ChaptersPage
          words={words}
          settings={settings}
          manifest={packsManifest}
          manifestLoading={manifestLoading}
          manifestError={manifestError}
          installedPacks={installedPacks}
          activePackId={activePackId}
          onChangeActivePack={handleChangeActivePack}
          onRefreshPacks={() => refreshManifestOnly()}
          onStartChapterStudy={handleStartChapterStudy}
          onOpenChapterStory={handleOpenChapterStory}
          onNavigateSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'wordbook' && (
        <WordbookPage
          words={words}
          settings={settings}
          layoutMode={settings.layoutMode}
          onGoTodayStudy={() => setActiveTab('today')}
          onNavigateCheckPlan={handleOpenCheckPlan}
          onOpenChapterStory={handleOpenChapterStory}
          onNavigateSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'studio' && (
        <StudioPage
          words={words}
          layoutMode={settings.layoutMode}
          initialChapter={studioChapter}
          initialPackId={studioPackId}
          initialSubTab={studioSubTab}
          initialStoryMode={studioStoryMode}
          packsManifest={packsManifest}
          defaultAccent={settings.accent}
          onNavigateSettings={() => setActiveTab('settings')}
          onStartChapterStudy={handleStartChapterStudy}
        />
      )}

      {activeTab === 'settings' && (
        <SettingsPage
          settings={settings}
          onUpdateSettings={updateSettings}
          onOpenAdmin={() => setActiveTab('admin')}
          storagePersisted={cloudSync.storagePersisted}
          cloudSyncStatus={cloudSync.syncStatus}
          onTriggerCloudSync={cloudSync.triggerManualSync}
          onTriggerCloudPull={cloudSync.triggerManualPull}
          updateInfo={updateInfo}
          checkingUpdate={checkingUpdate}
          updateCheckError={updateCheckError}
          onCheckUpdate={() => handleCheckForUpdate({ silent: false })}
          onImportInvitePayload={(payload) => setPendingInvitePayload(payload)}
        />
      )}

      {activeTab === 'admin' && (
        <AdminPublishPage
          settings={settings}
          words={words}
          onUpdateSettings={updateSettings}
          onBack={() => setActiveTab('settings')}
        />
      )}

      <UnlockInviteModal
        payload={pendingInvitePayload}
        localRevokedIds={localRevokedIds}
        onApplyShareBundle={handleApplyShareBundle}
        onPullCloudBackup={cloudSync.triggerManualPull}
        onDismiss={() => setPendingInvitePayload(null)}
      />
    </AppShell>
  );
}

export default function App() {
  return (
    <AppErrorBoundary>
      <OpenDictApp />
    </AppErrorBoundary>
  );
}
