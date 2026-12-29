import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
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
  autoAddWrongWordToWordbook,
  getLearnedChapters,
  recordWordbookReview,
  toggleWordbookMembership,
  undoAutoAddedWord,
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
  resetCheckPlanProgress,
  updateCheckPlanItemResult,
} from '../../core/checkPlanEngine';
import type {
  AccentType,
  AiCheckPlan,
  CheckPlanItem,
  CheckQuestionType,
  PackChapterMeta,
  PackId,
  WordEntry,
} from '../../types';
import { PosBadge } from '../word/PosBadge';
import { DictationPanel } from './DictationPanel';
import { MeaningReviewPanel } from './MeaningReviewPanel';
import { ReverseRecallPanel } from './ReverseRecallPanel';

type PlanSubView = 'plan' | 'dictation' | 'meaning' | 'recall';

interface CheckPlanPanelProps {
  words: WordEntry[];
  packId?: PackId | 'custom';
  packChapterMeta?: PackChapterMeta[];
  initialChapter?: number;
  defaultAccent: AccentType;
  onNavigateSettings?: () => void;
}

const MODE_BADGE_STYLES: Record<CheckQuestionType, string> = {
  audio_spelling:
    'border-[var(--border-hairline)] bg-[var(--brand-soft)] text-[var(--brand-ink)]',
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
      'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border-[var(--border-hairline)]',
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
  packId = 'ielts-core',
  packChapterMeta,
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
  const [autoAddState, setAutoAddState] = useState<
    Record<string, 'auto_added' | 'already_in' | 'undone'>
  >({});
  const [wordbookFeedback, setWordbookFeedback] = useState<Record<string, string>>({});
  const [bulkAddedMsg, setBulkAddedMsg] = useState<string | null>(null);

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

  const findNextAvailableIdx = (items: CheckPlanItem[], fromIdx: number): number => {
    for (let i = fromIdx; i < items.length; i++) {
      if (wordById.has(items[i]!.wordId)) {
        return i;
      }
    }
    return -1;
  };

  const handleStartPlanRun = async (restartFromBeginning = false) => {
    if (!activePlan || activePlan.items.length === 0) return;

    let planToRun = activePlan;
    if (restartFromBeginning) {
      const reset = await resetCheckPlanProgress(activePlan.id);
      if (reset) {
        planToRun = reset;
      }
    }

    const firstPendingIdx = restartFromBeginning
      ? findNextAvailableIdx(planToRun.items, 0)
      : (() => {
          const idx = planToRun.items.findIndex(
            (item) => !item.completed && wordById.has(item.wordId),
          );
          return idx >= 0 ? idx : findNextAvailableIdx(planToRun.items, 0);
        })();

    setBulkAddedMsg(null);
    setAutoAddState({});
    setWordbookFeedback({});
    resetRunnerQuestionState();

    if (firstPendingIdx < 0) {
      // Every word in this old plan was deleted from DB; show graceful completion/recovery
      setRunnerIdx(0);
      setRunnerFinished(false);
      setIsRunningPlan(true);
      return;
    }

    setRunnerIdx(firstPendingIdx);
    setRunnerFinished(false);
    setIsRunningPlan(true);

    const startItem = planToRun.items[firstPendingIdx];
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

  const handleAutoAddOnWrong = async (itemId: string, word: WordEntry) => {
    const wasInWordbook = Boolean(word.inWordbook);
    setAutoAddState((prev) => ({
      ...prev,
      [itemId]: wasInWordbook ? 'already_in' : 'auto_added',
    }));
    const addRes = await autoAddWrongWordToWordbook(word.id);
    if (addRes.alreadyInWordbook) {
      setAutoAddState((prev) => ({ ...prev, [itemId]: 'already_in' }));
    } else if (addRes.addedNow) {
      setAutoAddState((prev) => ({ ...prev, [itemId]: 'auto_added' }));
    }
  };

  const handleCheckSpellingItem = async () => {
    if (!activePlan || !currentItem || !currentWord || checkedState) return;
    const diffRes = diffSpelling(spellingInput, currentWord.word);
    setCheckedState({ isCorrect: diffRes.isCorrect, diff: diffRes.chars });
    if (!diffRes.isCorrect) {
      await handleAutoAddOnWrong(currentItem.id, currentWord);
    }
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
    if (!isCorrect) {
      await handleAutoAddOnWrong(currentItem.id, currentWord);
    }
    await updateCheckPlanItemResult(activePlan.id, currentItem.id, isCorrect);
  };

  const handleSelfJudgeMeaningItem = async (isCorrect: boolean) => {
    if (!activePlan || !currentItem || !currentWord || checkedState) return;
    setCheckedState({ isCorrect });
    if (!isCorrect) {
      await handleAutoAddOnWrong(currentItem.id, currentWord);
    }
    await updateCheckPlanItemResult(activePlan.id, currentItem.id, isCorrect);
  };

  const handleAdvanceRunner = () => {
    if (!activePlan) return;
    const nextIdx = findNextAvailableIdx(activePlan.items, runnerIdx + 1);
    if (nextIdx < 0) {
      setRunnerFinished(true);
      return;
    }

    setRunnerIdx(nextIdx);
    resetRunnerQuestionState();

    const nextItem = activePlan.items[nextIdx];
    const nextWord = nextItem ? wordById.get(nextItem.wordId) : undefined;
    if (
      nextItem &&
      (nextItem.type === 'audio_spelling' || nextItem.type === 'meaning_to_spelling')
    ) {
      // Focus synchronously inside user gesture to preserve iOS WKWebView keyboard
      spellingInputRef.current?.focus();
    }
    if (nextItem?.type === 'audio_spelling' && nextWord) {
      void playWordAudio(nextWord.word, defaultAccent);
    }
  };

  const handleQuickAddWordbook = async (wordId: string, itemId?: string) => {
    await toggleWordbookMembership(wordId, true);
    if (itemId) {
      setAutoAddState((prev) => ({ ...prev, [itemId]: 'auto_added' }));
    }
    setWordbookFeedback((prev) => ({ ...prev, [wordId]: '已入生词本' }));
  };

  const handleUndoAutoAdd = async (itemId: string, wordId: string) => {
    if (autoAddState[itemId] !== 'auto_added') return;
    await undoAutoAddedWord(wordId, true);
    setAutoAddState((prev) => ({ ...prev, [itemId]: 'undone' }));
    setWordbookFeedback((prev) => ({ ...prev, [wordId]: '已撤销自动加入' }));
  };

  const handleQuickMarkForgot = async (wordId: string) => {
    const live = wordById.get(wordId);
    if (!live?.inWordbook) return;
    await recordWordbookReview(wordId, 'forgot');
    setWordbookFeedback((prev) => ({ ...prev, [wordId]: '已标为忘记' }));
  };

  const handleSyncAllMissedToWordbook = async () => {
    if (!activePlan) return;
    const missedIds = Array.from(
      new Set(
        activePlan.items
          .filter((i) => i.completed && i.isCorrect === false && wordById.has(i.wordId))
          .map((i) => i.wordId),
      ),
    );
    let newlyAdded = 0;
    for (const id of missedIds) {
      const res = await autoAddWrongWordToWordbook(id);
      if (res.addedNow) newlyAdded += 1;
    }
    setBulkAddedMsg(
      newlyAdded > 0
        ? `已将 ${newlyAdded} 个未命中词同步至生词本（其余已在生词本中，进度保留）`
        : `${missedIds.length} 个未命中词均已在生词本中（已有进度保留）`,
    );
  };

  // Summary metrics for active plan
  const planProgress = useMemo(() => {
    if (!activePlan) {
      return {
        total: 0,
        completed: 0,
        correct: 0,
        wrongItems: [] as CheckPlanItem[],
        byMode: { audio_spelling: 0, en_to_meaning: 0, meaning_to_spelling: 0 },
      };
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
    <div className="min-w-0 space-y-2.5">
      {/* Compact Sub-Pill Strip: AI Plan + Direct Jump to Standalone 3 Modes */}
      <div
        role="tablist"
        aria-label="抽查计划与独立测验模式"
        className="grid grid-cols-4 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-1 shadow-xs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subView === 'plan'}
          data-testid="submode-plan"
          onClick={() => setSubView('plan')}
          className={`inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold transition-all ${
            subView === 'plan'
              ? 'bg-[var(--brand-primary)] text-white'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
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
              ? 'bg-[var(--brand-primary)] text-white'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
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
              ? 'bg-[var(--brand-primary)] text-white'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
          }`}
        >
          <BookOpenCheck className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">看英释义</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subView === 'recall'}
          data-testid="tab-recall"
          onClick={() => setSubView('recall')}
          className={`inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold transition-all ${
            subView === 'recall'
              ? 'bg-[var(--brand-primary)] text-white'
              : 'text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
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
          packId={packId}
          packChapterMeta={packChapterMeta}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
        />
      )}

      {subView === 'meaning' && (
        <MeaningReviewPanel
          words={words}
          packId={packId}
          packChapterMeta={packChapterMeta}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
        />
      )}

      {subView === 'recall' && (
        <ReverseRecallPanel
          words={words}
          packId={packId}
          packChapterMeta={packChapterMeta}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
        />
      )}

      {/* Primary AI Spot-Check Plan View */}
      {subView === 'plan' && (
        <>
          {/* 1. Plan Generator Header — auto-collapses when entering Guided Plan Runner */}
          {!isRunningPlan ? (
            <section
              data-testid="check-plan-generator-header"
              className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[var(--ink-primary)]">
                    AI 抽查计划 · 三维混合自测
                  </h2>
                  <p className="mt-0.5 text-[11px] text-[var(--ink-muted)]">
                    自动优先抽查生词本「忘记 / 模糊」与已学章节词，串联听音拼写、看英释义、看义拼写。
                  </p>
                </div>
                {savedPlans.length > 1 && (
                  <select
                    aria-label="切换历史抽查计划"
                    value={activePlan?.id ?? ''}
                    onChange={(e) => setSelectedPlanId(e.target.value)}
                    className="min-h-[38px] max-w-[180px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-[13px] font-medium text-[var(--ink-primary)]"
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
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2">
                  <div className="text-[10px] font-medium text-[var(--ink-secondary)]">
                    已学词数
                  </div>
                  <div className="mt-0.5 text-base font-bold text-[var(--ink-primary)]">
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
                  className="inline-flex min-h-[46px] touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-50"
                >
                  <ClipboardList className="h-4 w-4 shrink-0" />
                  <span>{isGeneratingLocal ? '正在编排计划...' : '一键生成抽查计划'}</span>
                </button>

                <button
                  type="button"
                  data-testid="btn-generate-ai-plan"
                  disabled={isGeneratingAi || isGeneratingLocal}
                  onClick={() => void handleGenerateAiPlan()}
                  className="inline-flex min-h-[46px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--brand-soft)] px-4 text-xs font-semibold text-[var(--brand-ink)] transition-colors hover:opacity-90 disabled:opacity-50"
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
                          className="mt-1.5 inline-flex min-h-[36px] touch-manipulation items-center gap-1.5 rounded-lg border border-rose-300 bg-[var(--bg-card)] px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:text-rose-200"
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
          ) : (
            /* Compact 1-Row Runner Bar keeping entire quiz + diff above mobile bottom nav */
            activePlan && (
              <div
                data-testid="check-plan-runner-bar"
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-1.5 shadow-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-xs font-bold whitespace-nowrap text-[var(--ink-primary)]">
                    计划抽查 {Math.min(runnerIdx + 1, activePlan.items.length)}/
                    {activePlan.items.length}
                  </span>
                  {currentItem && !runnerFinished && (
                    <span
                      data-testid="runner-question-type"
                      className={`truncate rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                        MODE_BADGE_STYLES[currentItem.type]
                      }`}
                    >
                      {CHECK_QUESTION_TYPE_LABELS[currentItem.type]}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  data-testid="btn-runner-exit"
                  onClick={() => setIsRunningPlan(false)}
                  className="inline-flex min-h-[36px] shrink-0 touch-manipulation items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                >
                  <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
                  <span>返回计划</span>
                </button>
              </div>
            )
          )}

          {/* 2. Guided Plan Runner OR Plan Overview */}
          {!activePlan ? (
            <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-card)] p-6 text-center">
              <ClipboardList className="mx-auto mb-2 h-7 w-7 text-[var(--ink-muted)]" />
              <p className="text-sm font-semibold text-[var(--ink-primary)]">
                还没有生成抽查计划
              </p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[var(--ink-muted)]">
                点击上方「一键生成抽查计划」立即按生词本优先级编排 3 维抽查清单，或点击「由 AI 定制抽查计划」调用你配置的模型定制方案。
              </p>
            </div>
          ) : isRunningPlan ? (
            runnerFinished ? (
              /* Plan Runner Completion Summary Card */
              <section
                data-testid="check-plan-summary"
                className="space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 text-center shadow-xs"
              >
                <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600 dark:text-emerald-400" />
                <div>
                  <h3 className="text-lg font-bold text-[var(--ink-primary)]">
                    本轮抽查计划执行完成！
                  </h3>
                  <p className="mt-1 text-sm text-[var(--ink-secondary)]">
                    共完成 {planProgress.completed} 题，答对{' '}
                    <span className="font-bold text-emerald-700 dark:text-emerald-400">
                      {planProgress.correct}
                    </span>{' '}
                    题（正确率{' '}
                    {Math.round(
                      (planProgress.correct / Math.max(1, planProgress.completed)) * 100,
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
                          className="rounded-md bg-[var(--bg-card)] px-2 py-0.5 font-mono font-semibold text-rose-800 ring-1 ring-rose-200 dark:text-rose-300 dark:ring-rose-800"
                        >
                          {item.word}（{CHECK_QUESTION_TYPE_LABELS[item.type]}）
                        </span>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleSyncAllMissedToWordbook()}
                      className="inline-flex min-h-[42px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-[var(--bg-card)] px-3 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:text-rose-200"
                    >
                      <BookmarkPlus className="h-4 w-4" />
                      <span>将未命中词条同步至生词本</span>
                    </button>
                    {bulkAddedMsg && (
                      <p className="font-medium text-emerald-700 dark:text-emerald-400">
                        {bulkAddedMsg}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsRunningPlan(false)}
                    className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <span>返回计划概览</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleStartPlanRun(true)}
                    className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white hover:bg-[var(--brand-hover)]"
                  >
                    <RotateCcw className="h-4 w-4" />
                    <span>重新执行本计划</span>
                  </button>
                </div>
              </section>
            ) : currentItem && currentWord ? (
              /* Active Guided Plan Runner — compact layout for zero-scroll 390x844 mobile feedback */
              <section
                data-testid="check-plan-runner"
                className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 shadow-xs"
              >
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    className="h-full rounded-full bg-[var(--brand-primary)] transition-all"
                    style={{
                      width: `${((runnerIdx + 1) / Math.max(1, activePlan.items.length)) * 100}%`,
                    }}
                  />
                </div>

                {/* Reason pill */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--ink-muted)]">
                  <span
                    className={`rounded border px-1.5 py-0.5 font-semibold ${
                      PRIORITY_STYLES[currentItem.priority].className
                    }`}
                  >
                    {PRIORITY_STYLES[currentItem.priority].label}
                  </span>
                  <span className="truncate">{currentItem.reason}</span>
                </div>

                {/* MODE 1: Audio Spelling */}
                {currentItem.type === 'audio_spelling' && (
                  <div className="space-y-2.5">
                    <div className="flex flex-col items-center gap-2 rounded-xl bg-[var(--bg-subtle)] p-3 text-center">
                      <button
                        type="button"
                        data-testid="runner-audio-play"
                        onClick={() => void playWordAudio(currentWord.word, defaultAccent)}
                        className="inline-flex min-h-[46px] touch-manipulation items-center gap-2 rounded-xl bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
                      >
                        <Volume2 className="h-4.5 w-4.5" />
                        <span>播放发音（{defaultAccent === 'uk' ? '英音 UK' : '美音 US'}）</span>
                      </button>

                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        {currentWord.pos.map((tag) => (
                          <PosBadge key={tag} pos={tag} size="xs" />
                        ))}
                        <button
                          type="button"
                          onClick={() => setShowHint((v) => !v)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--brand-ink)] hover:bg-[var(--bg-card)]"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                          <span>{showHint ? '隐藏中文提示' : '显示中文提示'}</span>
                        </button>
                      </div>

                      {showHint && (
                        <p className="text-xs font-medium text-[var(--ink-secondary)]">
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
                      className="space-y-2"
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
                        className="min-h-[44px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-center font-mono text-base font-semibold tracking-wide text-[var(--ink-primary)] placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none read-only:bg-[var(--bg-subtle)]"
                      />

                      <button
                        type="submit"
                        data-testid={checkedState ? 'btn-runner-next' : 'btn-runner-check'}
                        className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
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
                  <div className="space-y-2.5">
                    <div className="flex flex-col items-center gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-3 text-center">
                      <h3 className="font-oxford text-2xl font-bold text-[var(--ink-primary)]">
                        {currentWord.word}
                      </h3>
                      {(currentWord.phonetics.uk || currentWord.phonetics.us) && (
                        <p className="font-mono text-xs text-[var(--ink-muted)]">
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
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--brand-ink)]"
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
                          className="inline-flex min-h-[34px] items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-[11px] font-medium text-[var(--ink-secondary)]"
                        >
                          {meaningInteraction === 'choice' ? '切至自测模式' : '切至四选一'}
                        </button>
                      </div>
                    </div>

                    {meaningInteraction === 'choice' ? (
                      <div className="grid grid-cols-1 gap-1.5">
                        {currentMeaningOptions.map((opt, idx) => {
                          const isSelected = selectedChoice === opt;
                          const isCorrectOpt = opt === getPrimaryMeaning(currentWord);
                          let style =
                            'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:border-[var(--brand-primary)]/50';
                          if (checkedState) {
                            if (isCorrectOpt) {
                              style =
                                'border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-200';
                            } else if (isSelected) {
                              style =
                                'border-rose-400 bg-rose-50 text-rose-900 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-200';
                            } else {
                              style =
                                'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-muted)]';
                            }
                          }
                          return (
                            <button
                              key={`${opt}-${idx}`}
                              type="button"
                              data-testid={`runner-meaning-opt-${idx}`}
                              disabled={Boolean(checkedState)}
                              onClick={() => void handleChooseMeaningItem(opt)}
                              className={`flex min-h-[44px] w-full touch-manipulation items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm font-medium transition-all ${style}`}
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
                        className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
                      >
                        <Eye className="h-4 w-4" />
                        <span>显示释义</span>
                      </button>
                    ) : !checkedState ? (
                      <div className="space-y-2">
                        <p className="rounded-xl bg-[var(--bg-subtle)] p-3 text-sm font-semibold text-[var(--ink-primary)]">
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
                        className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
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
                  <div className="space-y-2.5">
                    <div className="space-y-1.5 rounded-xl bg-[var(--bg-subtle)] p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {currentWord.pos.map((tag) => (
                          <PosBadge key={tag} pos={tag} size="xs" />
                        ))}
                        <button
                          type="button"
                          onClick={() => setShowHint((v) => !v)}
                          className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-xs font-medium text-[var(--brand-ink)]"
                        >
                          <HelpCircle className="h-3.5 w-3.5" />
                          <span>{showHint ? '隐藏提示' : '首字母提示'}</span>
                        </button>
                      </div>

                      <p className="text-sm font-bold text-[var(--ink-primary)]">
                        {currentWord.posMeanings.map((m) => `${m.pos} ${m.meaning}`).join('；')}
                      </p>

                      {showHint && (
                        <p className="font-mono text-xs font-semibold text-[var(--brand-ink)]">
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
                      className="space-y-2"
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
                        className="min-h-[44px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3 text-center font-mono text-base font-semibold tracking-wide text-[var(--ink-primary)] placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none read-only:bg-[var(--bg-subtle)]"
                      />

                      <button
                        type="submit"
                        data-testid={checkedState ? 'btn-runner-next' : 'btn-runner-check'}
                        className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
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
                    className={`space-y-2 rounded-xl border p-3 text-xs ${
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

                      {/* Wrong answers auto-add to Wordbook with safe undo; pre-existing entries stay non-destructive */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {!checkedState.isCorrect && autoAddState[currentItem.id] === 'auto_added' ? (
                          <button
                            type="button"
                            data-testid="btn-runner-wordbook-undo"
                            onClick={() => void handleUndoAutoAdd(currentItem.id, currentWord.id)}
                            className="inline-flex min-h-[34px] touch-manipulation items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200"
                          >
                            <BookmarkCheck className="h-3.5 w-3.5" />
                            <span>已自动加入生词本 · 撤销</span>
                          </button>
                        ) : !checkedState.isCorrect && autoAddState[currentItem.id] === 'undone' ? (
                          <button
                            type="button"
                            data-testid="btn-runner-wordbook"
                            onClick={() => void handleQuickAddWordbook(currentWord.id, currentItem.id)}
                            className="inline-flex min-h-[34px] touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                          >
                            <BookmarkPlus className="h-3.5 w-3.5" />
                            <span>已撤销 · 重新加入</span>
                          </button>
                        ) : !currentWord.inWordbook ? (
                          <button
                            type="button"
                            data-testid="btn-runner-wordbook"
                            onClick={() => void handleQuickAddWordbook(currentWord.id, currentItem.id)}
                            className="inline-flex min-h-[34px] touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                          >
                            <BookmarkPlus className="h-3.5 w-3.5" />
                            <span>加入生词本</span>
                          </button>
                        ) : (
                          <>
                            <span
                              data-testid="btn-runner-wordbook"
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200"
                            >
                              <BookmarkCheck className="h-3.5 w-3.5" />
                              <span>{wordbookFeedback[currentWord.id] ?? '已在生词本中'}</span>
                            </span>
                            {!checkedState.isCorrect && currentWord.bookStatus !== 'forgot' && (
                              <button
                                type="button"
                                onClick={() => void handleQuickMarkForgot(currentWord.id)}
                                className="inline-flex min-h-[34px] touch-manipulation items-center rounded-lg border border-rose-300 bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:text-rose-200"
                              >
                                标为忘记
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>

                    {/* Letter-by-letter diff for spelling modes */}
                    {checkedState.diff && !checkedState.isCorrect && (
                      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-card)] px-2.5 py-1.5 font-mono text-sm font-bold ring-1 ring-[var(--border-hairline)]">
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
                            className="rounded-md bg-[var(--bg-card)] px-2 py-0.5 text-[11px] text-[var(--ink-secondary)] ring-1 ring-[var(--border-hairline)]"
                          >
                            <strong className="text-[var(--brand-ink)]">
                              {col.phrase}
                            </strong>
                            {col.meaning && ` · ${col.meaning}`}
                          </span>
                        ))}
                      </div>
                    )}
                    {currentWord.examples[0] && (
                      <p className="font-oxford text-[11px] leading-relaxed text-[var(--ink-muted)]">
                        例句：{currentWord.examples[0].sentence}
                      </p>
                    )}
                  </div>
                )}
              </section>
            ) : (
              /* Graceful fallback when a word referenced by an older plan was deleted from DB */
              <section
                data-testid="check-plan-missing-word"
                className="space-y-3 rounded-2xl border border-amber-300/80 bg-[var(--bg-card)] p-5 text-center shadow-xs dark:border-amber-700/70"
              >
                <AlertTriangle className="mx-auto h-8 w-8 text-amber-600 dark:text-amber-400" />
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                    {currentItem
                      ? `词条「${currentItem.word}」已从本地词库移除`
                      : '当前计划关联的词条已不存在'}
                  </h3>
                  <p className="text-xs text-[var(--ink-muted)]">
                    可跳过此词继续剩余抽查，或返回概览重新生成最新抽查计划。
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {currentItem &&
                    findNextAvailableIdx(activePlan.items, runnerIdx + 1) >= 0 && (
                      <button
                        type="button"
                        onClick={handleAdvanceRunner}
                        className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white hover:bg-[var(--brand-hover)]"
                      >
                        <span>跳过并继续下一题</span>
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => setIsRunningPlan(false)}
                    className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <span>返回计划概览</span>
                  </button>
                </div>
              </section>
            )
          ) : (
            /* Active Plan Overview Card */
            <section
              data-testid="check-plan-overview"
              className="space-y-3.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                        activePlan.origin === 'ai'
                          ? 'bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                          : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                      }`}
                    >
                      {activePlan.origin === 'ai'
                        ? activePlan.providerLabel || 'AI 定制计划'
                        : '本地智能规划'}
                    </span>
                    <span className="text-[11px] text-[var(--ink-muted)]">
                      已完成 {planProgress.completed} / {planProgress.total} 题
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-[var(--ink-primary)]">
                    {activePlan.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
                    {activePlan.summary}
                  </p>
                </div>
              </div>

              {/* 3-Mode Distribution Pills */}
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <span
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${MODE_BADGE_STYLES.audio_spelling}`}
                >
                  {CHECK_QUESTION_TYPE_LABELS.audio_spelling} × {planProgress.byMode.audio_spelling}
                </span>
                <span
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${MODE_BADGE_STYLES.en_to_meaning}`}
                >
                  {CHECK_QUESTION_TYPE_LABELS.en_to_meaning} × {planProgress.byMode.en_to_meaning}
                </span>
                <span
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${MODE_BADGE_STYLES.meaning_to_spelling}`}
                >
                  {CHECK_QUESTION_TYPE_LABELS.meaning_to_spelling} × {planProgress.byMode.meaning_to_spelling}
                </span>
              </div>

              {/* Primary Start CTA */}
              <button
                type="button"
                data-testid="btn-start-plan-run"
                onClick={() =>
                  void handleStartPlanRun(planProgress.completed >= planProgress.total)
                }
                className="inline-flex min-h-[48px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[var(--brand-hover)]"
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
                  const wordEntry = wordById.get(item.wordId);
                  const isMissing = !wordEntry;
                  const hideDictationSpelling =
                    item.type === 'audio_spelling' && !item.completed && !isMissing;
                  const letterCount = item.word.replace(/[^A-Za-z]/g, '').length || item.word.length;
                  const meaningHint =
                    hideDictationSpelling && wordEntry
                      ? getPrimaryMeaning(wordEntry)
                      : '';
                  return (
                    <div
                      key={item.id}
                      data-testid={`plan-item-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        {hideDictationSpelling ? (
                          <span
                            aria-label={`第 ${idx + 1} 题听音拼写待测词，${letterCount} 个字母`}
                            className="inline-flex items-center gap-1 font-mono font-bold text-[var(--ink-muted)]"
                          >
                            <span className="tracking-wider">••••••</span>
                            <span className="font-sans text-[10px] font-medium">
                              {letterCount}字母
                            </span>
                          </span>
                        ) : (
                          <span
                            className={`font-mono font-bold ${
                              isMissing
                                ? 'text-[var(--ink-muted)] line-through'
                                : 'text-[var(--ink-primary)]'
                            }`}
                          >
                            {item.word}
                          </span>
                        )}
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

                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate text-[11px] text-[var(--ink-muted)]">
                          {isMissing
                            ? '词条已删除（执行时跳过）'
                            : hideDictationSpelling && meaningHint && meaningHint !== '暂无释义'
                              ? `提示：${meaningHint}`
                              : item.reason}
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
