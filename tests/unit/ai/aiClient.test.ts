import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AiClientError,
  callAiJson,
  extractJsonFromText,
  testAiConnection,
} from '../../../src/core/aiClient';
import type { AiProviderConfig } from '../../../src/types';

const OPENAI_CONFIG: AiProviderConfig = {
  provider: 'openai_compatible',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-test-token-1234',
  model: 'gpt-4o-mini',
  timeoutMs: 5000,
};

const GEMINI_CONFIG: AiProviderConfig = {
  provider: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  apiKey: 'gemini-test-key',
  model: 'gemini-2.0-flash',
  timeoutMs: 5000,
};

const OLLAMA_CONFIG: AiProviderConfig = {
  provider: 'ollama',
  baseUrl: 'http://localhost:11434',
  apiKey: '',
  model: 'qwen2.5:7b',
  timeoutMs: 5000,
};

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('extractJsonFromText', () => {
  it('parses raw JSON directly', () => {
    expect(extractJsonFromText('{"word":"alleviate","ok":true}')).toEqual({
      word: 'alleviate',
      ok: true,
    });
  });

  it('extracts JSON wrapped in markdown ```json fences', () => {
    const raw = 'Here is the result:\n```json\n{"word": "curb", "items": [1, 2]}\n```\nDone.';
    expect(extractJsonFromText(raw)).toEqual({ word: 'curb', items: [1, 2] });
  });

  it('extracts balanced JSON object from surrounding prose with braces inside strings', () => {
    const raw = 'Sure! {"note": "use {vt.} carefully", "valid": true} Hope this helps.';
    expect(extractJsonFromText(raw)).toEqual({
      note: 'use {vt.} carefully',
      valid: true,
    });
  });

  it('throws INVALID_JSON on empty or non-JSON text', () => {
    expect(() => extractJsonFromText('')).toThrowError(AiClientError);
    try {
      extractJsonFromText('Not valid json at all');
    } catch (err) {
      expect(err).toBeInstanceOf(AiClientError);
      expect((err as AiClientError).code).toBe('INVALID_JSON');
      expect((err as AiClientError).hint.length).toBeGreaterThan(0);
    }
  });
});

describe('callAiJson - provider happy paths', () => {
  it('calls OpenAI-compatible endpoint with bearer auth and json_object format', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        choices: [
          {
            message: {
              content: '{"word":"alleviate","score":8}',
            },
          },
        ],
      }),
    );

    const result = await callAiJson(
      OPENAI_CONFIG,
      'system prompt',
      'user prompt',
      (raw) => raw as { word: string; score: number },
    );

    expect(result).toEqual({ word: 'alleviate', score: 8 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer sk-test-token-1234');
    const parsedBody = JSON.parse(String(init?.body));
    expect(parsedBody.response_format).toEqual({ type: 'json_object' });
  });

  it('retries OpenAI-compatible request without response_format if provider returns 400 rejecting it', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        mockJsonResponse({ error: { message: 'response_format json_object is not supported' } }, 400),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          choices: [{ message: { content: '```json\n{"ok":true}\n```' } }],
        }),
      );

    const result = await callAiJson(
      OPENAI_CONFIG,
      'sys',
      'usr',
      (raw) => raw as { ok: boolean },
    );

    expect(result).toEqual({ ok: true });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(String(fetchSpy.mock.calls[1]![1]?.body));
    expect(secondBody.response_format).toBeUndefined();
  });

  it('calls Google Gemini REST endpoint with x-goog-api-key header (never ?key= in URL) and responseMimeType application/json', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        candidates: [
          {
            content: {
              parts: [{ text: '{"word":"mitigate","band":"8.0"}' }],
            },
          },
        ],
      }),
    );

    const result = await callAiJson(
      GEMINI_CONFIG,
      'sys',
      'usr',
      (raw) => raw as { word: string; band: string },
    );

    expect(result).toEqual({ word: 'mitigate', band: '8.0' });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent',
    );
    expect(String(url)).not.toContain('?key=');
    expect(String(url)).not.toContain('gemini-test-key');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('gemini-test-key');
    const parsedBody = JSON.parse(String(init?.body));
    expect(parsedBody.generationConfig.responseMimeType).toBe('application/json');
  });

  it('keeps explicit :generateContent Gemini baseUrl free of ?key= and sends x-goog-api-key header', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        candidates: [
          {
            content: {
              parts: [{ text: '{"ok":true}' }],
            },
          },
        ],
      }),
    );

    const directUrl =
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent';
    const result = await callAiJson(
      { ...GEMINI_CONFIG, baseUrl: directUrl },
      'sys',
      'usr',
      (raw) => raw as { ok: boolean },
    );

    expect(result).toEqual({ ok: true });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe(directUrl);
    expect(String(url)).not.toContain('?key=');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('gemini-test-key');
  });

  it('calls local Ollama /api/chat without requiring an API key', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        message: {
          content: '{"word":"resilient","local":true}',
        },
      }),
    );

    const result = await callAiJson(
      OLLAMA_CONFIG,
      'sys',
      'usr',
      (raw) => raw as { word: string; local: boolean },
    );

    expect(result).toEqual({ word: 'resilient', local: true });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('http://localhost:11434/api/chat');
    expect((init?.headers as Record<string, string>).Authorization).toBeUndefined();
  });

  it('supports Ollama OpenAI-compatible /v1 endpoint without API key', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        choices: [{ message: { content: '{"ok":true}' } }],
      }),
    );

    const result = await callAiJson(
      { ...OLLAMA_CONFIG, baseUrl: 'http://localhost:11434/v1' },
      'sys',
      'usr',
      (raw) => raw as { ok: boolean },
    );

    expect(result).toEqual({ ok: true });
    expect(fetchSpy.mock.calls[0]![0]).toBe('http://localhost:11434/v1/chat/completions');
  });

  it('testAiConnection returns latency and model metadata on success', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        choices: [{ message: { content: '{"ok":true,"message":"pong"}' } }],
      }),
    );

    const res = await testAiConnection(OPENAI_CONFIG);
    expect(res.ok).toBe(true);
    expect(res.model).toBe('gpt-4o-mini');
    expect(res.latencyMs).toBeGreaterThanOrEqual(1);
    expect(res.message).toContain('连接成功');
  });
});

