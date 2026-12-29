import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nativeMocks = vi.hoisted(() => ({
  isNative: false,
  capHttpGet: vi.fn(),
  ttsSpeak: vi.fn(),
  ttsStop: vi.fn(() => Promise.resolve()),
}));

vi.mock('@capacitor/core', () => ({
  CapacitorHttp: {
    get: nativeMocks.capHttpGet,
  },
}));

vi.mock('@capacitor-community/text-to-speech', () => ({
  TextToSpeech: {
    speak: nativeMocks.ttsSpeak,
    stop: nativeMocks.ttsStop,
  },
}));

vi.mock('../../../src/core/pwa', () => ({
  isCapacitorNativePlatform: () => nativeMocks.isNative,
}));

vi.mock('../../../src/core/nativeTts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/core/nativeTts')>();
  return {
    fetchNativeAudioBlobUrl: vi.fn(actual.fetchNativeAudioBlobUrl),
    speakNativeTts: vi.fn(actual.speakNativeTts),
    stopNativeTts: vi.fn(actual.stopNativeTts),
  };
});

import * as nativeTts from '../../../src/core/nativeTts';
import {
  getBaiduTtsUrl,
  getGoogleTtsUrl,
  getYoudaoAudioUrl,
  getYouGlishUrl,
  playSentenceAudio,
  playWordAudio,
  resetAudioCircuitBreakers,
  splitTextIntoTtsChunks,
  stopWordAudio,
} from '../../../src/core/audio';

type Listener = (...args: unknown[]) => void;

class MockAudio {
  static instances: MockAudio[] = [];
  preload = '';
  src = '';
  initialSrc = '';
  playbackRate = 1;
  currentTime = 0;
  duration = 0;
  paused = false;
  private listeners = new Map<string, Set<Listener>>();
  playImpl: () => Promise<void> = () => Promise.resolve();

  constructor(url?: string) {
    this.src = url ?? '';
    this.initialSrc = url ?? '';
    MockAudio.instances.push(this);
  }

  addEventListener(event: string, listener: Listener) {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
  }

  removeEventListener(event: string, listener: Listener) {
    this.listeners.get(event)?.delete(listener);
  }

  emit(event: string) {
    for (const listener of Array.from(this.listeners.get(event) ?? [])) {
      listener();
    }
  }

  pause() {
    this.paused = true;
  }

  play() {
    return this.playImpl();
  }
}

class MockUtterance {
  static instances: MockUtterance[] = [];
  text: string;
  lang = '';
  rate = 1;
  voice: SpeechSynthesisVoice | null = null;
  onstart?: () => void;
  onend?: () => void;
  onerror?: () => void;
  onboundary?: (event: { charIndex: number }) => void;

  constructor(text: string) {
    this.text = text;
    MockUtterance.instances.push(this);
  }
}

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', {
    value: online,
    configurable: true,
  });
}

function makeBase64Audio(byteCount: number, withDataPrefix = false): string {
  const raw = 'A'.repeat(byteCount);
  const b64 = btoa(raw);
  return withDataPrefix ? `data:audio/mpeg;base64,${b64}` : b64;
}

beforeEach(() => {
  MockAudio.instances = [];
  MockUtterance.instances = [];
  nativeMocks.isNative = false;
  nativeMocks.capHttpGet.mockReset();
  nativeMocks.ttsSpeak.mockReset();
  nativeMocks.ttsStop.mockReset().mockResolvedValue(undefined);
  vi.mocked(nativeTts.fetchNativeAudioBlobUrl).mockClear();
  vi.mocked(nativeTts.speakNativeTts).mockClear();
  vi.mocked(nativeTts.stopNativeTts).mockClear();
  resetAudioCircuitBreakers();
  setOnline(true);
});

