import {
  ALL_IELTS_TOPICS,
  ALL_POS_TAGS,
  BUILTIN_CHAPTER_TITLES,
  TOPIC_LABELS,
  type AdminDraftWordAttributes,
  type IeltsTopic,
  type ParaphraseItem,
  type PosMeaning,
  type PosTag,
  type StoryMode,
  type StoryPassagePayload,
  type WordAnalysisPayload,
  type WordCollocationItem,
  type WordDerivative,
  type WordEntry,
  type WordExampleItem,
  type WordFrequency,
  type WordParaphrasePayload,
} from '../types';
import { AiClientError } from './aiClient';

export interface PromptPair {
  systemPrompt: string;
  userPrompt: string;
}

const VALID_POS_SET = new Set<string>(ALL_POS_TAGS);
const VALID_TOPIC_SET = new Set<string>(ALL_IELTS_TOPICS);

function asRecord(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      `${label} 必须为 JSON 对象`,
      '请重新生成，或切换指令遵循更稳定的模型。',
    );
  }
  return raw as Record<string, unknown>;
}

function requireNonEmptyString(
  obj: Record<string, unknown>,
  field: string,
  label: string,
): string {
  const val = obj[field];
  if (typeof val !== 'string' || !val.trim()) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      `${label} 缺少必填字段 "${field}"`,
      'AI 返回缺少必要字段，建议点击「重新生成」。',
    );
  }
  return val.trim();
}

function optionalString(obj: Record<string, unknown>, field: string): string | undefined {
  const val = obj[field];
  if (typeof val === 'string' && val.trim()) {
    return val.trim();
  }
  return undefined;
}

function requireStringArray(
  obj: Record<string, unknown>,
  field: string,
  label: string,
  minLength = 1,
): string[] {
  const val = obj[field];
  if (!Array.isArray(val)) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      `${label} 字段 "${field}" 必须为字符串数组`,
      'AI 返回的列表格式异常，建议点击「重新生成」。',
    );
  }
  const items = val
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);

  if (items.length < minLength) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      `${label} 字段 "${field}" 至少需要 ${minLength} 条有效内容`,
      'AI 返回内容不完整，建议点击「重新生成」。',
    );
  }
  return items;
}

function normalizePosTag(raw: unknown): PosTag | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (VALID_POS_SET.has(cleaned)) {
    return cleaned as PosTag;
  }
  const aliasMap: Record<string, PosTag> = {
    vt: 'vt.',
    'transitive verb': 'vt.',
    vi: 'vi.',
    'intransitive verb': 'vi.',
    v: 'v.',
    verb: 'v.',
    n: 'n.',
    noun: 'n.',
    adj: 'adj.',
    adjective: 'adj.',
    adv: 'adv.',
    adverb: 'adv.',
    prep: 'prep.',
    preposition: 'prep.',
    conj: 'conj.',
    conjunction: 'conj.',
    pron: 'pron.',
    pronoun: 'pron.',
    idiom: 'phrase',
  };
  return aliasMap[cleaned] ?? null;
}

function formatWordContext(word: WordEntry): string {
  const posList = word.pos.length > 0 ? word.pos.join(', ') : '未标词性';
  const meanings = word.posMeanings
    .map((m) => {
      const parts = [`${m.pos} ${m.meaning}`];
      if (m.pattern) parts.push(`用法: ${m.pattern}`);
      if (m.englishDef) parts.push(`EN: ${m.englishDef}`);
      return `- ${parts.join(' | ')}`;
    })
    .join('\n');
  const topics = word.topics.map((t) => TOPIC_LABELS[t] ?? t).join('、') || '学术通用';
  return [
    `目标词: ${word.word}`,
    `词性列表: ${posList}`,
    `雅思场景: ${topics}`,
    `当前词条释义:\n${meanings || '- 暂无'}`,
  ].join('\n');
}

function formatStoryWordLine(w: WordEntry): string {
  const posStr = w.pos.join('/') || 'vocab';
  const primary = w.posMeanings[0];
  const firstMeaning = primary?.meaning ?? '';
  const pattern = primary?.pattern ? ` | 用法: ${primary.pattern}` : '';
  const topCollocation =
    w.collocations?.[0]?.phrase || primary?.collocations?.[0] || '';
  const collocationText = topCollocation ? ` | 搭配: ${topCollocation}` : '';
  return `- ${w.word} (${posStr}): ${firstMeaning}${pattern}${collocationText}`;
}

