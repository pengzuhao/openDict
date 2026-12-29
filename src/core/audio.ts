import type { AccentType, AudioPlaybackSource, AudioPlayResult } from '../types';
import { fetchNativeAudioBlobUrl, speakNativeTts, stopNativeTts } from './nativeTts';
import { isCapacitorNativePlatform } from './pwa';

const DEFAULT_ONLINE_TIMEOUT_MS = 2500;
const DEFAULT_SENTENCE_ONLINE_TIMEOUT_MS = 3000;
const DEFAULT_GOOGLE_SENTENCE_TIMEOUT_MS = 2200;
const GOOGLE_TTS_COOLDOWN_MS = 60_000;
const DEFAULT_SPEECH_START_TIMEOUT_MS = 1500;
const DEFAULT_TTS_CHUNK_MAX_CHARS = 140;
const HIGH_QUALITY_VOICE_RE =
  /natural|neural|enhanced|premium|siri|google|daniel|samantha|serena/i;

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
let activeObjectUrl: string | null = null;
let activePlaybackCleanup: (() => void) | null = null;
let sharedAudioContext: AudioContext | null = null;
let audioWarmedUp = false;
let gestureListenersAttached = false;
let playbackSeq = 0;
let googleCooldownUntil = 0;

/**
 * Reset circuit-breaker cooldowns (primarily for deterministic unit testing).
 */
export function resetAudioCircuitBreakers(): void {
  googleCooldownUntil = 0;
}

function isGoogleTtsAvailable(now: number = Date.now()): boolean {
  return now >= googleCooldownUntil;
}

function markGoogleTtsCooldown(now: number = Date.now()): void {
  googleCooldownUntil = now + GOOGLE_TTS_COOLDOWN_MS;
}

function pickPreferredVoice(
  voices: SpeechSynthesisVoice[],
  targetLang: string,
): SpeechSynthesisVoice | undefined {
  const lowerTarget = targetLang.toLowerCase();
  const sameLangVoices = voices.filter((v) => v.lang.toLowerCase() === lowerTarget);
  const highQualityExact = sameLangVoices.find((v) =>
    HIGH_QUALITY_VOICE_RE.test(v.name ?? ''),
  );
  if (highQualityExact) return highQualityExact;
  if (sameLangVoices[0]) return sameLangVoices[0];

  const enVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('en'));
  const highQualityEn = enVoices.find((v) => HIGH_QUALITY_VOICE_RE.test(v.name ?? ''));
  return highQualityEn ?? enVoices[0];
}

function revokeObjectUrl(url: string | null): void {
  if (!url) return;
  if (activeObjectUrl === url) {
    activeObjectUrl = null;
  }
  try {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  } catch {
    // Ignore revokeObjectURL errors in restricted WebViews / tests
  }
}

/**
 * Reset module-scoped warm-up state (primarily for deterministic unit testing).
 */
export function resetAudioWarmUpState(): void {
  audioWarmedUp = false;
  gestureListenersAttached = false;
  resetAudioCircuitBreakers();
  if (sharedAudioContext && typeof sharedAudioContext.close === 'function') {
    void Promise.resolve(sharedAudioContext.close()).catch(() => {});
  }
  sharedAudioContext = null;
}

/**
 * Build the Youdao online pronunciation URL (word-only; sentences return HTTP 500).
 * type=1 -> British English (UK), type=2 -> American English (US).
 */
export function getYoudaoAudioUrl(word: string, accent: AccentType = 'uk'): string {
  const type = accent === 'uk' ? 1 : 2;
  return `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word.trim())}&type=${type}`;
}

/**
 * Build the Baidu TTS URL for sentence or word pronunciation (mainland-direct fallback).
 */
