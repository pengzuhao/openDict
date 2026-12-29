import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getYouGlishUrl,
  playSentenceAudio,
  playWordAudio,
  stopWordAudio,
} from '../../../src/core/audio';

type Listener = (...args: unknown[]) => void;

class MockAudio {
  static instances: MockAudio[] = [];
  preload = '';
  src = '';
  playbackRate = 1;
  currentTime = 0;
  duration = 0;
  paused = false;
  private listeners = new Map<string, Set<Listener>>();
  playImpl: () => Promise<void> = () => Promise.resolve();

  constructor(url?: string) {
    this.src = url ?? '';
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

beforeEach(() => {
  MockAudio.instances = [];
  MockUtterance.instances = [];
  setOnline(true);
});

afterEach(() => {
  stopWordAudio();
  setOnline(true);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('getYouGlishUrl', () => {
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
});

describe('playSentenceAudio', () => {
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

  it('plays short online sentences via Youdao, forwards rate, and emits onProgress/onEnd', async () => {
    vi.stubGlobal('Audio', MockAudio);
    const onProgress = vi.fn();
    const onEnd = vi.fn();

    const res = await playSentenceAudio('Clean energy can mitigate urban pollution.', {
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
      text: 'Clean energy can mitigate urban pollution.',
    });
    expect(MockAudio.instances).toHaveLength(1);
    const instance = MockAudio.instances[0]!;
    expect(instance.src).toBe(
      `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(
        'Clean energy can mitigate urban pollution.',
      )}&type=2`,
    );
    expect(instance.playbackRate).toBe(0.75);

    instance.duration = 4;
    instance.currentTime = 2;
    instance.emit('timeupdate');
    expect(onProgress).toHaveBeenCalledWith(0.5);

    instance.emit('ended');
    expect(onProgress).toHaveBeenLastCalledWith(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('uses rate 1 on HTMLAudioElement and maps 1 -> 0.96, 0.75 -> 0.75 on Web Speech', async () => {
    vi.stubGlobal('Audio', MockAudio);
    const onlineRes = await playSentenceAudio('Short sentence here.', {
      accent: 'uk',
      rate: 1,
    });
    expect(onlineRes.ok).toBe(true);
    expect(MockAudio.instances[0]!.playbackRate).toBe(1);

    const speak = vi.fn((u: MockUtterance) => {
      u.onstart?.();
    });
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

    const slowSpeech = await playSentenceAudio('Slow speech example.', {
      accent: 'uk',
      rate: 0.75,
      preferSpeech: true,
    });
    expect(slowSpeech.ok).toBe(true);
    expect(slowSpeech.source).toBe('speech');
    expect(MockUtterance.instances[0]!.rate).toBe(0.75);
    expect(MockUtterance.instances[0]!.lang).toBe('en-GB');
    expect(MockUtterance.instances[0]!.voice?.lang).toBe('en-GB');

    const normalSpeech = await playSentenceAudio('Normal speech example.', {
      accent: 'us',
      rate: 1,
      preferSpeech: true,
    });
    expect(normalSpeech.ok).toBe(true);
    expect(normalSpeech.source).toBe('speech');
    expect(MockUtterance.instances[1]!.rate).toBe(0.96);
    expect(MockUtterance.instances[1]!.lang).toBe('en-US');
    expect(MockUtterance.instances[1]!.voice?.lang).toBe('en-US');
  });

  it('bypasses Youdao and uses Web Speech directly for long sentences (> 160 chars)', async () => {
    vi.stubGlobal('Audio', MockAudio);
    const onProgress = vi.fn();
    const onEnd = vi.fn();
    const speak = vi.fn((u: MockUtterance) => {
      u.onstart?.();
      u.onboundary?.({ charIndex: 100 });
      u.onend?.();
    });
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        speak,
        cancel: vi.fn(),
        getVoices: () => [{ lang: 'en-GB', name: 'GB Voice' }],
      },
      configurable: true,
    });

    const longSentence = 'A'.repeat(161);
    const res = await playSentenceAudio(longSentence, {
      accent: 'uk',
      rate: 1,
      onProgress,
      onEnd,
    });

    expect(MockAudio.instances).toHaveLength(0);
    expect(speak).toHaveBeenCalledTimes(1);
    expect(res).toEqual({
      ok: true,
      source: 'speech',
      accent: 'uk',
      rate: 1,
      text: longSentence,
    });
    expect(onProgress).toHaveBeenCalledWith(100 / 161);
    expect(onProgress).toHaveBeenLastCalledWith(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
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

  it('honestly returns ok: false when both Youdao and Web Speech fail or stay silent', async () => {
    class FailingAudio extends MockAudio {
      constructor(url?: string) {
        super(url);
        this.playImpl = () => Promise.reject(new Error('network error'));
      }
    }

    vi.stubGlobal('Audio', FailingAudio);

    // Case 1: speech fires onerror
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

    // Case 2: speech stays silent without onstart/onend
    const cancel = vi.fn();
    const speakSilent = vi.fn();
    Object.defineProperty(window, 'speechSynthesis', {
      value: { speak: speakSilent, cancel, getVoices: () => [] },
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

  it('cancels the previous playback on consecutive calls without falling back or firing stale onEnd', async () => {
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

    // Even if a stale ended event fires, firstOnEnd must not be called
    MockAudio.instances[0]!.emit('ended');
    expect(firstOnEnd).not.toHaveBeenCalled();

    // Second call's ended event still fires cleanly
    MockAudio.instances[1]!.emit('ended');
    expect(secondOnEnd).toHaveBeenCalledTimes(1);
  });

  it('supports rate and onEnd for playWordAudio without firing early or after stopWordAudio', async () => {
    const onEnd = vi.fn();
    vi.stubGlobal('Audio', MockAudio);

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

    const audio = MockAudio.instances[0]!;
    expect(audio.playbackRate).toBe(0.75);
    audio.emit('playing');
    expect(audio.playbackRate).toBe(0.75);
    expect(onEnd).not.toHaveBeenCalled();

    audio.emit('ended');
    expect(onEnd).toHaveBeenCalledTimes(1);

    // Consecutive cancel prevents stale onEnd
    const cancelledOnEnd = vi.fn();
    await playWordAudio('infrastructure', 'us', {
      rate: 1,
      onEnd: cancelledOnEnd,
    });
    const secondAudio = MockAudio.instances[1]!;
    stopWordAudio();
    secondAudio.emit('ended');
    expect(cancelledOnEnd).not.toHaveBeenCalled();
  });
});
