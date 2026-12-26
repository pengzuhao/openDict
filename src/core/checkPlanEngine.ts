import { db, normalizeWordId, saveCheckPlan, type OpenDictDB } from '../db';
import type {
  AiCheckPlan,
  AiProviderConfig,
  CheckPlanItem,
  CheckQuestionType,
  WordEntry,
} from '../types';
import { AiClientError, callAiJson, validateAiConfig } from './aiClient';
import { buildProviderLabel } from './aiCacheService';

export const ALL_CHECK_QUESTION_TYPES: readonly CheckQuestionType[] = [
  'audio_spelling',
  'en_to_meaning',
  'meaning_to_spelling',
] as const;

export const CHECK_QUESTION_TYPE_LABELS: Record<CheckQuestionType, string> = {
  audio_spelling: '听发音拼写',
  en_to_meaning: '看英语复习语义',
  meaning_to_spelling: '看语义拼写',
};

const DEFAULT_MAX_ITEMS = 12;
const VALID_QUESTION_TYPE_SET = new Set<string>(ALL_CHECK_QUESTION_TYPES);
const VALID_PRIORITY_SET = new Set<string>(['high', 'medium', 'normal']);

interface PrioritizedCandidate {
  word: WordEntry;
  tier: 1 | 2 | 3 | 4 | 5;
  priority: CheckPlanItem['priority'];
  reason: string;
}

function compareWithinTier(a: WordEntry, b: WordEntry): number {
  const lapsesDiff = (b.srs?.lapses ?? 0) - (a.srs?.lapses ?? 0);
  if (lapsesDiff !== 0) return lapsesDiff;

  const freqRank = (w: WordEntry): number =>
    w.frequency === 'high' || w.isHighFreq ? 2 : w.frequency === 'medium' ? 1 : 0;
  const freqDiff = freqRank(b) - freqRank(a);
  if (freqDiff !== 0) return freqDiff;

  const chDiff = a.chapter - b.chapter;
  if (chDiff !== 0) return chDiff;

  const orderDiff = a.orderInChapter - b.orderInChapter;
  if (orderDiff !== 0) return orderDiff;

  return a.id.localeCompare(b.id);
}

function rankCandidates(words: WordEntry[]): {
  candidates: PrioritizedCandidate[];
  counts: { forgot: number; fuzzy: number; wordbookOther: number; learned: number; fallback: number };
} {
  const forgot: WordEntry[] = [];
  const fuzzy: WordEntry[] = [];
  const wordbookOther: WordEntry[] = [];
  const learned: WordEntry[] = [];

  for (const w of words) {
    if (w.inWordbook) {
      if (w.bookStatus === 'forgot') {
        forgot.push(w);
      } else if (w.bookStatus === 'fuzzy') {
        fuzzy.push(w);
      } else {
        // known or newly added to wordbook
        wordbookOther.push(w);
      }
    } else if (w.learnedInChapter === true) {
      learned.push(w);
    }
  }

  forgot.sort(compareWithinTier);
  fuzzy.sort(compareWithinTier);
  wordbookOther.sort(compareWithinTier);
  learned.sort(compareWithinTier);

  const candidates: PrioritizedCandidate[] = [
    ...forgot.map((word): PrioritizedCandidate => ({
      word,
      tier: 1,
      priority: 'high',
      reason: '生词本标记「忘记」，高优先抽查',
    })),
    ...fuzzy.map((word): PrioritizedCandidate => ({
      word,
      tier: 2,
      priority: 'high',
      reason: '生词本标记「模糊」，巩固防遗忘',
    })),
    ...wordbookOther.map((word): PrioritizedCandidate => ({
      word,
      tier: 3,
      priority: 'medium',
      reason: '生词本复习抽查',
    })),
    ...learned.map((word): PrioritizedCandidate => ({
      word,
      tier: 4,
      priority: 'normal',
      reason: '已学章节回溯抽查',
    })),
  ];

  let fallbackCount = 0;
  if (candidates.length === 0 && words.length > 0) {
    const minChapter = words.reduce((min, w) => Math.min(min, w.chapter), words[0]!.chapter);
    const firstChapterWords = words
      .filter((w) => w.chapter === minChapter)
      .sort(compareWithinTier);
    const fallbackPool = firstChapterWords.length > 0 ? firstChapterWords : [...words].sort(compareWithinTier);

    for (const word of fallbackPool) {
      candidates.push({
        word,
        tier: 5,
        priority: 'normal',
        reason: '体验抽查示例',
      });
    }
    fallbackCount = fallbackPool.length;
  }

  return {
    candidates,
    counts: {
      forgot: forgot.length,
      fuzzy: fuzzy.length,
      wordbookOther: wordbookOther.length,
      learned: learned.length,
      fallback: fallbackCount,
    },
  };
}

