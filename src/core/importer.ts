import { db, normalizeWordId, saveSettings, type OpenDictDB } from '../db';
import {
  ALL_IELTS_TOPICS,
  type AiCacheEntry,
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
  type WordEntry,
} from '../types';
import { parsePosAndMeanings, splitCompoundPos } from './posParser';
import { createInitialSrs, formatLocalDate } from './srs';

const DEFAULT_CHAPTER_SIZE = 20;
const DEFAULT_BATCH_SIZE = 500;
const VALID_TOPIC_SET = new Set<string>(ALL_IELTS_TOPICS);
const VALID_BOOK_STATUS_SET = new Set<string>(['new', 'forgot', 'fuzzy', 'known']);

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

function parseCollocations(raw: unknown): string[] | undefined {
  if (Array.isArray(raw)) {
    const cleaned = raw.map((x) => String(x).trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const cleaned = raw
      .split(/[;|；]/)
      .map((s) => s.trim())
      .filter(Boolean);
    return cleaned.length > 0 ? cleaned : undefined;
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

/**
 * Merge an incoming word with an existing stored word while strictly preserving
 * existing SRS progress, status, and wordbook membership (unless overwriteProgress=true).
 */
export function mergeWordPreservingProgress(
  existing: WordEntry,
  incoming: WordEntry,
  overwriteProgress = false,
): WordEntry {
  const mergedPos = Array.from(
    new Set<PosTag>([
      ...(incoming.pos.length > 0 ? incoming.pos : []),
      ...existing.pos,
    ]),
  );

  const mergedMeanings: PosMeaning[] =
    incoming.posMeanings.length > 0 && incoming.pos.length > 0
      ? incoming.posMeanings
      : existing.posMeanings.length > 0
        ? existing.posMeanings
        : incoming.posMeanings;

  const mergedTopics = Array.from(
    new Set<IeltsTopic>([
      ...existing.topics.filter((t) => t !== 'general'),
      ...incoming.topics.filter((t) => t !== 'general'),
    ]),
  );

  return {
    ...incoming,
    id: existing.id,
    word: incoming.word || existing.word,
    chapter: existing.chapter,
    orderInChapter: existing.orderInChapter,
    isHighFreq: existing.isHighFreq || incoming.isHighFreq,
    topics: mergedTopics.length > 0 ? mergedTopics : ['general'],
    pos: mergedPos,
    posMeanings: mergedMeanings,
    phonetics: {
      uk: incoming.phonetics.uk || existing.phonetics.uk,
      us: incoming.phonetics.us || existing.phonetics.us,
    },
    bookStatus: overwriteProgress ? incoming.bookStatus : existing.bookStatus,
    inWordbook: overwriteProgress ? incoming.inWordbook : existing.inWordbook,
    srs: overwriteProgress ? incoming.srs : existing.srs,
    notes: incoming.notes ?? existing.notes,
    source: existing.source === 'builtin' ? 'builtin' : incoming.source,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  };
}

interface RawWordCandidate {
  line: number;
  raw?: string;
  word: string;
  pos?: string;
  meaning?: string;
  englishDef?: string;
  pattern?: string;
  collocations?: string[];
  example?: string;
  uk?: string;
  us?: string;
  chapter?: number | null;
  orderInChapter?: number | null;
  isHighFreq?: boolean;
  topics?: IeltsTopic[];
  notes?: string;
  posMeanings?: PosMeaning[];
  posArray?: PosTag[];
  bookStatus?: BookStatus;
  inWordbook?: boolean;
  srs?: WordEntry['srs'];
  source?: WordEntry['source'];
  createdAt?: string;
}

const CSV_HEADER_ALIASES: Record<string, string> = {
  word: 'word',
  term: 'word',
  vocabulary: 'word',
  单词: 'word',
  词汇: 'word',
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
  example: 'example',
  sentence: 'example',
  例句: 'example',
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
  bookstatus: 'bookStatus',
  inwordbook: 'inWordbook',
};

function normalizeHeaderKey(cell: string): string {
  return cell.trim().toLowerCase().replace(/[\s_-]+/g, '');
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
  const candidates: RawWordCandidate[] = [];

  for (const row of dataRows) {
    const get = (field: string, fallbackIdx?: number): string => {
      const idx = hasHeader ? headerMap.get(field) : fallbackIdx;
      if (idx === undefined || idx < 0 || idx >= row.cells.length) return '';
      return row.cells[idx] ?? '';
    };

    const word = get('word', 0).trim();
    if (!word) {
      issues.push({
        line: row.line,
        raw: row.cells.join(','),
        severity: 'error',
        message: `第 ${row.line} 行缺少有效的英文单词（word）`,
      });
      continue;
    }

    const pos = hasHeader ? get('pos') : row.cells.length >= 3 ? get('pos', 1) : '';
    const meaning = hasHeader
      ? get('meaning')
      : row.cells.length >= 3
        ? get('meaning', 2)
        : get('meaning', 1);

    const statusRaw = get('bookStatus').toLowerCase();
    const bookStatus = VALID_BOOK_STATUS_SET.has(statusRaw)
      ? (statusRaw as BookStatus)
      : undefined;

    candidates.push({
      line: row.line,
      raw: row.cells.join(','),
      word,
      pos,
      meaning,
      englishDef: get('englishDef') || undefined,
      pattern: get('pattern') || undefined,
      collocations: parseCollocations(get('collocations')),
      example: get('example') || undefined,
      uk: get('uk') || undefined,
      us: get('us') || undefined,
      chapter: parsePositiveInt(get('chapter')),
      isHighFreq: parseBooleanFlag(get('isHighFreq')),
      topics: parseTopics(get('topics')),
      notes: get('notes') || undefined,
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

    let parts: string[];
    if (trimmed.includes('\t')) {
      parts = trimmed.split('\t').map((s) => s.trim());
    } else if (trimmed.includes('|')) {
      parts = trimmed.split('|').map((s) => s.trim());
    } else {
      // Support "word - vt. meaning" or "word   vt. meaning" or plain word
      const dashMatch = /^([a-zA-Z][a-zA-Z\s'-]{0,48}?)\s*(?:--|—|-|:)\s*(.+)$/.exec(trimmed);
      if (dashMatch) {
        parts = [dashMatch[1].trim(), dashMatch[2].trim()];
      } else {
        const spaceMatch = /^([a-zA-Z][a-zA-Z'-]{0,48})\s+(.+)$/.exec(trimmed);
        if (spaceMatch) {
          parts = [spaceMatch[1].trim(), spaceMatch[2].trim()];
        } else {
          parts = [trimmed];
        }
      }
    }

    const word = (parts[0] ?? '').trim();
    if (!word || !/[a-zA-Z]/.test(word)) {
      issues.push({
        line: lineNum,
        raw: trimmed,
        severity: 'error',
        message: `第 ${lineNum} 行缺少有效的英文单词（word）`,
      });
      return;
    }

    let pos = '';
    let meaning = '';
    let example: string | undefined;
    let uk: string | undefined;
    let us: string | undefined;

    if (parts.length === 2) {
      meaning = parts[1];
    } else if (parts.length >= 3) {
      const maybePos = splitCompoundPos(parts[1]);
      if (maybePos.length > 0) {
        pos = parts[1];
        meaning = parts[2];
        example = parts[3] || undefined;
        uk = parts[4] || undefined;
        us = parts[5] || undefined;
      } else {
        meaning = parts[1];
        example = parts[2] || undefined;
        uk = parts[3] || undefined;
        us = parts[4] || undefined;
      }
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
  let importedSettings: Partial<AppSettings> | undefined;

  if (Array.isArray(parsed)) {
    wordArray = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as ExportBackupPayload).words)) {
    const backup = parsed as Partial<ExportBackupPayload>;
    wordArray = backup.words ?? [];
    isOpenDictBackup =
      backup.app === 'OpenDict' || typeof backup.schemaVersion === 'number';
    if (Array.isArray(backup.aiCache)) {
      aiCacheEntries = backup.aiCache;
    }
    if (Array.isArray(backup.quizSessions)) {
      quizSessions = backup.quizSessions;
    }
    if (backup.settings && typeof backup.settings === 'object') {
      importedSettings = backup.settings;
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
              collocations: parseCollocations(m.collocations),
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

    candidates.push({
      line: rowNum,
      word,
      pos: typeof obj.pos === 'string' ? obj.pos : undefined,
      posArray: rawPosArray,
      posMeanings: rawPosMeanings,
      meaning: typeof obj.meaning === 'string' ? obj.meaning : undefined,
      englishDef: typeof obj.englishDef === 'string' ? obj.englishDef : undefined,
      pattern: typeof obj.pattern === 'string' ? obj.pattern : undefined,
      collocations: parseCollocations(obj.collocations),
      example: typeof obj.example === 'string' ? obj.example : undefined,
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
      isHighFreq: parseBooleanFlag(obj.isHighFreq),
      topics: parseTopics(obj.topics),
      notes: typeof obj.notes === 'string' ? obj.notes : undefined,
      bookStatus,
      inWordbook: typeof obj.inWordbook === 'boolean' ? obj.inWordbook : undefined,
      srs: srsObj,
      source:
        obj.source === 'builtin' || obj.source === 'import' || obj.source === 'manual'
          ? obj.source
          : 'import',
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : undefined,
    });
  });

  return {
    totalRows: wordArray.length,
    candidates,
    isOpenDictBackup,
    aiCacheEntries,
    quizSessions,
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
 * Auto-splits unassigned words into 20-word chapters, normalizes POS, flags line-level
 * issues, and previews duplicate merges (preserving existing SRS progress by default,
 * or restoring backed-up SRS progress for OpenDict JSON backups).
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
  let maxExistingChapter = 0;
  for (const w of existingWords) {
    existingById.set(w.id, w);
    if (w.chapter > maxExistingChapter) {
      maxExistingChapter = w.chapter;
    }
  }

  const baseStartChapter =
    options.startChapter ?? (maxExistingChapter > 0 ? maxExistingChapter + 1 : 1);

  const issues: ImportRowIssue[] = [];
  let totalRows = 0;
  let candidates: RawWordCandidate[] = [];
  let isOpenDictBackup = false;
  let aiCacheEntries: AiCacheEntry[] | undefined;
  let quizSessions: QuizSessionRecord[] | undefined;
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
    importedSettings = res.importedSettings;
  }

  const effectiveOverwriteProgress = options.overwriteProgress ?? isOpenDictBackup;

  const dedupedWords = new Map<string, WordEntry>();
  let newWordSequence = 0;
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
      posMeanings = parsedPos.posMeanings.map((m, idx) => ({
        ...m,
        englishDef: idx === 0 && cand.englishDef ? cand.englishDef : m.englishDef,
        pattern: cand.pattern || m.pattern,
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
      chapter = cand.chapter;
      orderInChapter = cand.orderInChapter ?? (newWordSequence % chapterSize) + 1;
      newWordSequence += 1;
    } else {
      chapter = baseStartChapter + Math.floor(newWordSequence / chapterSize);
      orderInChapter = (newWordSequence % chapterSize) + 1;
      newWordSequence += 1;
    }

    const rawEntry: WordEntry = {
      id,
      word: cand.word,
      chapter,
      orderInChapter,
      isHighFreq: Boolean(cand.isHighFreq),
      topics: cand.topics && cand.topics.length > 0 ? cand.topics : ['general'],
      pos,
      posMeanings,
      phonetics: {
        uk: cand.uk,
        us: cand.us,
      },
      bookStatus: cand.bookStatus ?? 'new',
      inWordbook: cand.inWordbook ?? false,
      srs: cand.srs ?? createInitialSrs(today),
      source: cand.source ?? 'import',
      notes: cand.notes,
      createdAt: cand.createdAt ?? nowIso,
      updatedAt: nowIso,
    };

    if (alreadySeenInFile) {
      duplicateCount += 1;
      dedupedWords.set(
        id,
        mergeWordPreservingProgress(alreadySeenInFile, rawEntry, effectiveOverwriteProgress),
      );
    } else if (existing) {
      duplicateCount += 1;
      dedupedWords.set(
        id,
        mergeWordPreservingProgress(existing, rawEntry, effectiveOverwriteProgress),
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
}

/**
 * Persist a previewed import into IndexedDB in 500-word batches.
 * Preserves existing SRS progress on duplicate words unless overwriteProgress is true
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

  const existingList = await database.words.toArray();
  const existingMap = new Map<string, WordEntry>(existingList.map((w) => [w.id, w]));

  let inserted = 0;
  let updated = 0;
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

  let aiCacheImported = 0;
  if (options.importAiCache !== false && preview.aiCacheEntries && preview.aiCacheEntries.length > 0) {
    for (let i = 0; i < preview.aiCacheEntries.length; i += batchSize) {
      const chunk = preview.aiCacheEntries.slice(i, i + batchSize);
      await database.aiCache.bulkPut(chunk);
      aiCacheImported += chunk.length;
    }
  }

  let quizSessionsImported = 0;
  if (
    options.importQuizSessions !== false &&
    preview.quizSessions &&
    preview.quizSessions.length > 0
  ) {
    for (let i = 0; i < preview.quizSessions.length; i += batchSize) {
      const chunk = preview.quizSessions.slice(i, i + batchSize);
      await database.quizSessions.bulkPut(chunk);
      quizSessionsImported += chunk.length;
    }
  }

  if (preview.importedSettings) {
    const s = preview.importedSettings;
    const safePatch: Partial<Omit<AppSettings, 'key'>> = {};
    if (s.accent === 'uk' || s.accent === 'us') safePatch.accent = s.accent;
    if (s.theme === 'system' || s.theme === 'light' || s.theme === 'dark') safePatch.theme = s.theme;
    if (s.layoutMode === 'mobile' || s.layoutMode === 'wide') safePatch.layoutMode = s.layoutMode;
    if (typeof s.dailyNewLimit === 'number' && Number.isFinite(s.dailyNewLimit) && s.dailyNewLimit >= 1) {
      safePatch.dailyNewLimit = Math.round(s.dailyNewLimit);
    }
    if (typeof s.autoPlayAudio === 'boolean') safePatch.autoPlayAudio = s.autoPlayAudio;
    if (typeof s.showPhonetics === 'boolean') safePatch.showPhonetics = s.showPhonetics;
    if (Object.keys(safePatch).length > 0) {
      await saveSettings(safePatch, database);
    }
  }

  return {
    inserted,
    updated,
    totalWritten: toWrite.length,
    aiCacheImported,
    quizSessionsImported,
  };
}
