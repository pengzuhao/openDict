import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookmarkCheck,
  BookmarkPlus,
  CheckCircle2,
  Eye,
  RotateCcw,
  Volume2,
  XCircle,
} from 'lucide-react';
import { saveQuizSession } from '../../db';
import { playWordAudio } from '../../core/audio';
import {
  buildChapterSummaries,
  getLearnedChapters,
  recordWordbookReview,
  toggleWordbookMembership,
} from '../../core/srs';
import { buildDistractorMeanings } from '../../core/checkPlanEngine';
import type { AccentType, WordEntry } from '../../types';
import { PosBadge } from '../word/PosBadge';

type MeaningSource = 'chapter' | 'wordbook' | 'learned' | 'highfreq';
type ReviewInteraction = 'choice' | 'self_recall';

interface MeaningReviewPanelProps {
  words: WordEntry[];
  initialChapter?: number;
  defaultAccent: AccentType;
}

function getPrimaryMeaning(word: WordEntry): string {
  const first = word.posMeanings.find((m) => m.meaning.trim().length > 0);
  return first ? first.meaning.trim() : '暂无释义';
}

function buildShuffledOptions(target: WordEntry, allWords: WordEntry[]): string[] {
  const correct = getPrimaryMeaning(target);
  const distractors = buildDistractorMeanings(target, allWords, 3);
  const combined = [correct, ...distractors];
  // Deterministic shuffle per word id so options don't jump on re-render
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

export function MeaningReviewPanel({
  words,
  initialChapter,
  defaultAccent,
}: MeaningReviewPanelProps) {
  const chapters = useMemo(() => buildChapterSummaries(words), [words]);
  const learnedChapters = useMemo(() => getLearnedChapters(words), [words]);

  const [source, setSource] = useState<MeaningSource>('chapter');
  const [interaction, setInteraction] = useState<ReviewInteraction>('choice');
  const [selectedChapter, setSelectedChapter] = useState<number>(initialChapter ?? 1);

  const [sessionQueue, setSessionQueue] = useState<WordEntry[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [selfRevealed, setSelfRevealed] = useState(false);
  const [checkedCorrect, setCheckedCorrect] = useState<boolean | null>(null);

  const [correctCount, setCorrectCount] = useState(0);
  const [wrongWordIds, setWrongWordIds] = useState<string[]>([]);
  const [wordbookNotice, setWordbookNotice] = useState<Record<string, string>>({});
  const [isFinished, setIsFinished] = useState(false);
  const [startedAt, setStartedAt] = useState<number>(() => Date.now());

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
      return words.filter((w) => w.inWordbook);
    }
    if (source === 'learned') {
      return words.filter((w) => w.learnedInChapter || w.bookStatus !== 'new');
    }
    return words.filter((w) => w.isHighFreq || w.frequency === 'high');
  }, [words, source, selectedChapter]);

  useEffect(() => {
    setSessionQueue(poolWords);
    setCurrentIdx(0);
    setSelectedOption(null);
    setSelfRevealed(false);
    setCheckedCorrect(null);
    setCorrectCount(0);
    setWrongWordIds([]);
    setWordbookNotice({});
    setIsFinished(false);
    setStartedAt(Date.now());
  }, [source, selectedChapter, poolWords.length]);

  const currentWord = sessionQueue[currentIdx];

  const options = useMemo(() => {
    if (!currentWord) return [];
    return buildShuffledOptions(currentWord, words);
  }, [currentWord, words]);

  const correctMeaning = currentWord ? getPrimaryMeaning(currentWord) : '';

  const handleChooseOption = (option: string) => {
    if (!currentWord || checkedCorrect !== null) return;
    const isCorrect = option === correctMeaning;
    setSelectedOption(option);
    setCheckedCorrect(isCorrect);
    if (isCorrect) {
      setCorrectCount((c) => c + 1);
    } else {
      setWrongWordIds((prev) =>
        prev.includes(currentWord.id) ? prev : [...prev, currentWord.id],
      );
    }
  };

  const handleSelfJudge = (isCorrect: boolean) => {
    if (!currentWord || checkedCorrect !== null) return;
    setCheckedCorrect(isCorrect);
    if (isCorrect) {
      setCorrectCount((c) => c + 1);
    } else {
      setWrongWordIds((prev) =>
        prev.includes(currentWord.id) ? prev : [...prev, currentWord.id],
      );
    }
  };

  const handleAddWordbook = async (wordId: string) => {
    await toggleWordbookMembership(wordId, true);
    setWordbookNotice((prev) => ({ ...prev, [wordId]: '已加入生词本' }));
  };

  const handleMarkForgot = async (wordId: string) => {
    await recordWordbookReview(wordId, 'forgot');
    setWordbookNotice((prev) => ({ ...prev, [wordId]: '已标为「忘记」' }));
  };

  const handleNext = () => {
    if (!currentWord) return;
    if (currentIdx + 1 >= sessionQueue.length) {
      setIsFinished(true);
      const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      void saveQuizSession({
        id: `meaning-${Date.now()}`,
        mode: 'reverse_def',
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
    setSelectedOption(null);
    setSelfRevealed(false);
    setCheckedCorrect(null);
  };

  const handleRestart = (onlyWrong = false) => {
    const nextQueue = onlyWrong
      ? sessionQueue.filter((w) => wrongWordIds.includes(w.id))
      : poolWords;
    setSessionQueue(nextQueue);
    setCurrentIdx(0);
    setSelectedOption(null);
    setSelfRevealed(false);
    setCheckedCorrect(null);
    setCorrectCount(0);
    setWrongWordIds([]);
    setWordbookNotice({});
    setIsFinished(false);
    setStartedAt(Date.now());
  };

  return (
    <div className="min-w-0 space-y-3">
      {/* Source & Mode Selector */}
      <div className="space-y-2.5 rounded-2xl border border-stone-200/90 bg-white p-3.5 shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]">
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-stone-100 p-1 dark:bg-slate-800/80">
          {(
            [
              { id: 'chapter', label: '章节' },
              { id: 'learned', label: `已学(${learnedChapters.length}章)` },
              { id: 'wordbook', label: '生词本' },
              { id: 'highfreq', label: '高频词' },
            ] as { id: MeaningSource; label: string }[]
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`meaning-source-${item.id}`}
              onClick={() => setSource(item.id)}
              className={`min-h-[42px] touch-manipulation rounded-lg px-1.5 text-xs font-semibold transition-all ${
                source === item.id
                  ? 'bg-white text-[#1E3A5F] shadow-xs dark:bg-slate-900 dark:text-blue-300'
                  : 'text-stone-600 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {source === 'chapter' ? (
            <select
              aria-label="语义复习章节"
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
              当前题池共 {poolWords.length} 词
            </span>
          )}

          {/* Choice vs Self-Recall toggle */}
          <div className="inline-flex rounded-xl border border-stone-200 bg-stone-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              data-testid="meaning-mode-choice"
              onClick={() => {
                setInteraction('choice');
                setSelectedOption(null);
                setSelfRevealed(false);
                setCheckedCorrect(null);
              }}
              className={`min-h-[38px] touch-manipulation rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                interaction === 'choice'
                  ? 'bg-[#1E3A5F] text-white dark:bg-blue-700'
                  : 'text-stone-600 dark:text-slate-300'
              }`}
            >
              四选一速选
            </button>
            <button
              type="button"
              data-testid="meaning-mode-recall"
              onClick={() => {
                setInteraction('self_recall');
                setSelectedOption(null);
                setSelfRevealed(false);
                setCheckedCorrect(null);
              }}
              className={`min-h-[38px] touch-manipulation rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                interaction === 'self_recall'
                  ? 'bg-[#1E3A5F] text-white dark:bg-blue-700'
                  : 'text-stone-600 dark:text-slate-300'
              }`}
            >
              自测回忆
            </button>
          </div>
        </div>
      </div>

      {/* Main Quiz Area */}
      {sessionQueue.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-6 text-center dark:border-slate-700 dark:bg-[#1B1F23]">
          <p className="text-sm font-semibold text-stone-800 dark:text-slate-200">
            当前词源暂无可复习词条
          </p>
          <p className="mt-1 text-xs text-stone-500 dark:text-slate-400">
            可切换到「章节」或「高频词」立即练习看英语复习语义。
          </p>
        </div>
      ) : isFinished ? (
        <div
          data-testid="meaning-summary"
          className="space-y-4 rounded-2xl border border-stone-200/90 bg-white p-5 text-center shadow-xs dark:border-slate-700/80 dark:bg-[#1B1F23]"
        >
          <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h3 className="text-lg font-bold text-stone-900 dark:text-slate-100">
              看英语复习语义完成
            </h3>
            <p className="mt-1 text-sm text-stone-600 dark:text-slate-300">
              准确识别{' '}
              <span className="font-bold text-emerald-700 dark:text-emerald-400">
                {correctCount}
              </span>{' '}
              / {sessionQueue.length} 词（正确率{' '}
              {Math.round((correctCount / Math.max(1, sessionQueue.length)) * 100)}%）
            </p>
          </div>

          <div className="flex flex-wrap justify-center gap-2">
            {wrongWordIds.length > 0 && (
              <button
                type="button"
                onClick={() => handleRestart(true)}
                className="inline-flex min-h-[44px] touch-manipulation items-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-xs font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700"
              >
                <RotateCcw className="h-4 w-4" />
                <span>专练 {wrongWordIds.length} 个错词</span>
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
          {/* Progress */}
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

          {/* English Word Prompt Card */}
          <div className="flex flex-col items-center gap-2 rounded-xl bg-[#F7F5F0] p-4 text-center dark:bg-slate-800/60">
            <h3
              data-testid="meaning-prompt-word"
              className="font-oxford text-3xl font-bold tracking-tight text-stone-900 dark:text-slate-100"
            >
              {currentWord.word}
            </h3>

            {(currentWord.phonetics.uk || currentWord.phonetics.us) && (
              <p className="font-mono text-xs text-stone-500 dark:text-slate-400">
                {currentWord.phonetics.uk && `UK ${currentWord.phonetics.uk}`}
                {currentWord.phonetics.uk && currentWord.phonetics.us && ' · '}
                {currentWord.phonetics.us && `US ${currentWord.phonetics.us}`}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {currentWord.pos.map((tag) => (
                <PosBadge key={tag} pos={tag} size="sm" />
              ))}
              <button
                type="button"
                onClick={() => void playWordAudio(currentWord.word, defaultAccent)}
                className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 text-xs font-semibold text-[#1E3A5F] hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-900 dark:text-blue-300"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>朗读</span>
              </button>
            </div>
          </div>

          {/* Choice Mode OR Self-Recall Mode */}
          {interaction === 'choice' ? (
            <div className="grid grid-cols-1 gap-2">
              {options.map((opt, idx) => {
                const isSelected = selectedOption === opt;
                const isRightOption = opt === correctMeaning;
                let btnStyle =
                  'border-stone-200 bg-white text-stone-800 hover:border-[#1E3A5F]/50 hover:bg-blue-50/40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100';
                if (checkedCorrect !== null) {
                  if (isRightOption) {
                    btnStyle =
                      'border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-200';
                  } else if (isSelected) {
                    btnStyle =
                      'border-rose-400 bg-rose-50 text-rose-900 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-200';
                  } else {
                    btnStyle =
                      'border-stone-200 bg-stone-50/50 text-stone-400 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-500';
                  }
                }
                return (
                  <button
                    key={`${opt}-${idx}`}
                    type="button"
                    data-testid={`meaning-option-${idx}`}
                    disabled={checkedCorrect !== null}
                    onClick={() => handleChooseOption(opt)}
                    className={`flex min-h-[48px] w-full touch-manipulation items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-sm font-medium transition-all ${btnStyle}`}
                  >
                    <span className="break-words">
                      <span className="mr-2 font-mono text-xs font-bold opacity-60">
                        {String.fromCharCode(65 + idx)}.
                      </span>
                      {opt}
                    </span>
                    {checkedCorrect !== null && isRightOption && (
                      <CheckCircle2 className="h-4.5 w-4.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    )}
                    {checkedCorrect !== null && isSelected && !isRightOption && (
                      <XCircle className="h-4.5 w-4.5 shrink-0 text-rose-600 dark:text-rose-400" />
                    )}
                  </button>
                );
              })}
            </div>
          ) : !selfRevealed ? (
            <button
              type="button"
              data-testid="btn-meaning-reveal"
              onClick={() => setSelfRevealed(true)}
              className="inline-flex min-h-[48px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700"
            >
              <Eye className="h-4 w-4" />
              <span>显示中文释义与搭配</span>
            </button>
          ) : checkedCorrect === null ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-stone-200 bg-stone-50 p-3.5 text-sm font-semibold text-stone-900 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-100">
                {currentWord.posMeanings.map((m) => `${m.pos} ${m.meaning}`).join('；')}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="btn-meaning-self-wrong"
                  onClick={() => handleSelfJudge(false)}
                  className="min-h-[46px] touch-manipulation rounded-xl border border-rose-300 bg-rose-50 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-200"
                >
                  没想起来
                </button>
                <button
                  type="button"
                  data-testid="btn-meaning-self-right"
                  onClick={() => handleSelfJudge(true)}
                  className="min-h-[46px] touch-manipulation rounded-xl border border-emerald-300 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200"
                >
                  想起来了
                </button>
              </div>
            </div>
          ) : null}

          {/* Post-check rich detail: collocations, example, wordbook quick action, next button */}
          {checkedCorrect !== null && (
            <div
              data-testid="meaning-feedback"
              className="space-y-3 rounded-xl border border-stone-200/90 bg-[#F7F5F0]/80 p-3.5 text-xs dark:border-slate-700 dark:bg-slate-800/50"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className={`font-bold ${
                    checkedCorrect
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-rose-700 dark:text-rose-400'
                  }`}
                >
                  {checkedCorrect ? '语义识别准确！' : `正确释义：${correctMeaning}`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleAddWordbook(currentWord.id)}
                    className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-stone-300 bg-white px-2.5 text-xs font-semibold text-stone-700 hover:bg-stone-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                  >
                    {wordbookNotice[currentWord.id] || currentWord.inWordbook ? (
                      <>
                        <BookmarkCheck className="h-3.5 w-3.5 text-emerald-600" />
                        <span>{wordbookNotice[currentWord.id] ?? '已在生词本'}</span>
                      </>
                    ) : (
                      <>
                        <BookmarkPlus className="h-3.5 w-3.5" />
                        <span>加入生词本</span>
                      </>
                    )}
                  </button>
                  {!checkedCorrect && (
                    <button
                      type="button"
                      onClick={() => void handleMarkForgot(currentWord.id)}
                      className="inline-flex min-h-[36px] touch-manipulation items-center rounded-lg border border-rose-300 bg-rose-50 px-2.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-200"
                    >
                      标为忘记
                    </button>
                  )}
                </div>
              </div>

              {/* Collocations */}
              {currentWord.collocations.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-stone-600 dark:text-slate-300">高频搭配：</p>
                  <div className="flex flex-wrap gap-1.5">
                    {currentWord.collocations.slice(0, 3).map((col, idx) => (
                      <span
                        key={`${col.phrase}-${idx}`}
                        className="rounded-lg bg-white px-2 py-1 text-[11px] text-stone-700 ring-1 ring-stone-200/80 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700"
                      >
                        <strong className="text-[#1E3A5F] dark:text-blue-300">{col.phrase}</strong>
                        {col.meaning && ` · ${col.meaning}`}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Example */}
              {currentWord.examples[0] && (
                <div className="rounded-lg bg-white p-2.5 ring-1 ring-stone-200/80 dark:bg-slate-900 dark:ring-slate-700">
                  <p className="font-oxford text-xs leading-relaxed text-stone-800 dark:text-slate-200">
                    {currentWord.examples[0].sentence}
                  </p>
                  {currentWord.examples[0].translation && (
                    <p className="mt-1 text-[11px] text-stone-500 dark:text-slate-400">
                      {currentWord.examples[0].translation}
                    </p>
                  )}
                </div>
              )}

              <button
                type="button"
                data-testid="btn-meaning-next"
                onClick={handleNext}
                className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[#1E3A5F] px-4 text-sm font-semibold text-white hover:bg-[#162d4a] dark:bg-blue-700"
              >
                <span>{currentIdx + 1 >= sessionQueue.length ? '查看本轮成绩' : '下一题'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