function makePlanId(origin: 'local' | 'ai'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `plan:${origin}:${Date.now()}-${rand}`;
}

/**
 * Deterministic smart local spot-check planner (no network/AI required).
 * Prioritizes: wordbook forgot > wordbook fuzzy > wordbook known/new > learnedInChapter > Chapter 1 demo fallback,
 * and evenly distributes all 3 V1 question types (`audio_spelling`, `en_to_meaning`, `meaning_to_spelling`).
 */
export function buildLocalCheckPlan(
  words: WordEntry[],
  maxItems: number = DEFAULT_MAX_ITEMS,
): AiCheckPlan {
  const limit = Math.max(1, Math.trunc(maxItems || DEFAULT_MAX_ITEMS));
  const { candidates, counts } = rankCandidates(words);
  const selected = candidates.slice(0, limit);

  const items: CheckPlanItem[] = selected.map((candidate, index) => ({
    id: `item:${index}:${candidate.word.id}`,
    wordId: candidate.word.id,
    word: candidate.word.word,
    type: ALL_CHECK_QUESTION_TYPES[index % ALL_CHECK_QUESTION_TYPES.length]!,
    reason: candidate.reason,
    priority: candidate.priority,
    completed: false,
  }));

  const isFallbackDemo = counts.fallback > 0;
  const title = isFallbackDemo
    ? `体验抽查计划（${items.length} 词 · 3 维题型）`
    : `智能分层抽查计划（${items.length} 词 · 3 维题型）`;

  const summaryParts: string[] = [];
  if (isFallbackDemo) {
    summaryParts.push('尚未产生已学章节或生词本记录，已自动选取首章高频词生成 3 维体验抽查计划');
  } else {
    const selectedForgot = selected.filter((c) => c.tier === 1).length;
    const selectedFuzzy = selected.filter((c) => c.tier === 2).length;
    const selectedWordbook = selected.filter((c) => c.tier === 3).length;
    const selectedLearned = selected.filter((c) => c.tier === 4).length;

    if (selectedForgot > 0) summaryParts.push(`忘记词 ${selectedForgot} 个`);
    if (selectedFuzzy > 0) summaryParts.push(`模糊词 ${selectedFuzzy} 个`);
    if (selectedWordbook > 0) summaryParts.push(`生词本复习 ${selectedWordbook} 个`);
    if (selectedLearned > 0) summaryParts.push(`已学章节回溯 ${selectedLearned} 个`);
  }

  const summary = isFallbackDemo
    ? `${summaryParts[0]}，均衡覆盖「听发音拼写 / 看英语复习语义 / 看语义拼写」。`
    : `本次按遗忘风险优先编排（${summaryParts.join(' · ')}），均衡覆盖「听发音拼写 / 看英语复习语义 / 看语义拼写」3 种抽查模式。`;

  return {
    id: makePlanId('local'),
    title,
    summary,
    createdAt: new Date().toISOString(),
    origin: 'local',
    providerLabel: '本地智能规划引擎',
    items,
  };
}

export function isAiConfigReady(config?: AiProviderConfig | null): boolean {
  if (!config) return false;
  try {
    validateAiConfig(config);
    return true;
  } catch {
    return false;
  }
}

