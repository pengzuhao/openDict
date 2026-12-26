import { db, normalizeWordId, type OpenDictDB } from '../db';
import type {
  AiArtifactType,
  AiCacheEntry,
  AiProviderConfig,
  StoryPassagePayload,
  WordAnalysisPayload,
  WordEntry,
  WordParaphrasePayload,
} from '../types';
import { AiClientError, callAiJson } from './aiClient';
import {
  buildStoryPassagePrompt,
  buildWordAnalysisPrompt,
  buildWordParaphrasePrompt,
  validateStoryPassagePayload,
  validateWordAnalysisPayload,
  validateWordParaphrasePayload,
} from './aiPrompts';

export function buildProviderLabel(config: AiProviderConfig): string {
  const custom = config.label?.trim();
  const model = config.model?.trim();
  if (custom && model) {
    return custom.includes(model) ? custom : `${custom} · ${model}`;
  }
  if (custom) return custom;
  const providerName =
    config.provider === 'gemini'
      ? 'Gemini'
      : config.provider === 'ollama'
        ? 'Ollama'
        : 'OpenAI 兼容';
  return model ? `${providerName} · ${model}` : providerName;
}

export function getWordTargetKey(word: WordEntry | string): string {
  if (typeof word === 'string') {
    return normalizeWordId(word);
  }
  return word.id?.trim() || normalizeWordId(word.word);
}

export function getStoryTargetKey(
  chapter: number,
  mode: 'chapter_story' | 'chapter_news' | 'serial_story',
): string {
  if (mode === 'serial_story') {
    return chapter > 1 ? `serial:1-${chapter}` : 'serial:1';
  }
  return `chapter:${chapter}`;
}

export async function listAiArtifactVersions<T>(
  type: AiArtifactType,
  targetKey: string,
  database: OpenDictDB = db,
): Promise<AiCacheEntry<T>[]> {
  const rows = (await database.aiCache
    .where('[type+targetKey]')
    .equals([type, targetKey])
    .toArray()) as AiCacheEntry<T>[];

  return rows.sort((a, b) => b.version - a.version);
}

export async function getActiveAiArtifact<T>(
  type: AiArtifactType,
  targetKey: string,
  database: OpenDictDB = db,
): Promise<AiCacheEntry<T> | undefined> {
  const versions = await listAiArtifactVersions<T>(type, targetKey, database);
  if (versions.length === 0) return undefined;
  return versions.find((entry) => entry.isActive) ?? versions[0];
}

export async function setActiveAiVersion(
  id: string,
  database: OpenDictDB = db,
): Promise<void> {
  await database.transaction('rw', database.aiCache, async () => {
    const target = await database.aiCache.get(id);
    if (!target) {
      throw new Error(`未找到指定的 AI 缓存版本：${id}`);
    }
    const siblings = await database.aiCache
      .where('[type+targetKey]')
      .equals([target.type, target.targetKey])
      .toArray();

    const updated = siblings.map((entry) => ({
      ...entry,
      isActive: entry.id === id,
    }));

    await database.aiCache.bulkPut(updated);
  });
}

export async function toggleAiVersionLock(
  id: string,
  locked?: boolean,
  database: OpenDictDB = db,
): Promise<boolean> {
  let nextLocked = false;
  await database.transaction('rw', database.aiCache, async () => {
    const target = await database.aiCache.get(id);
    if (!target) {
      throw new Error(`未找到指定的 AI 缓存版本：${id}`);
    }
    nextLocked = typeof locked === 'boolean' ? locked : !target.isLocked;
    await database.aiCache.put({
      ...target,
      isLocked: nextLocked,
    });
  });
  return nextLocked;
}

