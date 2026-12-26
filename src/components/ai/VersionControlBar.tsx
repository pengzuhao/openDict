import { Lock, LockOpen, RefreshCw, Sparkles, History } from 'lucide-react';
import type { AiCacheEntry } from '../../types';

export interface VersionControlBarProps {
  versions: AiCacheEntry<unknown>[];
  activeEntry?: AiCacheEntry<unknown>;
  isGenerating: boolean;
  onSelectVersion: (id: string) => void;
  onToggleLock: (id: string) => void;
  onGenerate: () => void;
  generateLabel?: string;
  regenerateLabel?: string;
  className?: string;
}

function formatShortTime(iso: string): string {
  try {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const mins = String(date.getMinutes()).padStart(2, '0');
    return `${month}-${day} ${hours}:${mins}`;
  } catch {
    return '';
  }
}

export function VersionControlBar({
  versions,
  activeEntry,
  isGenerating,
  onSelectVersion,
  onToggleLock,
  onGenerate,
  generateLabel = 'AI 生成',
  regenerateLabel = '重新生成',
  className = '',
}: VersionControlBarProps) {
  const isLocked = Boolean(activeEntry?.isLocked);
  const hasEntry = Boolean(activeEntry);

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 ${className}`}
    >
      {/* Left: Origin badge + version selector */}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {activeEntry ? (
          activeEntry.origin === 'curated' ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300/80 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-300">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>精选示范缓存</span>
            </span>
          ) : (
            <span className="inline-flex max-w-[160px] items-center gap-1 truncate rounded-md border border-[var(--border-hairline)] bg-[var(--brand-soft)] px-2 py-0.5 text-xs font-medium text-[var(--brand-ink)]">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{activeEntry.providerLabel || 'AI 已缓存'}</span>
            </span>
          )
        ) : (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)]">
            未缓存
          </span>
        )}

        {versions.length > 0 && activeEntry && (
          <div className="inline-flex min-w-0 items-center gap-1">
            <History className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]" />
            <select
              aria-label="选择缓存版本"
              data-testid="select-ai-version"
              value={activeEntry.id}
              onChange={(e) => onSelectVersion(e.target.value)}
              disabled={isGenerating}
              className="min-h-[38px] min-w-0 max-w-[170px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-1 text-[13px] font-medium text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
            >
              {versions.map((ver) => {
                const isCurated = ver.origin === 'curated';
                const tag = isCurated ? '示范' : 'AI';
                const lockMark = ver.isLocked ? ' · 锁' : '';
                const timeText = isCurated ? '' : formatShortTime(ver.createdAt);
                return (
                  <option key={ver.id} value={ver.id}>
                    {`v${ver.version} · ${tag}${lockMark}${timeText ? ` (${timeText})` : ''}`}
                  </option>
                );
              })}
            </select>
          </div>
        )}
      </div>

      {/* Right: Lock toggle + Generate / Regenerate */}
      <div className="flex flex-wrap items-center gap-1.5">
        {activeEntry && (
          <button
            type="button"
            data-testid="btn-ai-lock"
            onClick={() => onToggleLock(activeEntry.id)}
            disabled={isGenerating}
            title={isLocked ? '点击解除版本锁定' : '锁定当前版本，防止误点重新生成覆盖记忆锚点'}
            className={`inline-flex min-h-[40px] touch-manipulation items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
              isLocked
                ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-600/70 dark:bg-amber-950/60 dark:text-amber-200'
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            {isLocked ? (
              <>
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>已锁定</span>
              </>
            ) : (
              <>
                <LockOpen className="h-3.5 w-3.5 shrink-0" />
                <span>锁定版本</span>
              </>
            )}
          </button>
        )}

        <button
          type="button"
          data-testid="btn-ai-generate"
          onClick={onGenerate}
          disabled={isGenerating || isLocked}
          title={
            isLocked
              ? '当前版本已锁定，请先点击「已锁定」解锁后再重新生成'
              : hasEntry
                ? '保留旧版本并生成新版本'
                : '调用已配置的 AI 模型生成内容并缓存到本地'
          }
          className={`inline-flex min-h-[40px] touch-manipulation items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
            isLocked
              ? 'cursor-not-allowed border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-muted)]'
              : 'bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-hover)] disabled:opacity-60'
          }`}
        >
          <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${isGenerating ? 'animate-spin' : ''}`} />
          <span>{isGenerating ? '生成中...' : hasEntry ? regenerateLabel : generateLabel}</span>
        </button>
      </div>

      {isLocked && (
        <p className="w-full text-[11px] text-amber-800/90 dark:text-amber-300/90">
          版本已锁定，记忆锚点受保护；如需重新生成，请先解除锁定。
        </p>
      )}
    </div>
  );
}