function buildAiCheckPlanPrompt(
  candidates: PrioritizedCandidate[],
  maxItems: number,
): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    '你是 OpenDict 雅思词汇 AI 抽查计划规划师。',
    '请根据学习者的生词本打标（forgot 忘记 > fuzzy 模糊 > 生词本其余词 > 已学章节回溯）编排一份个性化抽查计划。',
    '请严格输出以下合法 JSON 对象，不要输出任何额外说明：',
    '{',
    '  "title": "简短中文计划标题",',
    '  "summary": "1-2 句中文计划导语，说明本次抽查重点与题型安排",',
    '  "items": [',
    '    {',
    '      "wordId": "必须完全匹配下方候选清单中的 wordId",',
    '      "type": "audio_spelling" 或 "en_to_meaning" 或 "meaning_to_spelling",',
    '      "reason": "15字以内简短中文抽查理由",',
    '      "priority": "high" 或 "medium" 或 "normal"',
    '    }',
    '  ]',
    '}',
    '严格要求：',
    '1. 每个 item 的 wordId 必须严格来自候选清单，绝对禁止编造不存在的 wordId；不要重复选择同一个 wordId。',
    '2. type 必须均衡覆盖 3 种题型：audio_spelling（听发音拼写）、en_to_meaning（看英语复习语义）、meaning_to_spelling（看语义拼写）。',
    `3. 抽查条数最多 ${maxItems} 条，优先安排 forgot 与 fuzzy 词条。`,
  ].join('\n');

  const pool = candidates.slice(0, Math.max(maxItems * 3, 30));
  const candidateLines = pool.map((c) => {
    const meaning = c.word.posMeanings[0]?.meaning ?? '';
    const statusTag = c.word.inWordbook
      ? `wordbook:${c.word.bookStatus}`
      : c.word.learnedInChapter
        ? 'learned_in_chapter'
        : 'demo';
    return `- wordId="${c.word.id}" | word="${c.word.word}" | pos=${c.word.pos.join('/')} | freq=${c.word.frequency} | status=${statusTag} | lapses=${c.word.srs?.lapses ?? 0} | meaning="${meaning}"`;
  });

  const userPrompt = [
    `请从以下 ${pool.length} 个候选词条中挑选最多 ${maxItems} 词，生成覆盖 3 种题型的个性化 AI 抽查计划 JSON：`,
    '',
    ...candidateLines,
  ].join('\n');

  return { systemPrompt, userPrompt };
}

function validateAiCheckPlanPayload(
  raw: unknown,
  wordsById: Map<string, WordEntry>,
  maxItems: number,
  config: AiProviderConfig,
): AiCheckPlan {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      'AI 抽查计划返回格式必须为 JSON 对象',
      '请重试生成，或改用「一键生成抽查计划」本地模式。',
    );
  }

  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : '';
  const summary = typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim() : '';

  if (!title) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      'AI 抽查计划缺少必填字段 "title"',
      '请点击重新生成，或切换模型。',
    );
  }
  if (!summary) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      'AI 抽查计划缺少必填字段 "summary"',
      '请点击重新生成，或切换模型。',
    );
  }
  if (!Array.isArray(obj.items) || obj.items.length === 0) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      'AI 抽查计划字段 "items" 必须为非空数组',
      'AI 未返回抽查条目，请重试或使用本地智能规划。',
    );
  }

  const seenWordIds = new Set<string>();
  const items: CheckPlanItem[] = [];

  for (let idx = 0; idx < obj.items.length; idx++) {
    const rawItem = obj.items[idx];
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        `AI 抽查计划条目[${idx}] 必须为对象`,
        '请点击重新生成。',
      );
    }
    const rec = rawItem as Record<string, unknown>;
    const wordId = typeof rec.wordId === 'string' ? rec.wordId.trim() : '';
    if (!wordId) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        `AI 抽查计划条目[${idx}] 缺少 wordId`,
        '请点击重新生成。',
      );
    }
    const matchedWord = wordsById.get(wordId) ?? wordsById.get(normalizeWordId(wordId));
    if (!matchedWord) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        `AI 抽查计划引用了不存在的词条 wordId "${wordId}"`,
        'AI 输出了词库外的词条，已拦截；请重新生成或改用本地智能规划。',
      );
    }

    const rawType = typeof rec.type === 'string' ? rec.type.trim() : '';
    if (!VALID_QUESTION_TYPE_SET.has(rawType)) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        `AI 抽查计划条目[${idx}] 包含不支持的题型 "${rawType}"`,
        '仅支持 audio_spelling / en_to_meaning / meaning_to_spelling。',
      );
    }

    const reason =
      typeof rec.reason === 'string' && rec.reason.trim()
        ? rec.reason.trim()
        : '';
    if (!reason) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        `AI 抽查计划条目[${idx}] 缺少抽查理由 "reason"`,
        '请点击重新生成。',
      );
    }

    let priority: CheckPlanItem['priority'];
    if (rec.priority === undefined || rec.priority === null) {
      priority =
        matchedWord.inWordbook &&
        (matchedWord.bookStatus === 'forgot' || matchedWord.bookStatus === 'fuzzy')
          ? 'high'
          : matchedWord.inWordbook
            ? 'medium'
            : 'normal';
    } else if (typeof rec.priority === 'string' && VALID_PRIORITY_SET.has(rec.priority.trim())) {
      priority = rec.priority.trim() as CheckPlanItem['priority'];
    } else {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        `AI 抽查计划条目[${idx}] 包含无效优先级 "${String(rec.priority)}"`,
        '仅支持 high / medium / normal。',
      );
    }

    if (seenWordIds.has(matchedWord.id)) {
      continue;
    }
    seenWordIds.add(matchedWord.id);

    items.push({
      id: `item:${items.length}:${matchedWord.id}`,
      wordId: matchedWord.id,
      word: matchedWord.word,
      type: rawType as CheckQuestionType,
      reason,
      priority,
      completed: false,
    });

    if (items.length >= maxItems) {
      break;
    }
  }

  if (items.length === 0) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      'AI 抽查计划未包含有效抽查条目',
      '请重试生成或使用本地智能规划。',
    );
  }

  return {
    id: makePlanId('ai'),
    title,
    summary,
    createdAt: new Date().toISOString(),
    origin: 'ai',
    providerLabel: buildProviderLabel(config),
    items,
  };
}

