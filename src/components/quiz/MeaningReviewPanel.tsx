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
  autoAddWrongWordToWordbook,
  buildChapterSummaries,
  recordWordbookReview,
  toggleWordbookMembership,
  undoAutoAddedWord,
} from '../../core/srs';
import { buildDistractorMeanings } from '../../core/checkPlanEngine';
import type { AccentType, PackChapterMeta, PackId, WordEntry } from '../../types';
import { PosBadge } from '../word/PosBadge';

type MeaningSource = 'chapter' | 'wordbook' | 'learned' | 'highfreq';
type ReviewInteraction = 'choice' | 'self_recall';

interface MeaningReviewPanelProps {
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
  packId = 'ielts-core',
  packChapterMeta,
  initialChapter,
  defaultAccent,
}: MeaningReviewPanelProps) {
  const chapters = useMemo(
    () =>
      buildChapterSummaries(words, {
        packId: packId === 'custom' ? undefined : packId,
        chapterMeta: packChapterMeta,
      }),
    [words, packId, packChapterMeta],
  );
  const learnedWordCount = useMemo(
    () => words.filter((w) => w.learnedInChapter || w.bookStatus !== 'new').length,
    [words],
  );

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
  const [autoAddState, setAutoAddState] = useState<
    Record<string, 'auto_added' | 'already_in' | 'undone'>
  >({});
  const [wordbookNotice, setWordbookNotice] = useState<Record<string, string>>({});
  const [isFinished, setIsFinished] = useState(false);
  const [startedAt, setStartedAt] = useState<number>(() => Date.now());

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
    setAutoAddState({});
    setWordbookNotice({});
    setIsFinished(false);
    setStartedAt(Date.now());
  }, [source, selectedChapter, poolWords.length]);

  const queuedWord = sessionQueue[currentIdx];
  const currentWord = queuedWord ? (wordById.get(queuedWord.id) ?? queuedWord) : undefined;

  const options = useMemo(() => {
    if (!currentWord) return [];
    return buildShuffledOptions(currentWord, words);
  }, [currentWord, words]);

  const correctMeaning = currentWord ? getPrimaryMeaning(currentWord) : '';

  const recordWrongAnswerAutoAdd = async (word: WordEntry) => {
    setWrongWordIds((prev) => (prev.includes(word.id) ? prev : [...prev, word.id]));
    const wasInWordbook = Boolean(word.inWordbook);
    setAutoAddState((prev) => ({
      ...prev,
      [word.id]: wasInWordbook ? 'already_in' : 'auto_added',
    }));
    const addRes = await autoAddWrongWordToWordbook(word.id);
    if (addRes.alreadyInWordbook) {
      setAutoAddState((prev) => ({ ...prev, [word.id]: 'already_in' }));
    } else if (addRes.addedNow) {
      setAutoAddState((prev) => ({ ...prev, [word.id]: 'auto_added' }));
    }
  };

  const handleChooseOption = (option: string) => {
    if (!currentWord || checkedCorrect !== null) return;
    const isCorrect = option === correctMeaning;
    setSelectedOption(option);
    setCheckedCorrect(isCorrect);
    if (isCorrect) {
      setCorrectCount((c) => c + 1);
    } else {
      void recordWrongAnswerAutoAdd(currentWord);
    }
  };

  const handleSelfJudge = (isCorrect: boolean) => {
    if (!currentWord || checkedCorrect !== null) return;
    setCheckedCorrect(isCorrect);
    if (isCorrect) {
      setCorrectCount((c) => c + 1);
    } else {
      void recordWrongAnswerAutoAdd(currentWord);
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
    setAutoAddState({});
    setWordbookNotice({});
    setIsFinished(false);
    setStartedAt(Date.now());
  };

  return (
    <div className="min-w-0 space-y-3">
      {/* Source & Mode Selector */}
      <div className="space-y-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 shadow-xs">
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-[var(--bg-subtle)] p-1">
          {(
            [
              { id: 'chapter', label: '章节' },
              { id: 'learned', label: `已学(${learnedWordCount}词)` },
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
                  ? 'bg-[var(--bg-card)] text-[var(--brand-ink)] shadow-xs'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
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
              当前题池共 {poolWords.length} 词
            </span>
          )}

          {/* Choice vs Self-Recall toggle */}
          <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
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
                  ? 'bg-[var(--brand-primary)] text-white'
                  : 'text-[var(--ink-secondary)]'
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
                  ? 'bg-[var(--brand-primary)] text-white'
                  : 'text-[var(--ink-secondary)]'
              }`}
            >
              自测回忆
            </button>
          </div>
        </div>
      </div>

      {/* Main Quiz Area */}
      {sessionQueue.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-card)] p-6 text-center">
          <p className="text-sm font-semibold text-[var(--ink-primary)]">
            当前词源暂无可复习词条
          </p>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            可切换到「章节」或「高频词」立即练习看英释义。
          </p>
        </div>
      ) : isFinished ? (
        <div
          data-testid="meaning-summary"
          className="space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-5 text-center shadow-xs"
        >
          <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h3 className="text-lg font-bold text-[var(--ink-primary)]">
              看英释义完成
            </h3>
            <p className="mt-1 text-sm text-[var(--ink-secondary)]">
              准确识别{' '}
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
                本轮未准确识别（{wrongWordIds.length} 词）：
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
                <span>专练 {wrongWordIds.length} 个错词</span>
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
              已答对 <strong className="text-emerald-700 dark:text-emerald-400">{correctCount}</strong> 词
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full rounded-full bg-[var(--brand-primary)] transition-all"
              style={{ width: `${((currentIdx + 1) / sessionQueue.length) * 100}%` }}
            />
          </div>

          {/* English Word Prompt Card */}
          <div className="flex flex-col items-center gap-2 rounded-xl bg-[var(--bg-subtle)] p-4 text-center">
            <h3
              data-testid="meaning-prompt-word"
              className="font-oxford text-3xl font-bold tracking-tight text-[var(--ink-primary)]"
            >
              {currentWord.word}
            </h3>

            {(currentWord.phonetics.uk || currentWord.phonetics.us) && (
              <p className="font-mono text-xs text-[var(--ink-muted)]">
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
                className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-soft)]"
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
                  'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:border-[var(--brand-primary)]/50 hover:bg-[var(--brand-soft)]';
                if (checkedCorrect !== null) {
                  if (isRightOption) {
                    btnStyle =
                      'border-emerald-400 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-200';
                  } else if (isSelected) {
                    btnStyle =
                      'border-rose-400 bg-rose-50 text-rose-900 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-200';
                  } else {
                    btnStyle =
                      'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-muted)]';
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
              className="inline-flex min-h-[48px] w-full touch-manipulation items-center justify-center gap-2 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
            >
              <Eye className="h-4 w-4" />
              <span>显示中文释义与搭配</span>
            </button>
          ) : checkedCorrect === null ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5 text-sm font-semibold text-[var(--ink-primary)]">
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
              className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5 text-xs"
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
                  {!checkedCorrect && autoAddState[currentWord.id] === 'auto_added' ? (
                    <button
                      type="button"
                      data-testid="btn-meaning-wordbook-undo"
                      onClick={() => void handleUndoAutoAdd(currentWord.id)}
                      className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200"
                    >
                      <BookmarkCheck className="h-3.5 w-3.5" />
                      <span>已自动加入生词本 · 撤销</span>
                    </button>
                  ) : !checkedCorrect && autoAddState[currentWord.id] === 'undone' ? (
                    <button
                      type="button"
                      data-testid="btn-meaning-wordbook"
                      onClick={() => void handleAddWordbook(currentWord.id)}
                      className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>已撤销 · 重新加入</span>
                    </button>
                  ) : !currentWord.inWordbook ? (
                    <button
                      type="button"
                      data-testid="btn-meaning-wordbook"
                      onClick={() => void handleAddWordbook(currentWord.id)}
                      className="inline-flex min-h-[36px] touch-manipulation items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <BookmarkPlus className="h-3.5 w-3.5" />
                      <span>加入生词本</span>
                    </button>
                  ) : (
                    <>
                      <span
                        data-testid="btn-meaning-wordbook"
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-200"
                      >
                        <BookmarkCheck className="h-3.5 w-3.5" />
                        <span>{wordbookNotice[currentWord.id] ?? '已在生词本中'}</span>
                      </span>
                      {!checkedCorrect && currentWord.bookStatus !== 'forgot' && (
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

              {/* Collocations */}
              {currentWord.collocations.length > 0 && (
                <div className="space-y-1">
                  <p className="font-semibold text-[var(--ink-secondary)]">高频搭配：</p>
                  <div className="flex flex-wrap gap-1.5">
                    {currentWord.collocations.slice(0, 3).map((col, idx) => (
                      <span
                        key={`${col.phrase}-${idx}`}
                        className="rounded-lg bg-[var(--bg-card)] px-2 py-1 text-[11px] text-[var(--ink-secondary)] ring-1 ring-[var(--border-hairline)]"
                      >
                        <strong className="text-[var(--brand-ink)]">{col.phrase}</strong>
                        {col.meaning && ` · ${col.meaning}`}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Example */}
              {currentWord.examples[0] && (
                <div className="rounded-lg bg-[var(--bg-card)] p-2.5 ring-1 ring-[var(--border-hairline)]">
                  <p className="font-oxford text-xs leading-relaxed text-[var(--ink-primary)]">
                    {currentWord.examples[0].sentence}
                  </p>
                  {currentWord.examples[0].translation && (
                    <p className="mt-1 text-[11px] text-[var(--ink-muted)]">
                      {currentWord.examples[0].translation}
                    </p>
                  )}
                </div>
              )}

              <button
                type="button"
                data-testid="btn-meaning-next"
                onClick={handleNext}
                className="inline-flex min-h-[46px] w-full touch-manipulation items-center justify-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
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
