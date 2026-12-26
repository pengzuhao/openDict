import {
  AI_PROVIDER_PRESETS,
  type AiFallbackConfig,
  type AiProviderConfig,
} from '../types';

export { AI_PROVIDER_PRESETS };

export interface AiCallMeta {
  route: 'primary' | 'fallback';
  model: string;
  providerLabel: string;
  fallbackReason?: string;
}

export type AiErrorCode =
  | 'MISSING_CONFIG'
  | 'AUTH_ERROR'
  | 'RATE_LIMIT'
  | 'NETWORK_OR_CORS'
  | 'TIMEOUT'
  | 'HTTP_ERROR'
  | 'INVALID_JSON'
  | 'SCHEMA_MISMATCH'
  | 'LOCKED';

export class AiClientError extends Error {
  readonly code: AiErrorCode;
  readonly status?: number;
  readonly hint: string;

  constructor(code: AiErrorCode, message: string, hint: string, status?: number) {
    super(message);
    this.name = 'AiClientError';
    this.code = code;
    this.hint = hint;
    this.status = status;
  }
}

const DEFAULT_TIMEOUT_MS = 30_000;

export function validateAiConfig(config: AiProviderConfig): void {
  const baseUrl = config.baseUrl?.trim() ?? '';
  const model = config.model?.trim() ?? '';
  const apiKey = config.apiKey?.trim() ?? '';

  if (!baseUrl) {
    throw new AiClientError(
      'MISSING_CONFIG',
      '尚未配置 AI 接口地址（Base URL）',
      '请前往「设置」选择服务商预设或填写合法的 http(s) Base URL。',
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    throw new AiClientError(
      'MISSING_CONFIG',
      'AI 接口地址（Base URL）格式无效',
      '请填写以 http:// 或 https:// 开头的完整接口地址（例如 https://api.openai.com/v1）。',
    );
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new AiClientError(
      'MISSING_CONFIG',
      'AI 接口地址仅支持 http 或 https 协议',
      '请检查 Base URL 是否以 http:// 或 https:// 开头。',
    );
  }

  if (!model) {
    throw new AiClientError(
      'MISSING_CONFIG',
      '尚未配置 AI 模型名称',
      '请前往「设置」填写模型名称（如 gpt-4o-mini、deepseek-chat、gemini-2.0-flash 或 qwen2.5）。',
    );
  }

  if (config.provider !== 'ollama' && !apiKey) {
    throw new AiClientError(
      'MISSING_CONFIG',
      '尚未配置 API Key',
      '请前往「设置」填写对应服务商的 API Key（仅保存在本地浏览器），或切换为本地 Ollama 免密模式。',
    );
  }
}

/**
 * Scan for the first balanced JSON object or array inside arbitrary text,
 * properly respecting string literals and backslash escapes.
 */
function findBalancedJsonSnippet(text: string): string | null {
  for (let start = 0; start < text.length; start++) {
    const ch = text[start];
    if (ch !== '{' && ch !== '[') continue;

    const stack: string[] = [ch === '{' ? '}' : ']'];
    let inString = false;
    let escaped = false;

    for (let i = start + 1; i < text.length; i++) {
      const c = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (c === '\\') {
          escaped = true;
        } else if (c === '"') {
          inString = false;
        }
        continue;
      }

      if (c === '"') {
        inString = true;
      } else if (c === '{') {
        stack.push('}');
      } else if (c === '[') {
        stack.push(']');
      } else if (c === '}' || c === ']') {
        const expected = stack[stack.length - 1];
        if (c !== expected) {
          break;
        }
        stack.pop();
        if (stack.length === 0) {
          return text.slice(start, i + 1);
        }
      }
    }
  }
  return null;
}

/**
 * Extract and parse JSON from raw model output, supporting markdown ```json fences
 * or JSON embedded inside surrounding prose.
 */
