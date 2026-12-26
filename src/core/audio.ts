import type { AccentType, AudioPlayResult } from '../types';

const DEFAULT_ONLINE_TIMEOUT_MS = 2500;
const DEFAULT_SPEECH_START_TIMEOUT_MS = 1500;

let activeAudioElement: HTMLAudioElement | null = null;
let sharedAudioContext: AudioContext | null = null;
let audioWarmedUp = false;
let gestureListenersAttached = false;
let playbackSeq = 0;

/**
 * Reset module-scoped warm-up state (primarily for deterministic unit testing).
 */
export function resetAudioWarmUpState(): void {
  audioWarmedUp = false;
  gestureListenersAttached = false;
  if (sharedAudioContext && typeof sharedAudioContext.close === 'function') {
    void Promise.resolve(sharedAudioContext.close()).catch(() => {});
  }
  sharedAudioContext = null;
}

/**
 * Build the Youdao online pronunciation URL.
 * type=1 -> British English (UK), type=2 -> American English (US).
 */
export function getYoudaoAudioUrl(word: string, accent: AccentType = 'uk'): string {
  const type = accent === 'uk' ? 1 : 2;
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word.trim())}&type=${type}`;
}

/**
 * Stop any active audio playback or Web Speech utterance cleanly.
 */
export function stopWordAudio(): void {
  playbackSeq += 1;

  if (activeAudioElement) {
    try {
      activeAudioElement.pause();
      activeAudioElement.currentTime = 0;
      activeAudioElement.src = '';
    } catch {
      // Ignore cleanup errors on detached media elements
    }
    activeAudioElement = null;
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore speechSynthesis cancel failures in headless environments
    }
  }
}

/**
 * Unlock a shared Web AudioContext (playing a 1-sample silent buffer inside the first
 * user pointer/touch/click gesture) and warm up SpeechSynthesis voices so iOS Safari /
 * Capacitor WKWebView actually unlocks audio playback.
 */
export function warmUpAudio(): void {
  if (audioWarmedUp || typeof window === 'undefined') {
    return;
  }

  const doWarmUp = () => {
    if (audioWarmedUp) return;
    audioWarmedUp = true;

    try {
      const AudioCtx =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        if (!sharedAudioContext) {
          sharedAudioContext = new AudioCtx();
        }
        if (
          sharedAudioContext.state === 'suspended' &&
          typeof sharedAudioContext.resume === 'function'
        ) {
          void Promise.resolve(sharedAudioContext.resume()).catch(() => {});
        }
        if (
          typeof sharedAudioContext.createBuffer === 'function' &&
          typeof sharedAudioContext.createBufferSource === 'function'
        ) {
          const silentBuffer = sharedAudioContext.createBuffer(1, 1, 22050);
          const source = sharedAudioContext.createBufferSource();
          source.buffer = silentBuffer;
          source.connect(sharedAudioContext.destination);
          source.start(0);
        }
      }
    } catch {
      // Ignore environments without Web AudioContext support
    }

    try {
      if ('speechSynthesis' in window && window.speechSynthesis?.getVoices) {
        window.speechSynthesis.getVoices();
      }
    } catch {
      // Ignore speechSynthesis init errors
    }

    window.removeEventListener('pointerdown', doWarmUp);
    window.removeEventListener('touchstart', doWarmUp);
    window.removeEventListener('click', doWarmUp);
    gestureListenersAttached = false;
  };

  if (!gestureListenersAttached) {
    gestureListenersAttached = true;
    window.addEventListener('pointerdown', doWarmUp, { once: true, passive: true });
    window.addEventListener('touchstart', doWarmUp, { once: true, passive: true });
    window.addEventListener('click', doWarmUp, { once: true, passive: true });
  }
}

function playOnlineYoudao(
  word: string,
  accent: AccentType,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      resolve(false);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      resolve(false);
      return;
    }

    const audio = new Audio(getYoudaoAudioUrl(word, accent));
    audio.preload = 'auto';
    activeAudioElement = audio;

    let settled = false;
    const onEndedCleanup = () => {
      if (activeAudioElement === audio) {
        activeAudioElement = null;
      }
      audio.removeEventListener('ended', onEndedCleanup);
    };

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      if (!ok) {
        audio.removeEventListener('ended', onEndedCleanup);
        if (activeAudioElement === audio) {
          try {
            audio.pause();
            audio.src = '';
          } catch {
            // ignore
          }
          activeAudioElement = null;
        }
      }
      resolve(ok);
    };

    const onPlaying = () => finish(true);
    const onEnded = () => {
      if (activeAudioElement === audio) {
        activeAudioElement = null;
      }
      finish(true);
    };
    const onError = () => finish(false);

    const timer = setTimeout(() => finish(false), timeoutMs);

    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('ended', onEndedCleanup);
    audio.addEventListener('error', onError);

    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise.then(() => finish(true)).catch(() => finish(false));
      }
    } catch {
      finish(false);
    }
  });
}

function playWebSpeech(
  word: string,
  accent: AccentType,
  startTimeoutMs: number = DEFAULT_SPEECH_START_TIMEOUT_MS,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (
      typeof window === 'undefined' ||
      !('speechSynthesis' in window) ||
      !window.speechSynthesis ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      resolve(false);
      return;
    }

    try {
      const synth = window.speechSynthesis;
      synth.cancel();

      const utterance = new SpeechSynthesisUtterance(word.trim());
      const targetLang = accent === 'uk' ? 'en-GB' : 'en-US';
      utterance.lang = targetLang;
      utterance.rate = 0.95;

      const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
      const exactVoice = voices.find(
        (v) => v.lang.toLowerCase() === targetLang.toLowerCase(),
      );
      const fallbackEnVoice = voices.find((v) => v.lang.toLowerCase().startsWith('en'));
      if (exactVoice) {
        utterance.voice = exactVoice;
      } else if (fallbackEnVoice) {
        utterance.voice = fallbackEnVoice;
      }

      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(guardTimer);
        resolve(ok);
      };

      utterance.onstart = () => done(true);
      utterance.onend = () => done(true);
      utterance.onerror = () => done(false);

      // Honest timeout: if neither onstart nor onend fires (e.g., silent Android WebView /
      // blocked autoplay on iOS WKWebView), cancel and report false instead of faking success.
      const guardTimer = setTimeout(() => {
        try {
          synth.cancel();
        } catch {
          // ignore
        }
        done(false);
      }, startTimeoutMs);

      synth.speak(utterance);
    } catch {
      resolve(false);
    }
  });
}

/**
 * Play English pronunciation using Youdao online UK/US audio first (with 2500ms timeout),
 * falling back seamlessly to offline Web Speech Synthesis.
 */
export async function playWordAudio(
  word: string,
  accent: AccentType = 'uk',
  options: { timeoutMs?: number; speechTimeoutMs?: number; preferSpeech?: boolean } = {},
): Promise<AudioPlayResult> {
  const cleanWord = word.trim();
  if (!cleanWord) {
    return {
      ok: false,
      source: 'unavailable',
      accent,
      word: cleanWord,
      error: '空词条无法播放发音',
    };
  }

  stopWordAudio();
  const seq = playbackSeq;
  const timeoutMs = options.timeoutMs ?? DEFAULT_ONLINE_TIMEOUT_MS;
  const speechTimeoutMs = options.speechTimeoutMs ?? DEFAULT_SPEECH_START_TIMEOUT_MS;

  if (!options.preferSpeech) {
    const onlineOk = await playOnlineYoudao(cleanWord, accent, timeoutMs);
    if (seq !== playbackSeq) {
      return {
        ok: false,
        source: 'unavailable',
        accent,
        word: cleanWord,
        error: '播放已被新请求取代',
      };
    }
    if (onlineOk) {
      return {
        ok: true,
        source: 'online',
        accent,
        word: cleanWord,
      };
    }
  }

  if (seq !== playbackSeq) {
    return {
      ok: false,
      source: 'unavailable',
      accent,
      word: cleanWord,
      error: '播放已被新请求取代',
    };
  }

  const speechOk = await playWebSpeech(cleanWord, accent, speechTimeoutMs);
  if (seq !== playbackSeq) {
    return {
      ok: false,
      source: 'unavailable',
      accent,
      word: cleanWord,
      error: '播放已被新请求取代',
    };
  }
  if (speechOk) {
    return {
      ok: true,
      source: 'speech',
      accent,
      word: cleanWord,
    };
  }

  return {
    ok: false,
    source: 'unavailable',
    accent,
    word: cleanWord,
    error: '当前设备暂不支持在线或本地语音播报',
  };
}
