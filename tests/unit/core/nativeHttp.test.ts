import { afterEach, describe, expect, it, vi } from 'vitest';

const { isNativePlatformMock, capacitorHttpRequestMock } = vi.hoisted(() => ({
  isNativePlatformMock: vi.fn<() => boolean>(() => false),
  capacitorHttpRequestMock: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: isNativePlatformMock,
  },
  CapacitorHttp: {
    request: capacitorHttpRequestMock,
  },
}));

import {
  HttpAbortedError,
  HttpTimeoutError,
  httpFetch,
  shouldUseCapacitorNativeHttp,
} from '../../../src/core/nativeHttp';

describe('nativeHttp transport', () => {
  afterEach(() => {
    isNativePlatformMock.mockReset();
    isNativePlatformMock.mockReturnValue(false);
    capacitorHttpRequestMock.mockReset();
  });

  it('routes requests through CapacitorHttp on native platforms and converts JSON responses cleanly', async () => {
    isNativePlatformMock.mockReturnValue(true);
    capacitorHttpRequestMock.mockResolvedValue({
      status: 200,
      url: 'https://api-inference.modelscope.cn/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      data: {
        choices: [{ message: { content: '{"ok":true,"message":"pong"}' } }],
      },
    });

    const res = await httpFetch('https://api-inference.modelscope.cn/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-key',
      },
      body: JSON.stringify({ model: 'Qwen/Qwen3.8-Flash-Next', messages: [] }),
      timeoutMs: 5000,
    });

    expect(capacitorHttpRequestMock).toHaveBeenCalledTimes(1);
    const callArg = capacitorHttpRequestMock.mock.calls[0][0];
    expect(callArg.method).toBe('POST');
    expect(callArg.data).toEqual({ model: 'Qwen/Qwen3.8-Flash-Next', messages: [] });
    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    const parsed = (await res.json()) as { choices: Array<{ message: { content: string } }> };
    expect(parsed.choices[0].message.content).toBe('{"ok":true,"message":"pong"}');
  });

  it('falls back to standard fetch on web and surfaces timeout / abort errors explicitly', async () => {
    isNativePlatformMock.mockReturnValue(false);

    const mockFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    await expect(
      httpFetch('https://example.com/slow', {
        method: 'GET',
        timeoutMs: 30,
        fetchImpl: mockFetch as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(HttpTimeoutError);

    const externalController = new AbortController();
    externalController.abort();
    await expect(
      httpFetch('https://example.com/aborted', {
        method: 'GET',
        timeoutMs: 5000,
        signal: externalController.signal,
        fetchImpl: mockFetch as unknown as typeof fetch,
      }),
    ).rejects.toBeInstanceOf(HttpAbortedError);
  });

  it('keeps relative ./data/packs URLs on WebView fetch on native platforms (never CapacitorHttp)', async () => {
    isNativePlatformMock.mockReturnValue(true);
    expect(shouldUseCapacitorNativeHttp('./data/packs/ielts-core/shard-01.json')).toBe(false);
    expect(shouldUseCapacitorNativeHttp('./data/packs/manifest.json')).toBe(false);
    expect(shouldUseCapacitorNativeHttp('/data/packs/manifest.json')).toBe(false);
    expect(
      shouldUseCapacitorNativeHttp('https://pengzuhao.github.io/openDict/data/packs/manifest.json'),
    ).toBe(true);

    const origFetch = globalThis.fetch;
    const webFetchSpy = vi.fn(async () => new Response('{"words":[]}', { status: 200 }));
    globalThis.fetch = webFetchSpy as unknown as typeof fetch;
    try {
      const res = await httpFetch('./data/packs/ielts-core/shard-01.json', {
        timeoutMs: 5000,
        rawBytes: true,
      });
      expect(res.ok).toBe(true);
      expect(capacitorHttpRequestMock).not.toHaveBeenCalled();
      expect(webFetchSpy).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('preserves raw bytes via CapacitorHttp blob base64 fallback when remote rawBytes fetch fails', async () => {
    isNativePlatformMock.mockReturnValue(true);
    const originalText = '{"packId":"ielts-listening-scenarios","words":[]}';
    const originalBytes = new TextEncoder().encode(originalText);
    const b64 = Buffer.from(originalBytes).toString('base64');

    const origFetch = globalThis.fetch;
    const failingWebFetch = vi.fn(async () => {
      throw new TypeError('CORS blocked');
    });
    globalThis.fetch = failingWebFetch as unknown as typeof fetch;
    capacitorHttpRequestMock.mockResolvedValue({
      status: 200,
      url: 'https://pengzuhao.github.io/openDict/data/packs/ielts-listening-scenarios/shard-01.json',
      headers: { 'Content-Type': 'application/json' },
      data: b64,
    });

    try {
      const res = await httpFetch(
        'https://pengzuhao.github.io/openDict/data/packs/ielts-listening-scenarios/shard-01.json',
        { timeoutMs: 5000, rawBytes: true },
      );
      expect(failingWebFetch).toHaveBeenCalledTimes(1);
      expect(capacitorHttpRequestMock).toHaveBeenCalledWith(
        expect.objectContaining({ responseType: 'blob' }),
      );
      const buf = new Uint8Array(await res.arrayBuffer());
      expect(new TextDecoder().decode(buf)).toBe(originalText);
      expect(buf.byteLength).toBe(originalBytes.byteLength);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
