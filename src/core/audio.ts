import type { AccentType, AudioPlaybackSource, AudioPlayResult } from '../types';

const DEFAULT_ONLINE_TIMEOUT_MS = 2500;
const DEFAULT_SENTENCE_ONLINE_TIMEOUT_MS = 3000;
const DEFAULT_SPEECH_START_TIMEOUT_MS = 1500;
const MAX_YOUDAO_SENTENCE_LENGTH = 160;

export type AudioPlaybackRate = 0.75 | 1;

export interface SentencePlayOptions {
  accent?: AccentType;
  rate?: AudioPlaybackRate;
  timeoutMs?: number;
  speechTimeoutMs?: number;
  preferSpeech?: boolean;
  onProgress?: (progress: number) => void;
  onEnd?: () => void;
}

export interface SentencePlayResult {
  ok: boolean;
  source: AudioPlaybackSource;
  accent: AccentType;
  rate: AudioPlaybackRate;
  text: string;
  error?: string;
}

let activeAudioElement: HTMLAudioElement | null = null;
let activePlaybackCleanup: (() => void) | null = null;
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
 * Build the YouGlish real-context pronunciation URL for a word.
 */
export function getYouGlishUrl(word: string, accent: AccentType = 'uk'): string {
  const region = accent === 'uk' ? 'uk' : 'us';
  return `https://youglish.com/pronounce/${encodeURIComponent(word.trim())}/english/${region}`;
}

/**
 * Stop any active audio playback or Web Speech utterance cleanly.
 */