export function getBaiduTtsUrl(
  text: string,
  accent: AccentType = 'uk',
  rate: AudioPlaybackRate = 1,
): string {
  const lan = accent === 'uk' ? 'uk' : 'en';
  const spd = rate === 0.75 ? 3 : 4;
  return `https://fanyi.baidu.com/gettts?lan=${lan}&text=${encodeURIComponent(text.trim())}&spd=${spd}&source=web`;
}

/**
 * Build the Google Translate TTS URL for sentence pronunciation fallback.
 */
export function getGoogleTtsUrl(text: string, accent: AccentType = 'uk'): string {
  const tl = accent === 'uk' ? 'en-GB' : 'en-US';
  return `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(text.trim())}&tl=${tl}&client=tw-ob`;
}

/**
 * Build the YouGlish real-context pronunciation URL for a word.
 */
export function getYouGlishUrl(word: string, accent: AccentType = 'uk'): string {
  const region = accent === 'uk' ? 'uk' : 'us';
  return `https://youglish.com/pronounce/${encodeURIComponent(word.trim())}/english/${region}`;
}

function splitLongTextByWords(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      chunks.push(current);
      current = word;
    }
  }
  if (current) {
    chunks.push(current);
  }
  return chunks;
}

function splitLongSentenceByClauses(sentence: string, maxChars: number): string[] {
  const rawClauses = sentence.match(/[^;,:—]+[;,:—]*/g) ?? [sentence];
  const clauses = rawClauses.map((part) => part.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = '';

  for (const clause of clauses) {
    if (!current) {
      if (clause.length <= maxChars) {
        current = clause;
      } else {
        chunks.push(...splitLongTextByWords(clause, maxChars));
      }
    } else if (current.length + 1 + clause.length <= maxChars) {
      current += ` ${clause}`;
    } else {
      chunks.push(current);
      if (clause.length <= maxChars) {
        current = clause;
      } else {
        chunks.push(...splitLongTextByWords(clause, maxChars));
        current = '';
      }
    }
  }
  if (current) {
    chunks.push(current);
  }
  return chunks;
}

/**
 * Split English text into TTS-friendly chunks (default <= 140 chars).
 * 1) Normalize whitespace.
 * 2) Prefer splitting on sentence-ending punctuation [.!?。！？]+ (preserving punctuation).
 * 3) Split sentences still > maxChars on clause delimiters ;,:—.
 * 4) Fall back to word-boundary hard splits for extreme unpunctuated strings.
 */
export function splitTextIntoTtsChunks(
  text: string,
  maxChars: number = DEFAULT_TTS_CHUNK_MAX_CHARS,
): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return [];
  }

  const limit = Math.max(1, Math.floor(maxChars));
  if (normalized.length <= limit) {
    return [normalized];
  }

  const rawSentences = normalized.match(/[^.!?。！？]+[.!?。！？]*/g) ?? [normalized];
  const sentences = rawSentences.map((part) => part.trim()).filter(Boolean);
  const chunks: string[] = [];

  for (const sentence of sentences) {
    if (sentence.length <= limit) {
      chunks.push(sentence);
    } else {
      chunks.push(...splitLongSentenceByClauses(sentence, limit));
    }
  }

  return chunks;
}