export function buildWordAnalysisPrompt(word: WordEntry): PromptPair {
  const systemPrompt = [
    '你是一位资深雅思词汇与学术写作教研专家。',
    '请严格按照以下 JSON Schema 输出中文为主、例句与词形为英文的高质量词汇深度解析，不要输出任何额外说明文字或 Markdown 之外的废话：',
    '{',
    '  "word": "目标英文单词",',
    '  "etymology": "词根词缀拆解与源义串联（如 al- 加强 + levis 轻 -> 减轻/缓解）",',
    '  "memoryTip": "按词性对齐的核心记忆法与用法锚点（明确区分 vt. 及物 / vi. 不及物 / n. / adj. / adv. / prep.）",',
    '  "derivatives": [',
    '    { "word": "派生词", "pos": "n./adj./adv./vt./vi.", "meaning": "中文释义" }',
    '  ],',
    '  "collocations": [',
    '    { "phrase": "雅思高频搭配", "meaning": "中文释义", "example": "B2-C1 学术例句" }',
    '  ],',
    '  "usageWarning": "雅思写作/口语高频踩坑提醒（尤其是 vt. 直接接宾语 vs vi. 必配介词的常见中式错误）",',
    '  "ieltsContext": "在雅思阅读/写作/听力/口语中的典型语境与提分点"',
    '}',
    '要求：derivatives 提供 2-4 个真实高频派生词；collocations 提供 3-5 个实用雅思搭配；严格保证返回合法 JSON。',
  ].join('\n');

  const userPrompt = `请为以下雅思核心词生成深度解析 JSON：\n\n${formatWordContext(word)}`;

  return { systemPrompt, userPrompt };
}

export function validateWordAnalysisPayload(
  raw: unknown,
  expectedWord?: string,
): WordAnalysisPayload {
  const obj = asRecord(raw, '词条深度解析');

  const word =
    typeof obj.word === 'string' && obj.word.trim()
      ? obj.word.trim()
      : expectedWord?.trim() || requireNonEmptyString(obj, 'word', '词条深度解析');

  const etymology = requireNonEmptyString(obj, 'etymology', '词条深度解析');
  const memoryTip = requireNonEmptyString(obj, 'memoryTip', '词条深度解析');
  const ieltsContext = requireNonEmptyString(obj, 'ieltsContext', '词条深度解析');
  const usageWarning = optionalString(obj, 'usageWarning');

  if (!Array.isArray(obj.derivatives)) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      '词条深度解析字段 "derivatives" 必须为数组',
      'AI 返回的派生词结构异常，建议点击「重新生成」。',
    );
  }
  const derivatives: WordDerivative[] = obj.derivatives.map((item, idx) => {
    const rec = asRecord(item, `词形派生[${idx}]`);
    return {
      word: requireNonEmptyString(rec, 'word', `词形派生[${idx}]`),
      pos: requireNonEmptyString(rec, 'pos', `词形派生[${idx}]`),
      meaning: requireNonEmptyString(rec, 'meaning', `词形派生[${idx}]`),
    };
  });

  if (!Array.isArray(obj.collocations) || obj.collocations.length === 0) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      '词条深度解析字段 "collocations" 必须为非空数组',
      'AI 未返回高频搭配列表，建议点击「重新生成」。',
    );
  }
  const collocations: WordCollocationItem[] = obj.collocations.map((item, idx) => {
    const rec = asRecord(item, `高频搭配[${idx}]`);
    return {
      phrase: requireNonEmptyString(rec, 'phrase', `高频搭配[${idx}]`),
      meaning: requireNonEmptyString(rec, 'meaning', `高频搭配[${idx}]`),
      example: optionalString(rec, 'example'),
    };
  });

  return {
    word,
    etymology,
    memoryTip,
    derivatives,
    collocations,
    ...(usageWarning ? { usageWarning } : {}),
    ieltsContext,
  };
}

export function buildWordParaphrasePrompt(word: WordEntry): PromptPair {
  const primaryPos = word.pos[0] ?? word.posMeanings[0]?.pos ?? 'v.';
  const systemPrompt = [
    '你是一位雅思阅读同义替换（Paraphrasing）与写作 Band 8.0+ 词汇升级教练。',
    '请严格按与目标词完全一致的词性（POS 对齐，例如 vt. 只配 vt.，vi. 只配 vi.，adj. 只配 adj.）输出 JSON，不要输出任何额外解释：',
    '{',
    '  "word": "目标词",',
    '  "pos": "目标词主词性（如 vt. / vi. / n. / adj. / adv. / prep.）",',
    '  "basicSynonyms": ["同词性常见基础词1", "基础词2", "基础词3"],',
    '  "advancedParaphrases": [',
    '    {',
    '      "word": "Band 7-8+ 高分替换词",',
    '      "pos": "严格一致的词性",',
    '      "band": "Band 7.5" 或 "Band 8.0" 或 "Band 8.5",',
    '      "meaning": "精准中文释义",',
    '      "nuance": "语境/语气/搭配细微差别说明",',
    '      "example": "雅思学术写作或阅读例句"',
    '    }',
    '  ],',
    '  "writingUpgrade": {',
    '    "basicSentence": "使用基础词的 Band 6.0 普通句",',
    '    "band8Sentence": "升级为目标词或高分平替词的 Band 8.0 学术句"',
    '  }',
    '}',
    '要求：basicSynonyms 2-5 个；advancedParaphrases 3-4 个且严格保持词性一致；所有内容必须真实自然。',
  ].join('\n');

  const userPrompt = [
    `请为以下雅思词条生成严格按词性（优先对齐 ${primaryPos}）的同义基础词与 Band 7-8+ 高分平替 JSON：`,
    '',
    formatWordContext(word),
  ].join('\n');

  return { systemPrompt, userPrompt };
}

