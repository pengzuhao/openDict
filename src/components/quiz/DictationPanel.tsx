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
import { buildChapterSummaries, recordWordReview } from '../../core/srs';
import { diffSpelling, type SpellingCharDiff } from '../../core/clozeEngine';
import type { AccentType, WordEntry } from '../../types';
import { PosBadge } from '../word/PosBadge';

type QuizSource = 'chapter' | 'wordbook' | 'highfreq';

interface DictationPanelProps {
  words: WordEntry[];
  initialChapter?: number;
  defaultAccent: AccentType;
}

export function DictationPanel({
  words,
  initialChapter,
  defaultAccent,
}: DictationPanelProps) {
  const chapters = useMemo(() => buildChapterSummaries(words), [words]);
  const [source, setSource] = useState<QuizSource>('chapter');
  const [selectedChapter, setSelectedChapter] = useState<number>(initialChapter ?? 1);
  const [accent, setAccent] = useState<AccentType>(defaultAccent);
  const [autoMarkForgot, setAutoMarkForgot] = useState(true);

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
  const [addedToBookIds, setAddedToBookIds] = useState<Record<string, boolean>>({});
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

  const poolWords = useMemo(() => {
    if (source === 'chapter') {
      return words
        .filter((w) => w.chapter === selectedChapter)
        .sort((a, b) => a.orderInChapter - b.orderInChapter);
    }
    if (source === 'wordbook') {
      return words.filter(
        (w) => w.inWordbook && (w.bookStatus === 'forgot' || w.bookStatus === 'fuzzy'),
      );
    }
    return words.filter((w) => w.isHighFreq);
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
    setAddedToBookIds({});
    setIsFinished(false);
    startedAtRef.current = Date.now();
  }, [source, selectedChapter, poolWords.length]);

  const currentWord = sessionQueue[currentIdx];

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
      if (autoMarkForgot) {
        await recordWordReview(currentWord.id, 'forgot');
        setAddedToBookIds((prev) => ({ ...prev, [currentWord.id]: true }));
      }
    }

    // Replay pronunciation after checking to reinforce auditory-orthographic link
    void handlePlay(currentWord.word, accent);
  };

  const handleManualAddWordbook = async (wordId: string) => {
    await recordWordReview(wordId, 'forgot');
    setAddedToBookIds((prev) => ({ ...prev, [wordId]: true }));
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
    setAddedToBookIds({});
    setIsFinished(false);
    startedAtRef.current = Date.now();
  };

  return (
    <div className="min-w-0 space-y-3">
      {/* Source & Accent Selector */}
      <div className="space-y-2.5 rounded-2xl border border-stone-200/90 bg-white p-3.5 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]">
        <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-stone-100 p-1 dark:bg-slate-800/80">
          {(
            [
              { id: 'chapter', label: '当前章节' },
              { id: 'wordbook', label: '单词本错词' },
              { id: 'highfreq', label: '高频词' },
            ] as { id: QuizSource; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`dictation-source-${item.id}`}
              onClick={() => setSource(item.id)}
              className={`min-h-[44px] touch-manipulation rounded-lg px-2 text-xs font-semibold transition-all ${
                source === item.id
                  ? 'bg-white text-[#1E3A5F] shadow-xs dark:bg-slate-900 dark:text-blue-300'
                  : 'text-stone-600 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-200'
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
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-stone-200 bg-[#F7F5F0]/70 px-3 text-base font-semibold text-stone-900 focus:border-[#1E3A5F] focus:outline-none sm:text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              {chapters.map((ch) => (
                <option key={ch.chapter} value={ch.chapter}>
                  {`Ch.${ch.chapter} · ${ch.title}（${ch.total}词）`}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-xs font-medium text-stone-600 dark:text-slate-300">
              共筛选出 {poolWords.length} 个词条
            </span>
          )}

          {/* UK / US Accent switch */}
          <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            {(['uk', 'us'] as AccentType[]).map((acc) => (
              <button
                key={acc}
                type="button"
                onClick={() => setAccent(acc)}
                className={`min-h-[38px] touch-manipulation rounded-lg px-2.5 text-xs font-semibold uppercase transition-colors ${
                  accent === acc
                    ? 'bg-[#1E3A5F] text-white dark:bg-blue-700'
                    : 'text-stone-600 dark:text-slate-300'
                }`}
              >
                {acc === 'uk' ? '英音 UK' : '美音 US'}
              </button>
            ))}
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-600 dark:text-slate-400">
          <input
            type="checkbox"
            checked={autoMarkForgot}
            onChange={(e) => setAutoMarkForgot(e.target.checked)}
            className="h-4 w-4 rounded border-stone-300 text-[#1E3A5F]"
          />
          <span>拼写错误时自动标为「忘记」并加入单词本</span>
        </label>
      </div>

      {/* Main Quiz Area */}
      {sessionQueue.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-6 text-center dark:border-slate-700 dark:bg-[#1B1F23]">
          <p className="text-sm font-semibold text-stone-800 dark:text-slate-200">
            当前词源暂无可听写词条
          </p>
          <p className="mt-1 text-xs text-stone-500 dark:text-slate-400">
            {source === 'wordbook'
              ? '单词本目前暂无「忘记 / 模糊」待巩固词条，先去「今日背词」标记生词，或切换到「当前章节」练习听写。'
              : '请切换其他章节或词源。'}
          </p>
        </div>
      ) : isFinished ? (
        <div
          data-testid="dictation-summary"
          className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-5 text-center shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]"
        >
          <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h3 className="text-lg font-bold text-stone-900 dark:text-slate-100">本轮听音拼写完成</h3>
            <p className="mt-1 text-sm text-stone-600 dark:text-slate-300">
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
                      className="rounded-md bg-white px-2 py-0.5 font-semibold text-rose-800 ring-1 ring-rose-200 dark:bg-slate-900 dark:text-rose-300 dark:ring-rose-800"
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
                className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700"
              >
                <RotateCcw className="h-4 w-4" />
                <span>专练这 {wrongWordIds.length} 个错词</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleRestart(false)}
              className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl border border-stone-300 bg-white px-4 text-xs font-semibold text-stone-800 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
            >
              <RotateCcw className="h-4 w-4" />
              <span>再来一轮</span>
            </button>
          </div>
        </div>
      ) : currentWord ? (
        <div className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-4 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]">
          {/* Progress header */}
          <div className="flex items-center justify-between gap-2 text-xs text-stone-500 dark:text-slate-400">
            <span className="font-semibold text-stone-800 dark:text-slate-200">
              第 {currentIdx + 1} / {sessionQueue.length} 题
            </span>
            <span>
              已答对 <strong className="text-emerald-700 dark:text-emerald-400">{correctCount}</strong> 词
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-100 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-[#1E3A5F] transition-all dark:bg-blue-500"
              style={{ width: `${((currentIdx + 1) / sessionQueue.length) * 100}%` }}
            />
          </div>

          {/* Blind Audio Prompt */}
          <div className="flex flex-col items-center gap-2.5 rounded-xl bg-[#F7F5F0] p-4 text-center dark:bg-slate-800/60">
            <button
              type="button"
              data-testid="btn-dictation-play"
              onClick={() => void handlePlay(currentWord.word, accent)}
              className="inline-flex min-h-[52px] touch-manipulation items-center gap-2 rounded-2xl bg-[#1E3A5F] px-6 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#162d4a] active:scale-[0.99] dark:bg-blue-700 dark:hover:bg-blue-600"
            >
              <Volume2 className="h-5 w-5 shrink-0" />
              <span>播放发音（{accent === 'uk' ? '英音 UK' : '美音 US'}）</span>
            </button>

            {audioNote && (
              <span className="rounded bg-white px-2 py-0.5 text-[11px] text-stone-500 ring-1 ring-stone-200 dark:bg-slate-900 dark:text-slate-400 dark:ring-slate-700">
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
                className="inline-flex min-h-[32px] touch-manipulation items-center gap-1 rounded-lg px-2 text-xs font-medium text-[#1E3A5F] hover:bg-white dark:text-blue-300 dark:hover:bg-slate-800"
              >
                {showMeaningHint ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                <span>{showMeaningHint ? '隐藏中文' : '显示中文提示'}</span>
              </button>
            </div>

            {showMeaningHint && (
              <p className="text-xs font-medium text-stone-700 dark:text-slate-300">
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
              className="min-h-[48px] w-full rounded-xl border border-stone-300 bg-white px-3.5 text-center font-mono text-base font-semibold tracking-wide text-stone-900 placeholder:font-sans placeholder:text-xs placeholder:font-normal placeholder:tracking-normal placeholder:text-stone-400 focus:border-[#1E3A5F] focus:outline-none read-only:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:read-only:bg-slate-800/60"
            />

            {!checkedDiff ? (
              <button
                type="submit"
                data-testid="btn-dictation-check"
                className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700 dark:hover:bg-blue-600"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>核对拼写</span>
              </button>
            ) : (
              <button
                type="submit"
                data-testid="btn-dictation-next"
                className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700 dark:hover:bg-blue-600"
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

                <button
                  type="button"
                  data-testid="btn-dictation-wordbook"
                  onClick={() => void handleManualAddWordbook(currentWord.id)}
                  className={`inline-flex min-h-[38px] touch-manipulation items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold ${
                    addedToBookIds[currentWord.id]
                      ? 'border-emerald-300 bg-emerald-100/70 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-200'
                      : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200'
                  }`}
                >
                  {addedToBookIds[currentWord.id] ? (
                    <>
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      <span>已入单词本</span>
                    </>
                  ) : (
                    <>
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>加入单词本</span>
                    </>
                  )}
                </button>
              </div>

              {/* Character-level diff visual */}
              <div
                aria-label="逐字母拼写对比"
                className="flex flex-wrap items-center gap-1 rounded-lg bg-white px-3 py-2.5 font-mono text-base font-bold ring-1 ring-stone-200/80 dark:bg-slate-900 dark:ring-slate-700"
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
              <div className="space-y-1 text-xs text-stone-700 dark:text-slate-300">
                <p>
                  正确拼写：
                  <span className="font-mono text-sm font-bold text-stone-900 dark:text-slate-100">
                    {currentWord.word}
                  </span>
                  {currentWord.phonetics.uk && (
                    <span className="ml-2 font-mono text-stone-500 dark:text-slate-400">
                      {currentWord.phonetics.uk}
                    </span>
                  )}
                </p>
                <p className="text-stone-600 dark:text-slate-400">
                  {currentWord.posMeanings
                    .map((m) => `${m.pos} ${m.meaning}${m.pattern ? ` (${m.pattern})` : ''}`)
                    .join('；')}
                </p>
                {!checkedDiff.isCorrect && (
                  <p className="pt-0.5 text-[11px] text-stone-500 dark:text-slate-400">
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
