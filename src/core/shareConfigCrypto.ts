import type {
  AiFallbackConfig,
  AiProviderConfig,
  AiProviderType,
  CloudSyncConfig,
} from '../types';

export const FORMAT_VERSION_V1 = 1;
export const FORMAT_VERSION_V2 = 2;
export const FORMAT_VERSION_V3 = 3;

export const PBKDF2_ITERATIONS_LEGACY = 120_000;
export const PBKDF2_ITERATIONS_V3 = 600_000;
export const MIN_PASSPHRASE_LENGTH_V3 = 8;

const SALT_BYTES = 16;
const IV_BYTES = 12;
const HEADER_BYTES = 1 + SALT_BYTES + IV_BYTES; // 29 bytes: [version(1B) | salt(16B) | iv(12B)]
const MIN_CIPHERTEXT_BYTES = 16; // AES-GCM 128-bit authentication tag

const DECRYPT_ERROR_MESSAGE = '解锁口令错误或激活链接已损坏，请核对后重试';
const SHORT_PASSPHRASE_ERROR_MESSAGE =
  '解锁口令至少需要 8 位字符，建议使用自动生成的随机强口令';
export const EMPTY_CREDENTIALS_ERROR_MESSAGE =
  '请先填写并保存至少一个通道的 API Key';

/**
 * Returns true if the share bundle contains usable credentials:
 * - Ollama local provider (no API key required)
 * - Non-empty primary API key
 * - Enabled fallback with non-empty API key
 * - Enabled cloudSync with non-empty token
 */
export function hasShareableCredentials(bundle: {
  ai: AiProviderConfig;
  cloudSync?: Pick<CloudSyncConfig, 'enabled' | 'token'>;
}): boolean {
  if (!bundle?.ai) return false;
  if (bundle.ai.provider === 'ollama') return true;
  if (bundle.ai.apiKey.trim().length > 0) return true;
  if (bundle.ai.fallback?.enabled && bundle.ai.fallback.apiKey.trim().length > 0) {
    return true;
  }
  if (bundle.cloudSync?.enabled && bundle.cloudSync.token.trim().length > 0) {
    return true;
  }
  return false;
}

const VALID_PROVIDERS = new Set<AiProviderType>(['openai_compatible', 'gemini', 'ollama']);
const INVITE_ID_REGEX = /^inv_[a-zA-Z0-9_-]{4,32}$/;
const INVITE_ID_CHARSET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const STRONG_PASSPHRASE_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

export type ShareableCloudSyncConfig = Pick<
  CloudSyncConfig,
  'enabled' | 'provider' | 'token' | 'gistId' | 'autoSync'
>;

export interface EncryptedShareBundle {
  ai: AiProviderConfig;
  cloudSync?: ShareableCloudSyncConfig;
  inviteId?: string;
  label?: string;
  createdAt?: string;
  revocationUrl?: string;
}

function getCryptoApi(): Crypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || !cryptoObj.subtle || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('当前浏览器环境不支持 Web Crypto 加密（请使用 HTTPS 或 localhost 访问）');
  }
  return cryptoObj;
}

function pickRandomChars(charset: string, count: number): string {
  const cryptoObj = getCryptoApi();
  const len = charset.length;
  const maxUnbiased = Math.floor(256 / len) * len;
  const buf = new Uint8Array(Math.max(count * 2, 16));
  let result = '';

  while (result.length < count) {
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < buf.length && result.length < count; i += 1) {
      if (buf[i] < maxUnbiased) {
        result += charset[buf[i] % len];
      }
    }
  }
  return result;
}

/**
 * Generate an opaque, random revocable invite identifier (`inv_` + 8 lowercase alphanumeric chars).
 */
export function generateInviteId(): string {
  return `inv_${pickRandomChars(INVITE_ID_CHARSET, 8)}`;
}

/**
 * Generate a cryptographically strong, human-readable passphrase (`XXXX-XXXX-XXXX`, 12 chars / ~69 bits entropy)
 * using unambiguous characters via `crypto.getRandomValues`.
 */
export function generateStrongPassphrase(): string {
  const raw = pickRandomChars(STRONG_PASSPHRASE_CHARSET, 12);
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(payload: string): Uint8Array {
  const cleaned = payload.trim();
  if (!cleaned || !/^[A-Za-z0-9_-]+$/.test(cleaned)) {
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }
  const padded = cleaned
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(cleaned.length / 4) * 4, '=');
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function isAllowedShareBaseUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (
    !lower.startsWith('https://') &&
    !lower.startsWith('http://localhost') &&
    !lower.startsWith('http://127.0.0.1')
  ) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol === 'https:') {
    return Boolean(parsed.hostname);
  }
  if (parsed.protocol === 'http:') {
    return parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  }
  return false;
}

