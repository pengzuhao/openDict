import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Layers,
  Newspaper,
  Package,
  Play,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { PackManagerDrawer } from '../components/chapters/PackManagerDrawer';
import { AudioButton } from '../components/word/AudioButton';
import {
  BookStatusBadge,
  FrequencyBadge,
  PosBadge,
  UsagePatternPill,
} from '../components/word/PosBadge';
import { WordDetailSheet } from '../components/word/WordDetailSheet';
import { WordEditorModal } from '../components/word/WordEditorModal';
import { DEFAULT_PACK_ID } from '../core/packManager';
import { buildChapterSummaries, toggleChopWord } from '../core/srs';
import {
  ALL_EXAM_SKILLS,
  ALL_IELTS_TOPICS,
  EXAM_SKILL_LABELS,
  TOPIC_LABELS,
  type ActivePackScope,
  type AppSettings,
  type ChapterSummary,
  type ExamSkill,
  type IeltsTopic,
  type InstalledPackRecord,
  type PackId,
  type PosTag,
  type StoryMode,
  type VocabPackManifestEntry,
  type VocabPacksManifest,
  type WordEntry,
  type WordFrequency,
} from '../types';

export interface ChaptersPageProps {
  words: WordEntry[];
  settings: AppSettings;
  manifest?: VocabPacksManifest | null;
  manifestLoading?: boolean;
  manifestError?: string | null;
  installedPacks?: InstalledPackRecord[];
  activePackId?: ActivePackScope;
  onChangeActivePack?: (packId: ActivePackScope) => void;
  onRefreshPacks?: () => Promise<void> | void;
  onStartChapterStudy: (chapter: number, packId?: PackId | 'custom') => void;
  onOpenChapterStory: (
    chapter: number,
    mode?: StoryMode,
    packId?: PackId | 'custom',
  ) => void;
  onNavigateSettings: () => void;
}

type ChaptersSegment = 'directory' | 'words';
type ChapterStatusFilter = 'all' | 'in_progress' | 'new' | 'done';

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
const BUCKET_SIZE = 20;

const PACK_SHORT_LABELS: Record<string, string> = {
  'ielts-core': '雅思核心',
  'ielts-listening-scenarios': '听力专项',
  'ielts-writing-speaking': '写口专项',
  'ielts-foundation-cet': '四六级底座',
  'ielts-academic-75': '学术7.5+',
  custom: '自定义词',
  all: '全部已装',
};

const SKILL_PILL_ACTIVE_CLASSES: Record<ExamSkill | 'all', string> = {
  all: 'border-[var(--brand-primary)] bg-[var(--brand-primary)] text-white',
  listening:
    'border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-700 dark:bg-sky-950/70 dark:text-sky-200',
  reading:
    'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-700 dark:bg-blue-950/70 dark:text-blue-200',
  writing:
    'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/70 dark:text-amber-200',
  speaking:
    'border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-200',
};

const SKILL_BADGE_CLASSES: Record<ExamSkill, string> = {
  listening:
    'border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-800/70 dark:bg-sky-950/60 dark:text-sky-300',
  reading:
    'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800/70 dark:bg-blue-950/60 dark:text-blue-300',
  writing:
    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300',
  speaking:
    'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300',
};

function getPackShortLabel(packId?: string): string {
  if (!packId) return PACK_SHORT_LABELS[DEFAULT_PACK_ID];
  return PACK_SHORT_LABELS[packId] ?? packId;
}

function getBucketRange(chapter: number): { key: string; start: number; end: number } {
  const start = Math.floor((Math.max(1, chapter) - 1) / BUCKET_SIZE) * BUCKET_SIZE + 1;
  const end = start + BUCKET_SIZE - 1;
  return { key: `${start}-${end}`, start, end };
}

function wordMatchesSkill(word: WordEntry, skill: ExamSkill): boolean {
  return Array.isArray(word.examSkills) && word.examSkills.includes(skill);
}

interface ChapterBucket {
  key: string;
  packId?: PackId | 'custom';
  start: number;
  end: number;
  chapters: ChapterSummary[];
  learnedTotal: number;
  wordTotal: number;
}

