import type { WordEntry } from '../types';

export interface PassageToken {
  kind: 'text' | 'target';
  text: string;
  wordId?: string;
  baseWord?: string;
  blankIndex?: number;
}

export interface SpellingCharDiff {
  char: string;
  status: 'match' | 'wrong' | 'missing' | 'extra';
}

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

const IRREGULAR_INFLECTIONS: Record<string, string[]> = {
  arise: ['arose', 'arisen'],
  undergo: ['underwent', 'undergone'],
  withstand: ['withstood'],
  strive: ['strove', 'striven'],
  thrive: ['throve', 'thriven'],
  overcome: ['overcame'],
  foresee: ['foresaw', 'foreseen'],
  shrink: ['shrank', 'shrunk'],
  draw: ['drew', 'drawn'],
  drive: ['drove', 'driven'],
  seek: ['sought'],
  strike: ['struck'],
  bind: ['bound'],
  breed: ['bred'],
  bear: ['bore', 'borne'],
  crisis: ['crises'],
  phenomenon: ['phenomena'],
  criterion: ['criteria'],
  analysis: ['analyses'],
  hypothesis: ['hypotheses'],
  basis: ['bases'],
  emphasis: ['emphases'],
  thesis: ['theses'],
  datum: ['data'],
  medium: ['media'],
  curriculum: ['curricula'],
  stimulus: ['stimuli'],
};

function isVowel(ch: string): boolean {
  return VOWELS.has(ch);
}

function isConsonant(ch: string): boolean {
  return ch >= 'a' && ch <= 'z' && !VOWELS.has(ch);
}

function endsWithCvc(word: string): boolean {
  if (word.length < 3) return false;
  const c1 = word[word.length - 3];
  const v = word[word.length - 2];
  const c2 = word[word.length - 1];
  if (!c1 || !v || !c2) return false;
  if (c2 === 'w' || c2 === 'x' || c2 === 'y') return false;
  return isConsonant(c1) && isVowel(v) && isConsonant(c2);
}

function buildSingleWordInflections(base: string): string[] {
  const forms = new Set<string>();
  forms.add(base);

  const irregulars = IRREGULAR_INFLECTIONS[base];
  if (irregulars) {
    for (const form of irregulars) forms.add(form);
  }

  const len = base.length;
  const last = base[len - 1] ?? '';
  const prev = base[len - 2] ?? '';
  const endsConsonantY = last === 'y' && len >= 2 && isConsonant(prev);

  // +s / +es / -ies / -ves
  forms.add(`${base}s`);
  if (/(?:s|x|z|ch|sh|o)$/.test(base)) {
    forms.add(`${base}es`);
  }
  if (endsConsonantY) {
    forms.add(`${base.slice(0, -1)}ies`);
  }
  if (base.endsWith('fe') && len > 2) {
    forms.add(`${base.slice(0, -2)}ves`);
  } else if (last === 'f' && len > 2) {
    forms.add(`${base.slice(0, -1)}ves`);
  }

  // +ed / -ied / +d / CVC double + ed
  if (last === 'e') {
    forms.add(`${base}d`);
  } else if (endsConsonantY) {
    forms.add(`${base.slice(0, -1)}ied`);
  } else {
    forms.add(`${base}ed`);
  }
  if (endsWithCvc(base)) {
    forms.add(`${base}${last}ed`);
  }
  if (last === 'c') {
    forms.add(`${base}ked`);
  }

  // +ing / drop-e + ing / -ie -> -ying / CVC double + ing
  forms.add(`${base}ing`);
  if (base.endsWith('ie') && len > 2) {
    forms.add(`${base.slice(0, -2)}ying`);
  } else if (last === 'e' && len > 2 && !/(?:ee|ye|oe)$/.test(base)) {
    forms.add(`${base.slice(0, -1)}ing`);
  }
  if (endsWithCvc(base)) {
    forms.add(`${base}${last}ing`);
  }
  if (last === 'c') {
    forms.add(`${base}king`);
  }

  // +er / +est
  if (last === 'e') {
    forms.add(`${base}r`);
    forms.add(`${base}st`);
  } else if (endsConsonantY) {
    forms.add(`${base.slice(0, -1)}ier`);
    forms.add(`${base.slice(0, -1)}iest`);
  } else {
    forms.add(`${base}er`);
    forms.add(`${base}est`);
  }
  if (endsWithCvc(base)) {
    forms.add(`${base}${last}er`);
    forms.add(`${base}${last}est`);
  }

  // +ly / -ily / -ally / -le -> -ly
  forms.add(`${base}ly`);
  if (endsConsonantY) {
    forms.add(`${base.slice(0, -1)}ily`);
  }
  if (base.endsWith('ic')) {
    forms.add(`${base}ally`);
  }
  if (base.endsWith('le') && len > 3 && isConsonant(base[len - 3] ?? '')) {
    forms.add(`${base.slice(0, -1)}y`);
  }

  return Array.from(forms);
}

