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
  restoreMissingBuiltinWords,
  saveSettings,
} from '../../../src/db';
import { BUILTIN_WORDS } from '../../../src/data/builtinWords';
import { CURATED_AI_CACHE } from '../../../src/data/curatedAiCache';
import {
  getYoudaoAudioUrl,
  playWordAudio,
  resetAudioWarmUpState,
  stopWordAudio,
  warmUpAudio,
} from '../../../src/core/audio';
import { applyReviewToWord } from '../../../src/core/srs';

let testDb: OpenDictDB;

beforeEach(() => {
  testDb = new OpenDictDB(`OpenDictSeed_${Date.now()}_${Math.random().toString(36).slice(2)}`);
});

afterEach(async () => {
  stopWordAudio();
  resetAudioWarmUpState();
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

  it('seeds IndexedDB idempotently, upgrades untouched v1 words, and NEVER overwrites user-edited words', async () => {
    const first = await ensureSeedData(testDb);
    expect(first.seededWords).toBe(100);
    expect(first.seededAiCache).toBe(CURATED_AI_CACHE.length);

    // 1. Untouched v1 built-in word (createdAt === updatedAt) with SRS progress -> gets metadata upgrade
    const alleviate = (await testDb.words.get('alleviate'))!;
    const { updated: reviewedAlleviate } = applyReviewToWord(
      alleviate,
      'known',
      new Date(2025, 5, 1),
    );
    await testDb.words.put({
      ...reviewedAlleviate,
      letterStructure: 'alleviate',
      derivatives: [],
      aiExplanation: undefined,
      updatedAt: alleviate.createdAt,
    });

    // 2. User-edited built-in word (updatedAt > createdAt) -> MUST NOT be overwritten
    const mitigate = (await testDb.words.get('mitigate'))!;
    await testDb.words.put({
      ...mitigate,
      aiExplanation: '我的自定义精校记忆法',
      updatedAt: '2026-01-15T10:00:00.000Z',
    });

    // 3. Admin-published built-in word -> MUST NOT be overwritten
    const comply = (await testDb.words.get('comply'))!;
    await testDb.words.put({
      ...comply,
      publishedBy: 'admin_manual',
      aiExplanation: '管理员手动精校释义',
    });

    await saveSettings({ seedVersion: 1 }, testDb);

    const upgraded = await ensureSeedData(testDb);
    expect(upgraded.upgradedWords).toBe(98);

    const afterAlleviate = await testDb.words.get('alleviate');
    expect(afterAlleviate?.bookStatus).toBe('known');
    expect(afterAlleviate?.learnedInChapter).toBe(true);
    expect(afterAlleviate?.srs.reps).toBe(1);
    expect(afterAlleviate?.letterStructure).toContain('levis');
    expect(afterAlleviate?.derivatives.length).toBeGreaterThan(0);
    expect(afterAlleviate?.aiExplanation).toBeTruthy();

    const afterMitigate = await testDb.words.get('mitigate');
    expect(afterMitigate?.aiExplanation).toBe('我的自定义精校记忆法');

    const afterComply = await testDb.words.get('comply');
    expect(afterComply?.aiExplanation).toBe('管理员手动精校释义');

    // Third call is a no-op once at CURRENT_SEED_VERSION
    const third = await ensureSeedData(testDb);
    expect(third).toEqual({ seededWords: 0, upgradedWords: 0, seededAiCache: 0 });
    expect((await getSettings(testDb)).seedVersion).toBe(CURRENT_SEED_VERSION);
  });

  it('restoreMissingBuiltinWords only inserts missing starter words and never overwrites user-edited 9 attributes', async () => {
    await ensureSeedData(testDb);

    // Edit an existing built-in word
    const alleviate = (await testDb.words.get('alleviate'))!;
    await testDb.words.put({
      ...alleviate,
      letterStructure: 'custom-structure',
      aiExplanation: '自定义 AI 释义不可被覆盖',
      collocations: [{ phrase: 'custom phrase', meaning: '自定义搭配' }],
      updatedAt: '2026-02-01T00:00:00.000Z',
    });

    // Delete 2 built-in words
    await testDb.words.delete('mitigate');
    await testDb.words.delete('scarce');

    const result = await restoreMissingBuiltinWords(testDb);
    expect(result.added).toBe(2);
    expect(result.skipped).toBe(98);
    expect(await testDb.words.count()).toBe(100);

    // Missing words restored
    expect(await testDb.words.get('mitigate')).toBeDefined();
    expect(await testDb.words.get('scarce')).toBeDefined();

    // User-edited word untouched
    const afterAlleviate = await testDb.words.get('alleviate');
    expect(afterAlleviate?.letterStructure).toBe('custom-structure');
    expect(afterAlleviate?.aiExplanation).toBe('自定义 AI 释义不可被覆盖');
    expect(afterAlleviate?.collocations).toEqual([{ phrase: 'custom phrase', meaning: '自定义搭配' }]);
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

  it('unlocks shared AudioContext with 1-sample silent buffer and warms voices on first gesture', () => {
    const resume = vi.fn().mockResolvedValue(undefined);
    const start = vi.fn();
    const connect = vi.fn();
    const createBuffer = vi.fn().mockReturnValue({ length: 1 });
    const createBufferSource = vi.fn().mockReturnValue({
      buffer: null,
      connect,
      start,
    });
    const getVoices = vi.fn().mockReturnValue([]);

    class FakeAudioContext {
      state = 'suspended';
      destination = {};
      resume = resume;
      createBuffer = createBuffer;
      createBufferSource = createBufferSource;
      close = vi.fn().mockResolvedValue(undefined);
    }

    vi.stubGlobal('AudioContext', FakeAudioContext);
    Object.defineProperty(window, 'speechSynthesis', {
      value: { getVoices, cancel: vi.fn(), speak: vi.fn() },
      configurable: true,
    });

    warmUpAudio();
    window.dispatchEvent(new Event('touchstart'));

    expect(resume).toHaveBeenCalledTimes(1);
    expect(createBuffer).toHaveBeenCalledWith(1, 1, 22050);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith(0);
    expect(getVoices).toHaveBeenCalledTimes(1);
  });

  it('honestly returns unavailable when SpeechSynthesis is missing or never fires onstart/onend', async () => {
    class FailingAudio {
      preload = '';
      src = '';
      currentTime = 0;
      addEventListener() {}
      removeEventListener() {}
      pause() {}
      play = vi.fn().mockRejectedValue(new Error('offline'));
    }

    vi.stubGlobal('Audio', FailingAudio);

    // Case 1: Android WebView without SpeechSynthesisUtterance
    vi.stubGlobal('SpeechSynthesisUtterance', undefined);
    Object.defineProperty(window, 'speechSynthesis', {
      value: undefined,
      configurable: true,
    });

    const missingRes = await playWordAudio('mitigate', 'uk', { timeoutMs: 50, speechTimeoutMs: 50 });
    expect(missingRes.ok).toBe(false);
    expect(missingRes.source).toBe('unavailable');

    // Case 2: Silent WebView where speak() is queued but onstart/onend NEVER fires
    const cancel = vi.fn();
    const speak = vi.fn(); // intentionally never invokes onstart or onend
    class SilentUtterance {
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

    vi.stubGlobal('SpeechSynthesisUtterance', SilentUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak, cancel, getVoices: () => [] },
      configurable: true,
    });

    const silentRes = await playWordAudio('mitigate', 'uk', { timeoutMs: 50, speechTimeoutMs: 60 });
    expect(silentRes.ok).toBe(false);
    expect(silentRes.source).toBe('unavailable');
    expect(speak).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalled();
  });
});
