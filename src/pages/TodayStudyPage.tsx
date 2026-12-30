import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Globe2,
  Headphones,
  Newspaper,
  Pencil,
  RotateCcw,
  Scissors,
  Sparkles,
} from 'lucide-react';
import { DualAudioButtons } from '../components/word/AudioButton';
import { CommuterRadioBar } from '../components/word/CommuterRadioBar';
import { FrequencyBadge, PosBadge } from '../components/word/PosBadge';
import { WordAttributesCard } from '../components/word/WordAttributesCard';
import { WordDetailSheet } from '../components/word/WordDetailSheet';
import { WordEditorModal } from '../components/word/WordEditorModal';
import { playSentenceAudio, playWordAudio, stopWordAudio } from '../core/audio';
import {
  buildChapterSummaries,
  getLearnedChapters,
  isWordLearned,
  markWordLearnedInChapter,
  restoreChoppedWord,
  toggleChopWord,
  toggleWordbookMembership,
  type ChopPrevSnapshot,
} from '../core/srs';
import { useKeyboardShortcuts } from '../hooks/useKeyboardShortcuts';
import { DEFAULT_PACK_ID } from '../core/packManager';
import {
  TOPIC_LABELS,
  type ActivePackScope,
  type AppSettings,
  type LayoutMode,
  type PackChapterMeta,
  type PackId,
  type StoryMode,
  type WordDerivative,
  type WordEntry,
} from '../types';

export interface TodayStudyPageProps {
  words: WordEntry[];
  settings: AppSettings;
  layoutMode?: LayoutMode;
  activePackId?: ActivePackScope;
  studyPackId?: PackId | 'custom' | null;
  packChapterMeta?: PackChapterMeta[];
  selectedChapter: number | null;
  onSelectChapter: (chapter: number | null) => void;
  onOpenChapterStory: (
    chapter: number,
    mode: StoryMode,
    packId?: PackId | 'custom',
  ) => void;
  onOpenWordbook: () => void;
  onNavigateSettings: () => void;
}

const STUDY_PACK_SHORT_LABELS: Record<string, string> = {
  'ielts-core': '雅思核心',
  'ielts-listening-scenarios': '听力专项',
  'ielts-writing-speaking': '写口专项',
  'ielts-foundation-cet': '四六级底座',
  'ielts-academic-75': '学术7.5+',
  custom: '自定义词',
};

function compactChapterTitle(title: string): string {
  return title.replace(/^第\s*\d+\s*章\s*[·:：-]?\s*/, '').trim();
}