/**
 * Strictly validate an optional invite revocation URL:
 * requires `https://` (e.g. `https://gist.githubusercontent.com/...` or another HTTPS host)
 * with no embedded credentials.
 */
export function isAllowedRevocationUrl(rawUrl: string): boolean {
  const trimmed = (rawUrl ?? '').trim();
  if (!trimmed) return false;
  if (!trimmed.toLowerCase().startsWith('https://')) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (!parsed.hostname) return false;
  if (parsed.username || parsed.password) return false;
  return true;
}

function validateProviderType(value: unknown): AiProviderType {
  if (typeof value !== 'string' || !VALID_PROVIDERS.has(value as AiProviderType)) {
    throw new Error('激活链接中的 AI 服务商类型无效，已拒绝导入');
  }
  return value as AiProviderType;
}

function validateAndNormalizeFallback(raw: unknown): AiFallbackConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('激活链接中的备用容灾配置格式无效，已拒绝导入');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.enabled !== 'boolean') {
    throw new Error('激活链接中的备用容灾开关字段无效，已拒绝导入');
  }
  const provider = validateProviderType(obj.provider);
  const baseUrl = typeof obj.baseUrl === 'string' ? obj.baseUrl.trim() : '';
  const apiKey = typeof obj.apiKey === 'string' ? obj.apiKey.trim() : '';
  const model = typeof obj.model === 'string' ? obj.model.trim() : '';

  if ((obj.enabled || baseUrl.length > 0) && !isAllowedShareBaseUrl(baseUrl)) {
    throw new Error(
      '激活链接中的备用接口地址不安全，仅允许 https:// 或本地 localhost / 127.0.0.1 地址',
    );
  }
  if (obj.enabled && !model) {
    throw new Error('激活链接中的备用模型名称缺失，已拒绝导入');
  }

  return {
    enabled: obj.enabled,
    provider,
    baseUrl,
    apiKey,
    model,
  };
}

function validateAndNormalizeAiConfig(raw: unknown): AiProviderConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }
  const obj = raw as Record<string, unknown>;
  const provider = validateProviderType(obj.provider);
  const baseUrl = typeof obj.baseUrl === 'string' ? obj.baseUrl.trim() : '';
  if (!isAllowedShareBaseUrl(baseUrl)) {
    throw new Error(
      '激活链接中的接口地址不安全，仅允许 https:// 或本地 localhost / 127.0.0.1 地址',
    );
  }
  if (typeof obj.apiKey !== 'string') {
    throw new Error('激活链接中的 API Key 字段格式无效，已拒绝导入');
  }
  const model = typeof obj.model === 'string' ? obj.model.trim() : '';
  if (!model) {
    throw new Error('激活链接中的模型名称缺失，已拒绝导入');
  }

  const normalized: AiProviderConfig = {
    provider,
    baseUrl,
    apiKey: obj.apiKey.trim(),
    model,
  };

  if (typeof obj.label === 'string' && obj.label.trim()) {
    normalized.label = obj.label.trim();
  }
  if (
    typeof obj.temperature === 'number' &&
    Number.isFinite(obj.temperature) &&
    obj.temperature >= 0 &&
    obj.temperature <= 2
  ) {
    normalized.temperature = obj.temperature;
  }
  if (
    typeof obj.timeoutMs === 'number' &&
    Number.isFinite(obj.timeoutMs) &&
    obj.timeoutMs > 0
  ) {
    normalized.timeoutMs = Math.round(obj.timeoutMs);
  }
  if (obj.fallback !== undefined && obj.fallback !== null) {
    normalized.fallback = validateAndNormalizeFallback(obj.fallback);
  }

  return normalized;
}

function validateAndNormalizeShareCloudSync(raw: unknown): ShareableCloudSyncConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('激活链接中的云同步配置格式无效，已拒绝导入');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.provider !== 'github_gist') {
    throw new Error('激活链接中的云同步服务商类型无效，已拒绝导入');
  }
  if (typeof obj.enabled !== 'boolean') {
    throw new Error('激活链接中的云同步开关字段无效，已拒绝导入');
  }
  if (typeof obj.token !== 'string') {
    throw new Error('激活链接中的云同步 Token 字段格式无效，已拒绝导入');
  }
  if (obj.gistId !== undefined && typeof obj.gistId !== 'string') {
    throw new Error('激活链接中的 Gist ID 字段格式无效，已拒绝导入');
  }
  if (obj.autoSync !== undefined && typeof obj.autoSync !== 'boolean') {
    throw new Error('激活链接中的自动同步开关字段无效，已拒绝导入');
  }

  return {
    enabled: obj.enabled,
    provider: 'github_gist',
    token: obj.token.trim(),
    gistId: typeof obj.gistId === 'string' ? obj.gistId.trim() : '',
    autoSync: typeof obj.autoSync === 'boolean' ? obj.autoSync : true,
  };
}