/**
 * Stop any active audio playback, blob URL, native TTS, or Web Speech utterance cleanly.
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

  revokeObjectUrl(activeObjectUrl);
  void stopNativeTts();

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

async function playOnlineAudioUrl(
  url: string,
  rate: AudioPlaybackRate,
  timeoutMs: number,
  seq: number,
  onProgress?: (progress: number) => void,
  onEnd?: () => void,
): Promise<boolean> {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') {
    return false;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  if (seq !== playbackSeq) {
    return false;
  }

  let mediaUrl = url;
  let objectUrl: string | null = null;

  if (isCapacitorNativePlatform()) {
    const fetchedBlobUrl = await fetchNativeAudioBlobUrl(url, timeoutMs);
    if (seq !== playbackSeq) {
      revokeObjectUrl(fetchedBlobUrl);
      return false;
    }
    if (!fetchedBlobUrl) {
      return false;
    }
    objectUrl = fetchedBlobUrl;
    activeObjectUrl = fetchedBlobUrl;
    mediaUrl = fetchedBlobUrl;
  }

  return new Promise<boolean>((resolve) => {
    if (seq !== playbackSeq) {
      revokeObjectUrl(objectUrl);
      resolve(false);
      return;
    }

    const audio = new Audio(mediaUrl);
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
      revokeObjectUrl(objectUrl);
      objectUrl = null;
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

function playWebSpeechUtterance(
  text: string,
  accent: AccentType,
  rate: AudioPlaybackRate,
  normalSpeechRate: number,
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
      utterance.rate = rate === 0.75 ? 0.75 : normalSpeechRate;

      const voices = typeof synth.getVoices === 'function' ? synth.getVoices() : [];
      const preferredVoice = pickPreferredVoice(voices, targetLang);
      if (preferredVoice) {
        utterance.voice = preferredVoice;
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
 * Play English word pronunciation with 4-tier failover:
 * 1) Youdao word audio -> 2) Baidu TTS -> 3) Capacitor Native TTS -> 4) Web Speech API.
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
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

  if (!options.preferSpeech && isOnline) {
    // Tier 1: Youdao word pronunciation
    const youdaoOk = await playOnlineAudioUrl(
      getYoudaoAudioUrl(cleanWord, accent),
      rate,
      timeoutMs,
      seq,
      undefined,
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
    if (youdaoOk) {
      return {
        ok: true,
        source: 'online',
        accent,
        word: cleanWord,
      };
    }

    // Tier 2: Google TTS (high-quality 64kbps/24kHz; skipped during cooldown)
    if (isGoogleTtsAvailable()) {
      const googleOk = await playOnlineAudioUrl(
        getGoogleTtsUrl(cleanWord, accent),
        rate,
        Math.min(timeoutMs, DEFAULT_GOOGLE_SENTENCE_TIMEOUT_MS),
        seq,
        undefined,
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
      if (googleOk) {
        return {
          ok: true,
          source: 'online',
          accent,
          word: cleanWord,
        };
      }
      markGoogleTtsCooldown();
    }

    // Tier 3: Baidu TTS (mainland-direct fallback)
    const baiduOk = await playOnlineAudioUrl(
      getBaiduTtsUrl(cleanWord, accent, rate),
      rate,
      timeoutMs,
      seq,
      undefined,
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
    if (baiduOk) {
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

  // Tier 3: Capacitor Native TTS (native platforms only)
  if (isCapacitorNativePlatform()) {
    const nativeOk = await speakNativeTts(cleanWord, {
      accent,
      rate,
      isStillActive: () => seq === playbackSeq,
      onEnd: options.onEnd,
    });
    if (seq !== playbackSeq) {
      return {
        ok: false,
        source: 'unavailable',
        accent,
        word: cleanWord,
        error: '播放已被新请求取代',
      };
    }
    if (nativeOk) {
      return {
        ok: true,
        source: 'speech',
        accent,
        word: cleanWord,
      };
    }
  }

  // Tier 4: Web Speech Synthesis
  const speechOk = await playWebSpeechUtterance(
    cleanWord,
    accent,
    rate,
    0.95,
    speechTimeoutMs,
    seq,
    undefined,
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

async function playSentenceChunk(
  chunkText: string,
  accent: AccentType,
  rate: AudioPlaybackRate,
  timeoutMs: number,
  speechTimeoutMs: number,
  preferSpeech: boolean,
  isOnline: boolean,
  seq: number,
  onChunkProgress?: (ratio: number) => void,
  onChunkEnd?: () => void,
): Promise<AudioPlaybackSource> {
  if (!preferSpeech && isOnline) {
    // Tier 1: Google TTS (64kbps/24kHz neural quality; circuit-broken for 60s on failure)
    if (isGoogleTtsAvailable()) {
      const googleOk = await playOnlineAudioUrl(
        getGoogleTtsUrl(chunkText, accent),
        rate,
        Math.min(timeoutMs, DEFAULT_GOOGLE_SENTENCE_TIMEOUT_MS),
        seq,
        onChunkProgress,
        onChunkEnd,
      );
      if (seq !== playbackSeq) return 'unavailable';
      if (googleOk) return 'online';
      markGoogleTtsCooldown();
    }

    // Tier 2: Baidu TTS (mainland-direct fallback)
    const baiduOk = await playOnlineAudioUrl(
      getBaiduTtsUrl(chunkText, accent, rate),
      rate,
      timeoutMs,
      seq,
      onChunkProgress,
      onChunkEnd,
    );
    if (seq !== playbackSeq) return 'unavailable';
    if (baiduOk) return 'online';
  }

  if (seq !== playbackSeq) return 'unavailable';

  // Tier 3: Capacitor Native TTS (native platforms only)
  if (isCapacitorNativePlatform()) {
    const nativeOk = await speakNativeTts(chunkText, {
      accent,
      rate,
      isStillActive: () => seq === playbackSeq,
      onEnd: () => {
        if (seq !== playbackSeq) return;
        onChunkProgress?.(1);
        onChunkEnd?.();
      },
    });
    if (seq !== playbackSeq) return 'unavailable';
    if (nativeOk) return 'speech';
  }

  // Tier 4: Web Speech API
  const speechOk = await playWebSpeechUtterance(
    chunkText,
    accent,
    rate,
    0.96,
    speechTimeoutMs,
    seq,
    onChunkProgress,
    onChunkEnd,
  );
  if (seq !== playbackSeq) return 'unavailable';
  if (speechOk) return 'speech';

  return 'unavailable';
}

/**
 * Play English sentence or paragraph narration using chunked sequential playback
 * and 4-tier failover per chunk:
 * 1) Baidu TTS -> 2) Google TTS -> 3) Capacitor Native TTS -> 4) Web Speech API.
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

  const chunks = splitTextIntoTtsChunks(cleanText, DEFAULT_TTS_CHUNK_MAX_CHARS);
  if (chunks.length === 0) {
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
  const preferSpeech = Boolean(options.preferSpeech);
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;

  const startChunk = async (chunkIndex: number): Promise<AudioPlaybackSource> => {
    if (seq !== playbackSeq) {
      return 'unavailable';
    }

    const chunkText = chunks[chunkIndex]!;
    let advanced = false;

    const onChunkProgress = options.onProgress
      ? (ratio: number) => {
          if (seq !== playbackSeq) return;
          const clamped = Math.min(1, Math.max(0, ratio));
          // Emit final 1.0 exactly once when the last chunk finishes.
          if (clamped >= 1 && chunkIndex === chunks.length - 1) return;
          options.onProgress!((chunkIndex + clamped) / chunks.length);
        }
      : undefined;

    const advance = () => {
      if (advanced || seq !== playbackSeq) return;
      advanced = true;
      const nextIndex = chunkIndex + 1;
      if (nextIndex >= chunks.length) {
        options.onProgress?.(1);
        options.onEnd?.();
        return;
      }
      void startChunk(nextIndex);
    };

    const source = await playSentenceChunk(
      chunkText,
      accent,
      rate,
      timeoutMs,
      speechTimeoutMs,
      preferSpeech,
      isOnline,
      seq,
      onChunkProgress,
      advance,
    );

    // If a subsequent chunk fails all 4 tiers during multi-chunk narration,
    // advance so narration does not stall silently.
    if (source === 'unavailable' && chunkIndex > 0 && seq === playbackSeq) {
      advance();
    }

    return source;
  };

  const firstSource = await startChunk(0);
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

  if (firstSource !== 'unavailable') {
    return {
      ok: true,
      source: firstSource,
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
