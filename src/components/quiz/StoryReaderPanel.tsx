import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  BookOpen,
  BookmarkPlus,
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  Layers,
  Newspaper,
  PenLine,
  RotateCcw,
  Settings,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { db, getSettings, saveQuizSession } from '../../db';
import { playWordAudio } from '../../core/audio';
import { buildChapterSummaries, recordWordReview } from '../../core/srs';
import { AiClientError } from '../../core/aiClient';
import {
  generateChapterStory,
  getActiveAiArtifact,
  getStoryTargetKey,
  setActiveAiVersion,
  toggleAiVersionLock,
} from '../../core/aiCacheService';
import {
  checkClozeAnswer,
  getProgressiveHint,
  tokenizePassageWithTargets,
  type PassageToken,
} from '../../core/clozeEngine';
import type {
  AccentType,
  AiCacheEntry,
  ReviewRating,
  StoryPassagePayload,
  WordEntry,
} from '../../types';
import { PosBadge } from '../word/PosBadge';
import { VersionControlBar } from '../ai/VersionControlBar';

type PassageMode = 'chapter_story' | 'chapter_news' | 'serial_story';

interface StoryReaderPanelProps {
  words: WordEntry[];
  initialChapter?: number;
  defaultAccent: AccentType;
  onNavigateSettings?: () => void;
}

interface ClozeBlankMeta {
  key: string;
  order: number; // 1-indexed blank order for accessible aria-label
  paragraphIdx: number;
  surface: string;
  baseWord: string;
  wordId: string;
  pos: string[];
}

interface ClozeCheckState {
  total: number;
  correct: number;
  wrongWordIds: string[];
  results: Record<string, { isCorrect: boolean; matchType: 'exact' | 'base' | 'wrong' }>;
}

