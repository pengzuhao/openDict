import { useMemo } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { getYouGlishUrl, type AudioPlaybackRate } from '../../core/audio';
import { buildInflectionMatcher } from '../../core/clozeEngine';
import type { AccentType } from '../../types';

export interface ExampleAudioRowProps {
  sentence: string;
  translation?: string;
  note?: string;
  targetWord: string;
  preferredAccent: AccentType;
  rate: AudioPlaybackRate;
  onToggleRate: () => void;
  isPlaying: boolean;
  onPlayToggle: () => void;
  playError?: string | null;
  showYouGlish?: boolean;
}

interface TextSegment {
  text: string;
  highlighted: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isAsciiWordChar(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[A-Za-z0-9]/.test(ch);
}

/**
 * Split a sentence into plain and target-word highlighted segments without
 * using dangerouslySetInnerHTML or ES2018 regex lookbehind assertions.
 */
function splitHighlightedSentence(sentence: string, targetWord: string): TextSegment[] {
  const cleanTarget = targetWord.trim();
  if (!sentence || !cleanTarget) {
    return [{ text: sentence, highlighted: false }];
  }

  const candidateSet = new Set<string>([cleanTarget.toLowerCase()]);
  for (const form of buildInflectionMatcher(cleanTarget)) {
    if (form.trim()) candidateSet.add(form.trim().toLowerCase());
  }

  const sortedForms = Array.from(candidateSet).sort((a, b) => b.length - a.length);
  if (sortedForms.length === 0) {
    return [{ text: sentence, highlighted: false }];
  }

  const pattern = sortedForms.map(escapeRegExp).join('|');
  const regex = new RegExp(pattern, 'gi');
  const segments: TextSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(sentence);

  while (match !== null) {
    const matchedText = match[0];
    const start = match.index;
    const end = start + matchedText.length;
    const prevChar = start > 0 ? sentence[start - 1] : undefined;
    const nextChar = end < sentence.length ? sentence[end] : undefined;

    const startsWithWord = isAsciiWordChar(matchedText[0]);
    const endsWithWord = isAsciiWordChar(matchedText[matchedText.length - 1]);
    const leftOk = !startsWithWord || !isAsciiWordChar(prevChar);
    const rightOk = !endsWithWord || !isAsciiWordChar(nextChar);

    if (leftOk && rightOk) {
      if (start > lastIndex) {
        segments.push({ text: sentence.slice(lastIndex, start), highlighted: false });
      }
      segments.push({ text: matchedText, highlighted: true });
      lastIndex = end;
    } else if (matchedText.length === 0) {
      regex.lastIndex += 1;
    }

    match = regex.exec(sentence);
  }

  if (lastIndex < sentence.length) {
    segments.push({ text: sentence.slice(lastIndex), highlighted: false });
  }

  return segments.length > 0 ? segments : [{ text: sentence, highlighted: false }];
}

export function ExampleAudioRow({
  sentence,
  translation,
  note,
  targetWord,
  preferredAccent,
  rate,
  onToggleRate,
  isPlaying,
  onPlayToggle,
  playError = null,
  showYouGlish = true,
}: ExampleAudioRowProps) {
  const segments = useMemo(
    () => splitHighlightedSentence(sentence, targetWord),
    [sentence, targetWord],
  );

  const trimmedTarget = targetWord.trim();
  const youGlishHref = trimmedTarget ? getYouGlishUrl(trimmedTarget, preferredAccent) : '';
  const accentLabel = preferredAccent === 'uk' ? '英音' : '美音';

  return (
    <div className="min-w-0 space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3 text-xs">
      <div className="space-y-1">
        <p className="font-oxford text-[14.5px] leading-relaxed text-[var(--ink-primary)] break-words">
          {segments.map((seg, idx) =>
            seg.highlighted ? (
              <mark
                key={idx}
                className="rounded bg-[var(--brand-soft)] px-1 font-semibold text-[var(--brand-ink)]"
              >
                {seg.text}
              </mark>
            ) : (
              <span key={idx}>{seg.text}</span>
            ),
          )}
        </p>

        {translation && (
          <p className="text-xs leading-relaxed text-[var(--ink-secondary)] break-words">
            {translation}
          </p>
        )}

        {note && (
          <p className="text-[11px] leading-relaxed text-[var(--ink-muted)] break-words">
            {note}
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-2">
        <button
          type="button"
          onClick={onPlayToggle}
          aria-pressed={isPlaying}
          aria-label={isPlaying ? `停止朗读例句（${accentLabel}）` : `朗读例句（${accentLabel}）`}
          data-testid="example-audio-play-btn"
          className={`inline-flex min-h-[40px] shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors active:scale-[0.98] ${
            isPlaying
              ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
              : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-primary)] hover:border-[var(--brand-primary)] hover:text-[var(--brand-ink)]'
          }`}
        >
          {isPlaying ? (
            <>
              <Square className="h-3.5 w-3.5 shrink-0 fill-current" />
              <span>停止</span>
            </>
          ) : (
            <>
              <Volume2 className="h-3.5 w-3.5 shrink-0 text-[var(--brand-ink)]" />
              <span>朗读例句</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleRate}
          aria-label={`切换朗读倍速，当前 ${rate === 0.75 ? '0.75x 慢速' : '1.0x 原速'}`}
          data-testid="example-audio-rate-btn"
          className={`inline-flex min-h-[40px] shrink-0 touch-manipulation items-center justify-center rounded-lg border px-2.5 font-mono text-[11px] font-semibold transition-colors active:scale-[0.98] ${
            rate === 0.75
              ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          }`}
        >
          {rate === 0.75 ? '0.75x 慢速' : '1.0x 原速'}
        </button>

        {showYouGlish && youGlishHref && (
          <a
            href={youGlishHref}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="example-youglish-link"
            aria-label={`在 YouGlish 查看 ${trimmedTarget} 的${accentLabel}真实语境发音`}
            className="ml-auto inline-flex min-h-[40px] shrink-0 touch-manipulation items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[var(--ink-muted)] transition-colors hover:bg-[var(--bg-card)] hover:text-[var(--brand-ink)]"
          >
            <span>YouGlish ↗</span>
          </a>
        )}
      </div>

      {playError && (
        <p
          role="alert"
          data-testid="example-audio-error"
          className="rounded-lg border border-rose-200 bg-rose-50/90 px-2.5 py-1.5 text-[11px] font-medium text-rose-800 break-words dark:border-rose-800/70 dark:bg-rose-950/40 dark:text-rose-200"
        >
          {playError}
        </p>
      )}
    </div>
  );
}