describe('callAiJson - negative error paths', () => {
  it('throws MISSING_CONFIG when API key is missing for non-Ollama providers', async () => {
    await expect(
      callAiJson({ ...OPENAI_CONFIG, apiKey: '' }, 's', 'u', (r) => r),
    ).rejects.toMatchObject({ code: 'MISSING_CONFIG' });
  });

  it('throws MISSING_CONFIG when baseUrl is invalid', async () => {
    await expect(
      callAiJson({ ...OPENAI_CONFIG, baseUrl: 'not-a-url' }, 's', 'u', (r) => r),
    ).rejects.toMatchObject({ code: 'MISSING_CONFIG' });
  });

  it('throws AUTH_ERROR on HTTP 401 with status and Chinese hint', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({ error: { message: 'Incorrect API key provided' } }, 401),
    );

    await expect(callAiJson(OPENAI_CONFIG, 's', 'u', (r) => r)).rejects.toMatchObject({
      code: 'AUTH_ERROR',
      status: 401,
    });
  });

  it('throws RATE_LIMIT on HTTP 429', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({ error: { message: 'Rate limit exceeded' } }, 429),
    );

    await expect(callAiJson(OPENAI_CONFIG, 's', 'u', (r) => r)).rejects.toMatchObject({
      code: 'RATE_LIMIT',
      status: 429,
    });
  });

  it('throws HTTP_ERROR on HTTP 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Internal Server Error', { status: 500 }),
    );

    await expect(callAiJson(OPENAI_CONFIG, 's', 'u', (r) => r)).rejects.toMatchObject({
      code: 'HTTP_ERROR',
      status: 500,
    });
  });

  it('throws NETWORK_OR_CORS when fetch rejects with network error', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(callAiJson(OPENAI_CONFIG, 's', 'u', (r) => r)).rejects.toMatchObject({
      code: 'NETWORK_OR_CORS',
    });
  });

  it('throws TIMEOUT when request exceeds configured timeoutMs', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          });
        }),
    );

    await expect(
      callAiJson({ ...OPENAI_CONFIG, timeoutMs: 25 }, 's', 'u', (r) => r),
    ).rejects.toMatchObject({
      code: 'TIMEOUT',
    });
  });

  it('throws INVALID_JSON when model outputs malformed JSON', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        choices: [{ message: { content: 'Sorry, I cannot return JSON right now.' } }],
      }),
    );

    await expect(callAiJson(OPENAI_CONFIG, 's', 'u', (r) => r)).rejects.toMatchObject({
      code: 'INVALID_JSON',
    });
  });

  it('throws SCHEMA_MISMATCH when validator rejects parsed JSON', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        choices: [{ message: { content: '{"unexpected": 123}' } }],
      }),
    );

    await expect(
      callAiJson(OPENAI_CONFIG, 's', 'u', () => {
        throw new Error('missing required fields');
      }),
    ).rejects.toMatchObject({
      code: 'SCHEMA_MISMATCH',
    });
  });
});