export function extractJsonFromText(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new AiClientError(
      'INVALID_JSON',
      'AI 返回了空内容，未能解析出 JSON 数据',
      '请点击「重新生成」重试，或检查当前模型是否正常响应。',
    );
  }

  // 1. Direct JSON parse
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall through to fence / snippet extraction
  }

  // 2. Markdown code fence extraction (```json ... ``` or ``` ... ```)
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null = fenceRegex.exec(trimmed);
  while (match !== null) {
    const candidate = match[1]?.trim();
    if (candidate) {
      try {
        return JSON.parse(candidate);
      } catch {
        // Try next fence or balanced snippet inside this fence
        const nested = findBalancedJsonSnippet(candidate);
        if (nested) {
          try {
            return JSON.parse(nested);
          } catch {
            // Continue searching
          }
        }
      }
    }
    match = fenceRegex.exec(trimmed);
  }

  // 3. Balanced JSON object/array extraction from raw text
  const snippet = findBalancedJsonSnippet(trimmed);
  if (snippet) {
    try {
      return JSON.parse(snippet);
    } catch {
      // Fall through to error
    }
  }

  throw new AiClientError(
    'INVALID_JSON',
    'AI 返回内容不是合法的 JSON 格式',
    '请点击「重新生成」重试，或切换 JSON 输出更稳定的模型（如 gpt-4o-mini、deepseek-chat、gemini-2.0-flash）。',
  );
}

function extractErrorDetailFromBody(bodyText: string): string {
  const trimmed = bodyText.trim();
  if (!trimmed) return '';
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const errObj = parsed.error as Record<string, unknown> | string | undefined;
    if (typeof errObj === 'string') return errObj.slice(0, 160);
    if (errObj && typeof errObj === 'object' && typeof errObj.message === 'string') {
      return errObj.message.slice(0, 160);
    }
    if (typeof parsed.message === 'string') return parsed.message.slice(0, 160);
  } catch {
    // Plain text error body
  }
  return trimmed.slice(0, 160);
}

function mapHttpError(status: number, bodyText: string, provider: AiProviderConfig['provider']): AiClientError {
  const detail = extractErrorDetailFromBody(bodyText);
  const detailSuffix = detail ? `（${detail}）` : '';

  if (status === 401 || status === 403) {
    return new AiClientError(
      'AUTH_ERROR',
      `API Key 鉴权失败（HTTP ${status}）${detailSuffix}`,
      '请前往「设置」检查 API Key 是否填写正确、是否已过期，并确认该 Key 拥有当前模型的调用权限。',
      status,
    );
  }

  if (status === 429) {
    return new AiClientError(
      'RATE_LIMIT',
      `AI 接口触发限流或额度不足（HTTP 429）${detailSuffix}`,
      '请稍等片刻后重试，或检查服务商账户余额、RPM/TPM 速率限制。',
      status,
    );
  }

  if (status === 404) {
    const hint =
      provider === 'ollama'
        ? '请确认本地 Ollama 服务已启动且已拉取对应模型（例如执行 ollama pull qwen2.5）。'
        : '请检查 Base URL 路径与模型名称是否拼写正确。';
    return new AiClientError(
      'HTTP_ERROR',
      `AI 接口地址或模型不存在（HTTP 404）${detailSuffix}`,
      hint,
      status,
    );
  }

  return new AiClientError(
    'HTTP_ERROR',
    `AI 接口返回异常（HTTP ${status}）${detailSuffix}`,
    '请检查服务商状态、Base URL 与模型名称配置是否正确，稍后再试。',
    status,
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = (): void => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      throw new AiClientError(
        'TIMEOUT',
        'AI 请求已取消',
        '本次生成已被主动中止，可随时点击重新生成。',
      );
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err: unknown) {
    if (timedOut) {
      const sec = Math.max(1, Math.round(timeoutMs / 1000));
      throw new AiClientError(
        'TIMEOUT',
        `AI 请求超时（超过 ${sec} 秒未响应）`,
        '请检查网络连接、切换响应更快的模型，或稍后重试。',
      );
    }
    if (externalSignal?.aborted) {
      throw new AiClientError(
        'TIMEOUT',
        'AI 请求已取消',
        '本次生成已被主动中止，可随时点击重新生成。',
      );
    }
    throw new AiClientError(
      'NETWORK_OR_CORS',
      '无法连接到 AI 接口（网络异常或浏览器 CORS 跨域拦截）',
      '请检查网络与接口地址是否正确；若目标接口未开放浏览器 CORS，可改用支持跨域的中转接口或切换本地 Ollama。',
    );
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function readOpenAiText(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const obj = data as Record<string, unknown>;
  const choices = obj.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown> | undefined;
    const message = first?.message as Record<string, unknown> | undefined;
    const content = message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((part) => {
          if (typeof part === 'string') return part;
          if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
            return (part as Record<string, unknown>).text as string;
          }
          return '';
        })
        .join('');
    }
  }
  // Fallback for native Ollama shape if returned
  const directMessage = obj.message as Record<string, unknown> | undefined;
  if (directMessage && typeof directMessage.content === 'string') {
    return directMessage.content;
  }
  if (typeof obj.response === 'string') {
    return obj.response;
  }
  return '';
}

