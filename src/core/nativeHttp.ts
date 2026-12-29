import { Capacitor, CapacitorHttp, type HttpOptions } from '@capacitor/core';

export interface NativeHttpOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /**
   * When true, preserve exact raw response bytes (e.g. SHA-256 verified JSON shards).
   * On Capacitor native remote URLs, tries WebView `fetch` first and falls back to
   * `CapacitorHttp` with `responseType: 'blob'` base64 decoding (never JSON.stringify re-encoding).
   */
  rawBytes?: boolean;
}

export class HttpTimeoutError extends Error {
  constructor(message = 'Request timed out') {
    super(message);
    this.name = 'HttpTimeoutError';
  }
}

export class HttpAbortedError extends Error {
  constructor(message = 'Request aborted') {
    super(message);
    this.name = 'HttpAbortedError';
  }
}

function normalizeHeaders(headers?: HeadersInit): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;
  if (headers instanceof Headers) {
    headers.forEach((value, key) => {
      result[key] = value;
    });
    return result;
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      result[key] = value;
    }
    return result;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === 'string') {
      result[key] = value;
    }
  }
  return result;
}

function isCapacitorNativeRuntime(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function isNativeTimeoutMessage(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /timed?\s*out|timeout|SocketTimeoutException/i.test(msg);
}

/**
 * Determine whether a URL should be routed through Java/Swift `CapacitorHttp`.
 * - Relative paths (`./data/packs/...`) MUST stay on WebView `fetch()` to avoid
 *   `MalformedURLException: no protocol` in CapacitorHttp.
 * - Same-origin bundled local assets (`https://localhost`, `capacitor://localhost`, etc.)
 *   MUST also stay on WebView `fetch()`.
 */
export function shouldUseCapacitorNativeHttp(url: string): boolean {
  if (!isCapacitorNativeRuntime()) return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;

  try {
    const parsed = new URL(trimmed);
    const loc = globalThis.location;
    if (loc && loc.origin && loc.origin !== 'null') {
      const localOrigin = loc.origin.toLowerCase();
      const targetOrigin = parsed.origin.toLowerCase();
      if (
        targetOrigin === localOrigin &&
        /^(https?:\/\/localhost(:|$)|capacitor:\/\/|ionic:\/\/)/i.test(localOrigin)
      ) {
        return false;
      }
    }
  } catch {
    return false;
  }

  return true;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const normalized = base64.includes(',') ? base64.slice(base64.indexOf(',') + 1) : base64;
  const cleaned = normalized.replace(/\s+/g, '');
  const binary = globalThis.atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function webFetchWithTimeout(
  url: string,
  options: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  },
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs);

  const onExternalAbort = (): void => {
    controller.abort();
  };

  if (options.signal) {
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const activeFetch = options.fetchImpl ?? fetch;
    return await activeFetch(url, {
      method: options.method,
      headers: options.headers,
      body: options.body,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new HttpTimeoutError();
    }
    if (options.signal?.aborted) {
      throw new HttpAbortedError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Execute an HTTP request that automatically uses Capacitor's native HTTP stack
 * on Android/iOS for remote cross-origin HTTPS endpoints (bypassing WebView CORS
 * & mixed-content restrictions) and keeps relative / bundled local assets on
 * standard WebView `fetch`.
 */
export async function httpFetch(
  url: string,
  options: NativeHttpOptions,
): Promise<Response> {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs,
    signal,
    fetchImpl,
    rawBytes = false,
  } = options;

  if (signal?.aborted) {
    throw new HttpAbortedError();
  }

  const useNative = !fetchImpl && shouldUseCapacitorNativeHttp(url);

  // For byte-exact downloads (e.g. SHA-256 verified shards), try WebView fetch first on native
  // because GitHub Pages supports CORS and delivers unmodified bytes; fall back to CapacitorHttp blob.
  if (useNative && rawBytes && method.toUpperCase() === 'GET' && !body) {
    try {
      const webRes = await webFetchWithTimeout(url, {
        method,
        headers: normalizeHeaders(headers),
        timeoutMs,
        signal,
      });
      return webRes;
    } catch (err) {
      if (err instanceof HttpTimeoutError || err instanceof HttpAbortedError) {
        throw err;
      }
      // CORS / WebView restriction -> fall back to CapacitorHttp blob below
    }
  }

  // Use native CapacitorHttp for remote endpoints on Android/iOS unless a custom fetchImpl was injected (tests)
  if (useNative) {
    const cleanHeaders = normalizeHeaders(headers);
    const contentTypeKey = Object.keys(cleanHeaders).find(
      (k) => k.toLowerCase() === 'content-type',
    );
    const contentType = contentTypeKey ? cleanHeaders[contentTypeKey].toLowerCase() : '';

    let nativeData: unknown = body;
    if (!rawBytes && typeof body === 'string' && contentType.includes('application/json')) {
      try {
        nativeData = JSON.parse(body);
      } catch {
        nativeData = body;
      }
    }

    const httpOpts: HttpOptions = {
      url,
      method: method.toUpperCase(),
      headers: cleanHeaders,
      connectTimeout: Math.min(timeoutMs, 15_000),
      readTimeout: timeoutMs,
      responseType: rawBytes ? 'blob' : 'text',
      ...(nativeData !== undefined ? { data: nativeData } : {}),
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;

    try {
      const nativeRes = await new Promise<Awaited<ReturnType<typeof CapacitorHttp.request>>>(
        (resolve, reject) => {
          timer = setTimeout(() => {
            reject(new HttpTimeoutError());
          }, timeoutMs + 500);

          if (signal) {
            onAbort = () => reject(new HttpAbortedError());
            signal.addEventListener('abort', onAbort, { once: true });
          }

          CapacitorHttp.request(httpOpts).then(resolve, reject);
        },
      );

      const status = typeof nativeRes.status === 'number' ? nativeRes.status : 500;
      const responseHeaders = new Headers();
      if (nativeRes.headers && typeof nativeRes.headers === 'object') {
        for (const [k, v] of Object.entries(nativeRes.headers)) {
          if (k && typeof v === 'string') {
            try {
              responseHeaders.set(k, v);
            } catch {
              // Skip invalid/pseudo headers from native layer
            }
          }
        }
      }

      const nullBodyStatus = status === 204 || status === 205 || status === 304;
      if (rawBytes && !nullBodyStatus) {
        if (nativeRes.data instanceof Uint8Array) {
          return new Response(new Uint8Array(nativeRes.data), { status, headers: responseHeaders });
        }
        if (nativeRes.data instanceof ArrayBuffer) {
          return new Response(nativeRes.data, { status, headers: responseHeaders });
        }
        if (typeof nativeRes.data === 'string' && nativeRes.data.length > 0) {
          const decoded = decodeBase64ToBytes(nativeRes.data);
          return new Response(new Uint8Array(decoded), { status, headers: responseHeaders });
        }
        return new Response(new Uint8Array(0), { status, headers: responseHeaders });
      }

      const textBody =
        typeof nativeRes.data === 'string'
          ? nativeRes.data
          : nativeRes.data === null || nativeRes.data === undefined
            ? ''
            : JSON.stringify(nativeRes.data);

      return new Response(nullBodyStatus ? null : textBody, {
        status,
        headers: responseHeaders,
      });
    } catch (err) {
      if (err instanceof HttpTimeoutError || err instanceof HttpAbortedError) {
        throw err;
      }
      if (isNativeTimeoutMessage(err)) {
        throw new HttpTimeoutError();
      }
      throw err;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }

  // Standard Web / PWA / Test / Relative-asset fetch path
  return webFetchWithTimeout(url, {
    method,
    headers: normalizeHeaders(headers),
    body,
    timeoutMs,
    signal,
    fetchImpl,
  });
}
