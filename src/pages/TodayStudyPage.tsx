import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  Pencil,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { WordAiPanel } from '../components/ai/WordAiPanel';
import { DualAudioButtons } from '../components/word/AudioButton';
import { PosBadge, UsagePatternPill } from '../components/word/PosBadge';
import { WordEditorModal } from '../components/word/WordEditorModal';
import { playWordAudio } from '../core/audio';
import {
  buildChapterSummaries,
  buildTodayQueue,
  calculateNextSrs,
  recordWordReview,
  requeueForgottenWord,
} from '../core/srs';
import { db } from '../db';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import {
  TOPIC_LABELS,
  type AppSettings,
  type ReviewRating,
  type WordEntry,
} from '../types';

export interface WordbookFocusSession {
  key: string;
  label: string;
  wordIds: string[];
}

export interface TodayStudyPageProps {
  words: WordEntry[];
  settings: AppSettings;
  selectedChapter: number | null;
  onSelectChapter: (chapter: number | null) => void;
  focusSession: WordbookFocusSession | null;
  onExitFocusSession: () => void;
  onOpenStudio: (chapter: number, subTab?: 'story' | 'dictation' | 'recall') => void;
  onOpenWordbook: () => void;
  onNavigateSettings: () => void;
}

interface StudyQueueItem {
  id: string;
  origin: 'due' | 'new' | 'requeue' | 'wordbook';
}

function formatIntervalPreview(days: number): string {
  if (days <= 0) return '本轮重考';
  if (days === 1) return '1天后';
  return `${days}天后`;
}