function readGeminiText(data: unknown): string {
  if (!data || typeof data !== 'object') return '';
  const obj = data as Record<string, unknown>;
  const candidates = obj.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return '';
  const first = candidates[0] as Record<string, unknown> | undefined;
  const content = first?.content as Record<string, unknown> | undefined;
  const parts = content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => {
      if (p && typeof p === 'object' && typeof (p as Record<string, unknown>).text === 'string') {
        return (p as Record<string, unknown>).text as string;
      }
      return '';
    })
    .join('');
}

async function requestOpenAiCompatible(
  config: AiProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  const cleanBase = config.baseUrl.trim().replace(/\/+$/, '');
  const endpoint = /\/chat\/completions$/i.test(cleanBase)
    ? cleanBase
    : `${cleanBase}/chat/completions`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.apiKey?.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  const basePayload = {
    model: config.model.trim(),
    temperature: config.temperature ?? 0.4,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };

  let res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        ...basePayload,
        response_format: { type: 'json_object' },
      }),
    },
    timeoutMs,
    signal,
  );

  // Optional fallback if an OpenAI-compatible provider rejects response_format
  if (res.status === 400) {
    const errBody = await res.text();
    if (/response_format|json_object/i.test(errBody)) {
      res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(basePayload),
        },
        timeoutMs,
        signal,
      );
    } else {
      throw mapHttpError(res.status, errBody, config.provider);
    }
  }

  if (!res.ok) {
    const errBody = await res.text();
    throw mapHttpError(res.status, errBody, config.provider);
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new AiClientError(
      'INVALID_JSON',
      'AI 接口返回的 HTTP 响应体不是有效 JSON',
      '请确认 Base URL 指向的是标准 API 接口，而非网页地址。',
    );
  }

  return readOpenAiText(data);
}

async function requestGemini(
  config: AiProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  const cleanBase = config.baseUrl.trim().replace(/\/+$/, '');
  const model = config.model.trim();
  const apiKey = config.apiKey.trim();

  const endpoint = /:generateContent$/i.test(cleanBase)
    ? cleanBase
    : `${cleanBase}/models/${encodeURIComponent(model)}:generateContent`;

  const payload = {
    systemInstruction: {
      parts: [{ text: systemPrompt }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: userPrompt }],
      },
    ],
    generationConfig: {
      temperature: config.temperature ?? 0.4,
      responseMimeType: 'application/json',
    },
  };

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
    },
    timeoutMs,
    signal,
  );

  if (!res.ok) {
    const errBody = await res.text();
    throw mapHttpError(res.status, errBody, 'gemini');
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new AiClientError(
      'INVALID_JSON',
      'Gemini 接口返回的响应体不是有效 JSON',
      '请检查 Gemini Base URL 配置是否正确（推荐 https://generativelanguage.googleapis.com/v1beta）。',
    );
  }

  return readGeminiText(data);
}

