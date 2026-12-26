import { useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Calendar,
  CheckCircle2,
  Pencil,
  X,
} from 'lucide-react';
import { recordWordbookReview, toggleWordbookMembership } from '../../core/srs';
import {
  TOPIC_LABELS,
  type AccentType,
  type ReviewRating,
  type StoryMode,
  type WordEntry,
} from '../../types';
import { BookStatusBadge, FrequencyBadge } from './PosBadge';
import { WordAttributesCard } from './WordAttributesCard';

export interface WordDetailSheetProps {
  word: WordEntry | null;
  preferredAccent: AccentType;
  showPhonetics?: boolean;
  onClose: () => void;
  onEdit?: (word: WordEntry) => void;
  onOpenChapterStory?: (chapter: number, mode?: StoryMode) => void;
  onNavigateSettings?: () => void;
}

export function WordDetailSheet({
  word,
  preferredAccent,
  showPhonetics = true,
  onClose,
  onEdit,
  onOpenChapterStory,
  onNavigateSettings,
}: WordDetailSheetProps) {
  const [updatingRating, setUpdatingRating] = useState<ReviewRating | null>(null);
  const [togglingWordbook, setTogglingWordbook] = useState(false);

  useEffect(() => {
    if (!word) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [word, onClose]);

  if (!word) {
    return null;
  }

  const isLearned = Boolean(word.learnedInChapter) || (word.inWordbook && word.bookStatus !== 'new');

  const handleToggleWordbook = async () => {
    if (togglingWordbook) return;
    setTogglingWordbook(true);
    try {
      await toggleWordbookMembership(word.id);
    } finally {
      setTogglingWordbook(false);
    }
  };

  const handleRate = async (rating: ReviewRating) => {
    if (!word.inWordbook || word.bookStatus === rating || updatingRating !== null) {
      return;
    }
    setUpdatingRating(rating);
    try {
      await recordWordbookReview(word.id, rating);
    } finally {
      setUpdatingRating(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/45 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`${word.word} 词条详情`}
      data-testid="word-detail-sheet"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] shadow-2xl sm:rounded-2xl">
        {/* Top drag handle on mobile */}
        <div className="flex justify-center pt-2 sm:hidden">
          <div className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
        </div>

        {/* Sticky Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-oxford break-words text-2xl font-bold tracking-tight text-[var(--ink-primary)]">
                {word.word}
              </h2>
              <FrequencyBadge frequency={word.frequency} />
              {word.inWordbook ? (
                <BookStatusBadge status={word.bookStatus} inWordbook />
              ) : isLearned ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  已学
                </span>
              ) : (
                <span className="inline-flex items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink-muted)]">
                  未学
                </span>
              )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
              <span>第 {word.chapter} 章</span>
              {word.topics.slice(0, 3).map((topic) => (
                <span
                  key={topic}
                  className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--ink-secondary)]"
                >
                  {TOPIC_LABELS[topic]}
                </span>
              ))}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              disabled={togglingWordbook}
              onClick={() => void handleToggleWordbook()}
              aria-label={word.inWordbook ? '移出生词本' : '加入生词本'}
              data-testid="detail-bookmark-btn"
              className={`flex h-11 w-11 items-center justify-center rounded-xl border transition-colors ${
                word.inWordbook
                  ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                  : 'border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {word.inWordbook ? (
                <BookmarkCheck className="h-5 w-5" />
              ) : (
                <Bookmark className="h-5 w-5" />
              )}
            </button>
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(word)}
                aria-label="编辑词条与 9 项属性"
                data-testid="detail-edit-btn"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <Pencil className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭详情"
              data-testid="detail-close-btn"
              className="flex h-11 w-11 items-center justify-center rounded-xl text-[var(--ink-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 safe-bottom">
          {/* Stage B Gate: Secondary Rating ONLY when in Wordbook */}
          {word.inWordbook ? (
            <div
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3"
              data-testid="detail-wordbook-rating-section"
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
                <span className="inline-flex items-center gap-1 font-medium text-[var(--ink-secondary)]">
                  <Calendar className="h-3.5 w-3.5" />
                  生词本二次打标
                  {word.bookStatus !== 'new' && ` · 下次复习 ${word.srs.dueDate}`}
                </span>
                <span>
                  {word.bookStatus === 'new'
                    ? '尚未打标'
                    : `间隔 ${word.srs.intervalDays} 天 · 遗忘 ${word.srs.lapses} 次`}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      rating: 'forgot',
                      label: '忘记',
                      activeClass:
                        'border-rose-400 bg-rose-50 text-rose-800 dark:border-rose-600 dark:bg-rose-950/60 dark:text-rose-200',
                    },
                    {
                      rating: 'fuzzy',
                      label: '模糊',
                      activeClass:
                        'border-amber-400 bg-amber-50 text-amber-900 dark:border-amber-600 dark:bg-amber-950/60 dark:text-amber-200',
                    },
                    {
                      rating: 'known',
                      label: '认识',
                      activeClass:
                        'border-emerald-400 bg-emerald-50 text-emerald-800 dark:border-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-200',
                    },
                  ] as const
                ).map((item) => {
                  const isActive = word.bookStatus === item.rating;
                  return (
                    <button
                      key={item.rating}
                      type="button"
                      disabled={updatingRating !== null}
                      aria-pressed={isActive}
                      onClick={() => void handleRate(item.rating)}
                      data-testid={`detail-rate-${item.rating}`}
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors ${
                        isActive
                          ? item.activeClass
                          : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={togglingWordbook}
              onClick={() => void handleToggleWordbook()}
              data-testid="detail-add-wordbook-cta"
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-amber-300/90 bg-amber-50/70 px-3.5 py-2.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-50 dark:border-amber-700/80 dark:bg-amber-950/40 dark:text-amber-200"
            >
              <Bookmark className="h-4 w-4 shrink-0" />
              <span>加入生词本（加入后可在生词本复习二次打标）</span>
            </button>
          )}

          {/* Complete 9 Standard Attributes */}
          <WordAttributesCard
            word={word}
            preferredAccent={preferredAccent}
            showPhonetics={showPhonetics}
            showPronunciation
            showPosOverview={false}
            onNavigateSettings={onNavigateSettings}
          />

          {/* Quick Jump to Chapter Story */}
          {onOpenChapterStory && (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenChapterStory(word.chapter, 'chapter_story');
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3.5 text-xs font-semibold text-[var(--brand-ink)] hover:border-[var(--brand-primary)]"
              >
                <BookOpen className="h-3.5 w-3.5" />
                去第 {word.chapter} 章用法故事
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
