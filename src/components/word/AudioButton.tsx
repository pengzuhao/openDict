import { useEffect, useRef, useState } from 'react';
import { Volume2, VolumeX } from 'lucide-react';
import { playWordAudio } from '../../core/audio';
import type { AccentType, AudioPlaybackSource } from '../../types';

export interface AudioButtonProps {
  word: string;
  accent: AccentType;
  phonetic?: string;
  showPhonetic?: boolean;
  size?: 'sm' | 'md';
  isPrimary?: boolean;
  stopPropagation?: boolean;
  className?: string;
  testId?: string;
}

export function AudioButton({
  word,
  accent,
  phonetic,
  showPhonetic = true,
  size = 'md',
  isPrimary = false,
  stopPropagation = false,
  className = '',
  testId,
}: AudioButtonProps) {
  const [playing, setPlaying] = useState(false);
  const [fallbackSource, setFallbackSource] = useState<AudioPlaybackSource | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setFallbackSource(null);
    setPlaying(false);
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };
  }, [word, accent]);

  const handlePlay = async (e: React.MouseEvent<HTMLButtonElement>) => {
    if (stopPropagation) {
      e.stopPropagation();
    }
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    setPlaying(true);
    try {
      const result = await playWordAudio(word, accent);
      if (!mountedRef.current) return;
      if (result.source === 'speech') {
        setFallbackSource('speech');
      } else if (!result.ok) {
        setFallbackSource('unavailable');
      } else {
        setFallbackSource(null);
      }
    } finally {
      if (mountedRef.current) {
        resetTimerRef.current = window.setTimeout(() => {
          resetTimerRef.current = null;
          if (mountedRef.current) {
            setPlaying(false);
          }
        }, 450);
      }
    }
  };

  const hasPhoneticText = Boolean(showPhonetic && phonetic);
  const label = accent === 'uk' ? (hasPhoneticText ? '英' : '英音') : hasPhoneticText ? '美' : '美音';
  const sizeClass =
    size === 'sm'
      ? 'min-h-[40px] min-w-[40px] px-2.5 py-1.5 text-xs gap-1.5'
      : 'min-h-[44px] px-3 py-2 text-xs gap-1.5';

  const toneClass = playing
    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
    : isPrimary
      ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--ink-primary)] hover:border-[var(--brand-primary)]'
      : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]';

  return (
    <button
      type="button"
      onClick={handlePlay}
      aria-label={`播放${accent === 'uk' ? '英式' : '美式'}发音 ${word}`}
      data-testid={testId ?? `audio-btn-${accent}`}
      className={`inline-flex max-w-full items-center justify-center rounded-xl border font-medium transition-colors active:scale-[0.98] ${sizeClass} ${toneClass} ${className}`}
    >
      {fallbackSource === 'unavailable' ? (
        <VolumeX className="h-4 w-4 shrink-0 text-rose-500" />
      ) : (
        <Volume2
          className={`h-4 w-4 shrink-0 ${
            playing ? 'animate-pulse text-[var(--brand-primary)]' : 'opacity-80'
          }`}
        />
      )}
      <span className="shrink-0 font-semibold">{label}</span>
      {showPhonetic && phonetic && (
        <span className="truncate font-mono text-[11px] opacity-80">{phonetic}</span>
      )}
      {fallbackSource === 'speech' && (
        <span
          className="shrink-0 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-medium text-amber-800 dark:bg-amber-900/60 dark:text-amber-200"
          data-testid="audio-speech-fallback-badge"
        >
          本地语音
        </span>
      )}
    </button>
  );
}

export interface DualAudioButtonsProps {
  word: string;
  phonetics: { uk?: string; us?: string };
  preferredAccent: AccentType;
  showPhonetics?: boolean;
  size?: 'sm' | 'md';
  stopPropagation?: boolean;
}

export function DualAudioButtons({
  word,
  phonetics,
  preferredAccent,
  showPhonetics = true,
  size = 'md',
  stopPropagation = false,
}: DualAudioButtonsProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <AudioButton
        word={word}
        accent="uk"
        phonetic={phonetics.uk}
        showPhonetic={showPhonetics}
        size={size}
        isPrimary={preferredAccent === 'uk'}
        stopPropagation={stopPropagation}
        testId="audio-btn-uk"
      />
      <AudioButton
        word={word}
        accent="us"
        phonetic={phonetics.us}
        showPhonetic={showPhonetics}
        size={size}
        isPrimary={preferredAccent === 'us'}
        stopPropagation={stopPropagation}
        testId="audio-btn-us"
      />
    </div>
  );
}