/**
 * Generate and persist an AI or smart-local spot-check plan covering all 3 V1 question types.
 * - When `preferAi` is true and valid AI config exists (or Ollama), calls BYOK AI, validates every
 *   returned `wordId` exists in `words`, persists via `saveCheckPlan()`, and returns the plan
 *   (throwing honest `AiClientError` on failure).
 * - If `requireAi` is true and AI config is invalid/missing, throws honest `AiClientError('MISSING_CONFIG')`.
 * - Otherwise builds the deterministic smart local plan (`origin: 'local'`), persists via `saveCheckPlan()`,
 *   and returns it immediately.
 */
export async function generateCheckPlan(
  words: WordEntry[],
  config: AiProviderConfig,
  options?: {
    maxItems?: number;
    preferAi?: boolean;
    requireAi?: boolean;
    signal?: AbortSignal;
    database?: OpenDictDB;
  },
): Promise<AiCheckPlan> {
  const database = options?.database ?? db;
  const maxItems = Math.max(1, Math.trunc(options?.maxItems || DEFAULT_MAX_ITEMS));

  if (options?.requireAi) {
    validateAiConfig(config);
  }

  const shouldUseAi = Boolean((options?.preferAi || options?.requireAi) && isAiConfigReady(config));

  if (shouldUseAi) {
    const { candidates } = rankCandidates(words);
    if (candidates.length === 0) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '当前词库为空，无法生成 AI 抽查计划',
        '请先等待内置词库加载完成或导入词条后再试。',
      );
    }

    const wordsById = new Map(words.map((w) => [w.id, w]));
    const { systemPrompt, userPrompt } = buildAiCheckPlanPrompt(candidates, maxItems);
    const plan = await callAiJson<AiCheckPlan>(
      config,
      systemPrompt,
      userPrompt,
      (raw) => validateAiCheckPlanPayload(raw, wordsById, maxItems, config),
      options?.signal,
    );

    await saveCheckPlan(plan, database);
    return plan;
  }

  const localPlan = buildLocalCheckPlan(words, maxItems);
  await saveCheckPlan(localPlan, database);
  return localPlan;
}

function extractPrimaryMeaning(word: WordEntry): string {
  for (const pm of word.posMeanings) {
    const m = pm.meaning?.trim();
    if (m && !m.includes('待补全')) {
      return m;
    }
  }
  return '';
}

