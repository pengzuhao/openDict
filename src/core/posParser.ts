import type { PosMeaning, PosTag } from '../types';

export interface ParsedPosResult {
  pos: PosTag[];
  posMeanings: PosMeaning[];
  missingPos: boolean;
}

const POS_ALIAS_MAP: Record<string, PosTag> = {
  vt: 'vt.',
  'vt.': 'vt.',
  'v.t': 'vt.',
  'v.t.': 'vt.',
  transitive: 'vt.',
  及物: 'vt.',
  及物动词: 'vt.',
  vi: 'vi.',
  'vi.': 'vi.',
  'v.i': 'vi.',
  'v.i.': 'vi.',
  intransitive: 'vi.',
  不及物: 'vi.',
  不及物动词: 'vi.',
  v: 'v.',
  'v.': 'v.',
  verb: 'v.',
  动词: 'v.',
  n: 'n.',
  'n.': 'n.',
  noun: 'n.',
  'cn.': 'n.',
  'un.': 'n.',
  'n.[c]': 'n.',
  'n.[u]': 'n.',
  名词: 'n.',
  adj: 'adj.',
  'adj.': 'adj.',
  a: 'adj.',
  'a.': 'adj.',
  adjective: 'adj.',
  形容词: 'adj.',
  adv: 'adv.',
  'adv.': 'adv.',
  ad: 'adv.',
  'ad.': 'adv.',
  adverb: 'adv.',
  副词: 'adv.',
  prep: 'prep.',
  'prep.': 'prep.',
  preposition: 'prep.',
  介词: 'prep.',
  conj: 'conj.',
  'conj.': 'conj.',
  conjunction: 'conj.',
  连词: 'conj.',
  pron: 'pron.',
  'pron.': 'pron.',
  pronoun: 'pron.',
  代词: 'pron.',
  phrase: 'phrase',
  phr: 'phrase',
  'phr.': 'phrase',
  idiom: 'phrase',
  短语: 'phrase',
};

/**
 * Normalize a single POS token (e.g. "v.t.", "及物", "adj") to a canonical PosTag.
 */
export function normalizePosToken(raw: string): PosTag | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/\[(?:c|u|pl|sing)\]/gi, '');
  if (!cleaned) {
    return null;
  }
  return POS_ALIAS_MAP[cleaned] ?? null;
}

/**
 * Split compound POS markers such as "vt.&vi.", "vt./vi.", "n., v.", "adj/adv".
 */
export function splitCompoundPos(rawPos: string): PosTag[] {
  if (!rawPos || typeof rawPos !== 'string') {
    return [];
  }
  const tokens = rawPos
    .replace(/＆/g, '&')
    .replace(/／/g, '/')
    .replace(/、|，|；/g, ',')
    .split(/(?:\s*[&/+,;|]\s*|\s+and\s+)/i)
    .map((part) => part.trim())
    .filter(Boolean);

  const result: PosTag[] = [];
  for (const token of tokens) {
    const normalized = normalizePosToken(token);
    if (normalized && !result.includes(normalized)) {
      result.push(normalized);
    }
  }
  return result;
}

/**
 * Extract English usage/preposition patterns enclosed in parentheses or brackets,
 * e.g. "(with/to)", "(+ sth.)", "(from sth.)", "[+ that]".
 * Preserves Chinese parenthetical notes inside the meaning string.
 */
export function extractPatternFromMeaning(
  rawMeaning: string,
  pos: PosTag,
): { cleanMeaning: string; pattern?: string } {
  if (!rawMeaning || typeof rawMeaning !== 'string') {
    return { cleanMeaning: '' };
  }

  let extracted: string | undefined;
  const patternRegex = /[(\[（]\s*(\+?\s*[a-zA-Z][a-zA-Z0-9\s/.,+~-]{0,40})\s*[)\]）]/g;

  const cleanMeaning = rawMeaning
    .replace(patternRegex, (fullMatch, inner: string) => {
      const candidate = inner.trim();
      // Ignore pure countable/uncountable tags like (C), (U), (pl.)
      if (/^(?:c|u|pl\.?|sing\.?|uk|us|br|am)$/i.test(candidate)) {
        return fullMatch;
      }
      if (!extracted) {
        extracted = candidate;
      }
      return '';
    })
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,;；，]+|[\s,;；，]+$/g, '')
    .trim();

  if (!extracted) {
    return { cleanMeaning: cleanMeaning || rawMeaning.trim() };
  }

  const normalizedPattern = extracted.startsWith(pos)
    ? extracted
    : extracted.startsWith('+')
      ? `${pos} ${extracted}`
      : `${pos} + ${extracted}`;

  return {
    cleanMeaning: cleanMeaning || rawMeaning.trim(),
    pattern: normalizedPattern,
  };
}