function validateOptionalMetadata(obj: Record<string, unknown>): {
  inviteId?: string;
  label?: string;
  createdAt?: string;
  revocationUrl?: string;
} {
  const meta: {
    inviteId?: string;
    label?: string;
    createdAt?: string;
    revocationUrl?: string;
  } = {};

  if (obj.inviteId !== undefined && obj.inviteId !== null && obj.inviteId !== '') {
    if (typeof obj.inviteId !== 'string' || !INVITE_ID_REGEX.test(obj.inviteId.trim())) {
      throw new Error('激活链接中的邀请 ID 格式无效，已拒绝导入');
    }
    meta.inviteId = obj.inviteId.trim();
  }

  if (obj.label !== undefined && obj.label !== null && obj.label !== '') {
    if (typeof obj.label !== 'string') {
      throw new Error('激活链接中的备注名称格式无效，已拒绝导入');
    }
    const cleanLabel = obj.label.trim().slice(0, 80);
    if (cleanLabel) {
      meta.label = cleanLabel;
    }
  }

  if (obj.createdAt !== undefined && obj.createdAt !== null && obj.createdAt !== '') {
    if (typeof obj.createdAt !== 'string') {
      throw new Error('激活链接中的创建时间字段格式无效，已拒绝导入');
    }
    const cleanCreatedAt = obj.createdAt.trim();
    if (cleanCreatedAt) {
      meta.createdAt = cleanCreatedAt;
    }
  }

  if (obj.revocationUrl !== undefined && obj.revocationUrl !== null && obj.revocationUrl !== '') {
    if (typeof obj.revocationUrl !== 'string' || !isAllowedRevocationUrl(obj.revocationUrl)) {
      throw new Error('激活链接中的吊销列表地址不安全，仅允许 https:// 地址');
    }
    meta.revocationUrl = obj.revocationUrl.trim();
  }

  return meta;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const cryptoObj = getCryptoApi();
  const encoder = new TextEncoder();
  const keyMaterial = await cryptoObj.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return cryptoObj.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: new Uint8Array(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    usages,
  );
}

async function encryptV3JsonPayload(data: unknown, passphrase: string): Promise<string> {
  const cleanPassphrase = passphrase.trim();
  if (cleanPassphrase.length < MIN_PASSPHRASE_LENGTH_V3) {
    throw new Error(SHORT_PASSPHRASE_ERROR_MESSAGE);
  }

  const cryptoObj = getCryptoApi();
  const salt = new Uint8Array(SALT_BYTES);
  const iv = new Uint8Array(IV_BYTES);
  cryptoObj.getRandomValues(salt);
  cryptoObj.getRandomValues(iv);

  // Bind 29-byte header [version(1B) | salt(16B) | iv(12B)] as GCM AAD
  const header = new Uint8Array(HEADER_BYTES);
  header[0] = FORMAT_VERSION_V3;
  header.set(salt, 1);
  header.set(iv, 1 + SALT_BYTES);

  const key = await deriveAesKey(cleanPassphrase, salt, PBKDF2_ITERATIONS_V3, ['encrypt']);
  const plaintext = new TextEncoder().encode(JSON.stringify(data));

  const cipherBuffer = await cryptoObj.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: new Uint8Array(iv),
      additionalData: new Uint8Array(header),
    },
    key,
    plaintext,
  );
  const ciphertext = new Uint8Array(cipherBuffer);

  const packed = new Uint8Array(HEADER_BYTES + ciphertext.byteLength);
  packed.set(header, 0);
  packed.set(ciphertext, HEADER_BYTES);

  return bytesToBase64Url(packed);
}