afterEach(() => {
  stopWordAudio();
  resetAudioCircuitBreakers();
  nativeMocks.isNative = false;
  setOnline(true);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('TTS URL builders', () => {
  it('builds encoded UK/US YouGlish URLs and defaults to UK', () => {
    expect(getYouGlishUrl('alleviate')).toBe(
      'https://youglish.com/pronounce/alleviate/english/uk',
    );
    expect(getYouGlishUrl('  comply with  ', 'us')).toBe(
      'https://youglish.com/pronounce/comply%20with/english/us',
    );
    expect(getYouGlishUrl('state-of-the-art', 'uk')).toBe(
      'https://youglish.com/pronounce/state-of-the-art/english/uk',
    );
  });

  it('builds Baidu TTS URLs for UK (lan=uk) and US (lan=en) with spd=4 default and spd=3 slow', () => {
    expect(getBaiduTtsUrl('  Clean energy helps.  ')).toBe(
      `https://fanyi.baidu.com/gettts?lan=uk&text=${encodeURIComponent('Clean energy helps.')}&spd=4&source=web`,
    );
    expect(getBaiduTtsUrl('Clean energy helps.', 'us')).toBe(
      `https://fanyi.baidu.com/gettts?lan=en&text=${encodeURIComponent('Clean energy helps.')}&spd=4&source=web`,
    );
    expect(getBaiduTtsUrl('Clean energy helps.', 'uk', 0.75)).toBe(
      `https://fanyi.baidu.com/gettts?lan=uk&text=${encodeURIComponent('Clean energy helps.')}&spd=3&source=web`,
    );
  });

  it('builds Google Translate TTS URLs for UK (en-GB) and US (en-US)', () => {
    expect(getGoogleTtsUrl('  Mitigate climate risk.  ')).toBe(
      `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent('Mitigate climate risk.')}&tl=en-GB&client=tw-ob`,
    );
    expect(getGoogleTtsUrl('Mitigate climate risk.', 'us')).toBe(
      `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent('Mitigate climate risk.')}&tl=en-US&client=tw-ob`,
    );
  });
});

describe('splitTextIntoTtsChunks', () => {
  it('returns empty array for empty/whitespace text and keeps short sentences intact', () => {
    expect(splitTextIntoTtsChunks('   \n\t  ')).toEqual([]);
    expect(splitTextIntoTtsChunks('  Clean   energy\ncan mitigate pollution. ')).toEqual([
      'Clean energy can mitigate pollution.',
    ]);
  });

  it('splits multi-sentence paragraphs on sentence-ending punctuation while keeping punctuation', () => {
    const paragraph =
      'Renewable energy reduces carbon emissions across major industrial hubs around the globe. ' +
      'Modern cities are investing heavily in electric public transit systems. ' +
      'Long-term policy support remains essential for sustainable growth!';
    const chunks = splitTextIntoTtsChunks(paragraph, 140);
    expect(chunks).toEqual([
      'Renewable energy reduces carbon emissions across major industrial hubs around the globe.',
      'Modern cities are investing heavily in electric public transit systems.',
      'Long-term policy support remains essential for sustainable growth!',
    ]);
    for (const chunk of chunks) {
      expect(chunk.length).toBeGreaterThan(0);
      expect(chunk.length).toBeLessThanOrEqual(140);
    }
  });

  it('splits sentences longer than 140 chars along clause punctuation first', () => {
    const longSentence =
      'Although rapid urbanization often accelerates economic opportunity for millions of citizens, ' +
      'it simultaneously places severe strain on housing affordability, public healthcare networks, ' +
      'and municipal waste management infrastructure across developing regions.';
    expect(longSentence.length).toBeGreaterThan(140);
    const chunks = splitTextIntoTtsChunks(longSentence, 140);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeGreaterThan(0);
      expect(chunk.length).toBeLessThanOrEqual(140);
    }
    expect(chunks[0]!.endsWith(',')).toBe(true);
    expect(chunks.join(' ')).toBe(longSentence);
  });

  it('splits extreme unpunctuated strings on word boundaries with every chunk <= 140 chars', () => {
    const words = Array.from({ length: 40 }, (_, i) => `sustainability${i}`);
    const text = words.join(' ');
    expect(text.length).toBeGreaterThan(140);
    const chunks = splitTextIntoTtsChunks(text, 140);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of chunks) {
      expect(chunk.length).toBeGreaterThan(0);
      expect(chunk.length).toBeLessThanOrEqual(140);
    }
    expect(chunks.join(' ')).toBe(text);
  });

  it('keeps an indivisible single word exceeding maxChars as a single chunk', () => {
    const hugeWord = 'x'.repeat(180);
    expect(splitTextIntoTtsChunks(hugeWord, 140)).toEqual([hugeWord]);
  });
});

