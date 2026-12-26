import { useEffect, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Calendar,
  Pencil,
  Sparkles,
  X,
} from 'lucide-react';
import { recordWordReview } from '../../core/srs';
import { db } from '../../db';
import {
  TOPIC_LABELS,
  type AccentType,
  type ReviewRating,
  type WordEntry,
} from '../../types';
import { WordAiPanel } from '../ai/WordAiPanel';
import { DualAudioButtons } from './AudioButton';
import { BookStatusBadge, PosBadge, UsagePatternPill } from './PosBadge';

export interface WordDetailSheetProps {
  word: WordEntry | null;
  preferredAccent: AccentType;
  showPhonetics?: boolean;
  onClose: () => void;
  onEdit?: (word: WordEntry) => void;
  onOpenChapterStory?: (chapter: number) => void;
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

  const handleToggleBookmark = async () => {
    await db.words.update(word.id, {
      inWordbook: !word.inWordbook,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleRate = async (rating: ReviewRating) => {
    if (word.bookStatus === rating) {
      return;
    }
    setUpdatingRating(rating);
    try {
      await recordWordReview(word.id, rating);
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
              {word.isHighFreq && (
                <span className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                  高频
                </span>
              )}
              <BookStatusBadge status={word.bookStatus} />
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
              onClick={handleToggleBookmark}
              aria-label={word.inWordbook ? '移出单词本' : '加入单词本'}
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
                aria-label="编辑词条与词性"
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
          {/* Dual Audio */}
          <DualAudioButtons
            word={word.word}
            phonetics={word.phonetics}
            preferredAccent={preferredAccent}
            showPhonetics={showPhonetics}
          />

          {/* Quick Status Re-tag & SRS info */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
              <span className="inline-flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5" />
                {word.bookStatus === 'new' ? '未开始学习' : `下次复习：${word.srs.dueDate}`}
              </span>
              <span>
                {word.bookStatus === 'new'
                  ? '尚未复习'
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
                    onClick={() => handleRate(item.rating)}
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

          {/* POS Meanings */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              词性与精准用法
            </h3>
            {word.posMeanings.map((item, idx) => (
              <div
                key={`${item.pos}-${idx}`}
                className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] p-3.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <PosBadge pos={item.pos} showHint />
                  {item.pattern && (
                    <UsagePatternPill pos={item.pos} pattern={item.pattern} />
                  )}
                </div>
                <p className="text-sm font-medium leading-relaxed text-[var(--ink-primary)]">
                  {item.meaning}
                </p>
                {item.englishDef && (
                  <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
                    {item.englishDef}
                  </p>
                )}
                {item.collocations && item.collocations.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {item.collocations.map((col, cIdx) => (
                      <span
                        key={cIdx}
                        className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 py-0.5 text-xs text-[var(--ink-secondary)]"
                      >
                        {col}
                      </span>
                    ))}
                  </div>
                )}
                {item.example && (
                  <p className="border-l-2 border-[var(--brand-primary)]/40 pl-2.5 text-xs italic leading-relaxed text-[var(--ink-secondary)]">
                    {item.example}
                  </p>
                )}
              </div>
            ))}
          </div>

          {word.notes && (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 p-3 text-xs leading-relaxed text-[var(--ink-secondary)]">
              <span className="font-semibold text-[var(--ink-primary)]">个人笔记：</span>
              {word.notes}
            </div>
          )}

          {/* AI Analysis & Paraphrase Panel */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                <Sparkles className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                AI 深度解析与 Band 7–8+ 平替
              </h3>
              {onOpenChapterStory && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenChapterStory(word.chapter);
                  }}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-soft)]"
                >
                  <BookOpen className="h-3.5 w-3.5" />
                  第 {word.chapter} 章故事
                </button>
              )}
            </div>
            <WordAiPanel word={word} onNavigateSettings={onNavigateSettings} />
          </div>
        </div>
      </div>
    </div>
  );
}
