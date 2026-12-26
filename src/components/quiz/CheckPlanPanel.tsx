import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  BookOpenCheck,
  CheckCircle2,
  ClipboardList,
  Eye,
  Headphones,
  HelpCircle,
  Play,
  RotateCcw,
  Settings,
  Sparkles,
  Volume2,
  XCircle,
} from 'lucide-react';
import { db, getSettings } from '../../db';
import { playWordAudio } from '../../core/audio';
import { AiClientError } from '../../core/aiClient';
import {
  getLearnedChapters,
  recordWordbookReview,
  toggleWordbookMembership,
} from '../../core/srs';
import {
  diffSpelling,
  getProgressiveHint,
  type SpellingCharDiff,
} from '../../core/clozeEngine';
import {
  buildDistractorMeanings,
  CHECK_QUESTION_TYPE_LABELS,
  generateCheckPlan,
  updateCheckPlanItemResult,
} from '../../core/checkPlanEngine';
import type {
  AccentType,
  AiCheckPlan,
  CheckPlanItem,
  CheckQuestionType,
  WordEntry,
} from '../../types';
import { PosBadge } from '../word/PosBadge';
import { DictationPanel } from './DictationPanel';
import { MeaningReviewPanel } from './MeaningReviewPanel';
import { ReverseRecallPanel } from './ReverseRecallPanel';

type PlanSubView = 'plan' | 'dictation' | 'meaning' | 'recall';

interface CheckPlanPanelProps {
  words: WordEntry[];
  initialChapter?: number;
  defaultAccent: AccentType;
  onNavigateSettings?: () => void;
}

const MODE_BADGE_STYLES: Record<CheckQuestionType, string> = {
  audio_spelling:
    'border-blue-200 bg-blue-50 text-[#1E3A5F] dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300',
  en_to_meaning:
    'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300',
  meaning_to_spelling:
    'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300',
};

