import { db, normalizeWordId, saveSettings, type OpenDictDB } from '../db';
import {
  ALL_IELTS_TOPICS,
  type AdminDraftWord,
  type AiCacheEntry,
  type AiCheckPlan,
  type AppSettings,
  type BookStatus,
  type ExportBackupPayload,
  type IeltsTopic,
  type ImportFormat,
  type ImportPreviewResult,
  type ImportRowIssue,
  type PosMeaning,
  type PosTag,
  type QuizSessionRecord,
  type WordCollocationItem,
  type WordDerivative,
  type WordEntry,
  type WordExampleItem,
  type WordFrequency,
  type WordPublishedBy,
  type WordVerificationSummary,
} from '../types';
import { parsePosAndMeanings, splitCompoundPos } from './posParser';
import { buildLetterStructureHeuristic } from './publishPipeline';
import { createInitialSrs, formatLocalDate } from './srs';

const DEFAULT_CHAPTER_SIZE = 20;
const DEFAULT_BATCH_SIZE = 500;
const VALID_TOPIC_SET = new Set<string>(ALL_IELTS_TOPICS);
const VALID_BOOK_STATUS_SET = new Set<string>(['new', 'forgot', 'fuzzy', 'known']);
const VALID_PUBLISHED_BY_SET = new Set<string>([
  'builtin',
  'admin_pipeline',
  'admin_manual',
  'import',
]);

/**
 * Strip optional UTF-8 BOM from text files.
 */
function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * RFC 4180 compliant CSV parser supporting quoted fields, embedded commas,
 * escaped double quotes (""), and CRLF/LF line breaks.
 * Returns each logical row together with its 1-indexed starting line number.
 */
export function parseCsvRowsWithLines(content: string): Array<{ line: number; cells: string[] }> {
  const text = stripBom(content);
  const rows: Array<{ line: number; cells: string[] }> = [];
  let cells: string[] = [];
  let field = '';
  let inQuotes = false;
  let lineNum = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') {
          lineNum += 1;
        }
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (field.length === 0) {
        inQuotes = true;
      } else {
        field += ch;
      }
    } else if (ch === ',') {
      cells.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      cells.push(field.trim());
      if (cells.some((c) => c.length > 0)) {
        rows.push({ line: rowStartLine, cells });
      }
      cells = [];
      field = '';
      lineNum += 1;
      rowStartLine = lineNum;
    } else {
      field += ch;
    }
  }

  // Push trailing row if present
  if (field.length > 0 || cells.length > 0) {
    cells.push(field.trim());
    if (cells.some((c) => c.length > 0)) {
      rows.push({ line: rowStartLine, cells });
    }
  }

  return rows;
}

export function parseCsvRows(content: string): string[][] {
  return parseCsvRowsWithLines(content).map((row) => row.cells);
}

/**
 * Detect import file format from filename extension or raw content inspection.
 */
export function detectImportFormat(filename?: string, content?: string): ImportFormat {
  const lower = (filename ?? '').toLowerCase().trim();
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.csv')) return 'csv';
  if (lower.endsWith('.txt') || lower.endsWith('.tsv')) return 'txt';

  const trimmed = stripBom(content ?? '').trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return 'json';
  }
  const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? '';
  if (firstLine.includes('\t') || firstLine.includes('|')) {
    return 'txt';
  }
  if (firstLine.includes(',')) {
    return 'csv';
  }
  return 'txt';
}

function parseBooleanFlag(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1;
  if (typeof raw !== 'string') return false;
  const v = raw.trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'y' || v === '高频' || v === '是';
}

function parseOptionalFrequency(
  rawFreq: unknown,
  rawIsHighFreq?: unknown,
): WordFrequency | undefined {
  if (typeof rawFreq === 'string' && rawFreq.trim()) {
    const v = rawFreq.trim().toLowerCase();
    if (v === 'high' || v === '高频' || v === 'h') return 'high';
    if (v === 'medium' || v === 'mid' || v === '中频' || v === 'm') return 'medium';
    if (v === 'low' || v === '低频' || v === 'l') return 'low';
  }
  if (rawIsHighFreq !== undefined && rawIsHighFreq !== null && String(rawIsHighFreq).trim() !== '') {
    return parseBooleanFlag(rawIsHighFreq) ? 'high' : 'medium';
  }
  return undefined;
}

function parseTopics(raw: unknown): IeltsTopic[] {
  const items: string[] = Array.isArray(raw)
    ? raw.map((x) => String(x))
    : typeof raw === 'string'
      ? raw.split(/[;,/|、，；\s]+/)
      : [];

  const topicAlias: Record<string, IeltsTopic> = {
    环境: 'environment',
    环保: 'environment',
    生态: 'environment',
    科技: 'technology',
    技术: 'technology',
    教育: 'education',
    学术: 'education',
    政府: 'government',
    法律: 'government',
    治理: 'government',
    医疗: 'health',
    健康: 'health',
    经济: 'economy',
    商业: 'economy',
    社会: 'society',
    媒体: 'media',
    文化: 'culture',
    通用: 'general',
  };

  const result: IeltsTopic[] = [];
  for (const rawItem of items) {
    const cleaned = rawItem.trim().toLowerCase();
    if (!cleaned) continue;
    const mapped = VALID_TOPIC_SET.has(cleaned)
      ? (cleaned as IeltsTopic)
      : topicAlias[rawItem.trim()];
    if (mapped && !result.includes(mapped)) {
      result.push(mapped);
    }
  }
  return result.length > 0 ? result : ['general'];
}

