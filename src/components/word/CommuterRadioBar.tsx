import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Eye,
  EyeOff,
  Headphones,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react';
import { playWordAudio, stopWordAudio } from '../../core/audio';
import type { AccentType, WordEntry } from '../../types';

export type RadioPhase = 'word' | 'meaning' | 'example';

export type RadioPlaybackRate = 0.75 | 1;

export interface RadioWordLike {
  examples?: { sentence: string; translation?: string }[];
}

export interface CommuterRadioBarProps {
  words: WordEntry[];
  initialIndex?: number;
  accent: AccentType;
  isOpen: boolean;
  onClose: () => void;
  onActiveWordChange?: (word: WordEntry, index: number) => void;
  playSentence?: (
    sentence: string,
    accent: AccentType,
    rate: RadioPlaybackRate,
    onEnd?: () => void,
  ) => Promise<unknown>;
}

const PHASE_LABELS: Record<RadioPhase, string> = {
  word: '单词',
  meaning: '释义',
  example: '例句',
};

const WORD_AFTER_END_PAUSE_MS = 900;
const MEANING_HOLD_MS = 2200;
const EXAMPLE_AFTER_END_PAUSE_MS = 1200;
const FAILED_STEP_PAUSE_MS = 1200;

/**
 * Safety timeout in case a WebView/browser never emits ended/onend for audio playback.
 */
export function estimatePlaybackSafetyTimeoutMs(
  text: string,
  rate: RadioPlaybackRate,
): number {
  const effectiveRate = rate === 0.75 ? 0.75 : 1;
  return Math.min(
    30000,
    Math.max(4500, Math.round(((text.trim().length / 7) * 1000) / effectiveRate) + 3500),
  );
}

function normalizeIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  const floored = Number.isFinite(index) ? Math.floor(index) : 0;
  return ((floored % length) + length) % length;
}

function getPrimaryExample(
  word?: RadioWordLike,
): { sentence: string; translation: string } | null {
  const first = word?.examples?.[0];
  const sentence = typeof first?.sentence === 'string' ? first.sentence.trim() : '';
  if (!sentence) return null;
  const translation = typeof first?.translation === 'string' ? first.translation.trim() : '';
  return { sentence, translation };
}

function getPrimaryExampleSentence(word?: RadioWordLike): string {
  return getPrimaryExample(word)?.sentence ?? '';
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedExample(sentence: string, targetWord: string): ReactNode {
  const cleanTarget = targetWord.trim();
  if (!cleanTarget) return sentence;

  const escaped = escapeRegExp(cleanTarget);
  const stem =
    cleanTarget.length >= 5 ? escapeRegExp(cleanTarget.slice(0, -1)) : escaped;
  const pattern = new RegExp(`\\b(${escaped}[a-z]*|${stem}(?:s|es|ed|ing|er|est|ly|d)?)\\b`, 'gi');

  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = pattern.exec(sentence)) !== null) {
    const start = match.index;
    const text = match[0];
    if (!text) break;
    if (start > lastIndex) {
      nodes.push(sentence.slice(lastIndex, start));
    }
    nodes.push(
      <mark
        key={`hl-${keyIdx++}`}
        className="rounded bg-[var(--brand-soft)] px-1 font-semibold text-[var(--brand-ink)]"
      >
        {text}
      </mark>,
    );
    lastIndex = start + text.length;
  }

  if (lastIndex < sentence.length) {
    nodes.push(sentence.slice(lastIndex));
  }
  return nodes.length > 0 ? nodes : sentence;
}

function formatPrimaryMeaning(word: WordEntry): string {
  const meanings = (word.posMeanings ?? [])
    .filter((item) => item.meaning && item.meaning.trim().length > 0)
    .slice(0, 2)
    .map((item) => `${item.pos} ${item.meaning.trim()}`);
  if (meanings.length > 0) {
    return meanings.join('；');
  }
  return '暂无释义';
}

/**
 * Pure helper computing the next commuter radio step.
 * Sequence: word -> meaning -> (example if first example sentence is non-empty) -> next word's word.
 * Wraps around to index 0 after the last word. Empty list always returns { index: 0, phase: 'word' }.
 */
