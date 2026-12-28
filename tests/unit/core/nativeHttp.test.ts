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

import { HttpAbortedError, HttpTimeoutError, httpFetch } from '../../../src/core/nativeHttp';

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
});