function deterministicHash(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Generate distinct plausible Chinese meanings from other words for the `en_to_meaning`
 * 4-option quick-review mode. Safely handles small vocabularies (`allWords.length < 4`),
 * never loops infinitely, and never duplicates any meaning of the target word.
 */
export function buildDistractorMeanings(
  targetWord: WordEntry,
  allWords: WordEntry[],
  count = 3,
): string[] {
  const desired = Math.max(0, Math.trunc(count));
  if (desired === 0 || !Array.isArray(allWords) || allWords.length <= 1) {
    return [];
  }

  const usedMeanings = new Set<string>();
  const targetPrimary = extractPrimaryMeaning(targetWord);
  if (targetPrimary) {
    usedMeanings.add(targetPrimary.toLowerCase());
  }
  for (const pm of targetWord.posMeanings ?? []) {
    const m = pm.meaning?.trim();
    if (m && !m.includes('待补全')) {
      usedMeanings.add(m.toLowerCase());
    }
  }

  const targetPosSet = new Set(targetWord.pos ?? []);
  const targetTopicSet = new Set(targetWord.topics ?? []);
  const targetWordLower = targetWord.word.trim().toLowerCase();

  const scored = allWords
    .filter((w) => w.id !== targetWord.id && w.word.trim().toLowerCase() !== targetWordLower)
    .map((w) => {
      const meaning = extractPrimaryMeaning(w);
      if (!meaning) return null;

      const samePos = (w.pos ?? []).some((p) => targetPosSet.has(p));
      const sameChapter = w.chapter === targetWord.chapter;
      const sameTopic = (w.topics ?? []).some((t) => targetTopicSet.has(t));

      let plausibility = 0;
      if (samePos) plausibility += 4;
      if (sameChapter) plausibility += 2;
      if (sameTopic) plausibility += 1;

      const tieBreak = deterministicHash(`${targetWord.id}:${w.id}`);
      return { meaning, plausibility, tieBreak };
    })
    .filter((entry): entry is { meaning: string; plausibility: number; tieBreak: number } => entry !== null);

  if (scored.length === 0) {
    return [];
  }

  scored.sort((a, b) => {
    if (b.plausibility !== a.plausibility) return b.plausibility - a.plausibility;
    return a.tieBreak - b.tieBreak;
  });

  const maxAvailable = Math.min(desired, scored.length);
  const distractors: string[] = [];
  for (const item of scored) {
    const key = item.meaning.toLowerCase();
    if (usedMeanings.has(key)) continue;
    usedMeanings.add(key);
    distractors.push(item.meaning);
    if (distractors.length >= maxAvailable) {
      break;
    }
  }

  return distractors;
}

/**
 * Reset all per-item completion/accuracy flags and plan-level `completedAt` timestamp
 * in `db.checkPlans` so rerunning a plan starts from a completely clean slate.
 */
export async function resetCheckPlanProgress(
  planId: string,
  database: OpenDictDB = db,
): Promise<AiCheckPlan | undefined> {
  let resetPlan: AiCheckPlan | undefined;

  await database.transaction('rw', database.checkPlans, async () => {
    const existing = await database.checkPlans.get(planId);
    if (!existing) {
      resetPlan = undefined;
      return;
    }

    const nextItems: CheckPlanItem[] = existing.items.map((item) => {
      const { isCorrect: _clearedIsCorrect, ...rest } = item;
      return {
        ...rest,
        completed: false,
      };
    });

    const { completedAt: _clearedCompletedAt, ...planRest } = existing;
    resetPlan = {
      ...planRest,
      items: nextItems,
    };

    await database.checkPlans.put(resetPlan);
  });

  return resetPlan;
}

/**
 * Persist completion status & accuracy for a single check plan item in `db.checkPlans`.
 * Automatically stamps `completedAt` once all items in the plan are completed.
 */
export async function updateCheckPlanItemResult(
  planId: string,
  itemId: string,
  isCorrect: boolean,
  database: OpenDictDB = db,
): Promise<AiCheckPlan | undefined> {
  let updatedPlan: AiCheckPlan | undefined;

  await database.transaction('rw', database.checkPlans, async () => {
    const existing = await database.checkPlans.get(planId);
    if (!existing) {
      updatedPlan = undefined;
      return;
    }

    let matched = false;
    const nextItems = existing.items.map((item) => {
      if (item.id === itemId) {
        matched = true;
        return {
          ...item,
          completed: true,
          isCorrect,
        };
      }
      return item;
    });

    if (!matched) {
      updatedPlan = existing;
      return;
    }

    const allCompleted = nextItems.length > 0 && nextItems.every((item) => item.completed === true);
    updatedPlan = {
      ...existing,
      items: nextItems,
      completedAt: allCompleted
        ? (existing.completedAt ?? new Date().toISOString())
        : existing.completedAt,
    };

    await database.checkPlans.put(updatedPlan);
  });

  return updatedPlan;
}