/**
 * Generate lowercase inflected surface candidates for a word or multi-word phrase.
 */
export function buildInflectionMatcher(word: string): string[] {
  const normalized = word.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return [];

  if (!normalized.includes(' ')) {
    return buildSingleWordInflections(normalized);
  }

  // Multi-word phrase: inflect head verb (first token) while keeping trailing tokens intact
  const parts = normalized.split(' ');
  const first = parts[0] ?? '';
  const rest = parts.slice(1).join(' ');
  const firstForms = buildSingleWordInflections(first);
  const forms = new Set<string>([normalized]);
  for (const f of firstForms) {
    forms.add(`${f} ${rest}`);
  }
  return Array.from(forms);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Tokenize a passage into alternating plain text and matched target-word tokens,
 * preserving punctuation, capitalization, and whole-word boundaries.
 */
export function tokenizePassageWithTargets(
  content: string,
  targetWords: WordEntry[],
): PassageToken[] {
  if (!content) return [];
  if (targetWords.length === 0) {
    return [{ kind: 'text', text: content }];
  }

  // Map surface form -> WordEntry, prioritizing exact base forms over derived inflections
  const formToWord = new Map<string, WordEntry>();
  const baseForms = new Set<string>();

  for (const entry of targetWords) {
    const base = entry.word.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!base) continue;
    formToWord.set(base, entry);
    baseForms.add(base);
  }

  for (const entry of targetWords) {
    const forms = buildInflectionMatcher(entry.word);
    for (const form of forms) {
      if (!baseForms.has(form) && !formToWord.has(form)) {
        formToWord.set(form, entry);
      }
    }
  }

  if (formToWord.size === 0) {
    return [{ kind: 'text', text: content }];
  }

  // Longest forms first so multi-word phrases and longer inflections match before shorter stems
  const sortedForms = Array.from(formToWord.keys()).sort((a, b) => b.length - a.length);
  const pattern = sortedForms.map((f) => escapeRegExp(f).replace(/\\ /g, '\\s+')).join('|');
  const regex = new RegExp(`(?<![A-Za-z0-9-])(${pattern})(?![A-Za-z0-9-])`, 'gi');

  const tokens: PassageToken[] = [];
  let lastIndex = 0;
  let blankIndex = 0;

  let match: RegExpExecArray | null = regex.exec(content);
  while (match !== null) {
    const matchText = match[0];
    const matchStart = match.index;
    const matchEnd = matchStart + matchText.length;

    if (matchStart > lastIndex) {
      tokens.push({
        kind: 'text',
        text: content.slice(lastIndex, matchStart),
      });
    }

    const key = matchText.toLowerCase().replace(/\s+/g, ' ');
    const matchedEntry = formToWord.get(key);

    if (matchedEntry) {
      tokens.push({
        kind: 'target',
        text: matchText,
        wordId: matchedEntry.id,
        baseWord: matchedEntry.word,
        blankIndex,
      });
      blankIndex += 1;
    } else {
      tokens.push({
        kind: 'text',
        text: matchText,
      });
    }

    lastIndex = matchEnd;
    match = regex.exec(content);
  }

  if (lastIndex < content.length) {
    tokens.push({
      kind: 'text',
      text: content.slice(lastIndex),
    });
  }

  return tokens;
}

