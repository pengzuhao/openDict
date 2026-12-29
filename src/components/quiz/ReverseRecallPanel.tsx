import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  HelpCircle,
  RotateCcw,
  Volume2,
  XCircle,
} from 'lucide-react';
import { db, saveQuizSession } from '../../db';
import { playWordAudio } from '../../core/audio';
import {
  autoAddWrongWordToWordbook,
  buildChapterSummaries,
  recordWordbookReview,
  toggleWordbookMembership,
  undoAutoAddedWord,
} from '../../core/srs';
import { diffSpelling, getProgressiveHint, type SpellingCharDiff } from '../../core/clozeEngine';
import type {
  AccentType,
  AiCacheEntry,
  PackChapterMeta,
  PackId,
  WordEntry,
  WordParaphrasePayload,
} from '../../types';
import { PosBadge } from '../word/PosBadge';

type RecallSource = 'chapter' | 'wordbook' | 'highfreq';

interface ReverseRecallPanelProps {
  words: WordEntry[];
  packId?: PackId | 'custom';
  packChapterMeta?: PackChapterMeta[];
  initialChapter?: number;
  defaultAccent: AccentType;
}

function formatShortChapterLabel(chapter: number, title: string): string {
  const cleaned = title.replace(/^第\s*\d+\s*章\s*[·:：-]?\s*/, '').trim();
  const clamped = cleaned.length > 14 ? `${cleaned.slice(0, 14)}…` : cleaned;
  return `Ch.${chapter} · ${clamped}`;
}

function maskTargetInText(text: string, targetWord: string): string {
  if (!text || !targetWord) return text;
  const escaped = targetWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`\\b${escaped}\\w*`, 'gi'), '____');
}

