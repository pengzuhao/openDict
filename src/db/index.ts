import Dexie, { type Table } from 'dexie';
import type {
  AiCacheEntry,
  AiProviderConfig,
  AppSettings,
  QuizSessionRecord,
  WordEntry,
} from '../types';
import { BUILTIN_WORDS } from '../data/builtinWords';
import { CURATED_AI_CACHE } from '../data/curatedAiCache';

export const CURRENT_SEED_VERSION = 1;

export const DEFAULT_AI_CONFIG: AiProviderConfig = {
  provider: 'openai_compatible',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  label: 'OpenAI 兼容接口',
  temperature: 0.4,
  timeoutMs: 30000,
};

export const DEFAULT_SETTINGS: AppSettings = {
  key: 'app',
  accent: 'uk',
  theme: 'system',
  layoutMode: 'mobile',
  dailyNewLimit: 20,
  autoPlayAudio: false,
  showPhonetics: true,
  ai: { ...DEFAULT_AI_CONFIG },
  seedVersion: 0,
};

export class OpenDictDB extends Dexie {
  words!: Table<WordEntry, string>;
  aiCache!: Table<AiCacheEntry, string>;
  quizSessions!: Table<QuizSessionRecord, string>;
  settings!: Table<AppSettings, string>;

  constructor(name = 'OpenDictDB') {
    super(name);
    this.version(1).stores({
      words:
        '&id, word, chapter, isHighFreq, *pos, *topics, bookStatus, inWordbook, srs.dueDate, updatedAt',
      aiCache: '&id, [type+targetKey], type, targetKey, version, isLocked, createdAt',
      quizSessions: '&id, mode, chapter, createdAt',
      settings: '&key',
    });
  }
}

export const db = new OpenDictDB();

/**
 * Canonical slug ID for a vocabulary word or phrase.
 */
export function normalizeWordId(rawWord: string): string {
  return rawWord
    .trim()
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Read persisted app settings, merged safely with defaults.
 * Strictly read-only so Dexie `useLiveQuery` never throws ReadOnlyError on cold start.
 */
export async function getSettings(database: OpenDictDB = db): Promise<AppSettings> {
  const existing = await database.settings.get('app');
  if (!existing) {
    return {
      ...DEFAULT_SETTINGS,
      ai: { ...DEFAULT_AI_CONFIG },
    };
  }
  return {
    ...DEFAULT_SETTINGS,
    ...existing,
    key: 'app',
    ai: {
      ...DEFAULT_AI_CONFIG,
      ...(existing.ai ?? {}),
    },
  };
}

/**
 * Persist partial settings updates cleanly.
 */
export async function saveSettings(
  patch: Partial<Omit<AppSettings, 'key'>>,
  database: OpenDictDB = db,
): Promise<AppSettings> {
  const current = await getSettings(database);
  const next: AppSettings = {
    ...current,
    ...patch,
    key: 'app',
    ai: patch.ai
      ? {
          ...current.ai,
          ...patch.ai,
        }
      : { ...current.ai },
  };
  await database.settings.put(next);
  return next;
}

/**
 * Idempotently seed the 100 built-in IELTS core words and curated offline AI cache.
 * Never overwrites existing user words or SRS progress.
 */
export async function ensureSeedData(
  database: OpenDictDB = db,
): Promise<{ seededWords: number; seededAiCache: number }> {
  const settings = await getSettings(database);
  const wordCount = await database.words.count();

  if (wordCount > 0 && (settings.seedVersion ?? 0) >= CURRENT_SEED_VERSION) {
    return { seededWords: 0, seededAiCache: 0 };
  }

  let seededWords = 0;
  let seededAiCache = 0;

  await database.transaction(
    'rw',
    database.words,
    database.aiCache,
    database.settings,
    async () => {
      const existingWordIds = new Set(await database.words.toCollection().primaryKeys());
      const missingWords = BUILTIN_WORDS.filter((w) => !existingWordIds.has(w.id));
      if (missingWords.length > 0) {
        await database.words.bulkPut(missingWords);
        seededWords = missingWords.length;
      }

      const existingCacheIds = new Set(await database.aiCache.toCollection().primaryKeys());
      const missingCache = CURATED_AI_CACHE.filter((c) => !existingCacheIds.has(c.id));
      if (missingCache.length > 0) {
        await database.aiCache.bulkPut(missingCache);
        seededAiCache = missingCache.length;
      }

      const currentSettings = (await database.settings.get('app')) ?? {
        ...DEFAULT_SETTINGS,
        ai: { ...DEFAULT_AI_CONFIG },
      };
      await database.settings.put({
        ...currentSettings,
        key: 'app',
        seedVersion: CURRENT_SEED_VERSION,
      });
    },
  );

  return { seededWords, seededAiCache };
}

/**
 * Record a completed quiz session in IndexedDB.
 */
export async function saveQuizSession(
  record: QuizSessionRecord,
  database: OpenDictDB = db,
): Promise<void> {
  await database.quizSessions.put(record);
}