async function generateAndCacheArtifact<T>(params: {
  type: AiArtifactType;
  targetKey: string;
  config: AiProviderConfig;
  systemPrompt: string;
  userPrompt: string;
  validator: (raw: unknown) => T;
  force?: boolean;
  signal?: AbortSignal;
  database: OpenDictDB;
}): Promise<AiCacheEntry<T>> {
  const {
    type,
    targetKey,
    config,
    systemPrompt,
    userPrompt,
    validator,
    force = false,
    signal,
    database,
  } = params;

  const active = await getActiveAiArtifact<T>(type, targetKey, database);

  // Cache hit when not forcing regeneration
  if (active && !force) {
    return active;
  }

  // Version Lock protection: refuse force regeneration when active version is locked
  if (active && active.isLocked) {
    throw new AiClientError(
      'LOCKED',
      `当前版本（v${active.version}）已锁定，已阻止覆盖重新生成`,
      '如需重新生成新版本，请先点击「解锁版本」，再执行重新生成。',
    );
  }

  // Call external AI provider BEFORE mutating IndexedDB so failures preserve existing active cache
  const payload = await callAiJson<T>(
    config,
    systemPrompt,
    userPrompt,
    validator,
    signal,
  );

  let createdEntry!: AiCacheEntry<T>;

  await database.transaction('rw', database.aiCache, async () => {
    const existing = (await database.aiCache
      .where('[type+targetKey]')
      .equals([type, targetKey])
      .toArray()) as AiCacheEntry<T>[];

    const currentActive = existing.find((item) => item.isActive);
    if (currentActive?.isLocked) {
      throw new AiClientError(
        'LOCKED',
        `当前版本（v${currentActive.version}）已锁定，已阻止覆盖重新生成`,
        '如需重新生成新版本，请先点击「解锁版本」，再执行重新生成。',
      );
    }

    const maxVersion = existing.reduce((max, item) => Math.max(max, item.version), 0);
    const nextVersion = maxVersion + 1;

    const deactivated = existing.map((item) => ({
      ...item,
      isActive: false,
    }));

    createdEntry = {
      id: `${type}:${targetKey}:v${nextVersion}`,
      type,
      targetKey,
      version: nextVersion,
      isActive: true,
      isLocked: false,
      origin: 'ai',
      providerLabel: buildProviderLabel(config),
      payload,
      createdAt: new Date().toISOString(),
    };

    await database.aiCache.bulkPut([...deactivated, createdEntry]);
  });

  return createdEntry;
}

export async function generateWordAnalysis(
  word: WordEntry,
  config: AiProviderConfig,
  options?: { force?: boolean; signal?: AbortSignal; database?: OpenDictDB },
): Promise<AiCacheEntry<WordAnalysisPayload>> {
  const database = options?.database ?? db;
  const targetKey = getWordTargetKey(word);
  const { systemPrompt, userPrompt } = buildWordAnalysisPrompt(word);

  return generateAndCacheArtifact<WordAnalysisPayload>({
    type: 'word_analysis',
    targetKey,
    config,
    systemPrompt,
    userPrompt,
    validator: (raw) => validateWordAnalysisPayload(raw, word.word),
    force: options?.force,
    signal: options?.signal,
    database,
  });
}

export async function generateWordParaphrase(
  word: WordEntry,
  config: AiProviderConfig,
  options?: { force?: boolean; signal?: AbortSignal; database?: OpenDictDB },
): Promise<AiCacheEntry<WordParaphrasePayload>> {
  const database = options?.database ?? db;
  const targetKey = getWordTargetKey(word);
  const { systemPrompt, userPrompt } = buildWordParaphrasePrompt(word);

  return generateAndCacheArtifact<WordParaphrasePayload>({
    type: 'word_paraphrase',
    targetKey,
    config,
    systemPrompt,
    userPrompt,
    validator: (raw) => validateWordParaphrasePayload(raw, word.word),
    force: options?.force,
    signal: options?.signal,
    database,
  });
}

export async function generateChapterStory(
  chapter: number,
  words: WordEntry[],
  mode: 'chapter_story' | 'chapter_news' | 'serial_story',
  config: AiProviderConfig,
  options?: {
    previousWords?: WordEntry[];
    previousTitle?: string;
    force?: boolean;
    topicHint?: string;
    signal?: AbortSignal;
    database?: OpenDictDB;
  },
): Promise<AiCacheEntry<StoryPassagePayload>> {
  const database = options?.database ?? db;
  const targetKey = getStoryTargetKey(chapter, mode);
  const { systemPrompt, userPrompt } = buildStoryPassagePrompt(chapter, words, mode, {
    previousWords: options?.previousWords,
    previousTitle: options?.previousTitle,
    topicHint: options?.topicHint,
  });

  const previousWords = options?.previousWords ?? [];
  const fallbackChapters = Array.from(
    new Set([
      ...previousWords.map((w) => w.chapter),
      ...words.map((w) => w.chapter),
      chapter,
    ]),
  ).sort((a, b) => a - b);

  const fallbackTargetWords = Array.from(
    new Set([...words.map((w) => w.word), ...previousWords.map((w) => w.word)]),
  );

  return generateAndCacheArtifact<StoryPassagePayload>({
    type: mode,
    targetKey,
    config,
    systemPrompt,
    userPrompt,
    validator: (raw) =>
      validateStoryPassagePayload(raw, {
        chapters: fallbackChapters,
        targetWords: fallbackTargetWords,
        episodeNumber: mode === 'serial_story' ? chapter : undefined,
      }),
    force: options?.force,
    signal: options?.signal,
    database,
  });
}
