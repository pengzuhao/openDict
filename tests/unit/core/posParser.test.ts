import { describe, expect, it } from 'vitest';
import {
  extractPatternFromMeaning,
  normalizePosToken,
  parsePosAndMeanings,
  splitCompoundPos,
} from '../../../src/core/posParser';

describe('posParser', () => {
  it('normalizes canonical and Chinese POS aliases', () => {
    expect(normalizePosToken('v.t.')).toBe('vt.');
    expect(normalizePosToken('及物动词')).toBe('vt.');
    expect(normalizePosToken('vi')).toBe('vi.');
    expect(normalizePosToken('不及物')).toBe('vi.');
    expect(normalizePosToken('n.[C]')).toBe('n.');
    expect(normalizePosToken('adj')).toBe('adj.');
    expect(normalizePosToken('prep')).toBe('prep.');
    expect(normalizePosToken('unknown-pos')).toBeNull();
  });

  it('splits compound POS notations cleanly', () => {
    expect(splitCompoundPos('vt.&vi.')).toEqual(['vt.', 'vi.']);
    expect(splitCompoundPos('v.t. / v.i.')).toEqual(['vt.', 'vi.']);
    expect(splitCompoundPos('n., adj. & vt.')).toEqual(['n.', 'adj.', 'vt.']);
  });

  it('extracts English parenthetical patterns while keeping Chinese notes intact', () => {
    const r1 = extractPatternFromMeaning('遵守，服从 (with sth.)', 'vi.');
    expect(r1.cleanMeaning).toBe('遵守，服从');
    expect(r1.pattern).toBe('vi. + with sth.');

    const r2 = extractPatternFromMeaning('缓解（痛苦或压力） (+ sth.)', 'vt.');
    expect(r2.cleanMeaning).toBe('缓解（痛苦或压力）');
    expect(r2.pattern).toBe('vt. + sth.');
  });

  it('parses multi-POS inline dictionary strings and explicit POS columns', () => {
    const multi = parsePosAndMeanings('vt. 缓解，减轻 (+ sth.)；n. 缓和');
    expect(multi.missingPos).toBe(false);
    expect(multi.pos).toEqual(['vt.', 'n.']);
    expect(multi.posMeanings).toHaveLength(2);
    expect(multi.posMeanings[0]).toMatchObject({
      pos: 'vt.',
      meaning: '缓解，减轻',
      pattern: 'vt. + sth.',
    });
    expect(multi.posMeanings[1]).toMatchObject({
      pos: 'n.',
      meaning: '缓和',
    });

    const compound = parsePosAndMeanings('适应，调整 (to)', 'vt.&vi.');
    expect(compound.missingPos).toBe(false);
    expect(compound.pos).toEqual(['vt.', 'vi.']);
    expect(compound.posMeanings).toHaveLength(2);
    expect(compound.posMeanings[1].pattern).toBe('vi. + to');
  });

  it('gracefully degrades on empty, null, garbled, or missing-POS input without throwing', () => {
    expect(parsePosAndMeanings('')).toEqual({ pos: [], posMeanings: [], missingPos: true });
    expect(parsePosAndMeanings(null, undefined)).toEqual({
      pos: [],
      posMeanings: [],
      missingPos: true,
    });

    const missing = parsePosAndMeanings('仅仅是一段没有标注词性的释义 ###@@@');
    expect(missing.missingPos).toBe(true);
    expect(missing.pos).toEqual([]);
    expect(missing.posMeanings).toHaveLength(1);
    expect(missing.posMeanings[0].meaning).toContain('仅仅是一段没有标注词性的释义');
    expect(missing.posMeanings[0].pattern).toBe('待补全词性');
  });
});