export function ChaptersPage({
  words,
  settings,
  manifest = null,
  manifestLoading = false,
  manifestError = null,
  installedPacks = [],
  activePackId,
  onChangeActivePack,
  onRefreshPacks,
  onStartChapterStudy,
  onOpenChapterStory,
  onNavigateSettings,
}: ChaptersPageProps) {
  const effectiveActivePackId: ActivePackScope =
    activePackId ?? settings.activePackId ?? DEFAULT_PACK_ID;

  const [segment, setSegment] = useState<ChaptersSegment>('directory');
  const [skillFilter, setSkillFilter] = useState<ExamSkill | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<ChapterStatusFilter>('all');
  const [jumpInput, setJumpInput] = useState('');
  const [jumpError, setJumpError] = useState<string | null>(null);
  const [highlightedChapterKey, setHighlightedChapterKey] = useState<string | null>(null);
  const [expandedBuckets, setExpandedBuckets] = useState<Record<string, boolean>>({});
  const [drillChapter, setDrillChapter] = useState<{
    chapter: number;
    packId: PackId | 'custom';
  } | null>(null);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [packDrawerOpen, setPackDrawerOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const pendingScrollKeyRef = useRef<string | null>(null);

  // All Words segment filters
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

  const allWordIds = useMemo(() => new Set(words.map((w) => w.id)), [words]);

  // Reset drill-down when switching active pack
  useEffect(() => {
    setDrillChapter(null);
    setHighlightedChapterKey(null);
    setVisibleLimit(PAGE_BATCH_SIZE);
  }, [effectiveActivePackId]);

  // Close pack switcher dropdown on outside click or Escape
  useEffect(() => {
    if (!switcherOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(event.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSwitcherOpen(false);
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [switcherOpen]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const manifestEntryByPackId = useMemo(() => {
    const map = new Map<PackId, VocabPackManifestEntry>();
    if (manifest?.packs) {
      for (const entry of manifest.packs) {
        map.set(entry.packId, entry);
      }
    }
    return map;
  }, [manifest]);

  const installedPackRecordsById = useMemo(() => {
    const map = new Map<PackId, InstalledPackRecord>();
    for (const rec of installedPacks) {
      map.set(rec.packId, rec);
    }
    return map;
  }, [installedPacks]);

  const missingFromSyncCount = useMemo(
    () => installedPacks.filter((p) => p.status === 'missing_from_sync').length,
    [installedPacks],
  );

  const selectableInstalledPacks = useMemo(() => {
    if (manifest?.packs && manifest.packs.length > 0) {
      return manifest.packs.filter((p) => {
        if (p.builtIn || p.packId === DEFAULT_PACK_ID) return true;
        const rec = installedPackRecordsById.get(p.packId);
        return rec?.status === 'installed' || rec?.status === 'bundled';
      });
    }
    // Fallback before manifest finishes loading
    return installedPacks
      .filter((r) => r.status === 'installed' || r.status === 'bundled' || r.status === 'hydrating')
      .map((r) => ({
        packId: r.packId,
        name: getPackShortLabel(r.packId),
        chapterCount: 0,
        uniqueNewWords: r.totalWords,
      }));
  }, [manifest, installedPacks, installedPackRecordsById]);

  const customWordsCount = useMemo(
    () => words.filter((w) => w.packId === 'custom').length,
    [words],
  );

  const installedPackCount = Math.max(1, selectableInstalledPacks.length);

  // Scoped words for active pack (undefined packId defaults to 'ielts-core')
  const normalizedWords = useMemo(() => {
    if (effectiveActivePackId === 'all') return words;
    return words.filter((w) => (w.packId ?? DEFAULT_PACK_ID) === effectiveActivePackId);
  }, [words, effectiveActivePackId]);

  const chapterSummaries = useMemo<ChapterSummary[]>(() => {
    if (effectiveActivePackId === 'all') {
      const base = buildChapterSummaries(words, { packId: 'all' });
      return base.map((summary) => {
        const pId = summary.packId;
        if (!pId || pId === 'custom') return summary;
        const meta = manifestEntryByPackId
          .get(pId)
          ?.chapters?.find((c) => c.chapter === summary.chapter);
        if (!meta) return summary;
        return {
          ...summary,
          title: meta.title?.trim() || summary.title,
          examBoard: summary.examBoard ?? meta.examBoard,
          examSceneTag: summary.examSceneTag ?? meta.examSceneTag,
          examSkills:
            summary.examSkills && summary.examSkills.length > 0
              ? summary.examSkills
              : meta.examSkills
                ? [...meta.examSkills]
                : undefined,
        };
      });
    }

    if (effectiveActivePackId === 'custom') {
      return buildChapterSummaries(normalizedWords, { packId: 'custom' }).map((s) => ({
        ...s,
        packId: 'custom',
        title: s.title || `自定义词 · 第 ${s.chapter} 章`,
      }));
    }

    const activeManifest = manifestEntryByPackId.get(effectiveActivePackId);
    return buildChapterSummaries(normalizedWords, {
      packId: effectiveActivePackId,
      chapterMeta: activeManifest?.chapters,
    });
  }, [words, normalizedWords, effectiveActivePackId, manifestEntryByPackId]);

  const filteredChapters = useMemo(() => {
    return chapterSummaries.filter((ch) => {
      if (skillFilter !== 'all') {
        if (!ch.examSkills || !ch.examSkills.includes(skillFilter)) {
          return false;
        }
      }
      if (statusFilter === 'done' && !ch.isCompleted) return false;
      if (statusFilter === 'in_progress' && (ch.isCompleted || ch.learnedCount === 0)) {
        return false;
      }
      if (statusFilter === 'new' && ch.learnedCount > 0) return false;
      return true;
    });
  }, [chapterSummaries, skillFilter, statusFilter]);

  const chapterBuckets = useMemo<ChapterBucket[]>(() => {
    const groups = new Map<string, ChapterBucket>();
    for (const ch of filteredChapters) {
      const range = getBucketRange(ch.chapter);
      const packId = ch.packId ?? (effectiveActivePackId === 'all' ? DEFAULT_PACK_ID : effectiveActivePackId);
      const key =
        effectiveActivePackId === 'all' ? `${packId}:${range.key}` : range.key;
      const existing = groups.get(key);
      if (existing) {
        existing.chapters.push(ch);
        existing.learnedTotal += ch.learnedCount;
        existing.wordTotal += ch.total;
      } else {
        groups.set(key, {
          key,
          packId,
          start: range.start,
          end: range.end,
          chapters: [ch],
          learnedTotal: ch.learnedCount,
          wordTotal: ch.total,
        });
      }
    }
    return Array.from(groups.values());
  }, [filteredChapters, effectiveActivePackId]);

  // Default expand first bucket if none manually toggled
  const isBucketExpanded = (bucketKey: string, idx: number): boolean => {
    if (bucketKey in expandedBuckets) return Boolean(expandedBuckets[bucketKey]);
    if (skillFilter !== 'all' || statusFilter !== 'all') {
      return idx < 2;
    }
    return idx === 0;
  };

  // Scroll jumped chapter row into view once bucket expands (double rAF + auto scroll avoids mid-animation drift)
  useEffect(() => {
    const key = pendingScrollKeyRef.current;
    if (!key) return;
    pendingScrollKeyRef.current = null;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        const el = document.querySelector(`[data-chapter-row-key="${key}"]`);
        if (el instanceof HTMLElement) {
          el.scrollIntoView({ behavior: 'auto', block: 'center' });
        }
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [expandedBuckets, filteredChapters]);

  const handleJumpChapter = (event: FormEvent) => {
    event.preventDefault();
    const raw = jumpInput.trim();
    const targetNum = Number.parseInt(raw, 10);
    const maxCh = chapterSummaries.reduce((m, c) => Math.max(m, c.chapter), 0);
    if (!raw || !Number.isFinite(targetNum) || targetNum <= 0 || targetNum > maxCh) {
      setJumpError(maxCh > 0 ? `请输入 1–${maxCh} 之间的章号` : '当前词库暂无章节');
      return;
    }

    // Look in currently filtered chapters first; if hidden by filter, relax filters
    let match = filteredChapters.find((c) => c.chapter === targetNum);
    if (!match) {
      match = chapterSummaries.find((c) => c.chapter === targetNum);
      if (!match) {
        setJumpError(`未找到第 ${targetNum} 章`);
        return;
      }
      setSkillFilter('all');
      setStatusFilter('all');
    }
    setJumpError(null);

    const packId =
      match.packId ??
      (effectiveActivePackId === 'all' ? DEFAULT_PACK_ID : effectiveActivePackId);
    const range = getBucketRange(match.chapter);
    const bucketKey =
      effectiveActivePackId === 'all' ? `${packId}:${range.key}` : range.key;
    const rowKey =
      effectiveActivePackId === 'all'
        ? `${packId}-${match.chapter}`
        : `${match.chapter}`;

    setDrillChapter(null);
    setExpandedBuckets((prev) => ({ ...prev, [bucketKey]: true }));
    setHighlightedChapterKey(rowKey);
    pendingScrollKeyRef.current = rowKey;

    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedChapterKey(null);
      highlightTimerRef.current = null;
    }, 2600);
  };

  // Inline drilled-down chapter details
  const drilledSummary = useMemo(() => {
    if (!drillChapter) return null;
    return (
      chapterSummaries.find(
        (c) =>
          c.chapter === drillChapter.chapter &&
          (c.packId ?? DEFAULT_PACK_ID) === drillChapter.packId,
      ) ?? null
    );
  }, [drillChapter, chapterSummaries]);

  const drilledWords = useMemo(() => {
    if (!drillChapter) return [];
    return words
      .filter(
        (w) =>
          w.chapter === drillChapter.chapter &&
          (w.packId ?? DEFAULT_PACK_ID) === drillChapter.packId,
      )
      .sort((a, b) => {
        if (a.orderInChapter !== b.orderInChapter) {
          return a.orderInChapter - b.orderInChapter;
        }
        return a.word.localeCompare(b.word);
      });
  }, [words, drillChapter]);

  const detailWord = useMemo(
    () => (detailWordId ? words.find((w) => w.id === detailWordId) ?? null : null),
    [words, detailWordId],
  );

  // All Words segment filtered list
  const filteredWords = useMemo(() => {
    const query = deferredSearchQuery.trim().toLowerCase();
    return normalizedWords
      .filter((w) => {
        if (skillFilter !== 'all' && !wordMatchesSkill(w, skillFilter)) return false;
        if (posFilter !== 'all' && !w.pos.includes(posFilter)) return false;
        if (freqFilter !== 'all' && w.frequency !== freqFilter) return false;
        if (topicFilter !== 'all' && !w.topics.includes(topicFilter)) return false;
        if (query) {
          const hitWord = w.word.toLowerCase().includes(query);
          const hitLetter = w.letterStructure?.toLowerCase().includes(query) ?? false;
          const hitScene = w.examSceneTag?.toLowerCase().includes(query) ?? false;
          const hitBoard = w.examBoard?.toLowerCase().includes(query) ?? false;
          const hitPos = w.pos.some((p) => p.toLowerCase().includes(query));
          const hitMeaning = w.posMeanings.some(
            (m) =>
              m.meaning.toLowerCase().includes(query) ||
              (m.pattern?.toLowerCase().includes(query) ?? false) ||
              (m.englishDef?.toLowerCase().includes(query) ?? false) ||
              (m.collocations?.some((c) => c.toLowerCase().includes(query)) ?? false),
          );
          const hitCollocation = w.collocations.some(
            (c) =>
              c.phrase.toLowerCase().includes(query) ||
              c.meaning.toLowerCase().includes(query),
          );
          if (
            !hitWord &&
            !hitLetter &&
            !hitScene &&
            !hitBoard &&
            !hitPos &&
            !hitMeaning &&
            !hitCollocation
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) => {
        if (effectiveActivePackId === 'all' && a.packId !== b.packId) {
          return String(a.packId ?? '').localeCompare(String(b.packId ?? ''));
        }
        if (a.chapter !== b.chapter) return a.chapter - b.chapter;
        if (a.orderInChapter !== b.orderInChapter) {
          return a.orderInChapter - b.orderInChapter;
        }
        return a.word.localeCompare(b.word);
      });
  }, [
    normalizedWords,
    skillFilter,
    posFilter,
    freqFilter,
    topicFilter,
    deferredSearchQuery,
    effectiveActivePackId,
  ]);

  const displayedWords = filteredWords.slice(0, visibleLimit);
  const hasMore = filteredWords.length > visibleLimit;

  const activeAdvancedFilterCount =
    (posFilter !== 'all' ? 1 : 0) + (topicFilter !== 'all' ? 1 : 0);

  const hasActiveWordFilters =
    skillFilter !== 'all' ||
    posFilter !== 'all' ||
    freqFilter !== 'all' ||
    topicFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const resetWordFilters = () => {
    setSkillFilter('all');
    setPosFilter('all');
    setFreqFilter('all');
    setTopicFilter('all');
    setSearchQuery('');
    setVisibleLimit(PAGE_BATCH_SIZE);
  };

  const handleRestoreChoppedWord = async (e: React.MouseEvent, wordId: string) => {
    e.stopPropagation();
    await toggleChopWord(wordId, false);
  };

  const renderWordRow = (word: WordEntry, showPackBadge = false) => {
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
        className="flex cursor-pointer items-center justify-between gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 py-3 transition-colors hover:border-[var(--border-strong)] sm:gap-2.5 sm:px-3.5"
      >
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-oxford text-base font-bold text-[var(--ink-primary)]">
              {word.word}
            </span>
            <FrequencyBadge frequency={word.frequency} size="xs" />
            {word.chopped ? (
              <span
                data-testid={`chapter-word-chopped-${word.id}`}
                className="inline-flex items-center rounded border border-[#c8d0c4] bg-[#eef1ec] px-1.5 py-0.5 text-[10px] font-semibold text-[#556151] dark:border-[#3d4a3c] dark:bg-[#232b22] dark:text-[#a8b8a4]"
              >
                已斩
              </span>
            ) : word.inWordbook ? (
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
            {showPackBadge && (
              <span className="rounded bg-[var(--brand-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brand-ink)]">
                {getPackShortLabel(word.packId)}
              </span>
            )}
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
            {word.examSceneTag && (
              <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] text-[var(--ink-muted)]">
                {word.examSceneTag}
              </span>
            )}
          </div>

          {firstMeaning && (
            <p className="line-clamp-1 text-xs text-[var(--ink-secondary)]">
              {firstMeaning.meaning}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {word.chopped && (
            <button
              type="button"
              onClick={(e) => void handleRestoreChoppedWord(e, word.id)}
              data-testid={`btn-restore-chopped-${word.id}`}
              aria-label={`恢复已斩词 ${word.word}`}
              className="inline-flex min-h-[40px] shrink-0 items-center gap-1 whitespace-nowrap rounded-xl border border-[#c8d0c4] bg-[#f4f6f2] px-2 text-xs font-semibold text-[#4b5748] transition-colors hover:border-[var(--brand-primary)] hover:text-[var(--brand-ink)] dark:border-[#3d4a3c] dark:bg-[#232b22] dark:text-[#b4c2b0]"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span>恢复</span>
            </button>
          )}
          <AudioButton
            word={word.word}
            accent={settings.accent}
            showPhonetic={false}
            size="sm"
            stopPropagation
            testId={`row-audio-${word.id}`}
          />
          <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ink-muted)]" />
        </div>
      </div>
    );
  };

  const renderSkillFilterBar = () => (
    <div className="grid grid-cols-5 gap-1" role="group" aria-label="按雅思科目筛选">
      <button
        type="button"
        onClick={() => {
          setSkillFilter('all');
          setVisibleLimit(PAGE_BATCH_SIZE);
        }}
        aria-pressed={skillFilter === 'all'}
        data-testid="skill-filter-all"
        className={`inline-flex min-h-[40px] items-center justify-center whitespace-nowrap rounded-xl border px-1 text-xs font-semibold transition-colors ${
          skillFilter === 'all'
            ? SKILL_PILL_ACTIVE_CLASSES.all
            : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
        }`}
      >
        全部
      </button>
      {ALL_EXAM_SKILLS.map((skill) => {
        const active = skillFilter === skill;
        return (
          <button
            key={skill}
            type="button"
            onClick={() => {
              setSkillFilter(skill);
              setVisibleLimit(PAGE_BATCH_SIZE);
            }}
            aria-pressed={active}
            data-testid={`skill-filter-${skill}`}
            className={`inline-flex min-h-[40px] items-center justify-center whitespace-nowrap rounded-xl border px-1 text-xs font-semibold transition-colors ${
              active
                ? SKILL_PILL_ACTIVE_CLASSES[skill]
                : 'border-[var(--border-hairline)] bg-[var(--bg-card)] text-[var(--ink-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--ink-primary)]'
            }`}
          >
            {EXAM_SKILL_LABELS[skill]}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-2.5" data-testid="chapters-page">
      {/* Compact Top Bar: Pack Switcher Capsule + Pack Manager Button */}
      <div className="flex items-center justify-between gap-2">
        <div className="relative min-w-0" ref={switcherRef}>
          <button
            type="button"
            onClick={() => setSwitcherOpen((prev) => !prev)}
            aria-expanded={switcherOpen}
            aria-haspopup="listbox"
            data-testid="pack-switcher-btn"
            className="inline-flex min-h-[40px] max-w-[210px] items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3.5 text-xs font-semibold text-[var(--ink-primary)] shadow-xs transition-colors hover:border-[var(--border-strong)]"
          >
            <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--brand-ink)]" />
            <span className="truncate">{getPackShortLabel(effectiveActivePackId)}</span>
            <ChevronDown
              className={`h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)] transition-transform ${
                switcherOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {switcherOpen && (
            <div
              role="listbox"
              aria-label="切换词库包"
              className="absolute top-[calc(100%+6px)] left-0 z-40 w-[264px] rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-1.5 shadow-xl"
            >
              <p className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold text-[var(--ink-muted)]">
                切换当前浏览词库
              </p>
              {selectableInstalledPacks.map((pack) => {
                const isSelected = effectiveActivePackId === pack.packId;
                return (
                  <button
                    key={pack.packId}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onClick={() => {
                      onChangeActivePack?.(pack.packId);
                      setSwitcherOpen(false);
                    }}
                    className={`flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-2.5 text-left text-xs transition-colors ${
                      isSelected
                        ? 'bg-[var(--brand-soft)] font-semibold text-[var(--brand-ink)]'
                        : 'text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <span className="min-w-0 truncate">{pack.name}</span>
                    {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}

              {(customWordsCount > 0 || effectiveActivePackId === 'custom') && (
                <button
                  type="button"
                  role="option"
                  aria-selected={effectiveActivePackId === 'custom'}
                  data-testid="pack-option-custom"
                  onClick={() => {
                    onChangeActivePack?.('custom');
                    setSwitcherOpen(false);
                  }}
                  className={`mt-0.5 flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-2.5 text-left text-xs transition-colors ${
                    effectiveActivePackId === 'custom'
                      ? 'bg-[var(--brand-soft)] font-semibold text-[var(--brand-ink)]'
                      : 'text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <span className="min-w-0 truncate">自定义词（{customWordsCount} 词）</span>
                  {effectiveActivePackId === 'custom' && (
                    <Check className="h-3.5 w-3.5 shrink-0" />
                  )}
                </button>
              )}

              <button
                type="button"
                role="option"
                aria-selected={effectiveActivePackId === 'all'}
                onClick={() => {
                  onChangeActivePack?.('all');
                  setSwitcherOpen(false);
                }}
                className={`mt-0.5 flex min-h-[42px] w-full items-center justify-between gap-2 rounded-xl px-2.5 text-left text-xs transition-colors ${
                  effectiveActivePackId === 'all'
                    ? 'bg-[var(--brand-soft)] font-semibold text-[var(--brand-ink)]'
                    : 'text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span className="min-w-0 truncate">联合浏览全部已装</span>
                {effectiveActivePackId === 'all' && (
                  <Check className="h-3.5 w-3.5 shrink-0" />
                )}
              </button>

              <div className="my-1 h-px bg-[var(--border-hairline)]" />

              <button
                type="button"
                onClick={() => {
                  setSwitcherOpen(false);
                  setPackDrawerOpen(true);
                }}
                className="flex min-h-[40px] w-full items-center justify-between rounded-xl px-2.5 text-left text-xs font-semibold text-[var(--brand-ink)] hover:bg-[var(--brand-soft)]/70"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Package className="h-3.5 w-3.5" />
                  管理词库包（下载 / 卸载）
                </span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => setPackDrawerOpen(true)}
          data-testid="btn-open-pack-manager"
          className="relative inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--brand-primary)]/40 bg-[var(--brand-soft)] px-3 text-xs font-semibold text-[var(--brand-ink)] transition-colors hover:border-[var(--brand-primary)]"
        >
          <Package className="h-3.5 w-3.5 shrink-0" />
          <span>词库包</span>
          <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[var(--brand-primary)] px-1 font-mono text-[10px] font-bold text-white">
            {installedPackCount}
          </span>
          {missingFromSyncCount > 0 && (
            <span
              aria-label={`有 ${missingFromSyncCount} 个词库包待补齐`}
              className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full border-2 border-[var(--bg-canvas)] bg-amber-500"
            />
          )}
        </button>
      </div>

      {/* Dual Segmented Control: 章节目录 | 全部词表 */}
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
        <button
          type="button"
          onClick={() => {
            setSegment('directory');
            setDrillChapter(null);
          }}
          aria-pressed={segment === 'directory'}
          data-testid="chapters-seg-directory"
          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
            segment === 'directory'
              ? 'bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-xs'
              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <span>章节目录</span>
          <span className="font-mono text-[11px] text-[var(--ink-muted)]">
            {chapterSummaries.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setSegment('words');
            setDrillChapter(null);
          }}
          aria-pressed={segment === 'words'}
          data-testid="chapters-seg-words"
          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
            segment === 'words'
              ? 'bg-[var(--bg-card)] text-[var(--ink-primary)] shadow-xs'
              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <span>全部词表</span>
          <span className="font-mono text-[11px] text-[var(--ink-muted)]">
            {normalizedWords.length}
          </span>
        </button>
      </div>

      {/* Segment 1: 章节目录 (Vertical Compact Directory + Inline Drill-down) */}
      {segment === 'directory' && (
        <div className="space-y-2.5" data-testid="chapters-directory-panel">
          {drilledSummary ? (
            <section className="space-y-2.5" data-testid="chapter-drilldown-view">
              <div className="space-y-2.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] p-3.5 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setDrillChapter(null)}
                    data-testid="btn-back-to-directory"
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--ink-primary)] hover:border-[var(--border-strong)]"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>返回章节目录</span>
                  </button>
                  <span className="font-mono text-xs font-semibold text-[var(--ink-secondary)]">
                    已学 {drilledSummary.learnedCount}/{drilledSummary.total}
                  </span>
                </div>

                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md bg-[var(--brand-soft)] px-2 py-0.5 font-mono text-xs font-bold text-[var(--brand-ink)]">
                      Ch.{drilledSummary.chapter}
                    </span>
                    {effectiveActivePackId === 'all' && drilledSummary.packId && (
                      <span className="rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-secondary)]">
                        {getPackShortLabel(drilledSummary.packId)}
                      </span>
                    )}
                    {drilledSummary.examSceneTag && (
                      <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-secondary)]">
                        {drilledSummary.examSceneTag}
                      </span>
                    )}
                  </div>
                  <h2 className="mt-1.5 text-base font-bold text-[var(--ink-primary)]">
                    {drilledSummary.title}
                  </h2>
                  {drilledSummary.examBoard && (
                    <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
                      {drilledSummary.examBoard}
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onStartChapterStudy(drilledSummary.chapter, drilledSummary.packId)
                    }
                    data-testid={`btn-start-chapter-${drilledSummary.chapter}`}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl bg-[var(--brand-primary)] px-2 text-xs font-semibold text-white hover:bg-[var(--brand-hover)]"
                  >
                    <Play className="h-3.5 w-3.5 shrink-0" />
                    <span>学习</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenChapterStory(
                        drilledSummary.chapter,
                        'chapter_story',
                        drilledSummary.packId,
                      )
                    }
                    data-testid={`btn-story-chapter-${drilledSummary.chapter}`}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-xs font-semibold text-[var(--ink-primary)] hover:border-[var(--brand-primary)]"
                  >
                    <BookOpen className="h-3.5 w-3.5 shrink-0" />
                    <span>用法故事</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenChapterStory(
                        drilledSummary.chapter,
                        'chapter_news',
                        drilledSummary.packId,
                      )
                    }
                    data-testid={`btn-news-chapter-${drilledSummary.chapter}`}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-2 text-xs font-semibold text-[var(--ink-primary)] hover:border-[var(--brand-primary)]"
                  >
                    <Newspaper className="h-3.5 w-3.5 shrink-0" />
                    <span>热点故事</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2" data-testid="chapter-drilldown-words">
                {drilledWords.map((word) => renderWordRow(word, false))}
              </div>
            </section>
          ) : (
            <>
              {/* 5-Equal Exam Skill Filter Row */}
              {renderSkillFilterBar()}

              {/* Compact Sub-row: Status Filter + Chapter Count + Jump to Chapter */}
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <select
                    aria-label="按学习状态筛选章节"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as ChapterStatusFilter)}
                    data-testid="chapter-status-select"
                    className="min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-xs font-semibold text-[var(--ink-primary)] focus:border-[var(--brand-primary)] focus:outline-none"
                  >
                    <option value="all">全部状态</option>
                    <option value="in_progress">学习中</option>
                    <option value="new">未开始</option>
                    <option value="done">已完成</option>
                  </select>
                  <span
                    className="shrink-0 whitespace-nowrap font-mono text-[11px] font-medium text-[var(--ink-muted)]"
                    data-testid="chapters-directory-count"
                  >
                    {filteredChapters.length}章
                  </span>
                </div>

                <form
                  onSubmit={handleJumpChapter}
                  className="flex shrink-0 items-center gap-1"
                >
                  <input
                    type="number"
                    min={1}
                    max={999}
                    inputMode="numeric"
                    value={jumpInput}
                    onChange={(e) => {
                      setJumpInput(e.target.value);
                      if (jumpError) setJumpError(null);
                    }}
                    placeholder="直达章号"
                    aria-label="直达章号"
                    data-testid="chapter-jump-input"
                    className="min-h-[40px] w-[76px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2 text-xs text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] focus:border-[var(--brand-primary)] focus:outline-none"
                  />
                  <button
                    type="submit"
                    data-testid="btn-chapter-jump"
                    className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:border-[var(--brand-primary)] hover:text-[var(--brand-ink)]"
                  >
                    直达
                  </button>
                </form>
              </div>
              {jumpError && (
                <p
                  role="alert"
                  data-testid="chapter-jump-error"
                  className="px-1 text-right text-[11px] font-medium text-rose-600 dark:text-rose-400"
                >
                  {jumpError}
                </p>
              )}

              {/* Collapsible 20-Chapter Buckets */}
              {chapterBuckets.length === 0 ? (
                <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-4 py-10 text-center">
                  <p className="text-sm font-medium text-[var(--ink-primary)]">
                    当前筛选条件下暂无章节
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setSkillFilter('all');
                      setStatusFilter('all');
                    }}
                    className="mt-3 min-h-[40px] rounded-xl border border-[var(--border-strong)] px-4 text-xs font-semibold text-[var(--ink-primary)]"
                  >
                    重置筛选
                  </button>
                </div>
              ) : (
                <div className="space-y-2" data-testid="chapter-buckets-list">
                  {chapterBuckets.map((bucket, bucketIdx) => {
                    const expanded = isBucketExpanded(bucket.key, bucketIdx);
                    const bucketLabel =
                      effectiveActivePackId === 'all' && bucket.packId
                        ? `${getPackShortLabel(bucket.packId)} · 第 ${bucket.start}–${bucket.end} 章`
                        : `第 ${bucket.start}–${bucket.end} 章`;
                    return (
                      <section
                        key={bucket.key}
                        className="overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)]"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedBuckets((prev) => ({
                              ...prev,
                              [bucket.key]: !expanded,
                            }))
                          }
                          aria-expanded={expanded}
                          data-testid={`chapter-bucket-${bucket.key}`}
                          className="flex min-h-[40px] w-full items-center justify-between gap-2 bg-[var(--bg-elevated)] px-3 py-2 text-left transition-colors hover:bg-[var(--bg-subtle)]"
                        >
                          <span className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink-primary)]">
                            <ChevronRight
                              className={`h-3.5 w-3.5 shrink-0 text-[var(--ink-muted)] transition-transform ${
                                expanded ? 'rotate-90' : ''
                              }`}
                            />
                            <span>{bucketLabel}</span>
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-[var(--ink-muted)]">
                            {bucket.chapters.length} 章 · 已学 {bucket.learnedTotal}/
                            {bucket.wordTotal}
                          </span>
                        </button>

                        {expanded && (
                          <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
                            {bucket.chapters.map((ch) => {
                              const rowPackId =
                                ch.packId ??
                                (effectiveActivePackId === 'all'
                                  ? DEFAULT_PACK_ID
                                  : effectiveActivePackId);
                              const rowKey =
                                effectiveActivePackId === 'all'
                                  ? `${rowPackId}-${ch.chapter}`
                                  : `${ch.chapter}`;
                              const isHighlighted = highlightedChapterKey === rowKey;
                              const progressPct =
                                ch.total > 0
                                  ? Math.round((ch.learnedCount / ch.total) * 100)
                                  : 0;
                              const primarySkill = ch.examSkills?.[0];
                              const numCls = ch.isCompleted
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : ch.learnedCount > 0
                                  ? 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                  : 'border-transparent bg-[var(--bg-subtle)] text-[var(--brand-ink)]';

                              return (
                                <div
                                  key={rowKey}
                                  role="button"
                                  tabIndex={0}
                                  data-chapter-row-key={rowKey}
                                  data-testid={`chapter-row-${rowKey}`}
                                  onClick={() =>
                                    setDrillChapter({
                                      chapter: ch.chapter,
                                      packId: rowPackId,
                                    })
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                      e.preventDefault();
                                      setDrillChapter({
                                        chapter: ch.chapter,
                                        packId: rowPackId,
                                      });
                                    }
                                  }}
                                  className={`scroll-mt-24 scroll-mb-28 flex min-h-[68px] cursor-pointer items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-[var(--bg-elevated)] ${
                                    isHighlighted
                                      ? 'bg-amber-50 ring-2 ring-inset ring-amber-400 dark:bg-amber-950/45 dark:ring-amber-600'
                                      : ''
                                  }`}
                                >
                                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                    <span
                                      className={`inline-flex h-9 min-w-[46px] shrink-0 items-center justify-center rounded-lg border px-1 font-mono text-[11px] font-bold ${numCls}`}
                                    >
                                      Ch.{ch.chapter}
                                    </span>

                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-1.5">
                                        <p className="truncate text-[13px] font-semibold text-[var(--ink-primary)]">
                                          {ch.title}
                                        </p>
                                        {ch.isCompleted ? (
                                          <span className="shrink-0 whitespace-nowrap rounded border border-emerald-200 bg-emerald-50 px-1 py-0 text-[10px] font-semibold leading-4 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                                            已完成
                                          </span>
                                        ) : ch.learnedCount > 0 ? (
                                          <span className="shrink-0 whitespace-nowrap rounded border border-amber-200 bg-amber-50 px-1 py-0 text-[10px] font-semibold leading-4 text-amber-800 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                            学习中
                                          </span>
                                        ) : null}
                                      </div>

                                      <div className="mt-1 flex items-center gap-1.5 overflow-hidden">
                                        {ch.examSceneTag && (
                                          <span
                                            className={`shrink-0 truncate rounded border px-1 py-0 text-[10px] font-semibold leading-4 ${
                                              primarySkill
                                                ? SKILL_BADGE_CLASSES[primarySkill]
                                                : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
                                            }`}
                                          >
                                            {ch.examSceneTag}
                                          </span>
                                        )}
                                        <div className="h-1.5 min-w-[36px] max-w-[68px] flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                                          <div
                                            className={`h-full rounded-full ${
                                              ch.isCompleted
                                                ? 'bg-emerald-500'
                                                : ch.learnedCount > 0
                                                  ? 'bg-amber-500'
                                                  : 'bg-[var(--brand-primary)]'
                                            }`}
                                            style={{ width: `${progressPct}%` }}
                                          />
                                        </div>
                                        <span className="shrink-0 whitespace-nowrap font-mono text-[10.5px] text-[var(--ink-muted)]">
                                          已学 {ch.learnedCount}/{ch.total}
                                        </span>
                                      </div>
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onStartChapterStudy(ch.chapter, rowPackId);
                                    }}
                                    data-testid={`btn-start-chapter-${rowKey}`}
                                    className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--brand-ink)] transition-colors hover:border-[var(--brand-primary)] hover:bg-[var(--brand-soft)]"
                                  >
                                    学习
                                  </button>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Segment 2: 全部词表 */}
      {segment === 'words' && (
        <div className="space-y-2.5" data-testid="chapters-words-panel">
          {renderSkillFilterBar()}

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
                  placeholder="搜索单词、释义或场景"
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
                  <div className="flex flex-wrap gap-1.5" data-testid="pos-filter-bar">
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

              {hasActiveWordFilters && (
                <button
                  type="button"
                  onClick={resetWordFilters}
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
                可以清空关键词或放宽科目、词性、词频与场景筛选条件
              </p>
              {(() => {
                const q = deferredSearchQuery.trim().toLowerCase();
                if (!q || effectiveActivePackId === 'all') return null;
                const otherMatches = words.filter(
                  (w) =>
                    (w.packId ?? DEFAULT_PACK_ID) !== effectiveActivePackId &&
                    (w.word.toLowerCase().includes(q) ||
                      w.posMeanings.some((m) => m.meaning.toLowerCase().includes(q))),
                ).length;
                if (otherMatches === 0) return null;
                return (
                  <button
                    type="button"
                    data-testid="btn-search-other-packs"
                    onClick={() => onChangeActivePack?.('all')}
                    className="mt-3 min-h-[40px] rounded-xl border border-[var(--brand-primary)]/40 bg-[var(--brand-soft)] px-4 text-xs font-semibold text-[var(--brand-ink)]"
                  >
                    在其他词库 / 自定义词中找到 {otherMatches} 条匹配，点击联合查看
                  </button>
                );
              })()}
              {hasActiveWordFilters && (
                <button
                  type="button"
                  onClick={resetWordFilters}
                  className="mt-3 ml-2 min-h-[40px] rounded-xl border border-[var(--border-strong)] px-4 text-xs font-semibold text-[var(--ink-primary)]"
                >
                  清空全部筛选
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2" data-testid="chapters-word-list">
              {displayedWords.map((word) =>
                renderWordRow(word, effectiveActivePackId === 'all'),
              )}

              {hasMore && (
                <button
                  type="button"
                  data-testid="btn-load-more-words"
                  onClick={() => setVisibleLimit((prev) => prev + PAGE_BATCH_SIZE)}
                  className="mt-1 min-h-[46px] w-full rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-card)] text-xs font-semibold text-[var(--brand-ink)] hover:border-[var(--brand-primary)]"
                >
                  加载更多词条（剩余 {filteredWords.length - visibleLimit} 词）
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pack Manager Drawer */}
      <PackManagerDrawer
        isOpen={packDrawerOpen}
        onClose={() => setPackDrawerOpen(false)}
        manifest={manifest}
        manifestLoading={manifestLoading}
        manifestError={manifestError}
        installedPacks={installedPacks}
        activePackId={effectiveActivePackId}
        packBaseUrl={settings.packBaseUrl}
        onSelectActivePack={(packId) => {
          onChangeActivePack?.(packId);
        }}
        onRefreshManifest={() => onRefreshPacks?.()}
      />

      {/* Detail Sheet */}
      <WordDetailSheet
        word={detailWord}
        preferredAccent={settings.accent}
        showPhonetics={settings.showPhonetics}
        allWordIds={allWordIds}
        onClose={() => setDetailWordId(null)}
        onEdit={(w) => {
          setDetailWordId(null);
          setEditorState({ open: true, word: w });
        }}
        onOpenChapterStory={(chapter, mode) =>
          onOpenChapterStory(chapter, mode, detailWord?.packId)
        }
        onNavigateSettings={onNavigateSettings}
      />

      {/* Add / Edit Modal */}
      <WordEditorModal
        isOpen={editorState.open}
        initialWord={editorState.word}
        words={words}
        defaultChapter={drillChapter?.chapter}
        onClose={() => setEditorState({ open: false, word: null })}
      />
    </div>
  );
}
