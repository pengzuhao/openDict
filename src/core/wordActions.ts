import { db, normalizeWordId, type OpenDictDB } from '../db';
import type {
  AdminDraftWordAttributes,
  AiProviderConfig,
  PosMeaning,
  PosTag,
  WordDerivative,
  WordEntry,
  WordMnemonic,
} from '../types';
import { enrichWordAttributesWithAi } from './aiCacheService';
import { normalizePosToken, splitCompoundPos } from './posParser';
import { computeNextChapterSlot } from './publishPipeline';
import { createInitialSrs, formatLocalDate, toggleWordbookMembership } from './srs';

const AUTO_MNEMONIC_MAX_CHARS = 120;

function trimConciseMnemonic(raw: string, maxChars: number = AUTO_MNEMONIC_MAX_CHARS): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= maxChars) return normalized;

  const sliced = normalized.slice(0, maxChars);
  const lastPunctuation = Math.max(
    sliced.lastIndexOf('。'),
    sliced.lastIndexOf('；'),
    sliced.lastIndexOf('！'),
    sliced.lastIndexOf('. '),
    sliced.lastIndexOf('，'),
  );
  if (lastPunctuation >= Math.floor(maxChars * 0.5)) {
    return sliced.slice(0, lastPunctuation + 1).trim();
  }
  return `${sliced.slice(0, maxChars - 1).trim()}…`;
}

function resolveDerivativePosTags(rawPos: string): PosTag[] {
  const direct = normalizePosToken(rawPos);
  if (direct) return [direct];
  const parts = splitCompoundPos(rawPos);
  if (parts.length > 0) return Array.from(new Set(parts));
  return ['n.'];
}

function isRoughLetterStructureValue(structure: string | undefined, word: string): boolean {
  if (!structure || !structure.trim()) return true;
  return structure.trim().toLowerCase() === word.trim().toLowerCase();
}

/**
 * Save or clear a word's structured mnemonic without marking `isUserEdited: true`
 * (NN-13: mnemonic is user learning state decoupled from static dictionary edits).
 */
export async function saveWordMnemonic(
  wordId: string,
  mnemonic: WordMnemonic | null,
  database: OpenDictDB = db,
  now: Date = new Date(),
): Promise<WordEntry | undefined> {
  const existing = await database.words.get(wordId);
  if (!existing) {
    return undefined;
  }

  const nowIso = now.toISOString();
  const cleanText = mnemonic?.text?.trim() ?? '';

  if (mnemonic === null || !cleanText) {
    const next: WordEntry = {
      ...existing,
      updatedAt: nowIso,
    };
    delete next.mnemonic;
    await database.words.put(next);
    return next;
  }

  const next: WordEntry = {
    ...existing,
    mnemonic: {
      type: mnemonic.type,
      text: cleanText,
      updatedAt: nowIso,
    },
    updatedAt: nowIso,
  };
  await database.words.put(next);
  return next;
}

/**
 * Look up a word anywhere in `database.words` by canonical normalized derivative term.
 */
export async function findWordByDerivativeTerm(
  term: string,
  database: OpenDictDB = db,
): Promise<WordEntry | undefined> {
  const id = normalizeWordId(term);
  if (!id) return undefined;
  return database.words.get(id);
}

export interface CollectDerivativeOptions {
  enriched?: Partial<AdminDraftWordAttributes>;
  addToWordbook?: boolean;
  database?: OpenDictDB;
  now?: Date;
}

/**
 * Collect a derivative into the `custom` pack with global deduplication (NN-14).
 * - If a word with the same `normalizeWordId(derivative.word)` already exists anywhere
 *   in `database.words`, returns `{ word: existing, created: false }` without overwriting
 *   its fields (optionally adding it to the wordbook when `addToWordbook: true`).
 * - Otherwise inserts a new entry into `packId: 'custom'` at the next 20-word chapter slot.
 */