export function TodayStudyPage({
  words,
  settings,
  selectedChapter,
  onSelectChapter,
  focusSession,
  onExitFocusSession,
  onOpenStudio,
  onOpenWordbook,
  onNavigateSettings,
}: TodayStudyPageProps) {
  const [sessionQueue, setSessionQueue] = useState<StudyQueueItem[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [activeChapter, setActiveChapter] = useState<number | null>(selectedChapter);
  const [defaultExpanded, setDefaultExpanded] = useState(false);
  const [isRevealed, setIsRevealed] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [editingWord, setEditingWord] = useState<WordEntry | null>(null);
  const [sessionStats, setSessionStats] = useState({
    reviewed: 0,
    known: 0,
    fuzzy: 0,
    forgot: 0,
  });
  const [sessionNonce, setSessionNonce] = useState(0);

  const initializedKeyRef = useRef<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const wordMap = useMemo(() => {
    const map = new Map<string, WordEntry>();
    for (const w of words) {
      map.set(w.id, w);
    }
    return map;
  }, [words]);

  const chapterSummaries = useMemo(() => buildChapterSummaries(words), [words]);

  const sessionKey = focusSession
    ? `focus:${focusSession.key}:${sessionNonce}`
    : `daily:${selectedChapter ?? 'auto'}:${sessionNonce}`;

  useEffect(() => {
    if (words.length === 0) return;
    if (initializedKeyRef.current === sessionKey) return;

    initializedKeyRef.current = sessionKey;

    if (focusSession) {
      const validIds = focusSession.wordIds.filter((id) => wordMap.has(id));
      setSessionQueue(validIds.map((id) => ({ id, origin: 'wordbook' })));
      setActiveChapter(null);
    } else {
      const built = buildTodayQueue(words, {
        dailyNewLimit: settings.dailyNewLimit,
        targetChapter: selectedChapter,
      });
      const items: StudyQueueItem[] = [
        ...built.dueQueue.map((w) => ({ id: w.id, origin: 'due' as const })),
        ...built.newChapterQueue.map((w) => ({ id: w.id, origin: 'new' as const })),
      ];
      setSessionQueue(items);
      setActiveChapter(built.activeChapter);
    }

    setCurrentIndex(0);
    setIsRevealed(defaultExpanded);
    setAiOpen(false);
    setToastMessage(null);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setSessionStats({ reviewed: 0, known: 0, fuzzy: 0, forgot: 0 });
  }, [
    words,
    wordMap,
    sessionKey,
    focusSession,
    selectedChapter,
    settings.dailyNewLimit,
    defaultExpanded,
  ]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const clearToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMessage(null);
  }, []);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastMessage(null);
    }, 3000);
  }, []);

  const currentItem = sessionQueue[currentIndex] ?? null;
  const currentWord = currentItem ? wordMap.get(currentItem.id) ?? null : null;
  const isFinished = sessionQueue.length === 0 || currentIndex >= sessionQueue.length;

  const currentWordId = currentWord?.id ?? null;
  const currentWordText = currentWord?.word ?? null;

  useEffect(() => {
    if (!settings.autoPlayAudio || !currentWordId || !currentWordText) return;
    void playWordAudio(currentWordText, settings.accent);
  }, [currentWordId, currentWordText, settings.autoPlayAudio, settings.accent]);

  const handleToggleBookmark = useCallback(async () => {
    if (!currentWord) return;
    const nextInWordbook = !currentWord.inWordbook;
    await db.words.update(currentWord.id, {
      inWordbook: nextInWordbook,
      updatedAt: new Date().toISOString(),
    });
    showToast(nextInWordbook ? '已加入单词本' : '已移出单词本');
  }, [currentWord, showToast]);

  const handleRate = useCallback(
    async (rating: ReviewRating) => {
      if (!currentWord || isSubmitting) return;
      setIsSubmitting(true);
      try {
        const result = await recordWordReview(currentWord.id, rating);
        setSessionStats((prev) => ({
          reviewed: prev.reviewed + 1,
          known: prev.known + (rating === 'known' ? 1 : 0),
          fuzzy: prev.fuzzy + (rating === 'fuzzy' ? 1 : 0),
          forgot: prev.forgot + (rating === 'forgot' ? 1 : 0),
        }));

        if (rating === 'forgot' || result?.requeueInSession) {
          setSessionQueue((prev) =>
            requeueForgottenWord(prev, currentIndex, {
              id: currentWord.id,
              origin: 'requeue',
            }),
          );
          showToast('已加入单词本，本轮队尾再考一次');
        } else {
          clearToast();
        }

        setCurrentIndex((prev) => prev + 1);
        setIsRevealed(defaultExpanded);
        setAiOpen(false);
      } finally {
        setIsSubmitting(false);
      }
    },
    [currentWord, currentIndex, isSubmitting, defaultExpanded, showToast, clearToast],
  );

  const handleStep = useCallback(
    (delta: number) => {
      const nextIndex = currentIndex + delta;
      if (nextIndex < 0 || nextIndex >= sessionQueue.length) return;
      clearToast();
      setCurrentIndex(nextIndex);
      setIsRevealed(defaultExpanded);
      setAiOpen(false);
    },
    [currentIndex, sessionQueue.length, defaultExpanded, clearToast],
  );

  useKeyboardShortcuts(
    {
      Space: () => {
        if (!currentWord) return;
        setIsRevealed((prev) => !prev);
      },
      '1': () => {
        void handleRate('forgot');
      },
      '2': () => {
        void handleRate('fuzzy');
      },
      '3': () => {
        void handleRate('known');
      },
      a: () => {
        if (!currentWord) return;
        void playWordAudio(currentWord.word, 'uk');
      },
      s: () => {
        if (!currentWord) return;
        void playWordAudio(currentWord.word, 'us');
      },
      d: () => {
        if (!currentWord) return;
        setIsRevealed(true);
        setAiOpen((prev) => !prev);
      },
      '[': () => handleStep(-1),
      ']': () => handleStep(1),
    },
    { enabled: !isFinished && editingWord === null },
  );

  // Derived progress metrics
  const remainingSlice = sessionQueue.slice(currentIndex);
  const remainingDueCount = remainingSlice.filter(
    (item) => item.origin === 'due' || item.origin === 'requeue',
  ).length;
  const activeChapterSummary =
    chapterSummaries.find((c) => c.chapter === activeChapter) ?? chapterSummaries[0] ?? null;
  const chapterLearnedCount = activeChapterSummary
    ? activeChapterSummary.total - activeChapterSummary.newCount
    : 0;

  const progressPercent =
    sessionQueue.length === 0
      ? 100
      : Math.min(100, Math.round((currentIndex / sessionQueue.length) * 100));

  const nextUnfinishedChapter = useMemo(() => {
    const unfinished = chapterSummaries.filter((c) => c.newCount > 0);
    if (unfinished.length === 0) return null;
    const afterCurrent = unfinished.find((c) => c.chapter > (activeChapter ?? 0));
    return afterCurrent ?? unfinished[0];
  }, [chapterSummaries, activeChapter]);

  const intervalPreviews = useMemo(() => {
    if (!currentWord) {
      return { forgot: '本轮重考', fuzzy: '1天后', known: '1天后' };
    }
    const fuzzyNext = calculateNextSrs(currentWord.srs, 'fuzzy');
    const knownNext = calculateNextSrs(currentWord.srs, 'known');
    return {
      forgot: '本轮重考',
      fuzzy: formatIntervalPreview(fuzzyNext.srs.intervalDays),
      known: formatIntervalPreview(knownNext.srs.intervalDays),
    };
  }, [currentWord]);

  const handleToggleDefaultExpanded = () => {
    setDefaultExpanded((prev) => {
      const next = !prev;
      if (next) setIsRevealed(true);
      return next;
    });
  };

  const handleChapterChange = (nextChapterValue: string) => {
    clearToast();
    if (focusSession) {
      onExitFocusSession();
    }
    const parsed = nextChapterValue === 'auto' ? null : Number(nextChapterValue);
    onSelectChapter(Number.isFinite(parsed) ? parsed : null);
  };

  const handleContinueNextChapter = () => {
    clearToast();
    if (focusSession) {
      onExitFocusSession();
    }
    if (nextUnfinishedChapter) {
      onSelectChapter(nextUnfinishedChapter.chapter);
      setSessionNonce((n) => n + 1);
    }
  };

  const wordbookAlertCount = useMemo(
    () =>
      words.filter(
        (w) => w.inWordbook && (w.bookStatus === 'forgot' || w.bookStatus === 'fuzzy'),
      ).length,
    [words],
  );

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3" data-testid="today-study-page">
      {/* Top Concise Progress & Chapter Control Strip */}
      <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {focusSession ? (
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex shrink-0 items-center rounded-md bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                {focusSession.label}
              </span>
              <span className="truncate text-xs text-[var(--ink-secondary)]">
                剩余 {Math.max(0, sessionQueue.length - currentIndex)} 词
              </span>
            </div>
          ) : (
            <div
              className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)]"
              data-testid="today-progress-strip"
            >
              <span
                className={`rounded-md px-1.5 py-0.5 font-semibold ${
                  remainingDueCount > 0
                    ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                }`}
              >
                先清旧词 ({remainingDueCount})
              </span>
              <ArrowRight className="h-3 w-3 shrink-0 opacity-60" />
              {activeChapterSummary ? (
                <span className="truncate text-[var(--ink-primary)]">
                  第 {activeChapterSummary.chapter} 章新词 ({chapterLearnedCount}/
                  {activeChapterSummary.total})
                </span>
              ) : (
                <span>全部章节已学完</span>
              )}
            </div>
          )}

          <div className="flex shrink-0 items-center gap-1.5">
            {focusSession ? (
              <button
                type="button"
                onClick={onExitFocusSession}
                className="min-h-[36px] rounded-lg border border-[var(--border-hairline)] px-2.5 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                返回今日队列
              </button>
            ) : (
              <select
                aria-label="切换学习章节"
                value={selectedChapter === null ? 'auto' : String(selectedChapter)}
                onChange={(e) => handleChapterChange(e.target.value)}
                data-testid="today-chapter-select"
                className="min-h-[36px] max-w-[144px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-base sm:text-xs font-medium text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
              >
                <option value="auto">自动推进章节</option>
                {chapterSummaries.map((ch) => (
                  <option key={ch.chapter} value={ch.chapter}>
                    第 {ch.chapter} 章 ({ch.total - ch.newCount}/{ch.total})
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={handleToggleDefaultExpanded}
              aria-pressed={defaultExpanded}
              data-testid="toggle-default-expanded"
              title={defaultExpanded ? '已开启默认展开释义' : '默认隐藏释义以主动回忆'}
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors ${
                defaultExpanded
                  ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)]'
              }`}
            >
              {defaultExpanded ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              <span>默认展开</span>
            </button>
          </div>
        </div>

        {/* Calm Hairline Progress Bar */}
        <div className="mt-2.5 flex items-center gap-2">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full rounded-full bg-[var(--brand-primary)] transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <span className="shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
            {Math.min(currentIndex, sessionQueue.length)}/{sessionQueue.length}
          </span>
        </div>
      </section>

      {/* Inline Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          data-testid="study-toast"
          className="rounded-xl border border-amber-300/80 bg-amber-50 px-3.5 py-2 text-center text-xs font-medium text-amber-900 shadow-xs dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-200"
        >
          {toastMessage}
        </div>
      )}

      {/* Main Study Card or Completion View */}
      {isFinished || !currentWord ? (
        <section
          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-8 text-center shadow-xs"
          data-testid="study-complete-card"
        >
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            <CheckCircle2 className="h-6 w-6" />
          </div>
          <h2 className="font-oxford text-xl font-bold text-[var(--ink-primary)]">
            {focusSession ? '本轮单词本速刷已完成' : '本轮背词任务已完成'}
          </h2>
          <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">
            {sessionStats.reviewed > 0
              ? `本轮共完成 ${sessionStats.reviewed} 次评估：认识 ${sessionStats.known} · 模糊 ${sessionStats.fuzzy} · 忘记 ${sessionStats.forgot}`
              : '今日到期旧词与当前章节新词已全部清空，可以继续推进下一章或进入语境故事巩固。'}
          </p>

          <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:justify-center">
            {nextUnfinishedChapter && (
              <button
                type="button"
                onClick={handleContinueNextChapter}
                data-testid="btn-continue-next-chapter"
                className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                <span>继续第 {nextUnfinishedChapter.chapter} 章新词</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenStudio(activeChapter ?? 1, 'story')}
              data-testid="btn-complete-open-studio"
              className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-5 text-sm font-semibold text-[var(--ink-primary)] hover:border-[var(--brand-primary)]"
            >
              <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span>去本章 AI 故事 &amp; 听写巩固</span>
            </button>
            {wordbookAlertCount > 0 && (
              <button
                type="button"
                onClick={onOpenWordbook}
                className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[var(--border-hairline)] px-4 text-sm font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <RotateCcw className="h-4 w-4" />
                <span>单词本二刷 ({wordbookAlertCount})</span>
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          <article
            className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs sm:p-5"
            data-testid="study-card"
          >
            {/* Card Top Meta Row */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {currentItem?.origin === 'requeue' ? (
                  <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300">
                    本轮重考
                  </span>
                ) : currentItem?.origin === 'due' ? (
                  <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300">
                    到期复习
                  </span>
                ) : currentItem?.origin === 'wordbook' ? (
                  <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300">
                    单词本速刷
                  </span>
                ) : (
                  <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                    第 {currentWord.chapter} 章新词
                  </span>
                )}

                {currentWord.isHighFreq && (
                  <span className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                    高频
                  </span>
                )}

                {currentWord.topics[0] && (
                  <span className="rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--ink-muted)]">
                    {TOPIC_LABELS[currentWord.topics[0]]}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleToggleBookmark}
                aria-label={currentWord.inWordbook ? '移出单词本' : '加入单词本'}
                data-testid="study-bookmark-btn"
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                  currentWord.inWordbook
                    ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                    : 'border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                {currentWord.inWordbook ? (
                  <>
                    <BookmarkCheck className="h-4 w-4" />
                    <span className="hidden sm:inline">已在单词本</span>
                  </>
                ) : (
                  <>
                    <Bookmark className="h-4 w-4" />
                    <span className="hidden sm:inline">加入单词本</span>
                  </>
                )}
              </button>
            </div>

            {/* Headword + Dual Audio */}
            <div className="mt-4 flex flex-col items-start gap-3">
              <h2
                className="font-oxford break-words text-3xl font-bold tracking-tight text-[var(--ink-primary)] sm:text-4xl"
                data-testid="study-headword"
              >
                {currentWord.word}
              </h2>

              <DualAudioButtons
                word={currentWord.word}
                phonetics={currentWord.phonetics}
                preferredAccent={settings.accent}
                showPhonetics={settings.showPhonetics}
              />
            </div>

            {/* Active Recall Hidden Curtain vs Revealed Meanings */}
            <div className="mt-4">
              {!isRevealed ? (
                <button
                  type="button"
                  onClick={() => setIsRevealed(true)}
                  data-testid="study-reveal-area"
                  className="flex min-h-[168px] w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-6 text-center transition-colors hover:border-[var(--brand-primary)] hover:bg-[var(--brand-soft)]/40"
                >
                  {currentWord.pos.length > 0 && (
                    <div className="flex flex-wrap justify-center gap-1.5">
                      {currentWord.pos.map((tag) => (
                        <PosBadge key={tag} pos={tag} size="sm" />
                      ))}
                    </div>
                  )}
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-[var(--ink-primary)]">
                      点击此处或按 Space 查看释义与搭配
                    </p>
                    <p className="text-xs text-[var(--ink-muted)]">
                      先在脑中回想词性（vt./vi.）与核心中文释义，再核对记忆更牢固
                    </p>
                  </div>
                </button>
              ) : (
                <div className="space-y-3" data-testid="study-revealed-content">
                  {/* POS-Grouped Meanings */}
                  {currentWord.posMeanings.map((item, idx) => (
                    <div
                      key={`${item.pos}-${idx}`}
                      className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <PosBadge pos={item.pos} showHint />
                        {item.pattern && (
                          <UsagePatternPill pos={item.pos} pattern={item.pattern} />
                        )}
                      </div>

                      <p className="text-[15px] font-semibold leading-relaxed text-[var(--ink-primary)]">
                        {item.meaning}
                      </p>

                      {item.englishDef && (
                        <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
                          {item.englishDef}
                        </p>
                      )}

                      {item.collocations && item.collocations.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {item.collocations.map((col, cIdx) => (
                            <span
                              key={cIdx}
                              className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-0.5 text-xs text-[var(--ink-secondary)]"
                            >
                              {col}
                            </span>
                          ))}
                        </div>
                      )}

                      {item.example && (
                        <p className="border-l-2 border-[var(--brand-primary)]/45 pl-2.5 text-xs italic leading-relaxed text-[var(--ink-secondary)]">
                          {item.example}
                        </p>
                      )}
                    </div>
                  ))}

                  {/* Expandable AI Analysis & High-Score Paraphrase */}
                  <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)]">
                    <button
                      type="button"
                      onClick={() => setAiOpen((prev) => !prev)}
                      aria-expanded={aiOpen}
                      data-testid="btn-toggle-ai-panel"
                      className="flex min-h-[46px] w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]/70"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkles className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                        AI 深度解析 &amp; 高分平替
                        <kbd className="ml-1 hidden rounded border border-[var(--border-hairline)] bg-[var(--bg-card)] px-1.5 py-0.5 font-mono text-[10px] font-normal text-[var(--ink-muted)] md:inline">
                          D
                        </kbd>
                      </span>
                      {aiOpen ? (
                        <ChevronUp className="h-4 w-4 text-[var(--ink-muted)]" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-[var(--ink-muted)]" />
                      )}
                    </button>
                    {aiOpen && (
                      <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-card)] p-3">
                        <WordAiPanel
                          word={currentWord}
                          onNavigateSettings={onNavigateSettings}
                        />
                      </div>
                    )}
                  </div>

                  {/* Quick Card Footer Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => onOpenStudio(currentWord.chapter, 'story')}
                      data-testid="btn-goto-chapter-story"
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--brand-ink)] hover:border-[var(--brand-primary)]"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      去第 {currentWord.chapter} 章故事精读
                    </button>

                    <button
                      type="button"
                      onClick={() => setEditingWord(currentWord)}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-xl px-2.5 text-xs font-medium text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      编辑词条
                    </button>
                  </div>
                </div>
              )}
            </div>
          </article>

          {/* Subtle Prev/Next + Desktop Keyboard Legend */}
          <div className="flex items-center justify-between px-1 text-[11px] text-[var(--ink-muted)]">
            <button
              type="button"
              disabled={currentIndex <= 0}
              onClick={() => handleStep(-1)}
              className="inline-flex min-h-[36px] items-center gap-0.5 rounded-lg px-2 hover:bg-[var(--bg-subtle)] disabled:opacity-35"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              上一词
            </button>

            <div className="hidden items-center gap-2.5 md:flex">
              <span>Space 翻面</span>
              <span>1/2/3 标定</span>
              <span>A/S 英美音</span>
              <span>D 解析</span>
              <span>[/] 切换</span>
            </div>

            <button
              type="button"
              disabled={currentIndex >= sessionQueue.length - 1}
              onClick={() => handleStep(1)}
              className="inline-flex min-h-[36px] items-center gap-0.5 rounded-lg px-2 hover:bg-[var(--bg-subtle)] disabled:opacity-35"
            >
              跳过
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Sticky Thumb-Zone 3-Button Rating Dock (pinned cleanly above bottom 5-tab bar) */}
          <section
            className="sticky bottom-[calc(60px+env(safe-area-inset-bottom,0px))] z-20 -mx-3.5 mt-auto border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 px-3.5 py-2.5 backdrop-blur-md sm:-mx-4 sm:px-4 md:mx-0 md:rounded-2xl md:border md:bg-[var(--bg-card)]/95 md:px-3 md:shadow-sm"
            aria-label="记忆程度评估"
            data-testid="study-rating-bar"
          >
            <div className="grid grid-cols-3 gap-2.5">
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleRate('forgot')}
                data-testid="rate-forgot"
                className="flex min-h-[54px] flex-col items-center justify-center rounded-2xl border border-rose-200 bg-rose-50 px-2 py-2 text-rose-800 transition-transform hover:border-rose-400 active:scale-[0.98] disabled:opacity-60 dark:border-rose-800/80 dark:bg-rose-950/55 dark:text-rose-200"
              >
                <span className="flex items-center gap-1 text-sm font-bold">
                  忘记
                  <kbd className="hidden rounded bg-rose-100 px-1 py-0.5 font-mono text-[10px] font-semibold text-rose-700 md:inline dark:bg-rose-900/70 dark:text-rose-200">
                    1
                  </kbd>
                </span>
                <span className="mt-0.5 text-[11px] opacity-80">{intervalPreviews.forgot}</span>
              </button>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleRate('fuzzy')}
                data-testid="rate-fuzzy"
                className="flex min-h-[54px] flex-col items-center justify-center rounded-2xl border border-amber-300/90 bg-amber-50 px-2 py-2 text-amber-900 transition-transform hover:border-amber-500 active:scale-[0.98] disabled:opacity-60 dark:border-amber-700/80 dark:bg-amber-950/55 dark:text-amber-200"
              >
                <span className="flex items-center gap-1 text-sm font-bold">
                  模糊
                  <kbd className="hidden rounded bg-amber-100 px-1 py-0.5 font-mono text-[10px] font-semibold text-amber-800 md:inline dark:bg-amber-900/70 dark:text-amber-200">
                    2
                  </kbd>
                </span>
                <span className="mt-0.5 text-[11px] opacity-80">{intervalPreviews.fuzzy}</span>
              </button>

              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleRate('known')}
                data-testid="rate-known"
                className="flex min-h-[54px] flex-col items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50 px-2 py-2 text-emerald-800 transition-transform hover:border-emerald-400 active:scale-[0.98] disabled:opacity-60 dark:border-emerald-800/80 dark:bg-emerald-950/55 dark:text-emerald-200"
              >
                <span className="flex items-center gap-1 text-sm font-bold">
                  认识
                  <kbd className="hidden rounded bg-emerald-100 px-1 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 md:inline dark:bg-emerald-900/70 dark:text-emerald-200">
                    3
                  </kbd>
                </span>
                <span className="mt-0.5 text-[11px] opacity-80">{intervalPreviews.known}</span>
              </button>
            </div>
          </section>
        </>
      )}

      <WordEditorModal
        isOpen={editingWord !== null}
        initialWord={editingWord}
        onClose={() => setEditingWord(null)}
      />
    </div>
  );
}