// Matches a POS marker (possibly compound like vt.&vi. or v.t./v.i.) at segment start
const INLINE_POS_REGEX =
  /(?:^|[\n;；|]\s*)((?:(?:v\.?t\.?|v\.?i\.?|v\.|n\.|adj\.|adv\.|prep\.|conj\.|pron\.|phr\.?|phrase|及物动词|不及物动词|及物|不及物|动词|名词|形容词|副词|介词|连词|代词|短语)(?:\s*[&/＆／]\s*(?:v\.?t\.?|v\.?i\.?|v\.|n\.|adj\.|adv\.|prep\.|conj\.|pron\.|phr\.?|phrase|及物动词|不及物动词|及物|不及物|动词|名词|形容词|副词|介词|连词|代词|短语))*))(?=\s|[\u4e00-\u9fff(（\[]|$)/gi;

/**
 * Deterministically parse POS tags and structured PosMeaning records from
 * raw dictionary text and/or an explicit POS column.
 * Never throws on empty, malformed, or garbled input.
 */
export function parsePosAndMeanings(
  rawText: string | null | undefined,
  explicitPos?: string | null,
): ParsedPosResult {
  const safeText = typeof rawText === 'string' ? rawText.trim() : '';
  const safeExplicitPos = typeof explicitPos === 'string' ? explicitPos.trim() : '';

  if (!safeText && !safeExplicitPos) {
    return { pos: [], posMeanings: [], missingPos: true };
  }

  const posSet = new Set<PosTag>();
  const posMeanings: PosMeaning[] = [];

  // 1. Try detecting inline POS markers inside rawText first (e.g. "vt. 缓解; n. 缓和")
  const matches: Array<{ index: number; markerStart: number; markerEnd: number; rawMarker: string }> =
    [];
  if (safeText) {
    INLINE_POS_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = INLINE_POS_REGEX.exec(safeText)) !== null) {
      const full = m[0];
      const marker = m[1];
      const offsetInFull = full.lastIndexOf(marker);
      const markerStart = m.index + offsetInFull;
      const markerEnd = markerStart + marker.length;
      if (splitCompoundPos(marker).length > 0) {
        matches.push({
          index: m.index,
          markerStart,
          markerEnd,
          rawMarker: marker,
        });
      }
    }
  }

  if (matches.length > 0) {
    for (let i = 0; i < matches.length; i += 1) {
      const current = matches[i];
      const next = matches[i + 1];
      const segmentEnd = next ? next.index : safeText.length;
      const rawMeaning = safeText
        .slice(current.markerEnd, segmentEnd)
        .replace(/^[\s:：.-]+|[\s;；|]+$/g, '')
        .trim();

      const tags = splitCompoundPos(current.rawMarker);
      for (const tag of tags) {
        posSet.add(tag);
        const { cleanMeaning, pattern } = extractPatternFromMeaning(rawMeaning, tag);
        posMeanings.push({
          pos: tag,
          meaning: cleanMeaning || rawMeaning || '待补充释义',
          ...(pattern ? { pattern } : {}),
        });
      }
    }
  }

  // 2. Merge explicitPos if provided (e.g., CSV separate pos + meaning columns)
  if (safeExplicitPos) {
    const explicitTags = splitCompoundPos(safeExplicitPos);
    if (matches.length === 0 && explicitTags.length > 0) {
      for (const tag of explicitTags) {
        posSet.add(tag);
        const { cleanMeaning, pattern } = extractPatternFromMeaning(safeText, tag);
        posMeanings.push({
          pos: tag,
          meaning: cleanMeaning || safeText || '待补充释义',
          ...(pattern ? { pattern } : {}),
        });
      }
    } else {
      for (const tag of explicitTags) {
        posSet.add(tag);
      }
    }
  }

  // 3. Fallback if no POS tags were recognized anywhere
  if (posSet.size === 0) {
    const fallbackMeaning = safeText.replace(/^[\s;；,，|]+|[\s;；,，|]+$/g, '').trim();
    return {
      pos: [],
      posMeanings: fallbackMeaning
        ? [
            {
              pos: 'phrase',
              meaning: fallbackMeaning,
              pattern: '待补全词性',
            },
          ]
        : [],
      missingPos: true,
    };
  }

  return {
    pos: Array.from(posSet),
    posMeanings,
    missingPos: false,
  };
}
