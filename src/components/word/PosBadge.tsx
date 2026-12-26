import { AlertCircle, ArrowRight } from 'lucide-react';
import {
  WORD_FREQUENCY_LABELS,
  type BookStatus,
  type PosTag,
  type WordFrequency,
} from '../../types';

const POS_STYLES: Record<PosTag, string> = {
  'vt.':
    'bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:border-blue-800/70',
  'vi.':
    'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70',
  'v.':
    'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/70',
  'n.':
    'bg-stone-100 text-stone-700 border-stone-200 dark:bg-stone-800/80 dark:text-stone-200 dark:border-stone-700',
  'adj.':
    'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70',
  'adv.':
    'bg-teal-50 text-teal-800 border-teal-200 dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-800/70',
  'prep.':
    'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/70',
  'conj.':
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  'pron.':
    'bg-zinc-100 text-zinc-700 border-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700',
  phrase:
    'bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-800/70',
};

const POS_SHORT_CN: Partial<Record<PosTag, string>> = {
  'vt.': '及物',
  'vi.': '不及物',
  'prep.': '介词',
};

export interface PosBadgeProps {
  pos: PosTag | string;
  size?: 'xs' | 'sm';
  showHint?: boolean;
  className?: string;
}

export function PosBadge({
  pos,
  size = 'sm',
  showHint = false,
  className = '',
}: PosBadgeProps) {
  const style = POS_STYLES[pos as PosTag] ?? POS_STYLES['n.'];
  const sizeClass =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[11px] leading-none'
      : 'px-2 py-0.5 text-xs leading-tight';
  const cnHint = showHint ? POS_SHORT_CN[pos as PosTag] : undefined;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border font-mono font-semibold tracking-tight ${style} ${sizeClass} ${className}`}
    >
      <span>{pos}</span>
      {cnHint && <span className="font-sans text-[10px] font-medium opacity-85">{cnHint}</span>}
    </span>
  );
}

export interface UsagePatternPillProps {
  pos: PosTag;
  pattern: string;
  compact?: boolean;
}

/**
 * Highlights transitive (vt.) object structure vs intransitive (vi.) required preposition alerts.
 */
export function UsagePatternPill({ pos, pattern, compact = false }: UsagePatternPillProps) {
  const isVi = pos === 'vi.';
  const isVt = pos === 'vt.';

  const pillClass = isVi
    ? 'bg-amber-50 text-amber-900 border-amber-300/90 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700/80'
    : isVt
      ? 'bg-blue-50/90 text-blue-900 border-blue-200 dark:bg-blue-950/50 dark:text-blue-200 dark:border-blue-800/70'
      : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border-[var(--border-hairline)]';

  const label = isVi ? '不及物必配' : isVt ? '及物结构' : '搭配结构';

  return (
    <span
      className={`inline-flex max-w-full items-start gap-1.5 rounded-lg border font-medium whitespace-normal break-words leading-snug ${
        compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      } ${pillClass}`}
      data-testid={isVi ? 'vi-pattern-alert' : isVt ? 'vt-pattern-pill' : 'usage-pattern-pill'}
    >
      {isVi ? (
        <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
      ) : (
        <ArrowRight className="mt-0.5 h-3 w-3 shrink-0 opacity-75" />
      )}
      <span className="min-w-0 whitespace-normal break-words">
        {!compact && <span className="mr-1.5 font-semibold">{label}</span>}
        <span className="font-mono">{pattern}</span>
      </span>
    </span>
  );
}

const BOOK_STATUS_META: Record<
  BookStatus,
  { label: string; className: string }
> = {
  new: {
    label: '未学',
    className:
      'bg-[var(--bg-subtle)] text-[var(--ink-muted)] border-[var(--border-hairline)]',
  },
  forgot: {
    label: '忘记',
    className:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/70',
  },
  fuzzy: {
    label: '模糊',
    className:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70',
  },
  known: {
    label: '认识',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70',
  },
};

export function BookStatusBadge({
  status,
  inWordbook = false,
  className = '',
}: {
  status: BookStatus;
  inWordbook?: boolean;
  className?: string;
}) {
  const meta =
    status === 'new' && inWordbook
      ? {
          label: '未打标',
          className:
            'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/70',
        }
      : BOOK_STATUS_META[status];
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${meta.className} ${className}`}
    >
      {meta.label}
    </span>
  );
}

const FREQUENCY_STYLES: Record<WordFrequency, string> = {
  high: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700/80 dark:bg-amber-950/60 dark:text-amber-300',
  medium:
    'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/55 dark:text-sky-300',
  low: 'border-stone-200 bg-stone-100 text-stone-600 dark:border-stone-700 dark:bg-stone-800/80 dark:text-stone-300',
};

export interface FrequencyBadgeProps {
  frequency?: WordFrequency;
  size?: 'xs' | 'sm';
  className?: string;
}

export function FrequencyBadge({
  frequency = 'medium',
  size = 'sm',
  className = '',
}: FrequencyBadgeProps) {
  const style = FREQUENCY_STYLES[frequency] ?? FREQUENCY_STYLES.medium;
  const label = WORD_FREQUENCY_LABELS[frequency] ?? WORD_FREQUENCY_LABELS.medium;
  const sizeClass =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[10px] leading-none'
      : 'px-2 py-0.5 text-[11px] leading-tight';

  return (
    <span
      data-testid="frequency-badge"
      data-frequency={frequency}
      className={`inline-flex shrink-0 items-center rounded-md border font-semibold ${style} ${sizeClass} ${className}`}
    >
      {label}
    </span>
  );
}
