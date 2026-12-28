import { Capacitor, CapacitorHttp, type HttpOptions } from '@capacitor/core';

export interface NativeHttpOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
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
 * Execute an HTTP request that automatically uses Capacitor's native HTTP stack
 * on Android/iOS (bypassing WebView CORS & mixed-content restrictions) and falls
 * back to standard browser `fetch` on Web/PWA/tests.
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
  } = options;

  if (signal?.aborted) {
    throw new HttpAbortedError();
  }

  // Use native CapacitorHttp on Android/iOS unless a custom fetchImpl was injected (tests)
  if (!fetchImpl && isCapacitorNativeRuntime()) {
    const cleanHeaders = normalizeHeaders(headers);
    const contentTypeKey = Object.keys(cleanHeaders).find(
      (k) => k.toLowerCase() === 'content-type',
    );
    const contentType = contentTypeKey ? cleanHeaders[contentTypeKey].toLowerCase() : '';

    let nativeData: unknown = body;
    if (typeof body === 'string' && contentType.includes('application/json')) {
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
      responseType: 'text',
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

  // Standard Web / PWA / Test fetch path with timeout & external AbortSignal
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = (): void => {
    controller.abort();
  };

  if (signal) {
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const activeFetch = fetchImpl ?? fetch;
    return await activeFetch(url, {
      method,
      headers,
      body,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new HttpTimeoutError();
    }
    if (signal?.aborted) {
      throw new HttpAbortedError();
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
