import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  BookOpen,
  ChevronRight,
  Lightbulb,
  Settings,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { db, getSettings } from '../../db';
import { playWordAudio } from '../../core/audio';
import { AiClientError } from '../../core/aiClient';
import { normalizePosToken } from '../../core/posParser';
import {
  generateWordAnalysis,
  generateWordParaphrase,
  setActiveAiVersion,
  toggleAiVersionLock,
} from '../../core/aiCacheService';
import type {
  AiCacheEntry,
  ParaphraseItem,
  WordAnalysisPayload,
  WordDerivative,
  WordEntry,
  WordParaphrasePayload,
} from '../../types';
import { PosBadge } from '../word/PosBadge';
import { VersionControlBar } from './VersionControlBar';

type AiSubTab = 'analysis' | 'paraphrase';

interface ErrorBannerState {
  message: string;
  hint?: string;
}

function renderPosChip(rawPos: string, size: 'xs' | 'sm' = 'xs') {
  const normalized = normalizePosToken(rawPos);
  if (normalized) {
    return <PosBadge pos={normalized} size={size} />;
  }
  return (
    <span className="inline-flex shrink-0 items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--ink-secondary)]">
      {rawPos}
    </span>
  );
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function extractErrorState(err: unknown): ErrorBannerState {
  if (err instanceof AiClientError) {
    return { message: err.message, hint: err.hint };
  }
  if (err instanceof Error) {
    return {
      message: err.message || 'AI 请求失败，请检查模型配置或网络状态。',
      hint: '请前往「设置」检查 API Endpoint、模型名称与密钥配置。',
    };
  }
  return {
    message: 'AI 请求出现未知错误。',
    hint: '请稍后重试或检查设置中的 AI 配置。',
  };
}

export function WordAiPanel({
  word,
  onNavigateSettings,
  onSelectDerivative,
}: {
  word: WordEntry;
  onNavigateSettings?: () => void;
  onSelectDerivative?: (derivative: WordDerivative) => void;
}) {
  const [activeTab, setActiveTab] = useState<AiSubTab>('analysis');
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorState, setErrorState] = useState<ErrorBannerState | null>(null);
  const [playingTerm, setPlayingTerm] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Abort any in-flight AI request and clear stale errors when switching words, tabs, or unmounting
  useEffect(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsGenerating(false);
    setErrorState(null);

    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [word.id, activeTab]);

  const analysisVersions =
    useLiveQuery(async () => {
      const list = await db.aiCache
        .where('[type+targetKey]')
        .equals(['word_analysis', word.id])
        .toArray();
      return (list as AiCacheEntry<WordAnalysisPayload>[]).sort(
        (a, b) => b.version - a.version,
      );
    }, [word.id]) ?? [];

  const paraphraseVersions =
    useLiveQuery(async () => {
      const list = await db.aiCache
        .where('[type+targetKey]')
        .equals(['word_paraphrase', word.id])
        .toArray();
      return (list as AiCacheEntry<WordParaphrasePayload>[]).sort(
        (a, b) => b.version - a.version,
      );
    }, [word.id]) ?? [];

  const activeAnalysis = useMemo(
    () => analysisVersions.find((v) => v.isActive) ?? analysisVersions[0],
    [analysisVersions],
  );
  const activeParaphrase = useMemo(
    () => paraphraseVersions.find((v) => v.isActive) ?? paraphraseVersions[0],
    [paraphraseVersions],
  );

  const currentVersions = activeTab === 'analysis' ? analysisVersions : paraphraseVersions;
  const currentEntry = activeTab === 'analysis' ? activeAnalysis : activeParaphrase;

  const groupedParaphrases = useMemo(() => {
    const items = activeParaphrase?.payload.advancedParaphrases ?? [];
    const groups = new Map<string, ParaphraseItem[]>();
    for (const item of items) {
      const key = (item.pos || activeParaphrase?.payload.pos || word.pos[0] || '通用').trim();
      const existing = groups.get(key);
      if (existing) {
        existing.push(item);
      } else {
        groups.set(key, [item]);
      }
    }
    return Array.from(groups.entries());
  }, [activeParaphrase, word.pos]);

  const handleSelectVersion = async (id: string) => {
    setErrorState(null);
    try {
      await setActiveAiVersion(id);
    } catch (err) {
      setErrorState(extractErrorState(err));
    }
  };

  const handleToggleLock = async (id: string) => {
    setErrorState(null);
    try {
      await toggleAiVersionLock(id);
    } catch (err) {
      setErrorState(extractErrorState(err));
    }
  };

  const handleGenerate = async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setErrorState(null);
    setIsGenerating(true);
    try {
      const settings = await getSettings();
      const hasExisting = Boolean(currentEntry);
      if (activeTab === 'analysis') {
        await generateWordAnalysis(word, settings.ai, {
          force: hasExisting,
          signal: controller.signal,
        });
      } else {
        await generateWordParaphrase(word, settings.ai, {
          force: hasExisting,
          signal: controller.signal,
        });
      }
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        return;
      }
      setErrorState(extractErrorState(err));
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsGenerating(false);
      }
    }
  };

  const handlePlayTerm = async (term: string) => {
    setPlayingTerm(term);
    try {
      const settings = await getSettings();
      await playWordAudio(term, settings.accent);
    } finally {
      setPlayingTerm((prev) => (prev === term ? null : prev));
    }
  };

  return (
    <section
      aria-label="AI 词根解析与高分平替"
      className="min-w-0 space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 shadow-xs"
    >
      {/* Segmented sub-tabs */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1">
        <button
          type="button"
          data-testid="tab-word-analysis"
          onClick={() => setActiveTab('analysis')}
          className={`inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-all ${
            activeTab === 'analysis'
              ? 'bg-[var(--bg-card)] text-[var(--brand-ink)] shadow-xs'
              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <BookOpen className="h-4 w-4 shrink-0" />
          <span>AI 深度解析</span>
        </button>

        <button
          type="button"
          data-testid="tab-word-paraphrase"
          onClick={() => setActiveTab('paraphrase')}
          className={`inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-all ${
            activeTab === 'paraphrase'
              ? 'bg-[var(--bg-card)] text-[var(--brand-ink)] shadow-xs'
              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <ArrowRightLeft className="h-4 w-4 shrink-0" />
          <span>同词性高分平替</span>
        </button>
      </div>

      {/* Version control bar */}
      <VersionControlBar
        versions={currentVersions}
        activeEntry={currentEntry}
        isGenerating={isGenerating}
        onSelectVersion={handleSelectVersion}
        onToggleLock={handleToggleLock}
        onGenerate={handleGenerate}
      />

      {/* Honest inline error banner (never clears existing cached content) */}
      {errorState && (
        <div
          role="alert"
          data-testid="ai-error-banner"
          className="rounded-xl border border-rose-200 bg-rose-50/90 p-3 text-xs text-rose-900 dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-semibold break-words">{errorState.message}</p>
              {errorState.hint && (
                <p className="text-rose-800/90 break-words dark:text-rose-300/90">
                  {errorState.hint}
                </p>
              )}
              {onNavigateSettings && (
                <button
                  type="button"
                  onClick={onNavigateSettings}
                  className="mt-1.5 inline-flex min-h-[36px] touch-manipulation items-center gap-1.5 rounded-lg border border-rose-300 bg-[var(--bg-card)] px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:text-rose-200 dark:hover:bg-rose-950/60"
                >
                  <Settings className="h-3.5 w-3.5 shrink-0" />
                  <span>前往设置配置 AI</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Content body */}
      {activeTab === 'analysis' ? (
        activeAnalysis ? (
          <div className="space-y-3 text-sm text-[var(--ink-primary)]">
            {/* Etymology / Roots & Affixes */}
            {activeAnalysis.payload.etymology && (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
                <h4 className="mb-1 text-xs font-semibold tracking-wide text-[var(--ink-muted)] uppercase">
                  词根词缀拆解
                </h4>
                <p className="leading-relaxed break-words">{activeAnalysis.payload.etymology}</p>
              </div>
            )}

            {/* POS Usage Warning */}
            {activeAnalysis.payload.usageWarning && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300/80 bg-amber-50/80 p-3 text-xs leading-relaxed text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                <div className="min-w-0 flex-1">
                  <span className="font-semibold">易错词性与搭配警示：</span>
                  <span className="break-words">{activeAnalysis.payload.usageWarning}</span>
                </div>
              </div>
            )}

            {/* POS-aligned reference summary */}
            {word.posMeanings.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold tracking-wide text-[var(--ink-muted)] uppercase">
                  按词性核心对齐
                </h4>
                <div className="space-y-1.5">
                  {word.posMeanings.map((pm, idx) => (
                    <div
                      key={`${pm.pos}-${idx}`}
                      className="flex flex-wrap items-baseline gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs"
                    >
                      <PosBadge pos={pm.pos} size="xs" />
                      <span className="font-medium text-[var(--ink-primary)]">
                        {pm.meaning}
                      </span>
                      {pm.pattern && (
                        <span className="rounded bg-[var(--bg-card)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--brand-ink)] break-words ring-1 ring-[var(--border-hairline)]">
                          {pm.pattern}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Memory tip */}
            {activeAnalysis.payload.memoryTip && (
              <div className="flex items-start gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-xs leading-relaxed">
                <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-ink)]" />
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-[var(--ink-primary)]">
                    记忆锚点：
                  </span>
                  <span className="text-[var(--ink-secondary)] break-words">
                    {activeAnalysis.payload.memoryTip}
                  </span>
                </div>
              </div>
            )}

            {/* Word family derivatives */}
            {activeAnalysis.payload.derivatives.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold tracking-wide text-[var(--ink-muted)] uppercase">
                  词形派生家族
                </h4>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {activeAnalysis.payload.derivatives.map((item, idx) => {
                    const clickable = Boolean(onSelectDerivative);
                    return (
                      <div
                        key={`${item.word}-${idx}`}
                        className={`flex min-h-[44px] min-w-0 items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 py-2 transition-colors ${
                          clickable ? 'hover:border-[var(--brand-primary)]/60 hover:bg-[var(--bg-card)]' : ''
                        }`}
                      >
                        <div
                          className={`min-w-0 flex-1 ${
                            clickable ? 'cursor-pointer touch-manipulation' : ''
                          }`}
                          {...(clickable
                            ? {
                                role: 'button' as const,
                                tabIndex: 0,
                                onClick: () => onSelectDerivative?.(item),
                                onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    onSelectDerivative?.(item);
                                  }
                                },
                              }
                            : {})}
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-[var(--ink-primary)] break-words">
                              {item.word}
                            </span>
                            {renderPosChip(String(item.pos), 'xs')}
                            {clickable && (
                              <ChevronRight
                                className="h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)]"
                                aria-hidden="true"
                              />
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-[var(--ink-secondary)] break-words">
                            {item.meaning}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handlePlayTerm(item.word);
                          }}
                          aria-label={`播放 ${item.word} 发音`}
                          className="inline-flex h-10 w-10 shrink-0 touch-manipulation items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--brand-ink)]"
                        >
                          <Volume2
                            className={`h-4 w-4 ${playingTerm === item.word ? 'text-[var(--brand-ink)]' : ''}`}
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Collocations */}
            {activeAnalysis.payload.collocations.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold tracking-wide text-[var(--ink-muted)] uppercase">
                  雅思高频搭配
                </h4>
                <div className="space-y-1.5">
                  {activeAnalysis.payload.collocations.map((col, idx) => (
                    <div
                      key={`${col.phrase}-${idx}`}
                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="font-semibold text-[var(--brand-ink)] break-words">
                          {col.phrase}
                        </span>
                        <span className="text-[var(--ink-secondary)]">{col.meaning}</span>
                      </div>
                      {col.example && (
                        <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-muted)] italic break-words">
                          {col.example}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* IELTS context / writing tip */}
            {activeAnalysis.payload.ieltsContext && (
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--brand-soft)] p-3 text-xs leading-relaxed text-[var(--ink-primary)]">
                <span className="font-semibold text-[var(--brand-ink)]">
                  雅思写作 / 阅读实战提示：
                </span>
                <span className="break-words">{activeAnalysis.payload.ieltsContext}</span>
              </div>
            )}
          </div>
        ) : (
          <EmptyAiPlaceholder
            title={`暂无「${word.word}」的 AI 深度解析缓存`}
            description="点击上方「AI 生成」获取词根词缀、词形派生、高频搭配与雅思写作要点，生成后将永久缓存于本地。"
            onNavigateSettings={onNavigateSettings}
          />
        )
      ) : activeParaphrase ? (
        <div className="space-y-3 text-sm text-[var(--ink-primary)]">
          {/* Basic Synonyms */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold tracking-wide text-[var(--ink-muted)] uppercase">
                基础表达（Band 5.5–6.5）
              </h4>
              {activeParaphrase.payload.pos && (
                <div className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-muted)]">
                  <span>同词性：</span>
                  {renderPosChip(String(activeParaphrase.payload.pos), 'xs')}
                </div>
              )}
            </div>
            {activeParaphrase.payload.basicSynonyms.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {activeParaphrase.payload.basicSynonyms.map((syn, idx) => (
                  <span
                    key={`${syn}-${idx}`}
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-1 text-xs font-medium text-[var(--ink-secondary)]"
                  >
                    {syn}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--ink-muted)]">暂无基础词对照</p>
            )}
          </div>

          {/* Advanced Band 7-8+ Paraphrases grouped by POS */}
          {groupedParaphrases.length > 0 && (
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold tracking-wide text-[var(--ink-muted)] uppercase">
                雅思高分平替（Band 7.0–8.5+）
              </h4>
              {groupedParaphrases.map(([posKey, items]) => (
                <div key={posKey} className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    {renderPosChip(posKey, 'xs')}
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      同词性可直接替换
                    </span>
                  </div>
                  <div className="space-y-2">
                    {items.map((item, idx) => (
                      <div
                        key={`${item.word}-${idx}`}
                        className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-[var(--brand-ink)] break-words">
                                {item.word}
                              </span>
                              {item.band && (
                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800/70">
                                  {item.band}
                                </span>
                              )}
                              <span className="text-xs text-[var(--ink-secondary)]">
                                {item.meaning}
                              </span>
                            </div>
                            {item.nuance && (
                              <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-secondary)] break-words">
                                <span className="font-medium text-[var(--ink-primary)]">
                                  语境辨析：
                                </span>
                                {item.nuance}
                              </p>
                            )}
                            {item.example && (
                              <p className="mt-1 text-xs leading-relaxed text-[var(--ink-muted)] italic break-words">
                                “{item.example}”
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handlePlayTerm(item.word)}
                            aria-label={`播放 ${item.word} 发音`}
                            className="inline-flex h-10 w-10 shrink-0 touch-manipulation items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--brand-ink)]"
                          >
                            <Volume2
                              className={`h-4 w-4 ${playingTerm === item.word ? 'text-[var(--brand-ink)]' : ''}`}
                            />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Writing Upgrade Comparison */}
          {activeParaphrase.payload.writingUpgrade && (
            <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
              <h4 className="text-xs font-semibold tracking-wide text-[var(--ink-muted)] uppercase">
                写作表达升级对比
              </h4>
              <div className="space-y-1.5 text-xs leading-relaxed">
                <div className="rounded-lg bg-[var(--bg-card)] p-2.5 text-[var(--ink-secondary)] ring-1 ring-[var(--border-hairline)]">
                  <span className="mr-1.5 inline-block rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-secondary)]">
                    Band 6
                  </span>
                  <span className="break-words">
                    {activeParaphrase.payload.writingUpgrade.basicSentence}
                  </span>
                </div>
                <div className="rounded-lg bg-emerald-50/60 p-2.5 text-[var(--ink-primary)] ring-1 ring-emerald-200/90 dark:bg-emerald-950/30 dark:ring-emerald-800/60">
                  <span className="mr-1.5 inline-block rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-900/80 dark:text-emerald-200">
                    Band 8+
                  </span>
                  <span className="break-words">
                    {activeParaphrase.payload.writingUpgrade.band8Sentence}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <EmptyAiPlaceholder
          title={`暂无「${word.word}」的同词性平替缓存`}
          description="点击上方「AI 生成」获取同词性基础表达与 Band 7–8+ 雅思阅读/写作高分替换词。"
          onNavigateSettings={onNavigateSettings}
        />
      )}
    </section>
  );
}

function EmptyAiPlaceholder({
  title,
  description,
  onNavigateSettings,
}: {
  title: string;
  description: string;
  onNavigateSettings?: () => void;
}) {
  return (
    <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 text-center">
      <Sparkles className="mx-auto mb-2 h-5 w-5 text-[var(--ink-muted)]" />
      <p className="text-xs font-semibold text-[var(--ink-primary)]">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[var(--ink-muted)]">
        {description}
      </p>
      {onNavigateSettings && (
        <button
          type="button"
          onClick={onNavigateSettings}
          className="mt-3 inline-flex min-h-[40px] touch-manipulation items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
        >
          <Settings className="h-3.5 w-3.5" />
          <span>查看或配置 BYOK AI 模型</span>
        </button>
      )}
    </div>
  );
}