export function getNextRadioStep(
  words: readonly RadioWordLike[],
  index: number,
  phase: RadioPhase,
): { index: number; phase: RadioPhase } {
  if (words.length === 0) {
    return { index: 0, phase: 'word' };
  }

  const safeIndex = normalizeIndex(index, words.length);
  if (phase === 'word') {
    return { index: safeIndex, phase: 'meaning' };
  }

  if (phase === 'meaning') {
    const exampleSentence = getPrimaryExampleSentence(words[safeIndex]);
    if (exampleSentence.length > 0) {
      return { index: safeIndex, phase: 'example' };
    }
    return { index: (safeIndex + 1) % words.length, phase: 'word' };
  }

  return { index: (safeIndex + 1) % words.length, phase: 'word' };
}

function getMediaSessionSafe(): MediaSession | null {
  if (
    typeof navigator !== 'undefined' &&
    'mediaSession' in navigator &&
    navigator.mediaSession
  ) {
    return navigator.mediaSession;
  }
  return null;
}

function setMediaActionHandlerSafe(
  session: MediaSession,
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null,
): void {
  try {
    session.setActionHandler(action, handler);
  } catch {
    // Some browsers/WebViews do not support every MediaSessionAction
  }
}

export function CommuterRadioBar({
  words,
  initialIndex = 0,
  accent,
  isOpen,
  onClose,
  onActiveWordChange,
  playSentence,
}: CommuterRadioBarProps) {
  const [currentIndex, setCurrentIndex] = useState<number>(() =>
    normalizeIndex(initialIndex, words.length),
  );
  const [phase, setPhase] = useState<RadioPhase>('word');
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [rate, setRate] = useState<RadioPlaybackRate>(1);
  const [isBlindMode, setIsBlindMode] = useState<boolean>(false);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const safetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackRunRef = useRef<number>(0);
  const wasOpenRef = useRef<boolean>(false);
  const wordsRef = useRef(words);
  const onActiveWordChangeRef = useRef(onActiveWordChange);
  const playSentenceRef = useRef(playSentence);

  wordsRef.current = words;
  onActiveWordChangeRef.current = onActiveWordChange;
  playSentenceRef.current = playSentence;

  const clearScheduledTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (safetyTimerRef.current !== null) {
      clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    playbackRunRef.current += 1;
    clearScheduledTimer();
    stopWordAudio();
  }, [clearScheduledTimer]);

  const safeIndex = words.length > 0 ? normalizeIndex(currentIndex, words.length) : 0;
  const activeWord = words.length > 0 ? words[safeIndex] : undefined;
  const activeWordId = activeWord?.id ?? '';
  const activeWordText = activeWord?.word ?? '';
  const activeExampleSentence = getPrimaryExampleSentence(activeWord);

  // Reset radio cursor when opening from a closed state; stop everything when closing.
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setCurrentIndex(normalizeIndex(initialIndex, words.length));
      setPhase('word');
      setIsPlaying(true);
    } else if (!isOpen && wasOpenRef.current) {
      stopPlayback();
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, initialIndex, words.length, stopPlayback]);

  // Keep currentIndex inside valid bounds if the word list shrinks while open.
  useEffect(() => {
    if (words.length === 0) {
      if (currentIndex !== 0 || phase !== 'word') {
        setCurrentIndex(0);
        setPhase('word');
      }
      return;
    }
    if (currentIndex >= words.length || currentIndex < 0) {
      setCurrentIndex(normalizeIndex(currentIndex, words.length));
      setPhase('word');
    }
  }, [words.length, currentIndex, phase]);

  // Notify parent whenever the active word changes while open.
  useEffect(() => {
    if (!isOpen || !activeWord) return;
    onActiveWordChangeRef.current?.(activeWord, safeIndex);
  }, [isOpen, activeWord, safeIndex]);

  // Cleanup timers and audio on unmount.
  useEffect(() => {
    return () => {
      stopPlayback();
    };
  }, [stopPlayback]);

  const handleClose = useCallback(() => {
    stopPlayback();
    onClose();
  }, [stopPlayback, onClose]);

  const handlePrev = useCallback(() => {
    if (words.length === 0) return;
    stopPlayback();
    setCurrentIndex((prev) => normalizeIndex(prev - 1, words.length));
    setPhase('word');
  }, [words.length, stopPlayback]);

  const handleNext = useCallback(() => {
    if (words.length === 0) return;
    stopPlayback();
    setCurrentIndex((prev) => normalizeIndex(prev + 1, words.length));
    setPhase('word');
  }, [words.length, stopPlayback]);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      const next = !prev;
      if (!next) {
        stopPlayback();
      }
      return next;
    });
  }, [stopPlayback]);

  const handleToggleRate = useCallback(() => {
    setRate((prev) => (prev === 1 ? 0.75 : 1));
  }, []);

  const handleToggleBlindMode = useCallback(() => {
    setIsBlindMode((prev) => !prev);
  }, []);

  // Auto-advance playback state machine.
  // Depends only on stable primitive values so Dexie useLiveQuery array refreshes never cut audio mid-word.
  useEffect(() => {
    if (!isOpen || !isPlaying || !activeWordId || !activeWordText) {
      return;
    }

    const runId = playbackRunRef.current + 1;
    playbackRunRef.current = runId;
    let cancelled = false;
    clearScheduledTimer();

    const rateMultiplier = rate === 0.75 ? 1.3 : 1;

    const scheduleNext = (delayMs: number) => {
      if (cancelled || playbackRunRef.current !== runId) return;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (cancelled || playbackRunRef.current !== runId) return;
        const nextStep = getNextRadioStep(wordsRef.current, safeIndex, phase);
        setCurrentIndex(nextStep.index);
        setPhase(nextStep.phase);
      }, Math.round(delayMs * rateMultiplier));
    };

    const runAudioPhase = (
      startPlayback: (onEnd: () => void) => Promise<unknown>,
      text: string,
      afterEndDelayMs: number,
    ) => {
      let finished = false;
      const onFinished = () => {
        if (finished || cancelled || playbackRunRef.current !== runId) return;
        finished = true;
        if (safetyTimerRef.current !== null) {
          clearTimeout(safetyTimerRef.current);
          safetyTimerRef.current = null;
        }
        scheduleNext(afterEndDelayMs);
      };

      safetyTimerRef.current = setTimeout(() => {
        safetyTimerRef.current = null;
        onFinished();
      }, estimatePlaybackSafetyTimeoutMs(text, rate));

      void Promise.resolve(startPlayback(onFinished))
        .then((result) => {
          if (cancelled || playbackRunRef.current !== runId) return;
          if (
            result &&
            typeof result === 'object' &&
            'ok' in result &&
            (result as { ok?: unknown }).ok === false
          ) {
            if (!finished) {
              finished = true;
              if (safetyTimerRef.current !== null) {
                clearTimeout(safetyTimerRef.current);
                safetyTimerRef.current = null;
              }
              scheduleNext(FAILED_STEP_PAUSE_MS);
            }
          }
        })
        .catch(() => {
          if (cancelled || playbackRunRef.current !== runId || finished) return;
          finished = true;
          if (safetyTimerRef.current !== null) {
            clearTimeout(safetyTimerRef.current);
            safetyTimerRef.current = null;
          }
          scheduleNext(FAILED_STEP_PAUSE_MS);
        });
    };

    if (phase === 'word') {
      runAudioPhase(
        (onEnd) => playWordAudio(activeWordText, accent, { rate, onEnd }),
        activeWordText,
        WORD_AFTER_END_PAUSE_MS,
      );
    } else if (phase === 'meaning') {
      scheduleNext(MEANING_HOLD_MS);
    } else if (!activeExampleSentence) {
      scheduleNext(0);
    } else {
      const customPlaySentence = playSentenceRef.current;
      runAudioPhase(
        (onEnd) =>
          customPlaySentence
            ? customPlaySentence(activeExampleSentence, accent, rate, onEnd)
            : playWordAudio(activeExampleSentence, accent, { rate, onEnd }),
        activeExampleSentence,
        EXAMPLE_AFTER_END_PAUSE_MS,
      );
    }

    return () => {
      cancelled = true;
      clearScheduledTimer();
      stopWordAudio();
    };
  }, [
    isOpen,
    isPlaying,
    safeIndex,
    activeWordId,
    activeWordText,
    activeExampleSentence,
    phase,
    accent,
    rate,
    clearScheduledTimer,
  ]);

  // Safe navigator.mediaSession integration for lock-screen / headphone controls.
  useEffect(() => {
    const session = getMediaSessionSafe();
    if (!session) return;

    if (!isOpen || !activeWord) {
      try {
        session.metadata = null;
        session.playbackState = 'none';
      } catch {
        // Ignore unsupported metadata mutations
      }
      setMediaActionHandlerSafe(session, 'play', null);
      setMediaActionHandlerSafe(session, 'pause', null);
      setMediaActionHandlerSafe(session, 'nexttrack', null);
      setMediaActionHandlerSafe(session, 'previoustrack', null);
      return;
    }

    if (typeof MediaMetadata !== 'undefined') {
      try {
        session.metadata = new MediaMetadata({
          title: activeWord.word,
          artist: 'OpenDict 随身听',
          album: `第 ${activeWord.chapter} 章`,
        });
      } catch {
        // Ignore MediaMetadata errors on older WebViews
      }
    }

    try {
      session.playbackState = isPlaying ? 'playing' : 'paused';
    } catch {
      // Ignore playbackState mutation errors
    }

    setMediaActionHandlerSafe(session, 'play', () => setIsPlaying(true));
    setMediaActionHandlerSafe(session, 'pause', () => {
      stopPlayback();
      setIsPlaying(false);
    });
    setMediaActionHandlerSafe(session, 'nexttrack', handleNext);
    setMediaActionHandlerSafe(session, 'previoustrack', handlePrev);

    return () => {
      try {
        session.metadata = null;
        session.playbackState = 'none';
      } catch {
        // Ignore cleanup errors
      }
      setMediaActionHandlerSafe(session, 'play', null);
      setMediaActionHandlerSafe(session, 'pause', null);
      setMediaActionHandlerSafe(session, 'nexttrack', null);
      setMediaActionHandlerSafe(session, 'previoustrack', null);
    };
  }, [isOpen, activeWord, isPlaying, handleNext, handlePrev, stopPlayback]);

  if (!isOpen) {
    return null;
  }

  const primaryExample = getPrimaryExample(activeWord);
  const exampleSentence = primaryExample?.sentence ?? '';
  const exampleTranslation = primaryExample?.translation ?? '';
  const meaningText = activeWord ? formatPrimaryMeaning(activeWord) : '';
  const activePhonetic = activeWord
    ? accent === 'uk'
      ? activeWord.phonetics?.uk || activeWord.phonetics?.us || ''
      : activeWord.phonetics?.us || activeWord.phonetics?.uk || ''
    : '';

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[calc(60px+env(safe-area-inset-bottom,0px))] z-[35] px-2.5 pb-2.5"
      role="region"
      aria-label="OpenDict 随身听"
      data-testid="commuter-radio-bar"
    >
      <div className="pointer-events-auto mx-auto w-full max-w-xl rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)]/95 p-3 text-[var(--ink-primary)] shadow-xl backdrop-blur-md">
        {!activeWord ? (
          <div
            className="flex min-h-[44px] items-center justify-between gap-2"
            data-testid="commuter-radio-empty"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2 text-sm text-[var(--ink-secondary)]">
              <Headphones className="h-4 w-4 shrink-0 text-[var(--brand-primary)]" />
              <span className="truncate">当前范围暂无可播放词条</span>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label="关闭随身听"
              data-testid="commuter-radio-close"
              className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)] active:scale-[0.98]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {/* Top row: phase status, current word/meaning or blind mode prompt, and close button */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-1.5 text-[11px] leading-none">
                  <span
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--brand-primary)]/25 bg-[var(--brand-soft)] px-1.5 py-0.5 font-semibold text-[var(--brand-ink)]"
                    data-testid="commuter-radio-phase"
                  >
                    <Headphones className="h-3 w-3" />
                    {PHASE_LABELS[phase]}
                  </span>
                  <span className="shrink-0 font-mono text-[var(--ink-muted)] tabular-nums">
                    {safeIndex + 1} / {words.length}
                  </span>
                  <span className="truncate text-[var(--ink-muted)]">
                    第 {activeWord.chapter} 章
                  </span>
                </div>

                {isBlindMode ? (
                  <div
                    className="flex min-h-[24px] items-center gap-1.5 text-sm font-medium text-[var(--ink-secondary)]"
                    data-testid="commuter-radio-blind-hint"
                  >
                    <EyeOff className="h-3.5 w-3.5 shrink-0 text-[var(--brand-primary)]" />
                    <span className="truncate">盲听模式</span>
                  </div>
                ) : (
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span
                        className="font-oxford break-words text-base font-semibold leading-snug text-[var(--ink-primary)]"
                        data-testid="commuter-radio-word"
                      >
                        {activeWord.word}
                      </span>
                      {activePhonetic && (
                        <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                          {activePhonetic}
                        </span>
                      )}
                    </div>
                    {phase === 'example' && exampleSentence ? (
                      <div className="mt-1.5 max-h-36 space-y-1 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 py-2">
                        <p
                          className="break-words text-xs leading-relaxed text-[var(--ink-primary)]"
                          data-testid="commuter-radio-example"
                        >
                          {renderHighlightedExample(exampleSentence, activeWord.word)}
                        </p>
                        {exampleTranslation && (
                          <p
                            className="break-words text-[11px] leading-relaxed text-[var(--ink-secondary)]"
                            data-testid="commuter-radio-translation"
                          >
                            {exampleTranslation}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p
                        className={`mt-0.5 break-words text-xs leading-relaxed ${
                          phase === 'meaning'
                            ? 'font-medium text-[var(--brand-ink)]'
                            : 'text-[var(--ink-secondary)]'
                        }`}
                        data-testid="commuter-radio-meaning"
                      >
                        {meaningText}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleClose}
                aria-label="关闭随身听"
                data-testid="commuter-radio-close"
                className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)] active:scale-[0.98]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Bottom row: compact 390px-safe playback controls */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={handlePrev}
                  aria-label="上一词"
                  data-testid="commuter-radio-prev"
                  className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] transition-colors hover:border-[var(--border-strong)] active:scale-[0.98]"
                >
                  <SkipBack className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  aria-label={isPlaying ? '暂停播放' : '继续播放'}
                  data-testid="commuter-radio-toggle-play"
                  className="inline-flex h-10 min-h-[40px] min-w-[44px] items-center justify-center rounded-xl border border-[var(--brand-primary)] bg-[var(--brand-primary)] px-3 text-white transition-colors hover:bg-[var(--brand-hover)] active:scale-[0.98]"
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4" />
                  ) : (
                    <Play className="h-4 w-4 translate-x-[0.5px]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  aria-label="下一词"
                  data-testid="commuter-radio-next"
                  className="inline-flex h-10 w-10 min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] transition-colors hover:border-[var(--border-strong)] active:scale-[0.98]"
                >
                  <SkipForward className="h-4 w-4" />
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleRate}
                  aria-label={`切换倍速，当前 ${rate === 1 ? '1.0x' : '0.75x'}`}
                  data-testid="commuter-radio-rate"
                  className="inline-flex h-10 min-h-[40px] min-w-[52px] items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2.5 text-xs font-semibold tabular-nums text-[var(--ink-primary)] transition-colors hover:border-[var(--border-strong)] active:scale-[0.98]"
                >
                  {rate === 1 ? '1.0x' : '0.75x'}
                </button>
                <button
                  type="button"
                  onClick={handleToggleBlindMode}
                  aria-pressed={isBlindMode}
                  aria-label={isBlindMode ? '关闭盲听模式' : '开启盲听模式'}
                  data-testid="commuter-radio-blind"
                  className={`inline-flex h-10 min-h-[40px] items-center justify-center gap-1 rounded-xl border px-2.5 text-xs font-medium transition-colors active:scale-[0.98] ${
                    isBlindMode
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
                  }`}
                >
                  {isBlindMode ? (
                    <EyeOff className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Eye className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="whitespace-nowrap">盲听</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