async function requestOllama(
  config: AiProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<string> {
  const cleanBase = config.baseUrl.trim().replace(/\/+$/, '');
  const useOpenAiCompatPath = /\/v1$/i.test(cleanBase) || /\/chat\/completions$/i.test(cleanBase);

  if (useOpenAiCompatPath) {
    return requestOpenAiCompatible(config, systemPrompt, userPrompt, timeoutMs, signal);
  }

  const endpoint = /\/api\/chat$/i.test(cleanBase) ? cleanBase : `${cleanBase}/api/chat`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.apiKey?.trim()) {
    headers.Authorization = `Bearer ${config.apiKey.trim()}`;
  }

  const payload = {
    model: config.model.trim(),
    stream: false,
    format: 'json',
    options: {
      temperature: config.temperature ?? 0.4,
    },
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };

  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    timeoutMs,
    signal,
  );

  if (!res.ok) {
    const errBody = await res.text();
    throw mapHttpError(res.status, errBody, 'ollama');
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new AiClientError(
      'INVALID_JSON',
      'Ollama 接口返回的响应体不是有效 JSON',
      '请确认本地 Ollama 服务版本支持 /api/chat 或改用 http://localhost:11434/v1。',
    );
  }

  return readOpenAiText(data);
}

export function isFallbackEligibleError(err: unknown): boolean {
  if (!(err instanceof AiClientError)) return false;
  if (
    err.code === 'RATE_LIMIT' ||
    err.code === 'TIMEOUT' ||
    err.code === 'NETWORK_OR_CORS'
  ) {
    return true;
  }
  if (
    err.code === 'HTTP_ERROR' &&
    (err.status === 402 ||
      err.status === 403 ||
      (err.status !== undefined && err.status >= 500))
  ) {
    return true;
  }
  if (err.code === 'AUTH_ERROR' && err.status === 403) {
    return true;
  }
  return false;
}

