import type { ReactNode } from 'react';
import {
  Bookmark,
  BookOpen,
  Cloud,
  CloudOff,
  Database,
  Layers,
  Monitor,
  Moon,
  RefreshCw,
  Settings,
  Smartphone,
  Sparkles,
  Sun,
  SunMoon,
} from 'lucide-react';
import type { AccentType, AppTab, LayoutMode, ThemeMode } from '../../types';
import { PwaInstallBanner } from './PwaInstallBanner';

const TAB_META: Array<{
  id: Exclude<AppTab, 'admin'>;
  label: string;
  pageTitle: string;
  icon: typeof BookOpen;
}> = [
  { id: 'today', label: '今日学习', pageTitle: '今日学习', icon: BookOpen },
  { id: 'chapters', label: '章节词库', pageTitle: '章节词库', icon: Layers },
  { id: 'wordbook', label: '生词本', pageTitle: '生词本', icon: Bookmark },
  { id: 'studio', label: '故事抽查', pageTitle: '故事抽查', icon: Sparkles },
  { id: 'settings', label: '设置管理', pageTitle: '设置管理', icon: Settings },
];

export interface AppShellProps {
  activeTab: AppTab;
  onSelectTab: (tab: AppTab) => void;
  onOpenAdmin?: () => void;
  dueCount: number;
  wordbookAlertCount: number;
  accent: AccentType;
  onToggleAccent: () => void;
  theme: ThemeMode;
  onCycleTheme: () => void;
  layoutMode: LayoutMode;
  onChangeLayoutMode: (mode: LayoutMode) => void;
  cloudSyncStatus?: 'off' | 'idle' | 'syncing' | 'synced' | 'error';
  onTriggerCloudSync?: () => void;
  children: ReactNode;
}