export function validateWordParaphrasePayload(
  raw: unknown,
  expectedWord?: string,
): WordParaphrasePayload {
  const obj = asRecord(raw, '同词性高分平替');

  const word =
    typeof obj.word === 'string' && obj.word.trim()
      ? obj.word.trim()
      : expectedWord?.trim() || requireNonEmptyString(obj, 'word', '同词性高分平替');

  const pos = requireNonEmptyString(obj, 'pos', '同词性高分平替');
  const basicSynonyms = requireStringArray(obj, 'basicSynonyms', '同词性高分平替', 1);

  if (!Array.isArray(obj.advancedParaphrases) || obj.advancedParaphrases.length === 0) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      '同词性高分平替字段 "advancedParaphrases" 必须为非空数组',
      'AI 未返回高分替换词列表，建议点击「重新生成」。',
    );
  }

  const advancedParaphrases: ParaphraseItem[] = obj.advancedParaphrases.map((item, idx) => {
    const rec = asRecord(item, `高分平替[${idx}]`);
    return {
      word: requireNonEmptyString(rec, 'word', `高分平替[${idx}]`),
      pos: requireNonEmptyString(rec, 'pos', `高分平替[${idx}]`),
      band: requireNonEmptyString(rec, 'band', `高分平替[${idx}]`),
      meaning: requireNonEmptyString(rec, 'meaning', `高分平替[${idx}]`),
      nuance: requireNonEmptyString(rec, 'nuance', `高分平替[${idx}]`),
      example: requireNonEmptyString(rec, 'example', `高分平替[${idx}]`),
    };
  });

  let writingUpgrade: WordParaphrasePayload['writingUpgrade'];
  if (obj.writingUpgrade !== undefined && obj.writingUpgrade !== null) {
    const upgradeRec = asRecord(obj.writingUpgrade, '写作升格示例');
    writingUpgrade = {
      basicSentence: requireNonEmptyString(upgradeRec, 'basicSentence', '写作升格示例'),
      band8Sentence: requireNonEmptyString(upgradeRec, 'band8Sentence', '写作升格示例'),
    };
  }

  return {
    word,
    pos,
    basicSynonyms,
    advancedParaphrases,
    ...(writingUpgrade ? { writingUpgrade } : {}),
  };
}

export const DEFAULT_GLOBAL_STORY_MAX_WORDS = 24;

function deduplicateWords(words: WordEntry[]): WordEntry[] {
  const seen = new Set<string>();
  const out: WordEntry[] = [];
  for (const w of words) {
    const key = w.id || w.word.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(w);
    }
  }
  return out;
}

function getGlobalStoryPriorityRank(word: WordEntry): number {
  if (word.inWordbook) {
    if (word.bookStatus === 'forgot') return 0;
    if (word.bookStatus === 'fuzzy') return 1;
    return 2;
  }
  return 3;
}

function compareGlobalStoryPriority(a: WordEntry, b: WordEntry): number {
  const rankDiff = getGlobalStoryPriorityRank(a) - getGlobalStoryPriorityRank(b);
  if (rankDiff !== 0) return rankDiff;

  const lapsesDiff = (b.srs?.lapses ?? 0) - (a.srs?.lapses ?? 0);
  if (lapsesDiff !== 0) return lapsesDiff;

  const freqRank = (w: WordEntry): number =>
    w.frequency === 'high' || w.isHighFreq ? 2 : w.frequency === 'medium' ? 1 : 0;
  const freqDiff = freqRank(b) - freqRank(a);
  if (freqDiff !== 0) return freqDiff;

  const orderDiff = (a.orderInChapter ?? 0) - (b.orderInChapter ?? 0);
  if (orderDiff !== 0) return orderDiff;

  return (a.id || a.word).localeCompare(b.id || b.word);
}

function compareChapterOrder(a: WordEntry, b: WordEntry): number {
  const chDiff = a.chapter - b.chapter;
  if (chDiff !== 0) return chDiff;
  const orderDiff = (a.orderInChapter ?? 0) - (b.orderInChapter ?? 0);
  if (orderDiff !== 0) return orderDiff;
  return (a.id || a.word).localeCompare(b.id || b.word);
}

/**
 * Deterministically select words for a cross-chapter Global Story prompt:
 * 1. Strictly considers ONLY truly learned words (`w.learnedInChapter === true`),
 *    falling back to `words` only when 0 words are learned (e.g. curated demo preview).
 * 2. Caps selection to `maxWords` (default 24) to prevent prompt token blow-up across
 *    5+ chapters / 100+ words, ensuring every learned chapter is represented while
 *    prioritizing Wordbook `forgot` and `fuzzy` words first.
 */