function isFallbackConfigured(fallback?: AiFallbackConfig): fallback is AiFallbackConfig {
  if (!fallback || !fallback.enabled) return false;
  if (!fallback.baseUrl?.trim() || !fallback.model?.trim()) return false;
  if (fallback.provider !== 'ollama' && !fallback.apiKey?.trim()) return false;
  try {
    const parsed = new URL(fallback.baseUrl.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function formatRouteProviderLabel(config: AiProviderConfig): string {
  const custom = config.label?.trim();
  const model = config.model?.trim();
  if (custom && model) {
    return custom.includes(model) ? custom : `${custom} · ${model}`;
  }
  if (custom) return custom;
  const providerName =
    config.provider === 'gemini'
      ? 'Gemini'
      : config.provider === 'ollama'
        ? 'Ollama'
        : 'OpenAI 兼容';
  return model ? `${providerName} · ${model}` : providerName;
}

async function executeSingleAiJson<T>(
  config: AiProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  validator: (raw: unknown) => T,
  signal?: AbortSignal,
): Promise<T> {
  validateAiConfig(config);
  const timeoutMs = config.timeoutMs && config.timeoutMs > 0 ? config.timeoutMs : DEFAULT_TIMEOUT_MS;

  let rawText = '';
  if (config.provider === 'gemini') {
    rawText = await requestGemini(config, systemPrompt, userPrompt, timeoutMs, signal);
  } else if (config.provider === 'ollama') {
    rawText = await requestOllama(config, systemPrompt, userPrompt, timeoutMs, signal);
  } else {
    rawText = await requestOpenAiCompatible(config, systemPrompt, userPrompt, timeoutMs, signal);
  }

  const parsed = extractJsonFromText(rawText);

  try {
    return validator(parsed);
  } catch (err: unknown) {
    if (err instanceof AiClientError) {
      throw err;
    }
    const detail = err instanceof Error ? err.message : '字段缺失或类型不匹配';
    throw new AiClientError(
      'SCHEMA_MISMATCH',
      `AI 返回的数据结构不符合预期：${detail}`,
      '建议点击「重新生成」重试，或切换结构化输出能力更强的模型。',
    );
  }
}

export async function callAiJsonWithMeta<T>(
  config: AiProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  validator: (raw: unknown) => T,
  signal?: AbortSignal,
): Promise<{ data: T; meta: AiCallMeta }> {
  try {
    const data = await executeSingleAiJson(config, systemPrompt, userPrompt, validator, signal);
    return {
      data,
      meta: {
        route: 'primary',
        model: config.model.trim(),
        providerLabel: formatRouteProviderLabel(config),
      },
    };
  } catch (primaryErr: unknown) {
    if (
      signal?.aborted ||
      !isFallbackEligibleError(primaryErr) ||
      !isFallbackConfigured(config.fallback)
    ) {
      throw primaryErr;
    }

    const fallbackConfig: AiProviderConfig = {
      provider: config.fallback.provider,
      baseUrl: config.fallback.baseUrl,
      apiKey: config.fallback.apiKey,
      model: config.fallback.model,
      temperature: config.temperature,
      timeoutMs: config.timeoutMs,
    };

    try {
      const data = await executeSingleAiJson(
        fallbackConfig,
        systemPrompt,
        userPrompt,
        validator,
        signal,
      );
      const fallbackModel = fallbackConfig.model.trim();
      return {
        data,
        meta: {
          route: 'fallback',
          model: fallbackModel,
          providerLabel: `${fallbackModel}（备用容灾）`,
          fallbackReason: primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
        },
      };
    } catch (fallbackErr: unknown) {
      const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      const fallbackMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
      const code =
        fallbackErr instanceof AiClientError
          ? fallbackErr.code
          : primaryErr instanceof AiClientError
            ? primaryErr.code
            : 'HTTP_ERROR';
      const status =
        fallbackErr instanceof AiClientError
          ? fallbackErr.status
          : primaryErr instanceof AiClientError
            ? primaryErr.status
            : undefined;
      throw new AiClientError(
        code,
        `主线路失败（${primaryMsg}），且备用容灾线路也失败（${fallbackMsg}）`,
        '主备两条 AI 线路均未能响应，请检查网络连接、账户额度与「设置」中的主备 API Key 配置。',
        status,
      );
    }
  }
}

export async function callAiJson<T>(
  config: AiProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  validator: (raw: unknown) => T,
  signal?: AbortSignal,
): Promise<T> {
  const { data } = await callAiJsonWithMeta(config, systemPrompt, userPrompt, validator, signal);
  return data;
}

export async function testAiConnection(
  config: AiProviderConfig,
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  latencyMs: number;
  model: string;
  message: string;
  route?: 'primary' | 'fallback';
  fallbackReason?: string;
}> {
  validateAiConfig(config);
  const startedAt = Date.now();

  const { data: result, meta } = await callAiJsonWithMeta(
    config,
    'You are a connectivity test endpoint. Reply ONLY with valid JSON: {"ok": true, "message": "pong"}.',
    'Return {"ok": true, "message": "pong"}',
    (raw: unknown): { ok: boolean; message?: string } => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new AiClientError(
          'SCHEMA_MISMATCH',
          '连通性测试未返回合法 JSON 对象',
          '请检查接口是否兼容标准聊天补全格式。',
        );
      }
      const obj = raw as Record<string, unknown>;
      if (obj.ok === false) {
        throw new AiClientError(
          'SCHEMA_MISMATCH',
          'AI 连通性测试返回 ok=false',
          '请检查模型配置或接口状态。',
        );
      }
      return {
        ok: true,
        message: typeof obj.message === 'string' ? obj.message : undefined,
      };
    },
    signal,
  );

  const latencyMs = Math.max(1, Date.now() - startedAt);
  const model = meta.model;
  const routeNote = meta.route === 'fallback' ? ' · 已自动切换至备用容灾线路' : '';
  return {
    ok: result.ok,
    latencyMs,
    model,
    route: meta.route,
    fallbackReason: meta.fallbackReason,
    message: `连接成功（${latencyMs}ms · 模型：${model}${routeNote}）`,
  };
}