async function decryptRawJsonPayload(
  payload: string,
  passphrase: string,
): Promise<{ version: number; parsed: unknown }> {
  const cleanPassphrase = passphrase.trim();
  if (!cleanPassphrase) {
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }

  const packed = base64UrlToBytes(payload);
  if (packed.length < HEADER_BYTES + MIN_CIPHERTEXT_BYTES) {
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }

  const version = packed[0];
  if (
    version !== FORMAT_VERSION_V1 &&
    version !== FORMAT_VERSION_V2 &&
    version !== FORMAT_VERSION_V3
  ) {
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }

  const header = packed.slice(0, HEADER_BYTES);
  const salt = packed.slice(1, 1 + SALT_BYTES);
  const iv = packed.slice(1 + SALT_BYTES, HEADER_BYTES);
  const ciphertext = packed.slice(HEADER_BYTES);

  const iterations =
    version === FORMAT_VERSION_V3 ? PBKDF2_ITERATIONS_V3 : PBKDF2_ITERATIONS_LEGACY;

  const cryptoObj = getCryptoApi();
  const key = await deriveAesKey(cleanPassphrase, salt, iterations, ['decrypt']);

  const decryptParams: AesGcmParams =
    version === FORMAT_VERSION_V3
      ? {
          name: 'AES-GCM',
          iv: new Uint8Array(iv),
          additionalData: new Uint8Array(header),
        }
      : {
          name: 'AES-GCM',
          iv: new Uint8Array(iv),
        };

  let decryptedBuffer: ArrayBuffer;
  try {
    decryptedBuffer = await cryptoObj.subtle.decrypt(
      decryptParams,
      key,
      new Uint8Array(ciphertext),
    );
  } catch {
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }

  try {
    const jsonText = new TextDecoder().decode(new Uint8Array(decryptedBuffer));
    return { version, parsed: JSON.parse(jsonText) };
  } catch {
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }
}

/**
 * Encrypt an `EncryptedShareBundle` (`ai`, optional `cloudSync`, and optional revocable invite metadata)
 * using Web Crypto PBKDF2-SHA256 (600,000 iterations) + AES-256-GCM with 29-byte header AAD binding
 * into a URL-safe Base64url string.
 * Invites are permanently valid (no forced `exp` expiration).
 * Plaintext envelope: `{ v: 3, inviteId?, label?, createdAt?, revocationUrl?, ai, cloudSync? }`.
 */
export async function encryptShareBundleToHashPayload(
  bundle: EncryptedShareBundle,
  passphrase: string,
): Promise<string> {
  if (!bundle || typeof bundle !== 'object') {
    throw new Error('分享配置包格式无效');
  }
  const sanitizedAi = validateAndNormalizeAiConfig(bundle.ai);
  const sanitizedCloudSync =
    bundle.cloudSync !== undefined
      ? validateAndNormalizeShareCloudSync(bundle.cloudSync)
      : undefined;
  if (!hasShareableCredentials({ ai: sanitizedAi, cloudSync: sanitizedCloudSync })) {
    throw new Error(EMPTY_CREDENTIALS_ERROR_MESSAGE);
  }
  const meta = validateOptionalMetadata(bundle as unknown as Record<string, unknown>);

  const envelope: {
    v: 3;
    inviteId?: string;
    label?: string;
    createdAt?: string;
    revocationUrl?: string;
    ai: AiProviderConfig;
    cloudSync?: ShareableCloudSyncConfig;
  } = {
    v: 3,
    ...(meta.inviteId ? { inviteId: meta.inviteId } : {}),
    ...(meta.label ? { label: meta.label } : {}),
    ...(meta.createdAt ? { createdAt: meta.createdAt } : {}),
    ...(meta.revocationUrl ? { revocationUrl: meta.revocationUrl } : {}),
    ai: sanitizedAi,
    ...(sanitizedCloudSync ? { cloudSync: sanitizedCloudSync } : {}),
  };

  return encryptV3JsonPayload(envelope, passphrase);
}

/**
 * Decrypt and validate an `EncryptedShareBundle` from a Base64url `#cfg=` payload.
 * Seamlessly accepts:
 * - v3 envelope: `{ v: 3, inviteId?, label?, createdAt?, revocationUrl?, ai, cloudSync? }` (600k PBKDF2 + AAD)
 * - v2 envelope: `{ v: 2, ai, cloudSync? }` (120k PBKDF2)
 * - v1 envelope: `{ v: 1, ai }` (120k PBKDF2)
 * - legacy v1 raw `AiProviderConfig` JSON: `{ provider, baseUrl, apiKey, model, ... }` (120k PBKDF2)
 */
