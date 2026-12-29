import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  BookOpen,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Globe2,
  GraduationCap,
  HelpCircle,
  Lock,
  Newspaper,
  PenLine,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { db, getSettings, saveQuizSession } from '../../db';
import {
  playSentenceAudio,
  playWordAudio,
  stopWordAudio,
  type AudioPlaybackRate,
} from '../../core/audio';
import {
  buildChapterSummaries,
  getLearnedChapters,
  recordWordbookReview,
  toggleWordbookMembership,
} from '../../core/srs';
import { AiClientError } from '../../core/aiClient';
import {
  generateChapterStory,
  getStoryTargetKey,
  setActiveAiVersion,
  toggleAiVersionLock,
} from '../../core/aiCacheService';
import {
  checkClozeAnswer,
  getProgressiveHint,
  getTokenChipSpacing,
  tokenizePassageWithTargets,
  type PassageToken,
} from '../../core/clozeEngine';
import type {
  AccentType,
  AiCacheEntry,
  LayoutMode,
  PackChapterMeta,
  PackId,
  ReviewRating,
  StoryMode,
  StoryPassagePayload,
  WordEntry,
} from '../../types';
import { PosBadge } from '../word/PosBadge';
import { VersionControlBar } from '../ai/VersionControlBar';

interface StoryReaderPanelProps {
  words: WordEntry[];
  packId?: PackId | 'custom';
  packChapterMeta?: PackChapterMeta[];
  initialChapter?: number;
  initialStoryMode?: StoryMode;
  defaultAccent: AccentType;
  layoutMode?: LayoutMode;
  onNavigateSettings?: () => void;
  onStartChapterStudy?: (chapter: number) => void;
}

interface ClozeBlankMeta {
  key: string;
  order: number;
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
  mode: StoryMode;
  label: string;
  subtitle: string;
  icon: typeof BookOpen;
}> = [
  {
    mode: 'chapter_story',
    label: '用法故事',
    subtitle: '串联本章 20 词用法与高频搭配',
    icon: BookOpen,
  },
  {
    mode: 'chapter_news',
    label: '热点故事',
    subtitle: '结合当下热点时事语境演练',
    icon: Newspaper,
  },
  {
    mode: 'global_story',
    label: '全局故事',
    subtitle: '汇总全部已学章节跨章联结',
    icon: Globe2,
  },
];

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function formatShortChapterLabel(chapter: number, title: string): string {
  const cleaned = title.replace(/^第\s*\d+\s*章\s*[·:：-]?\s*/, '').trim();
  const clamped = cleaned.length > 14 ? `${cleaned.slice(0, 14)}…` : cleaned;
  return `Ch.${chapter} · ${clamped}`;
}

