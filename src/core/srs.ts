import { db, type OpenDictDB } from '../db';
import {
  BUILTIN_CHAPTER_EXAM_META,
  BUILTIN_CHAPTER_TITLES,
  type ActivePackScope,
  type BookStatus,
  type ChapterSummary,
  type ExamSkill,
  type PackChapterMeta,
  type PackId,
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
    intervalDays = 3;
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
 * Pure helper applying a secondary review rating (forgot/fuzzy/known) to a WordEntry.
 */
export function applyReviewToWord(
  word: WordEntry,
  rating: ReviewRating,
  now: Date = new Date(),
): { updated: WordEntry; requeueInSession: boolean } {
  const next = calculateNextSrs(word.srs, rating, now);
  const updated: WordEntry = {
    ...word,
    learnedInChapter: true,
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
 * Stage 1 (Chapter Learning): mark a word as learned/unlearned inside its 20-word chapter
 * WITHOUT forcing a `forgot` / `fuzzy` / `known` secondary wordbook rating.
 */
export async function markWordLearnedInChapter(
  wordId: string,
  learned = true,
  database: OpenDictDB = db,
  now: Date = new Date(),
): Promise<WordEntry | undefined> {
  const existing = await database.words.get(wordId);
  if (!existing) {
    return undefined;
  }
  const updated: WordEntry = {
    ...existing,
    learnedInChapter: learned,
    updatedAt: now.toISOString(),
  };
  await database.words.put(updated);
  return updated;
}

/**
 * Stage 1 -> Stage 2 bridge: add or remove a word from the user's Wordbook.
 * When freshly added, initializes due review for today while keeping `bookStatus`
 * untouched until the user performs secondary review tagging (`forgot`/`fuzzy`/`known`).
 */
export async function toggleWordbookMembership(
  wordId: string,
  inWordbook?: boolean,
  database: OpenDictDB = db,
  now: Date = new Date(),
): Promise<WordEntry | undefined> {
  const existing = await database.words.get(wordId);
  if (!existing) {
    return undefined;
  }
  const nextInWordbook = typeof inWordbook === 'boolean' ? inWordbook : !existing.inWordbook;
  const today = formatLocalDate(now);

  let nextSrs = existing.srs;
  if (nextInWordbook && !existing.inWordbook) {
    // Ensure freshly added wordbook items are immediately available for review
    if (!existing.srs || existing.srs.reps === 0 || !existing.srs.dueDate) {
      nextSrs = {
        ...createInitialSrs(today),
        ...(existing.srs ?? {}),
        dueDate: today,
      };
    }
  }

  const updated: WordEntry = {
    ...existing,
    inWordbook: nextInWordbook,
    bookStatus: nextInWordbook ? existing.bookStatus : 'new',
    srs: nextSrs,
    updatedAt: now.toISOString(),
  };
  await database.words.put(updated);
  return updated;
}

/**
 * Stage 2 (Wordbook Secondary Review): record a `forgot` / `fuzzy` / `known` review tag
 * for a word in the Wordbook, updating SRS and guaranteeing `inWordbook: true`.
 */
export async function recordWordbookReview(
  wordId: string,
  rating: ReviewRating,
  database: OpenDictDB = db,
  now: Date = new Date(),
): Promise<WordEntry | undefined> {
  const existing = await database.words.get(wordId);
  if (!existing) {
    return undefined;
  }
  const next = calculateNextSrs(existing.srs, rating, now);
  const updated: WordEntry = {
    ...existing,
    learnedInChapter: true,
    inWordbook: true,
    bookStatus: next.bookStatus,
    srs: next.srs,
    updatedAt: now.toISOString(),
  };
  await database.words.put(updated);
  return updated;
}

/**
 * Backward-compatible wrapper persisting a review rating and returning `{ updated, requeueInSession }`.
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

export interface AutoAddWrongAnswerResult {
  word?: WordEntry;
  /** True only when this call newly added the word to the Wordbook (safe to undo). */
  addedNow: boolean;
  /** True when the word was already in the Wordbook beforehand (existing SRS preserved). */
  alreadyInWordbook: boolean;
}

/**
 * Automatically add a wrongly answered quiz word to the Wordbook.
 * - If not in Wordbook: persists `inWordbook: true` immediately (`addedNow: true`).
 * - If already in Wordbook: preserves existing SRS scheduling and `bookStatus` untouched (`alreadyInWordbook: true`).
 */
export async function autoAddWrongWordToWordbook(
  wordId: string,
  database: OpenDictDB = db,
  now: Date = new Date(),
): Promise<AutoAddWrongAnswerResult> {
  const existing = await database.words.get(wordId);
  if (!existing) {
    return { word: undefined, addedNow: false, alreadyInWordbook: false };
  }
  if (existing.inWordbook) {
    return { word: existing, addedNow: false, alreadyInWordbook: true };
  }
  const updated = await toggleWordbookMembership(wordId, true, database, now);
  return {
    word: updated,
    addedNow: Boolean(updated?.inWordbook),
    alreadyInWordbook: false,
  };
}

/**
 * Undo an automatic wrong-answer addition ONLY if that wrong answer added the word.
 * Safe no-op when `addedNow` is false so pre-existing Wordbook entries are never removed.
 */
export async function undoAutoAddedWord(
  wordId: string,
  addedNow: boolean,
  database: OpenDictDB = db,
  now: Date = new Date(),
): Promise<WordEntry | undefined> {
  if (!addedNow) {
    return database.words.get(wordId);
  }
  return toggleWordbookMembership(wordId, false, database, now);
}

const DUE_STATUS_PRIORITY: Record<BookStatus, number> = {
  forgot: 0,
  fuzzy: 1,
  new: 2,
  known: 3,
};

export interface ChopPrevSnapshot {
  chopped: boolean;
  learnedInChapter: boolean;
  inWordbook: boolean;
  bookStatus: BookStatus;
}

/**
 * Toggle "斩词" (mastered / kill word) status and return the previous snapshot
 * so callers can offer lossless undo via `restoreChoppedWord`.
 * - Chopping sets `chopped: true, learnedInChapter: true, inWordbook: false`.
 * - Unchopping sets `chopped: false` while preserving `learnedInChapter`, `inWordbook`, and `bookStatus`.
 */
export async function toggleChopWord(
  wordId: string,
  chopped?: boolean,
  database: OpenDictDB = db,
  now: Date = new Date(),
): Promise<{ updated?: WordEntry; prev?: ChopPrevSnapshot }> {
  const existing = await database.words.get(wordId);
  if (!existing) {
    return {};
  }
  const prev: ChopPrevSnapshot = {
    chopped: Boolean(existing.chopped),
    learnedInChapter: Boolean(existing.learnedInChapter),
    inWordbook: Boolean(existing.inWordbook),
    bookStatus: existing.bookStatus,
  };
  const nextChopped = typeof chopped === 'boolean' ? chopped : !prev.chopped;
  const updated: WordEntry = nextChopped
    ? {
        ...existing,
        chopped: true,
        learnedInChapter: true,
        inWordbook: false,
        updatedAt: now.toISOString(),
      }
    : {
        ...existing,
        chopped: false,
        updatedAt: now.toISOString(),
      };
  await database.words.put(updated);
  return { updated, prev };
}

/**
 * Losslessly restore the four fields captured by `toggleChopWord`.
 */
export async function restoreChoppedWord(
  wordId: string,
  prev: ChopPrevSnapshot,
  database: OpenDictDB = db,
  now: Date = new Date(),
): Promise<WordEntry | undefined> {
  const existing = await database.words.get(wordId);
  if (!existing) {
    return undefined;
  }
  const updated: WordEntry = {
    ...existing,
    chopped: prev.chopped,
    learnedInChapter: prev.learnedInChapter,
    inWordbook: prev.inWordbook,
    bookStatus: prev.bookStatus,
    updatedAt: now.toISOString(),
  };
  await database.words.put(updated);
  return updated;
}

export function isWordLearned(word: WordEntry): boolean {
  return Boolean(word.learnedInChapter) || Boolean(word.chopped) || word.bookStatus !== 'new';
}

/**
 * Build today's study queues:
 * 1. Due reviews (wordbook items or previously rated words with dueDate <= today), sorted by urgency.
 * 2. Unlearned words from the selected chapter (or first unfinished 20-word chapter).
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
    .filter(
      (w) => w.chopped !== true && (w.bookStatus !== 'new' || w.inWordbook) && w.srs.dueDate <= today,
    )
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

  const chaptersWithUnlearned = Array.from(
    new Set(words.filter((w) => !isWordLearned(w)).map((w) => w.chapter)),
  ).sort((a, b) => a - b);

  let activeChapter: number | null = null;
  if (options.targetChapter != null && chaptersWithUnlearned.includes(options.targetChapter)) {
    activeChapter = options.targetChapter;
  } else if (chaptersWithUnlearned.length > 0) {
    activeChapter = chaptersWithUnlearned[0];
  } else if (options.targetChapter != null) {
    activeChapter = options.targetChapter;
  }

  const newChapterQueue =
    activeChapter === null
      ? []
      : words
          .filter((w) => w.chapter === activeChapter && !isWordLearned(w))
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

export interface BuildChapterSummariesOptions {
  today?: string;
  packId?: ActivePackScope;
  chapterMeta?: PackChapterMeta[];
}

/**
 * Aggregate chapter-level progress statistics for the 20-word Chapters view.
 * `learnedCount` counts words with `learnedInChapter || bookStatus !== 'new'`.
 * A chapter is `isCompleted` once all words in that chapter are learned.
 *
 * Supports both legacy `buildChapterSummaries(words, today)` and
 * `buildChapterSummaries(words, { today, packId, chapterMeta })`.
 */
export function buildChapterSummaries(
  words: WordEntry[],
  todayOrOptions?: string | BuildChapterSummariesOptions,
  maybeOptions?: { packId?: ActivePackScope; chapterMeta?: PackChapterMeta[] },
): ChapterSummary[] {
  const today =
    typeof todayOrOptions === 'string'
      ? todayOrOptions
      : (todayOrOptions?.today ?? formatLocalDate());
  const options =
    typeof todayOrOptions === 'object' && todayOrOptions !== null
      ? todayOrOptions
      : maybeOptions;

  const packScope = options?.packId;
  const chapterMetaMap = new Map<number, PackChapterMeta>();
  if (Array.isArray(options?.chapterMeta)) {
    for (const meta of options.chapterMeta) {
      chapterMetaMap.set(meta.chapter, meta);
    }
  }

  const scopedWords =
    packScope && packScope !== 'all'
      ? words.filter((w) => (w.packId ?? 'ielts-core') === packScope)
      : words;

  const byGroup = new Map<string, { packId?: PackId | 'custom'; chapter: number; words: WordEntry[] }>();
  for (const word of scopedWords) {
    const key =
      packScope === 'all'
        ? `${word.packId ?? 'ielts-core'}:${word.chapter}`
        : `${word.chapter}`;
    const group = byGroup.get(key);
    if (group) {
      group.words.push(word);
    } else {
      byGroup.set(key, {
        packId: word.packId,
        chapter: word.chapter,
        words: [word],
      });
    }
  }

  return Array.from(byGroup.values())
    .sort((a, b) => {
      if (packScope === 'all' && a.packId !== b.packId) {
        return String(a.packId ?? '').localeCompare(String(b.packId ?? ''));
      }
      return a.chapter - b.chapter;
    })
    .map(({ packId, chapter, words: chapterWords }) => {
      let learnedCount = 0;
      let wordbookCount = 0;
      let newCount = 0;
      let forgotCount = 0;
      let fuzzyCount = 0;
      let knownCount = 0;
      let dueCount = 0;
      let highFreqCount = 0;
      const skillSet = new Set<ExamSkill>();
      let inferredExamSceneTag: string | undefined;
      let inferredExamBoard: string | undefined;
      let inferredPackId: PackId | 'custom' | undefined = packId;

      for (const w of chapterWords) {
        const learned = isWordLearned(w);
        if (learned) {
          learnedCount += 1;
        } else {
          newCount += 1;
        }

        if (w.inWordbook) wordbookCount += 1;

        if (w.bookStatus === 'forgot') forgotCount += 1;
        else if (w.bookStatus === 'fuzzy') fuzzyCount += 1;
        else if (w.bookStatus === 'known') knownCount += 1;

        if ((w.bookStatus !== 'new' || w.inWordbook) && w.srs.dueDate <= today) {
          dueCount += 1;
        }
        if (w.isHighFreq || w.frequency === 'high') {
          highFreqCount += 1;
        }

        if (Array.isArray(w.examSkills)) {
          for (const skill of w.examSkills) {
            skillSet.add(skill);
          }
        }
        if (!inferredExamSceneTag && w.examSceneTag) {
          inferredExamSceneTag = w.examSceneTag;
        }
        if (!inferredExamBoard && w.examBoard) {
          inferredExamBoard = w.examBoard;
        }
        if (!inferredPackId && w.packId) {
          inferredPackId = w.packId;
        }
      }

      const meta =
        packScope && packScope !== 'all'
          ? chapterMetaMap.get(chapter)
          : packScope === 'all' && inferredPackId && inferredPackId !== 'ielts-core'
            ? undefined
            : chapterMetaMap.get(chapter);

      const builtinMeta =
        (!inferredPackId || inferredPackId === 'ielts-core')
          ? BUILTIN_CHAPTER_EXAM_META[chapter]
          : undefined;

      const resolvedExamSkills =
        meta?.examSkills && meta.examSkills.length > 0
          ? [...meta.examSkills]
          : skillSet.size > 0
            ? Array.from(skillSet)
            : builtinMeta?.examSkills
              ? [...builtinMeta.examSkills]
              : undefined;

      const resolvedExamSceneTag =
        meta?.examSceneTag ?? inferredExamSceneTag ?? builtinMeta?.examSceneTag;
      const resolvedExamBoard =
        meta?.examBoard ?? inferredExamBoard ?? builtinMeta?.examBoard;

      const title =
        meta?.title?.trim() ||
        ((!inferredPackId || inferredPackId === 'ielts-core')
          ? BUILTIN_CHAPTER_TITLES[chapter]
          : undefined) ||
        `第 ${chapter} 章`;

      const total = chapterWords.length;
      const masteryPercent = total === 0 ? 0 : Math.round((knownCount / total) * 100);

      return {
        chapter,
        title,
        ...(inferredPackId ? { packId: inferredPackId } : {}),
        ...(resolvedExamSkills ? { examSkills: resolvedExamSkills } : {}),
        ...(resolvedExamSceneTag ? { examSceneTag: resolvedExamSceneTag } : {}),
        ...(resolvedExamBoard ? { examBoard: resolvedExamBoard } : {}),
        total,
        learnedCount,
        wordbookCount,
        newCount,
        forgotCount,
        fuzzyCount,
        knownCount,
        dueCount,
        highFreqCount,
        masteryPercent,
        isCompleted: total > 0 && learnedCount === total,
      };
    });
}

/**
 * Return sorted chapter numbers that have learned words (or completed status),
 * used by Global Story and AI Check Plan generation.
 */
export function getLearnedChapters(words: WordEntry[]): number[] {
  const chapters = new Set<number>();
  for (const w of words) {
    if (isWordLearned(w)) {
      chapters.add(w.chapter);
    }
  }
  return Array.from(chapters).sort((a, b) => a - b);
}

/**
 * Return sorted chapter numbers where 100% of words in the chapter have been learned.
 */
export function getCompletedChapters(words: WordEntry[]): number[] {
  return buildChapterSummaries(words)
    .filter((summary) => summary.isCompleted)
    .map((summary) => summary.chapter);
}