export async function decryptShareBundleFromHashPayload(
  payload: string,
  passphrase: string,
): Promise<EncryptedShareBundle> {
  const { parsed } = await decryptRawJsonPayload(payload, passphrase);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }

  const obj = parsed as Record<string, unknown>;
  if ('v' in obj) {
    if (obj.v === 1) {
      const ai = validateAndNormalizeAiConfig(obj.ai);
      return { ai };
    }
    if (obj.v === 2) {
      const ai = validateAndNormalizeAiConfig(obj.ai);
      const result: EncryptedShareBundle = { ai };
      if (obj.cloudSync !== undefined && obj.cloudSync !== null) {
        result.cloudSync = validateAndNormalizeShareCloudSync(obj.cloudSync);
      }
      return result;
    }
    if (obj.v === 3) {
      const ai = validateAndNormalizeAiConfig(obj.ai);
      const meta = validateOptionalMetadata(obj);
      const result: EncryptedShareBundle = {
        ai,
        ...(meta.inviteId ? { inviteId: meta.inviteId } : {}),
        ...(meta.label ? { label: meta.label } : {}),
        ...(meta.createdAt ? { createdAt: meta.createdAt } : {}),
        ...(meta.revocationUrl ? { revocationUrl: meta.revocationUrl } : {}),
      };
      if (obj.cloudSync !== undefined && obj.cloudSync !== null) {
        result.cloudSync = validateAndNormalizeShareCloudSync(obj.cloudSync);
      }
      return result;
    }
    throw new Error(DECRYPT_ERROR_MESSAGE);
  }

  // Legacy v1 raw AiProviderConfig payload
  const ai = validateAndNormalizeAiConfig(parsed);
  return { ai };
}

/**
 * Encrypt an `AiProviderConfig` (including optional `fallback`) using v3 Web Crypto
 * PBKDF2-SHA256 (600,000 iterations) + AES-256-GCM with 29-byte header AAD binding
 * into a compact URL-safe Base64url string.
 */
export async function encryptAiConfigToHashPayload(
  ai: AiProviderConfig,
  passphrase: string,
): Promise<string> {
  return encryptShareBundleToHashPayload({ ai }, passphrase);
}

/**
 * Build a clean invite link with `#cfg=<payload>`, stripping any pre-existing query string or hash.
 */
export function buildEncryptedInviteUrl(pageUrl: string, payload: string): string {
  const cleanPayload = payload.trim();
  if (!cleanPayload) {
    throw new Error('加密配置载荷不能为空');
  }
  let parsed: URL;
  try {
    parsed = new URL(pageUrl);
  } catch {
    throw new Error('当前页面链接无效，无法生成加密激活链接');
  }
  return `${parsed.origin}${parsed.pathname}#cfg=${cleanPayload}`;
}

/**
 * Extract the `#cfg=...` encrypted payload from a URL hash string (tolerates leading `#`).
 */
export function extractEncryptedHashPayload(hash: string): string | null {
  const trimmed = (hash ?? '').trim().replace(/^#/, '');
  if (!trimmed) return null;
  const params = new URLSearchParams(trimmed);
  const value = params.get('cfg')?.trim() ?? '';
  return value.length > 0 ? value : null;
}

/**
 * Extract an encrypted `#cfg=` payload from arbitrary user-pasted text:
 * - Full invite URL (`https://.../#cfg=...`)
 * - Hash fragment (`#cfg=...` or `cfg=...`)
 * - Raw Base64url payload string
 */
export function extractEncryptedPayloadFromInput(input: string): string | null {
  const trimmed = (input ?? '').trim();
  if (!trimmed) return null;

  const hashIdx = trimmed.indexOf('#');
  if (hashIdx >= 0) {
    const fromHash = extractEncryptedHashPayload(trimmed.slice(hashIdx));
    if (fromHash) return fromHash;
  }

  const fromParam = extractEncryptedHashPayload(trimmed);
  if (fromParam) return fromParam;

  // Fallback: direct Base64url payload string (v1/v2/v3 payloads are >= 60 chars)
  if (trimmed.length >= 40 && /^[A-Za-z0-9_-]+$/.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Decrypt and strictly validate an `AiProviderConfig` from a Base64url `#cfg=` payload.
 * Rejects wrong passphrases, tampered bytes/headers, unsupported versions, and unsafe URLs.
 * Backward-compatible with v1, v2, and v3 payloads.
 */
export async function decryptAiConfigFromHashPayload(
  payload: string,
  passphrase: string,
): Promise<AiProviderConfig> {
  const bundle = await decryptShareBundleFromHashPayload(payload, passphrase);
  return bundle.ai;
}

/**
 * Return a safe masked preview of an API key (e.g. `ms-****8f2a` or `未填写`).
 */
export function maskApiKey(key: string): string {
  const trimmed = (key ?? '').trim();
  if (!trimmed) return '未填写';
  if (trimmed.length <= 4) return '****';
  if (trimmed.length <= 8) {
    return `${trimmed.slice(0, 2)}****${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}