describe('nativeTts helpers', () => {
  it('returns null / false safely when not on Capacitor native platform', async () => {
    nativeMocks.isNative = false;
    expect(await nativeTts.fetchNativeAudioBlobUrl('https://example.com/a.mp3')).toBeNull();
    expect(
      await nativeTts.speakNativeTts('hello', {
        accent: 'uk',
        rate: 1,
        isStillActive: () => true,
      }),
    ).toBe(false);
    await nativeTts.stopNativeTts();
    expect(nativeMocks.capHttpGet).not.toHaveBeenCalled();
    expect(nativeMocks.ttsSpeak).not.toHaveBeenCalled();
    expect(nativeMocks.ttsStop).not.toHaveBeenCalled();
  });

  it('fetchNativeAudioBlobUrl validates status & >512 bytes and strips data URL prefix', async () => {
    nativeMocks.isNative = true;
    const createObjectURL = vi.fn(() => 'blob:opendict-audio-1');
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL,
      revokeObjectURL: vi.fn(),
    });

    // Rejects small payload (<= 512 bytes)
    nativeMocks.capHttpGet.mockResolvedValueOnce({
      status: 200,
      data: makeBase64Audio(128),
    });
    expect(await nativeTts.fetchNativeAudioBlobUrl('https://fanyi.baidu.com/gettts')).toBeNull();

    // Rejects non-2xx
    nativeMocks.capHttpGet.mockResolvedValueOnce({
      status: 404,
      data: makeBase64Audio(1024),
    });
    expect(await nativeTts.fetchNativeAudioBlobUrl('https://translate.google.com/translate_tts')).toBeNull();

    // Accepts valid > 512 byte base64 with data prefix
    nativeMocks.capHttpGet.mockResolvedValueOnce({
      status: 200,
      data: makeBase64Audio(1024, true),
    });
    const url = await nativeTts.fetchNativeAudioBlobUrl('https://fanyi.baidu.com/gettts', 3500);
    expect(url).toBe('blob:opendict-audio-1');
    expect(nativeMocks.capHttpGet).toHaveBeenLastCalledWith({
      url: 'https://fanyi.baidu.com/gettts',
      responseType: 'blob',
      connectTimeout: 3500,
      readTimeout: 3500,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    expect(createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('speakNativeTts treats >250ms pending speak() as started and fires onEnd on eventual resolve', async () => {
    vi.useFakeTimers();
    nativeMocks.isNative = true;
    let resolveSpeak!: () => void;
    nativeMocks.ttsSpeak.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveSpeak = resolve;
      }),
    );

    const onEnd = vi.fn();
    let active = true;
    const resultPromise = nativeTts.speakNativeTts('Hello world.', {
      accent: 'us',
      rate: 0.75,
      onEnd,
      isStillActive: () => active,
    });

    await vi.advanceTimersByTimeAsync(250);
    expect(await resultPromise).toBe(true);
    expect(nativeMocks.ttsSpeak).toHaveBeenCalledWith({
      text: 'Hello world.',
      lang: 'en-US',
      rate: 0.75,
      pitch: 1.0,
      volume: 1.0,
      category: 'playback',
    });
    expect(onEnd).not.toHaveBeenCalled();

    resolveSpeak();
    await Promise.resolve();
    expect(onEnd).toHaveBeenCalledTimes(1);

    // If cancelled before resolve, onEnd must not fire
    let resolveCancelled!: () => void;
    nativeMocks.ttsSpeak.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveCancelled = resolve;
      }),
    );
    const cancelledOnEnd = vi.fn();
    active = true;
    const cancelledPromise = nativeTts.speakNativeTts('Cancelled text.', {
      accent: 'uk',
      rate: 1,
      onEnd: cancelledOnEnd,
      isStillActive: () => active,
    });
    await vi.advanceTimersByTimeAsync(250);
    expect(await cancelledPromise).toBe(true);
    active = false;
    resolveCancelled();
    await Promise.resolve();
    expect(cancelledOnEnd).not.toHaveBeenCalled();
  });

  it('speakNativeTts returns false immediately when speak() rejects inside 250ms window', async () => {
    vi.useFakeTimers();
    nativeMocks.isNative = true;
    nativeMocks.ttsSpeak.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          setTimeout(() => reject(new Error('tts engine unavailable')), 50);
        }),
    );

    const promise = nativeTts.speakNativeTts('Fail fast.', {
      accent: 'uk',
      rate: 1,
      isStillActive: () => true,
    });
    await vi.advanceTimersByTimeAsync(60);
    expect(await promise).toBe(false);
  });
});