export function StoryReaderPanel({
  words,
  packId = 'ielts-core',
  packChapterMeta,
  initialChapter,
  initialStoryMode,
  defaultAccent,
  layoutMode = 'mobile',
  onNavigateSettings,
  onStartChapterStudy,
}: StoryReaderPanelProps) {
  const chapters = useMemo(
    () =>
      buildChapterSummaries(words, {
        packId: packId === 'custom' ? undefined : packId,
        chapterMeta: packChapterMeta,
      }),
    [words, packId, packChapterMeta],
  );
  const learnedChapters = useMemo(() => getLearnedChapters(words), [words]);

  const [selectedChapter, setSelectedChapter] = useState<number>(initialChapter ?? 1);
  const [mode, setMode] = useState<StoryMode>(initialStoryMode ?? 'chapter_story');
  const [useDemoGlobal, setUseDemoGlobal] = useState(false);
  const [topicHint, setTopicHint] = useState('');
  const [isClozeMode, setIsClozeMode] = useState(false);
  const [showTranslation, setShowTranslation] = useState(false);
  const [showVersionDrawer, setShowVersionDrawer] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [errorState, setErrorState] = useState<{ message: string; hint?: string } | null>(null);

  // Reading bottom-sheet lookup state
  const [selectedWordId, setSelectedWordId] = useState<string | null>(null);
  const [ratingNotice, setRatingNotice] = useState<string | null>(null);
  const [audioSourceNote, setAudioSourceNote] = useState<string | null>(null);

  // Narration (full story / per-paragraph) state
  const [narrationRate, setNarrationRate] = useState<AudioPlaybackRate>(1);
  const [narrationMode, setNarrationMode] = useState<'idle' | 'full' | 'paragraph'>('idle');
  const [playingParagraphIdx, setPlayingParagraphIdx] = useState<number | null>(null);
  const [narrationError, setNarrationError] = useState<string | null>(null);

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
  const narrationRunIdRef = useRef(0);
  const narrationRateRef = useRef<AudioPlaybackRate>(narrationRate);
  const defaultAccentRef = useRef<AccentType>(defaultAccent);
  const paragraphsRef = useRef<string[]>([]);

  narrationRateRef.current = narrationRate;
  defaultAccentRef.current = defaultAccent;

  useEffect(() => {
    if (initialChapter && initialChapter > 0) {
      setSelectedChapter(initialChapter);
      setIsClozeMode(false);
    }
  }, [initialChapter]);

  useEffect(() => {
    if (initialStoryMode) {
      setMode(initialStoryMode);
      setUseDemoGlobal(false);
      setIsClozeMode(false);
    }
  }, [initialStoryMode]);

  useEffect(() => {
    if (chapters.length > 0 && !chapters.some((c) => c.chapter === selectedChapter)) {
      setSelectedChapter(chapters[0]!.chapter);
    }
  }, [chapters, selectedChapter]);

  const effectiveGlobalChapters = useMemo(() => {
    if (useDemoGlobal) return [1, 2];
    return learnedChapters;
  }, [useDemoGlobal, learnedChapters]);

  const shouldShowUnlearnedGlobalPrompt =
    mode === 'global_story' && learnedChapters.length === 0 && !useDemoGlobal;

  const targetKey = useMemo(() => {
    if (mode === 'global_story') {
      return getStoryTargetKey(
        'global_story',
        selectedChapter,
        effectiveGlobalChapters,
        packId,
      );
    }
    return getStoryTargetKey(mode, selectedChapter, undefined, packId);
  }, [mode, selectedChapter, effectiveGlobalChapters, packId]);

  const versions =
    useLiveQuery(async () => {
      if (shouldShowUnlearnedGlobalPrompt) {
        return [] as AiCacheEntry<StoryPassagePayload>[];
      }
      const list = await db.aiCache
        .where('[type+targetKey]')
        .equals([mode, targetKey])
        .toArray();
      return (list as AiCacheEntry<StoryPassagePayload>[]).sort(
        (a, b) => b.version - a.version,
      );
    }, [mode, targetKey, shouldShowUnlearnedGlobalPrompt]) ?? [];

  const activeEntry = useMemo(
    () =>
      shouldShowUnlearnedGlobalPrompt
        ? undefined
        : versions.find((v) => v.isActive) ?? versions[0],
    [versions, shouldShowUnlearnedGlobalPrompt],
  );

  paragraphsRef.current = activeEntry?.payload.paragraphs ?? [];

  const stopNarration = () => {
    narrationRunIdRef.current += 1;
    stopWordAudio();
    setNarrationMode('idle');
    setPlayingParagraphIdx(null);
    setNarrationError(null);
  };

  const playParagraphAt = async (
    pIdx: number,
    runMode: 'full' | 'paragraph',
    rateOverride?: AudioPlaybackRate,
  ) => {
    const paragraphs = paragraphsRef.current;
    const text = paragraphs[pIdx]?.trim();
    if (!text) {
      stopNarration();
      return;
    }

    const runId = narrationRunIdRef.current + 1;
    narrationRunIdRef.current = runId;
    setNarrationMode(runMode);
    setPlayingParagraphIdx(pIdx);
    setNarrationError(null);

    const activeRate = rateOverride ?? narrationRateRef.current;
    const res = await playSentenceAudio(text, {
      accent: defaultAccentRef.current,
      rate: activeRate,
      onEnd: () => {
        if (narrationRunIdRef.current !== runId) return;
        if (runMode === 'full') {
          const nextIdx = pIdx + 1;
          if (nextIdx < paragraphsRef.current.length) {
            void playParagraphAt(nextIdx, 'full');
            return;
          }
        }
        setNarrationMode('idle');
        setPlayingParagraphIdx(null);
      },
    });

    if (narrationRunIdRef.current !== runId) return;
    if (!res.ok) {
      setNarrationMode('idle');
      setPlayingParagraphIdx(null);
      setNarrationError(res.error ?? '当前设备暂不支持在线或本地语音朗读');
    }
  };

  const handleToggleFullNarration = () => {
    if (narrationMode === 'full') {
      stopNarration();
      return;
    }
    if (paragraphsRef.current.length === 0) return;
    void playParagraphAt(0, 'full');
  };

  const handleToggleParagraphNarration = (pIdx: number) => {
    if (playingParagraphIdx === pIdx && narrationMode !== 'idle') {
      stopNarration();
      return;
    }
    void playParagraphAt(pIdx, 'paragraph');
  };

  const handleToggleNarrationRate = () => {
    const nextRate: AudioPlaybackRate = narrationRate === 1 ? 0.75 : 1;
    narrationRateRef.current = nextRate;
    setNarrationRate(nextRate);
    if (playingParagraphIdx !== null && narrationMode !== 'idle') {
      void playParagraphAt(playingParagraphIdx, narrationMode, nextRate);
    }
  };

  // Stop narration when switching story, chapter, mode, demo toggle, or cloze mode, and on unmount
  useEffect(() => {
    stopNarration();
  }, [mode, selectedChapter, useDemoGlobal, activeEntry?.id, isClozeMode]);

  useEffect(() => {
    return () => {
      narrationRunIdRef.current += 1;
      stopWordAudio();
    };
  }, []);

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
  }, [mode, selectedChapter, targetKey]);

  useEffect(() => {
    return () => {
      if (ratingTimerRef.current) {
        clearTimeout(ratingTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setIsClozeMode(false);
    setShowTranslation(false);
    setSelectedWordId(null);
    setClozeInputs({});
    setClozeCheck(null);
    setClozeNotice(null);
    setActiveBlankKey(null);
    setHintLevels({});
    setWrongAddedMsg(null);
    clozeStartedAtRef.current = Date.now();
  }, [mode, selectedChapter, useDemoGlobal]);

  useEffect(() => {
    setSelectedWordId(null);
    setClozeInputs({});
    setClozeCheck(null);
    setClozeNotice(null);
    setActiveBlankKey(null);
    setHintLevels({});
    setWrongAddedMsg(null);
    clozeStartedAtRef.current = Date.now();
  }, [activeEntry?.id]);

  const wordById = useMemo(() => {
    const map = new Map<string, WordEntry>();
    for (const w of words) map.set(w.id, w);
    return map;
  }, [words]);

  const chapterWords = useMemo(
    () => words.filter((w) => w.chapter === selectedChapter),
    [words, selectedChapter],
  );

  // Strictly learned-only words for real global_story; demo mode uses Ch.1-2 curated words
  const learnedWordsPool = useMemo(() => {
    if (useDemoGlobal) {
      return words.filter((w) => w.chapter === 1 || w.chapter === 2);
    }
    return words.filter((w) => w.learnedInChapter);
  }, [words, useDemoGlobal]);

  const passageTargetWords = useMemo(() => {
    if (!activeEntry) {
      return mode === 'global_story' ? learnedWordsPool : chapterWords;
    }
    const targetWordSet = new Set(
      (activeEntry.payload.targetWords ?? []).map((w) => w.trim().toLowerCase()),
    );
    if (mode === 'global_story') {
      if (targetWordSet.size > 0) {
        const byTarget = words.filter((w) => targetWordSet.has(w.word.trim().toLowerCase()));
        if (byTarget.length > 0) return byTarget;
      }
      return learnedWordsPool.length > 0 ? learnedWordsPool : chapterWords;
    }
    const chapterSet = new Set(activeEntry.payload.chapters ?? [selectedChapter]);
    const matched = words.filter(
      (w) => chapterSet.has(w.chapter) || targetWordSet.has(w.word.trim().toLowerCase()),
    );
    return matched.length > 0 ? matched : chapterWords;
  }, [activeEntry, chapterWords, learnedWordsPool, mode, selectedChapter, words]);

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

  const handleModeSwitch = (nextMode: StoryMode) => {
    setMode(nextMode);
    setIsClozeMode(false);
    setShowTranslation(false);
    setShowVersionDrawer(false);
    if (nextMode !== 'global_story') {
      setUseDemoGlobal(false);
    }
  };

  const chapterSummaryByNum = useMemo(() => {
    const map = new Map<number, (typeof chapters)[number]>();
    for (const ch of chapters) map.set(ch.chapter, ch);
    return map;
  }, [chapters]);

  const globalScopeDisplay = useMemo(() => {
    if (useDemoGlobal) {
      return {
        label: '示范：',
        items: effectiveGlobalChapters.map((ch) => `Ch.${ch}`),
      };
    }
    if (effectiveGlobalChapters.length === 0) {
      return { label: '学习范围：', items: [] as string[] };
    }
    const allCompleted = effectiveGlobalChapters.every((ch) =>
      Boolean(chapterSummaryByNum.get(ch)?.isCompleted),
    );
    if (allCompleted) {
      return {
        label: '已学章节：',
        items: effectiveGlobalChapters.map((ch) => `第 ${ch} 章`),
      };
    }
    return {
      label: '含已学词：',
      items: effectiveGlobalChapters.map((ch) => {
        const s = chapterSummaryByNum.get(ch);
        return s ? `Ch.${ch} (${s.learnedCount}/${s.total})` : `Ch.${ch}`;
      }),
    };
  }, [useDemoGlobal, effectiveGlobalChapters, chapterSummaryByNum]);

  const generateLabel = mode === 'global_story' ? 'AI 生成全局故事' : 'AI 生成本章故事';
  const canToggleCloze = Boolean(activeEntry && allBlanks.length > 0);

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
    if (mode === 'global_story') {
      if (effectiveGlobalChapters.length === 0 || learnedWordsPool.length === 0) {
        setErrorState({
          message: '你尚未学习任何章节，暂无法基于已学词汇生成全局故事。',
          hint: '你可以先点击「去学习第 1 章」，或点击「一键体验 Ch.1–2 全局示范」。',
        });
        return;
      }
    } else if (chapterWords.length === 0) {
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
      await generateChapterStory(
        selectedChapter,
        mode === 'global_story' ? learnedWordsPool : chapterWords,
        mode,
        settings.ai,
        {
          learnedWords: mode === 'global_story' ? learnedWordsPool : undefined,
          learnedChapters: mode === 'global_story' ? effectiveGlobalChapters : undefined,
          force: Boolean(activeEntry),
          topicHint: mode === 'chapter_news' ? topicHint.trim() || undefined : undefined,
          signal: controller.signal,
          packId,
        },
      );
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) {
        return;
      }
      if (err instanceof AiClientError) {
        setErrorState({ message: err.message, hint: err.hint });
      } else {
        setErrorState({
          message: err instanceof Error ? err.message : '生成故事失败',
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
    if (narrationMode !== 'idle') {
      stopNarration();
    }
    setAudioSourceNote(null);
    const res = await playWordAudio(wordText, accent);
    if (res.ok && res.source === 'speech') {
      setAudioSourceNote('本地语音');
    } else if (!res.ok) {
      setAudioSourceNote(res.error ?? '发音暂不可用');
    }
  };

  const flashNotice = (msg: string) => {
    setRatingNotice(msg);
    if (ratingTimerRef.current) {
      clearTimeout(ratingTimerRef.current);
    }
    ratingTimerRef.current = setTimeout(() => setRatingNotice(null), 2200);
  };

  const handleToggleWordbookFromPopover = async (word: WordEntry) => {
    const nextInBook = !word.inWordbook;
    await toggleWordbookMembership(word.id, nextInBook);
    flashNotice(nextInBook ? '已加入生词本（可在生词本复习二次打标）' : '已移出生词本');
  };

  const handleQuickRateInWordbook = async (wordId: string, rating: ReviewRating) => {
    const word = wordById.get(wordId);
    if (!word || !word.inWordbook || word.bookStatus === rating) {
      return;
    }
    await recordWordbookReview(wordId, rating);
    const labelMap: Record<ReviewRating, string> = {
      forgot: '已更新生词本标签为「忘记」',
      fuzzy: '已更新生词本标签为「模糊」',
      known: '已更新生词本标签为「认识」',
    };
    flashNotice(labelMap[rating]);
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
      chapter: mode === 'global_story' ? undefined : selectedChapter,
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
      await toggleWordbookMembership(wordId, true);
    }
    setWrongAddedMsg(`已将 ${clozeCheck.wrongWordIds.length} 个错词加入生词本`);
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
      {/* Compact 2-Row Mode & Action Controls Card */}
      <div className="space-y-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-2.5 shadow-xs">
        {/* Row 1: 3 Compact Story Modes */}
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg-subtle)] p-0.5">
          {MODE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = mode === opt.mode;
            return (
              <button
                key={opt.mode}
                type="button"
                data-testid={`story-mode-${opt.mode}`}
                onClick={() => handleModeSwitch(opt.mode)}
                className={`inline-flex min-h-[38px] touch-manipulation items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-semibold transition-all ${
                  active
                    ? 'bg-[var(--bg-card)] text-[var(--brand-ink)] shadow-xs'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>

        {/* Row 2: Unified Compact Chapter / Scope + Cloze Toggle + Version Drawer Toggle + Generate */}
        <div className="flex items-center gap-1.5">
          {mode !== 'global_story' ? (
            <select
              id="story-chapter-select"
              aria-label="选择章节"
              data-testid="story-chapter-select"
              value={selectedChapter}
              onChange={(e) => {
                setSelectedChapter(Number(e.target.value));
                setIsClozeMode(false);
              }}
              className="min-h-[38px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-xs font-semibold text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
            >
              {chapters.map((ch) => (
                <option key={ch.chapter} value={ch.chapter}>
                  {formatShortChapterLabel(ch.chapter, ch.title)}
                </option>
              ))}
            </select>
          ) : (
            <div
              data-testid="global-story-chapters"
              className="flex min-h-[38px] min-w-0 flex-1 items-center gap-1 overflow-x-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[11px] whitespace-nowrap"
            >
              <span className="shrink-0 font-semibold text-[var(--ink-secondary)]">
                {globalScopeDisplay.label}
              </span>
              {globalScopeDisplay.items.length > 0 ? (
                <>
                  {globalScopeDisplay.items.map((label) => (
                    <span
                      key={label}
                      className="shrink-0 rounded-full bg-[var(--bg-card)] px-2 py-0.5 font-semibold text-[var(--brand-ink)] ring-1 ring-[var(--border-hairline)]"
                    >
                      {label}
                    </span>
                  ))}
                  {useDemoGlobal && learnedChapters.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsClozeMode(false);
                        setUseDemoGlobal(false);
                      }}
                      className="ml-auto shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brand-ink)] hover:bg-[var(--bg-elevated)]"
                    >
                      退出
                    </button>
                  )}
                </>
              ) : (
                <span className="truncate text-[var(--ink-muted)]">暂未学习任何章节</span>
              )}
            </div>
          )}

          {canToggleCloze && (
            <button
              type="button"
              data-testid="toggle-cloze"
              onClick={handleToggleCloze}
              className={`inline-flex min-h-[38px] shrink-0 touch-manipulation items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold transition-colors ${
                isClozeMode
                  ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-hover)]'
                  : 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {isClozeMode ? (
                <>
                  <BookOpen className="h-3.5 w-3.5 shrink-0" />
                  <span>阅读</span>
                </>
              ) : (
                <>
                  <PenLine className="h-3.5 w-3.5 shrink-0" />
                  <span>挖空</span>
                </>
              )}
            </button>
          )}

          {!shouldShowUnlearnedGlobalPrompt && activeEntry && (
            <button
              type="button"
              data-testid="btn-toggle-version-drawer"
              aria-expanded={showVersionDrawer}
              aria-label="展开或收起版本控制"
              onClick={() => setShowVersionDrawer((v) => !v)}
              className={`inline-flex min-h-[38px] shrink-0 touch-manipulation items-center gap-0.5 rounded-xl border px-2 text-xs font-semibold transition-colors ${
                activeEntry.isLocked
                  ? 'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600/70 dark:bg-amber-950/60 dark:text-amber-200'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {activeEntry.isLocked && <Lock className="h-3 w-3 shrink-0" />}
              <span>v{activeEntry.version}</span>
              {showVersionDrawer ? (
                <ChevronUp className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              )}
            </button>
          )}

          {!shouldShowUnlearnedGlobalPrompt && !showVersionDrawer && (
            <button
              type="button"
              data-testid="btn-ai-generate"
              onClick={handleGenerate}
              disabled={isGenerating || Boolean(activeEntry?.isLocked)}
              title={
                activeEntry?.isLocked
                  ? '当前版本已锁定，请展开版本控制解锁后再重新生成'
                  : activeEntry
                    ? '保留旧版本并生成新版本'
                    : generateLabel
              }
              className={`inline-flex min-h-[38px] shrink-0 touch-manipulation items-center gap-1 rounded-xl px-2.5 text-xs font-semibold transition-colors ${
                activeEntry?.isLocked
                  ? 'cursor-not-allowed border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-muted)]'
                  : 'bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-hover)] disabled:opacity-60'
              }`}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 shrink-0 ${isGenerating ? 'animate-spin' : ''}`}
              />
              <span>
                {isGenerating ? '生成中' : activeEntry ? '重生' : generateLabel}
              </span>
            </button>
          )}
        </div>

        {/* Optional Topic Hint for Current-Affairs Story mode */}
        {mode === 'chapter_news' && (
          <input
            type="text"
            data-testid="story-news-topic-input"
            value={topicHint}
            onChange={(e) => setTopicHint(e.target.value)}
            placeholder="热点主题提示（可选，如：AI 监管、气候峰会）"
            className="min-h-[38px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none"
          />
        )}

        {/* Collapsible full Version Control Bar */}
        {!shouldShowUnlearnedGlobalPrompt && showVersionDrawer && (
          <VersionControlBar
            versions={versions}
            activeEntry={activeEntry}
            isGenerating={isGenerating}
            onSelectVersion={handleSelectVersion}
            onToggleLock={handleToggleLock}
            onGenerate={handleGenerate}
            generateLabel={generateLabel}
          />
        )}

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
      </div>

      {/* Passage Content Card OR Graceful Empty / Guidance States */}
      {shouldShowUnlearnedGlobalPrompt ? (
        <div
          data-testid="global-story-unlearned-prompt"
          className="space-y-3 rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-card)] p-6 text-center"
        >
          <Globe2 className="mx-auto h-8 w-8 text-[var(--brand-ink)]" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-[var(--ink-primary)]">
              全局故事将自动串联你所有已学习章节的词汇
            </h3>
            <p className="mx-auto max-w-[300px] text-xs leading-relaxed text-[var(--ink-muted)] [text-wrap:balance]">
              你尚未学习任何章节。完成第 1 章后自动串联全部已学词汇，也可先体验 Ch.1–2 精校示范。
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <button
              type="button"
              data-testid="btn-global-story-demo"
              onClick={() => {
                setIsClozeMode(false);
                setShowTranslation(false);
                setUseDemoGlobal(true);
              }}
              className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>一键体验 Ch.1–2 全局示范</span>
            </button>
            {onStartChapterStudy && (
              <button
                type="button"
                data-testid="btn-go-study-ch1"
                onClick={() => onStartChapterStudy(1)}
                className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
              >
                <GraduationCap className="h-4 w-4 shrink-0" />
                <span>去学习第 1 章</span>
              </button>
            )}
          </div>
        </div>
      ) : activeEntry ? (
        <article className="min-w-0 space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs">
          {/* Title & Meta */}
          <header className="space-y-1.5 border-b border-[var(--border-hairline)] pb-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="rounded-md bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--brand-ink)]">
                {activeEntry.payload.level || 'B2–C1'}
              </span>
              <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-secondary)]">
                {isClozeMode
                  ? `语境挖空 · 共 ${allBlanks.length} 空`
                  : `点击高亮词速查 · 含 ${allBlanks.length} 处核心词`}
              </span>
              {mode === 'global_story' && activeEntry.payload.chapters?.length > 0 && (
                <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                  覆盖 Ch.{activeEntry.payload.chapters.join(' · Ch.')}
                </span>
              )}
            </div>
            <h3 className="font-oxford text-lg leading-snug font-bold text-[var(--ink-primary)] break-words">
              {activeEntry.payload.title}
            </h3>
            {activeEntry.payload.subtitle && (
              <p className="text-xs text-[var(--ink-muted)]">
                {activeEntry.payload.subtitle}
              </p>
            )}
            {activeEntry.payload.summary && (
              <p className="rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-xs leading-relaxed text-[var(--ink-secondary)]">
                {activeEntry.payload.summary}
              </p>
            )}
          </header>

          {/* Cloze Toolbar */}
          {isClozeMode && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--brand-soft)] px-3 py-2 text-xs">
              <div className="min-w-0 flex-1">
                {activeHintText ? (
                  <p className="font-mono font-semibold text-[var(--brand-ink)] break-words">
                    提示：{activeHintText}
                  </p>
                ) : (
                  <p className="text-[var(--ink-secondary)]">
                    按{' '}
                    <kbd className="rounded border border-[var(--border-strong)] bg-[var(--bg-card)] px-1 py-0.5 font-mono text-[10px] text-[var(--ink-primary)]">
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
                className="inline-flex min-h-[40px] shrink-0 touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--bg-subtle)]"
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

          {/* Story Narration Toolbar (reading mode) */}
          {!isClozeMode && activeEntry.payload.paragraphs.length > 0 && (
            <div
              data-testid="story-narration-toolbar"
              className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2"
            >
              <button
                type="button"
                data-testid="btn-narrate-full"
                onClick={handleToggleFullNarration}
                aria-pressed={narrationMode === 'full'}
                className={`inline-flex min-h-[40px] shrink-0 touch-manipulation items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors active:scale-[0.98] ${
                  narrationMode === 'full'
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                    : 'border-[var(--border-strong)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:border-[var(--brand-primary)] hover:text-[var(--brand-ink)]'
                }`}
              >
                {narrationMode === 'full' ? (
                  <>
                    <Square className="h-3.5 w-3.5 shrink-0 fill-current" />
                    <span>停止朗读</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="h-3.5 w-3.5 shrink-0 text-[var(--brand-ink)]" />
                    <span>朗读短文</span>
                  </>
                )}
              </button>

              <button
                type="button"
                data-testid="btn-narrate-rate"
                onClick={handleToggleNarrationRate}
                aria-label={`切换短文朗读倍速，当前 ${narrationRate === 0.75 ? '0.75x 慢速' : '1.0x 原速'}`}
                className={`inline-flex min-h-[40px] shrink-0 touch-manipulation items-center rounded-full border px-3 font-mono text-xs font-semibold transition-colors active:scale-[0.98] ${
                  narrationRate === 0.75
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {narrationRate === 0.75 ? '0.75x 慢速' : '1.0x 原速'}
              </button>

              {playingParagraphIdx !== null && narrationMode !== 'idle' && (
                <span className="text-[11px] font-medium text-[var(--brand-ink)]">
                  正在朗读第 {playingParagraphIdx + 1} 段
                </span>
              )}

              {narrationError && (
                <p
                  role="alert"
                  data-testid="story-narration-error"
                  className="w-full rounded-lg border border-rose-200 bg-rose-50/90 px-2.5 py-1.5 text-[11px] font-medium text-rose-800 break-words dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
                >
                  {narrationError}
                </p>
              )}
            </div>
          )}

          {/* Paragraphs */}
          <div className="space-y-4">
            {tokenizedParagraphs.map(({ tokens, blankKeys }, pIdx) => {
              const isParagraphPlaying = playingParagraphIdx === pIdx && narrationMode !== 'idle';
              return (
              <div
                key={pIdx}
                data-testid={`story-paragraph-${pIdx}`}
                className={`space-y-2 rounded-xl border px-3 py-2.5 transition-colors ${
                  !isClozeMode && isParagraphPlaying
                    ? 'border-[var(--brand-primary)]/45 bg-[var(--brand-soft)]/55'
                    : 'border-transparent'
                }`}
              >
                {!isClozeMode && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--ink-muted)]">
                      第 {pIdx + 1} 段
                    </span>
                    <button
                      type="button"
                      data-testid={`btn-narrate-paragraph-${pIdx}`}
                      onClick={() => handleToggleParagraphNarration(pIdx)}
                      aria-pressed={isParagraphPlaying}
                      className={`inline-flex min-h-[40px] shrink-0 touch-manipulation items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors active:scale-[0.98] ${
                        isParagraphPlaying
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)] hover:border-[var(--brand-primary)] hover:text-[var(--brand-ink)]'
                      }`}
                    >
                      {isParagraphPlaying ? (
                        <>
                          <Square className="h-3 w-3 shrink-0 fill-current" />
                          <span>停止</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5 shrink-0" />
                          <span>读本段</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
                <p
                  className={`font-oxford text-[15.5px] text-[var(--ink-primary)] break-words ${
                    isClozeMode ? 'leading-10' : 'leading-8'
                  }`}
                >
                  {tokens.map((tok, tIdx) => {
                    if (tok.kind === 'text' || !tok.wordId) {
                      return <span key={tIdx}>{tok.text}</span>;
                    }

                    const blankKey = blankKeys[tIdx]!;
                    const blankOrder = blankOrderByKey[blankKey] ?? 1;
                    const prevTok = tIdx > 0 ? tokens[tIdx - 1] : undefined;
                    const nextTok = tIdx + 1 < tokens.length ? tokens[tIdx + 1] : undefined;
                    const { trimLeading, trimTrailing } = getTokenChipSpacing(
                      prevTok?.text,
                      nextTok?.text,
                    );

                    if (!isClozeMode) {
                      const isSelected = selectedWordId === tok.wordId;
                      const marginClass = `${trimLeading ? 'ml-0' : 'ml-0.5'} ${trimTrailing ? 'mr-0' : 'mr-0.5'}`;
                      const padClass = `${trimLeading ? 'pl-0.5' : 'pl-1'} ${trimTrailing ? 'pr-0.5' : 'pr-1'}`;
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
                          className={`${marginClass} ${padClass} inline touch-manipulation rounded py-0.5 font-sans text-[15px] font-semibold transition-colors ${
                            isSelected
                              ? 'bg-[var(--brand-primary)] text-white'
                              : 'border-b-2 border-[var(--brand-ink)]/45 bg-[var(--brand-soft)] text-[var(--brand-ink)] hover:opacity-90'
                          }`}
                        >
                          {tok.text}
                        </button>
                      );
                    }

                    // Cloze inline input (non-leaking aria-label, unambiguous letter count placeholder)
                    const result = clozeCheck?.results[blankKey];
                    const value = clozeInputs[blankKey] ?? '';
                    const widthCh = Math.min(18, Math.max(8, tok.text.length + 2));

                    return (
                      <span
                        key={tIdx}
                        className={`${trimLeading ? 'ml-0' : 'ml-1'} ${trimTrailing ? 'mr-0' : 'mr-1'} inline-flex flex-wrap items-baseline gap-1`}
                      >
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
                            if (clozeCheck) setClozeCheck(null);
                            if (clozeNotice) setClozeNotice(null);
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
                              : `${tok.text.length}字母`
                          }
                          style={{ width: `${widthCh}ch`, maxWidth: '100%' }}
                          className={`inline-block min-h-[36px] rounded-lg border px-2 py-1 font-sans text-base font-semibold transition-colors focus:outline-none sm:text-sm ${
                            result
                              ? result.isCorrect
                                ? 'border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-200'
                                : 'border-rose-400 bg-rose-50 text-rose-900 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-200'
                              : activeBlankKey === blankKey
                                ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--ink-primary)] ring-1 ring-[var(--brand-primary)]/30'
                                : 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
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

                {!isClozeMode && showTranslation && activeEntry.payload.translation?.[pIdx] && (
                  <p className="rounded-lg bg-[var(--bg-subtle)] px-3 py-2 text-xs leading-relaxed text-[var(--ink-secondary)]">
                    {activeEntry.payload.translation[pIdx]}
                  </p>
                )}
              </div>
              );
            })}
          </div>

          {/* Reading mode translation toggle */}
          {!isClozeMode &&
            activeEntry.payload.translation &&
            activeEntry.payload.translation.length > 0 && (
              <div className="border-t border-[var(--border-hairline)] pt-3">
                <button
                  type="button"
                  onClick={() => setShowTranslation((v) => !v)}
                  className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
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
            <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="btn-check-cloze"
                  onClick={() => void handleCheckCloze()}
                  disabled={Boolean(clozeCheck)}
                  className="inline-flex min-h-[44px] flex-1 touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)] disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{clozeCheck ? '已核对本次答案' : '核对答案'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetCloze}
                  className="inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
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
                  className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-[var(--ink-primary)]">
                      挖空得分：{clozeCheck.correct} / {clozeCheck.total}（
                      {Math.round((clozeCheck.correct / Math.max(1, clozeCheck.total)) * 100)}%）
                    </span>
                    <span className="text-[var(--ink-muted)]">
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
                      <span>将 {clozeCheck.wrongWordIds.length} 个错词一键加入生词本</span>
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
        <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-card)] p-6 text-center">
          <BookOpen className="mx-auto mb-2 h-6 w-6 text-[var(--ink-muted)]" />
          <p className="text-sm font-semibold text-[var(--ink-primary)]">
            {mode === 'global_story'
              ? `当前已学章节组合（Ch.${effectiveGlobalChapters.join('·')}）暂无缓存全局故事`
              : '当前章节与模式暂无本地缓存故事'}
          </p>
          <p className="mx-auto mt-1 max-w-[300px] text-xs leading-relaxed text-[var(--ink-muted)] [text-wrap:balance]">
            可点击上方「{generateLabel}」创作，或先体验内置示范。
          </p>
          <div className="mt-3.5 flex flex-wrap justify-center gap-2">
            {mode === 'global_story' ? (
              <button
                type="button"
                data-testid="btn-global-story-demo"
                onClick={() => {
                  setIsClozeMode(false);
                  setShowTranslation(false);
                  setUseDemoGlobal(true);
                }}
                className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
              >
                <Sparkles className="h-4 w-4 shrink-0" />
                <span>一键体验 Ch.1–2 全局示范</span>
              </button>
            ) : (
              (selectedChapter !== 1 || mode !== 'chapter_story') && (
                <button
                  type="button"
                  data-testid="btn-jump-ch1-demo"
                  onClick={() => {
                    setIsClozeMode(false);
                    setShowTranslation(false);
                    setSelectedChapter(1);
                    setMode('chapter_story');
                  }}
                  className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-hover)]"
                >
                  <Sparkles className="h-4 w-4 shrink-0" />
                  <span>一键体验 Ch.1 精校示范</span>
                </button>
              )
            )}
          </div>
        </div>
      )}

      {/* Fixed Bottom-Sheet Word Lookup Popover — strictly locked to layoutMode frame width */}
      {selectedWord && !isClozeMode && (
        <div
          role="dialog"
          aria-label={`${selectedWord.word} 速查卡片`}
          className={`fixed inset-x-0 bottom-[calc(64px+env(safe-area-inset-bottom,0px))] z-40 mx-auto px-3 ${
            layoutMode === 'wide' ? 'max-w-2xl' : 'max-w-[480px]'
          }`}
        >
          <div
            data-testid="story-word-popover"
            className="max-h-[58dvh] overflow-y-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)]/98 p-4 shadow-2xl backdrop-blur-md"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h4 className="font-oxford text-xl font-bold text-[var(--ink-primary)]">
                    {selectedWord.word}
                  </h4>
                  {selectedWord.pos.map((tag) => (
                    <PosBadge key={tag} pos={tag} size="xs" />
                  ))}
                </div>
                {(selectedWord.phonetics.uk || selectedWord.phonetics.us) && (
                  <p className="mt-0.5 font-mono text-xs text-[var(--ink-muted)]">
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
                className="inline-flex h-10 w-10 shrink-0 touch-manipulation items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--ink-primary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* UK / US Audio + 1-Tap Wordbook Button */}
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePlayWord(selectedWord.word, 'uk')}
                className={`inline-flex min-h-[40px] touch-manipulation items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${
                  defaultAccent === 'uk'
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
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
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-primary)]'
                }`}
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>美音 US</span>
              </button>

              <button
                type="button"
                data-testid="story-popover-wordbook"
                onClick={() => void handleToggleWordbookFromPopover(selectedWord)}
                className={`ml-auto inline-flex min-h-[40px] touch-manipulation items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                  selectedWord.inWordbook
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200'
                    : 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white hover:bg-[var(--brand-hover)]'
                }`}
              >
                {selectedWord.inWordbook ? (
                  <>
                    <BookmarkCheck className="h-3.5 w-3.5" />
                    <span>已在生词本</span>
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    <span>加入生词本</span>
                  </>
                )}
              </button>
            </div>

            {audioSourceNote && (
              <p className="mt-1.5 text-[11px] text-[var(--ink-muted)]">
                {audioSourceNote}
              </p>
            )}

            {/* POS Meanings & vt./vi. pattern */}
            <div className="mt-2.5 space-y-1.5">
              {selectedWord.posMeanings.map((pm, idx) => (
                <div
                  key={`${pm.pos}-${idx}`}
                  className="rounded-xl bg-[var(--bg-subtle)] px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <PosBadge pos={pm.pos} size="xs" />
                    <span className="font-semibold text-[var(--ink-primary)]">
                      {pm.meaning}
                    </span>
                    {pm.pattern && (
                      <span className="rounded bg-[var(--bg-card)] px-1.5 py-0.5 font-mono text-[11px] font-medium text-amber-900 break-words ring-1 ring-amber-300/80 dark:text-amber-300 dark:ring-amber-700/70">
                        {pm.pattern}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* V1 Two-Stage Wordbook Secondary Tagging: ONLY show forgot/fuzzy/known when already in wordbook! */}
            {selectedWord.inWordbook && (
              <div className="mt-3 space-y-1.5">
                <p className="text-[11px] font-medium text-[var(--ink-muted)]">
                  生词本二次复习打标：
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleQuickRateInWordbook(selectedWord.id, 'forgot')}
                    className={`min-h-[44px] touch-manipulation rounded-xl border text-xs font-semibold transition-colors ${
                      selectedWord.bookStatus === 'forgot'
                        ? 'border-rose-500 bg-rose-600 text-white'
                        : 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-200'
                    }`}
                  >
                    忘记
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickRateInWordbook(selectedWord.id, 'fuzzy')}
                    className={`min-h-[44px] touch-manipulation rounded-xl border text-xs font-semibold transition-colors ${
                      selectedWord.bookStatus === 'fuzzy'
                        ? 'border-amber-500 bg-amber-600 text-white'
                        : 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200'
                    }`}
                  >
                    模糊
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickRateInWordbook(selectedWord.id, 'known')}
                    className={`min-h-[44px] touch-manipulation rounded-xl border text-xs font-semibold transition-colors ${
                      selectedWord.bookStatus === 'known'
                        ? 'border-emerald-500 bg-emerald-600 text-white'
                        : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-200'
                    }`}
                  >
                    认识
                  </button>
                </div>
              </div>
            )}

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