export async function collectDerivativeToCustomPack(
  derivative: WordDerivative,
  options?: CollectDerivativeOptions,
): Promise<{ word: WordEntry; created: boolean }> {
  const database = options?.database ?? db;
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const today = formatLocalDate(now);
  const cleanWord = derivative.word.trim();
  const id = normalizeWordId(cleanWord);
  if (!id) {
    throw new Error('派生词不能为空');
  }

  return database.transaction('rw', database.words, async () => {
    const existing = await database.words.get(id);
    if (existing) {
      if (options?.addToWordbook && !existing.inWordbook) {
        const updated = await toggleWordbookMembership(existing.id, true, database, now);
        return { word: updated ?? existing, created: false };
      }
      return { word: existing, created: false };
    }

    const customWords = await database.words.where('packId').equals('custom').toArray();
    const { chapter, orderInChapter } = computeNextChapterSlot(customWords);
    const enriched = options?.enriched;

    const derivedPosTags = resolveDerivativePosTags(String(derivative.pos ?? ''));
    const fallbackMeaning = derivative.meaning?.trim() || '待补全释义';

    const posMeanings: PosMeaning[] =
      enriched?.posMeanings && enriched.posMeanings.length > 0
        ? enriched.posMeanings.map((m) => ({
            ...m,
            ...(m.collocations ? { collocations: [...m.collocations] } : {}),
          }))
        : [{ pos: derivedPosTags[0], meaning: fallbackMeaning }];

    const pos: PosTag[] =
      enriched?.pos && enriched.pos.length > 0
        ? Array.from(new Set(enriched.pos))
        : Array.from(new Set(posMeanings.map((m) => m.pos)));

    const frequency = enriched?.frequency ?? 'medium';
    const isHighFreq =
      typeof enriched?.isHighFreq === 'boolean' ? enriched.isHighFreq : frequency === 'high';

    const created: WordEntry = {
      id,
      word: cleanWord,
      chapter,
      orderInChapter,
      packId: 'custom',
      sourcePackIds: ['custom'],
      letterStructure: enriched?.letterStructure?.trim() || cleanWord,
      phonetics: {
        ...(enriched?.phonetics?.uk?.trim() ? { uk: enriched.phonetics.uk.trim() } : {}),
        ...(enriched?.phonetics?.us?.trim() ? { us: enriched.phonetics.us.trim() } : {}),
      },
      pos,
      posMeanings,
      frequency,
      isHighFreq,
      topics: enriched?.topics && enriched.topics.length > 0 ? [...enriched.topics] : ['general'],
      collocations: enriched?.collocations ? enriched.collocations.map((c) => ({ ...c })) : [],
      examples: enriched?.examples ? enriched.examples.map((e) => ({ ...e })) : [],
      derivatives: enriched?.derivatives ? enriched.derivatives.map((d) => ({ ...d })) : [],
      ...(enriched?.aiExplanation?.trim() ? { aiExplanation: enriched.aiExplanation.trim() } : {}),
      learnedInChapter: false,
      inWordbook: Boolean(options?.addToWordbook),
      bookStatus: 'new',
      srs: createInitialSrs(today),
      source: 'manual',
      publishedBy: 'admin_manual',
      isUserEdited: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await database.words.put(created);
    return { word: created, created: true };
  });
}

export interface EnrichWordInlineOptions {
  signal?: AbortSignal;
  database?: OpenDictDB;
  now?: Date;
}

/**
 * Call `enrichWordAttributesWithAi` (reusing primary/fallback routing) and merge only
 * missing fields into the word record in IndexedDB.
 * - Never overwrites existing non-empty examples, collocations, derivatives, aiExplanation,
 *   existing phonetic side, existing letterStructure breakdown, or user mnemonic.
 * - If `word.mnemonic` is empty and `aiResult.aiExplanation` is non-empty, derives a concise
 *   `root` mnemonic (max ~120 chars).
 * - Strictly preserves identity/pack/exam/SRS/progress/notes/`isUserEdited` fields.
 * - On AI error, rejects without touching IndexedDB so the existing word remains untouched.
 */
export async function enrichWordInlineAndPersist(
  word: WordEntry,
  aiConfig: AiProviderConfig,
  options?: EnrichWordInlineOptions,
): Promise<WordEntry> {
  const database = options?.database ?? db;
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();

  const partialInput: Partial<AdminDraftWordAttributes> = {
    word: word.word,
    letterStructure: word.letterStructure,
    phonetics: { ...word.phonetics },
    pos: [...word.pos],
    posMeanings: word.posMeanings.map((m) => ({
      ...m,
      ...(m.collocations ? { collocations: [...m.collocations] } : {}),
    })),
    frequency: word.frequency,
    isHighFreq: word.isHighFreq,
    topics: [...word.topics],
    collocations: word.collocations.map((c) => ({ ...c })),
    examples: word.examples.map((e) => ({ ...e })),
    derivatives: word.derivatives.map((d) => ({ ...d })),
    ...(word.aiExplanation ? { aiExplanation: word.aiExplanation } : {}),
  };

  // Run AI call BEFORE reading/mutating IndexedDB so failures never alter stored data
  const aiResult = await enrichWordAttributesWithAi(
    word.word,
    partialInput,
    aiConfig,
    options?.signal,
  );

  // Re-read the latest persisted record so concurrent progress changes are preserved
  const existing = (await database.words.get(word.id)) ?? word;

  const existingExamples = Array.isArray(existing.examples) ? existing.examples : [];
  const nextExamples =
    existingExamples.length > 0
      ? existingExamples
      : aiResult.examples && aiResult.examples.length > 0
        ? aiResult.examples.map((e) => ({ ...e }))
        : existingExamples;

  const existingDerivatives = Array.isArray(existing.derivatives) ? existing.derivatives : [];
  const nextDerivatives =
    existingDerivatives.length > 0
      ? existingDerivatives
      : aiResult.derivatives && aiResult.derivatives.length > 0
        ? aiResult.derivatives.map((d) => ({ ...d }))
        : existingDerivatives;

  const existingCollocations = Array.isArray(existing.collocations) ? existing.collocations : [];
  const nextCollocations =
    existingCollocations.length > 0
      ? existingCollocations
      : aiResult.collocations && aiResult.collocations.length > 0
        ? aiResult.collocations.map((c) => ({ ...c }))
        : existingCollocations;

  const nextAiExplanation = existing.aiExplanation?.trim()
    ? existing.aiExplanation
    : aiResult.aiExplanation?.trim() || existing.aiExplanation;

  const nextUk = existing.phonetics?.uk?.trim() || aiResult.phonetics?.uk?.trim() || undefined;
  const nextUs = existing.phonetics?.us?.trim() || aiResult.phonetics?.us?.trim() || undefined;
  const nextPhonetics = {
    ...(nextUk ? { uk: nextUk } : {}),
    ...(nextUs ? { us: nextUs } : {}),
  };

  const nextLetterStructure = isRoughLetterStructureValue(existing.letterStructure, existing.word)
    ? aiResult.letterStructure?.trim() || existing.letterStructure
    : existing.letterStructure;

  // Fill only missing `englishDef` on existing `posMeanings`, never overwriting meanings
  const nextPosMeanings: PosMeaning[] =
    existing.posMeanings.length > 0
      ? existing.posMeanings.map((m, idx) => {
          if (m.englishDef?.trim()) return m;
          const aiMatch =
            aiResult.posMeanings?.find((cand) => cand.pos === m.pos && cand.englishDef?.trim()) ??
            (aiResult.posMeanings && aiResult.posMeanings.length === existing.posMeanings.length
              ? aiResult.posMeanings[idx]
              : undefined);
          if (aiMatch?.englishDef?.trim()) {
            return { ...m, englishDef: aiMatch.englishDef.trim() };
          }
          return m;
        })
      : aiResult.posMeanings && aiResult.posMeanings.length > 0
        ? aiResult.posMeanings.map((m) => ({ ...m }))
        : existing.posMeanings;

  const hasExistingMnemonic = Boolean(existing.mnemonic?.text?.trim());
  const autoMnemonicText =
    !hasExistingMnemonic && aiResult.aiExplanation?.trim()
      ? trimConciseMnemonic(aiResult.aiExplanation)
      : '';

  const updated: WordEntry = {
    ...existing,
    // Strictly preserve identity, pack provenance, exam metadata, progress, notes, isUserEdited
    id: existing.id,
    packId: existing.packId,
    sourcePackIds: existing.sourcePackIds,
    examSkills: existing.examSkills,
    examSceneTag: existing.examSceneTag,
    examBoard: existing.examBoard,
    srs: existing.srs,
    inWordbook: existing.inWordbook,
    learnedInChapter: existing.learnedInChapter,
    chopped: existing.chopped,
    bookStatus: existing.bookStatus,
    notes: existing.notes,
    isUserEdited: existing.isUserEdited,
    // Merge only empty/missing enriched attributes
    letterStructure: nextLetterStructure,
    phonetics: nextPhonetics,
    posMeanings: nextPosMeanings,
    collocations: nextCollocations,
    examples: nextExamples,
    derivatives: nextDerivatives,
    ...(nextAiExplanation ? { aiExplanation: nextAiExplanation } : {}),
    ...(hasExistingMnemonic
      ? { mnemonic: existing.mnemonic }
      : autoMnemonicText
        ? {
            mnemonic: {
              type: 'root' as const,
              text: autoMnemonicText,
              updatedAt: nowIso,
            },
          }
        : {}),
    aiEnrichedAt: nowIso,
    updatedAt: nowIso,
  };

  await database.words.put(updated);
  return updated;
}