const PRIORITY_STYLES: Record<CheckPlanItem['priority'], { label: string; className: string }> = {
  high: {
    label: '高优先',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800',
  },
  medium: {
    label: '中优先',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800',
  },
  normal: {
    label: '常规',
    className:
      'bg-stone-100 text-stone-600 border-stone-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
};

function getPrimaryMeaning(word: WordEntry): string {
  const first = word.posMeanings.find((m) => m.meaning.trim().length > 0);
  return first ? first.meaning.trim() : '暂无释义';
}

function buildStableOptions(target: WordEntry, allWords: WordEntry[]): string[] {
  const correct = getPrimaryMeaning(target);
  const distractors = buildDistractorMeanings(target, allWords, 3);
  const combined = [correct, ...distractors];
  let seed = 0;
  for (let i = 0; i < target.id.length; i++) {
    seed = (seed * 31 + target.id.charCodeAt(i)) >>> 0;
  }
  const result = [...combined];
  for (let i = result.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const tmp = result[i]!;
    result[i] = result[j]!;
    result[j] = tmp;
  }
  return result;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export function CheckPlanPanel({
  words,
  initialChapter,
  defaultAccent,
  onNavigateSettings,
}: CheckPlanPanelProps) {
  const [subView, setSubView] = useState<PlanSubView>('plan');
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null);
  const [isGeneratingLocal, setIsGeneratingLocal] = useState(false);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [errorState, setErrorState] = useState<{ message: string; hint?: string } | null>(null);

  // Guided Plan Runner state
  const [isRunningPlan, setIsRunningPlan] = useState(false);
  const [runnerIdx, setRunnerIdx] = useState(0);
  const [spellingInput, setSpellingInput] = useState('');
  const [showHint, setShowHint] = useState(false);
  const [meaningInteraction, setMeaningInteraction] = useState<'choice' | 'self_recall'>('choice');
  const [selfRevealed, setSelfRevealed] = useState(false);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [checkedState, setCheckedState] = useState<{
    isCorrect: boolean;
    diff?: SpellingCharDiff[];
  } | null>(null);
  const [runnerFinished, setRunnerFinished] = useState(false);
  const [wordbookFeedback, setWordbookFeedback] = useState<Record<string, string>>({});
  const [bulkForgotMsg, setBulkForgotMsg] = useState<string | null>(null);

  const spellingInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const savedPlans =
    useLiveQuery(async () => {
      return db.checkPlans.orderBy('createdAt').reverse().toArray();
    }, []) ?? [];

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const activePlan: AiCheckPlan | undefined = useMemo(() => {
    if (savedPlans.length === 0) return undefined;
    if (selectedPlanId) {
      return savedPlans.find((p) => p.id === selectedPlanId) ?? savedPlans[0];
    }
    return savedPlans[0];
  }, [savedPlans, selectedPlanId]);

  const wordById = useMemo(() => {
    const map = new Map<string, WordEntry>();
    for (const w of words) map.set(w.id, w);
    return map;
  }, [words]);

  // Pool stats for Plan Generator Header
  const poolStats = useMemo(() => {
    let forgot = 0;
    let fuzzy = 0;
    let known = 0;
    let learnedWords = 0;
    for (const w of words) {
      if (w.inWordbook) {
        if (w.bookStatus === 'forgot') forgot += 1;
        else if (w.bookStatus === 'fuzzy') fuzzy += 1;
        else if (w.bookStatus === 'known') known += 1;
      }
      if (w.learnedInChapter || w.bookStatus !== 'new') {
        learnedWords += 1;
      }
    }
    const learnedChapters = getLearnedChapters(words);
    return { forgot, fuzzy, known, learnedWords, learnedChapterCount: learnedChapters.length };
  }, [words]);

  const handleGenerateLocalPlan = async () => {
    setErrorState(null);
    setIsGeneratingLocal(true);
    try {
      const settings = await getSettings();
      const plan = await generateCheckPlan(words, settings.ai, { preferAi: false });
      setSelectedPlanId(plan.id);
      setIsRunningPlan(false);
      setRunnerFinished(false);
    } catch (err) {
      setErrorState({
        message: err instanceof Error ? err.message : '生成抽查计划失败',
      });
    } finally {
      setIsGeneratingLocal(false);
    }
  };

  const handleGenerateAiPlan = async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setErrorState(null);
    setIsGeneratingAi(true);
    try {
      const settings = await getSettings();
      const plan = await generateCheckPlan(words, settings.ai, {
        preferAi: true,
        requireAi: true,
        signal: controller.signal,
      });
      setSelectedPlanId(plan.id);
      setIsRunningPlan(false);
      setRunnerFinished(false);
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      if (err instanceof AiClientError) {
        setErrorState({ message: err.message, hint: err.hint });
      } else {
        setErrorState({
          message: err instanceof Error ? err.message : 'AI 定制抽查计划失败',
          hint: '请前往「设置」检查 BYOK AI 接口配置，或使用左侧「一键生成抽查计划」。',
        });
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsGeneratingAi(false);
      }
    }
  };

  const resetRunnerQuestionState = () => {
    setSpellingInput('');
    setShowHint(false);
    setSelfRevealed(false);
    setSelectedChoice(null);
    setCheckedState(null);
  };

  const handleStartPlanRun = (restartFromBeginning = false) => {
    if (!activePlan || activePlan.items.length === 0) return;
    const firstPendingIdx = restartFromBeginning
      ? 0
      : activePlan.items.findIndex((item) => !item.completed);
    const startIdx = firstPendingIdx >= 0 ? firstPendingIdx : 0;

    setRunnerIdx(startIdx);
    setRunnerFinished(false);
    setBulkForgotMsg(null);
    resetRunnerQuestionState();
    setIsRunningPlan(true);

    const startItem = activePlan.items[startIdx];
    const startWord = startItem ? wordById.get(startItem.wordId) : undefined;
    if (startItem?.type === 'audio_spelling' && startWord) {
      void playWordAudio(startWord.word, defaultAccent);
    }
  };

  const currentItem = activePlan?.items[runnerIdx];
  const currentWord = currentItem ? wordById.get(currentItem.wordId) : undefined;

  const currentMeaningOptions = useMemo(() => {
    if (!currentWord || currentItem?.type !== 'en_to_meaning') return [];
    return buildStableOptions(currentWord, words);
  }, [currentWord, currentItem?.type, words]);

  const handleCheckSpellingItem = async () => {
    if (!activePlan || !currentItem || !currentWord || checkedState) return;
    const diffRes = diffSpelling(spellingInput, currentWord.word);
    setCheckedState({ isCorrect: diffRes.isCorrect, diff: diffRes.chars });
    await updateCheckPlanItemResult(activePlan.id, currentItem.id, diffRes.isCorrect);
    if (currentItem.type === 'audio_spelling') {
      void playWordAudio(currentWord.word, defaultAccent);
    }
  };

  const handleChooseMeaningItem = async (opt: string) => {
    if (!activePlan || !currentItem || !currentWord || checkedState) return;
    const isCorrect = opt === getPrimaryMeaning(currentWord);
    setSelectedChoice(opt);
    setCheckedState({ isCorrect });
    await updateCheckPlanItemResult(activePlan.id, currentItem.id, isCorrect);
  };

  const handleSelfJudgeMeaningItem = async (isCorrect: boolean) => {
    if (!activePlan || !currentItem || checkedState) return;
    setCheckedState({ isCorrect });
    await updateCheckPlanItemResult(activePlan.id, currentItem.id, isCorrect);
  };

  const handleAdvanceRunner = () => {
    if (!activePlan) return;
    const nextIdx = runnerIdx + 1;
    if (nextIdx >= activePlan.items.length) {
      setRunnerFinished(true);
      return;
    }

    setRunnerIdx(nextIdx);
    resetRunnerQuestionState();

    const nextItem = activePlan.items[nextIdx];
    const nextWord = nextItem ? wordById.get(nextItem.wordId) : undefined;
    if (nextItem && (nextItem.type === 'audio_spelling' || nextItem.type === 'meaning_to_spelling')) {
      // Focus synchronously inside user gesture to keep iOS keyboard open
      setTimeout(() => spellingInputRef.current?.focus(), 0);
    }
    if (nextItem?.type === 'audio_spelling' && nextWord) {
      void playWordAudio(nextWord.word, defaultAccent);
    }
  };

  const handleQuickAddWordbook = async (wordId: string) => {
    await toggleWordbookMembership(wordId, true);
    setWordbookFeedback((prev) => ({ ...prev, [wordId]: '已入生词本' }));
  };

  const handleQuickMarkForgot = async (wordId: string) => {
    await recordWordbookReview(wordId, 'forgot');
    setWordbookFeedback((prev) => ({ ...prev, [wordId]: '已标为忘记' }));
  };

  const handleMarkAllMissedForgot = async () => {
    if (!activePlan) return;
    const missedIds = activePlan.items
      .filter((i) => i.completed && i.isCorrect === false)
      .map((i) => i.wordId);
    for (const id of missedIds) {
      await recordWordbookReview(id, 'forgot');
    }
    setBulkForgotMsg(`已将 ${missedIds.length} 个错词标为「忘记」并同步至生词本`);
  };

  // Summary metrics for active plan
  const planProgress = useMemo(() => {
    if (!activePlan) {
      return { total: 0, completed: 0, correct: 0, wrongItems: [] as CheckPlanItem[], byMode: { audio_spelling: 0, en_to_meaning: 0, meaning_to_spelling: 0 } };
    }
    let completed = 0;
    let correct = 0;
    const wrongItems: CheckPlanItem[] = [];
    const byMode: Record<CheckQuestionType, number> = {
      audio_spelling: 0,
      en_to_meaning: 0,
      meaning_to_spelling: 0,
    };
    for (const item of activePlan.items) {
      byMode[item.type] += 1;
      if (item.completed) {
        completed += 1;
        if (item.isCorrect) correct += 1;
        else wrongItems.push(item);
      }
    }
    return { total: activePlan.items.length, completed, correct, wrongItems, byMode };
  }, [activePlan]);

  return (
    <div className="min-w-0 space-y-3">
      {/* Compact Sub-Pill Strip: AI Plan + Direct Jump to Standalone 3 Modes */}
      <div
        role="tablist"
        aria-label="抽查计划与独立测验模式"
        className="grid grid-cols-4 gap-1 rounded-xl border border-stone-200/90 bg-white p-1 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subView === 'plan'}
          data-testid="submode-plan"
          onClick={() => setSubView('plan')}
          className={`inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold transition-all ${
            subView === 'plan'
              ? 'bg-[#1E3A5F] text-white dark:bg-blue-700'
              : 'text-stone-600 hover:bg-stone-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <ClipboardList className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">抽查计划</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subView === 'dictation'}
          data-testid="tab-dictation"
          onClick={() => setSubView('dictation')}
          className={`inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold transition-all ${
            subView === 'dictation'
              ? 'bg-[#1E3A5F] text-white dark:bg-blue-700'
              : 'text-stone-600 hover:bg-stone-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <Headphones className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">听音拼写</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subView === 'meaning'}
          data-testid="tab-meaning"
          onClick={() => setSubView('meaning')}
          className={`inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold transition-all ${
            subView === 'meaning'
              ? 'bg-[#1E3A5F] text-white dark:bg-blue-700'
              : 'text-stone-600 hover:bg-stone-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <BookOpenCheck className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">看英复义</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subView === 'recall'}
          data-testid="tab-recall"
          onClick={() => setSubView('recall')}
          className={`inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold transition-all ${
            subView === 'recall'
              ? 'bg-[#1E3A5F] text-white dark:bg-blue-700'
              : 'text-stone-600 hover:bg-stone-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">看义拼写</span>
        </button>
      </div>

      {/* Standalone 3 Modes */}
      {subView === 'dictation' && (
        <DictationPanel
          words={words}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
        />
      )}

      {subView === 'meaning' && (
        <MeaningReviewPanel
          words={words}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
        />
      )}

      {subView === 'recall' && (
        <ReverseRecallPanel
          words={words}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
        />
      )}

      {/* Primary AI Spot-Check Plan View */}
      {subView === 'plan' && (
        <>
          {/* 1. Plan Generator Header */}
          <section className="space-y-3 rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-stone-900 dark:text-slate-100">
                  AI 抽查计划 · 三维混合自测
                </h2>
                <p className="mt-0.5 text-[11px] text-stone-500 dark:text-slate-400">
                  自动优先抽查生词本「忘记 / 模糊」与已学章节词，串联听音拼写、看英复义、看义拼写。
                </p>
              </div>
              {savedPlans.length > 1 && !isRunningPlan && (
                <select
                  aria-label="切换历史抽查计划"
                  value={activePlan?.id ?? ''}
                  onChange={(e) => setSelectedPlanId(e.target.value)}
                  className="min-h-[38px] max-w-[180px] rounded-lg border border-stone-200 bg-stone-50 px-2 text-base font-medium text-stone-700 sm:text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {savedPlans.slice(0, 8).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.origin === 'ai' ? 'AI' : '本地'} · {p.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Pool Stats Strip */}
            <div className="grid grid-cols-4 gap-1.5 text-center">
              <div className="rounded-xl border border-rose-200/80 bg-rose-50/70 p-2 dark:border-rose-900/50 dark:bg-rose-950/30">
                <div className="text-[10px] font-medium text-rose-700 dark:text-rose-300">
                  生词本忘记
                </div>
                <div className="mt-0.5 text-base font-bold text-rose-800 dark:text-rose-200">
                  {poolStats.forgot}
                </div>
              </div>
              <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-2 dark:border-amber-900/50 dark:bg-amber-950/30">
                <div className="text-[10px] font-medium text-amber-800 dark:text-amber-300">
                  生词本模糊
                </div>
                <div className="mt-0.5 text-base font-bold text-amber-900 dark:text-amber-200">
                  {poolStats.fuzzy}
                </div>
              </div>
              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-2 dark:border-emerald-900/50 dark:bg-emerald-950/30">
                <div className="text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                  生词本认识
                </div>
                <div className="mt-0.5 text-base font-bold text-emerald-800 dark:text-emerald-200">
                  {poolStats.known}
                </div>
              </div>
              <div className="rounded-xl border border-stone-200/80 bg-[#F7F5F0] p-2 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="text-[10px] font-medium text-stone-600 dark:text-slate-400">
                  已学词数
                </div>
                <div className="mt-0.5 text-base font-bold text-stone-900 dark:text-slate-100">
                  {poolStats.learnedWords}
                </div>
              </div>
            </div>

            {/* Two Generator Buttons */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                data-testid="btn-generate-check-plan"
                disabled={isGeneratingLocal || isGeneratingAi}
                onClick={() => void handleGenerateLocalPlan()}
                className="inline-flex min-h-[46px] touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#162d4a] disabled:opacity-50 dark:bg-blue-700 dark:hover:bg-blue-600"
              >
                <ClipboardList className="h-4 w-4 shrink-0" />
                <span>{isGeneratingLocal ? '正在编排计划...' : '一键生成抽查计划'}</span>
              </button>

              <button
                type="button"
                data-testid="btn-generate-ai-plan"
                disabled={isGeneratingAi || isGeneratingLocal}
                onClick={() => void handleGenerateAiPlan()}
                className="inline-flex min-h-[46px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[#1E3A5F]/30 bg-blue-50/70 px-4 text-xs font-semibold text-[#1E3A5F] transition-colors hover:bg-blue-100 disabled:opacity-50 dark:border-blue-700 dark:bg-blue-950/50 dark:text-blue-200"
              >
                <Sparkles className={`h-4 w-4 shrink-0 ${isGeneratingAi ? 'animate-spin' : ''}`} />
                <span>{isGeneratingAi ? 'AI 定制规划中...' : '由 AI 定制抽查计划'}</span>
              </button>
            </div>

            {/* Honest Error Banner */}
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
                      <p className="opacity-90 break-words">{errorState.hint}</p>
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
          </section>

          {/* 2. Guided Plan Runner OR Plan Overview */}
          {!activePlan ? (
            <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-6 text-center dark:border-slate-700 dark:bg-[#1B1F23]">
              <ClipboardList className="mx-auto mb-2 h-7 w-7 text-stone-400 dark:text-slate-500" />
              <p className="text-sm font-semibold text-stone-800 dark:text-slate-200">
                还没有生成抽查计划
              </p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-stone-500 dark:text-slate-400">
                点击上方「一键生成抽查计划」立即按生词本优先级编排 3 维抽查清单，或点击「由 AI 定制抽查计划」调用你配置的模型定制方案。
              </p>
            </div>
          ) : isRunningPlan ? (
            runnerFinished ? (
              /* Plan Runner Completion Summary Card */
              <section
                data-testid="check-plan-summary"
                className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-5 text-center shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]"
              >
                <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <h3 className="text-lg font-bold text-stone-900 dark:text-slate-100">
                    本轮抽查计划执行完成！
                  </h3>
                  <p className="mt-1 text-sm text-stone-600 dark:text-slate-300">
                    共完成 {planProgress.total} 题，答对{' '}
                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                      {planProgress.correct}
                    </span>{' '}
                    题（正确率{' '}
                    {Math.round(
                      (planProgress.correct / Math.max(1, planProgress.total)) * 100,
                    )}
                    %）
                  </p>
                </div>

                {planProgress.wrongItems.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 text-left text-xs dark:border-rose-800/70 dark:bg-rose-950/30">
                    <p className="font-semibold text-rose-900 dark:text-rose-200">
                      本轮未命中词条（{planProgress.wrongItems.length} 词）：
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {planProgress.wrongItems.map((item) => (
                        <span
                          key={item.id}
                          className="rounded-md bg-white px-2 py-0.5 font-mono font-semibold text-rose-800 ring-1 ring-rose-200 dark:bg-slate-900 dark:text-rose-300 dark:ring-rose-800"
                        >
                          {item.word}（{CHECK_QUESTION_TYPE_LABELS[item.type]}）
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleMarkAllMissedForgot()}
                      className="inline-flex min-h-[42px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:bg-slate-900 dark:text-rose-200"
                    >
                      <BookmarkPlus className="h-4 w-4" />
                      <span>将错词全部标为「忘记」并同步生词本</span>
                    </button>
                    {bulkForgotMsg && (
                      <p className="font-medium text-emerald-700 dark:text-emerald-400">
                        {bulkForgotMsg}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsRunningPlan(false)}
                    className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 text-xs font-semibold text-stone-800 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <span>返回计划概览</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartPlanRun(true)}
                    className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>重新执行本计划</span>
                  </button>
                </div>
              </section>
            ) : currentItem && currentWord ? (
              /* Active Guided Plan Runner */
              <section
                data-testid="check-plan-runner"
                className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]"
              >
                {/* Runner top bar */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-bold text-stone-900 dark:text-slate-100">
                      第 {runnerIdx + 1} / {activePlan.items.length} 题
                    </span>
                    <span
                      data-testid="runner-question-type"
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                        MODE_BADGE_STYLES[currentItem.type]
                      }`}
                    >
                      {CHECK_QUESTION_TYPE_LABELS[currentItem.type]}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsRunningPlan(false)}
                    className="min-h-[36px] touch-manipulation rounded-lg px-2 text-xs font-medium text-stone-500 hover:bg-stone-100 dark:text-slate-400 dark:hover:bg-slate-800"
                  >
                    退出计划
                  </button>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-slate-800">
                  <div
                    className="h-full rounded-full bg-[#1E3A5F] transition-all dark:bg-blue-500"
                    style={{
                      width: `${((runnerIdx + 1) / Math.max(1, activePlan.items.length)) * 100}%`,
                    }}
                  />
                </div>

                {/* Reason pill */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-stone-500 dark:text-slate-400">
                  <span
                    className={`rounded border px-1.5 py-0.5 font-semibold ${
                      PRIORITY_STYLES[currentItem.priority].className
                    }`}
                  >
                    {PRIORITY_STYLES[currentItem.priority].label}
                  </span>
                  <span>{currentItem.reason}</span>
                </div>

                {/* MODE 1: Audio Spelling */}
                {currentItem.type === 'audio_spelling' && (
                  <div className="space-y-3">
                    <div className="flex flex-col items-center gap-2.5 rounded-xl bg-[#F7F5F0] p-4 text-center dark:bg-slate-800/60">
                      <button
                        type="button"
                        data-testid="runner-audio-play"
                        onClick={() => void playWordAudio(currentWord.word, defaultAccent)}
                        className="inline-flex min-h-[50px] touch-manipulation items-center gap-2 rounded-2xl bg-[#1E3A5F] px-6 text-sm font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700"
                      >
                        <Volume2 className="h-5 w-5" />
                        <span>播放发音（{defaultAccent === 'uk' ? '英音 UK' : '美音 US'}）</span>
                      </button>

                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        {currentWord.pos.map((tag) => (
                          <PosBadge key={tag} pos={tag} size="xs" />
                        ))}
                        <button
                          type="button"
                          onClick={() => setShowHint((v) => !v)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-[#1E3A5F] hover:bg-white dark:text-blue-300"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                          <span>{showHint ? '隐藏中文提示' : '显示中文提示'}</span>
                        </button>
                      </div>

                      {showHint && (
                        <p className="text-xs font-medium text-stone-700 dark:text-slate-300">
                          {currentWord.posMeanings.map((m) => `${m.pos} ${m.meaning}`).join('；')}
                        </p>
                      )}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (checkedState) handleAdvanceRunner();
                        else void handleCheckSpellingItem();
                      }}
                      className="space-y-2.5"
                    >
                      <input
                        ref={spellingInputRef}
                        type="text"
                        data-testid="runner-spelling-input"
                        value={spellingInput}
                        onChange={(e) => {
                          if (!checkedState) setSpellingInput(e.target.value);
                        }}
                        readOnly={Boolean(checkedState)}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder="听音输入英文拼写，按 Enter 核对..."
                        className="min-h-[48px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-center font-mono text-base font-semibold tracking-wide text-stone-900 focus:border-[#1E3A5F] focus:outline-none read-only:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:read-only:bg-slate-800/60"
                      />

                      <button
                        type="submit"
                        data-testid={checkedState ? 'btn-runner-next' : 'btn-runner-check'}
                        className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700"
                      >
                        {checkedState ? (
                          <>
                            <span>
                              {runnerIdx + 1 >= activePlan.items.length
                                ? '查看抽查成绩'
                                : '下一题（Enter）'}
                            </span>
                            <ArrowRight className="h-4 w-4" />
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="h-4 w-4" />
                            <span>核对拼写</span>
                          </>
                        )}
                      </button>
                    </form>
                  </div>
                )}

                {/* MODE 2: English -> Meaning */}
                {currentItem.type === 'en_to_meaning' && (
                  <div className="space-y-3">
                    <div className="flex flex-col items-center gap-2 rounded-xl bg-[#F7F5F0] p-4 text-center dark:bg-slate-800/60">
                      <h3 className="font-oxford text-3xl font-bold text-stone-900 dark:text-slate-100">
                        {currentWord.word}
                      </h3>
                      {(currentWord.phonetics.uk || currentWord.phonetics.us) && (
                        <p className="font-mono text-xs text-stone-500 dark:text-slate-400">
                          {currentWord.phonetics.uk || currentWord.phonetics.us}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        {currentWord.pos.map((tag) => (
                          <PosBadge key={tag} pos={tag} size="xs" />
                        ))}
                        <button
                          type="button"
                          onClick={() => void playWordAudio(currentWord.word, defaultAccent)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 text-xs font-semibold text-[#1E3A5F] dark:border-slate-700 dark:bg-slate-900 dark:text-blue-300"
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          <span>朗读</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setMeaningInteraction((m) =>
                              m === 'choice' ? 'self_recall' : 'choice',
                            )
                          }
                          className="inline-flex min-h-[34px] items-center rounded-lg border border-stone-200 bg-white px-2 text-[11px] font-medium text-stone-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                        >
                          {meaningInteraction === 'choice' ? '切至自测模式' : '切至四选一'}
                        </button>
                      </div>
                    </div>

                    {meaningInteraction === 'choice' ? (
                      <div className="grid grid-cols-1 gap-2">
                        {currentMeaningOptions.map((opt, idx) => {
                          const isSelected = selectedChoice === opt;
                          const isCorrectOpt = opt === getPrimaryMeaning(currentWord);
                          let style =
                            'border-stone-200 bg-white text-stone-800 hover:border-[#1E3A5F]/50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
                          if (checkedState) {
                            if (isCorrectOpt) {
                              style =
                                'border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-200';
                            } else if (isSelected) {
                              style =
                                'border-rose-400 bg-rose-50 text-rose-900 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-200';
                            } else {
                              style =
                                'border-stone-200 bg-stone-50/40 text-stone-400 dark:border-slate-800 dark:text-slate-500';
                            }
                          }
                          return (
                            <button
                              key={`${opt}-${idx}`}
                              type="button"
                              data-testid={`runner-meaning-opt-${idx}`}
                              disabled={Boolean(checkedState)}
                              onClick={() => void handleChooseMeaningItem(opt)}
                              className={`flex min-h-[46px] w-full touch-manipulation items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-left text-sm font-medium transition-all ${style}`}
                            >
                              <span className="break-words">
                                <span className="mr-2 font-mono text-xs font-bold opacity-60">
                                  {String.fromCharCode(65 + idx)}.
                                </span>
                                {opt}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : !selfRevealed ? (
                      <button
                        type="button"
                        onClick={() => setSelfRevealed(true)}
                        className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-sm font-semibold text-white dark:bg-blue-700"
                      >
                        <Eye className="h-4 w-4" />
                        <span>显示释义</span>
                      </button>
                    ) : !checkedState ? (
                      <div className="space-y-2.5">
                        <p className="rounded-xl bg-stone-50 p-3 text-sm font-semibold text-stone-900 dark:bg-slate-800 dark:text-slate-100">
                          {currentWord.posMeanings.map((m) => `${m.pos} ${m.meaning}`).join('；')}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => void handleSelfJudgeMeaningItem(false)}
                            className="min-h-[44px] rounded-xl border border-rose-300 bg-rose-50 text-xs font-semibold text-rose-800 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-200"
                          >
                            没想起来
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSelfJudgeMeaningItem(true)}
                            className="min-h-[44px] rounded-xl border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200"
                          >
                            想起来了
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {checkedState && (
                      <button
                        type="button"
                        data-testid="btn-runner-next"
                        onClick={handleAdvanceRunner}
                        className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700"
                      >
                        <span>
                          {runnerIdx + 1 >= activePlan.items.length ? '查看抽查成绩' : '下一题'}
                        </span>
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                )}

                {/* MODE 3: Meaning -> Spelling */}
                {currentItem.type === 'meaning_to_spelling' && (
                  <div className="space-y-3">
                    <div className="space-y-2 rounded-xl bg-[#F7F5F0] p-4 dark:bg-slate-800/60">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {currentWord.pos.map((tag) => (
                          <PosBadge key={tag} pos={tag} size="xs" />
                        ))}
                        <button
                          type="button"
                          onClick={() => setShowHint((v) => !v)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 text-xs font-medium text-[#1E3A5F] dark:border-slate-700 dark:bg-slate-900 dark:text-blue-300"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                          <span>{showHint ? '隐藏提示' : '首字母提示'}</span>
                        </button>
                      </div>

                      <p className="text-base font-bold text-stone-900 dark:text-slate-100">
                        {currentWord.posMeanings.map((m) => `${m.pos} ${m.meaning}`).join('；')}
                      </p>

                      {showHint && (
                        <p className="font-mono text-xs font-semibold text-[#1E3A5F] dark:text-blue-300">
                          {getProgressiveHint(currentWord.word, currentWord.pos, 1)}
                        </p>
                      )}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (checkedState) handleAdvanceRunner();
                        else void handleCheckSpellingItem();
                      }}
                      className="space-y-2.5"
                    >
                      <input
                        ref={spellingInputRef}
                        type="text"
                        data-testid="runner-spelling-input"
                        value={spellingInput}
                        onChange={(e) => {
                          if (!checkedState) setSpellingInput(e.target.value);
                        }}
                        readOnly={Boolean(checkedState)}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder="根据语义拼出目标英文单词，按 Enter 核对..."
                        className="min-h-[48px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-center font-mono text-base font-semibold tracking-wide text-stone-900 focus:border-[#1E3A5F] focus:outline-none read-only:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:read-only:bg-slate-800/60"
                      />

                      <button
                        type="submit"
                        data-testid={checkedState ? 'btn-runner-next' : 'btn-runner-check'}
                        className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700"
                      >
                        {checkedState ? (
                          <>
                            <span>
                              {runnerIdx + 1 >= activePlan.items.length
                                ? '查看抽查成绩'
                                : '下一题（Enter）'}
                            </span>
                            <ArrowRight className="h-4 w-4" />
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="h-4 w-4" />
                            <span>核对拼写</span>
                          </>
                        )}
                      </button>
                    </form>
                  </div>
                )}

                {/* Unified Post-Check Feedback Panel */}
                {checkedState && (
                  <div
                    data-testid="runner-feedback"
                    className={`space-y-2.5 rounded-xl border p-3.5 text-xs ${
                      checkedState.isCorrect
                        ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-800/70 dark:bg-emerald-950/30'
                        : 'border-rose-200 bg-rose-50/70 dark:border-rose-800/70 dark:bg-rose-950/30'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold">
                        {checkedState.isCorrect ? (
                          <>
                            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                            <span className="text-emerald-800 dark:text-emerald-200">
                              回答正确 · {currentWord.word}
                            </span>
                          </>
                        ) : (
                          <>
                            <XCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                            <span className="text-rose-800 dark:text-rose-200">
                              正确答案：{currentWord.word}
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleQuickAddWordbook(currentWord.id)}
                          className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                        >
                          {wordbookFeedback[currentWord.id] || currentWord.inWordbook ? (
                            <>
                              <BookmarkCheck className="h-3.5 w-3.5 text-emerald-600" />
                              <span>{wordbookFeedback[currentWord.id] ?? '已在生词本'}</span>
                            </>
                          ) : (
                            <>
                              <BookmarkPlus className="h-3.5 w-3.5" />
                              <span>加入生词本</span>
                            </>
                          )}
                        </button>
                        {!checkedState.isCorrect && (
                          <button
                            type="button"
                            onClick={() => void handleQuickMarkForgot(currentWord.id)}
                            className="inline-flex min-h-[36px] touch-manipulation items-center rounded-lg border border-rose-300 bg-white px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:bg-slate-900 dark:text-rose-200"
                          >
                            标为忘记
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Letter-by-letter diff for spelling modes */}
                    {checkedState.diff && !checkedState.isCorrect && (
                      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-white px-3 py-2 font-mono text-sm font-bold ring-1 ring-stone-200/80 dark:bg-slate-900 dark:ring-slate-700">
                        {checkedState.diff.map((ch, idx) => (
                          <span
                            key={idx}
                            className={
                              ch.status === 'match'
                                ? 'rounded bg-emerald-100/80 px-1 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300'
                                : ch.status === 'missing'
                                  ? 'rounded border border-dashed border-amber-500 bg-amber-50 px-1 text-amber-800 dark:border-amber-400 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'rounded bg-rose-100 px-1 text-rose-800 line-through dark:bg-rose-900/60 dark:text-rose-200'
                            }
                          >
                            {ch.char}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Collocations & Example */}
                    {currentWord.collocations.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {currentWord.collocations.slice(0, 2).map((col, idx) => (
                          <span
                            key={`${col.phrase}-${idx}`}
                            className="rounded-md bg-white px-2 py-0.5 text-[11px] text-stone-700 ring-1 ring-stone-200/70 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700"
                          >
                            <strong className="text-[#1E3A5F] dark:text-blue-300">
                              {col.phrase}
                            </strong>
                            {col.meaning && ` · ${col.meaning}`}
                          </span>
                        ))}
                      </div>
                    )}
                    {currentWord.examples[0] && (
                      <p className="font-oxford text-[11px] leading-relaxed text-stone-600 dark:text-slate-400">
                        例句：{currentWord.examples[0].sentence}
                      </p>
                    )}
                  </div>
                )}
              </section>
            ) : null
          ) : (
            /* Active Plan Overview Card */
            <section
              data-testid="check-plan-overview"
              className="space-y-3.5 rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        activePlan.origin === 'ai'
                          ? 'bg-blue-50 text-[#1E3A5F] dark:bg-blue-950/60 dark:text-blue-300'
                          : 'bg-stone-100 text-stone-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {activePlan.origin === 'ai'
                        ? activePlan.providerLabel || 'AI 定制计划'
                        : '本地智能规划'}
                    </span>
                    <span className="text-[11px] text-stone-500 dark:text-slate-400">
                      已完成 {planProgress.completed} / {planProgress.total} 题
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-stone-900 dark:text-slate-100">
                    {activePlan.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-stone-600 dark:text-slate-400">
                    {activePlan.summary}
                  </p>
                </div>
              </div>

              {/* 3-Mode Distribution Pills */}
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <span
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${MODE_BADGE_STYLES.audio_spelling}`}
                >
                  听发音拼写 × {planProgress.byMode.audio_spelling}
                </span>
                <span
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${MODE_BADGE_STYLES.en_to_meaning}`}
                >
                  看英语复习语义 × {planProgress.byMode.en_to_meaning}
                </span>
                <span
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${MODE_BADGE_STYLES.meaning_to_spelling}`}
                >
                  看语义拼写 × {planProgress.byMode.meaning_to_spelling}
                </span>
              </div>

              {/* Primary Start CTA */}
              <button
                type="button"
                data-testid="btn-start-plan-run"
                onClick={() => handleStartPlanRun(planProgress.completed >= planProgress.total)}
                className="inline-flex min-h-[48px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#162d4a] dark:bg-blue-700 dark:hover:bg-blue-600"
              >
                <Play className="h-4 w-4 shrink-0" />
                <span>
                  {planProgress.completed === 0
                    ? `开始执行计划（共 ${planProgress.total} 题）`
                    : planProgress.completed < planProgress.total
                      ? `继续执行计划（剩余 ${planProgress.total - planProgress.completed} 题）`
                      : '重新执行本抽查计划'}
                </span>
              </button>

              {/* Planned Items Queue Preview */}
              <div className="space-y-1.5 pt-1">
                {activePlan.items.map((item, idx) => {
                  const priorityMeta = PRIORITY_STYLES[item.priority];
                  return (
                    <div
                      key={item.id}
                      data-testid={`plan-item-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200/80 bg-stone-50/70 px-3 py-2 text-xs dark:border-slate-700/70 dark:bg-slate-800/40"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] text-stone-400">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="font-mono font-bold text-stone-900 dark:text-slate-100">
                          {item.word}
                        </span>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                            MODE_BADGE_STYLES[item.type]
                          }`}
                        >
                          {CHECK_QUESTION_TYPE_LABELS[item.type]}
                        </span>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${priorityMeta.className}`}
                        >
                          {priorityMeta.label}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-stone-500 dark:text-slate-400">
                          {item.reason}
                        </span>
                        {item.completed &&
                          (item.isCorrect ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                          ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
