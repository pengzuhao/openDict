import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRightLeft,
  BookOpen,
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
    <span className="inline-flex shrink-0 items-center rounded-md border border-stone-200 bg-stone-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-stone-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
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
}: {
  word: WordEntry;
  onNavigateSettings?: () => void;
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
      className="min-w-0 space-y-3 rounded-2xl border border-stone-200/90 bg-white p-3.5 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]"
    >
      {/* Segmented sub-tabs */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-stone-100 p-1 dark:bg-slate-800/80">
        <button
          type="button"
          data-testid="tab-word-analysis"
          onClick={() => setActiveTab('analysis')}
          className={`inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-all ${
            activeTab === 'analysis'
              ? 'bg-white text-[#1E3A5F] shadow-xs dark:bg-slate-900 dark:text-blue-300'
              : 'text-stone-600 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-200'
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
              ? 'bg-white text-[#1E3A5F] shadow-xs dark:bg-slate-900 dark:text-blue-300'
              : 'text-stone-600 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-200'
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
                  className="mt-1.5 inline-flex min-h-[36px] touch-manipulation items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:bg-slate-900 dark:text-rose-200"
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
          <div className="space-y-3 text-sm text-stone-800 dark:text-slate-200">
            {/* Etymology / Roots & Affixes */}
            {activeAnalysis.payload.etymology && (
              <div className="rounded-xl border border-stone-200/80 bg-[#F7F5F0]/80 p-3 dark:border-slate-700/70 dark:bg-slate-800/50">
                <h4 className="mb-1 text-xs font-semibold tracking-wide text-stone-500 uppercase dark:text-slate-400">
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
                <h4 className="text-xs font-semibold tracking-wide text-stone-500 uppercase dark:text-slate-400">
                  按词性核心对齐
                </h4>
                <div className="space-y-1.5">
                  {word.posMeanings.map((pm, idx) => (
                    <div
                      key={`${pm.pos}-${idx}`}
                      className="flex flex-wrap items-baseline gap-2 rounded-lg border border-stone-200/70 bg-stone-50/70 px-2.5 py-2 text-xs dark:border-slate-700/60 dark:bg-slate-800/40"
                    >
                      <PosBadge pos={pm.pos} size="xs" />
                      <span className="font-medium text-stone-800 dark:text-slate-200">
                        {pm.meaning}
                      </span>
                      {pm.pattern && (
                        <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#1E3A5F] break-words ring-1 ring-stone-200 dark:bg-slate-900 dark:text-blue-300 dark:ring-slate-700">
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
              <div className="flex items-start gap-2 rounded-xl border border-stone-200/80 bg-white p-3 text-xs leading-relaxed dark:border-slate-700/70 dark:bg-slate-900/60">
                <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-[#1E3A5F] dark:text-blue-400" />
                <div className="min-w-0 flex-1">
                  <span className="font-semibold text-stone-900 dark:text-slate-100">
                    记忆锚点：
                  </span>
                  <span className="text-stone-700 break-words dark:text-slate-300">
                    {activeAnalysis.payload.memoryTip}
                  </span>
                </div>
              </div>
            )}

            {/* Word family derivatives */}
            {activeAnalysis.payload.derivatives.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold tracking-wide text-stone-500 uppercase dark:text-slate-400">
                  词形派生家族
                </h4>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {activeAnalysis.payload.derivatives.map((item, idx) => (
                    <div
                      key={`${item.word}-${idx}`}
                      className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-stone-200/80 bg-stone-50/70 px-2.5 py-2 dark:border-slate-700/70 dark:bg-slate-800/40"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-stone-900 break-words dark:text-slate-100">
                            {item.word}
                          </span>
                          {renderPosChip(String(item.pos), 'xs')}
                        </div>
                        <p className="mt-0.5 text-xs text-stone-600 break-words dark:text-slate-400">
                          {item.meaning}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handlePlayTerm(item.word)}
                        aria-label={`播放 ${item.word} 发音`}
                        className="inline-flex h-9 w-9 shrink-0 touch-manipulation items-center justify-center rounded-lg text-stone-500 hover:bg-stone-200/70 hover:text-[#1E3A5F] dark:text-slate-400 dark:hover:bg-slate-700"
                      >
                        <Volume2
                          className={`h-4 w-4 ${playingTerm === item.word ? 'text-[#1D4ED8]' : ''}`}
                        />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Collocations */}
            {activeAnalysis.payload.collocations.length > 0 && (
              <div className="space-y-1.5">
                <h4 className="text-xs font-semibold tracking-wide text-stone-500 uppercase dark:text-slate-400">
                  雅思高频搭配
                </h4>
                <div className="space-y-1.5">
                  {activeAnalysis.payload.collocations.map((col, idx) => (
                    <div
                      key={`${col.phrase}-${idx}`}
                      className="rounded-lg border border-stone-200/80 bg-stone-50/60 px-3 py-2 text-xs dark:border-slate-700/70 dark:bg-slate-800/40"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span className="font-semibold text-[#1E3A5F] break-words dark:text-blue-300">
                          {col.phrase}
                        </span>
                        <span className="text-stone-600 dark:text-slate-300">{col.meaning}</span>
                      </div>
                      {col.example && (
                        <p className="mt-1 text-[11px] leading-relaxed text-stone-500 italic break-words dark:text-slate-400">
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
              <div className="rounded-xl border border-blue-200/80 bg-blue-50/50 p-3 text-xs leading-relaxed text-stone-800 dark:border-blue-900/60 dark:bg-blue-950/30 dark:text-slate-200">
                <span className="font-semibold text-[#1E3A5F] dark:text-blue-300">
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
        <div className="space-y-3 text-sm text-stone-800 dark:text-slate-200">
          {/* Basic Synonyms */}
          <div className="rounded-xl border border-stone-200/80 bg-[#F7F5F0]/80 p-3 dark:border-slate-700/70 dark:bg-slate-800/50">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold tracking-wide text-stone-500 uppercase dark:text-slate-400">
                基础表达（Band 5.5–6.5）
              </h4>
              {activeParaphrase.payload.pos && (
                <div className="inline-flex items-center gap-1 text-[11px] text-stone-500 dark:text-slate-400">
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
                    className="rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-medium text-stone-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    {syn}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-stone-500 dark:text-slate-400">暂无基础词对照</p>
            )}
          </div>

          {/* Advanced Band 7-8+ Paraphrases grouped by POS */}
          {groupedParaphrases.length > 0 && (
            <div className="space-y-2.5">
              <h4 className="text-xs font-semibold tracking-wide text-stone-500 uppercase dark:text-slate-400">
                雅思高分平替（Band 7.0–8.5+）
              </h4>
              {groupedParaphrases.map(([posKey, items]) => (
                <div key={posKey} className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    {renderPosChip(posKey, 'xs')}
                    <span className="text-[11px] text-stone-500 dark:text-slate-400">
                      同词性可直接替换
                    </span>
                  </div>
                  <div className="space-y-2">
                    {items.map((item, idx) => (
                      <div
                        key={`${item.word}-${idx}`}
                        className="rounded-xl border border-stone-200/80 bg-white p-3 dark:border-slate-700/80 dark:bg-slate-900/60"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-[#1E3A5F] break-words dark:text-blue-300">
                                {item.word}
                              </span>
                              {item.band && (
                                <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800/70">
                                  {item.band}
                                </span>
                              )}
                              <span className="text-xs text-stone-700 dark:text-slate-300">
                                {item.meaning}
                              </span>
                            </div>
                            {item.nuance && (
                              <p className="mt-1.5 text-xs leading-relaxed text-stone-600 break-words dark:text-slate-400">
                                <span className="font-medium text-stone-700 dark:text-slate-300">
                                  语境辨析：
                                </span>
                                {item.nuance}
                              </p>
                            )}
                            {item.example && (
                              <p className="mt-1 text-xs leading-relaxed text-stone-500 italic break-words dark:text-slate-400">
                                “{item.example}”
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handlePlayTerm(item.word)}
                            aria-label={`播放 ${item.word} 发音`}
                            className="inline-flex h-9 w-9 shrink-0 touch-manipulation items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 hover:text-[#1E3A5F] dark:text-slate-400 dark:hover:bg-slate-800"
                          >
                            <Volume2
                              className={`h-4 w-4 ${playingTerm === item.word ? 'text-[#1D4ED8]' : ''}`}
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
            <div className="space-y-2 rounded-xl border border-stone-200/80 bg-stone-50/70 p-3 dark:border-slate-700/70 dark:bg-slate-800/40">
              <h4 className="text-xs font-semibold tracking-wide text-stone-500 uppercase dark:text-slate-400">
                写作表达升级对比
              </h4>
              <div className="space-y-1.5 text-xs leading-relaxed">
                <div className="rounded-lg bg-white p-2.5 text-stone-600 ring-1 ring-stone-200/80 dark:bg-slate-900/70 dark:text-slate-400 dark:ring-slate-700/70">
                  <span className="mr-1.5 inline-block rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold text-stone-600 dark:bg-slate-800 dark:text-slate-300">
                    Band 6
                  </span>
                  <span className="break-words">
                    {activeParaphrase.payload.writingUpgrade.basicSentence}
                  </span>
                </div>
                <div className="rounded-lg bg-emerald-50/60 p-2.5 text-stone-900 ring-1 ring-emerald-200/90 dark:bg-emerald-950/30 dark:text-slate-100 dark:ring-emerald-800/60">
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
    <div className="rounded-xl border border-dashed border-stone-300 bg-[#F7F5F0]/60 p-4 text-center dark:border-slate-700 dark:bg-slate-800/30">
      <Sparkles className="mx-auto mb-2 h-5 w-5 text-stone-400 dark:text-slate-500" />
      <p className="text-xs font-semibold text-stone-700 dark:text-slate-200">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-stone-500 dark:text-slate-400">
        {description}
      </p>
      {onNavigateSettings && (
        <button
          type="button"
          onClick={onNavigateSettings}
          className="mt-3 inline-flex min-h-[40px] touch-manipulation items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 text-xs font-medium text-stone-700 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
        >
          <Settings className="h-3.5 w-3.5" />
          <span>查看或配置 BYOK AI 模型</span>
        </button>
      )}
    </div>
  );
}
