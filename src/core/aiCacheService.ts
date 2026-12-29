import { db, normalizeWordId, type OpenDictDB } from '../db';
import type {
  AdminDraftWordAttributes,
  AiArtifactType,
  AiCacheEntry,
  AiProviderConfig,
  StoryMode,
  StoryPassagePayload,
  WordAnalysisPayload,
  WordEntry,
  WordParaphrasePayload,
} from '../types';
import { AiClientError, callAiJson, callAiJsonWithMeta } from './aiClient';
import {
  buildAdminWordEnrichPrompt,
  buildStoryPassagePrompt,
  buildWordAnalysisPrompt,
  buildWordParaphrasePrompt,
  selectGlobalStoryWords,
  validateAdminWordEnrichPayload,
  validateStoryPassagePayload,
  validateWordAnalysisPayload,
  validateWordParaphrasePayload,
} from './aiPrompts';

export { selectGlobalStoryWords };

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

/**
 * Compute canonical cache targetKey for a story artifact.
 * Primary V1 signature: `getStoryTargetKey(mode, chapter, learnedChapters?)`.
 * Legacy `(chapter, mode)` parameter order is also accepted via overload for backward compatibility.
 */
export function getStoryTargetKey(
  mode: StoryMode | 'serial_story',
  chapter: number,
  learnedChapters?: number[],
  packId?: string,
): string;
export function getStoryTargetKey(
  chapter: number,
  mode: StoryMode | 'serial_story',
  learnedChapters?: number[],
  packId?: string,
): string;
export function getStoryTargetKey(
  arg1: StoryMode | 'serial_story' | number,
  arg2: number | StoryMode | 'serial_story',
  learnedChapters?: number[],
  packId?: string,
): string {
  const mode = (typeof arg1 === 'string' ? arg1 : arg2) as StoryMode | 'serial_story';
  const chapter = (typeof arg1 === 'number' ? arg1 : arg2) as number;
  const prefix = packId && packId !== 'ielts-core' ? `pack:${packId}:` : '';

  if (mode === 'global_story') {
    const normalized = Array.from(
      new Set(
        (learnedChapters ?? [])
          .map((c) => Math.trunc(c))
          .filter((c) => Number.isFinite(c) && c > 0),
      ),
    ).sort((a, b) => a - b);
    return normalized.length > 0
      ? `${prefix}global:${normalized.join('-')}`
      : `${prefix}global:1-2`;
  }

  if (mode === 'serial_story') {
    return chapter > 1 ? `${prefix}serial:1-${chapter}` : `${prefix}serial:1`;
  }

  return `${prefix}chapter:${chapter}`;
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
  const { data: payload, meta } = await callAiJsonWithMeta<T>(
    config,
    systemPrompt,
    userPrompt,
    validator,
    signal,
  );

  const resolvedProviderLabel =
    meta.route === 'fallback' ? `${meta.model}（备用容灾）` : buildProviderLabel(config);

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
      providerLabel: resolvedProviderLabel,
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
  mode: StoryMode | 'serial_story',
  config: AiProviderConfig,
  options?: {
    learnedWords?: WordEntry[];
    learnedChapters?: number[];
    previousWords?: WordEntry[];
    previousTitle?: string;
    force?: boolean;
    topicHint?: string;
    maxGlobalWords?: number;
    signal?: AbortSignal;
    database?: OpenDictDB;
    packId?: string;
  },
): Promise<AiCacheEntry<StoryPassagePayload>> {
  const database = options?.database ?? db;
  const learnedWords = options?.learnedWords ?? [];
  const previousWords = options?.previousWords ?? [];
  const isCrossChapterMode = mode === 'global_story' || mode === 'serial_story';

  const sampledGlobalWords = isCrossChapterMode
    ? selectGlobalStoryWords(
        learnedWords.length > 0 ? learnedWords : [...previousWords, ...words],
        options?.maxGlobalWords,
      )
    : [];

  const effectiveLearnedChapters =
    options?.learnedChapters !== undefined
      ? options.learnedChapters
      : sampledGlobalWords.length > 0
        ? Array.from(new Set(sampledGlobalWords.map((w) => w.chapter))).sort((a, b) => a - b)
        : undefined;

  const targetKey = getStoryTargetKey(
    mode,
    chapter,
    effectiveLearnedChapters,
    options?.packId,
  );
  const { systemPrompt, userPrompt } = buildStoryPassagePrompt(chapter, words, mode, {
    learnedWords: isCrossChapterMode ? sampledGlobalWords : options?.learnedWords,
    learnedChapters: effectiveLearnedChapters,
    previousWords: options?.previousWords,
    previousTitle: options?.previousTitle,
    topicHint: options?.topicHint,
    maxGlobalWords: options?.maxGlobalWords,
  });

  const fallbackChapters = isCrossChapterMode
    ? (() => {
        const fromLearned = Array.from(
          new Set(
            (effectiveLearnedChapters ?? [])
              .map((c) => Math.trunc(c))
              .filter((c) => Number.isFinite(c) && c > 0),
          ),
        ).sort((a, b) => a - b);
        if (fromLearned.length > 0) return fromLearned;
        const fromWords = Array.from(
          new Set(
            sampledGlobalWords
              .map((w) => w.chapter)
              .filter((c) => Number.isFinite(c) && c > 0),
          ),
        ).sort((a, b) => a - b);
        return fromWords.length > 0 ? fromWords : [1, 2];
      })()
    : Array.from(
        new Set([
          ...previousWords.map((w) => w.chapter),
          ...words.map((w) => w.chapter),
          chapter,
        ]),
      )
        .filter((c) => Number.isFinite(c) && c > 0)
        .sort((a, b) => a - b);

  const fallbackTargetWords = isCrossChapterMode
    ? Array.from(new Set(sampledGlobalWords.map((w) => w.word)))
    : Array.from(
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

function isPlaceholderText(text?: string): boolean {
  if (!text || !text.trim()) return true;
  const trimmed = text.trim();
  return trimmed.includes('待补全') || trimmed.startsWith('多源核验释义参考：');
}

function isRoughLetterStructure(structure: string | undefined, word: string): boolean {
  if (!structure || !structure.trim()) return true;
  const trimmed = structure.trim();
  if (trimmed.toLowerCase() === word.trim().toLowerCase()) return true;
  // Heuristic output from buildLetterStructureHeuristic lacks Chinese morpheme glosses
  return !/[\u4e00-\u9fa5]/.test(trimmed);
}

/**
 * Use BYOK AI to enrich missing or rough fields among the 9 standard Admin word attributes
 * (`letterStructure`, `phonetics`, `pos`, `posMeanings`, `frequency`, `collocations`,
 * `examples`, `derivatives`, `aiExplanation`) with strict schema validation and honest `AiClientError`.
 */
export async function enrichWordAttributesWithAi(
  word: string,
  partial: Partial<AdminDraftWordAttributes>,
  config: AiProviderConfig,
  signal?: AbortSignal,
): Promise<Partial<AdminDraftWordAttributes>> {
  const cleanWord = word.trim();
  if (!cleanWord) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      '待补全的英文单词不能为空',
      '请先输入有效的英文单词，再执行 AI 属性补全。',
    );
  }

  const { systemPrompt, userPrompt } = buildAdminWordEnrichPrompt(cleanWord, partial);
  const aiResult = await callAiJson<Partial<AdminDraftWordAttributes>>(
    config,
    systemPrompt,
    userPrompt,
    (raw) => validateAdminWordEnrichPayload(raw, cleanWord),
    signal,
  );

  const merged: Partial<AdminDraftWordAttributes> = {
    ...partial,
    word: partial.word?.trim() || cleanWord,
  };

  if (aiResult.letterStructure && isRoughLetterStructure(partial.letterStructure, cleanWord)) {
    merged.letterStructure = aiResult.letterStructure;
  } else if (!merged.letterStructure && aiResult.letterStructure) {
    merged.letterStructure = aiResult.letterStructure;
  }

  if (aiResult.phonetics || partial.phonetics) {
    const uk = partial.phonetics?.uk?.trim() || aiResult.phonetics?.uk?.trim() || undefined;
    const us = partial.phonetics?.us?.trim() || aiResult.phonetics?.us?.trim() || undefined;
    merged.phonetics = {
      ...(uk ? { uk } : {}),
      ...(us ? { us } : {}),
    };
  }

  const partialPosMeaningsRough =
    !partial.posMeanings ||
    partial.posMeanings.length === 0 ||
    partial.posMeanings.some((m) => isPlaceholderText(m.meaning));

  if (partialPosMeaningsRough && aiResult.posMeanings && aiResult.posMeanings.length > 0) {
    merged.posMeanings = aiResult.posMeanings;
    if (aiResult.pos && aiResult.pos.length > 0) {
      merged.pos = aiResult.pos;
    } else {
      merged.pos = Array.from(new Set(aiResult.posMeanings.map((m) => m.pos)));
    }
  } else if ((!partial.pos || partial.pos.length === 0) && aiResult.pos && aiResult.pos.length > 0) {
    merged.pos = aiResult.pos;
  }

  const resolvedFreq = partial.frequency ?? aiResult.frequency;
  if (resolvedFreq) {
    merged.frequency = resolvedFreq;
    merged.isHighFreq = resolvedFreq === 'high';
  }

  const partialTopicsGeneric =
    !partial.topics ||
    partial.topics.length === 0 ||
    (partial.topics.length === 1 && partial.topics[0] === 'general');
  if (partialTopicsGeneric && aiResult.topics && aiResult.topics.length > 0) {
    merged.topics = aiResult.topics;
  }

  const partialCollocationsRough =
    !partial.collocations ||
    partial.collocations.length === 0 ||
    partial.collocations.every((c) => isPlaceholderText(c.meaning));
  if (partialCollocationsRough && aiResult.collocations && aiResult.collocations.length > 0) {
    merged.collocations = aiResult.collocations;
  }

  const partialExamplesRough =
    !partial.examples ||
    partial.examples.length === 0 ||
    partial.examples.some((e) => isPlaceholderText(e.translation));
  if (partialExamplesRough && aiResult.examples && aiResult.examples.length > 0) {
    merged.examples = aiResult.examples;
  }

  if ((!partial.derivatives || partial.derivatives.length === 0) && aiResult.derivatives?.length) {
    merged.derivatives = aiResult.derivatives;
  }

  if (isPlaceholderText(partial.aiExplanation) && aiResult.aiExplanation) {
    merged.aiExplanation = aiResult.aiExplanation;
  }

  return merged;
}
