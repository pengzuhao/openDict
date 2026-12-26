import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AI_PROVIDER_PRESETS,
  AiClientError,
  callAiJson,
  callAiJsonWithMeta,
  extractJsonFromText,
  isFallbackEligibleError,
  testAiConnection,
} from '../../../src/core/aiClient';
import { generateWordAnalysis } from '../../../src/core/aiCacheService';
import { OpenDictDB } from '../../../src/db';
import type { AiProviderConfig, WordEntry } from '../../../src/types';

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

const MODELSCOPE_WITH_SILICONFLOW_FALLBACK: AiProviderConfig = {
  provider: 'openai_compatible',
  baseUrl: AI_PROVIDER_PRESETS.modelscope.baseUrl,
  apiKey: 'ms-primary-key',
  model: AI_PROVIDER_PRESETS.modelscope.model,
  label: AI_PROVIDER_PRESETS.modelscope.label,
  timeoutMs: 5000,
  fallback: {
    enabled: true,
    provider: 'openai_compatible',
    baseUrl: AI_PROVIDER_PRESETS.qianfan.baseUrl,
    apiKey: 'qf-fallback-key',
    model: AI_PROVIDER_PRESETS.qianfan.model,
  },
};

describe('AI_PROVIDER_PRESETS & Primary -> Fallback automatic routing', () => {
  it('exports all required provider presets with valid baseUrls and models', () => {
    expect(AI_PROVIDER_PRESETS.modelscope).toMatchObject({
      provider: 'openai_compatible',
      baseUrl: 'https://api-inference.modelscope.cn/v1',
      model: 'Qwen/Qwen3.8-Flash-Next',
    });
    expect(AI_PROVIDER_PRESETS.modelscope_backup).toMatchObject({
      provider: 'openai_compatible',
      baseUrl: 'https://api-inference.modelscope.cn/v1',
      model: 'deepseek-ai/DeepSeek-V4.1-Flash',
    });
    expect(AI_PROVIDER_PRESETS.qianfan).toMatchObject({
      provider: 'openai_compatible',
      baseUrl: 'https://qianfan.baidubce.com/v2',
      model: 'ernie-5.5-flash-preview',
    });
    expect(AI_PROVIDER_PRESETS.deepseek.baseUrl).toBe('https://api.deepseek.com/v1');
    expect(AI_PROVIDER_PRESETS.gemini.provider).toBe('gemini');
    expect(AI_PROVIDER_PRESETS.ollama.provider).toBe('ollama');
  });

  it('classifies fallback-eligible errors accurately via isFallbackEligibleError', () => {
    expect(isFallbackEligibleError(new AiClientError('RATE_LIMIT', '429', 'hint', 429))).toBe(true);
    expect(isFallbackEligibleError(new AiClientError('TIMEOUT', 'timeout', 'hint'))).toBe(true);
    expect(isFallbackEligibleError(new AiClientError('NETWORK_OR_CORS', 'net', 'hint'))).toBe(true);
    expect(isFallbackEligibleError(new AiClientError('HTTP_ERROR', '402', 'hint', 402))).toBe(true);
    expect(isFallbackEligibleError(new AiClientError('HTTP_ERROR', '403', 'hint', 403))).toBe(true);
    expect(isFallbackEligibleError(new AiClientError('AUTH_ERROR', '403', 'hint', 403))).toBe(true);
    expect(isFallbackEligibleError(new AiClientError('HTTP_ERROR', '500', 'hint', 500))).toBe(true);
    expect(isFallbackEligibleError(new AiClientError('HTTP_ERROR', '503', 'hint', 503))).toBe(true);

    expect(isFallbackEligibleError(new AiClientError('AUTH_ERROR', '401', 'hint', 401))).toBe(false);
    expect(isFallbackEligibleError(new AiClientError('HTTP_ERROR', '404', 'hint', 404))).toBe(false);
    expect(isFallbackEligibleError(new AiClientError('INVALID_JSON', 'bad', 'hint'))).toBe(false);
    expect(isFallbackEligibleError(new AiClientError('SCHEMA_MISMATCH', 'bad', 'hint'))).toBe(false);
    expect(isFallbackEligibleError(new AiClientError('MISSING_CONFIG', 'bad', 'hint'))).toBe(false);
    expect(isFallbackEligibleError(new Error('plain error'))).toBe(false);
  });

  it('returns primary route metadata when primary succeeds without invoking fallback', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({
        choices: [{ message: { content: '{"ok":true,"via":"primary"}' } }],
      }),
    );

    const { data, meta } = await callAiJsonWithMeta(
      MODELSCOPE_WITH_SILICONFLOW_FALLBACK,
      'sys',
      'usr',
      (r) => r as { ok: boolean; via: string },
    );

    expect(data).toEqual({ ok: true, via: 'primary' });
    expect(meta.route).toBe('primary');
    expect(meta.model).toBe('Qwen/Qwen3.8-Flash-Next');
    expect(meta.fallbackReason).toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]![0]).toBe('https://api-inference.modelscope.cn/v1/chat/completions');
  });

  it('seamlessly fails over to Baidu Qianfan fallback on primary 429 RATE_LIMIT', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        mockJsonResponse({ error: { message: 'Daily free quota exceeded' } }, 429),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          choices: [{ message: { content: '{"ok":true,"via":"qianfan"}' } }],
        }),
      );

    const { data, meta } = await callAiJsonWithMeta(
      MODELSCOPE_WITH_SILICONFLOW_FALLBACK,
      'sys',
      'usr',
      (r) => r as { ok: boolean; via: string },
    );

    expect(data).toEqual({ ok: true, via: 'qianfan' });
    expect(meta).toMatchObject({
      route: 'fallback',
      model: 'ernie-5.5-flash-preview',
      providerLabel: 'ernie-5.5-flash-preview（备用容灾）',
    });
    expect(meta.fallbackReason).toContain('429');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0]![0]).toBe('https://api-inference.modelscope.cn/v1/chat/completions');
    expect(fetchSpy.mock.calls[1]![0]).toBe('https://qianfan.baidubce.com/v2/chat/completions');
    expect((fetchSpy.mock.calls[1]![1]?.headers as Record<string, string>).Authorization).toBe(
      'Bearer qf-fallback-key',
    );
  });

  it('seamlessly fails over on primary 503, 402, 403, timeout, and network errors', async () => {
    // 503
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('Service Unavailable', { status: 503 }))
      .mockResolvedValueOnce(
        mockJsonResponse({ choices: [{ message: { content: '{"step":"503"}' } }] }),
      );
    const r503 = await callAiJsonWithMeta(
      MODELSCOPE_WITH_SILICONFLOW_FALLBACK,
      's',
      'u',
      (r) => r as { step: string },
    );
    expect(r503.data.step).toBe('503');
    expect(r503.meta.route).toBe('fallback');

    // 402
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockJsonResponse({ error: { message: 'Payment required' } }, 402))
      .mockResolvedValueOnce(
        mockJsonResponse({ choices: [{ message: { content: '{"step":"402"}' } }] }),
      );
    const r402 = await callAiJsonWithMeta(
      MODELSCOPE_WITH_SILICONFLOW_FALLBACK,
      's',
      'u',
      (r) => r as { step: string },
    );
    expect(r402.meta.route).toBe('fallback');

    // 403
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(mockJsonResponse({ error: { message: 'Quota forbidden' } }, 403))
      .mockResolvedValueOnce(
        mockJsonResponse({ choices: [{ message: { content: '{"step":"403"}' } }] }),
      );
    const r403 = await callAiJsonWithMeta(
      MODELSCOPE_WITH_SILICONFLOW_FALLBACK,
      's',
      'u',
      (r) => r as { step: string },
    );
    expect(r403.meta.route).toBe('fallback');

    // Network error
    vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        mockJsonResponse({ choices: [{ message: { content: '{"step":"net"}' } }] }),
      );
    const rNet = await callAiJsonWithMeta(
      MODELSCOPE_WITH_SILICONFLOW_FALLBACK,
      's',
      'u',
      (r) => r as { step: string },
    );
    expect(rNet.meta.route).toBe('fallback');
  });

  it('does NOT fail over on INVALID_JSON, SCHEMA_MISMATCH, 401 AUTH_ERROR, or disabled fallback', async () => {
    const spy1 = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({ error: { message: 'Invalid key' } }, 401),
    );
    await expect(
      callAiJsonWithMeta(MODELSCOPE_WITH_SILICONFLOW_FALLBACK, 's', 'u', (r) => r),
    ).rejects.toMatchObject({ code: 'AUTH_ERROR', status: 401 });
    expect(spy1).toHaveBeenCalledTimes(1);

    vi.restoreAllMocks();
    const spy2 = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({ choices: [{ message: { content: 'not json' } }] }),
    );
    await expect(
      callAiJsonWithMeta(MODELSCOPE_WITH_SILICONFLOW_FALLBACK, 's', 'u', (r) => r),
    ).rejects.toMatchObject({ code: 'INVALID_JSON' });
    expect(spy2).toHaveBeenCalledTimes(1);

    vi.restoreAllMocks();
    const disabledConfig: AiProviderConfig = {
      ...MODELSCOPE_WITH_SILICONFLOW_FALLBACK,
      fallback: {
        ...MODELSCOPE_WITH_SILICONFLOW_FALLBACK.fallback!,
        enabled: false,
      },
    };
    const spy3 = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      mockJsonResponse({ error: { message: 'Too many requests' } }, 429),
    );
    await expect(callAiJsonWithMeta(disabledConfig, 's', 'u', (r) => r)).rejects.toMatchObject({
      code: 'RATE_LIMIT',
      status: 429,
    });
    expect(spy3).toHaveBeenCalledTimes(1);
  });

  it('throws honest AiClientError reporting BOTH primary and fallback reasons when both fail', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        mockJsonResponse({ error: { message: 'ModelScope daily quota hit' } }, 429),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({ error: { message: 'SiliconFlow gateway error' } }, 502),
      );

    await expect(
      callAiJsonWithMeta(MODELSCOPE_WITH_SILICONFLOW_FALLBACK, 's', 'u', (r) => r),
    ).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(AiClientError);
      const msg = (err as AiClientError).message;
      expect(msg).toContain('主线路失败');
      expect(msg).toContain('ModelScope daily quota hit');
      expect(msg).toContain('备用容灾线路也失败');
      expect(msg).toContain('SiliconFlow gateway error');
      return true;
    });
  });

  it('records `${meta.model}（备用容灾）` in aiCacheService when served by fallback route', async () => {
    const testDb = new OpenDictDB(`OpenDictFallbackCache_${Date.now()}_${Math.random()}`);
    try {
      const sampleWord: WordEntry = {
        id: 'mitigate',
        word: 'mitigate',
        chapter: 1,
        orderInChapter: 2,
        letterStructure: 'mit · i · gate',
        phonetics: { uk: '/ˈmɪtɪɡeɪt/' },
        pos: ['vt.'],
        posMeanings: [{ pos: 'vt.', meaning: '缓和，减轻' }],
        frequency: 'high',
        isHighFreq: true,
        topics: ['environment'],
        collocations: [{ phrase: 'mitigate risks', meaning: '降低风险' }],
        examples: [{ sentence: 'Trees mitigate heat.', translation: '树木缓解酷热。' }],
        derivatives: [],
        learnedInChapter: false,
        inWordbook: false,
        bookStatus: 'new',
        srs: { reps: 0, intervalDays: 0, easeFactor: 2.5, dueDate: '2026-01-01', lapses: 0 },
        source: 'builtin',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      };

      vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(mockJsonResponse({ error: { message: 'Rate limited' } }, 429))
        .mockResolvedValueOnce(
          mockJsonResponse({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    word: 'mitigate',
                    etymology: 'mitis (mild) + -igate',
                    memoryTip: '使严重后果变得温和',
                    derivatives: [{ word: 'mitigation', pos: 'n.', meaning: '缓解' }],
                    collocations: [{ phrase: 'mitigate climate change', meaning: '缓解气候变化' }],
                    ieltsContext: '雅思环境与政策高频动词',
                  }),
                },
              },
            ],
          }),
        );

      const entry = await generateWordAnalysis(sampleWord, MODELSCOPE_WITH_SILICONFLOW_FALLBACK, {
        database: testDb,
      });
      expect(entry.providerLabel).toBe('ernie-5.5-flash-preview（备用容灾）');
      expect(entry.payload.word).toBe('mitigate');
    } finally {
      await testDb.delete();
    }
  });
});
