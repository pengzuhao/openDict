import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Eye,
  EyeOff,
  Headphones,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { AudioButton, DualAudioButtons } from '../components/word/AudioButton';
import { CommuterRadioBar } from '../components/word/CommuterRadioBar';
import {
  BookStatusBadge,
  FrequencyBadge,
  PosBadge,
  UsagePatternPill,
} from '../components/word/PosBadge';
import { WordAttributesCard } from '../components/word/WordAttributesCard';
import { WordDetailSheet } from '../components/word/WordDetailSheet';
import { WordEditorModal } from '../components/word/WordEditorModal';
import { playSentenceAudio, playWordAudio, stopWordAudio } from '../core/audio';
import {
  calculateNextSrs,
  recordWordbookReview,
  requeueForgottenWord,
  toggleWordbookMembership,
} from '../core/srs';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import type {
  AppSettings,
  LayoutMode,
  ReviewRating,
  StoryMode,
  WordDerivative,
  WordEntry,
} from '../types';

export type WordbookFilter =
  | 'all'
  | 'untagged'
  | 'forgot'
  | 'fuzzy'
  | 'known'
  | 'stubborn';

export interface WordbookPageProps {
  words: WordEntry[];
  settings: AppSettings;
  layoutMode?: LayoutMode;
  onGoTodayStudy: () => void;
  onNavigateCheckPlan: () => void;
  onOpenChapterStory: (chapter: number, mode?: StoryMode) => void;
  onNavigateSettings: () => void;
}

interface ReviewQueueItem {
  id: string;
  requeued?: boolean;
}

function formatIntervalPreview(days: number): string {
  if (days <= 0) return '本轮重考';
  if (days === 1) return '1天后';
  return `${days}天后`;
}