export function stopWordAudio(): void {
  playbackSeq += 1;

  if (activePlaybackCleanup) {
    const cleanup = activePlaybackCleanup;
    activePlaybackCleanup = null;
    try {
      cleanup();
    } catch {
      // Ignore cleanup errors on detached media elements / timers
    }
  }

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
  rate: AudioPlaybackRate,
  seq: number,
  onEnd?: () => void,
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
    audio.playbackRate = rate;
    activeAudioElement = audio;

    let settled = false;
    let endedHandled = false;

    const removeAllListeners = () => {
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };

    const cleanup = () => {
      clearTimeout(timer);
      removeAllListeners();
      if (activePlaybackCleanup === cleanup) {
        activePlaybackCleanup = null;
      }
    };

    activePlaybackCleanup = cleanup;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audio.removeEventListener('playing', onPlaying);
      if (!ok) {
        cleanup();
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

    const onPlaying = () => {
      if (seq !== playbackSeq) {
        finish(false);
        return;
      }
      try {
        audio.playbackRate = rate;
      } catch {
        // ignore playbackRate errors on restricted WebViews
      }
      finish(true);
    };
    const onEnded = () => {
      if (endedHandled) return;
      endedHandled = true;
      const isCurrent = seq === playbackSeq;
      cleanup();
      if (activeAudioElement === audio) {
        activeAudioElement = null;
      }
      if (!settled) {
        finish(isCurrent);
      }
      if (isCurrent) {
        onEnd?.();
      }
    };
    const onError = () => {
      const isCurrent = seq === playbackSeq;
      if (!settled) {
        finish(false);
        return;
      }
      cleanup();
      if (activeAudioElement === audio) {
        activeAudioElement = null;
      }
      if (isCurrent && !endedHandled) {
        endedHandled = true;
        onEnd?.();
      }
    };

    const timer = setTimeout(() => finish(false), timeoutMs);

    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (seq !== playbackSeq) {
              finish(false);
              return;
            }
            try {
              audio.playbackRate = rate;
            } catch {
              // ignore playbackRate errors on restricted WebViews
            }
            finish(true);
          })
          .catch(() => finish(false));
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
  rate: AudioPlaybackRate = 1,
  seq: number = playbackSeq,
  onEnd?: () => void,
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
      utterance.rate = rate === 0.75 ? 0.75 : 0.95;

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
      let endedHandled = false;

      const clearTimers = () => {
        clearTimeout(guardTimer);
        if (activePlaybackCleanup === clearTimers) {
          activePlaybackCleanup = null;
        }
      };

      activePlaybackCleanup = clearTimers;

      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(guardTimer);
        if (!ok) {
          clearTimers();
        }
        resolve(ok);
      };

      utterance.onstart = () => {
        if (seq !== playbackSeq) {
          done(false);
          return;
        }
        done(true);
      };
      utterance.onend = () => {
        if (endedHandled) return;
        endedHandled = true;
        const isCurrent = seq === playbackSeq;
        clearTimers();
        if (!settled) {
          done(isCurrent);
        }
        if (isCurrent) {
          onEnd?.();
        }
      };
      utterance.onerror = () => {
        const isCurrent = seq === playbackSeq;
        clearTimers();
        if (!settled) {
          done(false);
          return;
        }
        if (isCurrent && !endedHandled) {
          endedHandled = true;
          onEnd?.();
        }
      };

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
  options: {
    timeoutMs?: number;
    speechTimeoutMs?: number;
    preferSpeech?: boolean;
    rate?: AudioPlaybackRate;
    onEnd?: () => void;
  } = {},
): Promise<AudioPlayResult> {
  const cleanWord = word.trim();
  const rate: AudioPlaybackRate = options.rate === 0.75 ? 0.75 : 1;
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
    const onlineOk = await playOnlineYoudao(
      cleanWord,
      accent,
      timeoutMs,
      rate,
      seq,
      options.onEnd,
    );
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

  const speechOk = await playWebSpeech(
    cleanWord,
    accent,
    speechTimeoutMs,
    rate,
    seq,
    options.onEnd,
  );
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

function playOnlineSentenceYoudao(
  text: string,
  accent: AccentType,
  rate: AudioPlaybackRate,
  timeoutMs: number,
  seq: number,
  onProgress?: (progress: number) => void,
  onEnd?: () => void,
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

    const audio = new Audio(getYoudaoAudioUrl(text, accent));
    audio.preload = 'auto';
    audio.playbackRate = rate;
    activeAudioElement = audio;

    let settled = false;
    let endedHandled = false;

    const removeAllListeners = () => {
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };

    const cleanup = () => {
      clearTimeout(timer);
      removeAllListeners();
      if (activePlaybackCleanup === cleanup) {
        activePlaybackCleanup = null;
      }
    };

    activePlaybackCleanup = cleanup;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audio.removeEventListener('playing', onPlaying);
      if (!ok) {
        cleanup();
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

    const onPlaying = () => {
      if (seq !== playbackSeq) {
        finish(false);
        return;
      }
      try {
        audio.playbackRate = rate;
      } catch {
        // ignore playbackRate errors on restricted WebViews
      }
      finish(true);
    };

    const onTimeUpdate = () => {
      if (seq !== playbackSeq || !onProgress) return;
      const duration = audio.duration;
      if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
        const ratio = Math.min(1, Math.max(0, audio.currentTime / duration));
        onProgress(ratio);
      }
    };

    const onEnded = () => {
      if (endedHandled) return;
      endedHandled = true;
      const isCurrent = seq === playbackSeq;
      cleanup();
      if (activeAudioElement === audio) {
        activeAudioElement = null;
      }
      if (!settled) {
        finish(isCurrent);
      }
      if (isCurrent) {
        onProgress?.(1);
        onEnd?.();
      }
    };

    const onError = () => {
      const isCurrent = seq === playbackSeq;
      if (!settled) {
        finish(false);
        return;
      }
      cleanup();
      if (activeAudioElement === audio) {
        activeAudioElement = null;
      }
      if (isCurrent && !endedHandled) {
        endedHandled = true;
        onEnd?.();
      }
    };

    const timer = setTimeout(() => finish(false), timeoutMs);

    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    try {
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (seq !== playbackSeq) {
              finish(false);
              return;
            }
            finish(true);
          })
          .catch(() => finish(false));
      }
    } catch {
      finish(false);
    }
  });
}