describe('playSentenceAudio 4-tier failover and chunked narration', () => {
  it('returns unavailable on empty or whitespace-only text without calling engines', async () => {
    const audioCtorSpy = vi.fn(() => new MockAudio());
    const speak = vi.fn();
    vi.stubGlobal('Audio', audioCtorSpy);
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak, cancel: vi.fn(), getVoices: () => [] },
      configurable: true,
    });

    const res = await playSentenceAudio('   \n\t  ', { accent: 'us', rate: 0.75 });
    expect(res).toEqual({
      ok: false,
      source: 'unavailable',
      accent: 'us',
      rate: 0.75,
      text: '',
      error: '空文本无法播放朗读',
    });
    expect(audioCtorSpy).not.toHaveBeenCalled();
    expect(speak).not.toHaveBeenCalled();
  });

  it('Tier 1: plays via Google TTS first (high-quality 64kbps), forwards rate, and emits onProgress/onEnd', async () => {
    vi.stubGlobal('Audio', MockAudio);
    const onProgress = vi.fn();
    const onEnd = vi.fn();
    const sentence = 'Clean energy can mitigate urban pollution.';

    const res = await playSentenceAudio(sentence, {
      accent: 'us',
      rate: 0.75,
      timeoutMs: 500,
      onProgress,
      onEnd,
    });

    expect(res).toEqual({
      ok: true,
      source: 'online',
      accent: 'us',
      rate: 0.75,
      text: sentence,
    });
    expect(MockAudio.instances).toHaveLength(1);
    const instance = MockAudio.instances[0]!;
    expect(instance.src).toBe(getGoogleTtsUrl(sentence, 'us'));
    expect(instance.src).not.toContain('youdao.com');
    expect(instance.playbackRate).toBe(0.75);

    instance.emit('playing');
    expect(instance.playbackRate).toBe(0.75);

    instance.duration = 4;
    instance.currentTime = 2;
    instance.emit('timeupdate');
    expect(onProgress).toHaveBeenCalledWith(0.5);

    instance.emit('ended');
    expect(onProgress).toHaveBeenLastCalledWith(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('Tier 2: switches to Baidu TTS on Google failure and cools down Google for 60s', async () => {
    class GoogleFailAudio extends MockAudio {
      constructor(url?: string) {
        super(url);
        if (url?.includes('translate.google.com')) {
          this.playImpl = () => Promise.reject(new Error('google blocked'));
        }
      }
    }

    vi.stubGlobal('Audio', GoogleFailAudio);
    const onEnd = vi.fn();
    const sentence = 'Biodiversity depends on intact ecosystems.';

    const res1 = await playSentenceAudio(sentence, {
      accent: 'uk',
      rate: 1,
      timeoutMs: 200,
      onEnd,
    });

    expect(res1).toEqual({
      ok: true,
      source: 'online',
      accent: 'uk',
      rate: 1,
      text: sentence,
    });
    expect(MockAudio.instances).toHaveLength(2);
    expect(MockAudio.instances[0]!.initialSrc).toBe(getGoogleTtsUrl(sentence, 'uk'));
    expect(MockAudio.instances[1]!.initialSrc).toBe(getBaiduTtsUrl(sentence, 'uk', 1));

    MockAudio.instances[1]!.emit('ended');
    expect(onEnd).toHaveBeenCalledTimes(1);

    // Second call during 60s cooldown skips Google and goes straight to Baidu
    MockAudio.instances = [];
    const res2 = await playSentenceAudio(sentence, { accent: 'uk', rate: 0.75 });
    expect(res2.ok).toBe(true);
    expect(MockAudio.instances).toHaveLength(1);
    expect(MockAudio.instances[0]!.initialSrc).toBe(getBaiduTtsUrl(sentence, 'uk', 0.75));

    // After resetting breaker, Google is tried first again
    resetAudioCircuitBreakers();
    MockAudio.instances = [];
    await playSentenceAudio(sentence, { accent: 'uk', rate: 1 });
    expect(MockAudio.instances[0]!.initialSrc).toBe(getGoogleTtsUrl(sentence, 'uk'));
  });

  it('Tier 3: falls back to Capacitor Native TTS when Google and Baidu fail on native platform', async () => {
    nativeMocks.isNative = true;
    vi.mocked(nativeTts.fetchNativeAudioBlobUrl).mockResolvedValue(null);
    let capturedOnEnd: (() => void) | undefined;
    vi.mocked(nativeTts.speakNativeTts).mockImplementationOnce(async (_text, opts) => {
      capturedOnEnd = opts.onEnd;
      return true;
    });

    const speak = vi.fn();
    vi.stubGlobal('Audio', MockAudio);
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak, cancel: vi.fn(), getVoices: () => [] },
      configurable: true,
    });

    const onProgress = vi.fn();
    const onEnd = vi.fn();
    const sentence = 'Urban transit systems reduce congestion.';
    const res = await playSentenceAudio(sentence, {
      accent: 'us',
      rate: 0.75,
      onProgress,
      onEnd,
    });

    expect(res).toEqual({
      ok: true,
      source: 'speech',
      accent: 'us',
      rate: 0.75,
      text: sentence,
    });
    expect(nativeTts.fetchNativeAudioBlobUrl).toHaveBeenCalledTimes(2);
    expect(nativeTts.fetchNativeAudioBlobUrl).toHaveBeenNthCalledWith(
      1,
      getGoogleTtsUrl(sentence, 'us'),
      expect.any(Number),
    );
    expect(nativeTts.fetchNativeAudioBlobUrl).toHaveBeenNthCalledWith(
      2,
      getBaiduTtsUrl(sentence, 'us', 0.75),
      expect.any(Number),
    );
    expect(nativeTts.speakNativeTts).toHaveBeenCalledTimes(1);
    expect(speak).not.toHaveBeenCalled();

    capturedOnEnd?.();
    expect(onProgress).toHaveBeenLastCalledWith(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('Tier 4: falls back to Web Speech API when online and Native TTS both fail', async () => {
    nativeMocks.isNative = true;
    vi.mocked(nativeTts.fetchNativeAudioBlobUrl).mockResolvedValue(null);
    vi.mocked(nativeTts.speakNativeTts).mockResolvedValue(false);

    const speak = vi.fn((u: MockUtterance) => {
      u.onstart?.();
    });
    vi.stubGlobal('Audio', MockAudio);
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        speak,
        cancel: vi.fn(),
        getVoices: () => [
          { lang: 'en-GB', name: 'GB Voice' },
          { lang: 'en-US', name: 'US Voice' },
        ],
      },
      configurable: true,
    });

    const slowRes = await playSentenceAudio('Slow speech example.', {
      accent: 'uk',
      rate: 0.75,
    });
    expect(slowRes.ok).toBe(true);
    expect(slowRes.source).toBe('speech');
    expect(nativeTts.speakNativeTts).toHaveBeenCalledTimes(1);
    expect(MockUtterance.instances[0]!.rate).toBe(0.75);
    expect(MockUtterance.instances[0]!.lang).toBe('en-GB');

    const normalRes = await playSentenceAudio('Normal speech example.', {
      accent: 'us',
      rate: 1,
      preferSpeech: true,
    });
    expect(normalRes.ok).toBe(true);
    expect(normalRes.source).toBe('speech');
    expect(MockUtterance.instances[1]!.rate).toBe(0.96);
    expect(MockUtterance.instances[1]!.lang).toBe('en-US');
  });

  it('honestly returns ok: false when all 4 tiers fail or Web Speech stays silent', async () => {
    nativeMocks.isNative = true;
    vi.mocked(nativeTts.fetchNativeAudioBlobUrl).mockResolvedValue(null);
    vi.mocked(nativeTts.speakNativeTts).mockResolvedValue(false);
    vi.stubGlobal('Audio', MockAudio);

    const speakError = vi.fn((u: MockUtterance) => {
      u.onerror?.();
    });
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak: speakError, cancel: vi.fn(), getVoices: () => [] },
      configurable: true,
    });

    const errRes = await playSentenceAudio('Fallback failure test.', {
      accent: 'uk',
      rate: 1,
      timeoutMs: 80,
      speechTimeoutMs: 80,
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.source).toBe('unavailable');

    const cancel = vi.fn();
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak: vi.fn(), cancel, getVoices: () => [] },
      configurable: true,
    });

    const silentRes = await playSentenceAudio('Silent speech test.', {
      accent: 'uk',
      rate: 1,
      timeoutMs: 50,
      speechTimeoutMs: 60,
    });
    expect(silentRes.ok).toBe(false);
    expect(silentRes.source).toBe('unavailable');
    expect(cancel).toHaveBeenCalled();
  });

  it('plays fetched blob: URL on native platform and revokes it on stopWordAudio', async () => {
    nativeMocks.isNative = true;
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      revokeObjectURL,
    });
    vi.mocked(nativeTts.fetchNativeAudioBlobUrl).mockResolvedValueOnce('blob:native-tts-1');
    vi.stubGlobal('Audio', MockAudio);

    const res = await playSentenceAudio('Native blob playback works.', {
      accent: 'uk',
      rate: 1,
    });
    expect(res.ok).toBe(true);
    expect(res.source).toBe('online');
    expect(MockAudio.instances[0]!.src).toBe('blob:native-tts-1');

    stopWordAudio();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:native-tts-1');
    expect(nativeTts.stopNativeTts).toHaveBeenCalled();
  });

  it('chains multi-chunk narration (>300 chars) sequentially with increasing onProgress and final-only onEnd', async () => {
    vi.stubGlobal('Audio', MockAudio);
    const s1 =
      'Renewable energy systems are rapidly transforming how metropolitan areas generate electricity across the world.';
    const s2 =
      'Governments are accelerating investments in battery storage, smart grid automation, and cleaner public transportation.';
    const s3 =
      'Consequently, air quality metrics in several pilot cities have improved measurably over the past five years.';
    const paragraph = `${s1} ${s2} ${s3}`;
    expect(paragraph.length).toBeGreaterThan(300);

    const progressValues: number[] = [];
    const onEnd = vi.fn();

    const res = await playSentenceAudio(paragraph, {
      accent: 'uk',
      rate: 1,
      onProgress: (p) => progressValues.push(p),
      onEnd,
    });

    expect(res.ok).toBe(true);
    expect(res.source).toBe('online');
    expect(MockAudio.instances).toHaveLength(1);
    expect(MockAudio.instances[0]!.src).toBe(getGoogleTtsUrl(s1, 'uk'));

    // Chunk 0 progress & completion -> starts chunk 1 without firing onEnd
    MockAudio.instances[0]!.duration = 2;
    MockAudio.instances[0]!.currentTime = 1;
    MockAudio.instances[0]!.emit('timeupdate');
    MockAudio.instances[0]!.emit('ended');
    await Promise.resolve();
    await Promise.resolve();

    expect(MockAudio.instances).toHaveLength(2);
    expect(MockAudio.instances[1]!.src).toBe(getGoogleTtsUrl(s2, 'uk'));
    expect(onEnd).not.toHaveBeenCalled();

    // Chunk 1 progress & completion -> starts chunk 2 without firing onEnd
    MockAudio.instances[1]!.duration = 2;
    MockAudio.instances[1]!.currentTime = 1;
    MockAudio.instances[1]!.emit('timeupdate');
    MockAudio.instances[1]!.emit('ended');
    await Promise.resolve();
    await Promise.resolve();

    expect(MockAudio.instances).toHaveLength(3);
    expect(MockAudio.instances[2]!.src).toBe(getGoogleTtsUrl(s3, 'uk'));
    expect(onEnd).not.toHaveBeenCalled();

    // Chunk 2 completion -> emits 1.0 and fires onEnd exactly once
    MockAudio.instances[2]!.duration = 2;
    MockAudio.instances[2]!.currentTime = 1;
    MockAudio.instances[2]!.emit('timeupdate');
    MockAudio.instances[2]!.emit('ended');

    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(progressValues.length).toBeGreaterThanOrEqual(5);
    expect(progressValues[progressValues.length - 1]).toBe(1);
    for (let i = 1; i < progressValues.length; i += 1) {
      expect(progressValues[i]!).toBeGreaterThanOrEqual(progressValues[i - 1]!);
    }
  });

  it('aborts subsequent chunks and suppresses stale onEnd when stopWordAudio is called mid-narration', async () => {
    vi.stubGlobal('Audio', MockAudio);
    const s1 =
      'Climate adaptation requires coordinated planning between local municipalities and national environmental agencies.';
    const s2 =
      'Coastal communities face rising sea levels that threaten residential neighborhoods and historic infrastructure.';
    const s3 =
      'Early warning systems and resilient engineering can significantly lower the human cost of extreme weather.';
    const paragraph = `${s1} ${s2} ${s3}`;

    const onEnd = vi.fn();
    await playSentenceAudio(paragraph, { accent: 'us', rate: 1, onEnd });
    expect(MockAudio.instances).toHaveLength(1);

    stopWordAudio();
    MockAudio.instances[0]!.emit('ended');
    await Promise.resolve();
    await Promise.resolve();

    expect(MockAudio.instances).toHaveLength(1);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('falls back straight to Web Speech when offline', async () => {
    setOnline(false);
    vi.stubGlobal('Audio', MockAudio);
    const speak = vi.fn((u: MockUtterance) => {
      u.onstart?.();
    });
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        speak,
        cancel: vi.fn(),
        getVoices: () => [{ lang: 'en-US', name: 'US Voice' }],
      },
      configurable: true,
    });

    const res = await playSentenceAudio('Cities are adapting to climate change.', {
      accent: 'us',
      rate: 0.75,
    });

    expect(MockAudio.instances).toHaveLength(0);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(true);
    expect(res.source).toBe('speech');
  });

  it('cancels previous playback on consecutive calls without falling back or firing stale onEnd', async () => {
    let firstReject: ((err: Error) => void) | undefined;

    class RacingAudio extends MockAudio {
      constructor(url?: string) {
        super(url);
        const idx = MockAudio.instances.length;
        if (idx === 1) {
          this.playImpl = () =>
            new Promise<void>((_resolve, reject) => {
              firstReject = reject;
            });
        }
      }
    }

    const speak = vi.fn();
    const firstOnEnd = vi.fn();
    const secondOnEnd = vi.fn();

    vi.stubGlobal('Audio', RacingAudio);
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak, cancel: vi.fn(), getVoices: () => [] },
      configurable: true,
    });

    const firstPromise = playSentenceAudio('First sentence.', {
      accent: 'uk',
      rate: 1,
      timeoutMs: 2000,
      onEnd: firstOnEnd,
    });
    const secondResult = await playSentenceAudio('Second sentence.', {
      accent: 'us',
      rate: 0.75,
      timeoutMs: 2000,
      onEnd: secondOnEnd,
    });

    expect(MockAudio.instances[0]!.paused).toBe(true);
    firstReject?.(new Error('aborted'));
    const firstResult = await firstPromise;

    expect(firstResult.ok).toBe(false);
    expect(firstResult.source).toBe('unavailable');
    expect(secondResult).toEqual({
      ok: true,
      source: 'online',
      accent: 'us',
      rate: 0.75,
      text: 'Second sentence.',
    });
    expect(speak).not.toHaveBeenCalled();

    MockAudio.instances[0]!.emit('ended');
    expect(firstOnEnd).not.toHaveBeenCalled();

    MockAudio.instances[1]!.emit('ended');
    expect(secondOnEnd).toHaveBeenCalledTimes(1);
  });
});

