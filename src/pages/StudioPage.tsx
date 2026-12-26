import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpenText, ClipboardCheck } from 'lucide-react';
import { db } from '../db';
import type { AccentType, StoryMode, WordEntry } from '../types';
import { StoryReaderPanel } from '../components/quiz/StoryReaderPanel';
import { CheckPlanPanel } from '../components/quiz/CheckPlanPanel';

export function StudioPage({
  words: propWords,
  initialChapter,
  initialSubTab,
  initialStoryMode,
  defaultAccent,
  onNavigateSettings,
  onStartChapterStudy,
}: {
  words?: WordEntry[];
  initialChapter?: number;
  initialSubTab?: 'story' | 'plan';
  initialStoryMode?: StoryMode;
  defaultAccent: AccentType;
  onNavigateSettings?: () => void;
  onStartChapterStudy?: (chapter: number) => void;
}) {
  const [subTab, setSubTab] = useState<'story' | 'plan'>(initialSubTab ?? 'story');

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  // Only subscribe to Dexie if parent did not already supply reactive words
  const queriedWords = useLiveQuery(
    async () => (propWords !== undefined ? null : db.words.toArray()),
    [propWords !== undefined],
  );

  const words = propWords ?? queriedWords ?? [];

  return (
    <div className="min-w-0 space-y-3 pb-6">
      {/* Top 2 Crisp V1 Primary Tabs: AI 故事 & AI 抽查计划 */}
      <div
        role="tablist"
        aria-label="AI 故事与抽查计划"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-stone-200/90 bg-stone-100/90 p-1 dark:border-slate-700/80 dark:bg-slate-800/80"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'story'}
          data-testid="tab-story"
          onClick={() => setSubTab('story')}
          className={`inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-all ${
            subTab === 'story'
              ? 'bg-white text-[#1E3A5F] shadow-xs dark:bg-slate-900 dark:text-blue-300'
              : 'text-stone-600 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-200'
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
          className={`inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-all ${
            subTab === 'plan'
              ? 'bg-white text-[#1E3A5F] shadow-xs dark:bg-slate-900 dark:text-blue-300'
              : 'text-stone-600 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <ClipboardCheck className="h-4 w-4 shrink-0" />
          <span className="truncate">AI 抽查计划</span>
        </button>
      </div>

      {/* Active Panel */}
      {subTab === 'story' ? (
        <StoryReaderPanel
          words={words}
          initialChapter={initialChapter}
          initialStoryMode={initialStoryMode}
          defaultAccent={defaultAccent}
          onNavigateSettings={onNavigateSettings}
          onStartChapterStudy={onStartChapterStudy}
        />
      ) : (
        <CheckPlanPanel
          words={words}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
          onNavigateSettings={onNavigateSettings}
        />
      )}
    </div>
  );
}