export function selectGlobalStoryWords(
  words: WordEntry[],
  maxWords: number = DEFAULT_GLOBAL_STORY_MAX_WORDS,
): WordEntry[] {
  const limit = Math.trunc(maxWords);
  if (!Array.isArray(words) || words.length === 0 || limit <= 0) {
    return [];
  }

  const unique = deduplicateWords(words);
  const learnedOnly = unique.filter((w) => w.learnedInChapter === true);
  const pool = learnedOnly.length > 0 ? learnedOnly : unique;

  if (pool.length <= limit) {
    return [...pool].sort(compareChapterOrder);
  }

  const buckets = new Map<number, WordEntry[]>();
  for (const w of pool) {
    const ch = Number.isFinite(w.chapter) ? Math.trunc(w.chapter) : 0;
    const list = buckets.get(ch) ?? [];
    list.push(w);
    buckets.set(ch, list);
  }

  const chapters = Array.from(buckets.keys()).sort((a, b) => a - b);
  for (const ch of chapters) {
    buckets.get(ch)!.sort(compareGlobalStoryPriority);
  }

  const selected: WordEntry[] = [];
  const cursors = new Map<number, number>(chapters.map((ch) => [ch, 0]));
  const pickedPerChapter = new Map<number, number>(chapters.map((ch) => [ch, 0]));

  const takeNextFrom = (ch: number): WordEntry | undefined => {
    const list = buckets.get(ch)!;
    const idx = cursors.get(ch) ?? 0;
    if (idx >= list.length) return undefined;
    const word = list[idx]!;
    cursors.set(ch, idx + 1);
    pickedPerChapter.set(ch, (pickedPerChapter.get(ch) ?? 0) + 1);
    selected.push(word);
    return word;
  };

  // Phase 1: Guarantee representation across every learned chapter (or evenly sampled chapters when chapters > limit)
  if (chapters.length <= limit) {
    for (const ch of chapters) {
      takeNextFrom(ch);
    }
  } else {
    const weakChapters = chapters
      .filter((ch) =>
        buckets.get(ch)!.some((w) => w.inWordbook && (w.bookStatus === 'forgot' || w.bookStatus === 'fuzzy')),
      )
      .sort((a, b) => {
        const weakCount = (ch: number): number =>
          buckets
            .get(ch)!
            .filter((w) => w.inWordbook && (w.bookStatus === 'forgot' || w.bookStatus === 'fuzzy'))
            .length;
        return weakCount(b) - weakCount(a) || a - b;
      });

    const chosenChapters: number[] = weakChapters.slice(0, limit);
    const chosenSet = new Set(chosenChapters);
    const remaining = chapters.filter((ch) => !chosenSet.has(ch));
    const slotsLeft = limit - chosenChapters.length;

    if (slotsLeft > 0 && remaining.length > 0) {
      for (let i = 0; i < slotsLeft; i++) {
        const idx = Math.floor((i * remaining.length) / slotsLeft);
        chosenChapters.push(remaining[idx]!);
      }
    }

    chosenChapters.sort((a, b) => a - b);
    for (const ch of chosenChapters) {
      takeNextFrom(ch);
    }
  }

  // Phase 2: Prioritize remaining Wordbook `forgot` then `fuzzy` words across chapters
  for (const targetStatus of ['forgot', 'fuzzy'] as const) {
    let progressed = true;
    while (selected.length < limit && progressed) {
      progressed = false;
      for (const ch of chapters) {
        if (selected.length >= limit) break;
        const list = buckets.get(ch)!;
        const idx = cursors.get(ch) ?? 0;
        const nextWord = list[idx];
        if (nextWord && nextWord.inWordbook && nextWord.bookStatus === targetStatus) {
          takeNextFrom(ch);
          progressed = true;
        }
      }
    }
  }

  // Phase 3: Evenly distribute remaining quota across chapters (least-represented chapters first)
  while (selected.length < limit) {
    const available = chapters.filter((ch) => (cursors.get(ch) ?? 0) < buckets.get(ch)!.length);
    if (available.length === 0) break;

    available.sort(
      (a, b) => (pickedPerChapter.get(a) ?? 0) - (pickedPerChapter.get(b) ?? 0) || a - b,
    );

    const minPicked = pickedPerChapter.get(available[0]!) ?? 0;
    for (const ch of available) {
      if (selected.length >= limit) break;
      if ((pickedPerChapter.get(ch) ?? 0) > minPicked) break;
      takeNextFrom(ch);
    }
  }

  return selected.sort(compareChapterOrder);
}

