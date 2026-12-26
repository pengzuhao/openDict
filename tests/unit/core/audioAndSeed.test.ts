import 'fake-indexeddb/auto';
import { liveQuery } from 'dexie';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CURRENT_SEED_VERSION,
  DEFAULT_ADMIN_PIPELINE_CONFIG,
  DEFAULT_SETTINGS,
  OpenDictDB,
  ensureSeedData,
  getSettings,
  saveSettings,
} from '../../../src/db';
import { BUILTIN_WORDS } from '../../../src/data/builtinWords';
import { CURATED_AI_CACHE } from '../../../src/data/curatedAiCache';
import { getYoudaoAudioUrl, playWordAudio, stopWordAudio } from '../../../src/core/audio';
import { applyReviewToWord } from '../../../src/core/srs';

let testDb: OpenDictDB;

beforeEach(() => {
  testDb = new OpenDictDB(`OpenDictSeed_${Date.now()}_${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  stopWordAudio();
  vi.restoreAllMocks();
  await testDb.delete();
});

describe('Built-in 100-word 9-attribute lexicon & curated AI cache seeding', () => {
  it('contains 100 unique curated IELTS words across 5 chapters x 20 words with full 9 attributes', () => {
    expect(BUILTIN_WORDS).toHaveLength(100);
    const uniqueIds = new Set(BUILTIN_WORDS.map((w) => w.id));
    expect(uniqueIds.size).toBe(100);

    for (let chapter = 1; chapter <= 5; chapter += 1) {
      const chWords = BUILTIN_WORDS.filter((w) => w.chapter === chapter);
      expect(chWords).toHaveLength(20);
      const chFreqs = new Set(chWords.map((w) => w.frequency));
      expect(chFreqs.has('high')).toBe(true);
      expect(chFreqs.has('medium')).toBe(true);
      expect(chFreqs.has('low')).toBe(true);
    }

    const freqCounts = { high: 0, medium: 0, low: 0 };
    for (const w of BUILTIN_WORDS) {
      // 1. Letter structure
      expect(w.letterStructure.trim().length).toBeGreaterThan(2);
      // 2. UK / US phonetics
      expect(w.phonetics.uk).toBeTruthy();
      expect(w.phonetics.us).toBeTruthy();
      // 3 & 4. POS & meanings
      expect(w.pos.length).toBeGreaterThan(0);
      expect(w.posMeanings.length).toBeGreaterThan(0);
      expect(w.posMeanings[0].englishDef).toBeTruthy();
      expect(w.posMeanings[0].example).toBeTruthy();
      // 5. Frequency synced with isHighFreq
      expect(['high', 'medium', 'low']).toContain(w.frequency);
      expect(w.isHighFreq).toBe(w.frequency === 'high');
      freqCounts[w.frequency] += 1;
      // 6. Collocations with Chinese meanings
      expect(w.collocations.length).toBeGreaterThanOrEqual(2);
      expect(w.collocations.every((c) => c.phrase.trim() && c.meaning.trim())).toBe(true);
      // 7. Examples with Chinese translations
      expect(w.examples.length).toBeGreaterThanOrEqual(1);
      expect(w.examples.every((e) => e.sentence.trim() && e.translation.trim())).toBe(true);
      // 8. Derivatives
      expect(w.derivatives.length).toBeGreaterThanOrEqual(1);
      expect(w.derivatives.every((d) => d.word.trim() && d.meaning.trim())).toBe(true);
      // 9. AI explanation
      expect(w.aiExplanation?.trim().length).toBeGreaterThan(5);
      // Initial learning state
      expect(w.learnedInChapter).toBe(false);
      expect(w.publishedBy).toBe('builtin');
    }

    expect(freqCounts.high).toBeGreaterThan(40);
    expect(freqCounts.medium).toBeGreaterThan(15);
    expect(freqCounts.low).toBeGreaterThan(10);
  });

  it('provides curated offline stories, news, global_story, serial, and 20+ word analyses/paraphrases', () => {
    expect(CURATED_AI_CACHE.every((c) => c.origin === 'curated')).toBe(true);
    expect(
      CURATED_AI_CACHE.some((c) => c.type === 'chapter_story' && c.targetKey === 'chapter:1'),
    ).toBe(true);
    expect(
      CURATED_AI_CACHE.some((c) => c.type === 'chapter_story' && c.targetKey === 'chapter:2'),
    ).toBe(true);
    expect(
      CURATED_AI_CACHE.some((c) => c.type === 'chapter_news' && c.targetKey === 'chapter:1'),
    ).toBe(true);
    expect(
      CURATED_AI_CACHE.some((c) => c.type === 'global_story' && c.targetKey === 'global:1-2'),
    ).toBe(true);
    expect(
      CURATED_AI_CACHE.some((c) => c.type === 'serial_story' && c.targetKey === 'serial:1-2'),
    ).toBe(true);

    const analyses = CURATED_AI_CACHE.filter((c) => c.type === 'word_analysis');
    const paraphrases = CURATED_AI_CACHE.filter((c) => c.type === 'word_paraphrase');
    expect(analyses.length).toBeGreaterThanOrEqual(20);
    expect(paraphrases.length).toBeGreaterThanOrEqual(20);
  });

  it('seeds IndexedDB idempotently and upgrades v1 built-in words without overwriting user progress', async () => {
    const first = await ensureSeedData(testDb);
    expect(first.seededWords).toBe(100);
    expect(first.seededAiCache).toBe(CURATED_AI_CACHE.length);

    // Mutate one word's SRS progress and simulate an older v1 seed version with missing enrichment
    const alleviate = (await testDb.words.get('alleviate'))!;
    const { updated } = applyReviewToWord(alleviate, 'known', new Date(2025, 5, 1));
    await testDb.words.put({
      ...updated,
      letterStructure: 'alleviate',
      derivatives: [],
      aiExplanation: undefined,
    });
    await saveSettings({ seedVersion: 1 }, testDb);

    // Running ensureSeedData upgrades metadata while preserving user progress
    const upgraded = await ensureSeedData(testDb);
    expect(upgraded.upgradedWords).toBe(100);

    const after = await testDb.words.get('alleviate');
    expect(after?.bookStatus).toBe('known');
    expect(after?.learnedInChapter).toBe(true);
    expect(after?.srs.reps).toBe(1);
    expect(after?.letterStructure).toContain('levis');
    expect(after?.derivatives.length).toBeGreaterThan(0);
    expect(after?.aiExplanation).toBeTruthy();

    // Third call is a no-op once at CURRENT_SEED_VERSION
    const third = await ensureSeedData(testDb);
    expect(third).toEqual({ seededWords: 0, upgradedWords: 0, seededAiCache: 0 });
    expect((await getSettings(testDb)).seedVersion).toBe(CURRENT_SEED_VERSION);
  });

  it('allows Dexie liveQuery(() => getSettings()) on an empty cold-start DB with adminPipeline default OFF', async () => {
    const result = await new Promise<typeof DEFAULT_SETTINGS>((resolve, reject) => {
      const subscription = liveQuery(() => getSettings(testDb)).subscribe({
        next: (value) => {
          subscription.unsubscribe();
          resolve(value);
        },
        error: (err) => {
          subscription.unsubscribe();
          reject(err);
        },
      });
    });

    expect(result).toMatchObject({
      key: 'app',
      accent: DEFAULT_SETTINGS.accent,
      theme: DEFAULT_SETTINGS.theme,
      dailyNewLimit: DEFAULT_SETTINGS.dailyNewLimit,
      adminPipeline: DEFAULT_ADMIN_PIPELINE_CONFIG,
    });
    expect(result.adminPipeline.enabled).toBe(false);
    // Strictly read-only: no row should have been written during liveQuery
    expect(await testDb.settings.count()).toBe(0);
  });
});

describe('Audio playback engine', () => {
  it('builds correct UK (type=1) and US (type=2) Youdao URLs', () => {
    expect(getYoudaoAudioUrl('alleviate', 'uk')).toBe(
      'https://dict.youdao.com/dictvoice?audio=alleviate&type=1',
    );
    expect(getYoudaoAudioUrl('comply with', 'us')).toBe(
      'https://dict.youdao.com/dictvoice?audio=comply%20with&type=2',
    );
  });

  it('returns unavailable cleanly on empty input', async () => {
    const res = await playWordAudio('   ', 'uk');
    expect(res.ok).toBe(false);
    expect(res.source).toBe('unavailable');
  });

  it('uses online Youdao audio first when Audio.play succeeds', async () => {
    const mockPlay = vi.fn().mockResolvedValue(undefined);
    class FakeAudio {
      preload = '';
      src = '';
      currentTime = 0;
      constructor(url?: string) {
        this.src = url ?? '';
      }
      addEventListener() {}
      removeEventListener() {}
      pause() {}
      play = mockPlay;
    }

    vi.stubGlobal('Audio', FakeAudio);
    const res = await playWordAudio('mitigate', 'uk', { timeoutMs: 200 });
    expect(res).toEqual({ ok: true, source: 'online', accent: 'uk', word: 'mitigate' });
    expect(mockPlay).toHaveBeenCalledTimes(1);
  });

  it('falls back to Web Speech Synthesis when online audio fails', async () => {
    class FailingAudio {
      preload = '';
      src = '';
      currentTime = 0;
      addEventListener() {}
      removeEventListener() {}
      pause() {}
      play = vi.fn().mockRejectedValue(new Error('network error'));
    }

    const speak = vi.fn((utterance: { onstart?: () => void }) => {
      utterance.onstart?.();
    });
    const cancel = vi.fn();
    const getVoices = vi.fn().mockReturnValue([{ lang: 'en-US', name: 'US Voice' }]);

    class FakeUtterance {
      text: string;
      lang = '';
      rate = 1;
      voice: unknown = null;
      onstart?: () => void;
      onend?: () => void;
      onerror?: () => void;
      constructor(text: string) {
        this.text = text;
      }
    }

    vi.stubGlobal('Audio', FailingAudio);
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak, cancel, getVoices },
      configurable: true,
    });

    const res = await playWordAudio('resilient', 'us', { timeoutMs: 100 });
    expect(res).toEqual({ ok: true, source: 'speech', accent: 'us', word: 'resilient' });
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it('aborts stale online audio without falling back to Web Speech when rapidly switching UK -> US', async () => {
    const firstRejector: { fn?: (err: Error) => void } = {};
    let callCount = 0;

    class RaceAudio {
      preload = '';
      src = '';
      currentTime = 0;
      private readonly id: number;
      constructor(url?: string) {
        this.src = url ?? '';
        callCount += 1;
        this.id = callCount;
      }
      addEventListener() {}
      removeEventListener() {}
      pause() {}
      play() {
        if (this.id === 1) {
          return new Promise<void>((_resolve, reject) => {
            firstRejector.fn = reject;
          });
        }
        return Promise.resolve();
      }
    }

    const speak = vi.fn();
    const cancel = vi.fn();
    const getVoices = vi.fn().mockReturnValue([{ lang: 'en-GB', name: 'UK Voice' }]);

    class FakeUtterance {
      text: string;
      lang = '';
      rate = 1;
      voice: unknown = null;
      constructor(text: string) {
        this.text = text;
      }
    }

    vi.stubGlobal('Audio', RaceAudio);
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak, cancel, getVoices },
      configurable: true,
    });

    const firstPromise = playWordAudio('alleviate', 'uk', { timeoutMs: 2000 });
    const secondResult = await playWordAudio('alleviate', 'us', { timeoutMs: 2000 });
    firstRejector.fn?.(new Error('aborted'));
    const firstResult = await firstPromise;

    expect(secondResult).toEqual({ ok: true, source: 'online', accent: 'us', word: 'alleviate' });
    expect(firstResult.ok).toBe(false);
    expect(firstResult.source).toBe('unavailable');
    expect(speak).not.toHaveBeenCalled();
  });
});