export function WordbookPage({
  words,
  settings,
  layoutMode,
  onGoTodayStudy,
  onNavigateCheckPlan,
  onOpenChapterStory,
  onNavigateSettings,
}: WordbookPageProps) {
  const effectiveLayoutMode = layoutMode ?? settings.layoutMode;
  const isWideLayout = effectiveLayoutMode === 'wide';
  const [filter, setFilter] = useState<WordbookFilter>('all');
  const [detailWordId, setDetailWordId] = useState<string | null>(null);
  const [initialDerivative, setInitialDerivative] = useState<WordDerivative | null>(null);
  const [editingWord, setEditingWord] = useState<WordEntry | null>(null);

  const allWordIds = useMemo(() => new Set(words.map((w) => w.id)), [words]);

  // Stage B Focused Secondary Review Session State
  const [isReviewing, setIsReviewing] = useState(false);
  const [reviewQueue, setReviewQueue] = useState<ReviewQueueItem[]>([]);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [reviewRevealed, setReviewRevealed] = useState(false);
  const [defaultExpanded, setDefaultExpanded] = useState(false);
  const [reviewAiOpen, setReviewAiOpen] = useState(false);
  const [radioOpen, setRadioOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [reviewToast, setReviewToast] = useState<string | null>(null);
  const [reviewStats, setReviewStats] = useState({
    total: 0,
    forgot: 0,
    fuzzy: 0,
    known: 0,
  });

  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      stopWordAudio();
    };
  }, []);

  const wordMap = useMemo(() => {
    const map = new Map<string, WordEntry>();
    for (const w of words) map.set(w.id, w);
    return map;
  }, [words]);

  const wordbookWords = useMemo(
    () => words.filter((w) => w.inWordbook),
    [words],
  );

  const counts = useMemo(() => {
    let untagged = 0;
    let forgot = 0;
    let fuzzy = 0;
    let known = 0;
    let stubborn = 0;
    for (const w of wordbookWords) {
      if (w.bookStatus === 'new') untagged += 1;
      else if (w.bookStatus === 'forgot') forgot += 1;
      else if (w.bookStatus === 'fuzzy') fuzzy += 1;
      else if (w.bookStatus === 'known') known += 1;
      if (w.srs.lapses >= 2) stubborn += 1;
    }
    return {
      all: wordbookWords.length,
      untagged,
      forgot,
      fuzzy,
      known,
      stubborn,
    };
  }, [wordbookWords]);

  const filteredWords = useMemo(() => {
    const list = wordbookWords.filter((w) => {
      if (filter === 'untagged') return w.bookStatus === 'new';
      if (filter === 'forgot') return w.bookStatus === 'forgot';
      if (filter === 'fuzzy') return w.bookStatus === 'fuzzy';
      if (filter === 'known') return w.bookStatus === 'known';
      if (filter === 'stubborn') return w.srs.lapses >= 2;
      return true;
    });

    const statusOrder: Record<WordEntry['bookStatus'], number> = {
      forgot: 0,
      new: 1,
      fuzzy: 2,
      known: 3,
    };

    return list.sort((a, b) => {
      const sDiff = statusOrder[a.bookStatus] - statusOrder[b.bookStatus];
      if (sDiff !== 0) return sDiff;
      if (a.srs.lapses !== b.srs.lapses) return b.srs.lapses - a.srs.lapses;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [wordbookWords, filter]);

  const detailWord = useMemo(
    () => (detailWordId ? words.find((w) => w.id === detailWordId) ?? null : null),
    [words, detailWordId],
  );

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setReviewToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setReviewToast(null);
    }, 2600);
  }, []);

  const clearToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setReviewToast(null);
  }, []);

  const startReviewSession = useCallback(() => {
    const sourceList = filteredWords.length > 0 ? filteredWords : wordbookWords;
    if (sourceList.length === 0) return;
    setRadioOpen(false);
    stopWordAudio();
    setReviewQueue(sourceList.map((w) => ({ id: w.id })));
    setReviewIndex(0);
    setReviewRevealed(defaultExpanded);
    setReviewAiOpen(false);
    setReviewStats({ total: 0, forgot: 0, fuzzy: 0, known: 0 });
    clearToast();
    setIsReviewing(true);
  }, [filteredWords, wordbookWords, defaultExpanded, clearToast]);

  const exitReviewSession = useCallback(() => {
    setRadioOpen(false);
    stopWordAudio();
    clearToast();
    setIsReviewing(false);
  }, [clearToast]);

  const currentReviewItem = reviewQueue[reviewIndex] ?? null;
  const currentReviewWord = currentReviewItem
    ? wordMap.get(currentReviewItem.id) ?? null
    : null;
  const isReviewFinished =
    isReviewing && (reviewQueue.length === 0 || reviewIndex >= reviewQueue.length);

  const listRadioWords = useMemo(
    () => filteredWords.filter((w) => w.chopped !== true),
    [filteredWords],
  );

  const reviewRadioWords = useMemo(() => {
    const seen = new Set<string>();
    const list: WordEntry[] = [];
    for (const item of reviewQueue) {
      if (seen.has(item.id)) continue;
      const w = wordMap.get(item.id);
      if (w && w.chopped !== true) {
        seen.add(item.id);
        list.push(w);
      }
    }
    return list;
  }, [reviewQueue, wordMap]);

  const reviewRadioInitialIndex = useMemo(() => {
    if (!currentReviewWord) return 0;
    const idx = reviewRadioWords.findIndex((w) => w.id === currentReviewWord.id);
    return idx >= 0 ? idx : 0;
  }, [reviewRadioWords, currentReviewWord]);

  // Auto-play audio in review mode if enabled
  const currentReviewWordId =
    isReviewing && !isReviewFinished ? (currentReviewWord?.id ?? null) : null;
  const currentReviewWordText =
    isReviewing && !isReviewFinished ? (currentReviewWord?.word ?? null) : null;

  useEffect(() => {
    if (!settings.autoPlayAudio || !currentReviewWordId || !currentReviewWordText) return;
    void playWordAudio(currentReviewWordText, settings.accent);
  }, [currentReviewWordId, currentReviewWordText, settings.autoPlayAudio, settings.accent]);

  const handleReviewRate = useCallback(
    async (rating: ReviewRating) => {
      if (!currentReviewWord || isSubmitting) return;
      setIsSubmitting(true);
      try {
        await recordWordbookReview(currentReviewWord.id, rating);
        setReviewStats((prev) => ({
          total: prev.total + 1,
          forgot: prev.forgot + (rating === 'forgot' ? 1 : 0),
          fuzzy: prev.fuzzy + (rating === 'fuzzy' ? 1 : 0),
          known: prev.known + (rating === 'known' ? 1 : 0),
        }));

        if (rating === 'forgot') {
          setReviewQueue((prev) =>
            requeueForgottenWord(prev, reviewIndex, {
              id: currentReviewWord.id,
              requeued: true,
            }),
          );
          showToast('已标为「忘记」，本轮队尾再考一次');
        } else {
          clearToast();
        }

        setReviewIndex((prev) => prev + 1);
        setReviewRevealed(defaultExpanded);
        setReviewAiOpen(false);
      } finally {
        setIsSubmitting(false);
      }
    },
    [
      currentReviewWord,
      isSubmitting,
      reviewIndex,
      defaultExpanded,
      showToast,
      clearToast,
    ],
  );

  useKeyboardShortcuts(
    {
      Space: () => {
        if (!currentReviewWord) return;
        setReviewRevealed((prev) => !prev);
      },
      '1': () => {
        void handleReviewRate('forgot');
      },
      '2': () => {
        void handleReviewRate('fuzzy');
      },
      '3': () => {
        void handleReviewRate('known');
      },
      a: () => {
        if (!currentReviewWord) return;
        void playWordAudio(currentReviewWord.word, 'uk');
      },
      s: () => {
        if (!currentReviewWord) return;
        void playWordAudio(currentReviewWord.word, 'us');
      },
      d: () => {
        if (!currentReviewWord) return;
        setReviewRevealed(true);
        setReviewAiOpen((prev) => !prev);
      },
    },
    {
      enabled:
        isReviewing &&
        !isReviewFinished &&
        currentReviewWord !== null &&
        editingWord === null &&
        detailWord === null &&
        initialDerivative === null,
    },
  );

  const intervalPreviews = useMemo(() => {
    if (!currentReviewWord) {
      return { forgot: '本轮重考', fuzzy: '1天后', known: '1天后' };
    }
    const fuzzyNext = calculateNextSrs(currentReviewWord.srs, 'fuzzy');
    const knownNext = calculateNextSrs(currentReviewWord.srs, 'known');
    return {
      forgot: '本轮重考',
      fuzzy: formatIntervalPreview(fuzzyNext.srs.intervalDays),
      known: formatIntervalPreview(knownNext.srs.intervalDays),
    };
  }, [currentReviewWord]);

  const handleInlineRate = async (
    e: React.MouseEvent,
    word: WordEntry,
    rating: ReviewRating,
  ) => {
    e.stopPropagation();
    if (word.bookStatus === rating) {
      return;
    }
    await recordWordbookReview(word.id, rating);
  };

  const handleRemoveFromWordbook = async (e: React.MouseEvent, wordId: string) => {
    e.stopPropagation();
    await toggleWordbookMembership(wordId, false);
  };

  const filterTabs: Array<{ id: WordbookFilter; label: string; count: number }> = [
    { id: 'all', label: '全部', count: counts.all },
    { id: 'untagged', label: '未打标', count: counts.untagged },
    { id: 'forgot', label: '忘记', count: counts.forgot },
    { id: 'fuzzy', label: '模糊', count: counts.fuzzy },
    { id: 'known', label: '认识', count: counts.known },
    { id: 'stubborn', label: '高频遗忘', count: counts.stubborn },
  ];

  // === Focused Stage B Secondary Review Session View ===
  if (isReviewing) {
    const progressPct =
      reviewQueue.length === 0
        ? 100
        : Math.min(100, Math.round((reviewIndex / reviewQueue.length) * 100));

    return (
      <div
        className={`mx-auto flex min-h-[calc(100dvh-132px)] w-full max-w-2xl flex-1 flex-col gap-3 ${
          radioOpen ? 'pb-36' : ''
        }`}
        data-testid="wordbook-review-session"
      >
        {/* Review Session Top Strip */}
        <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-2.5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={exitReviewSession}
              data-testid="btn-exit-wordbook-review"
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl px-2 text-xs font-semibold text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              返回生词本
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setRadioOpen((prev) => !prev)}
                aria-pressed={radioOpen}
                data-testid="wordbook-btn-radio"
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition-colors ${
                  radioOpen
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[var(--brand-primary)] hover:text-[var(--brand-ink)]'
                }`}
              >
                <Headphones className="h-3.5 w-3.5 shrink-0" />
                <span>随身听</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setDefaultExpanded((prev) => {
                    const next = !prev;
                    if (next) setReviewRevealed(true);
                    return next;
                  });
                }}
                aria-pressed={defaultExpanded}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 text-xs font-medium ${
                  defaultExpanded
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)]'
                }`}
              >
                {defaultExpanded ? (
                  <Eye className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{defaultExpanded ? '默认展开：开' : '默认展开：关'}</span>
              </button>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 text-xs">
            <span className="truncate font-semibold text-[var(--ink-primary)]">
              二次打标复习 ({Math.min(reviewIndex, reviewQueue.length)}/{reviewQueue.length})
            </span>
          </div>

          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full rounded-full bg-[var(--brand-primary)] transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </section>

        {reviewToast && (
          <div
            role="status"
            aria-live="polite"
            data-testid="wordbook-review-toast"
            className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-center text-xs font-medium text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200"
          >
            {reviewToast}
          </div>
        )}

        {isReviewFinished || !currentReviewWord ? (
          <section
            className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-8 text-center shadow-xs"
            data-testid="wordbook-review-complete"
          >
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h2 className="font-oxford text-xl font-bold text-[var(--ink-primary)]">
              本轮生词本二次打标完成！
            </h2>
            <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">
              共评估 {reviewStats.total} 次：认识 {reviewStats.known} · 模糊 {reviewStats.fuzzy} ·
              忘记 {reviewStats.forgot}
            </p>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              新的打标结果已同步，可直接生成针对性的 AI 抽查计划（听音拼写 / 看英释义 / 看义拼写）
            </p>

            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
              <button
                type="button"
                onClick={onNavigateCheckPlan}
                data-testid="btn-review-complete-check-plan"
                className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                <Sparkles className="h-4 w-4" />
                <span>生成 AI 抽查计划</span>
              </button>
              <button
                type="button"
                onClick={startReviewSession}
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 text-sm font-semibold text-[var(--ink-primary)]"
              >
                <RotateCcw className="h-4 w-4" />
                <span>再复习一轮</span>
              </button>
              <button
                type="button"
                onClick={exitReviewSession}
                className="inline-flex min-h-[46px] items-center justify-center rounded-xl border border-[var(--border-hairline)] px-4 text-sm font-medium text-[var(--ink-secondary)]"
              >
                返回列表
              </button>
            </div>
          </section>
        ) : (
          <>
            <article
              className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs sm:p-5"
              data-testid="wordbook-review-card"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {currentReviewItem?.requeued ? (
                    <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300">
                      本轮队尾重考
                    </span>
                  ) : (
                    <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                      第 {currentReviewWord.chapter} 章生词
                    </span>
                  )}
                  {!reviewRevealed && (
                    <FrequencyBadge frequency={currentReviewWord.frequency} />
                  )}
                  <BookStatusBadge status={currentReviewWord.bookStatus} inWordbook />
                </div>

                {currentReviewWord.srs.lapses >= 2 && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                    <AlertTriangle className="h-3 w-3" />
                    遗忘 {currentReviewWord.srs.lapses} 次
                  </span>
                )}
              </div>

              <div className="mt-4 flex flex-col items-start gap-3">
                <h2
                  className="font-oxford break-words text-3xl font-bold tracking-tight text-[var(--ink-primary)] sm:text-4xl"
                  data-testid="wordbook-review-headword"
                >
                  {currentReviewWord.word}
                </h2>
                <DualAudioButtons
                  word={currentReviewWord.word}
                  phonetics={currentReviewWord.phonetics}
                  preferredAccent={settings.accent}
                  showPhonetics={settings.showPhonetics}
                />
              </div>

              <div className="mt-4">
                {!reviewRevealed ? (
                  <button
                    type="button"
                    onClick={() => setReviewRevealed(true)}
                    data-testid="wordbook-review-reveal"
                    className="flex min-h-[164px] w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-6 text-center transition-colors hover:border-[var(--brand-primary)]"
                  >
                    <div className="flex flex-wrap justify-center gap-1.5">
                      {currentReviewWord.pos.map((tag) => (
                        <PosBadge key={tag} pos={tag} size="sm" />
                      ))}
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-[var(--ink-primary)]">
                        点击此处
                        {isWideLayout && (
                          <span className="hidden md:[@media(hover:hover)_and_(pointer:fine)]:inline">
                            或按 Space{' '}
                          </span>
                        )}
                        查看释义，再进行二次打标
                      </p>
                      {isWideLayout && (
                        <p className="hidden text-xs text-[var(--ink-muted)] md:block">
                          桌面端快捷键：Space 翻面 · 1 忘记 · 2 模糊 · 3 认识 · A/S 英美音
                        </p>
                      )}
                    </div>
                  </button>
                ) : (
                  <WordAttributesCard
                    word={currentReviewWord}
                    preferredAccent={settings.accent}
                    showPhonetics={settings.showPhonetics}
                    showPronunciation={false}
                    showPosOverview={false}
                    showShortcutHints={isWideLayout}
                    aiOpen={reviewAiOpen}
                    onToggleAi={() => setReviewAiOpen((prev) => !prev)}
                    onNavigateSettings={onNavigateSettings}
                    allWordIds={allWordIds}
                    highlightStubbornMnemonic={currentReviewWord.srs.lapses >= 2}
                    onSelectDerivative={(derivative) => {
                      setDetailWordId(currentReviewWord.id);
                      setInitialDerivative(derivative);
                    }}
                  />
                )}
              </div>
            </article>

            {/* Stage B Sticky Single-Hand Secondary Rating Dock (忘记 / 模糊 / 认识) */}
            <section
              className="sticky bottom-[calc(60px+env(safe-area-inset-bottom,0px))] z-20 -mx-3.5 mt-auto -mb-3 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 px-3.5 py-2.5 backdrop-blur-md sm:-mx-4 sm:px-4 md:mx-0 md:mb-0 md:rounded-2xl md:border md:bg-[var(--bg-card)]/95 md:px-3 md:shadow-sm"
              aria-label="生词本二次打标"
              data-testid="wordbook-rating-bar"
            >
              <div className="grid grid-cols-3 gap-2.5">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleReviewRate('forgot')}
                  data-testid="rate-forgot"
                  className="flex min-h-[54px] flex-col items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 px-2 py-2 text-rose-800 transition-transform hover:border-rose-400 active:scale-[0.98] disabled:opacity-60 dark:border-rose-800/80 dark:bg-rose-950/60 dark:text-rose-200"
                >
                  <span className="flex items-center gap-1 text-sm font-bold">
                    忘记
                    {isWideLayout && (
                      <kbd className="hidden rounded bg-rose-100 px-1 py-0.5 font-mono text-[10px] font-semibold text-rose-700 md:inline dark:bg-rose-900/70 dark:text-rose-200">
                        1
                      </kbd>
                    )}
                  </span>
                  <span className="mt-0.5 text-[11px] opacity-80">
                    {intervalPreviews.forgot}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleReviewRate('fuzzy')}
                  data-testid="rate-fuzzy"
                  className="flex min-h-[54px] flex-col items-center justify-center rounded-2xl border border-amber-300/90 bg-amber-50 px-2 py-2 text-amber-900 transition-transform hover:border-amber-500 active:scale-[0.98] disabled:opacity-60 dark:border-amber-700/80 dark:bg-amber-950/60 dark:text-amber-200"
                >
                  <span className="flex items-center gap-1 text-sm font-bold">
                    模糊
                    {isWideLayout && (
                      <kbd className="hidden rounded bg-amber-100 px-1 py-0.5 font-mono text-[10px] font-semibold text-amber-800 md:inline dark:bg-amber-900/70 dark:text-amber-200">
                        2
                      </kbd>
                    )}
                  </span>
                  <span className="mt-0.5 text-[11px] opacity-80">
                    {intervalPreviews.fuzzy}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => void handleReviewRate('known')}
                  data-testid="rate-known"
                  className="flex min-h-[54px] flex-col items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 px-2 py-2 text-emerald-800 transition-transform hover:border-emerald-400 active:scale-[0.98] disabled:opacity-60 dark:border-emerald-800/80 dark:bg-emerald-950/60 dark:text-emerald-200"
                >
                  <span className="flex items-center gap-1 text-sm font-bold">
                    认识
                    {isWideLayout && (
                      <kbd className="hidden rounded bg-emerald-100 px-1 py-0.5 font-mono text-[10px] font-semibold text-emerald-800 md:inline dark:bg-emerald-900/70 dark:text-emerald-200">
                        3
                      </kbd>
                    )}
                  </span>
                  <span className="mt-0.5 text-[11px] opacity-80">
                    {intervalPreviews.known}
                  </span>
                </button>
              </div>
            </section>
          </>
        )}

        <CommuterRadioBar
          words={reviewRadioWords}
          initialIndex={reviewRadioInitialIndex}
          accent={settings.accent}
          isOpen={radioOpen}
          onClose={() => setRadioOpen(false)}
          playSentence={(sentence, accent, rate, onEnd) =>
            playSentenceAudio(sentence, { accent, rate, onEnd })
          }
        />

        <WordDetailSheet
          word={detailWord}
          initialDerivative={initialDerivative}
          preferredAccent={settings.accent}
          showPhonetics={settings.showPhonetics}
          allWordIds={allWordIds}
          onClose={() => {
            setDetailWordId(null);
            setInitialDerivative(null);
          }}
          onEdit={(w) => {
            setDetailWordId(null);
            setInitialDerivative(null);
            setEditingWord(w);
          }}
          onOpenChapterStory={onOpenChapterStory}
          onNavigateSettings={onNavigateSettings}
        />

        <WordEditorModal
          isOpen={editingWord !== null}
          initialWord={editingWord}
          words={words}
          onClose={() => setEditingWord(null)}
        />
      </div>
    );
  }

  // === Standard Filterable Wordbook List View ===
  if (wordbookWords.length === 0) {
    return (
      <div
        className="flex min-h-[calc(100dvh-160px)] flex-1 flex-col items-center justify-center py-6"
        data-testid="wordbook-page"
      >
        <section
          className="w-full max-w-md rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-10 text-center shadow-xs"
          data-testid="wordbook-empty-state"
        >
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
            <Bookmark className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-[var(--ink-primary)]">
            生词本暂时为空
          </h2>
          <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-[var(--ink-muted)]">
            在「今日学习」中遇到不熟的词点击「加入生词本」，它们会汇总到这里供你进行「忘记 / 模糊 / 认识」二次打标并驱动 AI 抽查计划。
          </p>
          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={onGoTodayStudy}
              data-testid="btn-wordbook-go-today"
              className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
            >
              <span>去今日学习</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={onNavigateCheckPlan}
              data-testid="btn-wordbook-check-plan"
              className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 text-xs font-semibold text-[var(--brand-ink)] hover:border-[var(--brand-primary)]"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>直接去 AI 抽查计划</span>
            </button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div
      className={`space-y-3.5 ${radioOpen ? 'pb-36' : ''}`}
      data-testid="wordbook-page"
    >
      {/* Top Clear Stage B Header + 2 Prominent CTAs */}
      <section className="space-y-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-[var(--ink-primary)]">
              生词本复习 · 二次打标
            </h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-muted)]">
              打标结果（忘记 / 模糊 / 认识）将直接驱动 AI 抽查计划 · 共 {counts.all} 词（未打标{' '}
              {counts.untagged} · 忘记 {counts.forgot} · 模糊 {counts.fuzzy} · 认识 {counts.known}）
            </p>
          </div>

          <button
            type="button"
            onClick={() => setRadioOpen((prev) => !prev)}
            aria-pressed={radioOpen}
            data-testid="wordbook-btn-radio"
            className={`inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-xs font-semibold transition-colors ${
              radioOpen
                ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[var(--brand-primary)] hover:text-[var(--brand-ink)]'
            }`}
          >
            <Headphones className="h-3.5 w-3.5 shrink-0" />
            <span>随身听</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={wordbookWords.length === 0}
            onClick={startReviewSession}
            data-testid="btn-start-wordbook-review"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-45"
          >
            <Play className="h-3.5 w-3.5 shrink-0" />
            <span>开始生词本复习（二次打标）</span>
          </button>

          <button
            type="button"
            onClick={onNavigateCheckPlan}
            data-testid="btn-wordbook-check-plan"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 text-xs font-semibold text-[var(--brand-ink)] hover:border-[var(--brand-primary)]"
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>生成 AI 抽查计划</span>
          </button>
        </div>
      </section>

      {/* Filter Pills */}
      <div
        className="flex flex-wrap gap-1.5 pb-0.5"
        data-testid="wordbook-filter-bar"
      >
        {filterTabs.map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              aria-pressed={active}
              data-testid={`wordbook-filter-${tab.id}`}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                active
                  ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                  active
                    ? 'bg-white/20 text-white'
                    : 'bg-[var(--bg-subtle)] text-[var(--ink-muted)]'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Empty Filter State or Word List */}
      {filteredWords.length === 0 ? (
        <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-8 text-center">
          <p className="text-sm font-medium text-[var(--ink-primary)]">
            该分类下暂无词条
          </p>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className="mt-3 min-h-[44px] rounded-xl border border-[var(--border-strong)] px-4 text-xs font-semibold text-[var(--ink-primary)]"
          >
            查看全部生词本 ({counts.all})
          </button>
        </section>
      ) : (
        <div className="space-y-2.5" data-testid="wordbook-list">
          {filteredWords.map((word) => {
            const firstMeaning = word.posMeanings[0];
            const patternItem = word.posMeanings.find(
              (m) => (m.pos === 'vi.' || m.pos === 'vt.') && m.pattern,
            );

            return (
              <article
                key={word.id}
                role="button"
                tabIndex={0}
                onClick={() => setDetailWordId(word.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setDetailWordId(word.id);
                  }
                }}
                data-testid={`wordbook-item-${word.id}`}
                className="space-y-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="font-oxford text-lg font-bold text-[var(--ink-primary)]">
                        {word.word}
                      </h3>
                      <FrequencyBadge frequency={word.frequency} size="xs" />
                      <BookStatusBadge status={word.bookStatus} inWordbook />
                      {word.srs.lapses >= 2 && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                          <AlertTriangle className="h-3 w-3" />
                          遗忘 {word.srs.lapses} 次
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {word.pos.map((tag) => (
                        <PosBadge key={tag} pos={tag} size="xs" />
                      ))}
                      {patternItem?.pattern && (
                        <UsagePatternPill
                          pos={patternItem.pos}
                          pattern={patternItem.pattern}
                          compact
                        />
                      )}
                    </div>

                    {firstMeaning && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-[var(--ink-secondary)]">
                        {firstMeaning.meaning}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <AudioButton
                      word={word.word}
                      accent={settings.accent}
                      showPhonetic={false}
                      size="sm"
                      stopPropagation
                      testId={`wordbook-audio-${word.id}`}
                    />
                    <button
                      type="button"
                      onClick={(e) => void handleRemoveFromWordbook(e, word.id)}
                      aria-label={`将 ${word.word} 移出生词本`}
                      title="移出生词本"
                      className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Direct Inline Secondary Tagging (忘记 / 模糊 / 认识) */}
                <div className="grid grid-cols-3 gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
                  {(
                    [
                      {
                        rating: 'forgot',
                        label: '忘记',
                        activeClass:
                          'border-rose-400 bg-rose-50 text-rose-800 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-200',
                      },
                      {
                        rating: 'fuzzy',
                        label: '模糊',
                        activeClass:
                          'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-200',
                      },
                      {
                        rating: 'known',
                        label: '认识',
                        activeClass:
                          'border-emerald-400 bg-emerald-50 text-emerald-800 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-200',
                      },
                    ] as const
                  ).map((btn) => {
                    const isCurrent = word.bookStatus === btn.rating;
                    return (
                      <button
                        key={btn.rating}
                        type="button"
                        aria-pressed={isCurrent}
                        onClick={(e) => void handleInlineRate(e, word, btn.rating)}
                        data-testid={`wordbook-retag-${word.id}-${btn.rating}`}
                        className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors ${
                          isCurrent
                            ? btn.activeClass
                            : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        {btn.label}
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <WordDetailSheet
        word={detailWord}
        initialDerivative={initialDerivative}
        preferredAccent={settings.accent}
        showPhonetics={settings.showPhonetics}
        allWordIds={allWordIds}
        onClose={() => {
          setDetailWordId(null);
          setInitialDerivative(null);
        }}
        onEdit={(w) => {
          setDetailWordId(null);
          setInitialDerivative(null);
          setEditingWord(w);
        }}
        onOpenChapterStory={onOpenChapterStory}
        onNavigateSettings={onNavigateSettings}
      />

      <CommuterRadioBar
        words={listRadioWords}
        initialIndex={0}
        accent={settings.accent}
        isOpen={radioOpen}
        onClose={() => setRadioOpen(false)}
        playSentence={(sentence, accent, rate, onEnd) =>
          playSentenceAudio(sentence, { accent, rate, onEnd })
        }
      />

      <WordEditorModal
        isOpen={editingWord !== null}
        initialWord={editingWord}
        words={words}
        onClose={() => setEditingWord(null)}
      />
    </div>
  );
}
