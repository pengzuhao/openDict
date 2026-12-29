import { useDeferredValue, useMemo, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  Newspaper,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { AudioButton } from '../components/word/AudioButton';
import {
  BookStatusBadge,
  FrequencyBadge,
  PosBadge,
  UsagePatternPill,
} from '../components/word/PosBadge';
import { WordDetailSheet } from '../components/word/WordDetailSheet';
import { WordEditorModal } from '../components/word/WordEditorModal';
import { buildChapterSummaries } from '../core/srs';
import {
  ALL_IELTS_TOPICS,
  TOPIC_LABELS,
  type AppSettings,
  type IeltsTopic,
  type PosTag,
  type StoryMode,
  type WordEntry,
  type WordFrequency,
} from '../types';

export interface ChaptersPageProps {
  words: WordEntry[];
  settings: AppSettings;
  onStartChapterStudy: (chapter: number) => void;
  onOpenChapterStory: (chapter: number, mode?: StoryMode) => void;
  onNavigateSettings: () => void;
}

const PRIMARY_POS_FILTERS: Array<{ value: PosTag | 'all'; label: string }> = [
  { value: 'all', label: '全部词性' },
  { value: 'vt.', label: 'vt.' },
  { value: 'vi.', label: 'vi.' },
  { value: 'n.', label: 'n.' },
  { value: 'adj.', label: 'adj.' },
  { value: 'adv.', label: 'adv.' },
  { value: 'prep.', label: 'prep.' },
  { value: 'v.', label: 'v.' },
  { value: 'phrase', label: 'phrase' },
];

const FREQUENCY_FILTERS: Array<{ value: WordFrequency | 'all'; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'high', label: '高' },
  { value: 'medium', label: '中' },
  { value: 'low', label: '低' },
];

const PAGE_BATCH_SIZE = 60;

