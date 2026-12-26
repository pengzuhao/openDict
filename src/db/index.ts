import Dexie, { type Table } from 'dexie';
import type {
  ActiveInviteGrant,
  AdminDraftWord,
  AdminPipelineConfig,
  AiCacheEntry,
  AiCheckPlan,
  AiFallbackConfig,
  AiProviderConfig,
  AppSettings,
  CloudSyncConfig,
  InviteRevocationSettings,
  IssuedInviteRecord,
  PosMeaning,
  QuizSessionRecord,
  WordEntry,
  WordFrequency,
} from '../types';
import { BUILTIN_WORDS } from '../data/builtinWords';
import { CURATED_AI_CACHE } from '../data/curatedAiCache';

export const CURRENT_SEED_VERSION = 2;

export const DEFAULT_AI_FALLBACK_CONFIG: AiFallbackConfig = {
  enabled: false,
  provider: 'openai_compatible',
  baseUrl: 'https://qianfan.baidubce.com/v2',
  apiKey: '',
  model: 'ernie-5.5-flash-preview',
};

export const DEFAULT_AI_CONFIG: AiProviderConfig = {
  provider: 'openai_compatible',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
  label: 'OpenAI 兼容接口',
  temperature: 0.4,
  timeoutMs: 30000,
  fallback: { ...DEFAULT_AI_FALLBACK_CONFIG },
  providerKeys: {},
};

/**
 * Default Admin Word Publishing Pipeline configuration.
 * CRITICAL: `enabled` MUST default to `false` (OFF) so no external GitHub /
 * dictionary network calls occur unless the user explicitly enables it.
 */
export const DEFAULT_ADMIN_PIPELINE_CONFIG: AdminPipelineConfig = {
  enabled: false,
  githubQuery: 'ielts vocabulary json OR csv',
  autoEnrichWithAi: false,
};

export const DEFAULT_CLOUD_SYNC_CONFIG: CloudSyncConfig = {
  enabled: false,
  provider: 'github_gist',
  token: '',
  gistId: '',
  autoSync: true,
};

export const DEFAULT_INVITE_REVOCATION_SETTINGS: InviteRevocationSettings = {
  revocationGistId: '',
  revocationRawUrl: '',
};

export const DEFAULT_SETTINGS: AppSettings = {
  key: 'app',
  accent: 'uk',
  theme: 'system',
  layoutMode: 'mobile',
  dailyNewLimit: 20,
  autoPlayAudio: false,
  showPhonetics: true,
  ai: {
    ...DEFAULT_AI_CONFIG,
    fallback: { ...DEFAULT_AI_FALLBACK_CONFIG },
  },
  adminPipeline: { ...DEFAULT_ADMIN_PIPELINE_CONFIG },
  cloudSync: { ...DEFAULT_CLOUD_SYNC_CONFIG },
  issuedInvites: [],
  activeInviteGrant: null,
  inviteRevocation: { ...DEFAULT_INVITE_REVOCATION_SETTINGS },
  seedVersion: 0,
};

export class OpenDictDB extends Dexie {
  words!: Table<WordEntry, string>;
  aiCache!: Table<AiCacheEntry, string>;
  quizSessions!: Table<QuizSessionRecord, string>;
  settings!: Table<AppSettings, string>;
  draftWords!: Table<AdminDraftWord, string>;
  checkPlans!: Table<AiCheckPlan, string>;

