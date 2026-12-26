import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Bookmark,
  Play,
  Trash2,
} from 'lucide-react';
import { AudioButton } from '../components/word/AudioButton';
import {
  PosBadge,
  UsagePatternPill,
} from '../components/word/PosBadge';
import { WordDetailSheet } from '../components/word/WordDetailSheet';
import { WordEditorModal } from '../components/word/WordEditorModal';
import { recordWordReview } from '../core/srs';
import { db } from '../db';
import type { AppSettings, ReviewRating, WordEntry } from '../types';

export type WordbookFilter = 'all' | 'forgot' | 'fuzzy' | 'known' | 'stubborn';

export interface WordbookPageProps {
  words: WordEntry[];
  settings: AppSettings;
  onStartWordbookSprint: (wordIds: string[], label: string) => void;
  onGoTodayStudy: () => void;
  onOpenChapterStory: (chapter: number) => void;
  onNavigateSettings: () => void;
}

export function WordbookPage({
  words,
  settings,
  onStartWordbookSprint,
  onGoTodayStudy,
  onOpenChapterStory,
  onNavigateSettings,
}: WordbookPageProps) {
  const [filter, setFilter] = useState<WordbookFilter>('all');
  const [detailWordId, setDetailWordId] = useState<string | null>(null);
  const [editingWord, setEditingWord] = useState<WordEntry | null>(null);

  const wordbookWords = useMemo(
    () => words.filter((w) => w.inWordbook),
    [words],
  );

  const counts = useMemo(() => {
    let forgot = 0;
    let fuzzy = 0;
    let known = 0;
    let stubborn = 0;
    for (const w of wordbookWords) {
      if (w.bookStatus === 'forgot') forgot += 1;
      else if (w.bookStatus === 'fuzzy') fuzzy += 1;
      else if (w.bookStatus === 'known') known += 1;
      if (w.srs.lapses >= 2) stubborn += 1;
    }
    return {
      all: wordbookWords.length,
      forgot,
      fuzzy,
      known,
      stubborn,
    };
  }, [wordbookWords]);

  const filteredWords = useMemo(() => {
    const list = wordbookWords.filter((w) => {
      if (filter === 'forgot') return w.bookStatus === 'forgot';
      if (filter === 'fuzzy') return w.bookStatus === 'fuzzy';
      if (filter === 'known') return w.bookStatus === 'known';
      if (filter === 'stubborn') return w.srs.lapses >= 2;
      return true;
    });

    const statusOrder: Record<WordEntry['bookStatus'], number> = {
      forgot: 0,
      fuzzy: 1,
      new: 2,
      known: 3,
    };

    return list.sort((a, b) => {
      const sDiff = statusOrder[a.bookStatus] - statusOrder[b.bookStatus];
      if (sDiff !== 0) return sDiff;
      if (a.srs.lapses !== b.srs.lapses) return b.srs.lapses - a.srs.lapses;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
  }, [wordbookWords, filter]);

  const detailWord = useMemo(
    () => (detailWordId ? words.find((w) => w.id === detailWordId) ?? null : null),
    [words, detailWordId],
  );

  const handleInlineRate = async (
    e: React.MouseEvent,
    word: WordEntry,
    rating: ReviewRating,
  ) => {
    e.stopPropagation();
    if (word.bookStatus === rating) {
      return;
    }
    await recordWordReview(word.id, rating);
  };

  const handleRemoveFromWordbook = async (e: React.MouseEvent, wordId: string) => {
    e.stopPropagation();
    await db.words.update(wordId, {
      inWordbook: false,
      updatedAt: new Date().toISOString(),
    });
  };

  const handleSprintClick = () => {
    const targetList =
      filteredWords.length > 0
        ? filteredWords
        : wordbookWords.filter((w) => w.bookStatus === 'forgot' || w.bookStatus === 'fuzzy');
    if (targetList.length === 0) return;

    const labelMap: Record<WordbookFilter, string> = {
      all: '单词本速刷',
      forgot: '忘记词攻坚',
      fuzzy: '模糊词巩固',
      known: '已认识复核',
      stubborn: '顽固词攻坚',
    };
    onStartWordbookSprint(
      targetList.map((w) => w.id),
      labelMap[filter],
    );
  };

  const filterTabs: Array<{ id: WordbookFilter; label: string; count: number }> = [
    { id: 'all', label: '全部', count: counts.all },
    { id: 'forgot', label: '忘记', count: counts.forgot },
    { id: 'fuzzy', label: '模糊', count: counts.fuzzy },
    { id: 'known', label: '认识', count: counts.known },
    { id: 'stubborn', label: '高频遗忘', count: counts.stubborn },
  ];

  return (
    <div className="space-y-3.5" data-testid="wordbook-page">
      {/* Top Action Strip */}
      <section className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-3 shadow-xs">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--ink-primary)]">
            单词本共 {counts.all} 词
          </p>
          <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
            待攻克 {counts.forgot + counts.fuzzy} 词 · 顽固词 {counts.stubborn} 词
          </p>
        </div>

        <button
          type="button"
          disabled={filteredWords.length === 0}
          onClick={handleSprintClick}
          data-testid="btn-wordbook-sprint"
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-4 text-xs font-semibold text-white hover:bg-[var(--brand-hover)] disabled:opacity-45"
        >
          <Play className="h-3.5 w-3.5" />
          开始单词本速刷
        </button>
      </section>

      {/* Filter Pills */}
      <div
        className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5"
        data-testid="wordbook-filter-bar"
      >
        {filterTabs.map((tab) => {
          const active = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              aria-pressed={active}
              data-testid={`wordbook-filter-${tab.id}`}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                active
                  ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] ${
                  active
                    ? 'bg-white/20 text-white'
                    : 'bg-[var(--bg-subtle)] text-[var(--ink-muted)]'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Empty State or List */}
      {wordbookWords.length === 0 ? (
        <section
          className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-10 text-center shadow-xs"
          data-testid="wordbook-empty-state"
        >
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--bg-subtle)] text-[var(--ink-secondary)]">
            <Bookmark className="h-5 w-5" />
          </div>
          <h2 className="text-base font-semibold text-[var(--ink-primary)]">
            单词本暂时为空
          </h2>
          <p className="mx-auto mt-1.5 max-w-xs text-xs leading-relaxed text-[var(--ink-muted)]">
            在「今日背词」或「故事自测」中标为「忘记 / 模糊」，或点击收藏图标的生词都会自动汇总到这里，方便考前集中二刷。
          </p>
          <button
            type="button"
            onClick={onGoTodayStudy}
            data-testid="btn-wordbook-go-today"
            className="mt-5 inline-flex min-h-[46px] items-center gap-1.5 rounded-xl bg-[var(--brand-primary)] px-5 text-sm font-semibold text-white hover:bg-[var(--brand-hover)]"
          >
            <span>去今日背词</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </section>
      ) : filteredWords.length === 0 ? (
        <section className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-5 py-8 text-center">
          <p className="text-sm font-medium text-[var(--ink-primary)]">
            该分类下暂无词条
          </p>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className="mt-3 min-h-[44px] rounded-xl border border-[var(--border-strong)] px-4 text-xs font-semibold text-[var(--ink-primary)]"
          >
            查看全部单词本 ({counts.all})
          </button>
        </section>
      ) : (
        <div className="space-y-2.5" data-testid="wordbook-list">
          {filteredWords.map((word) => {
            const firstMeaning = word.posMeanings[0];
            const patternItem = word.posMeanings.find(
              (m) => (m.pos === 'vi.' || m.pos === 'vt.') && m.pattern,
            );

            return (
              <article
                key={word.id}
                role="button"
                tabIndex={0}
                onClick={() => setDetailWordId(word.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setDetailWordId(word.id);
                  }
                }}
                data-testid={`wordbook-item-${word.id}`}
                className="space-y-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="font-oxford text-lg font-bold text-[var(--ink-primary)]">
                        {word.word}
                      </h3>
                      {word.isHighFreq && (
                        <span className="rounded border border-amber-300 bg-amber-50 px-1 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                          高频
                        </span>
                      )}
                      {word.srs.lapses >= 2 && (
                        <span className="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                          <AlertTriangle className="h-3 w-3" />
                          遗忘 {word.srs.lapses} 次
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {word.pos.map((tag) => (
                        <PosBadge key={tag} pos={tag} size="xs" />
                      ))}
                      {patternItem?.pattern && (
                        <UsagePatternPill
                          pos={patternItem.pos}
                          pattern={patternItem.pattern}
                          compact
                        />
                      )}
                    </div>

                    {firstMeaning && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-[var(--ink-secondary)]">
                        {firstMeaning.meaning}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <AudioButton
                      word={word.word}
                      accent={settings.accent}
                      showPhonetic={false}
                      size="sm"
                      stopPropagation
                      testId={`wordbook-audio-${word.id}`}
                    />
                    <button
                      type="button"
                      onClick={(e) => void handleRemoveFromWordbook(e, word.id)}
                      aria-label={`将 ${word.word} 移出单词本`}
                      title="移出单词本"
                      className="flex h-10 w-10 items-center justify-center rounded-xl text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)] hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Direct Inline Status Re-tagging */}
                <div className="grid grid-cols-3 gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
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
                  ).map((btn) => {
                    const isCurrent = word.bookStatus === btn.rating;
                    return (
                      <button
                        key={btn.rating}
                        type="button"
                        aria-pressed={isCurrent}
                        onClick={(e) => void handleInlineRate(e, word, btn.rating)}
                        data-testid={`wordbook-retag-${word.id}-${btn.rating}`}
                        className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors ${
                          isCurrent
                            ? btn.activeClass
                            : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        {btn.label}
                      </button>
                    );
                  })}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <WordDetailSheet
        word={detailWord}
        preferredAccent={settings.accent}
        showPhonetics={settings.showPhonetics}
        onClose={() => setDetailWordId(null)}
        onEdit={(w) => {
          setDetailWordId(null);
          setEditingWord(w);
        }}
        onOpenChapterStory={onOpenChapterStory}
        onNavigateSettings={onNavigateSettings}
      />

      <WordEditorModal
        isOpen={editingWord !== null}
        initialWord={editingWord}
        onClose={() => setEditingWord(null)}
      />
    </div>
  );
}
