import type { AccentType } from '../types';
import { CapacitorHttp } from '@capacitor/core';
import { isCapacitorNativePlatform } from './pwa';

const DEFAULT_NATIVE_AUDIO_TIMEOUT_MS = 4000;
const MIN_VALID_AUDIO_BYTES = 512;
const NATIVE_TTS_START_WINDOW_MS = 250;

export interface NativeTtsSpeakOptions {
  accent: AccentType;
  rate: 0.75 | 1;
  onEnd?: () => void;
  isStillActive: () => boolean;
}

function decodeBase64ToBytes(raw: string): Uint8Array {
  const commaIdx = raw.indexOf(',');
  const withoutPrefix =
    raw.startsWith('data:') && commaIdx !== -1 ? raw.slice(commaIdx + 1) : raw;
  const cleaned = withoutPrefix.replace(/\s+/g, '');
  const binary = globalThis.atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toAudioBytes(data: unknown): Uint8Array | null {
  if (typeof data === 'string') {
    if (!data.trim()) return null;
    return decodeBase64ToBytes(data);
  }
  if (data instanceof Uint8Array) {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  return null;
}

/**
 * Fetch remote TTS audio bytes via CapacitorHttp (omitting Referer headers that
 * Baidu/Google TTS reject) and wrap them in a playable blob: URL on native platforms.
 */
export async function fetchNativeAudioBlobUrl(
  url: string,
  timeoutMs: number = DEFAULT_NATIVE_AUDIO_TIMEOUT_MS,
): Promise<string | null> {
  if (!isCapacitorNativePlatform()) {
    return null;
  }
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }

  try {
    const response = await CapacitorHttp.get({
      url,
      responseType: 'blob',
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      headers: {
        'User-Agent': 'Mozilla/5.0',
      },
    });

    const status = typeof response?.status === 'number' ? response.status : 0;
    if (status < 200 || status >= 300) {
      return null;
    }

    const bytes = toAudioBytes(response.data);
    if (!bytes || bytes.length <= MIN_VALID_AUDIO_BYTES) {
      return null;
    }

    const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/mpeg' });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

/**
 * Speak text using @capacitor-community/text-to-speech on native platforms.
 * Because TextToSpeech.speak() resolves only when speech finishes, we use a
 * 250ms startup detection window: rejecting within 250ms returns false so the
 * caller can fall back to Web Speech; otherwise we resolve true and invoke
 * onEnd once when speak() eventually resolves while isStillActive() is true.
 */
export async function speakNativeTts(
  text: string,
  options: NativeTtsSpeakOptions,
): Promise<boolean> {
  if (!isCapacitorNativePlatform()) {
    return false;
  }

  const cleanText = text.trim();
  if (!cleanText || !options.isStillActive()) {
    return false;
  }

  try {
    const { TextToSpeech } = await import('@capacitor-community/text-to-speech');
    if (!options.isStillActive()) {
      return false;
    }

    const speakPromise = TextToSpeech.speak({
      text: cleanText,
      lang: options.accent === 'uk' ? 'en-GB' : 'en-US',
      rate: options.rate === 0.75 ? 0.75 : 1.0,
      pitch: 1.0,
      volume: 1.0,
      category: 'playback',
    });

    return await new Promise<boolean>((resolve) => {
      let settled = false;
      let endFired = false;

      const finishStart = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(startTimer);
        resolve(ok);
      };

      const fireEndOnce = () => {
        if (endFired) return;
        endFired = true;
        if (options.isStillActive()) {
          options.onEnd?.();
        }
      };

      const startTimer = setTimeout(() => {
        finishStart(options.isStillActive());
      }, NATIVE_TTS_START_WINDOW_MS);

      speakPromise.then(
        () => {
          const active = options.isStillActive();
          finishStart(active);
          if (active) {
            fireEndOnce();
          }
        },
        () => {
          if (!settled) {
            finishStart(false);
          }
        },
      );
    });
  } catch {
    return false;
  }
}

/**
 * Stop any active Capacitor native TextToSpeech playback safely.
 */
export async function stopNativeTts(): Promise<void> {
  if (!isCapacitorNativePlatform()) {
    return;
  }

  try {
    const { TextToSpeech } = await import('@capacitor-community/text-to-speech');
    await TextToSpeech.stop().catch(() => {});
  } catch {
    // Ignore native stop errors or unavailable plugin environments
  }
}