  constructor(name = 'OpenDictDB') {
    super(name);
    this.version(1).stores({
      words:
        '&id, word, chapter, isHighFreq, *pos, *topics, bookStatus, inWordbook, srs.dueDate, updatedAt',
      aiCache: '&id, [type+targetKey], type, targetKey, version, isLocked, createdAt',
      quizSessions: '&id, mode, chapter, createdAt',
      settings: '&key',
    });

    this.version(2)
      .stores({
        words:
          '&id, word, chapter, frequency, isHighFreq, *pos, *topics, learnedInChapter, bookStatus, inWordbook, srs.dueDate, publishedBy, updatedAt',
        aiCache: '&id, [type+targetKey], type, targetKey, version, isLocked, createdAt',
        quizSessions: '&id, mode, chapter, createdAt',
        settings: '&key',
        draftWords: '&id, word, status, updatedAt',
        checkPlans: '&id, createdAt',
      })
      .upgrade(async (tx) => {
        await tx
          .table('words')
          .toCollection()
          .modify((word: Record<string, unknown>) => {
            const isHighFreq = Boolean(word.isHighFreq);
            const existingFreq = word.frequency;
            const frequency: WordFrequency =
              existingFreq === 'high' || existingFreq === 'medium' || existingFreq === 'low'
                ? existingFreq
                : isHighFreq
                  ? 'high'
                  : 'medium';

            word.frequency = frequency;
            word.isHighFreq = frequency === 'high';

            if (typeof word.letterStructure !== 'string' || !word.letterStructure.trim()) {
              word.letterStructure = String(word.word ?? '');
            }

            const posMeanings = Array.isArray(word.posMeanings)
              ? (word.posMeanings as PosMeaning[])
              : [];

            if (!Array.isArray(word.collocations)) {
              word.collocations = posMeanings
                .flatMap((m) => m.collocations ?? [])
                .slice(0, 3)
                .map((phrase) => ({ phrase, meaning: '' }));
            }

            if (!Array.isArray(word.examples)) {
              word.examples = posMeanings
                .filter((m) => typeof m.example === 'string' && m.example.trim().length > 0)
                .slice(0, 2)
                .map((m) => ({
                  sentence: m.example!.trim(),
                  translation: '',
                }));
            }

            if (!Array.isArray(word.derivatives)) {
              word.derivatives = [];
            }

            if (typeof word.learnedInChapter !== 'boolean') {
              word.learnedInChapter = word.bookStatus !== 'new';
            }

            if (!word.publishedBy) {
              word.publishedBy = word.source === 'builtin' ? 'builtin' : 'import';
            }
          });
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

function cloneIssuedInvites(list?: IssuedInviteRecord[]): IssuedInviteRecord[] {
  if (!Array.isArray(list)) return [];
  return list.map((item) => ({ ...item }));
}

function cloneActiveInviteGrant(grant?: ActiveInviteGrant | null): ActiveInviteGrant | null {
  if (!grant || typeof grant !== 'object') return null;
  return { ...grant };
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
      ai: {
        ...DEFAULT_AI_CONFIG,
        fallback: { ...DEFAULT_AI_FALLBACK_CONFIG },
        providerKeys: {},
      },
      adminPipeline: { ...DEFAULT_ADMIN_PIPELINE_CONFIG },
      cloudSync: { ...DEFAULT_CLOUD_SYNC_CONFIG },
      issuedInvites: [],
      activeInviteGrant: null,
      inviteRevocation: { ...DEFAULT_INVITE_REVOCATION_SETTINGS },
    };
  }
  return {
    ...DEFAULT_SETTINGS,
    ...existing,
    key: 'app',
    ai: {
      ...DEFAULT_AI_CONFIG,
      ...(existing.ai ?? {}),
      fallback: {
        ...DEFAULT_AI_FALLBACK_CONFIG,
        ...(existing.ai?.fallback ?? {}),
      },
      providerKeys: {
        ...(existing.ai?.providerKeys ?? {}),
      },
    },
    adminPipeline: {
      ...DEFAULT_ADMIN_PIPELINE_CONFIG,
      ...(existing.adminPipeline ?? {}),
    },
    cloudSync: {
      ...DEFAULT_CLOUD_SYNC_CONFIG,
      ...(existing.cloudSync ?? {}),
    },
    issuedInvites: cloneIssuedInvites(existing.issuedInvites),
    activeInviteGrant: cloneActiveInviteGrant(existing.activeInviteGrant),
    inviteRevocation: {
      ...DEFAULT_INVITE_REVOCATION_SETTINGS,
      ...(existing.inviteRevocation ?? {}),
    },
  };
}

/**
 * Persist partial settings updates cleanly with deep merge for nested `ai` (including `ai.fallback`),
 * `adminPipeline`, `cloudSync`, and invite revocation fields.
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
          fallback: patch.ai.fallback
            ? {
                ...DEFAULT_AI_FALLBACK_CONFIG,
                ...(current.ai.fallback ?? {}),
                ...patch.ai.fallback,
              }
            : {
                ...DEFAULT_AI_FALLBACK_CONFIG,
                ...(current.ai.fallback ?? {}),
              },
          providerKeys:
            patch.ai.providerKeys !== undefined
              ? { ...patch.ai.providerKeys }
              : { ...(current.ai.providerKeys ?? {}) },
        }
      : {
          ...current.ai,
          fallback: {
            ...DEFAULT_AI_FALLBACK_CONFIG,
            ...(current.ai.fallback ?? {}),
          },
          providerKeys: {
            ...(current.ai.providerKeys ?? {}),
          },
        },
    adminPipeline: patch.adminPipeline
      ? {
          ...current.adminPipeline,
          ...patch.adminPipeline,
        }
      : { ...current.adminPipeline },
    cloudSync: patch.cloudSync
      ? {
          ...DEFAULT_CLOUD_SYNC_CONFIG,
          ...current.cloudSync,
          ...patch.cloudSync,
        }
      : {
          ...DEFAULT_CLOUD_SYNC_CONFIG,
          ...current.cloudSync,
        },
    issuedInvites:
      patch.issuedInvites !== undefined
        ? cloneIssuedInvites(patch.issuedInvites)
        : cloneIssuedInvites(current.issuedInvites),
    activeInviteGrant:
      'activeInviteGrant' in patch
        ? cloneActiveInviteGrant(patch.activeInviteGrant)
        : cloneActiveInviteGrant(current.activeInviteGrant),
    inviteRevocation: patch.inviteRevocation
      ? {
          ...DEFAULT_INVITE_REVOCATION_SETTINGS,
          ...(current.inviteRevocation ?? {}),
          ...patch.inviteRevocation,
        }
      : {
          ...DEFAULT_INVITE_REVOCATION_SETTINGS,
          ...(current.inviteRevocation ?? {}),
        },
  };
  await database.settings.put(next);
  return next;
}

function isProtectedFromSeedOverwrite(existing: WordEntry): boolean {
  if (existing.source !== 'builtin') return true;
  if (
    existing.publishedBy === 'admin_manual' ||
    existing.publishedBy === 'admin_pipeline' ||
    existing.publishedBy === 'import'
  ) {
    return true;
  }
  if (existing.createdAt && existing.updatedAt && existing.updatedAt > existing.createdAt) {
    return true;
  }
  return false;
}

/**
 * Non-destructively restore only MISSING built-in words (and missing curated AI cache).
 * NEVER modifies or overwrites any existing word or user-edited 9-attribute fields.
 */
export async function restoreMissingBuiltinWords(
  database: OpenDictDB = db,
): Promise<{ added: number; skipped: number; seededAiCache: number }> {
  let added = 0;
  let skipped = 0;
  let seededAiCache = 0;

  await database.transaction('rw', database.words, database.aiCache, async () => {
    const existingIds = new Set(await database.words.toCollection().primaryKeys());
    const missingWords: WordEntry[] = [];

    for (const builtin of BUILTIN_WORDS) {
      if (existingIds.has(builtin.id)) {
        skipped += 1;
      } else {
        missingWords.push(builtin);
        added += 1;
      }
    }

    if (missingWords.length > 0) {
      await database.words.bulkPut(missingWords);
    }

    const existingCacheIds = new Set(await database.aiCache.toCollection().primaryKeys());
    const missingCache = CURATED_AI_CACHE.filter((c) => !existingCacheIds.has(c.id));
    if (missingCache.length > 0) {
      await database.aiCache.bulkPut(missingCache);
      seededAiCache = missingCache.length;
    }
  });

  return { added, skipped, seededAiCache };
}

/**
 * Idempotently seed or upgrade the 100 built-in IELTS core words (full 9 attributes)
 * and curated offline AI cache.
 * Strictly preserves existing user learning progress (`learnedInChapter`, `inWordbook`,
 * `bookStatus`, `srs`, `notes`) AND never overwrites user-edited words
 * (`publishedBy === 'admin_manual' | 'admin_pipeline'`, `source !== 'builtin'`,
 * or `updatedAt > createdAt`).
 */
export async function ensureSeedData(
  database: OpenDictDB = db,
): Promise<{ seededWords: number; upgradedWords: number; seededAiCache: number }> {
  const settings = await getSettings(database);
  const wordCount = await database.words.count();

  if (wordCount > 0 && (settings.seedVersion ?? 0) >= CURRENT_SEED_VERSION) {
    return { seededWords: 0, upgradedWords: 0, seededAiCache: 0 };
  }

  let seededWords = 0;
  let upgradedWords = 0;
  let seededAiCache = 0;

  await database.transaction(
    'rw',
    database.words,
    database.aiCache,
    database.settings,
    async () => {
      const existingWords = await database.words.toArray();
      const existingById = new Map(existingWords.map((w) => [w.id, w]));
      const wordsToWrite: WordEntry[] = [];

      for (const builtin of BUILTIN_WORDS) {
        const existing = existingById.get(builtin.id);
        if (!existing) {
          wordsToWrite.push(builtin);
          seededWords += 1;
        } else if (!isProtectedFromSeedOverwrite(existing)) {
          // Upgrade untouched built-in 9-attribute metadata while preserving user progress
          wordsToWrite.push({
            ...builtin,
            learnedInChapter:
              typeof existing.learnedInChapter === 'boolean'
                ? existing.learnedInChapter
                : existing.bookStatus !== 'new',
            inWordbook: existing.inWordbook,
            bookStatus: existing.bookStatus,
            srs: existing.srs,
            notes: existing.notes,
            createdAt: existing.createdAt,
            updatedAt: existing.updatedAt,
          });
          upgradedWords += 1;
        }
      }

      if (wordsToWrite.length > 0) {
        await database.words.bulkPut(wordsToWrite);
      }

      const existingCacheIds = new Set(await database.aiCache.toCollection().primaryKeys());
      const missingCache = CURATED_AI_CACHE.filter((c) => !existingCacheIds.has(c.id));
      if (missingCache.length > 0) {
        await database.aiCache.bulkPut(missingCache);
        seededAiCache = missingCache.length;
      }

      const existingSettings = await database.settings.get('app');
      const mergedSettings: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...(existingSettings ?? {}),
        key: 'app',
        ai: {
          ...DEFAULT_AI_CONFIG,
          ...(existingSettings?.ai ?? {}),
          fallback: {
            ...DEFAULT_AI_FALLBACK_CONFIG,
            ...(existingSettings?.ai?.fallback ?? {}),
          },
        },
        adminPipeline: {
          ...DEFAULT_ADMIN_PIPELINE_CONFIG,
          ...(existingSettings?.adminPipeline ?? {}),
        },
        cloudSync: {
          ...DEFAULT_CLOUD_SYNC_CONFIG,
          ...(existingSettings?.cloudSync ?? {}),
        },
        issuedInvites: cloneIssuedInvites(existingSettings?.issuedInvites),
        activeInviteGrant: cloneActiveInviteGrant(existingSettings?.activeInviteGrant),
        inviteRevocation: {
          ...DEFAULT_INVITE_REVOCATION_SETTINGS,
          ...(existingSettings?.inviteRevocation ?? {}),
        },
        seedVersion: CURRENT_SEED_VERSION,
      };
      await database.settings.put(mergedSettings);
    },
  );

  return { seededWords, upgradedWords, seededAiCache };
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

/**
 * Save or update an AI / local check plan in IndexedDB.
 */
export async function saveCheckPlan(
  plan: AiCheckPlan,
  database: OpenDictDB = db,
): Promise<AiCheckPlan> {
  await database.checkPlans.put(plan);
  return plan;
}

/**
 * List check plans ordered newest-first.
 */
export async function listCheckPlans(database: OpenDictDB = db): Promise<AiCheckPlan[]> {
  return database.checkPlans.orderBy('createdAt').reverse().toArray();
}
