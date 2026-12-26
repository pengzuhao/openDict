import { Globe, ShieldCheck, ShieldOff, Sparkles } from 'lucide-react';
import type { AdminPipelineConfig } from '../../types';

export interface AdminPipelineSwitchProps {
  config: AdminPipelineConfig;
  onChange: (patch: Partial<AdminPipelineConfig>) => Promise<void> | void;
  disabled?: boolean;
}

export function AdminPipelineSwitch({
  config,
  onChange,
  disabled = false,
}: AdminPipelineSwitchProps) {
  const isEnabled = Boolean(config.enabled);

  return (
    <section
      aria-label="后台检索与多源验证开关"
      className={`rounded-2xl border p-4 shadow-xs transition-colors ${
        isEnabled
          ? 'border-emerald-300/90 bg-emerald-50/50 dark:border-emerald-800/70 dark:bg-emerald-950/25'
          : 'border-stone-200/90 bg-white dark:border-slate-700/80 dark:bg-[#1B1F23]'
      }`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-stone-900 dark:text-slate-100">
              启用 GitHub 词库检索与多事实源交叉验证
            </h2>
            <span
              data-testid="admin-pipeline-status-badge"
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                isEnabled
                  ? 'border-emerald-300 bg-emerald-100/80 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-200'
                  : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/50 dark:text-amber-200'
              }`}
            >
              {isEnabled ? (
                <>
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>自动检索已开启</span>
                </>
              ) : (
                <>
                  <ShieldOff className="h-3.5 w-3.5 shrink-0" />
                  <span>自动检索已关闭 · 零外部请求</span>
                </>
              )}
            </span>
          </div>

          <p className="text-xs leading-relaxed text-stone-600 dark:text-slate-400">
            {isEnabled
              ? '已解锁第 1 步 GitHub 开源词库检索与第 2 步 Free Dictionary / Wiktionary / Datamuse 三源交叉验证。开关状态自动持久化保存，刷新页面后保持开启。'
              : '默认关闭。关闭状态下系统将严格拦截所有 GitHub 与外部词典网络请求（零外部请求），你仍可在本地手动新建、编辑并发布 9 项标准属性词条。'}
          </p>
        </div>

        {/* Accessible 44px+ switch control */}
        <button
          type="button"
          role="switch"
          aria-checked={isEnabled}
          aria-label="启用 GitHub 词库检索与多事实源交叉验证"
          data-testid="toggle-admin-pipeline"
          disabled={disabled}
          onClick={() => void onChange({ enabled: !isEnabled })}
          className={`inline-flex min-h-[44px] shrink-0 touch-manipulation items-center gap-2.5 self-start rounded-xl border px-3.5 py-2 text-xs font-semibold transition-all disabled:opacity-50 sm:self-center ${
            isEnabled
              ? 'border-emerald-500 bg-emerald-600 text-white hover:bg-emerald-700 dark:border-emerald-500 dark:bg-emerald-600'
              : 'border-stone-300 bg-stone-100 text-stone-800 hover:bg-stone-200 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200'
          }`}
        >
          <span
            aria-hidden="true"
            className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
              isEnabled ? 'bg-white/30' : 'bg-stone-300 dark:bg-slate-600'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                isEnabled ? 'translate-x-4.5' : 'translate-x-0.5'
              }`}
            />
          </span>
          <span>{isEnabled ? '已开启' : '已关闭'}</span>
        </button>
      </div>

      {/* Pipeline capability strip */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-stone-200/70 pt-2.5 text-[11px] dark:border-slate-700/70">
        <div className="flex flex-wrap items-center gap-2 text-stone-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <Globe className="h-3.5 w-3.5 shrink-0" />
            <span>数据源：GitHub Search · Free Dictionary · Wiktionary · Datamuse</span>
          </span>
        </div>

        <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 text-stone-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={Boolean(config.autoEnrichWithAi)}
            disabled={disabled}
            onChange={(e) => void onChange({ autoEnrichWithAi: e.target.checked })}
            className="h-4 w-4 rounded border-stone-300 text-[#1E3A5F]"
          />
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#1E3A5F] dark:text-blue-400" />
          <span>验证后自动尝试 AI 补全缺失属性</span>
        </label>
      </div>
    </section>
  );
}