export function AppShell({
  activeTab,
  onSelectTab,
  onOpenAdmin,
  dueCount,
  wordbookAlertCount,
  accent,
  onToggleAccent,
  theme,
  onCycleTheme,
  layoutMode,
  onChangeLayoutMode,
  cloudSyncStatus,
  onTriggerCloudSync,
  children,
}: AppShellProps) {
  const pageTitle =
    activeTab === 'admin'
      ? '后台发布'
      : (TAB_META.find((t) => t.id === activeTab)?.pageTitle ?? TAB_META[0].pageTitle);
  const isMobileFrame = layoutMode === 'mobile';

  const containerWidthClass = isMobileFrame
    ? 'w-full md:max-w-[480px] md:mx-auto'
    : 'w-full max-w-5xl mx-auto';

  const frameBorderClass = isMobileFrame
    ? 'md:border-x md:border-[var(--border-hairline)] md:bg-[var(--bg-canvas)] md:shadow-[0_0_40px_rgba(28,25,23,0.06)] dark:md:shadow-[0_0_40px_rgba(0,0,0,0.35)]'
    : '';

  const themeLabel =
    theme === 'light' ? '浅色纸感' : theme === 'dark' ? '深色护眼' : '跟随系统';

  return (
    <div className="min-h-[100dvh] w-full max-w-full overflow-x-clip bg-[var(--bg-canvas)] text-[var(--ink-primary)] md:bg-[#EFECE4] dark:md:bg-[#0B0D0F]">
      <div
        className={`flex min-h-[100dvh] flex-col ${containerWidthClass} ${frameBorderClass} bg-[var(--bg-canvas)]`}
      >
        {/* Sticky Compact Top Header */}
        <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/92 backdrop-blur-md safe-top">
          <div className="flex min-h-[54px] items-center justify-between gap-2 px-3 sm:px-4">
            {/* Left: Minimal Brand + Page Title */}
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--brand-primary)] font-oxford text-sm font-bold text-white shadow-xs">
                O
              </span>
              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <h1 className="whitespace-nowrap text-[15px] font-semibold tracking-tight text-[var(--ink-primary)]">
                    {pageTitle}
                  </h1>
                  {!isMobileFrame && (
                    <span className="hidden text-[11px] font-medium text-[var(--ink-muted)] sm:inline">
                      OpenDict
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Right: Accent Pill + Theme Toggle + Subtle Admin Button + Desktop Viewport Switch */}
            <div className="flex shrink-0 items-center gap-1">
              {/* UK / US Accent Toggle */}
              <button
                type="button"
                onClick={onToggleAccent}
                aria-label={`切换默认口音，当前${accent === 'uk' ? '英音 UK' : '美音 US'}`}
                data-testid="header-accent-toggle"
                className="inline-flex min-h-[40px] items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 text-[11px] font-semibold"
              >
                <span
                  className={`rounded-md px-2 py-1.5 leading-none transition-colors ${
                    accent === 'uk'
                      ? 'bg-[var(--brand-primary)] text-white'
                      : 'text-[var(--ink-muted)]'
                  }`}
                >
                  UK
                </span>
                <span
                  className={`rounded-md px-2 py-1.5 leading-none transition-colors ${
                    accent === 'us'
                      ? 'bg-[var(--brand-primary)] text-white'
                      : 'text-[var(--ink-muted)]'
                  }`}
                >
                  US
                </span>
              </button>

              {/* Compact Cloud Sync Status Button (shown ONLY when cloud sync is enabled) */}
              {cloudSyncStatus && cloudSyncStatus !== 'off' && (
                <button
                  type="button"
                  onClick={() => onTriggerCloudSync?.()}
                  disabled={cloudSyncStatus === 'syncing'}
                  title={
                    cloudSyncStatus === 'syncing'
                      ? '云同步进行中...'
                      : cloudSyncStatus === 'synced'
                        ? '云同步已完成（点击立即双向同步）'
                        : cloudSyncStatus === 'error'
                          ? '云同步异常（点击重试）'
                          : '云同步已开启（点击立即双向同步）'
                  }
                  aria-label="云同步"
                  data-testid="header-cloud-sync-btn"
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                    cloudSyncStatus === 'synced'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300'
                      : cloudSyncStatus === 'error'
                        ? 'border-rose-300 bg-rose-50 text-rose-600 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300'
                        : cloudSyncStatus === 'syncing'
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {cloudSyncStatus === 'syncing' ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : cloudSyncStatus === 'error' ? (
                    <CloudOff className="h-3.5 w-3.5" />
                  ) : (
                    <Cloud className="h-3.5 w-3.5" />
                  )}
                </button>
              )}

              {/* Theme Toggle */}
              <button
                type="button"
                onClick={onCycleTheme}
                title={`主题：${themeLabel}（点击切换）`}
                aria-label={`切换主题，当前${themeLabel}`}
                data-testid="header-theme-toggle"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]"
              >
                {theme === 'light' ? (
                  <Sun className="h-4 w-4" />
                ) : theme === 'dark' ? (
                  <Moon className="h-4 w-4" />
                ) : (
                  <SunMoon className="h-4 w-4" />
                )}
              </button>

              {/* Subtle Admin Publisher Console Icon Button */}
              {onOpenAdmin && (
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  title="后台词库发布台"
                  aria-label="进入后台词库发布台"
                  data-testid="header-admin-btn"
                  className={`flex h-10 w-10 items-center justify-center rounded-lg border transition-colors ${
                    activeTab === 'admin'
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Database className="h-4 w-4" />
                </button>
              )}

              {/* Desktop Mobile-Preview vs Wide-Workbench Switch */}
              <div
                className="hidden min-h-[40px] items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] p-0.5 md:inline-flex"
                data-testid="header-layout-toggle"
              >
                <button
                  type="button"
                  onClick={() => onChangeLayoutMode('mobile')}
                  aria-pressed={isMobileFrame}
                  aria-label="手机视图"
                  title="手机视图"
                  data-testid="layout-btn-mobile"
                  className={`inline-flex h-9 items-center justify-center gap-1 rounded-md text-[11px] font-medium transition-colors ${
                    isMobileFrame ? 'w-8' : 'px-2'
                  } ${
                    isMobileFrame
                      ? 'bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Smartphone className="h-3.5 w-3.5 shrink-0" />
                  <span className={isMobileFrame ? 'sr-only' : ''}>手机</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLayoutMode('wide')}
                  aria-pressed={!isMobileFrame}
                  aria-label="宽屏视图"
                  title="宽屏视图"
                  data-testid="layout-btn-wide"
                  className={`inline-flex h-9 items-center justify-center gap-1 rounded-md text-[11px] font-medium transition-colors ${
                    isMobileFrame ? 'w-8' : 'px-2'
                  } ${
                    !isMobileFrame
                      ? 'bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  <Monitor className="h-3.5 w-3.5 shrink-0" />
                  <span className={isMobileFrame ? 'sr-only' : ''}>宽屏</span>
                </button>
              </div>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex min-w-0 flex-1 flex-col px-3.5 pt-3 pb-[calc(72px+env(safe-area-inset-bottom,0px))] sm:px-4">
          <PwaInstallBanner />
          {children}
        </main>

        {/* Fixed Bottom 5-Tab Navigation Bar */}
        <nav
          aria-label="主导航"
          data-testid="bottom-nav"
          className={`fixed right-0 bottom-0 left-0 z-30 border-t border-[var(--border-hairline)] bg-[var(--bg-card)]/96 backdrop-blur-md safe-bottom ${
            isMobileFrame
              ? 'md:left-1/2 md:right-auto md:w-full md:max-w-[480px] md:-translate-x-1/2 md:border-x'
              : 'md:left-1/2 md:right-auto md:w-full md:max-w-5xl md:-translate-x-1/2'
          }`}
        >
          <div className="grid min-h-[60px] grid-cols-5 items-stretch">
            {TAB_META.map((tab) => {
              const Icon = tab.icon;
              const isActive =
                activeTab === tab.id || (activeTab === 'admin' && tab.id === 'settings');
              const badgeCount =
                tab.id === 'today'
                  ? dueCount
                  : tab.id === 'wordbook'
                    ? wordbookAlertCount
                    : 0;

              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onSelectTab(tab.id)}
                  aria-current={isActive ? 'page' : undefined}
                  data-testid={`nav-tab-${tab.id}`}
                  className={`relative flex min-h-[56px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 transition-colors ${
                    isActive
                      ? 'text-[var(--brand-primary-text)]'
                      : 'text-[var(--ink-muted)] hover:text-[var(--ink-secondary)]'
                  }`}
                >
                  {isActive && (
                    <span className="absolute top-0 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-full bg-[var(--brand-primary-text)]" />
                  )}
                  <span className="relative flex items-center justify-center">
                    <Icon
                      className={`h-5 w-5 ${isActive ? 'stroke-[2.25]' : 'stroke-[1.75]'}`}
                    />
                    {badgeCount > 0 && (
                      <span
                        data-testid={`nav-badge-${tab.id}`}
                        className={`absolute -top-1.5 -right-3 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none text-white ${
                          tab.id === 'wordbook' ? 'bg-rose-600' : 'bg-amber-600'
                        }`}
                      >
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                  </span>
                  <span
                    className={`truncate text-[11px] leading-tight ${
                      isActive ? 'font-semibold' : 'font-medium'
                    }`}
                  >
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
