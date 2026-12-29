import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  Eye,
  EyeOff,
  RotateCcw,
  Volume2,
  XCircle,
} from 'lucide-react';
import { saveQuizSession } from '../../db';
import { playWordAudio } from '../../core/audio';
import {
  autoAddWrongWordToWordbook,
  buildChapterSummaries,
  recordWordbookReview,
  toggleWordbookMembership,
  undoAutoAddedWord,
} from '../../core/srs';
import { diffSpelling, type SpellingCharDiff } from '../../core/clozeEngine';
import type { AccentType, PackChapterMeta, PackId, WordEntry } from '../../types';
import { PosBadge } from '../word/PosBadge';

type QuizSource = 'chapter' | 'wordbook' | 'highfreq';

interface DictationPanelProps {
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

export function DictationPanel({
  words,
  packId = 'ielts-core',
  packChapterMeta,
  initialChapter,
  defaultAccent,
}: DictationPanelProps) {
  const chapters = useMemo(
    () =>
      buildChapterSummaries(words, {
        packId: packId === 'custom' ? undefined : packId,
        chapterMeta: packChapterMeta,
      }),
    [words, packId, packChapterMeta],
  );
  const [source, setSource] = useState<QuizSource>('chapter');
  const [selectedChapter, setSelectedChapter] = useState<number>(initialChapter ?? 1);
  const [accent, setAccent] = useState<AccentType>(defaultAccent);

  const [sessionQueue, setSessionQueue] = useState<WordEntry[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [inputVal, setInputVal] = useState('');
  const [showMeaningHint, setShowMeaningHint] = useState(false);
  const [checkedDiff, setCheckedDiff] = useState<{
    isCorrect: boolean;
    chars: SpellingCharDiff[];
  } | null>(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [wrongWordIds, setWrongWordIds] = useState<string[]>([]);
  const [autoAddState, setAutoAddState] = useState<
    Record<string, 'auto_added' | 'already_in' | 'undone'>
  >({});
  const [wordbookNotice, setWordbookNotice] = useState<Record<string, string>>({});
  const [audioNote, setAudioNote] = useState<string | null>(null);
  const [isFinished, setIsFinished] = useState(false);

  const startedAtRef = useRef<number>(Date.now());
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setAccent(defaultAccent);
  }, [defaultAccent]);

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

  // Initialize / reset session when source or chapter changes
  useEffect(() => {
    setSessionQueue(poolWords);
    setCurrentIdx(0);
    setInputVal('');
    setShowMeaningHint(false);
    setCheckedDiff(null);
    setCorrectCount(0);
    setWrongWordIds([]);
    setAutoAddState({});
    setWordbookNotice({});
    setIsFinished(false);
    startedAtRef.current = Date.now();
  }, [source, selectedChapter, poolWords.length]);

  const queuedWord = sessionQueue[currentIdx];
  const currentWord = queuedWord ? (wordById.get(queuedWord.id) ?? queuedWord) : undefined;

  const handlePlay = async (wordToPlay: string, targetAccent: AccentType = accent) => {
    setAudioNote(null);
    const res = await playWordAudio(wordToPlay, targetAccent);
    if (res.ok && res.source === 'speech') {
      setAudioNote('本地语音');
    } else if (!res.ok) {
      setAudioNote(res.error ?? '当前环境不支持音频播报');
    }
  };

  const handleCheck = async () => {
    if (!currentWord || checkedDiff) return;
    const result = diffSpelling(inputVal, currentWord.word);
    setCheckedDiff(result);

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

    // Replay pronunciation after checking to reinforce auditory-orthographic link
    void handlePlay(currentWord.word, accent);
  };

  const handleManualAddWordbook = async (wordId: string) => {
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
        id: `dictation-${Date.now()}`,
        mode: 'dictation',
        chapter: source === 'chapter' ? selectedChapter : undefined,
        totalCount: sessionQueue.length,
        correctCount,
        wrongWordIds,
        durationSec,
        createdAt: new Date().toISOString(),
      });
      return;
    }

    const nextIdx = currentIdx + 1;
    setCurrentIdx(nextIdx);
    setInputVal('');
    setCheckedDiff(null);
    setShowMeaningHint(false);
    setAudioNote(null);
    // Focus synchronously inside user gesture so iOS WKWebView keeps keyboard open
    inputRef.current?.focus();
    const nextWord = sessionQueue[nextIdx];
    if (nextWord) {
      void handlePlay(nextWord.word, accent);
    }
  };

  const handleRestart = (onlyWrong = false) => {
    const nextQueue = onlyWrong
      ? sessionQueue.filter((w) => wrongWordIds.includes(w.id))
      : poolWords;
    setSessionQueue(nextQueue);
    setCurrentIdx(0);
    setInputVal('');
    setShowMeaningHint(false);
    setCheckedDiff(null);
    setCorrectCount(0);
    setWrongWordIds([]);
    setAutoAddState({});
    setWordbookNotice({});
    setIsFinished(false);
    startedAtRef.current = Date.now();
  };

  return (
    <div className="min-w-0 space-y-3">
      {/* Source & Accent Selector */}
      <div className="space-y-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 shadow-xs">
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[var(--bg-subtle)] p-1">
          {(
            [
              { id: 'chapter', label: '当前章节' },
              { id: 'wordbook', label: '生词本' },
              { id: 'highfreq', label: '高频词' },
            ] as { id: QuizSource; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`dictation-source-${item.id}`}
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

        <div className="flex flex-wrap items-center justify-between gap-2">
          {source === 'chapter' ? (
            <select
              aria-label="听写章节"
              value={selectedChapter}
              onChange={(e) => setSelectedChapter(Number(e.target.value))}
              className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[13px] font-semibold text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
            >
              {chapters.map((ch) => (
                <option key={ch.chapter} value={ch.chapter}>
                  {formatShortChapterLabel(ch.chapter, ch.title)}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-xs font-medium text-[var(--ink-secondary)]">
              共筛选出 {poolWords.length} 个词条
            </span>
          )}

          {/* UK / US Accent switch */}
          <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
            {(['uk', 'us'] as AccentType[]).map((acc) => (
              <button
                key={acc}
                type="button"
                onClick={() => setAccent(acc)}
                className={`min-h-[38px] touch-manipulation rounded-lg px-2.5 text-xs font-semibold uppercase transition-colors ${
                  accent === acc
                    ? 'bg-[var(--brand-primary)] text-white'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                {acc === 'uk' ? '英音 UK' : '美音 US'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Quiz Area */}
      {sessionQueue.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-card)] p-6 text-center">
          <p className="text-sm font-semibold text-[var(--ink-primary)]">
            当前词源暂无可听写词条
          </p>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            {source === 'wordbook'
              ? '生词本目前暂无待巩固词条，先去「今日学习」收藏生词，或切换到「当前章节」练习听写。'
              : '请切换其他章节或词源。'}
          </p>
        </div>
      ) : isFinished ? (
        <div
          data-testid="dictation-summary"
          className="space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 text-center shadow-xs"
        >
          <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h3 className="text-lg font-bold text-[var(--ink-primary)]">本轮听音拼写完成</h3>
            <p className="mt-1 text-sm text-[var(--ink-secondary)]">
              正确 <span className="font-bold text-emerald-700 dark:text-emerald-400">{correctCount}</span> /{' '}
              {sessionQueue.length} 词（正确率{' '}
              {Math.round((correctCount / Math.max(1, sessionQueue.length)) * 100)}%）
            </p>
          </div>

          {wrongWordIds.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-3 text-left text-xs dark:border-rose-800/60 dark:bg-rose-950/30">
              <p className="mb-1.5 font-semibold text-rose-900 dark:text-rose-200">
                本轮拼错词条（{wrongWordIds.length} 词）：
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
                <span>专练这 {wrongWordIds.length} 个错词</span>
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
          {/* Progress header */}
          <div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
            <span className="font-semibold text-[var(--ink-primary)]">
              第 {currentIdx + 1} / {sessionQueue.length} 题
            </span>
            <span>
              已答对 <strong className="text-emerald-700 dark:text-emerald-400">{correctCount}</strong> 词
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full rounded-full bg-[var(--brand-primary)] transition-all"
              style={{ width: `${((currentIdx + 1) / sessionQueue.length) * 100}%` }}
            />
          </div>

          {/* Blind Audio Prompt */}
          <div className="flex flex-col items-center gap-2.5 rounded-xl bg-[var(--bg-subtle)] p-4 text-center">
            <button
              type="button"
              data-testid="btn-dictation-play"
              onClick={() => void handlePlay(currentWord.word, accent)}
              className="inline-flex min-h-[50px] touch-manipulation items-center gap-2 rounded-2xl bg-[var(--brand-primary)] px-6 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[var(--brand-hover)] active:scale-[0.99]"
            >
              <Volume2 className="h-5 w-5 shrink-0" />
              <span>播放发音（{accent === 'uk' ? '英音 UK' : '美音 US'}）</span>
            </button>

            {audioNote && (
              <span className="rounded bg-[var(--bg-card)] px-2 py-0.5 text-[11px] text-[var(--ink-muted)] ring-1 ring-[var(--border-hairline)]">
                {audioNote}
              </span>
            )}

            {/* POS tags shown as helpful listening hint */}
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {currentWord.pos.map((tag) => (
                <PosBadge key={tag} pos={tag} size="sm" />
              ))}
              <button
                type="button"
                onClick={() => setShowMeaningHint((v) => !v)}
                className="inline-flex min-h-[34px] touch-manipulation items-center gap-1 rounded-lg px-2 text-xs font-medium text-[var(--brand-ink)] hover:bg-[var(--bg-card)]"
              >
                {showMeaningHint ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                <span>{showMeaningHint ? '隐藏中文' : '显示中文提示'}</span>
              </button>
            </div>

            {showMeaningHint && (
              <p className="text-xs font-medium text-[var(--ink-secondary)]">
                {currentWord.posMeanings.map((m) => `${m.pos} ${m.meaning}`).join('；')}
              </p>
            )}
          </div>

          {/* Spelling Input (readOnly on checked state preserves focus & Enter-to-next on desktop + iOS keyboard) */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (checkedDiff) {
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
              data-testid="dictation-input"
              value={inputVal}
              onChange={(e) => {
                if (!checkedDiff) {
                  setInputVal(e.target.value);
                }
              }}
              readOnly={Boolean(checkedDiff)}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="听音输入完整英文拼写，按 Enter 核对..."
              className="min-h-[48px] w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] px-3.5 text-center font-mono text-base font-semibold tracking-wide text-[var(--ink-primary)] placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:tracking-normal placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none read-only:bg-[var(--bg-subtle)]"
            />

            {!checkedDiff ? (
              <button
                type="submit"
                data-testid="btn-dictation-check"
                className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>核对拼写</span>
              </button>
            ) : (
              <button
                type="submit"
                data-testid="btn-dictation-next"
                className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
              >
                <span>{currentIdx + 1 >= sessionQueue.length ? '查看本轮成绩' : '下一题（Enter）'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            )}
          </form>

          {/* Letter-by-letter Spelling Diff Feedback */}
          {checkedDiff && (
            <div
              data-testid="dictation-diff-result"
              className={`space-y-3 rounded-xl border p-3.5 ${
                checkedDiff.isCorrect
                  ? 'border-emerald-200 bg-emerald-50/70 dark:border-emerald-800/70 dark:bg-emerald-950/30'
                  : 'border-rose-200 bg-rose-50/70 dark:border-rose-800/70 dark:bg-rose-950/30'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-sm font-bold">
                  {checkedDiff.isCorrect ? (
                    <>
                      <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 dark:text-emerald-400" />
                      <span className="text-emerald-800 dark:text-emerald-200">拼写完全正确</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="h-4.5 w-4.5 text-rose-600 dark:text-rose-400" />
                      <span className="text-rose-800 dark:text-rose-200">拼写有误，逐字母纠错如下</span>
                    </>
                  )}
                </div>

                {/* Wrong answers auto-add to Wordbook with safe undo; pre-existing items stay non-destructive */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {!checkedDiff.isCorrect && autoAddState[currentWord.id] === 'auto_added' ? (
                    <button
                      type="button"
                      data-testid="btn-dictation-wordbook-undo"
                      onClick={() => void handleUndoAutoAdd(currentWord.id)}
                      className="inline-flex min-h-[38px] touch-manipulation items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-100/70 px-2.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-200/70 dark:border-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200"
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      <span>已自动加入生词本 · 撤销</span>
                    </button>
                  ) : !checkedDiff.isCorrect && autoAddState[currentWord.id] === 'undone' ? (
                    <button
                      type="button"
                      data-testid="btn-dictation-wordbook"
                      onClick={() => void handleManualAddWordbook(currentWord.id)}
                      className="inline-flex min-h-[38px] touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>已撤销 · 重新加入</span>
                    </button>
                  ) : !currentWord.inWordbook ? (
                    <button
                      type="button"
                      data-testid="btn-dictation-wordbook"
                      onClick={() => void handleManualAddWordbook(currentWord.id)}
                      className="inline-flex min-h-[38px] touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>加入生词本</span>
                    </button>
                  ) : (
                    <>
                      <span
                        data-testid="btn-dictation-wordbook"
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-100/70 px-2.5 text-xs font-semibold text-emerald-900 dark:border-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200"
                      >
                        <BookmarkCheck className="h-3.5 w-3.5" />
                        <span>{wordbookNotice[currentWord.id] ?? '已在生词本中'}</span>
                      </span>
                      {!checkedDiff.isCorrect && currentWord.bookStatus !== 'forgot' && (
                        <button
                          type="button"
                          onClick={() => void handleMarkForgot(currentWord.id)}
                          className="inline-flex min-h-[38px] touch-manipulation items-center rounded-lg border border-rose-300 bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-700 dark:text-rose-200 dark:hover:bg-rose-950/50"
                        >
                          标为忘记
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Character-level diff visual */}
              <div
                aria-label="逐字母拼写对比"
                className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-card)] px-3 py-2.5 font-mono text-base font-bold ring-1 ring-[var(--border-hairline)]"
              >
                {checkedDiff.chars.map((item, idx) => {
                  if (item.status === 'match') {
                    return (
                      <span
                        key={idx}
                        data-diff-status="match"
                        className="rounded bg-emerald-100/80 px-1 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300"
                      >
                        {item.char}
                      </span>
                    );
                  }
                  if (item.status === 'missing') {
                    return (
                      <span
                        key={idx}
                        data-diff-status="missing"
                        title="漏拼字母"
                        className="rounded border border-dashed border-amber-500 bg-amber-50 px-1 text-amber-800 dark:border-amber-400 dark:bg-amber-950/60 dark:text-amber-300"
                      >
                        {item.char}
                      </span>
                    );
                  }
                  if (item.status === 'extra') {
                    return (
                      <span
                        key={idx}
                        data-diff-status="extra"
                        title="多拼字母"
                        className="rounded bg-rose-100 px-1 text-rose-700 line-through dark:bg-rose-900/60 dark:text-rose-300"
                      >
                        {item.char}
                      </span>
                    );
                  }
                  return (
                    <span
                      key={idx}
                      data-diff-status="wrong"
                      title="拼错字母"
                      className="rounded bg-rose-200/90 px-1 text-rose-900 line-through dark:bg-rose-900/80 dark:text-rose-200"
                    >
                      {item.char}
                    </span>
                  );
                })}
              </div>

              {/* Legend + Full correct spelling + POS meaning */}
              <div className="space-y-1 text-xs text-[var(--ink-secondary)]">
                <p>
                  正确拼写：
                  <span className="font-mono text-sm font-bold text-[var(--ink-primary)]">
                    {currentWord.word}
                  </span>
                  {currentWord.phonetics.uk && (
                    <span className="ml-2 font-mono text-[var(--ink-muted)]">
                      {currentWord.phonetics.uk}
                    </span>
                  )}
                </p>
                <p className="text-[var(--ink-secondary)]">
                  {currentWord.posMeanings
                    .map((m) => `${m.pos} ${m.meaning}${m.pattern ? ` (${m.pattern})` : ''}`)
                    .join('；')}
                </p>
                {!checkedDiff.isCorrect && (
                  <p className="pt-0.5 text-[11px] text-[var(--ink-muted)]">
                    图例：绿底=正确 · 红底删除线=错拼/多拼 · 琥珀虚框=漏拼字母
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