function playSentenceWebSpeech(
  text: string,
  accent: AccentType,
  rate: AudioPlaybackRate,
  startTimeoutMs: number,
  seq: number,
  onProgress?: (progress: number) => void,
  onEnd?: () => void,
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

      const utterance = new SpeechSynthesisUtterance(text);
      const targetLang = accent === 'uk' ? 'en-GB' : 'en-US';
      utterance.lang = targetLang;
      utterance.rate = rate === 0.75 ? 0.75 : 0.96;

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
      let endedHandled = false;
      let progressTimer: ReturnType<typeof setInterval> | null = null;
      let boundarySeen = false;
      let startedAt = 0;
      const estimatedMs = Math.max(1200, Math.round(((text.length / 13) * 1000) / utterance.rate));

      const clearTimers = () => {
        clearTimeout(guardTimer);
        if (progressTimer !== null) {
          clearInterval(progressTimer);
          progressTimer = null;
        }
        if (activePlaybackCleanup === clearTimers) {
          activePlaybackCleanup = null;
        }
      };

      activePlaybackCleanup = clearTimers;

      const startProgressTicker = () => {
        if (!onProgress || progressTimer !== null) return;
        startedAt = Date.now();
        progressTimer = setInterval(() => {
          if (seq !== playbackSeq) {
            clearTimers();
            return;
          }
          if (boundarySeen) return;
          const ratio = Math.min(0.95, Math.max(0, (Date.now() - startedAt) / estimatedMs));
          onProgress(ratio);
        }, 200);
      };

      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(guardTimer);
        if (!ok) {
          clearTimers();
        }
        resolve(ok);
      };

      utterance.onstart = () => {
        if (seq !== playbackSeq) {
          done(false);
          return;
        }
        startProgressTicker();
        done(true);
      };

      utterance.onboundary = (event: SpeechSynthesisEvent) => {
        if (seq !== playbackSeq || !onProgress) return;
        if (typeof event.charIndex === 'number' && Number.isFinite(event.charIndex)) {
          boundarySeen = true;
          const ratio = Math.min(0.98, Math.max(0, event.charIndex / Math.max(1, text.length)));
          onProgress(ratio);
        }
      };

      utterance.onend = () => {
        if (endedHandled) return;
        endedHandled = true;
        const isCurrent = seq === playbackSeq;
        clearTimers();
        if (!settled) {
          done(isCurrent);
        }
        if (isCurrent) {
          onProgress?.(1);
          onEnd?.();
        }
      };

      utterance.onerror = () => {
        const isCurrent = seq === playbackSeq;
        clearTimers();
        if (!settled) {
          done(false);
          return;
        }
        if (isCurrent && !endedHandled) {
          endedHandled = true;
          onEnd?.();
        }
      };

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
 * Play English sentence or paragraph narration.
 * Short online sentences (<= 160 chars) try Youdao dictvoice first with playbackRate,
 * falling back seamlessly to Web Speech Synthesis on timeout, error, offline, or long text.
 */
export async function playSentenceAudio(
  sentence: string,
  options: SentencePlayOptions = {},
): Promise<SentencePlayResult> {
  const accent: AccentType = options.accent ?? 'uk';
  const rate: AudioPlaybackRate = options.rate === 0.75 ? 0.75 : 1;
  const cleanText = sentence.trim();

  if (!cleanText) {
    return {
      ok: false,
      source: 'unavailable',
      accent,
      rate,
      text: cleanText,
      error: '空文本无法播放朗读',
    };
  }

  stopWordAudio();
  const seq = playbackSeq;
  const timeoutMs = options.timeoutMs ?? DEFAULT_SENTENCE_ONLINE_TIMEOUT_MS;
  const speechTimeoutMs = options.speechTimeoutMs ?? DEFAULT_SPEECH_START_TIMEOUT_MS;
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  const canTryYoudao =
    !options.preferSpeech && isOnline && cleanText.length <= MAX_YOUDAO_SENTENCE_LENGTH;

  if (canTryYoudao) {
    const onlineOk = await playOnlineSentenceYoudao(
      cleanText,
      accent,
      rate,
      timeoutMs,
      seq,
      options.onProgress,
      options.onEnd,
    );
    if (seq !== playbackSeq) {
      return {
        ok: false,
        source: 'unavailable',
        accent,
        rate,
        text: cleanText,
        error: '播放已被新请求取代',
      };
    }
    if (onlineOk) {
      return {
        ok: true,
        source: 'online',
        accent,
        rate,
        text: cleanText,
      };
    }
  }

  if (seq !== playbackSeq) {
    return {
      ok: false,
      source: 'unavailable',
      accent,
      rate,
      text: cleanText,
      error: '播放已被新请求取代',
    };
  }

  const speechOk = await playSentenceWebSpeech(
    cleanText,
    accent,
    rate,
    speechTimeoutMs,
    seq,
    options.onProgress,
    options.onEnd,
  );
  if (seq !== playbackSeq) {
    return {
      ok: false,
      source: 'unavailable',
      accent,
      rate,
      text: cleanText,
      error: '播放已被新请求取代',
    };
  }
  if (speechOk) {
    return {
      ok: true,
      source: 'speech',
      accent,
      rate,
      text: cleanText,
    };
  }

  return {
    ok: false,
    source: 'unavailable',
    accent,
    rate,
    text: cleanText,
    error: '当前设备暂不支持在线或本地语音朗读',
  };
}