export function buildStoryPassagePrompt(
  chapter: number,
  words: WordEntry[],
  mode: StoryMode | 'serial_story',
  options?: {
    learnedWords?: WordEntry[];
    learnedChapters?: number[];
    previousWords?: WordEntry[];
    previousTitle?: string;
    topicHint?: string;
    maxGlobalWords?: number;
  },
): PromptPair {
  // Normalize legacy `serial_story` alias onto the unified `global_story` prompt path
  const effectiveMode: StoryMode = mode === 'serial_story' ? 'global_story' : mode;
  const chapterTitle = BUILTIN_CHAPTER_TITLES[chapter] ?? `第 ${chapter} 章`;
  const previousWords = options?.previousWords ?? [];
  const learnedWords = options?.learnedWords ?? [];

  const rawGlobalCandidates =
    effectiveMode === 'global_story'
      ? learnedWords.length > 0
        ? learnedWords
        : [...previousWords, ...words]
      : [];

  const globalPool =
    effectiveMode === 'global_story'
      ? selectGlobalStoryWords(rawGlobalCandidates, options?.maxGlobalWords)
      : [];

  const allChapters =
    effectiveMode === 'global_story'
      ? (() => {
          const explicit = (options?.learnedChapters ?? [])
            .map((c) => Math.trunc(c))
            .filter((c) => Number.isFinite(c) && c > 0);
          if (explicit.length > 0) {
            return Array.from(new Set(explicit)).sort((a, b) => a - b);
          }
          const fromPool = globalPool
            .map((w) => w.chapter)
            .filter((c) => Number.isFinite(c) && c > 0);
          return fromPool.length > 0
            ? Array.from(new Set(fromPool)).sort((a, b) => a - b)
            : [chapter];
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

  let modeInstruction: string;
  if (effectiveMode === 'chapter_story') {
    modeInstruction = `请创作一篇连贯、自然的 B2-C1 雅思「本章单词用法串联故事」（2-4 段，约 200-300 词），围绕第 ${chapter} 章主题「${chapterTitle}」。务必准确体现每个词的真实雅思用法与固定搭配（严格区分 vt. 及物动词直接接宾语与 vi. 不及物动词搭配介词），将下列全部 ${words.length} 个目标词有机串联进同一剧情脉络中（可使用合理屈折形态，如过去式/复数/动名词）。`;
  } else if (effectiveMode === 'chapter_news') {
    modeInstruction = `请创作一篇雅思阅读/时事评论风格的 B2-C1「本章单词当下热点关联故事」（2-4 段，约 200-300 词），${
      options?.topicHint?.trim()
        ? `结合当下热点议题「${options.topicHint.trim()}」`
        : `结合与「${chapterTitle}」紧密相关的当下全球公共热点议题`
    }，自然融入下列全部 ${words.length} 个目标词与高频搭配，呈现客观学术分析视角与严密逻辑连接。`;
  } else {
    const chapterLabels = allChapters
      .map((ch) => `第 ${ch} 章「${BUILTIN_CHAPTER_TITLES[ch] ?? `第 ${ch} 章`}」`)
      .join('、');
    const continuityHint = options?.previousTitle?.trim()
      ? `可自然承接前作「${options.previousTitle.trim()}」的叙事脉络。`
      : '';
    modeInstruction = `请创作一篇跨章节联动的 B2-C1 雅思「全局故事」（3-5 段，约 240-360 词），整合学习者已学的全部章节（${chapterLabels}）。${continuityHint}请把来自不同已学章节的精选核心词汇与高频搭配自然编织进同一个完整、连贯的叙事主线中，帮助考生实现跨主题综合复习与长时提取记忆。`;
  }

  const schemaLines = [
    '你是一位雅思阅读与学术语境写作教研专家，擅长把雅思核心词及其 vt./vi. 用法搭配自然融入高可读性 B2-C1 短文中，用于阅读速查与语境挖空（Cloze）自测。',
    '请严格返回以下 JSON Schema，不要输出额外文本：',
    '{',
    '  "title": "地道英文标题",',
    '  "subtitle": "简短中文副标题或主题标签",',
    '  "level": "B2-C1",',
    `  "chapters": ${JSON.stringify(allChapters)},`,
    '  "targetWords": ["实际用到的目标词原型数组"],',
    '  "paragraphs": ["英文段落1（纯文本，不要添加 ** 加粗标记）", "英文段落2..."],',
    '  "translation": ["第1段中文参考译文", "第2段中文参考译文"],',
    '  "summary": "1-2 句中文导读摘要"',
    '}',
    '重要约束：paragraphs 中严禁使用 Markdown 加粗（**word**）或方括号包裹目标词，保持纯净自然英文文本以便程序精准高亮与挖空；尽量覆盖全部提供的目标词。',
  ];

  const userLines: string[] = [modeInstruction, ''];

  if (effectiveMode === 'global_story') {
    const wordsByChapter = new Map<number, WordEntry[]>();
    for (const w of globalPool) {
      const list = wordsByChapter.get(w.chapter) ?? [];
      list.push(w);
      wordsByChapter.set(w.chapter, list);
    }

    userLines.push(
      `已学章节跨章词汇清单（共 ${allChapters.length} 个章节，精选 ${globalPool.length} 词，请尽量广泛覆盖各章核心词）：`,
    );
    for (const ch of allChapters) {
      const chWords = wordsByChapter.get(ch) ?? [];
      if (chWords.length === 0) continue;
      const chName = BUILTIN_CHAPTER_TITLES[ch] ?? `第 ${ch} 章`;
      userLines.push(`\n【第 ${ch} 章 · ${chName}（${chWords.length} 词）】`);
      for (const w of chWords) {
        userLines.push(formatStoryWordLine(w));
      }
    }
  } else {
    const currentWordLines = words.map(formatStoryWordLine).join('\n');
    userLines.push(`当前第 ${chapter} 章目标词（共 ${words.length} 词）：`, currentWordLines);
  }

  if (options?.topicHint?.trim() && effectiveMode !== 'chapter_news') {
    userLines.push('', `补充题材方向：${options.topicHint.trim()}`);
  }

  return {
    systemPrompt: schemaLines.join('\n'),
    userPrompt: userLines.join('\n'),
  };
}

export function validateStoryPassagePayload(
  raw: unknown,
  fallbackMeta?: {
    chapters: number[];
    targetWords: string[];
    episodeNumber?: number;
  },
): StoryPassagePayload {
  const obj = asRecord(raw, '语境短文');

  const title = requireNonEmptyString(obj, 'title', '语境短文');
  const subtitle = optionalString(obj, 'subtitle');
  const level = optionalString(obj, 'level') ?? 'B2-C1';
  const summary = optionalString(obj, 'summary');

  const paragraphs = requireStringArray(obj, 'paragraphs', '语境短文', 1).map((p) =>
    p.replace(/\*\*([^*]+)\*\*/g, '$1'),
  );

  let targetWords: string[];
  if (Array.isArray(obj.targetWords)) {
    const cleaned = obj.targetWords
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
    if (cleaned.length > 0) {
      targetWords = cleaned;
    } else if (fallbackMeta?.targetWords.length) {
      targetWords = fallbackMeta.targetWords;
    } else {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '语境短文字段 "targetWords" 不能为空数组',
        'AI 未标注使用的目标词，建议点击「重新生成」。',
      );
    }
  } else if (fallbackMeta?.targetWords.length) {
    targetWords = fallbackMeta.targetWords;
  } else {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      '语境短文缺少必填字段 "targetWords"',
      'AI 返回缺少目标词列表，建议点击「重新生成」。',
    );
  }

  let chapters: number[];
  if (Array.isArray(obj.chapters)) {
    const nums = obj.chapters
      .map((n) => (typeof n === 'number' ? Math.trunc(n) : Number.parseInt(String(n), 10)))
      .filter((n) => Number.isFinite(n) && n > 0);
    chapters =
      nums.length > 0
        ? Array.from(new Set(nums)).sort((a, b) => a - b)
        : (fallbackMeta?.chapters ?? []);
  } else {
    chapters = fallbackMeta?.chapters ?? [];
  }

  if (chapters.length === 0) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      '语境短文缺少有效的章节编号 "chapters"',
      '请点击「重新生成」重试。',
    );
  }

  let translation: string[] | undefined;
  if (Array.isArray(obj.translation)) {
    const cleaned = obj.translation
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
    if (cleaned.length > 0) {
      translation = cleaned;
    }
  }

  let episodeNumber: number | undefined;
  if (
    typeof obj.episodeNumber === 'number' &&
    Number.isFinite(obj.episodeNumber) &&
    obj.episodeNumber > 0
  ) {
    episodeNumber = Math.trunc(obj.episodeNumber);
  } else if (fallbackMeta?.episodeNumber) {
    episodeNumber = fallbackMeta.episodeNumber;
  }

  return {
    title,
    ...(subtitle ? { subtitle } : {}),
    level,
    chapters,
    targetWords,
    paragraphs,
    ...(translation ? { translation } : {}),
    ...(summary ? { summary } : {}),
    ...(episodeNumber ? { episodeNumber } : {}),
  };
}