describe('playWordAudio failover and lifecycle', () => {
  it('supports Youdao -> Google -> Baidu failover and forwards rate/onEnd cleanly', async () => {
    class YoudaoFailAudio extends MockAudio {
      constructor(url?: string) {
        super(url);
        if (url?.includes('dict.youdao.com')) {
          this.playImpl = () => Promise.reject(new Error('youdao timeout'));
        }
      }
    }

    vi.stubGlobal('Audio', YoudaoFailAudio);
    const onEnd = vi.fn();
    const res = await playWordAudio('sustainability', 'uk', {
      rate: 0.75,
      onEnd,
    });
    expect(res).toEqual({
      ok: true,
      source: 'online',
      accent: 'uk',
      word: 'sustainability',
    });
    expect(MockAudio.instances).toHaveLength(2);
    expect(MockAudio.instances[0]!.initialSrc).toBe(getYoudaoAudioUrl('sustainability', 'uk'));
    expect(MockAudio.instances[1]!.initialSrc).toBe(getGoogleTtsUrl('sustainability', 'uk'));
    expect(MockAudio.instances[1]!.playbackRate).toBe(0.75);

    MockAudio.instances[1]!.emit('playing');
    expect(onEnd).not.toHaveBeenCalled();
    MockAudio.instances[1]!.emit('ended');
    expect(onEnd).toHaveBeenCalledTimes(1);

    // Consecutive cancel prevents stale onEnd
    const cancelledOnEnd = vi.fn();
    await playWordAudio('infrastructure', 'us', {
      rate: 1,
      onEnd: cancelledOnEnd,
    });
    const lastAudio = MockAudio.instances[MockAudio.instances.length - 1]!;
    stopWordAudio();
    lastAudio.emit('ended');
    expect(cancelledOnEnd).not.toHaveBeenCalled();
  });
});