function parseCollocationStrings(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const cleaned = raw
      .map((x) => {
        if (typeof x === 'string') return x.trim();
        if (x && typeof x === 'object' && typeof (x as { phrase?: unknown }).phrase === 'string') {
          return ((x as { phrase: string }).phrase).trim();
        }
        return '';
      })
      .filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const cleaned = raw
      .split(/[;；]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  return undefined;
}

function parseCollocationItems(raw: unknown): WordCollocationItem[] | undefined {
  if (Array.isArray(raw)) {
    const items: WordCollocationItem[] = [];
    for (const entry of raw) {
      if (typeof entry === 'string') {
        const parts = entry.split('::');
        const phrase = parts[0]?.trim();
        if (phrase) {
          items.push({
            phrase,
            meaning: parts[1]?.trim() ?? '',
            example: parts[2]?.trim() || undefined,
          });
        }
      } else if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const phrase = typeof obj.phrase === 'string' ? obj.phrase.trim() : '';
        if (phrase) {
          items.push({
            phrase,
            meaning: typeof obj.meaning === 'string' ? obj.meaning.trim() : '',
            example: typeof obj.example === 'string' && obj.example.trim() ? obj.example.trim() : undefined,
          });
        }
      }
    }
    return items.length > 0 ? items : undefined;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const items = raw
      .split(/[;；]/)
      .map((segment) => segment.trim())
      .filter(Boolean)
      .map((segment) => {
        const parts = segment.split('::');
        return {
          phrase: parts[0]?.trim() ?? '',
          meaning: parts[1]?.trim() ?? '',
          example: parts[2]?.trim() || undefined,
        };
      })
      .filter((item) => Boolean(item.phrase));
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

function parseExampleItems(raw: unknown): WordExampleItem[] | undefined {
  if (Array.isArray(raw)) {
    const items: WordExampleItem[] = [];
    for (const entry of raw) {
      if (typeof entry === 'string' && entry.trim()) {
        const parts = entry.split('::');
        items.push({
          sentence: parts[0]?.trim() ?? '',
          translation: parts[1]?.trim() ?? '',
          note: parts[2]?.trim() || undefined,
        });
      } else if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const sentence = typeof obj.sentence === 'string' ? obj.sentence.trim() : '';
        if (sentence) {
          items.push({
            sentence,
            translation: typeof obj.translation === 'string' ? obj.translation.trim() : '',
            note: typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim() : undefined,
          });
        }
      }
    }
    return items.length > 0 ? items : undefined;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const items = raw
      .split('||')
      .map((seg) => seg.trim())
      .filter(Boolean)
      .map((seg) => {
        const parts = seg.split('::');
        return {
          sentence: parts[0]?.trim() ?? '',
          translation: parts[1]?.trim() ?? '',
          note: parts[2]?.trim() || undefined,
        };
      })
      .filter((item) => Boolean(item.sentence));
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

function parseDerivativeItems(raw: unknown): WordDerivative[] | undefined {
  if (Array.isArray(raw)) {
    const items: WordDerivative[] = [];
    for (const entry of raw) {
      if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        const word = typeof obj.word === 'string' ? obj.word.trim() : '';
        if (word) {
          items.push({
            word,
            pos: typeof obj.pos === 'string' ? obj.pos.trim() : 'n.',
            meaning: typeof obj.meaning === 'string' ? obj.meaning.trim() : '',
          });
        }
      }
    }
    return items.length > 0 ? items : undefined;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const items = raw
      .split(/[;；]/)
      .map((seg) => seg.trim())
      .filter(Boolean)
      .map((seg) => {
        const [word, pos, meaning] = seg.split('|').map((s) => s.trim());
        return {
          word: word ?? '',
          pos: pos || 'n.',
          meaning: meaning ?? '',
        };
      })
      .filter((item) => Boolean(item.word));
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

function parsePositiveInt(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) {
    return raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const match = /\d+/.exec(raw.trim());
    if (match) {
      const n = Number(match[0]);
      if (Number.isInteger(n) && n > 0) return n;
    }
  }
  return null;
}

export interface MergeWordHints {
  hasExplicitLetterStructure?: boolean;
  hasExplicitFrequency?: boolean;
}

function mergePosMeaningsSafely(
  existingMeanings: PosMeaning[],
  incomingMeanings: PosMeaning[],
  overwriteProgress: boolean,
): PosMeaning[] {
  if (overwriteProgress) {
    return incomingMeanings.length > 0 ? incomingMeanings : existingMeanings;
  }
  if (existingMeanings.length === 0) return incomingMeanings;
  if (incomingMeanings.length === 0) return existingMeanings;

  const merged = existingMeanings.map((m) => ({ ...m }));
  const indexByPos = new Map<PosTag, number>();
  merged.forEach((m, idx) => {
    if (!indexByPos.has(m.pos)) indexByPos.set(m.pos, idx);
  });

  for (const inc of incomingMeanings) {
    const idx = indexByPos.get(inc.pos);
    if (idx !== undefined) {
      const cur = merged[idx];
      const incMeaning = inc.meaning?.trim() ?? '';
      merged[idx] = {
        pos: cur.pos,
        meaning:
          incMeaning && !incMeaning.includes('待补全') ? incMeaning : cur.meaning,
        englishDef: inc.englishDef?.trim() || cur.englishDef,
        pattern: inc.pattern?.trim() || cur.pattern,
        collocations:
          inc.collocations && inc.collocations.length > 0
            ? inc.collocations
            : cur.collocations,
        example: inc.example?.trim() || cur.example,
      };
    } else {
      indexByPos.set(inc.pos, merged.length);
      merged.push({ ...inc });
    }
  }

  return merged;
}

function mergeCollocationsSafely(
  existingItems: WordCollocationItem[],
  incomingItems: WordCollocationItem[],
  overwriteProgress: boolean,
): WordCollocationItem[] {
  if (overwriteProgress) {
    return incomingItems.length > 0 ? incomingItems : existingItems;
  }
  if (existingItems.length === 0) return incomingItems;
  if (incomingItems.length === 0) return existingItems;

  const merged = existingItems.map((c) => ({ ...c }));
  const indexByPhrase = new Map<string, number>();
  merged.forEach((c, idx) => indexByPhrase.set(c.phrase.trim().toLowerCase(), idx));

  for (const inc of incomingItems) {
    const key = inc.phrase.trim().toLowerCase();
    if (!key) continue;
    const idx = indexByPhrase.get(key);
    if (idx !== undefined) {
      const cur = merged[idx];
      merged[idx] = {
        phrase: cur.phrase,
        meaning: inc.meaning?.trim() || cur.meaning,
        example: inc.example?.trim() || cur.example,
      };
    } else {
      indexByPhrase.set(key, merged.length);
      merged.push({ ...inc });
    }
  }
  return merged;
}

function mergeExamplesSafely(
  existingItems: WordExampleItem[],
  incomingItems: WordExampleItem[],
  overwriteProgress: boolean,
): WordExampleItem[] {
  if (overwriteProgress) {
    return incomingItems.length > 0 ? incomingItems : existingItems;
  }
  if (existingItems.length === 0) return incomingItems;
  if (incomingItems.length === 0) return existingItems;

  const merged = existingItems.map((e) => ({ ...e }));
  const indexBySentence = new Map<string, number>();
  merged.forEach((e, idx) => indexBySentence.set(e.sentence.trim().toLowerCase(), idx));

  for (const inc of incomingItems) {
    const key = inc.sentence.trim().toLowerCase();
    if (!key) continue;
    const idx = indexBySentence.get(key);
    if (idx !== undefined) {
      const cur = merged[idx];
      merged[idx] = {
        sentence: cur.sentence,
        translation: inc.translation?.trim() || cur.translation,
        note: inc.note?.trim() || cur.note,
      };
    } else {
      indexBySentence.set(key, merged.length);
      merged.push({ ...inc });
    }
  }
  return merged;
}

/**
 * Merge an incoming word with an existing stored word while strictly preserving
 * existing learning progress (`learnedInChapter`, `bookStatus`, `inWordbook`, `srs`)
 * AND never overwriting rich curated 9-attribute fields (`letterStructure`, `frequency`,
 * `collocations`, `examples`, `derivatives`, `aiExplanation`, `posMeanings`) with
 * empty or default barebones CSV/TXT values unless `overwriteProgress=true` (OpenDict JSON backup).
 */
export function mergeWordPreservingProgress(
  existing: WordEntry,
  incoming: WordEntry,
  overwriteProgress = false,
  hints?: MergeWordHints,
): WordEntry {
  const mergedPos = Array.from(
    new Set<PosTag>([...existing.pos, ...(incoming.pos.length > 0 ? incoming.pos : [])]),
  );

  const mergedMeanings = mergePosMeaningsSafely(
    existing.posMeanings,
    incoming.posMeanings,
    overwriteProgress,
  );

  const mergedTopics = Array.from(
    new Set<IeltsTopic>([
      ...existing.topics.filter((t) => t !== 'general'),
      ...incoming.topics.filter((t) => t !== 'general'),
    ]),
  );

  const incomingLetter = incoming.letterStructure?.trim() ?? '';
  const existingLetter = existing.letterStructure?.trim() ?? '';
  const heuristicLetter = buildLetterStructureHeuristic(incoming.word || existing.word);
  const incomingLetterIsDefault =
    !incomingLetter ||
    incomingLetter.toLowerCase() === (incoming.word || existing.word).trim().toLowerCase() ||
    incomingLetter === heuristicLetter;

  const mergedLetterStructure = overwriteProgress
    ? incomingLetter || existingLetter
    : existingLetter &&
        (hints?.hasExplicitLetterStructure === false ||
          (hints?.hasExplicitLetterStructure !== true && incomingLetterIsDefault))
      ? existingLetter
      : incomingLetter || existingLetter;

  const frequency: WordFrequency = overwriteProgress
    ? incoming.frequency || existing.frequency || 'medium'
    : hints?.hasExplicitFrequency === false
      ? existing.frequency || incoming.frequency || 'medium'
      : hints?.hasExplicitFrequency === true
        ? incoming.frequency || existing.frequency || 'medium'
        : existing.frequency &&
            existing.frequency !== 'medium' &&
            incoming.frequency === 'medium' &&
            incoming.source !== 'builtin'
          ? existing.frequency
          : incoming.frequency || existing.frequency || 'medium';

  return {
    ...incoming,
    id: existing.id,
    word: incoming.word || existing.word,
    chapter: existing.chapter,
    orderInChapter: existing.orderInChapter,
    letterStructure: mergedLetterStructure,
    frequency,
    isHighFreq: frequency === 'high',
    topics: mergedTopics.length > 0 ? mergedTopics : ['general'],
    pos: mergedPos,
    posMeanings: mergedMeanings,
    phonetics: {
      uk: incoming.phonetics.uk?.trim() || existing.phonetics.uk,
      us: incoming.phonetics.us?.trim() || existing.phonetics.us,
    },
    collocations: mergeCollocationsSafely(
      existing.collocations,
      incoming.collocations,
      overwriteProgress,
    ),
    examples: mergeExamplesSafely(existing.examples, incoming.examples, overwriteProgress),
    derivatives:
      incoming.derivatives.length > 0 ? incoming.derivatives : existing.derivatives,
    aiExplanation: incoming.aiExplanation?.trim()
      ? incoming.aiExplanation.trim()
      : existing.aiExplanation,
    learnedInChapter: overwriteProgress ? incoming.learnedInChapter : existing.learnedInChapter,
    bookStatus: overwriteProgress ? incoming.bookStatus : existing.bookStatus,
    inWordbook: overwriteProgress ? incoming.inWordbook : existing.inWordbook,
    srs: overwriteProgress ? incoming.srs : existing.srs,
    notes: incoming.notes?.trim() ? incoming.notes.trim() : existing.notes,
    packId: existing.packId ?? incoming.packId,
    sourcePackIds:
      existing.sourcePackIds && existing.sourcePackIds.length > 0
        ? existing.sourcePackIds
        : incoming.sourcePackIds,
    examSkills:
      existing.examSkills && existing.examSkills.length > 0
        ? existing.examSkills
        : incoming.examSkills,
    examSceneTag: existing.examSceneTag ?? incoming.examSceneTag,
    examBoard: existing.examBoard ?? incoming.examBoard,
    isUserEdited: existing.isUserEdited || incoming.isUserEdited || undefined,
    source: existing.source === 'builtin' ? 'builtin' : incoming.source,
    publishedBy: existing.source === 'builtin' && !overwriteProgress
      ? existing.publishedBy
      : (incoming.publishedBy ?? existing.publishedBy),
    verificationSummary: incoming.verificationSummary ?? existing.verificationSummary,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  };
}

interface RawWordCandidate {
  line: number;
  raw?: string;
  word: string;
  letterStructure?: string;
  pos?: string;
  meaning?: string;
  englishDef?: string;
  pattern?: string;
  collocations?: string[];
  collocationItems?: WordCollocationItem[];
  example?: string;
  examples?: WordExampleItem[];
  derivatives?: WordDerivative[];
  aiExplanation?: string;
  uk?: string;
  us?: string;
  chapter?: number | null;
  orderInChapter?: number | null;
  frequency?: WordFrequency;
  isHighFreq?: boolean;
  topics?: IeltsTopic[];
  notes?: string;
  posMeanings?: PosMeaning[];
  posArray?: PosTag[];
  learnedInChapter?: boolean;
  bookStatus?: BookStatus;
  inWordbook?: boolean;
  srs?: WordEntry['srs'];
  source?: WordEntry['source'];
  publishedBy?: WordPublishedBy;
  verificationSummary?: WordVerificationSummary;
  createdAt?: string;
}

const CSV_HEADER_ALIASES: Record<string, string> = {
  word: 'word',
  term: 'word',
  vocabulary: 'word',
  单词: 'word',
  词汇: 'word',
  letterstructure: 'letterStructure',
  structure: 'letterStructure',
  syllables: 'letterStructure',
  字母组成: 'letterStructure',
  构词: 'letterStructure',
  pos: 'pos',
  partofspeech: 'pos',
  词性: 'pos',
  meaning: 'meaning',
  meanings: 'meaning',
  definition: 'meaning',
  cn: 'meaning',
  translation: 'meaning',
  释义: 'meaning',
  中文释义: 'meaning',
  中文: 'meaning',
  englishdef: 'englishDef',
  english: 'englishDef',
  en: 'englishDef',
  英文释义: 'englishDef',
  pattern: 'pattern',
  usage: 'pattern',
  grammar: 'pattern',
  用法: 'pattern',
  结构: 'pattern',
  collocations: 'collocations',
  collocation: 'collocations',
  搭配: 'collocations',
  词组: 'collocations',
  example: 'example',
  sentence: 'example',
  例句: 'example',
  examples: 'examples',
  derivatives: 'derivatives',
  派生词: 'derivatives',
  aiexplanation: 'aiExplanation',
  ai释义: 'aiExplanation',
  uk: 'uk',
  phoneticuk: 'uk',
  ukphonetic: 'uk',
  英音: 'uk',
  us: 'us',
  phoneticus: 'us',
  usphonetic: 'us',
  美音: 'us',
  chapter: 'chapter',
  unit: 'chapter',
  章节: 'chapter',
  frequency: 'frequency',
  freq: 'frequency',
  词频: 'frequency',
  ishighfreq: 'isHighFreq',
  highfreq: 'isHighFreq',
  高频: 'isHighFreq',
  topics: 'topics',
  topic: 'topics',
  category: 'topics',
  场景: 'topics',
  主题: 'topics',
  notes: 'notes',
  note: 'notes',
  备注: 'notes',
  learnedinchapter: 'learnedInChapter',
  bookstatus: 'bookStatus',
  inwordbook: 'inWordbook',
};

function normalizeHeaderKey(cell: string): string {
  return cell.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

const VALID_HEADWORD_PATTERN = /^[a-zA-Z][a-zA-Z0-9' .-]{0,60}$/;

function isValidHeadword(word: string): boolean {
  const trimmed = word.trim();
  if (!trimmed || !VALID_HEADWORD_PATTERN.test(trimmed)) return false;
  if (trimmed.includes('--') || trimmed.startsWith('-') || trimmed.endsWith('-')) return false;
  if (trimmed.startsWith('.') || trimmed.endsWith('.')) return false;
  // Reject hyphenated garbage slugs like "not-a-valid-csv-just-random-garbage-12345"
  const hyphenCount = (trimmed.match(/-/g) ?? []).length;
  if (hyphenCount > 2) return false;
  return true;
}

function parseCsvCandidates(
  content: string,
  issues: ImportRowIssue[],
): { totalRows: number; candidates: RawWordCandidate[] } {
  const rows = parseCsvRowsWithLines(content);
  if (rows.length === 0) {
    issues.push({
      line: 1,
      severity: 'error',
      message: 'CSV 内容为空，未找到可导入的数据行',
    });
    return { totalRows: 0, candidates: [] };
  }

  const firstCells = rows[0].cells;
  const headerMap = new Map<string, number>();
  let matchedHeaders = 0;
  firstCells.forEach((cell, idx) => {
    const mapped = CSV_HEADER_ALIASES[normalizeHeaderKey(cell)];
    if (mapped && !headerMap.has(mapped)) {
      headerMap.set(mapped, idx);
      matchedHeaders += 1;
    }
  });

  const hasHeader = matchedHeaders >= 1 && headerMap.has('word');
  const dataRows = hasHeader ? rows.slice(1) : rows;
  if (hasHeader && !headerMap.has('meaning')) {
    issues.push({
      line: rows[0].line,
      raw: firstCells.join(','),
      severity: 'error',
      message: `第 ${rows[0].line} 行 CSV 表头缺少必填的释义列（meaning / 中文释义）`,
    });
    return { totalRows: dataRows.length, candidates: [] };
  }

  const candidates: RawWordCandidate[] = [];

  for (const row of dataRows) {
    if (!hasHeader && row.cells.length < 2) {
      issues.push({
        line: row.line,
        raw: row.cells.join(','),
        severity: 'error',
        message: `第 ${row.line} 行缺少分隔列，CSV 至少需要包含「单词」和「释义」两列`,
      });
      continue;
    }

    const get = (field: string, fallbackIdx?: number): string => {
      const idx = hasHeader ? headerMap.get(field) : fallbackIdx;
      if (idx === undefined || idx < 0 || idx >= row.cells.length) return '';
      return row.cells[idx] ?? '';
    };

    const word = get('word', 0).trim();
    if (!word || !isValidHeadword(word)) {
      issues.push({
        line: row.line,
        raw: row.cells.join(','),
        severity: 'error',
        message: word
          ? `第 ${row.line} 行不是有效的英文单词（"${word}"）`
          : `第 ${row.line} 行缺少有效的英文单词（word）`,
      });
      continue;
    }

    const pos = hasHeader ? get('pos') : row.cells.length >= 3 ? get('pos', 1) : '';
    const meaning = (hasHeader
      ? get('meaning')
      : row.cells.length >= 3
        ? get('meaning', 2)
        : get('meaning', 1)).trim();

    if (!meaning) {
      issues.push({
        line: row.line,
        raw: row.cells.join(','),
        severity: 'error',
        message: `第 ${row.line} 行「${word}」缺少释义列（meaning）内容，无法导入`,
      });
      continue;
    }

    const statusRaw = get('bookStatus').toLowerCase();
    const bookStatus = VALID_BOOK_STATUS_SET.has(statusRaw)
      ? (statusRaw as BookStatus)
      : undefined;

    const freq = parseOptionalFrequency(get('frequency'), get('isHighFreq'));
    const rawCollocations = get('collocations');

    candidates.push({
      line: row.line,
      raw: row.cells.join(','),
      word,
      letterStructure: get('letterStructure') || undefined,
      pos,
      meaning,
      englishDef: get('englishDef') || undefined,
      pattern: get('pattern') || undefined,
      collocations: parseCollocationStrings(rawCollocations),
      collocationItems: parseCollocationItems(rawCollocations),
      example: get('example') || undefined,
      examples: parseExampleItems(get('examples')),
      derivatives: parseDerivativeItems(get('derivatives')),
      aiExplanation: get('aiExplanation') || undefined,
      uk: get('uk') || undefined,
      us: get('us') || undefined,
      chapter: parsePositiveInt(get('chapter')),
      frequency: freq,
      isHighFreq: freq !== undefined ? freq === 'high' : undefined,
      topics: parseTopics(get('topics')),
      notes: get('notes') || undefined,
      learnedInChapter: get('learnedInChapter')
        ? parseBooleanFlag(get('learnedInChapter'))
        : undefined,
      bookStatus,
      inWordbook: get('inWordbook') ? parseBooleanFlag(get('inWordbook')) : undefined,
    });
  }

  return { totalRows: dataRows.length, candidates };
}

function parseTxtCandidates(
  content: string,
  issues: ImportRowIssue[],
): { totalRows: number; candidates: RawWordCandidate[] } {
  const lines = stripBom(content).split(/\r?\n/);
  const candidates: RawWordCandidate[] = [];
  let totalRows = 0;

  lines.forEach((rawLine, index) => {
    const lineNum = index + 1;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      return;
    }
    totalRows += 1;

    let parts: string[] | null = null;
    if (trimmed.includes('\t')) {
      parts = trimmed.split('\t').map((s) => s.trim());
    } else if (trimmed.includes('|')) {
      parts = trimmed.split('|').map((s) => s.trim());
    } else {
      const colonMatch = /^([^:：]+)\s*[:：]\s*(.+)$/.exec(trimmed);
      const dashMatch = /^(.+?)\s+(?:--|-|—|–)\s+(.+)$/.exec(trimmed);
      if (colonMatch) {
        const left = colonMatch[1].trim();
        const right = colonMatch[2].trim();
        if (left && right && !right.startsWith('//')) {
          parts = [left, right];
        }
      } else if (dashMatch) {
        const left = dashMatch[1].trim();
        const right = dashMatch[2].trim();
        if (left && right) {
          parts = [left, right];
        }
      }
    }

    if (!parts) {
      issues.push({
        line: lineNum,
        raw: trimmed,
        severity: 'error',
        message: `第 ${lineNum} 行格式无法识别，请使用 Tab、竖线「|」、冒号「:」或两侧带空格的破折号「 - 」分隔单词与释义`,
      });
      return;
    }

    const word = (parts[0] ?? '').trim();
    if (!isValidHeadword(word)) {
      issues.push({
        line: lineNum,
        raw: trimmed,
        severity: 'error',
        message: `第 ${lineNum} 行不是有效的英文单词（"${word || trimmed}"），请检查格式`,
      });
      return;
    }

    let pos = '';
    let meaning = '';
    let example: string | undefined;
    let uk: string | undefined;
    let us: string | undefined;

    if (parts.length === 2) {
      meaning = parts[1].trim();
    } else if (parts.length >= 3) {
      const maybePos = splitCompoundPos(parts[1]);
      if (maybePos.length > 0) {
        pos = parts[1];
        meaning = (parts[2] ?? '').trim();
        example = parts[3] || undefined;
        uk = parts[4] || undefined;
        us = parts[5] || undefined;
      } else {
        meaning = (parts[1] ?? '').trim();
        example = parts[2] || undefined;
        uk = parts[3] || undefined;
        us = parts[4] || undefined;
      }
    }

    if (!meaning) {
      issues.push({
        line: lineNum,
        raw: trimmed,
        severity: 'error',
        message: `第 ${lineNum} 行「${word}」缺少释义内容，请补充分隔符后的中文释义`,
      });
      return;
    }

    candidates.push({
      line: lineNum,
      raw: trimmed,
      word,
      pos,
      meaning,
      example,
      uk,
      us,
    });
  });

  if (totalRows === 0) {
    issues.push({
      line: 1,
      severity: 'error',
      message: 'TXT 内容为空，未找到可导入的词条',
    });
  }

  return { totalRows, candidates };
}

function parseJsonCandidates(
  content: string,
  issues: ImportRowIssue[],
): {
  totalRows: number;
  candidates: RawWordCandidate[];
  isOpenDictBackup: boolean;
  aiCacheEntries?: AiCacheEntry[];
  quizSessions?: QuizSessionRecord[];
  draftWords?: AdminDraftWord[];
  checkPlans?: AiCheckPlan[];
  importedSettings?: Partial<AppSettings>;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripBom(content));
  } catch (err) {
    const detail = err instanceof Error ? err.message : '语法错误';
    issues.push({
      line: 1,
      severity: 'error',
      message: `JSON 格式损坏，无法解析：${detail}`,
    });
    return { totalRows: 0, candidates: [], isOpenDictBackup: false };
  }

  let wordArray: unknown[];
  let isOpenDictBackup = false;
  let aiCacheEntries: AiCacheEntry[] | undefined;
  let quizSessions: QuizSessionRecord[] | undefined;
  let draftWords: AdminDraftWord[] | undefined;
  let checkPlans: AiCheckPlan[] | undefined;
  let importedSettings: Partial<AppSettings> | undefined;

  if (Array.isArray(parsed)) {
    wordArray = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as ExportBackupPayload).words)
  ) {
    const backup = parsed as Partial<ExportBackupPayload>;
    wordArray = backup.words ?? [];
    isOpenDictBackup = backup.app === 'OpenDict' || typeof backup.schemaVersion === 'number';
    if (Array.isArray(backup.aiCache)) {
      aiCacheEntries = backup.aiCache;
    }
    if (Array.isArray(backup.quizSessions)) {
      quizSessions = backup.quizSessions;
    }
    if (Array.isArray(backup.draftWords)) {
      draftWords = backup.draftWords;
    }
    if (Array.isArray(backup.checkPlans)) {
      checkPlans = backup.checkPlans;
    }
    if (backup.settings && typeof backup.settings === 'object') {
      // Never allow imported backups to restore or flip the default-OFF adminPipeline switch,
      // overwrite local AI provider credentials (`ai.apiKey` and `ai.fallback.apiKey`),
      // or overwrite local cloud sync credentials (`cloudSync.token`).
      const {
        adminPipeline: _strippedAdminPipeline,
        ai: _strippedAi,
        cloudSync: _strippedCloudSync,
        ...safeImportedSettings
      } = backup.settings;
      void _strippedAdminPipeline;
      void _strippedAi;
      void _strippedCloudSync;
      importedSettings = safeImportedSettings;
    }
  } else {
    issues.push({
      line: 1,
      severity: 'error',
      message: 'JSON 结构不支持：需要词条数组 [...] 或包含 words 数组的 OpenDict 备份对象',
    });
    return { totalRows: 0, candidates: [], isOpenDictBackup: false };
  }

  const candidates: RawWordCandidate[] = [];
  wordArray.forEach((item, idx) => {
    const rowNum = idx + 1;
    if (!item || typeof item !== 'object') {
      issues.push({
        line: rowNum,
        severity: 'error',
        message: `第 ${rowNum} 条记录不是有效的词条对象`,
      });
      return;
    }

    const obj = item as Record<string, unknown>;
    const word = typeof obj.word === 'string' ? obj.word.trim() : '';
    if (!word) {
      issues.push({
        line: rowNum,
        raw: JSON.stringify(item).slice(0, 120),
        severity: 'error',
        message: `第 ${rowNum} 条记录缺少必填字段 word`,
      });
      return;
    }

    const rawPosArray: PosTag[] | undefined = Array.isArray(obj.pos)
      ? obj.pos
          .flatMap((p) => (typeof p === 'string' ? splitCompoundPos(p) : []))
          .filter((v, i, arr) => arr.indexOf(v) === i)
      : undefined;

    const rawPosMeanings: PosMeaning[] | undefined = Array.isArray(obj.posMeanings)
      ? obj.posMeanings
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
          .map((m) => {
            const tags = typeof m.pos === 'string' ? splitCompoundPos(m.pos) : [];
            return {
              pos: tags[0] ?? 'n.',
              meaning: typeof m.meaning === 'string' ? m.meaning.trim() : '',
              englishDef: typeof m.englishDef === 'string' ? m.englishDef.trim() : undefined,
              pattern: typeof m.pattern === 'string' ? m.pattern.trim() : undefined,
              collocations: parseCollocationStrings(m.collocations),
              example: typeof m.example === 'string' ? m.example.trim() : undefined,
            };
          })
          .filter((m) => Boolean(m.meaning))
      : undefined;

    const phoneticsObj =
      obj.phonetics && typeof obj.phonetics === 'object'
        ? (obj.phonetics as Record<string, unknown>)
        : {};

    const statusStr = typeof obj.bookStatus === 'string' ? obj.bookStatus : '';
    const bookStatus = VALID_BOOK_STATUS_SET.has(statusStr)
      ? (statusStr as BookStatus)
      : undefined;

    const srsObj =
      obj.srs && typeof obj.srs === 'object' ? (obj.srs as WordEntry['srs']) : undefined;

    const frequency = parseOptionalFrequency(obj.frequency, obj.isHighFreq);
    const publishedBy =
      typeof obj.publishedBy === 'string' && VALID_PUBLISHED_BY_SET.has(obj.publishedBy)
        ? (obj.publishedBy as WordPublishedBy)
        : undefined;

    const verificationSummary =
      obj.verificationSummary && typeof obj.verificationSummary === 'object'
        ? (obj.verificationSummary as WordVerificationSummary)
        : undefined;

    candidates.push({
      line: rowNum,
      word,
      letterStructure: typeof obj.letterStructure === 'string' ? obj.letterStructure : undefined,
      pos: typeof obj.pos === 'string' ? obj.pos : undefined,
      posArray: rawPosArray,
      posMeanings: rawPosMeanings,
      meaning: typeof obj.meaning === 'string' ? obj.meaning : undefined,
      englishDef: typeof obj.englishDef === 'string' ? obj.englishDef : undefined,
      pattern: typeof obj.pattern === 'string' ? obj.pattern : undefined,
      collocations: parseCollocationStrings(obj.collocations),
      collocationItems: parseCollocationItems(obj.collocations),
      example: typeof obj.example === 'string' ? obj.example : undefined,
      examples: parseExampleItems(obj.examples),
      derivatives: parseDerivativeItems(obj.derivatives),
      aiExplanation: typeof obj.aiExplanation === 'string' ? obj.aiExplanation : undefined,
      uk:
        typeof phoneticsObj.uk === 'string'
          ? phoneticsObj.uk
          : typeof obj.uk === 'string'
            ? obj.uk
            : undefined,
      us:
        typeof phoneticsObj.us === 'string'
          ? phoneticsObj.us
          : typeof obj.us === 'string'
            ? obj.us
            : undefined,
      chapter: parsePositiveInt(obj.chapter),
      orderInChapter: parsePositiveInt(obj.orderInChapter),
      frequency,
      isHighFreq: frequency !== undefined ? frequency === 'high' : undefined,
      topics: parseTopics(obj.topics),
      notes: typeof obj.notes === 'string' ? obj.notes : undefined,
      learnedInChapter:
        typeof obj.learnedInChapter === 'boolean' ? obj.learnedInChapter : undefined,
      bookStatus,
      inWordbook: typeof obj.inWordbook === 'boolean' ? obj.inWordbook : undefined,
      srs: srsObj,
      source:
        obj.source === 'builtin' || obj.source === 'import' || obj.source === 'manual'
          ? obj.source
          : 'import',
      publishedBy,
      verificationSummary,
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : undefined,
    });
  });

  return {
    totalRows: wordArray.length,
    candidates,
    isOpenDictBackup,
    aiCacheEntries,
    quizSessions,
    draftWords,
    checkPlans,
    importedSettings,
  };
}

