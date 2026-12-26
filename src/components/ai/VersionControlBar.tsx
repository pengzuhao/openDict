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
      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200/90 bg-stone-50/90 px-3 py-2 dark:border-slate-700/80 dark:bg-slate-800/60 ${className}`}
    >
      {/* Left: Origin badge + version selector */}
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {activeEntry ? (
          activeEntry.origin === 'curated' ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-amber-300/80 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-300">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              精选示范缓存
            </span>
          ) : (
            <span className="inline-flex max-w-[180px] items-center gap-1 truncate rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-[#1E3A5F] dark:border-blue-800/70 dark:bg-blue-950/50 dark:text-blue-300">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{activeEntry.providerLabel || 'AI 已缓存'}</span>
            </span>
          )
        ) : (
          <span className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2 py-0.5 text-xs font-medium text-stone-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            未缓存
          </span>
        )}

        {versions.length > 0 && activeEntry && (
          <div className="inline-flex items-center gap-1">
            <History className="h-3.5 w-3.5 shrink-0 text-stone-400 dark:text-slate-400" />
            <select
              aria-label="选择缓存版本"
              data-testid="select-ai-version"
              value={activeEntry.id}
              onChange={(e) => onSelectVersion(e.target.value)}
              disabled={isGenerating}
              className="min-h-[38px] max-w-[175px] rounded-lg border border-stone-200 bg-white px-2 py-1 text-base font-medium text-stone-700 focus:border-[#1E3A5F] focus:outline-none sm:text-xs dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              {versions.map((ver) => {
                const tag = ver.origin === 'curated' ? '示范' : 'AI';
                const lockMark = ver.isLocked ? ' [锁]' : '';
                const timeText = formatShortTime(ver.createdAt);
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
      <div className="flex flex-wrap items-center gap-2">
        {activeEntry && (
          <button
            type="button"
            data-testid="btn-ai-lock"
            onClick={() => onToggleLock(activeEntry.id)}
            disabled={isGenerating}
            title={isLocked ? '点击解除版本锁定' : '锁定当前版本，防止误点重新生成覆盖记忆锚点'}
            className={`inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
              isLocked
                ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-600/70 dark:bg-amber-950/60 dark:text-amber-200'
                : 'border-stone-200 bg-white text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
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
          className={`inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold transition-colors ${
            isLocked
              ? 'cursor-not-allowed border border-stone-200 bg-stone-100 text-stone-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-500'
              : 'bg-[#1E3A5F] text-white hover:bg-[#162d4a] active:bg-[#102238] disabled:opacity-60 dark:bg-blue-700 dark:hover:bg-blue-600'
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