export function ChaptersPage({
  words,
  settings,
  onStartChapterStudy,
  onOpenChapterStory,
  onNavigateSettings,
}: ChaptersPageProps) {
  const [selectedChapter, setSelectedChapter] = useState<number | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [posFilter, setPosFilter] = useState<PosTag | 'all'>('all');
  const [freqFilter, setFreqFilter] = useState<WordFrequency | 'all'>('all');
  const [topicFilter, setTopicFilter] = useState<IeltsTopic | 'all'>('all');
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(PAGE_BATCH_SIZE);

  const deferredSearchQuery = useDeferredValue(searchQuery);

  const [detailWordId, setDetailWordId] = useState<string | null>(null);
  const [editorState, setEditorState] = useState<{
    open: boolean;
    word: WordEntry | null;
  }>({ open: false, word: null });

  const chapterSummaries = useMemo(() => buildChapterSummaries(words), [words]);

  const detailWord = useMemo(
    () => (detailWordId ? words.find((w) => w.id === detailWordId) ?? null : null),
    [words, detailWordId],
  );

  const filteredWords = useMemo(() => {
    const query = deferredSearchQuery.trim().toLowerCase();
    return words
      .filter((w) => {
        if (selectedChapter !== 'all' && w.chapter !== selectedChapter) return false;
        if (posFilter !== 'all' && !w.pos.includes(posFilter)) return false;
        if (freqFilter !== 'all' && w.frequency !== freqFilter) return false;
        if (topicFilter !== 'all' && !w.topics.includes(topicFilter)) return false;
        if (query) {
          const hitWord = w.word.toLowerCase().includes(query);
          const hitLetter = w.letterStructure?.toLowerCase().includes(query) ?? false;
          const hitMeaning = w.posMeanings.some(
            (m) =>
              m.meaning.toLowerCase().includes(query) ||
              (m.pattern?.toLowerCase().includes(query) ?? false) ||
              (m.englishDef?.toLowerCase().includes(query) ?? false),
          );
          if (!hitWord && !hitLetter && !hitMeaning) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (a.chapter !== b.chapter) return a.chapter - b.chapter;
        if (a.orderInChapter !== b.orderInChapter) {
          return a.orderInChapter - b.orderInChapter;
        }
        return a.word.localeCompare(b.word);
      });
  }, [words, selectedChapter, posFilter, freqFilter, topicFilter, deferredSearchQuery]);

  const displayedWords = filteredWords.slice(0, visibleLimit);
  const hasMore = filteredWords.length > visibleLimit;

  const activeAdvancedFilterCount =
    (posFilter !== 'all' ? 1 : 0) + (topicFilter !== 'all' ? 1 : 0);

  const hasActiveFilters =
    selectedChapter !== 'all' ||
    posFilter !== 'all' ||
    freqFilter !== 'all' ||
    topicFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const resetFilters = () => {
    setSelectedChapter('all');
    setPosFilter('all');
    setFreqFilter('all');
    setTopicFilter('all');
    setSearchQuery('');
    setVisibleLimit(PAGE_BATCH_SIZE);
  };

  return (
    <div className="space-y-3.5" data-testid="chapters-page">
      {/* Horizontal Scrollable 20-Word Chapter Cards */}
      <section className="min-w-0">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            章节词库（每章 20 词 · 共 {chapterSummaries.length} 章 · {words.length} 词）
          </h2>
          {selectedChapter !== 'all' && (
            <button
              type="button"
              onClick={() => {
                setSelectedChapter('all');
                setVisibleLimit(PAGE_BATCH_SIZE);
              }}
              className="text-xs font-semibold text-[var(--brand-ink)] hover:underline"
            >
              查看全部章节
            </button>
          )}
        </div>

        <div
          className="no-scrollbar flex gap-2.5 overflow-x-auto pb-1"
          data-testid="chapter-cards-strip"
        >
          {/* All Chapters Summary Card */}
          <button
            type="button"
            onClick={() => {
              setSelectedChapter('all');
              setVisibleLimit(PAGE_BATCH_SIZE);
            }}
            data-testid="chapter-card-all"
            className={`flex w-[144px] shrink-0 flex-col justify-between rounded-2xl border p-3 text-left transition-colors ${
              selectedChapter === 'all'
                ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)]/70'
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]'
            }`}
          >
            <div>
              <span className="text-[11px] font-semibold text-[var(--ink-muted)]">全词库</span>
              <p className="mt-0.5 text-sm font-bold text-[var(--ink-primary)]">全部章节</p>
            </div>
            <div className="mt-3 flex items-baseline justify-between text-xs text-[var(--ink-secondary)]">
              <span>{words.length} 词</span>
              <span>{chapterSummaries.length} 章</span>
            </div>
          </button>

          {/* Individual 20-Word Chapter Cards */}
          {chapterSummaries.map((ch) => {
            const isSelected = selectedChapter === ch.chapter;
            const progressPct =
              ch.total > 0 ? Math.round((ch.learnedCount / ch.total) * 100) : 0;
            const statusMeta = ch.isCompleted
              ? {
                  label: '已完成',
                  cls: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
                }
              : ch.learnedCount > 0
                ? {
                    label: '学习中',
                    cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
                  }
                : {
                    label: '未开始',
                    cls: 'bg-[var(--bg-subtle)] text-[var(--ink-muted)] border-[var(--border-hairline)]',
                  };

            return (
              <div
                key={ch.chapter}
                data-testid={`chapter-card-${ch.chapter}`}
                onClick={() => {
                  setSelectedChapter(isSelected ? 'all' : ch.chapter);
                  setVisibleLimit(PAGE_BATCH_SIZE);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedChapter(isSelected ? 'all' : ch.chapter);
                    setVisibleLimit(PAGE_BATCH_SIZE);
                  }
                }}
                className={`flex w-[288px] shrink-0 cursor-pointer flex-col justify-between rounded-2xl border p-3 transition-colors ${
                  isSelected
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)]/55'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-card)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-[var(--brand-ink)]">
                      第 {ch.chapter} 章
                    </span>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${statusMeta.cls}`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-sm font-semibold text-[var(--ink-primary)]">
                    {ch.title}
                  </p>
                  <div className="mt-2 flex items-center gap-2">
                    <div className="h-1.5 min-w-[60px] flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      <div
                        className="h-full rounded-full bg-[var(--brand-primary)]"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                    <span className="shrink-0 whitespace-nowrap font-mono text-[11px] font-medium text-[var(--ink-secondary)]">
                      已学 {ch.learnedCount}/{ch.total}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--ink-muted)]">
                    <span className="whitespace-nowrap">生词本 {ch.wordbookCount}</span>
                    <span className="whitespace-nowrap">高频 {ch.highFreqCount}</span>
                  </div>
                </div>

                {/* Quick Actions: 2 clean rows so labels never wrap or clip on 390×844 */}
                <div className="mt-2.5 space-y-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onStartChapterStudy(ch.chapter);
                    }}
                    data-testid={`btn-start-chapter-${ch.chapter}`}
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[var(--brand-primary)] px-3 text-xs font-semibold text-white hover:bg-[var(--brand-hover)]"
                  >
                    <Play className="h-3.5 w-3.5 shrink-0" />
                    <span>开始学习</span>
                  </button>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenChapterStory(ch.chapter, 'chapter_story');
                      }}
                      data-testid={`btn-story-chapter-${ch.chapter}`}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[11px] font-medium text-[var(--ink-primary)] hover:border-[var(--brand-primary)]"
                    >
                      <BookOpen className="h-3.5 w-3.5 shrink-0" />
                      <span>用法故事</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenChapterStory(ch.chapter, 'chapter_news');
                      }}
                      data-testid={`btn-news-chapter-${ch.chapter}`}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 text-[11px] font-medium text-[var(--ink-primary)] hover:border-[var(--brand-primary)]"
                    >
                      <Newspaper className="h-3.5 w-3.5 shrink-0" />
                      <span>热点故事</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Slim Mobile Filter Bar + Expandable POS/Topic Drawer */}
      <section className="space-y-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3 shadow-xs">
        {/* Row 1: Search + Manual Add */}
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--ink-muted)]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleLimit(PAGE_BATCH_SIZE);
              }}
              placeholder="搜索单词、释义或词性"
              data-testid="chapters-search-input"
              className="min-h-[44px] w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] pr-9 pl-9 text-sm text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="清空搜索"
                className="absolute top-1/2 right-1 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--ink-muted)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setEditorState({ open: true, word: null })}
            data-testid="btn-add-word"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-[var(--brand-primary)] px-3.5 text-xs font-semibold text-white hover:bg-[var(--brand-hover)]"
          >
            <Plus className="h-4 w-4" />
            <span>新增</span>
          </button>
        </div>

        {/* Row 2: Compact Frequency Bar + Collapsible POS/Topic Drawer Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="flex min-w-0 flex-wrap items-center gap-1"
            data-testid="freq-filter-bar"
          >
            <span className="mr-0.5 shrink-0 text-[11px] font-medium text-[var(--ink-muted)]">
              词频
            </span>
            {FREQUENCY_FILTERS.map((item) => {
              const active = freqFilter === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => {
                    setFreqFilter(item.value);
                    setVisibleLimit(PAGE_BATCH_SIZE);
                  }}
                  aria-pressed={active}
                  data-testid={`filter-freq-${item.value}`}
                  className={`min-h-[40px] min-w-[44px] shrink-0 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setFiltersExpanded((prev) => !prev)}
            aria-expanded={filtersExpanded}
            data-testid="btn-toggle-filters"
            className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 text-xs font-semibold transition-colors ${
              filtersExpanded || activeAdvancedFilterCount > 0
                ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
            <span>筛选</span>
            {activeAdvancedFilterCount > 0 && (
              <span
                data-testid="active-filter-count"
                className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--brand-primary)] px-1 font-mono text-[10px] font-bold text-white"
              >
                {activeAdvancedFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Expandable POS + Topic Filter Drawer */}
        {filtersExpanded && (
          <div
            className="space-y-2.5 border-t border-[var(--border-hairline)] pt-2.5"
            data-testid="chapters-filter-drawer"
          >
            <div className="space-y-1.5">
              <span className="block text-[11px] font-semibold text-[var(--ink-muted)]">
                词性筛选
              </span>
              <div
                className="no-scrollbar flex flex-wrap gap-1.5"
                data-testid="pos-filter-bar"
              >
                {PRIMARY_POS_FILTERS.map((item) => {
                  const active = posFilter === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => {
                        setPosFilter(item.value);
                        setVisibleLimit(PAGE_BATCH_SIZE);
                      }}
                      aria-pressed={active}
                      data-testid={`pos-filter-${item.value.replace('.', '')}`}
                      className={`min-h-[40px] shrink-0 rounded-xl border px-3 font-mono text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="chapters-topic-select"
                className="shrink-0 text-[11px] font-semibold text-[var(--ink-muted)]"
              >
                雅思场景
              </label>
              <select
                id="chapters-topic-select"
                aria-label="按雅思场景筛选"
                value={topicFilter}
                onChange={(e) => {
                  setTopicFilter(e.target.value as IeltsTopic | 'all');
                  setVisibleLimit(PAGE_BATCH_SIZE);
                }}
                data-testid="filter-topic"
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-[13px] font-medium text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none sm:max-w-[200px]"
              >
                <option value="all">全部场景</option>
                {ALL_IELTS_TOPICS.map((topic) => (
                  <option key={topic} value={topic}>
                    {TOPIC_LABELS[topic]}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Compact Active Summary + Result Count */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span data-testid="chapters-result-count">共 {filteredWords.length} 词</span>
            {!filtersExpanded && posFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setPosFilter('all')}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--brand-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--brand-ink)]"
              >
                {posFilter}
                <X className="h-3 w-3" />
              </button>
            )}
            {!filtersExpanded && topicFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setTopicFilter('all')}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--brand-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--brand-ink)]"
              >
                {TOPIC_LABELS[topicFilter]}
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="font-semibold text-[var(--brand-ink)] hover:underline"
            >
              重置筛选
            </button>
          )}
        </div>
      </section>

      {/* Word List */}
      {displayedWords.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-10 text-center">
          <p className="text-sm font-medium text-[var(--ink-primary)]">
            没有符合当前筛选条件的词条
          </p>
          <p className="mt-1 text-xs text-[var(--ink-muted)]">
            可以清空关键词或放宽词性、词频与场景筛选条件
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="mt-4 min-h-[44px] rounded-xl border border-[var(--border-strong)] px-4 text-xs font-semibold text-[var(--ink-primary)]"
            >
              清空全部筛选
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2" data-testid="chapters-word-list">
          {displayedWords.map((word) => {
            const firstMeaning = word.posMeanings[0];
            const highlightedPattern = word.posMeanings.find(
              (m) => (m.pos === 'vi.' || m.pos === 'vt.') && m.pattern,
            );
            const learned =
              Boolean(word.learnedInChapter) || (word.inWordbook && word.bookStatus !== 'new');

            return (
              <div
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
                data-testid={`word-row-${word.id}`}
                className="flex cursor-pointer items-center justify-between gap-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 py-3 transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-oxford text-base font-bold text-[var(--ink-primary)]">
                      {word.word}
                    </span>
                    <FrequencyBadge frequency={word.frequency} size="xs" />
                    {word.inWordbook ? (
                      <>
                        <span className="inline-flex items-center gap-0.5 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                          <Bookmark className="h-2.5 w-2.5" />
                          生词本
                        </span>
                        {word.bookStatus !== 'new' && (
                          <BookStatusBadge status={word.bookStatus} inWordbook />
                        )}
                      </>
                    ) : learned ? (
                      <span className="inline-flex items-center gap-0.5 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                        <CheckCircle2 className="h-2.5 w-2.5" />
                        已学
                      </span>
                    ) : null}
                    <span className="font-mono text-[10px] text-[var(--ink-muted)]">
                      Ch.{word.chapter}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {word.pos.length > 0 ? (
                      word.pos.map((tag) => <PosBadge key={tag} pos={tag} size="xs" />)
                    ) : (
                      <span className="rounded border border-dashed border-amber-400 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">
                        待补全词性
                      </span>
                    )}
                    {highlightedPattern?.pattern && (
                      <UsagePatternPill
                        pos={highlightedPattern.pos}
                        pattern={highlightedPattern.pattern}
                        compact
                      />
                    )}
                  </div>

                  {firstMeaning && (
                    <p className="line-clamp-1 text-xs text-[var(--ink-secondary)]">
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
                    testId={`row-audio-${word.id}`}
                  />
                  <ChevronRight className="h-4 w-4 text-[var(--ink-muted)]" />
                </div>
              </div>
            );
          })}

          {hasMore && (
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + PAGE_BATCH_SIZE)}
              className="mt-1 min-h-[46px] w-full rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] text-xs font-semibold text-[var(--brand-ink)] hover:border-[var(--brand-primary)]"
            >
              加载更多词条（剩余 {filteredWords.length - visibleLimit} 词）
            </button>
          )}
        </div>
      )}

      {/* Detail Sheet */}
      <WordDetailSheet
        word={detailWord}
        preferredAccent={settings.accent}
        showPhonetics={settings.showPhonetics}
        onClose={() => setDetailWordId(null)}
        onEdit={(w) => {
          setDetailWordId(null);
          setEditorState({ open: true, word: w });
        }}
        onOpenChapterStory={onOpenChapterStory}
        onNavigateSettings={onNavigateSettings}
      />

      {/* Add / Edit Modal */}
      <WordEditorModal
        isOpen={editorState.open}
        initialWord={editorState.word}
        words={words}
        defaultChapter={typeof selectedChapter === 'number' ? selectedChapter : undefined}
        onClose={() => setEditorState({ open: false, word: null })}
      />
    </div>
  );
}