export interface PreviewImportOptions {
  format?: ImportFormat;
  filename?: string;
  fileName?: string;
  existingWords?: WordEntry[];
  startChapter?: number;
  chapterSize?: number;
  today?: string;
  overwriteProgress?: boolean;
}

/**
 * Dry-Run preview for CSV / TXT / JSON vocabulary imports.
 * Populates all 9 V1 word attributes, auto-splits unassigned words into 20-word chapters,
 * normalizes POS, flags line-level issues, and previews duplicate merges.
 */
export function previewImport(
  content: string,
  options: PreviewImportOptions = {},
): ImportPreviewResult {
  const effectiveFilename = options.filename ?? options.fileName;
  const format = options.format ?? detectImportFormat(effectiveFilename, content);
  const existingWords = options.existingWords ?? [];
  const chapterSize = Math.max(1, options.chapterSize ?? DEFAULT_CHAPTER_SIZE);
  const today = options.today ?? formatLocalDate();
  const nowIso = new Date().toISOString();

  const existingById = new Map<string, WordEntry>();
  const chapterUsedOrders = new Map<number, Set<number>>();
  const markOrderUsed = (ch: number, order: number) => {
    let used = chapterUsedOrders.get(ch);
    if (!used) {
      used = new Set<number>();
      chapterUsedOrders.set(ch, used);
    }
    used.add(order);
  };

  let maxExistingChapter = 0;
  for (const w of existingWords) {
    existingById.set(w.id, w);
    if (w.packId === 'custom') {
      if (w.chapter > maxExistingChapter) {
        maxExistingChapter = w.chapter;
      }
      markOrderUsed(w.chapter, w.orderInChapter);
    }
  }

  const allocateChapterSlot = (
    preferredChapter: number,
    preferredOrder?: number | null,
  ): { chapter: number; orderInChapter: number } => {
    let ch = Math.max(1, preferredChapter);
    while (true) {
      const used = chapterUsedOrders.get(ch) ?? new Set<number>();
      if (used.size < chapterSize) {
        let order = 1;
        if (
          ch === preferredChapter &&
          preferredOrder &&
          preferredOrder >= 1 &&
          preferredOrder <= chapterSize &&
          !used.has(preferredOrder)
        ) {
          order = preferredOrder;
        } else {
          while (order <= chapterSize && used.has(order)) {
            order += 1;
          }
        }
        markOrderUsed(ch, order);
        return { chapter: ch, orderInChapter: order };
      }
      ch += 1;
    }
  };

  let autoCursorChapter: number;
  if (options.startChapter !== undefined) {
    autoCursorChapter = Math.max(1, options.startChapter);
  } else if (maxExistingChapter > 0) {
    const trailingUsed = chapterUsedOrders.get(maxExistingChapter)?.size ?? 0;
    autoCursorChapter = trailingUsed < chapterSize ? maxExistingChapter : maxExistingChapter + 1;
  } else {
    autoCursorChapter = 1;
  }

  const issues: ImportRowIssue[] = [];
  let totalRows = 0;
  let candidates: RawWordCandidate[] = [];
  let isOpenDictBackup = false;
  let aiCacheEntries: AiCacheEntry[] | undefined;
  let quizSessions: QuizSessionRecord[] | undefined;
  let draftWords: AdminDraftWord[] | undefined;
  let checkPlans: AiCheckPlan[] | undefined;
  let importedSettings: Partial<AppSettings> | undefined;

  if (format === 'csv') {
    const res = parseCsvCandidates(content, issues);
    totalRows = res.totalRows;
    candidates = res.candidates;
  } else if (format === 'txt') {
    const res = parseTxtCandidates(content, issues);
    totalRows = res.totalRows;
    candidates = res.candidates;
  } else {
    const res = parseJsonCandidates(content, issues);
    totalRows = res.totalRows;
    candidates = res.candidates;
    isOpenDictBackup = res.isOpenDictBackup;
    aiCacheEntries = res.aiCacheEntries;
    quizSessions = res.quizSessions;
    draftWords = res.draftWords;
    checkPlans = res.checkPlans;
    importedSettings = res.importedSettings;
  }

  const effectiveOverwriteProgress = options.overwriteProgress ?? isOpenDictBackup;

  const dedupedWords = new Map<string, WordEntry>();
  let newCount = 0;
  let duplicateCount = 0;
  let missingPosCount = 0;
  let minChapter = Infinity;
  let maxChapter = -Infinity;

  for (const cand of candidates) {
    const id = normalizeWordId(cand.word);
    if (!id) {
      issues.push({
        line: cand.line,
        raw: cand.raw,
        severity: 'error',
        message: `第 ${cand.line} 行单词 "${cand.word}" 无法规范化为有效词条 ID`,
      });
      continue;
    }

    let pos: PosTag[] = [];
    let posMeanings: PosMeaning[] = [];
    let missingPos = false;

    if (cand.posMeanings && cand.posMeanings.length > 0) {
      posMeanings = cand.posMeanings;
      pos =
        cand.posArray && cand.posArray.length > 0
          ? cand.posArray
          : Array.from(new Set(cand.posMeanings.map((m) => m.pos)));
      missingPos = pos.length === 0;
    } else {
      const parsedPos = parsePosAndMeanings(cand.meaning ?? '', cand.pos);
      pos = cand.posArray && cand.posArray.length > 0 ? cand.posArray : parsedPos.pos;
      const englishDefParts = cand.englishDef?.includes(' || ')
        ? cand.englishDef.split(' || ').map((s) => s.trim())
        : null;
      const patternParts = cand.pattern?.includes(' || ')
        ? cand.pattern.split(' || ').map((s) => s.trim())
        : null;

      posMeanings = parsedPos.posMeanings.map((m, idx) => ({
        ...m,
        englishDef: englishDefParts
          ? englishDefParts[idx] || m.englishDef
          : idx === 0 && cand.englishDef
            ? cand.englishDef
            : m.englishDef,
        pattern: patternParts
          ? patternParts[idx] || m.pattern
          : m.pattern || (idx === 0 && cand.pattern ? cand.pattern : undefined),
        collocations: idx === 0 && cand.collocations ? cand.collocations : m.collocations,
        example: idx === 0 && cand.example ? cand.example : m.example,
      }));
      missingPos = pos.length === 0;
    }

    if (missingPos) {
      missingPosCount += 1;
      issues.push({
        line: cand.line,
        raw: cand.word,
        severity: 'warning',
        message: `第 ${cand.line} 行 "${cand.word}" 未识别到词性，已降级为「待补全词性」`,
      });
    }

    const existing = existingById.get(id);
    const alreadySeenInFile = dedupedWords.get(id);

    let chapter: number;
    let orderInChapter: number;
    if (existing) {
      chapter = existing.chapter;
      orderInChapter = existing.orderInChapter;
    } else if (alreadySeenInFile) {
      chapter = alreadySeenInFile.chapter;
      orderInChapter = alreadySeenInFile.orderInChapter;
    } else if (cand.chapter) {
      const slot = allocateChapterSlot(cand.chapter, cand.orderInChapter);
      chapter = slot.chapter;
      orderInChapter = slot.orderInChapter;
      if (slot.chapter !== cand.chapter) {
        issues.push({
          line: cand.line,
          raw: cand.word,
          severity: 'warning',
          message: `第 ${cand.line} 行 "${cand.word}" 指定的第 ${cand.chapter} 章已满 ${chapterSize} 词，已自动顺延至第 ${slot.chapter} 章（第 ${slot.orderInChapter}/${chapterSize} 词）`,
        });
      }
    } else {
      const slot = allocateChapterSlot(autoCursorChapter);
      chapter = slot.chapter;
      orderInChapter = slot.orderInChapter;
      autoCursorChapter = slot.chapter;
    }

    const hasExplicitLetterStructure = Boolean(cand.letterStructure?.trim());
    const hasExplicitFrequency = cand.frequency !== undefined || cand.isHighFreq !== undefined;
    const frequency: WordFrequency =
      cand.frequency ?? (cand.isHighFreq ? 'high' : 'medium');

    const collocations: WordCollocationItem[] =
      cand.collocationItems ??
      posMeanings
        .flatMap((m) => m.collocations ?? [])
        .slice(0, 3)
        .map((phrase) => ({ phrase, meaning: '' }));

    const examples: WordExampleItem[] =
      cand.examples ??
      (cand.example
        ? [{ sentence: cand.example, translation: '' }]
        : posMeanings
            .filter((m) => Boolean(m.example))
            .slice(0, 2)
            .map((m) => ({ sentence: m.example!, translation: '' })));

    const bookStatus: BookStatus = cand.bookStatus ?? 'new';
    const learnedInChapter =
      typeof cand.learnedInChapter === 'boolean'
        ? cand.learnedInChapter
        : bookStatus !== 'new';

    const resolvedSource = cand.source ?? 'import';
    const resolvedPackId = resolvedSource === 'builtin' ? 'ielts-core' : 'custom';

    const rawEntry: WordEntry = {
      id,
      word: cand.word,
      chapter,
      orderInChapter,
      packId: resolvedPackId,
      sourcePackIds: [resolvedPackId],
      letterStructure:
        cand.letterStructure?.trim() || buildLetterStructureHeuristic(cand.word),
      phonetics: {
        uk: cand.uk,
        us: cand.us,
      },
      pos,
      posMeanings,
      frequency,
      isHighFreq: frequency === 'high',
      topics: cand.topics && cand.topics.length > 0 ? cand.topics : ['general'],
      collocations,
      examples,
      derivatives: cand.derivatives ?? [],
      aiExplanation: cand.aiExplanation,
      learnedInChapter,
      bookStatus,
      inWordbook: cand.inWordbook ?? false,
      srs: cand.srs ?? createInitialSrs(today),
      source: resolvedSource,
      publishedBy: cand.publishedBy ?? (resolvedSource === 'builtin' ? 'builtin' : 'import'),
      verificationSummary: cand.verificationSummary,
      notes: cand.notes,
      createdAt: cand.createdAt ?? nowIso,
      updatedAt: nowIso,
    };

    const mergeHints: MergeWordHints = {
      hasExplicitLetterStructure,
      hasExplicitFrequency,
    };

    if (alreadySeenInFile) {
      duplicateCount += 1;
      dedupedWords.set(
        id,
        mergeWordPreservingProgress(
          alreadySeenInFile,
          rawEntry,
          effectiveOverwriteProgress,
          mergeHints,
        ),
      );
    } else if (existing) {
      duplicateCount += 1;
      dedupedWords.set(
        id,
        mergeWordPreservingProgress(existing, rawEntry, effectiveOverwriteProgress, mergeHints),
      );
    } else {
      newCount += 1;
      dedupedWords.set(id, rawEntry);
    }

    const finalEntry = dedupedWords.get(id)!;
    if (finalEntry.chapter < minChapter) minChapter = finalEntry.chapter;
    if (finalEntry.chapter > maxChapter) maxChapter = finalEntry.chapter;
  }

  const validWords = Array.from(dedupedWords.values());

  return {
    format,
    isOpenDictBackup,
    totalRows,
    validWords,
    newCount,
    duplicateCount,
    chapterRange: validWords.length > 0 ? [minChapter, maxChapter] : null,
    missingPosCount,
    issues,
    aiCacheEntries,
    quizSessions,
    draftWords,
    checkPlans,
    importedSettings,
  };
}

