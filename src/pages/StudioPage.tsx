import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpenText, Headphones, Sparkles } from 'lucide-react';
import { db } from '../db';
import type { AccentType, WordEntry } from '../types';
import { StoryReaderPanel } from '../components/quiz/StoryReaderPanel';
import { DictationPanel } from '../components/quiz/DictationPanel';
import { ReverseRecallPanel } from '../components/quiz/ReverseRecallPanel';

type StudioSubTab = 'story' | 'dictation' | 'recall';

export function StudioPage({
  words: propWords,
  initialChapter,
  initialSubTab,
  defaultAccent,
  onNavigateSettings,
}: {
  words?: WordEntry[];
  initialChapter?: number;
  initialSubTab?: StudioSubTab;
  defaultAccent: AccentType;
  onNavigateSettings?: () => void;
}) {
  const [subTab, setSubTab] = useState<StudioSubTab>(initialSubTab ?? 'story');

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
      {/* Top 3 Segmented Tabs */}
      <div
        role="tablist"
        aria-label="故事与主动自测模式"
        className="grid grid-cols-3 gap-1.5 rounded-2xl border border-stone-200/90 bg-stone-100/90 p-1 dark:border-slate-700/80 dark:bg-slate-800/80"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'story'}
          data-testid="tab-story"
          onClick={() => setSubTab('story')}
          className={`inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition-all ${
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
          aria-selected={subTab === 'dictation'}
          data-testid="tab-dictation"
          onClick={() => setSubTab('dictation')}
          className={`inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition-all ${
            subTab === 'dictation'
              ? 'bg-white text-[#1E3A5F] shadow-xs dark:bg-slate-900 dark:text-blue-300'
              : 'text-stone-600 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Headphones className="h-4 w-4 shrink-0" />
          <span className="truncate">听音拼写</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'recall'}
          data-testid="tab-recall"
          onClick={() => setSubTab('recall')}
          className={`inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-semibold transition-all ${
            subTab === 'recall'
              ? 'bg-white text-[#1E3A5F] shadow-xs dark:bg-slate-900 dark:text-blue-300'
              : 'text-stone-600 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="truncate">释义反推</span>
        </button>
      </div>

      {/* Active Panel */}
      {subTab === 'story' && (
        <StoryReaderPanel
          words={words}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
          onNavigateSettings={onNavigateSettings}
        />
      )}

      {subTab === 'dictation' && (
        <DictationPanel
          words={words}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
        />
      )}

      {subTab === 'recall' && (
        <ReverseRecallPanel
          words={words}
          initialChapter={initialChapter}
          defaultAccent={defaultAccent}
        />
      )}
    </div>
  );
}