export function buildAdminWordEnrichPrompt(
  word: string,
  partial: Partial<AdminDraftWordAttributes>,
): PromptPair {
  const cleanWord = word.trim();
  const systemPrompt = [
    '你是 OpenDict 后台词库编审专家，负责为雅思英文词条补全并规范化 9 项标准词条属性。',
    '请严格输出以下合法 JSON 对象，不要输出任何额外说明文字：',
    '{',
    '  "letterStructure": "音节与构词拆解（如 al · lev · i · ate (al- 向 + levis 轻 + -ate)）",',
    '  "phonetics": { "uk": "/英式IPA/", "us": "/美式IPA/" },',
    '  "pos": ["严格选自 vt. | vi. | v. | n. | adj. | adv. | prep. | conj. | pron. | phrase"],',
    '  "posMeanings": [',
    '    {',
    '      "pos": "vt.",',
    '      "meaning": "精准中文释义",',
    '      "englishDef": "concise English definition",',
    '      "pattern": "如 vt. + sth. 或 vi. + with sth.",',
    '      "collocations": ["搭配1", "搭配2"],',
    '      "example": "B2-C1 example sentence"',
    '    }',
    '  ],',
    '  "frequency": "high" 或 "medium" 或 "low",',
    '  "topics": ["选自 environment|technology|education|government|health|economy|society|media|culture|general"],',
    '  "collocations": [',
    '    { "phrase": "高频英文词组", "meaning": "中文释义", "example": "可选例句" }',
    '  ],',
    '  "examples": [',
    '    { "sentence": "B2-C1 雅思例句", "translation": "自然中文译文", "note": "可选用法提示" }',
    '  ],',
    '  "derivatives": [',
    '    { "word": "派生词", "pos": "n./adj./adv./vt./vi.", "meaning": "中文释义" }',
    '  ],',
    '  "aiExplanation": "1-3 句精炼中文记忆要点、vt./vi. 踩坑提醒与雅思场景解析"',
    '}',
    '要求：动词务必尽可能区分 vt. 与 vi.；collocations 2-3 条；examples 1-2 条且带中文译文；derivatives 1-3 条；严禁编造虚假音标或错误搭配。',
  ].join('\n');

  const existingSummary = JSON.stringify(
    {
      word: cleanWord,
      letterStructure: partial.letterStructure || undefined,
      phonetics: partial.phonetics || undefined,
      pos: partial.pos?.length ? partial.pos : undefined,
      posMeanings: partial.posMeanings?.length ? partial.posMeanings : undefined,
      frequency: partial.frequency || undefined,
      topics: partial.topics?.length ? partial.topics : undefined,
      collocations: partial.collocations?.length ? partial.collocations : undefined,
      examples: partial.examples?.length ? partial.examples : undefined,
      derivatives: partial.derivatives?.length ? partial.derivatives : undefined,
      aiExplanation: partial.aiExplanation || undefined,
    },
    null,
    2,
  );

  const userPrompt = [
    `请为词条 "${cleanWord}" 补全并完善全部 9 项标准词条属性 JSON。`,
    '若下方已有核验通过的基础字段（如音标、英文释义），请尽量保留并补充完整中文释义、搭配、例句翻译、派生词与 AI 释义：',
    existingSummary,
  ].join('\n\n');

  return { systemPrompt, userPrompt };
}

