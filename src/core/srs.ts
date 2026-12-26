import { db, type OpenDictDB } from '../db';
import {
  BUILTIN_CHAPTER_TITLES,
  type BookStatus,
  type ChapterSummary,
  type ReviewRating,
  type SrsState,
  type TodayQueueResult,
  type WordEntry,
} from '../types';

const MIN_EASE_FACTOR = 1.3;
const MAX_EASE_FACTOR = 3.0;
const DEFAULT_EASE_FACTOR = 2.5;
const MAX_INTERVAL_DAYS = 90;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Format a Date object into a local calendar YYYY-MM-DD string.
 * Avoids UTC midnight drift across timezones.
 */
export function formatLocalDate(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Add (or subtract) calendar days to a YYYY-MM-DD date string safely across
 * month boundaries, leap years, and DST transitions.
 */
export function addDaysToLocalDate(dateStr: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Invalid local date string: "${dateStr}". Expected YYYY-MM-DD.`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day + Math.trunc(days)));
  const y = utcDate.getUTCFullYear();
  const m = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(utcDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Create default SRS state for a newly added or reset word.
 */
export function createInitialSrs(today: string = formatLocalDate()): SrsState {
  return {
    reps: 0,
    intervalDays: 0,
    easeFactor: DEFAULT_EASE_FACTOR,
    dueDate: today,
    lapses: 0,
  };
}

export interface NextSrsResult {
  srs: SrsState;
  bookStatus: BookStatus;
  shouldAddToWordbook: boolean;
  requeueInSession: boolean;
}

/**
 * SM-2 tuned scheduler for IELTS 3-grade study ratings: forgot / fuzzy / known.
 */
export function calculateNextSrs(
  current: SrsState,
  rating: ReviewRating,
  now: Date = new Date(),
): NextSrsResult {
  const today = formatLocalDate(now);
  const nowIso = now.toISOString();
  const safeEf = Number.isFinite(current.easeFactor)
    ? Math.min(MAX_EASE_FACTOR, Math.max(MIN_EASE_FACTOR, current.easeFactor))
    : DEFAULT_EASE_FACTOR;
  const safeReps = Math.max(0, Math.trunc(current.reps || 0));
  const safeInterval = Math.max(0, Math.trunc(current.intervalDays || 0));
  const safeLapses = Math.max(0, Math.trunc(current.lapses || 0));

  if (rating === 'forgot') {
    const easeFactor = Math.max(MIN_EASE_FACTOR, round2(safeEf - 0.2));
    return {
      srs: {
        reps: 0,
        intervalDays: 0,
        easeFactor,
        dueDate: today,
        lastReviewedAt: nowIso,
        lapses: safeLapses + 1,
      },
      bookStatus: 'forgot',
      shouldAddToWordbook: true,
      requeueInSession: true,
    };
  }

  if (rating === 'fuzzy') {
    const nextReps = Math.max(1, safeReps);
    const intervalDays =
      safeReps <= 1 ? 1 : Math.max(1, Math.round(Math.max(1, safeInterval) * 0.6));
    const easeFactor = Math.max(MIN_EASE_FACTOR, round2(safeEf - 0.1));
    return {
      srs: {
        reps: nextReps,
        intervalDays,
        easeFactor,
        dueDate: addDaysToLocalDate(today, intervalDays),
        lastReviewedAt: nowIso,
        lapses: safeLapses,
      },
      bookStatus: 'fuzzy',
      shouldAddToWordbook: true,
      requeueInSession: false,
    };
  }

  // rating === 'known'
  const nextReps = safeReps + 1;
  let intervalDays: number;
  if (safeReps === 0) {
    intervalDays = 1;
  } else if (safeReps === 1) {
    intervalDays = 4;
  } else {
    intervalDays = Math.min(
      MAX_INTERVAL_DAYS,
      Math.max(1, Math.round(Math.max(1, safeInterval) * safeEf)),
    );
  }
  const easeFactor = Math.min(MAX_EASE_FACTOR, round2(safeEf + 0.05));

  return {
    srs: {
      reps: nextReps,
      intervalDays,
      easeFactor,
      dueDate: addDaysToLocalDate(today, intervalDays),
      lastReviewedAt: nowIso,
      lapses: safeLapses,
    },
    bookStatus: 'known',
    shouldAddToWordbook: false,
    requeueInSession: false,
  };
}

/**
 * Pure helper applying a review rating to a WordEntry.
 */
export function applyReviewToWord(
  word: WordEntry,
  rating: ReviewRating,
  now: Date = new Date(),
): { updated: WordEntry; requeueInSession: boolean } {
  const next = calculateNextSrs(word.srs, rating, now);
  const updated: WordEntry = {
    ...word,
    bookStatus: next.bookStatus,
    inWordbook: next.shouldAddToWordbook ? true : word.inWordbook,
    srs: next.srs,
    updatedAt: now.toISOString(),
  };
  return {
    updated,
    requeueInSession: next.requeueInSession,
  };
}

/**
 * Persist a review rating for a word in IndexedDB.
 */
export async function recordWordReview(
  wordId: string,
  rating: ReviewRating,
  database: OpenDictDB = db,
  now: Date = new Date(),
): Promise<{ updated: WordEntry; requeueInSession: boolean } | null> {
  const existing = await database.words.get(wordId);
  if (!existing) {
    return null;
  }
  const result = applyReviewToWord(existing, rating, now);
  await database.words.put(result.updated);
  return result;
}

const DUE_STATUS_PRIORITY: Record<BookStatus, number> = {
  forgot: 0,
  fuzzy: 1,
  known: 2,
  new: 3,
};

/**
 * Build today's study queues:
 * 1. Due reviews (bookStatus !== 'new' && dueDate <= today), sorted by urgency.
 * 2. New words from the selected chapter (or first unfinished chapter).
 */
export function buildTodayQueue(
  words: WordEntry[],
  options: {
    today?: string;
    dailyNewLimit?: number;
    targetChapter?: number | null;
  } = {},
): TodayQueueResult {
  const today = options.today ?? formatLocalDate();
  const dailyNewLimit = Math.max(0, options.dailyNewLimit ?? 20);

  const dueQueue = words
    .filter((w) => w.bookStatus !== 'new' && w.srs.dueDate <= today)
    .sort((a, b) => {
      const statusDiff = DUE_STATUS_PRIORITY[a.bookStatus] - DUE_STATUS_PRIORITY[b.bookStatus];
      if (statusDiff !== 0) return statusDiff;
      const dueDiff = a.srs.dueDate.localeCompare(b.srs.dueDate);
      if (dueDiff !== 0) return dueDiff;
      if (a.isHighFreq !== b.isHighFreq) return a.isHighFreq ? -1 : 1;
      if (a.srs.lapses !== b.srs.lapses) return b.srs.lapses - a.srs.lapses;
      if (a.chapter !== b.chapter) return a.chapter - b.chapter;
      return a.orderInChapter - b.orderInChapter;
    });

  const chaptersWithNew = Array.from(
    new Set(words.filter((w) => w.bookStatus === 'new').map((w) => w.chapter)),
  ).sort((a, b) => a - b);

  let activeChapter: number | null = null;
  if (options.targetChapter != null && chaptersWithNew.includes(options.targetChapter)) {
    activeChapter = options.targetChapter;
  } else if (chaptersWithNew.length > 0) {
    activeChapter = chaptersWithNew[0];
  } else if (options.targetChapter != null) {
    activeChapter = options.targetChapter;
  }

  const newChapterQueue =
    activeChapter === null
      ? []
      : words
          .filter((w) => w.chapter === activeChapter && w.bookStatus === 'new')
          .sort((a, b) => {
            if (a.orderInChapter !== b.orderInChapter) {
              return a.orderInChapter - b.orderInChapter;
            }
            return a.word.localeCompare(b.word);
          })
          .slice(0, dailyNewLimit);

  return {
    today,
    dueQueue,
    newChapterQueue,
    activeChapter,
    combinedQueue: [...dueQueue, ...newChapterQueue],
  };
}

/**
 * Append a forgotten word once at the tail of the remaining session queue.
 */
export function requeueForgottenWord<T extends { id: string }>(
  queue: readonly T[],
  currentIndex: number,
  item: T,
): T[] {
  const remaining = queue.slice(currentIndex + 1);
  if (remaining.some((entry) => entry.id === item.id)) {
    return [...queue];
  }
  return [...queue, item];
}

/**
 * Aggregate chapter-level progress statistics for the Chapters view.
 */
export function buildChapterSummaries(
  words: WordEntry[],
  today: string = formatLocalDate(),
): ChapterSummary[] {
  const byChapter = new Map<number, WordEntry[]>();
  for (const word of words) {
    const list = byChapter.get(word.chapter);
    if (list) {
      list.push(word);
    } else {
      byChapter.set(word.chapter, [word]);
    }
  }

  return Array.from(byChapter.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([chapter, chapterWords]) => {
      let newCount = 0;
      let forgotCount = 0;
      let fuzzyCount = 0;
      let knownCount = 0;
      let dueCount = 0;
      let highFreqCount = 0;

      for (const w of chapterWords) {
        if (w.bookStatus === 'new') newCount += 1;
        else if (w.bookStatus === 'forgot') forgotCount += 1;
        else if (w.bookStatus === 'fuzzy') fuzzyCount += 1;
        else if (w.bookStatus === 'known') knownCount += 1;

        if (w.bookStatus !== 'new' && w.srs.dueDate <= today) {
          dueCount += 1;
        }
        if (w.isHighFreq) {
          highFreqCount += 1;
        }
      }

      const total = chapterWords.length;
      const masteryPercent = total === 0 ? 0 : Math.round((knownCount / total) * 100);

      return {
        chapter,
        title: BUILTIN_CHAPTER_TITLES[chapter] ?? `第 ${chapter} 章`,
        total,
        newCount,
        forgotCount,
        fuzzyCount,
        knownCount,
        dueCount,
        highFreqCount,
        masteryPercent,
        isCompleted: total > 0 && newCount === 0,
      };
    });
}