const MODE_OPTIONS: Array<{
  mode: PassageMode;
  label: string;
  icon: typeof BookOpen;
}> = [
  { mode: 'chapter_story', label: '单章故事', icon: BookOpen },
  { mode: 'chapter_news', label: '热点时事', icon: Newspaper },
  { mode: 'serial_story', label: '跨章连载', icon: Layers },
];

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export function StoryReaderPanel({
  words,
  initialChapter,
  defaultAccent,
  onNavigateSettings,
}: StoryReaderPanelProps) {
  const chapters = useMemo(() => buildChapterSummaries(words), [words]);
  const [selectedChapter, setSelectedChapter] = useState<number>(initialChapter ?? 1);
  const [mode, setMode] = useState<PassageMode>('chapter_story');
  const [topicHint, setTopicHint] = useState('');
  const [isClozeMode, setIsClozeMode] = useState(false);
  const [showTranslation, setShowTranslation] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [errorState, setErrorState] = useState<{ message: string; hint?: string } | null>(null);

  // Reading bottom-sheet lookup state
  const [selectedWordId, setSelectedWordId] = useState<string | null>(null);
  const [ratingNotice, setRatingNotice] = useState<string | null>(null);
  const [audioSourceNote, setAudioSourceNote] = useState<string | null>(null);

  // Cloze interactive state
  const [clozeInputs, setClozeInputs] = useState<Record<string, string>>({});
  const [clozeCheck, setClozeCheck] = useState<ClozeCheckState | null>(null);
  const [clozeNotice, setClozeNotice] = useState<string | null>(null);
  const [activeBlankKey, setActiveBlankKey] = useState<string | null>(null);
  const [hintLevels, setHintLevels] = useState<Record<string, 1 | 2>>({});
  const [wrongAddedMsg, setWrongAddedMsg] = useState<string | null>(null);

  const clozeStartedAtRef = useRef<number>(Date.now());
  const blankInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const abortControllerRef = useRef<AbortController | null>(null);
  const ratingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (initialChapter && initialChapter > 0) {
      setSelectedChapter(initialChapter);
    }
  }, [initialChapter]);

  // Keep selectedChapter valid when chapters load
  useEffect(() => {
    if (chapters.length > 0 && !chapters.some((c) => c.chapter === selectedChapter)) {
      setSelectedChapter(chapters[0]!.chapter);
    }
  }, [chapters, selectedChapter]);

  const targetKey = getStoryTargetKey(selectedChapter, mode);

  const versions =
    useLiveQuery(async () => {
      const list = await db.aiCache
        .where('[type+targetKey]')
        .equals([mode, targetKey])
        .toArray();
      return (list as AiCacheEntry<StoryPassagePayload>[]).sort(
        (a, b) => b.version - a.version,
      );
    }, [mode, targetKey]) ?? [];

  const activeEntry = useMemo(
    () => versions.find((v) => v.isActive) ?? versions[0],
    [versions],
  );

  // Abort in-flight AI generation on chapter/mode switch or unmount
  useEffect(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsGenerating(false);
    setErrorState(null);

    return () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [mode, selectedChapter]);

  // Cleanup rating toast timer on unmount
  useEffect(() => {
    return () => {
      if (ratingTimerRef.current) {
        clearTimeout(ratingTimerRef.current);
      }
    };
  }, []);

  // Reset cloze / popover states when passage changes
  useEffect(() => {
    setSelectedWordId(null);
    setClozeInputs({});
    setClozeCheck(null);
    setClozeNotice(null);
    setActiveBlankKey(null);
    setHintLevels({});
    setWrongAddedMsg(null);
    clozeStartedAtRef.current = Date.now();
  }, [activeEntry?.id, mode, selectedChapter]);

  const wordById = useMemo(() => {
    const map = new Map<string, WordEntry>();
    for (const w of words) {
      map.set(w.id, w);
    }
    return map;
  }, [words]);

  const chapterWords = useMemo(
    () => words.filter((w) => w.chapter === selectedChapter),
    [words, selectedChapter],
  );

  const previousChaptersWords = useMemo(
    () => words.filter((w) => w.chapter < selectedChapter),
    [words, selectedChapter],
  );

  // Determine the exact candidate words to highlight/cloze inside the passage
  const passageTargetWords = useMemo(() => {
    if (!activeEntry) return chapterWords;
    const chapterSet = new Set(activeEntry.payload.chapters ?? [selectedChapter]);
    const targetWordSet = new Set(
      (activeEntry.payload.targetWords ?? []).map((w) => w.trim().toLowerCase()),
    );
    const matched = words.filter(
      (w) => chapterSet.has(w.chapter) || targetWordSet.has(w.word.trim().toLowerCase()),
    );
    return matched.length > 0 ? matched : chapterWords;
  }, [activeEntry, chapterWords, selectedChapter, words]);

  // Tokenize every paragraph and index every blank deterministically
  const { tokenizedParagraphs, allBlanks, blankOrderByKey } = useMemo(() => {
    const paragraphs = activeEntry?.payload.paragraphs ?? [];
    const blanks: ClozeBlankMeta[] = [];
    const orderMap: Record<string, number> = {};
    const tokenized: Array<{ tokens: PassageToken[]; blankKeys: Record<number, string> }> = [];

    paragraphs.forEach((paragraph, pIdx) => {
      const tokens = tokenizePassageWithTargets(paragraph, passageTargetWords);
      const blankKeys: Record<number, string> = {};
      tokens.forEach((tok, tIdx) => {
        if (tok.kind === 'target' && tok.wordId && tok.baseWord) {
          const key = `${pIdx}:${tIdx}`;
          const order = blanks.length + 1;
          blankKeys[tIdx] = key;
          orderMap[key] = order;
          const entry = wordById.get(tok.wordId);
          blanks.push({
            key,
            order,
            paragraphIdx: pIdx,
            surface: tok.text,
            baseWord: tok.baseWord,
            wordId: tok.wordId,
            pos: entry?.pos ?? [],
          });
        }
      });
      tokenized.push({ tokens, blankKeys });
    });

    return { tokenizedParagraphs: tokenized, allBlanks: blanks, blankOrderByKey: orderMap };
  }, [activeEntry, passageTargetWords, wordById]);

  const selectedWord = selectedWordId ? wordById.get(selectedWordId) : undefined;

  const activeBlankMeta = useMemo(() => {
    if (activeBlankKey) {
      return allBlanks.find((b) => b.key === activeBlankKey) ?? allBlanks[0];
    }
    return allBlanks[0];
  }, [activeBlankKey, allBlanks]);

  const handleModeSwitch = (nextMode: PassageMode) => {
    setMode(nextMode);
    if (
      nextMode === 'serial_story' &&
      selectedChapter === 1 &&
      chapters.some((c) => c.chapter === 2)
    ) {
      setSelectedChapter(2);
    }
  };

  const handleSelectVersion = async (id: string) => {
    setErrorState(null);
    try {
      await setActiveAiVersion(id);
    } catch (err) {
      setErrorState({
        message: err instanceof Error ? err.message : '切换版本失败',
      });
    }
  };

  const handleToggleLock = async (id: string) => {
    setErrorState(null);
    try {
      await toggleAiVersionLock(id);
    } catch (err) {
      setErrorState({
        message: err instanceof Error ? err.message : '切换锁定状态失败',
      });
    }
  };

  const handleGenerate = async () => {
    setErrorState(null);
    if (chapterWords.length === 0) {
      setErrorState({
        message: `第 ${selectedChapter} 章暂无词条，无法生成短文。`,
        hint: '请先选择包含词汇的章节或前往设置导入词库。',
      });
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsGenerating(true);
    try {
      const settings = await getSettings();

      // For V3 serial stories, look up the previous episode/chapter title for narrative continuity
      let previousTitle: string | undefined;
      if (mode === 'serial_story' && selectedChapter > 1) {
        const prevCh = selectedChapter - 1;
        const prevSerial = await getActiveAiArtifact<StoryPassagePayload>(
          'serial_story',
          getStoryTargetKey(prevCh, 'serial_story'),
        );
        const prevChapterStory = prevSerial
          ? undefined
          : await getActiveAiArtifact<StoryPassagePayload>(
              'chapter_story',
              getStoryTargetKey(prevCh, 'chapter_story'),
            );
        previousTitle = prevSerial?.payload.title ?? prevChapterStory?.payload.title;
      }

      await generateChapterStory(selectedChapter, chapterWords, mode, settings.ai, {
        previousWords: mode === 'serial_story' ? previousChaptersWords : undefined,
        previousTitle,
        force: Boolean(activeEntry),
        topicHint: mode === 'chapter_news' ? topicHint.trim() || undefined : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        return;
      }
      if (err instanceof AiClientError) {
        setErrorState({ message: err.message, hint: err.hint });
      } else {
        setErrorState({
          message: err instanceof Error ? err.message : '生成章节短文失败',
          hint: '请前往「设置」检查 AI 接口配置与网络连通性。',
        });
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsGenerating(false);
      }
    }
  };

  const handlePlayWord = async (wordText: string, accent: AccentType) => {
    setAudioSourceNote(null);
    const res = await playWordAudio(wordText, accent);
    if (res.ok && res.source === 'speech') {
      setAudioSourceNote('本地语音');
    } else if (!res.ok) {
      setAudioSourceNote(res.error ?? '发音暂不可用');
    }
  };

  const handleQuickRate = async (wordId: string, rating: ReviewRating) => {
    await recordWordReview(wordId, rating);
    const labelMap: Record<ReviewRating, string> = {
      forgot: '已标为「忘记」并加入单词本',
      fuzzy: '已标为「模糊」并加入单词本',
      known: '已标为「认识」并更新复习计划',
    };
    setRatingNotice(labelMap[rating]);
    if (ratingTimerRef.current) {
      clearTimeout(ratingTimerRef.current);
    }
    ratingTimerRef.current = setTimeout(() => setRatingNotice(null), 2200);
  };

  const handleToggleCloze = () => {
    setIsClozeMode((prev) => {
      const next = !prev;
      if (next) {
        setSelectedWordId(null);
        setShowTranslation(false);
        setClozeNotice(null);
        clozeStartedAtRef.current = Date.now();
      }
      return next;
    });
  };

  const handleCycleHint = () => {
    if (!activeBlankMeta) return;
    setHintLevels((prev) => {
      const curr = prev[activeBlankMeta.key];
      const next: 1 | 2 = curr === 1 ? 2 : 1;
      return { ...prev, [activeBlankMeta.key]: next };
    });
  };

  const handleCheckCloze = async () => {
    if (allBlanks.length === 0) return;
    // Prevent duplicate QuizSessionRecord writes if current submission was already checked
    if (clozeCheck) return;

    const hasAnyInput = allBlanks.some((b) => (clozeInputs[b.key] ?? '').trim().length > 0);
    if (!hasAnyInput) {
      setClozeNotice('请先在空格中填入至少一个单词后再核对答案。');
      return;
    }

    setClozeNotice(null);
    const results: ClozeCheckState['results'] = {};
    let correct = 0;
    const wrongIds = new Set<string>();

    for (const blank of allBlanks) {
      const userVal = clozeInputs[blank.key] ?? '';
      const check = checkClozeAnswer(userVal, blank.surface, blank.baseWord);
      results[blank.key] = check;
      if (check.isCorrect) {
        correct += 1;
      } else {
        wrongIds.add(blank.wordId);
      }
    }

    const wrongWordIds = Array.from(wrongIds);
    setClozeCheck({
      total: allBlanks.length,
      correct,
      wrongWordIds,
      results,
    });
    setWrongAddedMsg(null);

    const durationSec = Math.max(1, Math.round((Date.now() - clozeStartedAtRef.current) / 1000));
    await saveQuizSession({
      id: `cloze-${Date.now()}`,
      mode: 'cloze',
      chapter: selectedChapter,
      totalCount: allBlanks.length,
      correctCount: correct,
      wrongWordIds,
      durationSec,
      createdAt: new Date().toISOString(),
    });
  };

  const handleAddWrongToWordbook = async () => {
    if (!clozeCheck || clozeCheck.wrongWordIds.length === 0) return;
    for (const wordId of clozeCheck.wrongWordIds) {
      await recordWordReview(wordId, 'forgot');
    }
    setWrongAddedMsg(`已将 ${clozeCheck.wrongWordIds.length} 个错词标为「忘记」并加入单词本`);
  };

  const handleResetCloze = () => {
    setClozeInputs({});
    setClozeCheck(null);
    setClozeNotice(null);
    setHintLevels({});
    setWrongAddedMsg(null);
    clozeStartedAtRef.current = Date.now();
  };

  const focusNextBlank = (currentKey: string) => {
    const idx = allBlanks.findIndex((b) => b.key === currentKey);
    if (idx >= 0 && idx + 1 < allBlanks.length) {
      const nextKey = allBlanks[idx + 1]!.key;
      setActiveBlankKey(nextKey);
      blankInputRefs.current[nextKey]?.focus();
    } else if (idx === allBlanks.length - 1) {
      void handleCheckCloze();
    }
  };

  const activeHintText =
    activeBlankMeta && hintLevels[activeBlankMeta.key]
      ? getProgressiveHint(
          activeBlankMeta.surface,
          activeBlankMeta.pos,
          hintLevels[activeBlankMeta.key]!,
        )
      : null;

  return (
    <div className={`min-w-0 space-y-3 ${selectedWord && !isClozeMode ? 'pb-56' : ''}`}>
      {/* Chapter & Mode Selector Card */}
      <div className="space-y-2.5 rounded-2xl border border-stone-200/90 bg-white p-3.5 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <label
              htmlFor="story-chapter-select"
              className="shrink-0 text-xs font-semibold text-stone-600 dark:text-slate-300"
            >
              章节
            </label>
            <select
              id="story-chapter-select"
              data-testid="story-chapter-select"
              value={selectedChapter}
              onChange={(e) => setSelectedChapter(Number(e.target.value))}
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-stone-200 bg-[#F7F5F0]/70 px-3 text-base font-semibold text-stone-900 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {chapters.map((ch) => (
                <option key={ch.chapter} value={ch.chapter}>
                  {`Ch.${ch.chapter} · ${ch.title}（${ch.total}词）`}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            data-testid="toggle-cloze"
            onClick={handleToggleCloze}
            disabled={!activeEntry || allBlanks.length === 0}
            className={`inline-flex min-h-[44px] shrink-0 touch-manipulation items-center gap-1.5 rounded-xl border px-3.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
              isClozeMode
                ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white dark:border-blue-600 dark:bg-blue-700'
                : 'border-stone-300 bg-white text-stone-800 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100'
            }`}
          >
            {isClozeMode ? (
              <>
                <BookOpen className="h-4 w-4 shrink-0" />
                <span>切回阅读</span>
              </>
            ) : (
              <>
                <PenLine className="h-4 w-4 shrink-0" />
                <span>语境挖空</span>
              </>
            )}
          </button>
        </div>

        {/* 3 Passage Modes */}
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-stone-100 p-1 dark:bg-slate-800/80">
          {MODE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = mode === opt.mode;
            return (
              <button
                key={opt.mode}
                type="button"
                data-testid={`story-mode-${opt.mode}`}
                onClick={() => handleModeSwitch(opt.mode)}
                className={`inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold transition-all ${
                  active
                    ? 'bg-white text-[#1E3A5F] shadow-xs dark:bg-slate-900 dark:text-blue-300'
                    : 'text-stone-600 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* Optional Topic Hint for V3 News mode */}
        {mode === 'chapter_news' && (
          <input
            type="text"
            value={topicHint}
            onChange={(e) => setTopicHint(e.target.value)}
            placeholder="时事主题提示（可选，例如：极端高温与海绵城市、AI 监管）"
            className="min-h-[44px] w-full rounded-xl border border-stone-200 bg-white px-3 text-base text-stone-800 placeholder:text-stone-400 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-500"
          />
        )}

        {/* Version control bar */}
        <VersionControlBar
          versions={versions}
          activeEntry={activeEntry}
          isGenerating={isGenerating}
          onSelectVersion={handleSelectVersion}
          onToggleLock={handleToggleLock}
          onGenerate={handleGenerate}
          generateLabel="AI 生成短文"
        />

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
      </div>

      {/* Passage Content Card */}
      {activeEntry ? (
        <article className="min-w-0 space-y-4 rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]">
          {/* Title & Meta */}
          <header className="space-y-1.5 border-b border-stone-200/80 pb-3 dark:border-slate-700/80">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-[#1E3A5F] dark:bg-blue-950/50 dark:text-blue-300">
                {activeEntry.payload.level || 'B2–C1'}
              </span>
              <span className="rounded-md bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600 dark:bg-slate-800 dark:text-slate-300">
                {isClozeMode
                  ? `语境挖空 · 共 ${allBlanks.length} 空`
                  : `点击高亮词速查 · 含 ${allBlanks.length} 处核心词`}
              </span>
            </div>
            <h3 className="font-oxford text-lg leading-snug font-bold text-stone-900 break-words dark:text-slate-100">
              {activeEntry.payload.title}
            </h3>
            {activeEntry.payload.subtitle && (
              <p className="text-xs text-stone-500 dark:text-slate-400">
                {activeEntry.payload.subtitle}
              </p>
            )}
            {activeEntry.payload.summary && (
              <p className="rounded-xl bg-[#F7F5F0] px-3 py-2 text-xs leading-relaxed text-stone-700 dark:bg-slate-800/60 dark:text-slate-300">
                {activeEntry.payload.summary}
              </p>
            )}
          </header>

          {/* Cloze Toolbar (Hint + Progress) */}
          {isClozeMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200/80 bg-blue-50/50 px-3 py-2 text-xs dark:border-blue-900/60 dark:bg-blue-950/30">
              <div className="min-w-0 flex-1">
                {activeHintText ? (
                  <p className="font-mono font-semibold text-[#1E3A5F] break-words dark:text-blue-300">
                    提示：{activeHintText}
                  </p>
                ) : (
                  <p className="text-stone-600 dark:text-slate-300">
                    按{' '}
                    <kbd className="rounded border border-stone-300 bg-white px-1 py-0.5 font-mono text-[10px] dark:border-slate-600 dark:bg-slate-800">
                      Enter
                    </kbd>{' '}
                    跳下一空，需要时可点右侧获取渐进提示。
                  </p>
                )}
              </div>
              <button
                type="button"
                data-testid="btn-cloze-hint"
                onClick={handleCycleHint}
                disabled={!activeBlankMeta}
                className="inline-flex min-h-[40px] shrink-0 touch-manipulation items-center gap-1 rounded-lg border border-blue-300 bg-white px-2.5 text-xs font-semibold text-[#1E3A5F] hover:bg-blue-50 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300"
              >
                <HelpCircle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {activeBlankMeta && hintLevels[activeBlankMeta.key] === 1
                    ? '更多提示'
                    : '词性/首字母提示'}
                </span>
              </button>
            </div>
          )}

          {/* Paragraphs */}
          <div className="space-y-4">
            {tokenizedParagraphs.map(({ tokens, blankKeys }, pIdx) => (
              <div key={pIdx} className="space-y-2">
                <p
                  className={`font-oxford text-[15.5px] text-stone-800 break-words dark:text-slate-200 ${
                    isClozeMode ? 'leading-10' : 'leading-8'
                  }`}
                >
                  {tokens.map((tok, tIdx) => {
                    if (tok.kind === 'text' || !tok.wordId) {
                      return <span key={tIdx}>{tok.text}</span>;
                    }

                    const blankKey = blankKeys[tIdx]!;
                    const blankOrder = blankOrderByKey[blankKey] ?? 1;

                    if (!isClozeMode) {
                      const isSelected = selectedWordId === tok.wordId;
                      return (
                        <button
                          key={tIdx}
                          type="button"
                          data-testid={`story-word-${tok.wordId}`}
                          onClick={() => {
                            setSelectedWordId(tok.wordId!);
                            setRatingNotice(null);
                            setAudioSourceNote(null);
                          }}
                          className={`mx-0.5 inline touch-manipulation rounded px-1 py-0.5 font-sans text-[15px] font-semibold transition-colors ${
                            isSelected
                              ? 'bg-[#1E3A5F] text-white dark:bg-blue-600'
                              : 'border-b-2 border-[#1E3A5F]/45 bg-blue-50/80 text-[#1E3A5F] hover:bg-blue-100 dark:border-blue-400/50 dark:bg-blue-950/60 dark:text-blue-300'
                          }`}
                        >
                          {tok.text}
                        </button>
                      );
                    }

                    // Cloze mode inline blank input (no answer leaked in aria-label, 16px on mobile to prevent iOS auto-zoom)
                    const result = clozeCheck?.results[blankKey];
                    const value = clozeInputs[blankKey] ?? '';
                    const widthCh = Math.min(18, Math.max(8, tok.text.length + 2));

                    return (
                      <span key={tIdx} className="mx-1 inline-flex flex-wrap items-baseline gap-1">
                        <input
                          ref={(el) => {
                            blankInputRefs.current[blankKey] = el;
                          }}
                          type="text"
                          data-testid={`cloze-input-${tok.wordId}`}
                          value={value}
                          onFocus={() => setActiveBlankKey(blankKey)}
                          onChange={(e) => {
                            setClozeInputs((prev) => ({ ...prev, [blankKey]: e.target.value }));
                            if (clozeCheck) {
                              setClozeCheck(null);
                            }
                            if (clozeNotice) {
                              setClozeNotice(null);
                            }
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              focusNextBlank(blankKey);
                            }
                          }}
                          autoComplete="off"
                          autoCorrect="off"
                          autoCapitalize="none"
                          spellCheck={false}
                          aria-label={`第 ${blankOrder} 空，${tok.text.length} 个字母`}
                          placeholder={
                            hintLevels[blankKey]
                              ? `${tok.text[0]}...`
                              : `${tok.text.length}字`
                          }
                          style={{ width: `${widthCh}ch`, maxWidth: '100%' }}
                          className={`inline-block min-h-[36px] rounded-lg border px-2 py-1 font-sans text-base font-semibold transition-colors focus:outline-none sm:text-sm ${
                            result
                              ? result.isCorrect
                                ? 'border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-200'
                                : 'border-rose-400 bg-rose-50 text-rose-900 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-200'
                              : activeBlankKey === blankKey
                                ? 'border-[#1E3A5F] bg-blue-50/40 text-stone-900 ring-1 ring-[#1E3A5F]/30 dark:border-blue-400 dark:bg-slate-800 dark:text-slate-100'
                                : 'border-stone-300 bg-[#F7F5F0] text-stone-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100'
                          }`}
                        />
                        {result && !result.isCorrect && (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-sans text-xs font-bold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800">
                            {tok.text}
                          </span>
                        )}
                      </span>
                    );
                  })}
                </p>

                {/* Optional Chinese translation per paragraph (hidden automatically in Cloze mode) */}
                {!isClozeMode && showTranslation && activeEntry.payload.translation?.[pIdx] && (
                  <p className="rounded-lg bg-stone-50 px-3 py-2 text-xs leading-relaxed text-stone-600 dark:bg-slate-800/50 dark:text-slate-400">
                    {activeEntry.payload.translation[pIdx]}
                  </p>
                )}
              </div>
            ))}
          </div>

          {/* Reading mode translation toggle */}
          {!isClozeMode &&
            activeEntry.payload.translation &&
            activeEntry.payload.translation.length > 0 && (
              <div className="border-t border-stone-200/80 pt-3 dark:border-slate-700/80">
                <button
                  type="button"
                  onClick={() => setShowTranslation((v) => !v)}
                  className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-3.5 text-xs font-semibold text-stone-700 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {showTranslation ? (
                    <>
                      <EyeOff className="h-4 w-4 shrink-0" />
                      <span>隐藏参考译文</span>
                    </>
                  ) : (
                    <>
                      <Eye className="h-4 w-4 shrink-0" />
                      <span>显示参考译文</span>
                    </>
                  )}
                </button>
              </div>
            )}

          {/* Cloze Action & Result Bar */}
          {isClozeMode && (
            <div className="space-y-3 border-t border-stone-200/80 pt-3 dark:border-slate-700/80">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="btn-check-cloze"
                  onClick={() => void handleCheckCloze()}
                  disabled={Boolean(clozeCheck)}
                  className="inline-flex min-h-[44px] flex-1 touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#162d4a] disabled:opacity-60 dark:bg-blue-700 dark:hover:bg-blue-600"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{clozeCheck ? '已核对本次答案' : '核对答案'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetCloze}
                  className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-stone-300 bg-white px-3.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                >
                  <RotateCcw className="h-4 w-4 shrink-0" />
                  <span>清空重填</span>
                </button>
              </div>

              {clozeNotice && (
                <p
                  role="status"
                  className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200"
                >
                  {clozeNotice}
                </p>
              )}

              {clozeCheck && (
                <div
                  data-testid="cloze-score-summary"
                  className="space-y-2.5 rounded-xl border border-stone-200 bg-[#F7F5F0] p-3 text-xs dark:border-slate-700 dark:bg-slate-800/70"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-stone-900 dark:text-slate-100">
                      挖空得分：{clozeCheck.correct} / {clozeCheck.total}（
                      {Math.round((clozeCheck.correct / Math.max(1, clozeCheck.total)) * 100)}%）
                    </span>
                    <span className="text-stone-500 dark:text-slate-400">
                      {clozeCheck.wrongWordIds.length === 0
                        ? '全部准确命中！'
                        : `${clozeCheck.wrongWordIds.length} 个词条待巩固`}
                    </span>
                  </div>

                  {clozeCheck.wrongWordIds.length > 0 && (
                    <button
                      type="button"
                      data-testid="btn-add-cloze-wrong"
                      onClick={() => void handleAddWrongToWordbook()}
                      className="inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-200"
                    >
                      <BookmarkPlus className="h-4 w-4 shrink-0" />
                      <span>将 {clozeCheck.wrongWordIds.length} 个错词一键加入单词本</span>
                    </button>
                  )}

                  {wrongAddedMsg && (
                    <p className="font-medium text-emerald-700 dark:text-emerald-400">
                      {wrongAddedMsg}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </article>
      ) : (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-6 text-center dark:border-slate-700 dark:bg-[#1B1F23]">
          <BookOpen className="mx-auto mb-2 h-6 w-6 text-stone-400 dark:text-slate-500" />
          <p className="text-sm font-semibold text-stone-800 dark:text-slate-200">
            当前章节与模式暂无本地缓存短文
          </p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-stone-500 dark:text-slate-400">
            可点击上方「AI 生成短文」立即生成，或先体验内置离线精校示范短文。
          </p>
          {(selectedChapter !== 1 || mode !== 'chapter_story') && (
            <button
              type="button"
              data-testid="btn-jump-ch1-demo"
              onClick={() => {
                setSelectedChapter(1);
                setMode('chapter_story');
              }}
              className="mt-3.5 inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#162d4a] dark:bg-blue-700 dark:hover:bg-blue-600"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>一键体验 Ch.1 精校示范</span>
            </button>
          )}
        </div>
      )}

      {/* Tapped Highlighted Word Fixed Bottom Sheet (always visible above bottom nav bar) */}
      {selectedWord && !isClozeMode && (
        <div
          role="dialog"
          aria-label={`${selectedWord.word} 速查卡片`}
          className="fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-40 mx-auto max-w-[480px] px-3 sm:max-w-2xl"
        >
          <div
            data-testid="story-word-popover"
            className="max-h-[58dvh] overflow-y-auto rounded-2xl border border-[#1E3A5F]/25 bg-white/98 p-4 shadow-2xl backdrop-blur-md dark:border-blue-500/40 dark:bg-[#1B1F23]/98"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h4 className="font-oxford text-xl font-bold text-stone-900 dark:text-slate-100">
                    {selectedWord.word}
                  </h4>
                  {selectedWord.pos.map((tag) => (
                    <PosBadge key={tag} pos={tag} size="xs" />
                  ))}
                </div>
                {(selectedWord.phonetics.uk || selectedWord.phonetics.us) && (
                  <p className="mt-0.5 font-mono text-xs text-stone-500 dark:text-slate-400">
                    {selectedWord.phonetics.uk && `UK ${selectedWord.phonetics.uk}`}
                    {selectedWord.phonetics.uk && selectedWord.phonetics.us && ' · '}
                    {selectedWord.phonetics.us && `US ${selectedWord.phonetics.us}`}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedWordId(null)}
                aria-label="关闭单词速查卡片"
                className="inline-flex h-10 w-10 shrink-0 touch-manipulation items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* UK / US Audio Buttons */}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePlayWord(selectedWord.word, 'uk')}
                className={`inline-flex min-h-[40px] touch-manipulation items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${
                  defaultAccent === 'uk'
                    ? 'border-[#1E3A5F] bg-blue-50 text-[#1E3A5F] dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                    : 'border-stone-200 bg-stone-50 text-stone-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>英音 UK</span>
              </button>
              <button
                type="button"
                onClick={() => void handlePlayWord(selectedWord.word, 'us')}
                className={`inline-flex min-h-[40px] touch-manipulation items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${
                  defaultAccent === 'us'
                    ? 'border-[#1E3A5F] bg-blue-50 text-[#1E3A5F] dark:border-blue-500 dark:bg-blue-950/50 dark:text-blue-200'
                    : 'border-stone-200 bg-stone-50 text-stone-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>美音 US</span>
              </button>
              {audioSourceNote && (
                <span className="rounded bg-stone-100 px-2 py-0.5 text-[11px] text-stone-500 dark:bg-slate-800 dark:text-slate-400">
                  {audioSourceNote}
                </span>
              )}
            </div>

            {/* POS Meanings & vt./vi. pattern */}
            <div className="mt-2.5 space-y-1.5">
              {selectedWord.posMeanings.map((pm, idx) => (
                <div
                  key={`${pm.pos}-${idx}`}
                  className="rounded-xl bg-[#F7F5F0] px-3 py-2 text-xs dark:bg-slate-800/70"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <PosBadge pos={pm.pos} size="xs" />
                    <span className="font-semibold text-stone-900 dark:text-slate-100">
                      {pm.meaning}
                    </span>
                    {pm.pattern && (
                      <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] font-medium text-amber-900 break-words ring-1 ring-amber-300/80 dark:bg-slate-900 dark:text-amber-300 dark:ring-amber-700/70">
                        {pm.pattern}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Quick 3-state tagging */}
            <div className="mt-3 grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => void handleQuickRate(selectedWord.id, 'forgot')}
                className="min-h-[44px] touch-manipulation rounded-xl border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200"
              >
                忘记
              </button>
              <button
                type="button"
                onClick={() => void handleQuickRate(selectedWord.id, 'fuzzy')}
                className="min-h-[44px] touch-manipulation rounded-xl border border-amber-200 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200"
              >
                模糊
              </button>
              <button
                type="button"
                onClick={() => void handleQuickRate(selectedWord.id, 'known')}
                className="min-h-[44px] touch-manipulation rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200"
              >
                认识
              </button>
            </div>

            {ratingNotice && (
              <p className="mt-2 text-center text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {ratingNotice}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
