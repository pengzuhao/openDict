import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { AppShell } from './components/layout/AppShell';
import { warmUpAudio } from './core/audio';
import { formatLocalDate } from './core/srs';
import { db, ensureSeedData } from './db';
import { useAppSettings } from './hooks/useAppSettings';
import { ChaptersPage } from './pages/ChaptersPage';
import { SettingsPage } from './pages/SettingsPage';
import { StudioPage } from './pages/StudioPage';
import {
  TodayStudyPage,
  type WordbookFocusSession,
} from './pages/TodayStudyPage';
import { WordbookPage } from './pages/WordbookPage';
import type { AppTab, WordEntry } from './types';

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
  const [focusSession, setFocusSession] = useState<WordbookFocusSession | null>(null);
  const [studioChapter, setStudioChapter] = useState<number | undefined>(1);
  const [studioSubTab, setStudioSubTab] = useState<
    'story' | 'dictation' | 'recall' | undefined
  >('story');

  const initializeDatabase = useCallback(async () => {
    setBootState('loading');
    setBootError(null);
    try {
      await ensureSeedData();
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

  const words = allWords ?? [];

  const { dueCount, wordbookAlertCount } = useMemo(() => {
    const today = formatLocalDate();
    let due = 0;
    let alert = 0;
    for (const w of words) {
      if (w.bookStatus !== 'new' && w.srs.dueDate <= today) {
        due += 1;
      }
      if (w.inWordbook && (w.bookStatus === 'forgot' || w.bookStatus === 'fuzzy')) {
        alert += 1;
      }
    }
    return { dueCount: due, wordbookAlertCount: alert };
  }, [words]);

  const handleOpenStudio = useCallback(
    (chapter: number, subTab: 'story' | 'dictation' | 'recall' = 'story') => {
      setStudioChapter(chapter);
      setStudioSubTab(subTab);
      setActiveTab('studio');
    },
    [],
  );

  const handleStartChapterStudy = useCallback((chapter: number) => {
    setFocusSession(null);
    setStudyChapter(chapter);
    setActiveTab('today');
  }, []);

  const handleStartWordbookSprint = useCallback((wordIds: string[], label: string) => {
    setFocusSession({
      key: `${Date.now()}-${wordIds.length}`,
      label,
      wordIds,
    });
    setActiveTab('today');
  }, []);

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

  return (
    <AppShell
      activeTab={activeTab}
      onSelectTab={setActiveTab}
      dueCount={dueCount}
      wordbookAlertCount={wordbookAlertCount}
      accent={settings.accent}
      onToggleAccent={() => void toggleAccent()}
      theme={settings.theme}
      onCycleTheme={() => void cycleTheme()}
      layoutMode={settings.layoutMode}
      onChangeLayoutMode={(mode) => void setLayoutMode(mode)}
    >
      {activeTab === 'today' && (
        <TodayStudyPage
          words={words}
          settings={settings}
          selectedChapter={studyChapter}
          onSelectChapter={setStudyChapter}
          focusSession={focusSession}
          onExitFocusSession={() => setFocusSession(null)}
          onOpenStudio={handleOpenStudio}
          onOpenWordbook={() => setActiveTab('wordbook')}
          onNavigateSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'chapters' && (
        <ChaptersPage
          words={words}
          settings={settings}
          onStartChapterStudy={handleStartChapterStudy}
          onOpenChapterStory={(ch) => handleOpenStudio(ch, 'story')}
          onNavigateSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'wordbook' && (
        <WordbookPage
          words={words}
          settings={settings}
          onStartWordbookSprint={handleStartWordbookSprint}
          onGoTodayStudy={() => {
            setFocusSession(null);
            setActiveTab('today');
          }}
          onOpenChapterStory={(ch) => handleOpenStudio(ch, 'story')}
          onNavigateSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'studio' && (
        <StudioPage
          words={words}
          initialChapter={studioChapter}
          initialSubTab={studioSubTab}
          defaultAccent={settings.accent}
          onNavigateSettings={() => setActiveTab('settings')}
        />
      )}

      {activeTab === 'settings' && (
        <SettingsPage
          settings={settings}
          onUpdateSettings={updateSettings}
        />
      )}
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