function normalizeAnswer(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Evaluate a user's cloze fill-in-the-blank answer against both the exact inflected surface
 * form in the passage and the dictionary base form.
 */
export function checkClozeAnswer(
  input: string,
  expectedSurface: string,
  expectedBase: string,
): { isCorrect: boolean; matchType: 'exact' | 'base' | 'wrong' } {
  const actual = normalizeAnswer(input);
  if (!actual) {
    return { isCorrect: false, matchType: 'wrong' };
  }
  if (actual === normalizeAnswer(expectedSurface)) {
    return { isCorrect: true, matchType: 'exact' };
  }
  if (actual === normalizeAnswer(expectedBase)) {
    return { isCorrect: true, matchType: 'base' };
  }
  return { isCorrect: false, matchType: 'wrong' };
}

/**
 * IELTS Bro style letter-by-letter spelling feedback using optimal Levenshtein alignment.
 * - 'match': letter matches expected
 * - 'wrong': substituted wrong letter typed by user
 * - 'missing': expected letter omitted by user
 * - 'extra': extra letter typed by user
 */
export function diffSpelling(
  input: string,
  expected: string,
): { isCorrect: boolean; chars: SpellingCharDiff[] } {
  const actual = normalizeAnswer(input);
  const target = normalizeAnswer(expected);

  if (actual === target) {
    return {
      isCorrect: true,
      chars: Array.from(target).map((char) => ({ char, status: 'match' })),
    };
  }

  const m = actual.length;
  const n = target.length;

  // dp[i][j] = min edit distance between actual[0..i-1] and target[0..j-1]
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const same = actual[i - 1] === target[j - 1];
      const subCost = dp[i - 1]![j - 1]! + (same ? 0 : 1);
      const delCost = dp[i - 1]![j]! + 1; // extra char in input
      const insCost = dp[i]![j - 1]! + 1; // missing char from expected
      dp[i]![j] = Math.min(subCost, delCost, insCost);
    }
  }

  // Backtrack to reconstruct aligned character diff
  const reversed: SpellingCharDiff[] = [];
  let i = m;
  let j = n;

  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const same = actual[i - 1] === target[j - 1];
      const diagCost = dp[i - 1]![j - 1]! + (same ? 0 : 1);
      if (dp[i]![j] === diagCost) {
        reversed.push({
          char: same ? target[j - 1]! : actual[i - 1]!,
          status: same ? 'match' : 'wrong',
        });
        i -= 1;
        j -= 1;
        continue;
      }
    }

    if (j > 0 && dp[i]![j] === dp[i]![j - 1]! + 1) {
      reversed.push({
        char: target[j - 1]!,
        status: 'missing',
      });
      j -= 1;
    } else if (i > 0) {
      reversed.push({
        char: actual[i - 1]!,
        status: 'extra',
      });
      i -= 1;
    }
  }

  reversed.reverse();
  return {
    isCorrect: false,
    chars: reversed,
  };
}

/**
 * Progressive hint for cloze / dictation / reverse recall:
 * - Level 1: POS + word length + first letter (e.g. "vt. · 9 字母 · a________")
 * - Level 2: first 2 letters + last letter (e.g. "vt. · 9 字母 · al______e")
 */
export function getProgressiveHint(
  target: string,
  pos: string[],
  level: 1 | 2,
): string {
  const clean = target.trim();
  const posPrefix = pos
    .map((p) => p.trim())
    .filter(Boolean)
    .join('/');

  if (!clean) {
    return posPrefix || '';
  }

  const chars = Array.from(clean);
  const letterCount = chars.filter((c) => /[A-Za-z]/.test(c)).length || chars.length;

  let masked: string;
  if (level === 1) {
    masked = chars
      .map((ch, idx) => {
        if (idx === 0) return ch;
        if (ch === ' ' || ch === '-') return ch;
        return '_';
      })
      .join('');
  } else {
    const lastIdx = chars.length - 1;
    masked = chars
      .map((ch, idx) => {
        if (ch === ' ' || ch === '-') return ch;
        if (idx === 0 || idx === 1) return ch;
        if (chars.length >= 4 && idx === lastIdx) return ch;
        return '_';
      })
      .join('');
  }

  const parts: string[] = [];
  if (posPrefix) parts.push(posPrefix);
  parts.push(`${letterCount} 字母`);
  parts.push(masked);
  return parts.join(' · ');
}