export function ReverseRecallPanel({
  words,
  packId = 'ielts-core',
  packChapterMeta,
  initialChapter,
  defaultAccent,
}: ReverseRecallPanelProps) {
  const chapters = useMemo(
    () =>
      buildChapterSummaries(words, {
        packId: packId === 'custom' ? undefined : packId,
        chapterMeta: packChapterMeta,
      }),
    [words, packId, packChapterMeta],
  );
  const [source, setSource] = useState<RecallSource>('chapter');
  const [selectedChapter, setSelectedChapter] = useState<number>(initialChapter ?? 1);

  const [sessionQueue, setSessionQueue] = useState<WordEntry[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [inputVal, setInputVal] = useState('');
  const [hintLevel, setHintLevel] = useState<0 | 1 | 2>(0);
  const [checkedResult, setCheckedResult] = useState<{
    isCorrect: boolean;
    chars: SpellingCharDiff[];
  } | null>(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [wrongWordIds, setWrongWordIds] = useState<string[]>([]);
  const [autoAddState, setAutoAddState] = useState<
    Record<string, 'auto_added' | 'already_in' | 'undone'>
  >({});
  const [wordbookNotice, setWordbookNotice] = useState<Record<string, string>>({});
  const [isFinished, setIsFinished] = useState(false);

  const startedAtRef = useRef<number>(Date.now());
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialChapter && initialChapter > 0) {
      setSelectedChapter(initialChapter);
    }
  }, [initialChapter]);

  useEffect(() => {
    if (chapters.length > 0 && !chapters.some((c) => c.chapter === selectedChapter)) {
      setSelectedChapter(chapters[0]!.chapter);
    }
  }, [chapters, selectedChapter]);

  const wordById = useMemo(() => {
    const map = new Map<string, WordEntry>();
    for (const w of words) map.set(w.id, w);
    return map;
  }, [words]);

  // Load cached paraphrases so we can show Basic -> Band 7-8+ upgrade prompts when available
  const paraphraseCacheMap =
    useLiveQuery(async () => {
      const entries = (await db.aiCache
        .where('type')
        .equals('word_paraphrase')
        .toArray()) as AiCacheEntry<WordParaphrasePayload>[];
      const map = new Map<string, WordParaphrasePayload>();
      for (const entry of entries) {
        if (entry.isActive || !map.has(entry.targetKey)) {
          map.set(entry.targetKey, entry.payload);
        }
      }
      return map;
    }, []) ?? new Map<string, WordParaphrasePayload>();

  const poolWords = useMemo(() => {
    if (source === 'chapter') {
      return words
        .filter((w) => w.chapter === selectedChapter)
        .sort((a, b) => a.orderInChapter - b.orderInChapter);
    }
    if (source === 'wordbook') {
      return words.filter((w) => w.inWordbook);
    }
    return words.filter((w) => w.isHighFreq || w.frequency === 'high');
  }, [words, source, selectedChapter]);

  useEffect(() => {
    setSessionQueue(poolWords);
    setCurrentIdx(0);
    setInputVal('');
    setHintLevel(0);
    setCheckedResult(null);
    setCorrectCount(0);
    setWrongWordIds([]);
    setAutoAddState({});
    setWordbookNotice({});
    setIsFinished(false);
    startedAtRef.current = Date.now();
  }, [source, selectedChapter, poolWords.length]);

  const queuedWord = sessionQueue[currentIdx];
  const currentWord = queuedWord ? (wordById.get(queuedWord.id) ?? queuedWord) : undefined;
  const currentParaphrase = currentWord ? paraphraseCacheMap.get(currentWord.id) : undefined;

  const handleCheck = async () => {
    if (!currentWord || checkedResult) return;
    const result = diffSpelling(inputVal, currentWord.word);
    setCheckedResult(result);
    if (result.isCorrect) {
      setCorrectCount((c) => c + 1);
    } else {
      setWrongWordIds((prev) =>
        prev.includes(currentWord.id) ? prev : [...prev, currentWord.id],
      );
      const wasInWordbook = Boolean(currentWord.inWordbook);
      setAutoAddState((prev) => ({
        ...prev,
        [currentWord.id]: wasInWordbook ? 'already_in' : 'auto_added',
      }));
      const addRes = await autoAddWrongWordToWordbook(currentWord.id);
      if (addRes.alreadyInWordbook) {
        setAutoAddState((prev) => ({ ...prev, [currentWord.id]: 'already_in' }));
      } else if (addRes.addedNow) {
        setAutoAddState((prev) => ({ ...prev, [currentWord.id]: 'auto_added' }));
      }
    }
  };

  const handleAddWordbook = async (wordId: string) => {
    await toggleWordbookMembership(wordId, true);
    setAutoAddState((prev) => ({ ...prev, [wordId]: 'auto_added' }));
    setWordbookNotice((prev) => ({ ...prev, [wordId]: '已入生词本' }));
  };

  const handleUndoAutoAdd = async (wordId: string) => {
    if (autoAddState[wordId] !== 'auto_added') return;
    await undoAutoAddedWord(wordId, true);
    setAutoAddState((prev) => ({ ...prev, [wordId]: 'undone' }));
    setWordbookNotice((prev) => ({ ...prev, [wordId]: '已撤销自动加入' }));
  };

  const handleMarkForgot = async (wordId: string) => {
    const live = wordById.get(wordId);
    if (!live?.inWordbook) return;
    await recordWordbookReview(wordId, 'forgot');
    setWordbookNotice((prev) => ({ ...prev, [wordId]: '已标为忘记' }));
  };

  const handleNext = () => {
    if (!currentWord) return;
    const isLast = currentIdx + 1 >= sessionQueue.length;
    if (isLast) {
      setIsFinished(true);
      const durationSec = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
      void saveQuizSession({
        id: `recall-${Date.now()}`,
        mode: currentParaphrase?.basicSynonyms?.length ? 'reverse_paraphrase' : 'reverse_def',
        chapter: source === 'chapter' ? selectedChapter : undefined,
        totalCount: sessionQueue.length,
        correctCount,
        wrongWordIds,
        durationSec,
        createdAt: new Date().toISOString(),
      });
      return;
    }

    setCurrentIdx((i) => i + 1);
    setInputVal('');
    setHintLevel(0);
    setCheckedResult(null);
    // Focus synchronously inside user gesture so iOS WKWebView keeps keyboard open
    inputRef.current?.focus();
  };

  const handleRestart = (onlyWrong = false) => {
    const nextQueue = onlyWrong
      ? sessionQueue.filter((w) => wrongWordIds.includes(w.id))
      : poolWords;
    setSessionQueue(nextQueue);
    setCurrentIdx(0);
    setInputVal('');
    setHintLevel(0);
    setCheckedResult(null);
    setCorrectCount(0);
    setWrongWordIds([]);
    setAutoAddState({});
    setWordbookNotice({});
    setIsFinished(false);
    startedAtRef.current = Date.now();
  };

  const primaryMeaning = currentWord?.posMeanings[0];
  const englishPrompt = primaryMeaning?.englishDef?.trim();
  const basicSynonyms = currentParaphrase?.basicSynonyms ?? [];

  return (
    <div className="min-w-0 space-y-3">
      {/* Source Selector */}
      <div className="space-y-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 shadow-xs">
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1">
          {(
            [
              { id: 'chapter', label: '当前章节' },
              { id: 'wordbook', label: '生词本' },
              { id: 'highfreq', label: '高频词' },
            ] as { id: RecallSource; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`recall-source-${item.id}`}
              onClick={() => setSource(item.id)}
              className={`min-h-[42px] touch-manipulation rounded-lg px-2 text-xs font-semibold transition-all ${
                source === item.id
                  ? 'bg-[var(--bg-card)] text-[var(--brand-ink)] shadow-xs'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {source === 'chapter' && (
          <select
            aria-label="看义拼写章节"
            value={selectedChapter}
            onChange={(e) => setSelectedChapter(Number(e.target.value))}
            className="min-h-[42px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[13px] font-semibold text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
          >
            {chapters.map((ch) => (
              <option key={ch.chapter} value={ch.chapter}>
                {formatShortChapterLabel(ch.chapter, ch.title)}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Main Recall Card */}
      {sessionQueue.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-card)] p-6 text-center">
          <p className="text-sm font-semibold text-[var(--ink-primary)]">
            当前词源暂无可练习词条
          </p>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            {source === 'wordbook'
              ? '生词本目前暂无待巩固词条，先去「今日学习」收藏生词，或切换到「当前章节」练习。'
              : '请切换其他章节或词源。'}
          </p>
        </div>
      ) : isFinished ? (
        <div
          data-testid="recall-summary"
          className="space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 text-center shadow-xs"
        >
          <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h3 className="text-lg font-bold text-[var(--ink-primary)]">本轮看义拼写完成</h3>
            <p className="mt-1 text-sm text-[var(--ink-secondary)]">
              准确拼出{' '}
              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                {correctCount}
              </span>{' '}
              / {sessionQueue.length} 词（正确率{' '}
              {Math.round((correctCount / Math.max(1, sessionQueue.length)) * 100)}%）
            </p>
          </div>

          {wrongWordIds.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3 text-left text-xs dark:border-rose-800/60 dark:bg-rose-950/30">
              <p className="mb-1.5 font-semibold text-rose-900 dark:text-rose-200">
                本轮未命中词条（{wrongWordIds.length} 词）：
              </p>
              <div className="flex flex-wrap gap-1.5">
                {sessionQueue
                  .filter((w) => wrongWordIds.includes(w.id))
                  .map((w) => (
                    <span
                      key={w.id}
                      className="rounded-md bg-[var(--bg-card)] px-2 py-0.5 font-semibold text-rose-800 ring-1 ring-rose-200 dark:text-rose-300 dark:ring-rose-800"
                    >
                      {w.word}
                    </span>
                  ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-center gap-2">
            {wrongWordIds.length > 0 && (
              <button
                type="button"
                onClick={() => handleRestart(true)}
                className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                <RotateCcw className="h-4 w-4" />
                <span>重练 {wrongWordIds.length} 个未命中词</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleRestart(false)}
              className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-4 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <RotateCcw className="h-4 w-4" />
              <span>再来一轮</span>
            </button>
          </div>
        </div>
      ) : currentWord ? (
        <div className="space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-4 shadow-xs">
          {/* Progress */}
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
            <span className="font-semibold text-[var(--ink-primary)]">
              第 {currentIdx + 1} / {sessionQueue.length} 题
            </span>
            <span>
              已命中 <strong className="text-emerald-700 dark:text-emerald-400">{correctCount}</strong> 词
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full rounded-full bg-[var(--brand-primary)] transition-all"
              style={{ width: `${((currentIdx + 1) / sessionQueue.length) * 100}%` }}
            />
          </div>

          {/* Prompt Box */}
          <div className="space-y-2.5 rounded-xl bg-[var(--bg-subtle)] p-4">
            {/* POS Hint & Grammar pattern */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
                目标词性：
              </span>
              {currentWord.pos.map((tag) => (
                <PosBadge key={tag} pos={tag} size="sm" />
              ))}
              {primaryMeaning?.pattern && (
                <span className="rounded bg-[var(--bg-card)] px-2 py-0.5 font-mono text-[11px] text-[var(--brand-ink)] break-words ring-1 ring-[var(--border-hairline)]">
                  {maskTargetInText(primaryMeaning.pattern, currentWord.word)}
                </span>
              )}
            </div>

            {/* Chinese Meaning Primary Prompt (看义拼写) */}
            <div className="space-y-1">
              <p className="text-[11px] font-semibold tracking-wide text-[var(--ink-muted)] uppercase">
                看义拼写（根据释义拼出目标词）
              </p>
              <p className="text-sm font-semibold text-[var(--ink-primary)]">
                {currentWord.posMeanings.map((m) => `${m.pos} ${m.meaning}`).join('；')}
              </p>
            </div>

            {/* Optional English definition prompt */}
            {englishPrompt && (
              <p className="font-oxford text-xs leading-relaxed text-[var(--ink-secondary)] break-words">
                英文释义：{maskTargetInText(englishPrompt, currentWord.word)}
              </p>
            )}

            {/* Basic synonym upgrade prompt if paraphrase cache exists */}
            {basicSynonyms.length > 0 && (
              <div className="border-t border-[var(--border-hairline)] pt-2">
                <p className="mb-1 text-[11px] font-semibold text-[var(--ink-muted)]">
                  写作/阅读基础词升级提示：
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {basicSynonyms.map((syn, idx) => (
                    <span
                      key={`${syn}-${idx}`}
                      className="rounded-lg bg-[var(--bg-card)] px-2 py-0.5 text-xs font-medium text-[var(--ink-secondary)] ring-1 ring-[var(--border-hairline)]"
                    >
                      {syn}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Progressive first-letter hint toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                data-testid="btn-recall-hint"
                onClick={() => setHintLevel((prev) => (prev === 0 ? 1 : prev === 1 ? 2 : 0))}
                className="inline-flex min-h-[38px] touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-elevated)]"
              >
                <HelpCircle className="h-3.5 w-3.5 shrink-0" />
                <span>
                  {hintLevel === 0
                    ? '首字母提示'
                    : hintLevel === 1
                      ? '显示更多字母'
                      : '隐藏提示'}
                </span>
              </button>

              {hintLevel !== 0 && (
                <span className="font-mono text-xs font-semibold text-[var(--brand-ink)]">
                  {getProgressiveHint(currentWord.word, currentWord.pos, hintLevel)}
                </span>
              )}
            </div>
          </div>

          {/* Answer Input (readOnly on checked state keeps focus & Enter-to-next smooth) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (checkedResult) {
                handleNext();
              } else {
                void handleCheck();
              }
            }}
            className="space-y-2.5"
          >
            <input
              ref={inputRef}
              type="text"
              data-testid="recall-input"
              value={inputVal}
              onChange={(e) => {
                if (!checkedResult) {
                  setInputVal(e.target.value);
                }
              }}
              readOnly={Boolean(checkedResult)}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="输入对应的雅思高分目标词，按 Enter 核对..."
              className="min-h-[48px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 text-center font-mono text-base font-semibold tracking-wide text-[var(--ink-primary)] placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:tracking-normal placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none read-only:bg-[var(--bg-subtle)]"
            />

            {!checkedResult ? (
              <button
                type="submit"
                data-testid="btn-recall-check"
                className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>核对答案</span>
              </button>
            ) : (
              <button
                type="submit"
                data-testid="btn-recall-next"
                className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                <span>{currentIdx + 1 >= sessionQueue.length ? '查看本轮成绩' : '下一题（Enter）'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </form>

          {/* Reveal Feedback */}
          {checkedResult && (
            <div
              data-testid="recall-result"
              className={`space-y-3 rounded-xl border p-3.5 ${
                checkedResult.isCorrect
                  ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-800/70 dark:bg-emerald-950/30'
                  : 'border-rose-200 bg-rose-50/70 dark:border-rose-800/70 dark:bg-rose-950/30'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-sm font-bold">
                  {checkedResult.isCorrect ? (
                    <>
                      <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-emerald-800 dark:text-emerald-200">反推准确！</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="h-4.5 w-4.5 text-rose-600 dark:text-rose-400" />
                      <span className="text-rose-800 dark:text-rose-200">
                        正确答案：{currentWord.word}
                      </span>
                    </>
                  )}
                </div>

                {/* V1 Two-Stage Rule: 1-tap 加入生词本 if not in wordbook; ONLY allow 标为忘记 when already in wordbook */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void playWordAudio(currentWord.word, defaultAccent)}
                    aria-label="播放发音"
                    className="inline-flex h-9 w-9 touch-manipulation items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <Volume2 className="h-4 w-4" />
                  </button>
                  {!checkedResult.isCorrect && autoAddState[currentWord.id] === 'auto_added' ? (
                    <button
                      type="button"
                      data-testid="btn-recall-wordbook-undo"
                      onClick={() => void handleUndoAutoAdd(currentWord.id)}
                      className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-100/70 px-2.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-200/70 dark:border-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200"
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      <span>已自动加入生词本 · 撤销</span>
                    </button>
                  ) : !checkedResult.isCorrect && autoAddState[currentWord.id] === 'undone' ? (
                    <button
                      type="button"
                      data-testid="btn-recall-wordbook"
                      onClick={() => void handleAddWordbook(currentWord.id)}
                      className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>已撤销 · 重新加入</span>
                    </button>
                  ) : !currentWord.inWordbook ? (
                    <button
                      type="button"
                      data-testid="btn-recall-wordbook"
                      onClick={() => void handleAddWordbook(currentWord.id)}
                      className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>加入生词本</span>
                    </button>
                  ) : (
                    <>
                      <span
                        data-testid="btn-recall-wordbook"
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-100/70 px-2.5 text-xs font-semibold text-emerald-900 dark:border-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200"
                      >
                        <BookmarkCheck className="h-3.5 w-3.5" />
                        <span>{wordbookNotice[currentWord.id] ?? '已在生词本中'}</span>
                      </span>
                      {!checkedResult.isCorrect && currentWord.bookStatus !== 'forgot' && (
                        <button
                          type="button"
                          onClick={() => void handleMarkForgot(currentWord.id)}
                          className="inline-flex min-h-[36px] touch-manipulation items-center rounded-lg border border-rose-300 bg-rose-50 px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-200"
                        >
                          标为忘记
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Letter-by-letter Spelling Diff */}
              {!checkedResult.isCorrect && (
                <div
                  aria-label="逐字母拼写对比"
                  className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-card)] px-3 py-2 font-mono text-sm font-bold ring-1 ring-[var(--border-hairline)]"
                >
                  {checkedResult.chars.map((item, idx) => (
                    <span
                      key={idx}
                      className={
                        item.status === 'match'
                          ? 'rounded bg-emerald-100/80 px-1 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300'
                          : item.status === 'missing'
                            ? 'rounded border border-dashed border-amber-500 bg-amber-50 px-1 text-amber-800 dark:border-amber-400 dark:bg-amber-950/60 dark:text-amber-300'
                            : 'rounded bg-rose-100 px-1 text-rose-800 line-through dark:bg-rose-900/60 dark:text-rose-200'
                      }
                    >
                      {item.char}
                    </span>
                  ))}
                </div>
              )}

              {/* Full POS Meanings */}
              <div className="space-y-1 text-xs text-[var(--ink-secondary)]">
                {currentWord.posMeanings.map((pm, idx) => (
                  <p key={`${pm.pos}-${idx}`} className="leading-relaxed">
                    <span className="mr-1.5 font-mono font-bold text-[var(--brand-ink)]">
                      {pm.pos}
                    </span>
                    <span className="font-medium text-[var(--ink-primary)]">{pm.meaning}</span>
                    {pm.pattern && (
                      <span className="ml-1.5 font-mono text-[11px] text-amber-800 dark:text-amber-300">
                        ({pm.pattern})
                      </span>
                    )}
                  </p>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
