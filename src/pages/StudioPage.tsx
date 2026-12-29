import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpenText, ClipboardCheck, Layers } from 'lucide-react';
import { db } from '../db';
import { DEFAULT_PACK_ID } from '../core/packManager';
import type {
  AccentType,
  LayoutMode,
  PackId,
  StoryMode,
  VocabPacksManifest,
  WordEntry,
} from '../types';
import { StoryReaderPanel } from '../components/quiz/StoryReaderPanel';
import { CheckPlanPanel } from '../components/quiz/CheckPlanPanel';

const STUDIO_PACK_LABELS: Record<string, string> = {
  'ielts-core': '雅思核心',
  'ielts-listening-scenarios': '听力专项',
  'ielts-writing-speaking': '写口专项',
  'ielts-foundation-cet': '四六级底座',
  'ielts-academic-75': '学术7.5+',
  custom: '自定义词',
};

export function StudioPage({
  words: propWords,
  initialChapter,
  initialPackId,
  initialSubTab,
  initialStoryMode,
  packsManifest = null,
  defaultAccent,
  layoutMode = 'mobile',
  onNavigateSettings,
  onStartChapterStudy,
}: {
  words?: WordEntry[];
  initialChapter?: number;
  initialPackId?: PackId | 'custom';
  initialSubTab?: 'story' | 'plan';
  initialStoryMode?: StoryMode;
  packsManifest?: VocabPacksManifest | null;
  defaultAccent: AccentType;
  layoutMode?: LayoutMode;
  onNavigateSettings?: () => void;
  onStartChapterStudy?: (chapter: number, packId?: PackId | 'custom') => void;
}) {
  const [subTab, setSubTab] = useState<'story' | 'plan'>(initialSubTab ?? 'story');
  const [selectedPackId, setSelectedPackId] = useState<PackId | 'custom'>(
    initialPackId ?? DEFAULT_PACK_ID,
  );

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  useEffect(() => {
    if (initialPackId) {
      setSelectedPackId(initialPackId);
    }
  }, [initialPackId]);

  // Only subscribe to Dexie if parent did not already supply reactive words
  const queriedWords = useLiveQuery(
    async () => (propWords !== undefined ? null : db.words.toArray()),
    [propWords !== undefined],
  );

  const words = propWords ?? queriedWords ?? [];

  const availablePackIds = useMemo(() => {
    const seen = new Set<PackId | 'custom'>();
    for (const w of words) {
      seen.add((w.packId ?? DEFAULT_PACK_ID) as PackId | 'custom');
    }
    if (seen.size === 0) return [DEFAULT_PACK_ID as PackId | 'custom'];
    const order: Array<PackId | 'custom'> = [
      'ielts-core',
      'ielts-listening-scenarios',
      'ielts-writing-speaking',
      'ielts-foundation-cet',
      'ielts-academic-75',
      'custom',
    ];
    return order.filter((id) => seen.has(id));
  }, [words]);

  useEffect(() => {
    if (availablePackIds.length > 0 && !availablePackIds.includes(selectedPackId)) {
      setSelectedPackId(availablePackIds[0]!);
    }
  }, [availablePackIds, selectedPackId]);

  const packWords = useMemo(
    () => words.filter((w) => (w.packId ?? DEFAULT_PACK_ID) === selectedPackId),
    [words, selectedPackId],
  );

  const packChapterMeta = useMemo(() => {
    if (!packsManifest || selectedPackId === 'custom') return undefined;
    return packsManifest.packs.find((p) => p.packId === selectedPackId)?.chapters;
  }, [packsManifest, selectedPackId]);

  return (
    <div className="min-w-0 space-y-2.5 pb-6">
      {/* Top 2 Crisp V1 Primary Tabs: AI 故事 & AI 抽查计划 */}
      <div
        role="tablist"
        aria-label="AI 故事与抽查计划"
        className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'story'}
          data-testid="tab-story"
          onClick={() => setSubTab('story')}
          className={`inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-all ${
            subTab === 'story'
              ? 'bg-[var(--bg-card)] text-[var(--brand-ink)] shadow-xs'
              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <BookOpenText className="h-4 w-4 shrink-0" />
          <span className="truncate">AI 故事</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'plan'}
          data-testid="tab-plan"
          onClick={() => setSubTab('plan')}
          className={`inline-flex min-h-[40px] touch-manipulation items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-all ${
            subTab === 'plan'
              ? 'bg-[var(--bg-card)] text-[var(--brand-ink)] shadow-xs'
              : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
          }`}
        >
          <ClipboardCheck className="h-4 w-4 shrink-0" />
          <span className="truncate">AI 抽查计划</span>
        </button>
      </div>

      {/* Pack Selector (only shown when multiple packs are present) */}
      {availablePackIds.length > 1 && (
        <div
          className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-card)] px-2.5 py-2"
          data-testid="studio-pack-switcher"
        >
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ink-muted)]">
            <Layers className="h-3.5 w-3.5" />
            词库范围
          </span>
          <div className="flex flex-wrap gap-1">
            {availablePackIds.map((pid) => (
              <button
                key={pid}
                type="button"
                onClick={() => setSelectedPackId(pid)}
                aria-pressed={selectedPackId === pid}
                className={`min-h-[32px] rounded-lg border px-2.5 text-[11px] font-semibold transition-colors ${
                  selectedPackId === pid
                    ? 'border-[var(--brand-primary)] bg-[var(--brand-soft)] text-[var(--brand-ink)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-elevated)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {STUDIO_PACK_LABELS[pid] ?? pid}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Active Panel */}
      {subTab === 'story' ? (
        <StoryReaderPanel
          words={packWords}
          packId={selectedPackId}
          packChapterMeta={packChapterMeta}
          initialChapter={initialChapter}
          initialStoryMode={initialStoryMode}
          defaultAccent={defaultAccent}
          layoutMode={layoutMode}
          onNavigateSettings={onNavigateSettings}
          onStartChapterStudy={(ch) => onStartChapterStudy?.(ch, selectedPackId)}
        />
      ) : (
        <CheckPlanPanel
          words={packWords}
          packId={selectedPackId}
          packChapterMeta={packChapterMeta}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
          onNavigateSettings={onNavigateSettings}
        />
      )}
    </div>
  );
}
