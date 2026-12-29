import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildInflectionMatcher,
  checkClozeAnswer,
  diffSpelling,
  getProgressiveHint,
  getTokenChipSpacing,
  resetStoryInteractionMode,
  tokenizePassageWithTargets,
} from '../../../src/core/clozeEngine';
import { BUILTIN_WORDS } from '../../../src/data/builtinWords';
import { CURATED_AI_CACHE } from '../../../src/data/curatedAiCache';
import type { StoryPassagePayload, WordEntry } from '../../../src/types';

function makeWord(word: string, pos: WordEntry['pos'] = ['vt.']): WordEntry {
  return {
    id: word.toLowerCase().replace(/\s+/g, '-'),
    word,
    chapter: 1,
    orderInChapter: 1,
    letterStructure: word,
    frequency: 'high',
    isHighFreq: true,
    topics: ['environment'],
    pos,
    posMeanings: [{ pos: pos[0] ?? 'vt.', meaning: '测试释义' }],
    phonetics: {},
    collocations: [],
    examples: [],
    derivatives: [],
    learnedInChapter: false,
    bookStatus: 'new',
    inWordbook: false,
    srs: {
      reps: 0,
      intervalDays: 0,
      easeFactor: 2.5,
      dueDate: '2026-01-01',
      lapses: 0,
    },
    source: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('buildInflectionMatcher', () => {
  it('generates regular verb, noun, adjective, and adverb inflections', () => {
    expect(buildInflectionMatcher('alleviate')).toEqual(
      expect.arrayContaining(['alleviate', 'alleviates', 'alleviated', 'alleviating']),
    );
    expect(buildInflectionMatcher('deteriorate')).toEqual(
      expect.arrayContaining(['deteriorate', 'deteriorated', 'deteriorating']),
    );
    expect(buildInflectionMatcher('emission')).toEqual(
      expect.arrayContaining(['emission', 'emissions']),
    );
    expect(buildInflectionMatcher('comply')).toEqual(
      expect.arrayContaining(['comply', 'complies', 'complied', 'complying']),
    );
    expect(buildInflectionMatcher('ban')).toEqual(
      expect.arrayContaining(['ban', 'bans', 'banned', 'banning']),
    );
    expect(buildInflectionMatcher('drastic')).toEqual(
      expect.arrayContaining(['drastic', 'drastically']),
    );
    expect(buildInflectionMatcher('sustainable')).toEqual(
      expect.arrayContaining(['sustainable', 'sustainably']),
    );
    expect(buildInflectionMatcher('crisis')).toEqual(
      expect.arrayContaining(['crisis', 'crises']),
    );
  });

  it('inflects the head word of multi-word phrases and handles empty input', () => {
    expect(buildInflectionMatcher('comply with')).toEqual(
      expect.arrayContaining(['comply with', 'complies with', 'complied with', 'complying with']),
    );
    expect(buildInflectionMatcher('   ')).toEqual([]);
  });
});

describe('tokenizePassageWithTargets', () => {
  it('matches inflected words case-insensitively while preserving punctuation and exact text', () => {
    const content =
      'Alleviating urban smog is vital: when air quality was deteriorating, strict rules alleviated (emissions), curbing pollution.';
    const words = [
      makeWord('alleviate', ['vt.']),
      makeWord('deteriorate', ['vi.']),
      makeWord('emission', ['n.']),
      makeWord('curb', ['vt.']),
    ];

    const tokens = tokenizePassageWithTargets(content, words);

    // Exact round-trip invariant: no punctuation or characters corrupted
    expect(tokens.map((t) => t.text).join('')).toBe(content);

    const targets = tokens.filter((t) => t.kind === 'target');
    expect(targets.map((t) => [t.text, t.baseWord, t.blankIndex])).toEqual([
      ['Alleviating', 'alleviate', 0],
      ['deteriorating', 'deteriorate', 1],
      ['alleviated', 'alleviate', 2],
      ['emissions', 'emission', 3],
      ['curbing', 'curb', 4],
    ]);
  });

  it('does not corrupt partial substrings or hyphenated compounds', () => {
    const content = 'Unsustainable carbon-neutral policies differ from sustainable plans.';
    const words = [makeWord('sustainable', ['adj.']), makeWord('neutral', ['adj.'])];

    const tokens = tokenizePassageWithTargets(content, words);
    expect(tokens.map((t) => t.text).join('')).toBe(content);

    const targets = tokens.filter((t) => t.kind === 'target');
    expect(targets).toHaveLength(1);
    expect(targets[0]?.text).toBe('sustainable');
  });

  it('contains zero ES2018 regex lookbehind assertions in clozeEngine.ts (iOS < 16.4 WKWebView safe)', () => {
    const source = readFileSync(
      resolve(__dirname, '../../../src/core/clozeEngine.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/\(\?<[=!]/);
  });

  it('matches multi-word phrases, hyphenated targets, single-quoted words, and possessives accurately without corrupting contractions', () => {
    const content =
      "Cities can't ignore 'non-renewable' energy; after they complied   with new rules, the government's labs broke through (comply, with no delay).";
    const words = [
      makeWord('non-renewable', ['adj.']),
      makeWord('comply with', ['phrase']),
      makeWord('government', ['n.']),
      makeWord('break through', ['phrase']),
      makeWord('can', ['v.']),
    ];

    const tokens = tokenizePassageWithTargets(content, words);
    expect(tokens.map((t) => t.text).join('')).toBe(content);

    const targets = tokens.filter((t) => t.kind === 'target');
    expect(targets.map((t) => [t.text, t.baseWord, t.blankIndex])).toEqual([
      ['non-renewable', 'non-renewable', 0],
      ['complied   with', 'comply with', 1],
      ['government', 'government', 2],
      ['broke through', 'break through', 3],
    ]);
  });

  it('handles empty passage or empty target list cleanly', () => {
    expect(tokenizePassageWithTargets('', [makeWord('curb')])).toEqual([]);
    expect(tokenizePassageWithTargets('Plain text.', [])).toEqual([
      { kind: 'text', text: 'Plain text.' },
    ]);
  });

  it('matches all 20 built-in Chapter 1 target words across the curated Chapter 1 story', () => {
    const ch1Story = CURATED_AI_CACHE.find(
      (entry) => entry.type === 'chapter_story' && entry.targetKey === 'chapter:1',
    );
    expect(ch1Story).toBeDefined();

    const payload = ch1Story!.payload as StoryPassagePayload;
    const ch1Words = BUILTIN_WORDS.filter((w) => w.chapter === 1);
    const fullText = payload.paragraphs.join('\n\n');
    const tokens = tokenizePassageWithTargets(fullText, ch1Words);

    expect(tokens.map((t) => t.text).join('')).toBe(fullText);

    const matchedIds = new Set(
      tokens.filter((t) => t.kind === 'target').map((t) => t.wordId),
    );
    for (const word of ch1Words) {
      expect(matchedIds.has(word.id), `Expected chapter 1 word "${word.word}" to be matched`).toBe(
        true,
      );
    }
  });
});

describe('checkClozeAnswer', () => {
  it('accepts exact surface match and base dictionary form, and rejects wrong answers', () => {
    expect(checkClozeAnswer('  Alleviated ', 'alleviated', 'alleviate')).toEqual({
      isCorrect: true,
      matchType: 'exact',
    });
    expect(checkClozeAnswer('alleviate', 'alleviated', 'alleviate')).toEqual({
      isCorrect: true,
      matchType: 'base',
    });
    expect(checkClozeAnswer('mitigate', 'alleviated', 'alleviate')).toEqual({
      isCorrect: false,
      matchType: 'wrong',
    });
    expect(checkClozeAnswer('   ', 'alleviated', 'alleviate')).toEqual({
      isCorrect: false,
      matchType: 'wrong',
    });
  });
});

describe('diffSpelling', () => {
  it('marks every letter as match on correct spelling (case-insensitive)', () => {
    const res = diffSpelling('  Alleviate ', 'alleviate');
    expect(res.isCorrect).toBe(true);
    expect(res.chars).toHaveLength(9);
    expect(res.chars.every((c) => c.status === 'match')).toBe(true);
  });

  it('pinpoints a single missing letter without cascading errors', () => {
    const res = diffSpelling('aleviate', 'alleviate');
    expect(res.isCorrect).toBe(false);
    expect(res.chars.filter((c) => c.status === 'missing')).toEqual([
      { char: 'l', status: 'missing' },
    ]);
    expect(res.chars.filter((c) => c.status === 'match')).toHaveLength(8);
  });

  it('pinpoints an extra letter cleanly', () => {
    const res = diffSpelling('allleviate', 'alleviate');
    expect(res.isCorrect).toBe(false);
    expect(res.chars.filter((c) => c.status === 'extra')).toEqual([
      { char: 'l', status: 'extra' },
    ]);
    expect(res.chars.filter((c) => c.status === 'match')).toHaveLength(9);
  });

  it('pinpoints a substituted wrong letter cleanly', () => {
    const res = diffSpelling('alleviete', 'alleviate');
    expect(res.isCorrect).toBe(false);
    expect(res.chars.filter((c) => c.status === 'wrong')).toEqual([
      { char: 'e', status: 'wrong' },
    ]);
    expect(res.chars.filter((c) => c.status === 'match')).toHaveLength(8);
  });

  it('marks all expected letters as missing for empty input', () => {
    const res = diffSpelling('', 'curb');
    expect(res.isCorrect).toBe(false);
    expect(res.chars).toEqual([
      { char: 'c', status: 'missing' },
      { char: 'u', status: 'missing' },
      { char: 'r', status: 'missing' },
      { char: 'b', status: 'missing' },
    ]);
  });
});

describe('getProgressiveHint', () => {
  it('formats level 1 (POS + length + first letter) and level 2 (first 2 + last letter)', () => {
    expect(getProgressiveHint('alleviate', ['vt.'], 1)).toBe('vt. · 9 字母 · a________');
    expect(getProgressiveHint('alleviate', ['vt.'], 2)).toBe('vt. · 9 字母 · al______e');
  });

  it('handles short words and missing POS safely', () => {
    expect(getProgressiveHint('ban', ['vt.', 'n.'], 1)).toBe('vt./n. · 3 字母 · b__');
    expect(getProgressiveHint('ban', ['vt.', 'n.'], 2)).toBe('vt./n. · 3 字母 · ba_');
    expect(getProgressiveHint('curb', [], 2)).toBe('4 字母 · cu_b');
  });
});

describe('story reader helpers', () => {
  it('trims horizontal chip spacing immediately before closing punctuation and after opening punctuation', () => {
    expect(getTokenChipSpacing('became ', ', and')).toEqual({
      trimLeading: false,
      trimTrailing: true,
    });
    expect(getTokenChipSpacing('more ', '.')).toEqual({
      trimLeading: false,
      trimTrailing: true,
    });
    expect(getTokenChipSpacing('(', 'habitat)')).toEqual({
      trimLeading: true,
      trimTrailing: false,
    });
    expect(getTokenChipSpacing('the ', ' plan')).toEqual({
      trimLeading: false,
      trimTrailing: false,
    });
  });

  it('resets story interaction mode back to read', () => {
    expect(resetStoryInteractionMode()).toBe('read');
  });
});