export interface CommitImportOptions {
  database?: OpenDictDB;
  batchSize?: number;
  importAiCache?: boolean;
  importQuizSessions?: boolean;
  overwriteProgress?: boolean;
}

export interface CommitImportResult {
  inserted: number;
  updated: number;
  totalWritten: number;
  aiCacheImported: number;
  quizSessionsImported: number;
  draftWordsImported: number;
  checkPlansImported: number;
}

/**
 * Persist a previewed import into IndexedDB in 500-word batches.
 * Preserves existing learning progress on duplicate words unless `overwriteProgress` is true
 * (which defaults to true for recognized OpenDict JSON backups).
 * Restores non-secret UI preferences from backup without touching local API keys.
 */
export async function commitImport(
  preview: ImportPreviewResult,
  options: CommitImportOptions = {},
): Promise<CommitImportResult> {
  const database = options.database ?? db;
  const batchSize = Math.max(50, options.batchSize ?? DEFAULT_BATCH_SIZE);
  const overwriteProgress = options.overwriteProgress ?? Boolean(preview.isOpenDictBackup);

  let inserted = 0;
  let updated = 0;
  let aiCacheImported = 0;
  let quizSessionsImported = 0;
  let draftWordsImported = 0;
  let checkPlansImported = 0;
  let totalWritten = 0;

  await database.transaction(
    'rw',
    [
      database.words,
      database.aiCache,
      database.quizSessions,
      database.draftWords,
      database.checkPlans,
      database.settings,
    ],
    async () => {
      const existingList = await database.words.toArray();
      const existingMap = new Map<string, WordEntry>(existingList.map((w) => [w.id, w]));

      const toWrite: WordEntry[] = [];
      for (const incoming of preview.validWords) {
        const existing = existingMap.get(incoming.id);
        if (existing) {
          updated += 1;
          toWrite.push(mergeWordPreservingProgress(existing, incoming, overwriteProgress));
        } else {
          inserted += 1;
          toWrite.push(incoming);
        }
      }

      for (let i = 0; i < toWrite.length; i += batchSize) {
        const chunk = toWrite.slice(i, i + batchSize);
        await database.words.bulkPut(chunk);
      }
      totalWritten = toWrite.length;

      if (
        options.importAiCache !== false &&
        preview.aiCacheEntries &&
        preview.aiCacheEntries.length > 0
      ) {
        const validCache = preview.aiCacheEntries.filter(
          (c) => Boolean(c && typeof c.id === 'string' && c.id.trim().length > 0),
        );
        for (let i = 0; i < validCache.length; i += batchSize) {
          const chunk = validCache.slice(i, i + batchSize);
          await database.aiCache.bulkPut(chunk);
          aiCacheImported += chunk.length;
        }
      }

      if (
        options.importQuizSessions !== false &&
        preview.quizSessions &&
        preview.quizSessions.length > 0
      ) {
        const validSessions = preview.quizSessions.filter(
          (q) => Boolean(q && typeof q.id === 'string' && q.id.trim().length > 0),
        );
        for (let i = 0; i < validSessions.length; i += batchSize) {
          const chunk = validSessions.slice(i, i + batchSize);
          await database.quizSessions.bulkPut(chunk);
          quizSessionsImported += chunk.length;
        }
      }

      if (preview.draftWords && preview.draftWords.length > 0) {
        const validDrafts = preview.draftWords.filter(
          (d) => Boolean(d && typeof d.id === 'string' && d.id.trim().length > 0),
        );
        if (validDrafts.length > 0) {
          await database.draftWords.bulkPut(validDrafts);
          draftWordsImported = validDrafts.length;
        }
      }

      if (preview.checkPlans && preview.checkPlans.length > 0) {
        const validPlans = preview.checkPlans.filter(
          (p) => Boolean(p && typeof p.id === 'string' && p.id.trim().length > 0),
        );
        if (validPlans.length > 0) {
          await database.checkPlans.bulkPut(validPlans);
          checkPlansImported = validPlans.length;
        }
      }

      if (preview.importedSettings) {
        const s = preview.importedSettings;
        const safePatch: Partial<Omit<AppSettings, 'key'>> = {};
        if (s.accent === 'uk' || s.accent === 'us') safePatch.accent = s.accent;
        if (s.theme === 'system' || s.theme === 'light' || s.theme === 'dark') {
          safePatch.theme = s.theme;
        }
        if (s.layoutMode === 'mobile' || s.layoutMode === 'wide') {
          safePatch.layoutMode = s.layoutMode;
        }
        if (
          typeof s.dailyNewLimit === 'number' &&
          Number.isFinite(s.dailyNewLimit) &&
          s.dailyNewLimit >= 1
        ) {
          safePatch.dailyNewLimit = Math.round(s.dailyNewLimit);
        }
        if (typeof s.autoPlayAudio === 'boolean') safePatch.autoPlayAudio = s.autoPlayAudio;
        if (typeof s.showPhonetics === 'boolean') safePatch.showPhonetics = s.showPhonetics;
        // Security: NEVER restore `adminPipeline`, AI secrets (`ai.apiKey` / `ai.fallback.apiKey`),
        // or cloud sync secrets (`cloudSync.token`) from imported JSON backups so an untrusted
        // backup cannot flip admin switches or clobber local credentials.
        if (Object.keys(safePatch).length > 0) {
          await saveSettings(safePatch, database);
        }
      }
    },
  );

  return {
    inserted,
    updated,
    totalWritten,
    aiCacheImported,
    quizSessionsImported,
    draftWordsImported,
    checkPlansImported,
  };
}
