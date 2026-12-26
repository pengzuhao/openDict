import {
  BUILTIN_CHAPTER_TITLES,
  TOPIC_LABELS,
  type StoryPassagePayload,
  type WordAnalysisPayload,
  type WordCollocationItem,
  type WordDerivative,
  type WordEntry,
  type WordParaphrasePayload,
  type ParaphraseItem,
} from '../types';
import { AiClientError } from './aiClient';

export interface PromptPair {
  systemPrompt: string;
  userPrompt: string;
}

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

export function buildStoryPassagePrompt(
  chapter: number,
  words: WordEntry[],
  mode: 'chapter_story' | 'chapter_news' | 'serial_story',
  options?: {
    previousWords?: WordEntry[];
    previousTitle?: string;
    topicHint?: string;
  },
): PromptPair {
  const chapterTitle = BUILTIN_CHAPTER_TITLES[chapter] ?? `第 ${chapter} 章`;
  const currentWordLines = words
    .map((w) => {
      const posStr = w.pos.join('/') || 'vocab';
      const firstMeaning = w.posMeanings[0]?.meaning ?? '';
      return `- ${w.word} (${posStr}): ${firstMeaning}`;
    })
    .join('\n');

  const previousWords = options?.previousWords ?? [];
  const previousWordList = previousWords.map((w) => w.word);
  const allChapters = Array.from(
    new Set([
      ...previousWords.map((w) => w.chapter),
      ...words.map((w) => w.chapter),
      chapter,
    ]),
  ).sort((a, b) => a - b);

  const modeInstruction =
    mode === 'chapter_story'
      ? `请创作一篇连贯、自然的 B2-C1 雅思语境短文/故事（2-4 段，约 180-280 词），围绕第 ${chapter} 章主题「${chapterTitle}」，将下列全部目标词自然融入文中（可使用合理屈折形态，如过去式/复数/动名词）。`
      : mode === 'chapter_news'
        ? `请创作一篇雅思阅读/时事评论风格的 B2-C1 热点短文（2-4 段，约 200-300 词），${
            options?.topicHint?.trim()
              ? `结合热点议题「${options.topicHint.trim()}」`
              : `结合与「${chapterTitle}」相关的真实全球公共议题`
          }，自然融入下列全部目标词，具备客观分析视角与学术逻辑连接。`
        : `请创作一篇跨章联动连载故事的第 ${chapter} 集（2-4 段，约 220-320 词，B2-C1 难度）。${
            options?.previousTitle ? `承接上一集标题「${options.previousTitle}」的叙事脉络。` : ''
          }要求把当前第 ${chapter} 章的新词与先前章节已学复现词自然编织进同一段连贯故事中，帮助考生完成跨章提取记忆。`;

  const systemPrompt = [
    '你是一位雅思阅读与学术语境写作教研专家，擅长把 15-25 个雅思核心词自然融入高可读性 B2-C1 短文中，用于阅读速查与语境挖空（Cloze）自测。',
    '请严格返回以下 JSON Schema，不要输出额外文本：',
    '{',
    '  "title": "地道英文标题",',
    '  "subtitle": "简短中文副标题或主题标签",',
    '  "level": "B2-C1",',
    `  "chapters": ${JSON.stringify(allChapters)},`,
    '  "targetWords": ["实际用到的目标词原型数组"],',
    '  "paragraphs": ["英文段落1（纯文本，不要添加 ** 加粗标记）", "英文段落2..."],',
    '  "translation": ["第1段中文参考译文", "第2段中文参考译文"],',
    '  "summary": "1-2 句中文导读摘要",',
    `  "episodeNumber": ${chapter}`,
    '}',
    '重要约束：paragraphs 中严禁使用 Markdown 加粗（**word**）或方括号包裹目标词，保持纯净自然英文文本以便程序精准高亮与挖空；尽量覆盖全部提供的目标词。',
  ].join('\n');

  const userLines: string[] = [modeInstruction, '', `当前第 ${chapter} 章目标词（共 ${words.length} 词）：`, currentWordLines];

  if (mode === 'serial_story' && previousWordList.length > 0) {
    userLines.push(
      '',
      `需要穿插复现的先前章节旧词（至少自然融入 5-10 个）：${previousWordList.join(', ')}`,
    );
  }
  if (options?.topicHint?.trim() && mode !== 'chapter_news') {
    userLines.push('', `补充题材方向：${options.topicHint.trim()}`);
  }

  return {
    systemPrompt,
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
    chapters = nums.length > 0 ? Array.from(new Set(nums)).sort((a, b) => a - b) : (fallbackMeta?.chapters ?? []);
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
  if (typeof obj.episodeNumber === 'number' && Number.isFinite(obj.episodeNumber) && obj.episodeNumber > 0) {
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