export function validateAdminWordEnrichPayload(
  raw: unknown,
  word: string,
): Partial<AdminDraftWordAttributes> {
  const obj = asRecord(raw, '词条 9 项属性补全');
  const result: Partial<AdminDraftWordAttributes> = {
    word: word.trim(),
  };

  let populatedFields = 0;

  if (obj.letterStructure !== undefined && obj.letterStructure !== null) {
    if (typeof obj.letterStructure !== 'string' || !obj.letterStructure.trim()) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '词条属性 "letterStructure" 必须为非空字符串',
        '请点击重试或手动填写单词字母组成。',
      );
    }
    result.letterStructure = obj.letterStructure.trim();
    populatedFields += 1;
  }

  if (obj.phonetics !== undefined && obj.phonetics !== null) {
    const phonObj = asRecord(obj.phonetics, '美英音标');
    const uk = optionalString(phonObj, 'uk');
    const us = optionalString(phonObj, 'us');
    if (uk || us) {
      result.phonetics = {
        ...(uk ? { uk } : {}),
        ...(us ? { us } : {}),
      };
      populatedFields += 1;
    }
  }

  if (obj.pos !== undefined && obj.pos !== null) {
    if (!Array.isArray(obj.pos)) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '词条属性 "pos" 必须为词性数组',
        '请重新执行 AI 属性补全。',
      );
    }
    const normalizedPos = Array.from(
      new Set(
        obj.pos
          .map((item) => normalizePosTag(item))
          .filter((tag): tag is PosTag => tag !== null),
      ),
    );
    if (obj.pos.length > 0 && normalizedPos.length === 0) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '词条属性 "pos" 不包含有效词性标签',
        '有效词性仅限 vt./vi./v./n./adj./adv./prep./conj./pron./phrase。',
      );
    }
    if (normalizedPos.length > 0) {
      result.pos = normalizedPos;
      populatedFields += 1;
    }
  }

  if (obj.posMeanings !== undefined && obj.posMeanings !== null) {
    if (!Array.isArray(obj.posMeanings)) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '词条属性 "posMeanings" 必须为数组',
        '请重新执行 AI 属性补全。',
      );
    }
    const posMeanings: PosMeaning[] = obj.posMeanings.map((item, idx) => {
      const rec = asRecord(item, `分词性释义[${idx}]`);
      const tag = normalizePosTag(rec.pos);
      if (!tag) {
        throw new AiClientError(
          'SCHEMA_MISMATCH',
          `分词性释义[${idx}] 包含无效词性 "${String(rec.pos ?? '')}"`,
          '请重新执行 AI 属性补全。',
        );
      }
      const meaning = requireNonEmptyString(rec, 'meaning', `分词性释义[${idx}]`);
      const englishDef = optionalString(rec, 'englishDef');
      const pattern = optionalString(rec, 'pattern');
      const example = optionalString(rec, 'example');
      let collocations: string[] | undefined;
      if (Array.isArray(rec.collocations)) {
        const cleaned = rec.collocations
          .filter((c): c is string => typeof c === 'string')
          .map((c) => c.trim())
          .filter(Boolean);
        if (cleaned.length > 0) collocations = cleaned;
      }
      return {
        pos: tag,
        meaning,
        ...(englishDef ? { englishDef } : {}),
        ...(pattern ? { pattern } : {}),
        ...(collocations ? { collocations } : {}),
        ...(example ? { example } : {}),
      };
    });
    if (posMeanings.length > 0) {
      result.posMeanings = posMeanings;
      populatedFields += 1;
      if (!result.pos || result.pos.length === 0) {
        result.pos = Array.from(new Set(posMeanings.map((m) => m.pos)));
      }
    }
  }

  if (obj.frequency !== undefined && obj.frequency !== null) {
    const freqStr = typeof obj.frequency === 'string' ? obj.frequency.trim().toLowerCase() : '';
    if (freqStr !== 'low' && freqStr !== 'medium' && freqStr !== 'high') {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        `词条属性 "frequency" 无效（收到 "${String(obj.frequency)}"，仅允许 low / medium / high）`,
        '请重新执行 AI 属性补全。',
      );
    }
    const frequency: WordFrequency = freqStr;
    result.frequency = frequency;
    result.isHighFreq = frequency === 'high';
    populatedFields += 1;
  }

  if (obj.topics !== undefined && obj.topics !== null) {
    if (!Array.isArray(obj.topics)) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '词条属性 "topics" 必须为数组',
        '请重新执行 AI 属性补全。',
      );
    }
    const topics = Array.from(
      new Set(
        obj.topics
          .filter((t): t is string => typeof t === 'string')
          .map((t) => t.trim().toLowerCase())
          .filter((t): t is IeltsTopic => VALID_TOPIC_SET.has(t)),
      ),
    );
    if (topics.length > 0) {
      result.topics = topics;
    }
  }

  if (obj.collocations !== undefined && obj.collocations !== null) {
    if (!Array.isArray(obj.collocations)) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '词条属性 "collocations" 必须为数组',
        '请重新执行 AI 属性补全。',
      );
    }
    const collocations: WordCollocationItem[] = obj.collocations.map((item, idx) => {
      const rec = asRecord(item, `高频词组[${idx}]`);
      return {
        phrase: requireNonEmptyString(rec, 'phrase', `高频词组[${idx}]`),
        meaning: requireNonEmptyString(rec, 'meaning', `高频词组[${idx}]`),
        ...(optionalString(rec, 'example') ? { example: optionalString(rec, 'example') } : {}),
      };
    });
    if (collocations.length > 0) {
      result.collocations = collocations;
      populatedFields += 1;
    }
  }

  if (obj.examples !== undefined && obj.examples !== null) {
    if (!Array.isArray(obj.examples)) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '词条属性 "examples" 必须为数组',
        '请重新执行 AI 属性补全。',
      );
    }
    const examples: WordExampleItem[] = obj.examples.map((item, idx) => {
      const rec = asRecord(item, `例句用法[${idx}]`);
      return {
        sentence: requireNonEmptyString(rec, 'sentence', `例句用法[${idx}]`),
        translation: requireNonEmptyString(rec, 'translation', `例句用法[${idx}]`),
        ...(optionalString(rec, 'note') ? { note: optionalString(rec, 'note') } : {}),
      };
    });
    if (examples.length > 0) {
      result.examples = examples;
      populatedFields += 1;
    }
  }

  if (obj.derivatives !== undefined && obj.derivatives !== null) {
    if (!Array.isArray(obj.derivatives)) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '词条属性 "derivatives" 必须为数组',
        '请重新执行 AI 属性补全。',
      );
    }
    const derivatives: WordDerivative[] = obj.derivatives.map((item, idx) => {
      const rec = asRecord(item, `词性派生[${idx}]`);
      return {
        word: requireNonEmptyString(rec, 'word', `词性派生[${idx}]`),
        pos: requireNonEmptyString(rec, 'pos', `词性派生[${idx}]`),
        meaning: requireNonEmptyString(rec, 'meaning', `词性派生[${idx}]`),
      };
    });
    if (derivatives.length > 0) {
      result.derivatives = derivatives;
      populatedFields += 1;
    }
  }

  if (obj.aiExplanation !== undefined && obj.aiExplanation !== null) {
    if (typeof obj.aiExplanation !== 'string' || !obj.aiExplanation.trim()) {
      throw new AiClientError(
        'SCHEMA_MISMATCH',
        '词条属性 "aiExplanation" 必须为非空字符串',
        '请重新执行 AI 属性补全。',
      );
    }
    result.aiExplanation = obj.aiExplanation.trim();
    populatedFields += 1;
  }

  if (populatedFields === 0) {
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      'AI 返回的词条属性为空，未包含任何可补全的标准属性字段',
      '请点击重试，或切换结构化输出更稳定的模型。',
    );
  }

  return result;
}