export function TodayStudyPage({
  words,
  settings,
  layoutMode,
  activePackId,
  studyPackId = null,
  packChapterMeta,
  selectedChapter,
  onSelectChapter,
  onOpenChapterStory,
  onOpenWordbook,
  onNavigateSettings,
}: TodayStudyPageProps) {
  const effectiveLayoutMode = layoutMode ?? settings.layoutMode;
  const isWideLayout = effectiveLayoutMode === 'wide';

  // Scope chapter study to a single pack so chapter numbers never mix across packs
  const effectiveStudyPackId: PackId | 'custom' =
    studyPackId ??
    (activePackId && activePackId !== 'all' ? activePackId : DEFAULT_PACK_ID);

  const scopedWords = useMemo(
    () => words.filter((w) => (w.packId ?? DEFAULT_PACK_ID) === effectiveStudyPackId),
    [words, effectiveStudyPackId],
  );

  const chapterSummaries = useMemo(
    () =>
      buildChapterSummaries(scopedWords, {
        packId: effectiveStudyPackId === 'custom' ? undefined : effectiveStudyPackId,
        chapterMeta: packChapterMeta,
      }),
    [scopedWords, effectiveStudyPackId, packChapterMeta],
  );

  // Pin active chapter so finishing the 20th word keeps the Chapter Completion Gate visible
  // instead of silently jumping away before the user sees the story CTAs.
  const [activeChapter, setActiveChapter] = useState<number | null>(selectedChapter);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [browsingCompleted, setBrowsingCompleted] = useState(false);
  const [defaultExpanded, setDefaultExpanded] = useState(false);
  const [isRevealed, setIsRevealed] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [undoChop, setUndoChop] = useState<{
    wordId: string;
    wordText: string;
    prev: ChopPrevSnapshot;
    returnIndex: number;
  } | null>(null);
  const [radioOpen, setRadioOpen] = useState(false);
  const [derivativeSheet, setDerivativeSheet] = useState<{
    rootWord: WordEntry;
    derivative: WordDerivative;
  } | null>(null);
  const [editingWord, setEditingWord] = useState<WordEntry | null>(null);

  const allWordIds = useMemo(() => new Set(words.map((w) => w.id)), [words]);

  const lastSyncedChapterRef = useRef<string | null>(null);
  const lastPackRef = useRef<PackId | 'custom'>(effectiveStudyPackId);
  const toastTimerRef = useRef<number | null>(null);
  const undoChopTimerRef = useRef<number | null>(null);

  // Reset cursor when switching study pack
  useEffect(() => {
    if (lastPackRef.current === effectiveStudyPackId) return;
    lastPackRef.current = effectiveStudyPackId;
    lastSyncedChapterRef.current = null;
    if (selectedChapter !== null) {
      setActiveChapter(selectedChapter);
    } else {
      const firstUnfinished = chapterSummaries.find((ch) => !ch.isCompleted);
      setActiveChapter(firstUnfinished ? firstUnfinished.chapter : (chapterSummaries[0]?.chapter ?? null));
    }
    setBrowsingCompleted(false);
  }, [effectiveStudyPackId, selectedChapter, chapterSummaries]);

  // Resolve initial / externally selected chapter cleanly
  useEffect(() => {
    if (chapterSummaries.length === 0) return;

    if (selectedChapter !== null) {
      if (activeChapter !== selectedChapter) {
        setActiveChapter(selectedChapter);
        setBrowsingCompleted(false);
      }
      return;
    }

    if (activeChapter === null || !chapterSummaries.some((ch) => ch.chapter === activeChapter)) {
      const firstUnfinished = chapterSummaries.find((ch) => !ch.isCompleted);
      setActiveChapter(firstUnfinished ? firstUnfinished.chapter : chapterSummaries[0].chapter);
      setBrowsingCompleted(false);
    }
  }, [selectedChapter, chapterSummaries, activeChapter]);

  const chapterWords = useMemo(() => {
    if (activeChapter === null) return [];
    return scopedWords
      .filter((w) => w.chapter === activeChapter)
      .sort((a, b) => {
        if (a.orderInChapter !== b.orderInChapter) {
          return a.orderInChapter - b.orderInChapter;
        }
        return a.word.localeCompare(b.word);
      });
  }, [scopedWords, activeChapter]);

  const activeChapterSummary = useMemo(
    () => chapterSummaries.find((ch) => ch.chapter === activeChapter) ?? null,
    [chapterSummaries, activeChapter],
  );

  // Position cursor at the first unlearned word whenever switching chapters or packs
  useEffect(() => {
    if (activeChapter === null || chapterWords.length === 0) return;
    const syncKey = `${effectiveStudyPackId}:${activeChapter}`;
    if (lastSyncedChapterRef.current === syncKey) return;

    lastSyncedChapterRef.current = syncKey;
    const firstUnlearnedIdx = chapterWords.findIndex((w) => !isWordLearned(w));
    setCurrentIndex(firstUnlearnedIdx >= 0 ? firstUnlearnedIdx : 0);
    setIsRevealed(defaultExpanded);
    setAiOpen(false);
    setBrowsingCompleted(false);
  }, [effectiveStudyPackId, activeChapter, chapterWords, defaultExpanded]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (undoChopTimerRef.current !== null) {
        window.clearTimeout(undoChopTimerRef.current);
      }
      stopWordAudio();
    };
  }, []);

  const clearUndoChop = useCallback(() => {
    if (undoChopTimerRef.current !== null) {
      window.clearTimeout(undoChopTimerRef.current);
      undoChopTimerRef.current = null;
    }
    setUndoChop(null);
  }, []);

  const clearToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastMessage(null);
  }, []);

  const showToast = useCallback(
    (msg: string) => {
      clearUndoChop();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToastMessage(msg);
      toastTimerRef.current = window.setTimeout(() => {
        toastTimerRef.current = null;
        setToastMessage(null);
      }, 2600);
    },
    [clearUndoChop],
  );

  const safeIndex =
    chapterWords.length === 0 ? 0 : Math.min(currentIndex, chapterWords.length - 1);
  const currentWord = chapterWords[safeIndex] ?? null;

  const radioWords = useMemo(
    () => chapterWords.filter((w) => !w.chopped),
    [chapterWords],
  );

  const radioInitialIndex = useMemo(() => {
    if (!currentWord) return 0;
    const idx = radioWords.findIndex((w) => w.id === currentWord.id);
    return idx >= 0 ? idx : 0;
  }, [radioWords, currentWord]);

  const isChapterComplete = Boolean(activeChapterSummary?.isCompleted);
  const showCompletionGate = isChapterComplete && !browsingCompleted;

  const currentWordId = !showCompletionGate ? (currentWord?.id ?? null) : null;
  const currentWordText = !showCompletionGate ? (currentWord?.word ?? null) : null;

  useEffect(() => {
    if (radioOpen || !settings.autoPlayAudio || !currentWordId || !currentWordText) return;
    void playWordAudio(currentWordText, settings.accent);
  }, [radioOpen, currentWordId, currentWordText, settings.autoPlayAudio, settings.accent]);

  const handleToggleWordbook = useCallback(async () => {
    if (!currentWord || isBusy) return;
    setIsBusy(true);
    try {
      const updated = await toggleWordbookMembership(currentWord.id);
      if (updated) {
        showToast(
          updated.inWordbook
            ? '已加入生词本，稍后可在生词本复习二次打标'
            : '已移出生词本',
        );
      }
    } finally {
      setIsBusy(false);
    }
  }, [currentWord, isBusy, showToast]);

  const handleMarkLearnedAndNext = useCallback(async () => {
    if (!currentWord || isBusy) return;
    setIsBusy(true);
    try {
      await markWordLearnedInChapter(currentWord.id, true);
      clearToast();

      // Check whether any unlearned word remains in this chapter after marking currentWord
      const remainingAfter = chapterWords.findIndex(
        (w, idx) => idx > safeIndex && w.id !== currentWord.id && !isWordLearned(w),
      );
      const remainingBefore = chapterWords.findIndex(
        (w, idx) => idx < safeIndex && w.id !== currentWord.id && !isWordLearned(w),
      );

      if (browsingCompleted) {
        if (safeIndex + 1 < chapterWords.length) {
          setCurrentIndex(safeIndex + 1);
        } else {
          setBrowsingCompleted(false);
        }
      } else if (remainingAfter >= 0) {
        setCurrentIndex(remainingAfter);
      } else if (remainingBefore >= 0) {
        setCurrentIndex(remainingBefore);
      } else {
        // All words in chapter are now learned -> Completion Gate displays automatically
        setBrowsingCompleted(false);
      }

      setIsRevealed(defaultExpanded);
      setAiOpen(false);
    } finally {
      setIsBusy(false);
    }
  }, [
    currentWord,
    isBusy,
    clearToast,
    chapterWords,
    safeIndex,
    browsingCompleted,
    defaultExpanded,
  ]);

  const handleToggleChop = useCallback(async () => {
    if (!currentWord || isBusy) return;
    setIsBusy(true);
    try {
      const targetWord = currentWord;
      const returnIdx = safeIndex;
      const { updated, prev } = await toggleChopWord(targetWord.id);
      if (!updated || !prev) return;

      if (updated.chopped) {
        clearToast();
        clearUndoChop();
        setUndoChop({
          wordId: targetWord.id,
          wordText: targetWord.word,
          prev,
          returnIndex: returnIdx,
        });
        undoChopTimerRef.current = window.setTimeout(() => {
          undoChopTimerRef.current = null;
          setUndoChop(null);
        }, 4000);

        const remainingAfter = chapterWords.findIndex(
          (w, idx) => idx > safeIndex && w.id !== targetWord.id && !isWordLearned(w),
        );
        const remainingBefore = chapterWords.findIndex(
          (w, idx) => idx < safeIndex && w.id !== targetWord.id && !isWordLearned(w),
        );

        if (browsingCompleted) {
          if (safeIndex + 1 < chapterWords.length) {
            setCurrentIndex(safeIndex + 1);
          } else {
            setBrowsingCompleted(false);
          }
        } else if (remainingAfter >= 0) {
          setCurrentIndex(remainingAfter);
        } else if (remainingBefore >= 0) {
          setCurrentIndex(remainingBefore);
        } else {
          setBrowsingCompleted(false);
        }

        setIsRevealed(defaultExpanded);
        setAiOpen(false);
      } else {
        clearUndoChop();
        showToast(`已取消斩词：${targetWord.word}`);
      }
    } finally {
      setIsBusy(false);
    }
  }, [
    currentWord,
    isBusy,
    safeIndex,
    clearToast,
    clearUndoChop,
    chapterWords,
    browsingCompleted,
    defaultExpanded,
    showToast,
  ]);

  const handleUndoChop = useCallback(async () => {
    if (!undoChop || isBusy) return;
    const snapshot = undoChop;
    clearUndoChop();
    setIsBusy(true);
    try {
      await restoreChoppedWord(snapshot.wordId, snapshot.prev);
      const foundIndex = chapterWords.findIndex((w) => w.id === snapshot.wordId);
      setCurrentIndex(foundIndex >= 0 ? foundIndex : snapshot.returnIndex);
      if (snapshot.prev.learnedInChapter) {
        setBrowsingCompleted(true);
      }
      setIsRevealed(defaultExpanded);
      setAiOpen(false);
    } finally {
      setIsBusy(false);
    }
  }, [undoChop, isBusy, clearUndoChop, chapterWords, defaultExpanded]);

  const handleStep = useCallback(
    (delta: number) => {
      const nextIndex = safeIndex + delta;
      if (nextIndex < 0 || nextIndex >= chapterWords.length) return;
      clearToast();
      setCurrentIndex(nextIndex);
      setIsRevealed(defaultExpanded);
      setAiOpen(false);
    },
    [safeIndex, chapterWords.length, defaultExpanded, clearToast],
  );

  useKeyboardShortcuts(
    {
      Space: () => {
        if (!currentWord) return;
        setIsRevealed((prev) => !prev);
      },
      Enter: () => {
        void handleMarkLearnedAndNext();
      },
      ArrowRight: () => {
        void handleMarkLearnedAndNext();
      },
      ArrowLeft: () => handleStep(-1),
      '[': () => handleStep(-1),
      ']': () => handleStep(1),
      b: () => {
        void handleToggleWordbook();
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
    },
    {
      enabled:
        !showCompletionGate &&
        currentWord !== null &&
        editingWord === null &&
        derivativeSheet === null,
    },
  );

  const learnedCount = activeChapterSummary?.learnedCount ?? 0;
  const totalInChapter = activeChapterSummary?.total ?? chapterWords.length;
  const chapterWordbookCount = activeChapterSummary?.wordbookCount ?? 0;
  const progressPercent =
    totalInChapter === 0 ? 0 : Math.min(100, Math.round((learnedCount / totalInChapter) * 100));

  const nextUnfinishedChapter = useMemo(() => {
    const unfinished = chapterSummaries.filter((c) => !c.isCompleted);
    if (unfinished.length === 0) return null;
    const afterCurrent = unfinished.find((c) => c.chapter > (activeChapter ?? 0));
    return afterCurrent ?? unfinished[0];
  }, [chapterSummaries, activeChapter]);

  const totalWordbookCount = useMemo(
    () => words.filter((w) => w.inWordbook).length,
    [words],
  );

  const learnedChapters = useMemo(() => getLearnedChapters(words), [words]);

  const handleToggleDefaultExpanded = () => {
    setDefaultExpanded((prev) => {
      const next = !prev;
      if (next) setIsRevealed(true);
      return next;
    });
  };

  const handleChapterChange = (value: string) => {
    clearToast();
    if (value === 'auto') {
      onSelectChapter(null);
      const firstUnfinished = chapterSummaries.find((c) => !c.isCompleted);
      const target = firstUnfinished
        ? firstUnfinished.chapter
        : (chapterSummaries[0]?.chapter ?? 1);
      lastSyncedChapterRef.current = null;
      setActiveChapter(target);
      setBrowsingCompleted(false);
      return;
    }
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      lastSyncedChapterRef.current = null;
      onSelectChapter(parsed);
      setActiveChapter(parsed);
      setBrowsingCompleted(false);
    }
  };

  const handleContinueNextChapter = () => {
    clearToast();
    if (!nextUnfinishedChapter) return;
    lastSyncedChapterRef.current = null;
    onSelectChapter(nextUnfinishedChapter.chapter);
    setActiveChapter(nextUnfinishedChapter.chapter);
    setBrowsingCompleted(false);
  };

  return (
    <div
      className={`mx-auto flex min-h-[calc(100dvh-132px)] w-full max-w-2xl flex-1 flex-col gap-3 ${
        radioOpen ? 'pb-36' : ''
      }`}
      data-testid="today-study-page"
    >
      {/* Top Concise Chapter Progress & Control Strip */}
      <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-col gap-2">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div
              className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)]"
              data-testid="today-progress-strip"
            >
              {activeChapterSummary ? (
                <>
                  {effectiveStudyPackId !== DEFAULT_PACK_ID && (
                    <span className="shrink-0 whitespace-nowrap rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-secondary)]">
                      {STUDY_PACK_SHORT_LABELS[effectiveStudyPackId] ?? effectiveStudyPackId}
                    </span>
                  )}
                  <span className="shrink-0 whitespace-nowrap rounded-md bg-[var(--brand-soft)] px-2 py-0.5 font-semibold text-[var(--brand-ink)]">
                    第 {activeChapterSummary.chapter} 章
                  </span>
                  <span className="shrink-0 whitespace-nowrap font-semibold text-[var(--ink-primary)]">
                    已学 {learnedCount} / {totalInChapter}
                  </span>
                  {chapterWordbookCount > 0 && (
                    <span className="shrink-0 whitespace-nowrap rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                      生词本 {chapterWordbookCount}
                    </span>
                  )}
                </>
              ) : (
                <span className="shrink-0 whitespace-nowrap">准备章节词库</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setRadioOpen((prev) => !prev)}
              aria-pressed={radioOpen}
              data-testid="btn-toggle-radio"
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

          <div className="flex w-full items-center gap-2">
            <select
              aria-label="切换学习章节"
              value={selectedChapter === null ? 'auto' : String(selectedChapter)}
              onChange={(e) => handleChapterChange(e.target.value)}
              data-testid="today-chapter-select"
              className="min-h-[44px] min-w-0 flex-1 truncate rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-[13px] font-medium text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
            >
              <option value="auto">自动推进章节</option>
              {chapterSummaries.map((ch) => {
                const shortTitle = compactChapterTitle(ch.title);
                return (
                  <option key={ch.chapter} value={ch.chapter}>
                    {shortTitle
                      ? `第 ${ch.chapter} 章 · ${shortTitle} (${ch.learnedCount}/${ch.total})`
                      : `第 ${ch.chapter} 章 (${ch.learnedCount}/${ch.total})`}
                  </option>
                );
              })}
            </select>

            <button
              type="button"
              onClick={handleToggleDefaultExpanded}
              aria-pressed={defaultExpanded}
              data-testid="toggle-default-expanded"
              title={defaultExpanded ? '已开启默认展开详情' : '默认隐藏详情以主动回忆'}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-3 text-xs font-medium transition-colors ${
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

        {/* Hairline Chapter Progress Bar */}
        <div
          className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]"
          role="progressbar"
          aria-valuenow={learnedCount}
          aria-valuemin={0}
          aria-valuemax={totalInChapter}
          aria-label="本章学习进度"
        >
          <div
            className="h-full rounded-full bg-[var(--brand-primary)] transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </section>

      {/* Inline Toast Feedback */}
      {undoChop && (
        <div
          role="status"
          aria-live="polite"
          data-testid="toast-undo-chop"
          className="flex items-center justify-between gap-2 rounded-xl border border-[#c8d0c4] bg-[#eef1ec] px-3.5 py-1.5 text-xs font-medium text-[#3b4738] shadow-xs dark:border-[#3d4a3c] dark:bg-[#232b22] dark:text-[#c8d4c4]"
        >
          <span className="min-w-0 truncate">
            已斩「<strong className="font-oxford font-semibold">{undoChop.wordText}</strong>」
          </span>
          <button
            type="button"
            onClick={() => void handleUndoChop()}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#b5c0af] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--brand-ink)] transition-colors hover:border-[var(--brand-primary)] dark:border-[#4b5a4a]"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" />
            <span>撤销</span>
          </button>
        </div>
      )}

      {toastMessage && !undoChop && (
        <div
          role="status"
          aria-live="polite"
          data-testid="study-toast"
          className="rounded-xl border border-amber-300/80 bg-amber-50 px-3.5 py-2 text-center text-xs font-medium text-amber-900 shadow-xs dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-200"
        >
          {toastMessage}
        </div>
      )}

      {/* Stage A Completion Gate vs Active Word Card */}
      {showCompletionGate && activeChapterSummary ? (
        <section
          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-7 shadow-xs"
          data-testid="study-complete-card"
        >
          <div className="text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
              <CheckCircle2 className="h-6 w-6" />
            </div>
            <h2 className="font-oxford text-xl font-bold text-[var(--ink-primary)]">
              第 {activeChapterSummary.chapter} 章 {activeChapterSummary.total} 词学习完成！
            </h2>
            <p className="mt-1.5 text-sm text-[var(--ink-secondary)]">
              {activeChapterSummary.title} · 本章已收藏 {chapterWordbookCount} 词至生词本
            </p>
            <p className="mt-1 text-xs text-[var(--ink-muted)]">
              趁热打铁：用 AI 故事串联本章词汇用法，或前往生词本进行「忘记 / 模糊 / 认识」二次打标
            </p>
          </div>

          {/* Primary 1-tap AI Story CTAs */}
          <div className="mt-6 grid grid-cols-1 gap-2.5">
            <button
              type="button"
              onClick={() =>
                onOpenChapterStory(
                  activeChapterSummary.chapter,
                  'chapter_story',
                  effectiveStudyPackId,
                )
              }
              data-testid="btn-complete-chapter-story"
              className="flex min-h-[48px] items-center justify-between gap-3 rounded-xl bg-[var(--brand-primary)] px-4 py-2.5 text-left text-white transition-colors hover:bg-[var(--brand-hover)]"
            >
              <span className="flex items-center gap-2.5">
                <BookOpen className="h-4 w-4 shrink-0" />
                <span>
                  <span className="block text-sm font-semibold">AI 本章用法串联故事</span>
                  <span className="block text-[11px] opacity-85">
                    串联本章 {activeChapterSummary.total} 词核心用法与高频搭配
                  </span>
                </span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() =>
                onOpenChapterStory(
                  activeChapterSummary.chapter,
                  'chapter_news',
                  effectiveStudyPackId,
                )
              }
              data-testid="btn-complete-chapter-news"
              className="flex min-h-[48px] items-center justify-between gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2.5 text-left text-[var(--ink-primary)] transition-colors hover:border-[var(--brand-primary)]"
            >
              <span className="flex items-center gap-2.5">
                <Newspaper className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  <span className="block text-sm font-semibold">AI 本章热点关联故事</span>
                  <span className="block text-[11px] text-[var(--ink-muted)]">
                    结合当下时事热点，在真实语境中内化本章词汇
                  </span>
                </span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
            </button>

            <button
              type="button"
              onClick={() =>
                onOpenChapterStory(
                  activeChapterSummary.chapter,
                  'global_story',
                  effectiveStudyPackId,
                )
              }
              data-testid="btn-complete-global-story"
              className="flex min-h-[48px] items-center justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-2.5 text-left text-[var(--ink-primary)] transition-colors hover:border-[var(--brand-primary)]"
            >
              <span className="flex items-center gap-2.5">
                <Globe2 className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                <span>
                  <span className="block text-sm font-semibold">
                    全局故事（已学全部章节）
                  </span>
                  <span className="block text-[11px] text-[var(--ink-muted)]">
                    融合已学 {learnedChapters.length} 个章节词汇生成跨章节全景故事
                  </span>
                </span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
            </button>
          </div>

          {/* Secondary Actions */}
          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={onOpenWordbook}
              data-testid="btn-complete-open-wordbook"
              className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50/70 px-4 text-xs font-semibold text-amber-900 hover:bg-amber-50 dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-200"
            >
              <BookmarkCheck className="h-4 w-4" />
              <span>去生词本复习打标 ({totalWordbookCount})</span>
            </button>

            {nextUnfinishedChapter && (
              <button
                type="button"
                onClick={handleContinueNextChapter}
                data-testid="btn-continue-next-chapter"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--ink-primary)] hover:border-[var(--brand-primary)]"
              >
                <span>继续下一章 (第 {nextUnfinishedChapter.chapter} 章)</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="mt-4 text-center">
            <button
              type="button"
              onClick={() => {
                setCurrentIndex(0);
                setBrowsingCompleted(true);
                setIsRevealed(defaultExpanded);
                setAiOpen(false);
              }}
              data-testid="btn-recheck-chapter-words"
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-3 text-xs font-medium text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重新浏览本章 {activeChapterSummary.total} 词
            </button>
          </div>
        </section>
      ) : !currentWord ? (
        <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-10 text-center">
          <Sparkles className="mx-auto mb-2 h-6 w-6 text-[var(--ink-muted)]" />
          <p className="text-sm font-medium text-[var(--ink-primary)]">暂无可学习的章节词汇</p>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            请前往「章节词库」新增词条或从「后台发布台」发布新词。
          </p>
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
                <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--ink-secondary)]">
                  第 {currentWord.chapter} 章 · {safeIndex + 1}/{chapterWords.length}
                </span>

                {!isRevealed && <FrequencyBadge frequency={currentWord.frequency} />}

                {isWordLearned(currentWord) && (
                  <span className="inline-flex items-center gap-0.5 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    已学
                  </span>
                )}

                {currentWord.topics[0] && (
                  <span className="rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--ink-muted)]">
                    {TOPIC_LABELS[currentWord.topics[0]]}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditingWord(currentWord)}
                  aria-label="编辑当前词条"
                  className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
                >
                  <Pencil className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleToggleChop()}
                  aria-pressed={Boolean(currentWord.chopped)}
                  aria-label={currentWord.chopped ? '取消斩词' : '斩词并标记为已掌握'}
                  data-testid="btn-chop-word"
                  className={`inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
                    currentWord.chopped
                      ? 'border-[#b9c6b4] bg-[#eef1ec] text-[#4a5747] dark:border-[#3d4a3c] dark:bg-[#232b22] dark:text-[#b4c2b0]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[#b9c6b4] hover:text-[#4a5747] dark:hover:text-[#b4c2b0]'
                  }`}
                >
                  <Scissors className="h-3.5 w-3.5 shrink-0" />
                  <span>{currentWord.chopped ? '已斩' : '斩'}</span>
                </button>
              </div>
            </div>

            {/* Headword + Dual UK/US Audio */}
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

            {/* Active Recall Curtain vs Complete 9-Attribute View */}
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
                    {(() => {
                      const hasRichDetails =
                        currentWord.collocations.length > 0 ||
                        currentWord.examples.length > 0 ||
                        currentWord.derivatives.length > 0 ||
                        Boolean(currentWord.aiExplanation);
                      return (
                        <>
                          <p className="text-sm font-semibold text-[var(--ink-primary)]">
                            点击此处
                            {isWideLayout && (
                              <span className="hidden md:[@media(hover:hover)_and_(pointer:fine)]:inline">
                                或按 Space{' '}
                              </span>
                            )}
                            {hasRichDetails ? '展开完整 9 项词条详情' : '展开词条释义与拼读'}
                          </p>
                          <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
                            {hasRichDetails ? (
                              <>
                                含字母组成、词性搭配、例句、派生与{' '}
                                <span className="whitespace-nowrap">AI 释义</span>
                              </>
                            ) : (
                              <>
                                含字母结构、词性释义（搭配与例句支持按需{' '}
                                <span className="whitespace-nowrap">AI 补全</span>）
                              </>
                            )}
                          </p>
                        </>
                      );
                    })()}
                  </div>
                </button>
              ) : (
                <div className="space-y-3" data-testid="study-revealed-content">
                  <WordAttributesCard
                    word={currentWord}
                    preferredAccent={settings.accent}
                    showPhonetics={settings.showPhonetics}
                    showPronunciation={false}
                    showPosOverview={false}
                    showShortcutHints={isWideLayout}
                    aiOpen={aiOpen}
                    onToggleAi={() => setAiOpen((prev) => !prev)}
                    onNavigateSettings={onNavigateSettings}
                    allWordIds={allWordIds}
                    highlightStubbornMnemonic={currentWord.srs.lapses >= 2}
                    onSelectDerivative={(derivative) =>
                      setDerivativeSheet({ rootWord: currentWord, derivative })
                    }
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenChapterStory(
                          currentWord.chapter,
                          'chapter_story',
                          effectiveStudyPackId,
                        )
                      }
                      data-testid="btn-goto-chapter-story"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 text-xs font-semibold text-[var(--brand-ink)] hover:border-[var(--brand-primary)]"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      第 {currentWord.chapter} 章用法故事
                    </button>

                    {browsingCompleted && (
                      <button
                        type="button"
                        onClick={() => setBrowsingCompleted(false)}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-xl px-3 text-xs font-medium text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
                      >
                        返回完成页
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </article>

          {/* Subtle Prev/Next + Wide-Mode Desktop Keyboard Legend */}
          <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-[var(--ink-muted)]">
            <button
              type="button"
              disabled={safeIndex <= 0}
              onClick={() => handleStep(-1)}
              data-testid="study-prev-word"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-xl px-2.5 hover:bg-[var(--bg-subtle)] disabled:opacity-35"
            >
              <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
              上一词
            </button>

            {isWideLayout && (
              <div
                className="hidden items-center gap-2.5 whitespace-nowrap md:flex"
                data-testid="study-keyboard-legend"
              >
                <span>Space 翻面</span>
                <span>Enter/→ 下一个</span>
                <span>B 生词本</span>
                <span>A/S 英美音</span>
                <span>D AI解析</span>
              </div>
            )}

            <button
              type="button"
              disabled={safeIndex >= chapterWords.length - 1}
              onClick={() => handleStep(1)}
              data-testid="study-next-skip"
              className="inline-flex min-h-[44px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-xl px-2.5 hover:bg-[var(--bg-subtle)] disabled:opacity-35"
            >
              下一词
              <ChevronRight className="h-3.5 w-3.5 shrink-0" />
            </button>
          </div>

          {/* Stage A Sticky Single-Hand Bottom Action Dock (NO forgot/fuzzy/known here!) */}
          <section
            className="sticky bottom-[calc(60px+env(safe-area-inset-bottom,0px))] z-20 -mx-3.5 mt-auto -mb-3 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 px-3.5 py-2.5 backdrop-blur-md sm:-mx-4 sm:px-4 md:mx-0 md:mb-0 md:rounded-2xl md:border md:bg-[var(--bg-card)]/95 md:px-3 md:shadow-sm"
            aria-label="章节学习操作栏"
            data-testid="study-action-bar"
          >
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleToggleWordbook()}
                aria-pressed={currentWord.inWordbook}
                data-testid="study-toggle-wordbook"
                className={`flex min-h-[52px] items-center justify-center gap-1.5 rounded-2xl border px-3 text-sm font-semibold transition-all active:scale-[0.98] disabled:opacity-60 ${
                  currentWord.inWordbook
                    ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-200'
                    : 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:border-amber-400'
                }`}
              >
                {currentWord.inWordbook ? (
                  <>
                    <BookmarkCheck className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                    <span>已在生词本 ✓</span>
                  </>
                ) : (
                  <>
                    <Bookmark className="h-4 w-4 shrink-0" />
                    <span>加入生词本</span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleMarkLearnedAndNext()}
                data-testid="study-mark-learned"
                className="flex min-h-[52px] items-center justify-center gap-1.5 rounded-2xl bg-[var(--brand-primary)] px-3 text-sm font-bold text-white shadow-xs transition-all hover:bg-[var(--brand-hover)] active:scale-[0.98] disabled:opacity-60"
              >
                <span>已学习 · 下一个</span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </button>
            </div>
          </section>
        </>
      )}

      {/* Commuter Radio Bar */}
      <CommuterRadioBar
        words={radioWords}
        initialIndex={radioInitialIndex}
        accent={settings.accent}
        isOpen={radioOpen}
        onClose={() => setRadioOpen(false)}
        onActiveWordChange={(word) => {
          if (editingWord !== null || derivativeSheet !== null) return;
          const idx = chapterWords.findIndex((w) => w.id === word.id);
          if (idx >= 0) {
            setCurrentIndex(idx);
            setAiOpen(false);
          }
        }}
        playSentence={(sentence, accent, rate, onEnd) =>
          playSentenceAudio(sentence, { accent, rate, onEnd })
        }
      />

      {/* Derivative Stack Detail Sheet */}
      <WordDetailSheet
        word={derivativeSheet?.rootWord ?? null}
        initialDerivative={derivativeSheet?.derivative ?? null}
        preferredAccent={settings.accent}
        showPhonetics={settings.showPhonetics}
        allWordIds={allWordIds}
        onClose={() => setDerivativeSheet(null)}
        onEdit={(w) => {
          setDerivativeSheet(null);
          setEditingWord(w);
        }}
        onOpenChapterStory={(chapter, mode) => {
          setDerivativeSheet(null);
          onOpenChapterStory(chapter, mode ?? 'chapter_story', effectiveStudyPackId);
        }}
        onNavigateSettings={onNavigateSettings}
      />

      {/* Edit Modal */}
      <WordEditorModal
        isOpen={editingWord !== null}
        initialWord={editingWord}
        words={words}
        defaultChapter={activeChapter ?? undefined}
        onClose={() => setEditingWord(null)}
      />
    </div>
  );
}
