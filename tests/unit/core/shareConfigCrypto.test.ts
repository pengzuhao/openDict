import { describe, expect, it } from 'vitest';
import {
  buildEncryptedInviteUrl,
  decryptAiConfigFromHashPayload,
  decryptShareBundleFromHashPayload,
  encryptAiConfigToHashPayload,
  encryptShareBundleToHashPayload,
  extractEncryptedHashPayload,
  maskApiKey,
  type EncryptedShareBundle,
} from '../../../src/core/shareConfigCrypto';
import { AI_PROVIDER_PRESETS, type AiProviderConfig } from '../../../src/types';

async function craftRawEncryptedPayload(obj: unknown, passphrase: string): Promise<string> {
  const salt = new Uint8Array(16);
  const iv = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: 120_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const cipher = new Uint8Array(
    await globalThis.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(JSON.stringify(obj)),
    ),
  );
  const packed = new Uint8Array(1 + 16 + 12 + cipher.byteLength);
  packed[0] = 1;
  packed.set(salt, 1);
  packed.set(iv, 17);
  packed.set(cipher, 29);

  let binary = '';
  for (let i = 0; i < packed.length; i += 1) {
    binary += String.fromCharCode(packed[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const FULL_CONFIG: AiProviderConfig = {
  provider: 'openai_compatible',
  baseUrl: AI_PROVIDER_PRESETS.modelscope.baseUrl,
  apiKey: 'ms-secret-primary-8f2a',
  model: AI_PROVIDER_PRESETS.modelscope.model,
  label: AI_PROVIDER_PRESETS.modelscope.label,
  temperature: 0.4,
  timeoutMs: 30000,
  fallback: {
    enabled: true,
    provider: 'openai_compatible',
    baseUrl: AI_PROVIDER_PRESETS.siliconflow.baseUrl,
    apiKey: 'sf-secret-fallback-9c3b',
    model: AI_PROVIDER_PRESETS.siliconflow.model,
  },
};

describe('shareConfigCrypto - Web Crypto AES-256-GCM invite links', () => {
  it('round-trips full Primary + Fallback AiProviderConfig with random salt/IV and URL-safe Base64url', async () => {
    const payload1 = await encryptAiConfigToHashPayload(FULL_CONFIG, 'ielts2026');
    const payload2 = await encryptAiConfigToHashPayload(FULL_CONFIG, 'ielts2026');

    expect(payload1).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(payload1).not.toContain('=');
    expect(payload1).not.toContain('+');
    expect(payload1).not.toContain('/');
    // Plaintext keys must never appear in ciphertext
    expect(payload1).not.toContain('ms-secret');
    expect(payload1).not.toContain('sf-secret');
    // Fresh salt & IV every call
    expect(payload1).not.toBe(payload2);

    const decrypted = await decryptAiConfigFromHashPayload(payload1, 'ielts2026');
    expect(decrypted).toEqual(FULL_CONFIG);
  });

  it('allows localhost and 127.0.0.1 HTTP baseUrls for Ollama', async () => {
    const localOllama: AiProviderConfig = {
      provider: 'ollama',
      baseUrl: 'http://127.0.0.1:11434/v1',
      apiKey: '',
      model: 'qwen2.5:7b',
      fallback: {
        enabled: true,
        provider: 'ollama',
        baseUrl: 'http://localhost:11434/v1',
        apiKey: '',
        model: 'llama3.1:8b',
      },
    };

    const payload = await encryptAiConfigToHashPayload(localOllama, 'local-pass');
    const decrypted = await decryptAiConfigFromHashPayload(payload, 'local-pass');
    expect(decrypted).toEqual(localOllama);
  });

  it('rejects passphrases shorter than 4 non-whitespace characters', async () => {
    await expect(encryptAiConfigToHashPayload(FULL_CONFIG, '123')).rejects.toThrow(/4/);
    await expect(encryptAiConfigToHashPayload(FULL_CONFIG, '   a  ')).rejects.toThrow(/4/);
  });

  it('throws clear Chinese error on wrong passphrase or tampered ciphertext bytes', async () => {
    const payload = await encryptAiConfigToHashPayload(FULL_CONFIG, 'correct-pass');

    await expect(decryptAiConfigFromHashPayload(payload, 'wrong-pass')).rejects.toThrow(
      '解锁口令错误或激活链接已损坏，请核对后重试',
    );

    // Tamper last character of payload
    const lastChar = payload[payload.length - 1];
    const tampered = payload.slice(0, -1) + (lastChar === 'A' ? 'B' : 'A');
    await expect(decryptAiConfigFromHashPayload(tampered, 'correct-pass')).rejects.toThrow(
      '解锁口令错误或激活链接已损坏，请核对后重试',
    );

    // Truncated payload
    await expect(decryptAiConfigFromHashPayload('AAAA', 'correct-pass')).rejects.toThrow(
      '解锁口令错误或激活链接已损坏，请核对后重试',
    );

    // Unsupported version byte
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    bytes[0] = 99;
    let badBin = '';
    for (const b of bytes) badBin += String.fromCharCode(b);
    const badVersionPayload = btoa(badBin)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    await expect(decryptAiConfigFromHashPayload(badVersionPayload, 'correct-pass')).rejects.toThrow(
      '解锁口令错误或激活链接已损坏，请核对后重试',
    );
  });

  it('strictly rejects javascript:, arbitrary http://, spoofed localhost, and invalid provider on decrypt', async () => {
    const pass = 'test-pass-123';

    const jsPayload = await craftRawEncryptedPayload(
      {
        provider: 'openai_compatible',
        baseUrl: 'javascript:alert(1)',
        apiKey: 'sk-1234',
        model: 'gpt-4o-mini',
      },
      pass,
    );
    await expect(decryptAiConfigFromHashPayload(jsPayload, pass)).rejects.toThrow(/不安全/);

    const plainHttpPayload = await craftRawEncryptedPayload(
      {
        provider: 'openai_compatible',
        baseUrl: 'http://evil.example.com/v1',
        apiKey: 'sk-1234',
        model: 'gpt-4o-mini',
      },
      pass,
    );
    await expect(decryptAiConfigFromHashPayload(plainHttpPayload, pass)).rejects.toThrow(/不安全/);

    const spoofedLocalhostPayload = await craftRawEncryptedPayload(
      {
        provider: 'openai_compatible',
        baseUrl: 'http://localhost.evil.com/v1',
        apiKey: 'sk-1234',
        model: 'gpt-4o-mini',
      },
      pass,
    );
    await expect(decryptAiConfigFromHashPayload(spoofedLocalhostPayload, pass)).rejects.toThrow(
      /不安全/,
    );

    const badFallbackUrlPayload = await craftRawEncryptedPayload(
      {
        provider: 'openai_compatible',
        baseUrl: 'https://api-inference.modelscope.cn/v1',
        apiKey: 'ms-1234',
        model: 'Qwen/Qwen3.8-Flash-Next',
        fallback: {
          enabled: true,
          provider: 'openai_compatible',
          baseUrl: 'http://attacker.example/v1',
          apiKey: 'sf-1234',
          model: 'Qwen/Qwen2.5-7B-Instruct',
        },
      },
      pass,
    );
    await expect(decryptAiConfigFromHashPayload(badFallbackUrlPayload, pass)).rejects.toThrow(
      /不安全/,
    );

    const badProviderPayload = await craftRawEncryptedPayload(
      {
        provider: 'unknown_provider',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-1234',
        model: 'm1',
      },
      pass,
    );
    await expect(decryptAiConfigFromHashPayload(badProviderPayload, pass)).rejects.toThrow(
      /服务商类型无效/,
    );
  });

  it('builds clean #cfg= invite URLs stripping query strings and previous hashes, and extracts payload', () => {
    const url = buildEncryptedInviteUrl(
      'https://example.github.io/openDict/?secret=leak#old-hash',
      'abc_123-XYZ',
    );
    expect(url).toBe('https://example.github.io/openDict/#cfg=abc_123-XYZ');

    expect(extractEncryptedHashPayload('#cfg=abc_123-XYZ')).toBe('abc_123-XYZ');
    expect(extractEncryptedHashPayload('cfg=abc_123-XYZ')).toBe('abc_123-XYZ');
    expect(extractEncryptedHashPayload('#foo=1&cfg=abc_123-XYZ')).toBe('abc_123-XYZ');
    expect(extractEncryptedHashPayload('#other=1')).toBeNull();
    expect(extractEncryptedHashPayload('#cfg=')).toBeNull();
    expect(extractEncryptedHashPayload('')).toBeNull();
  });

  it('masks API keys safely for UI preview', () => {
    expect(maskApiKey('')).toBe('未填写');
    expect(maskApiKey('   ')).toBe('未填写');
    expect(maskApiKey('abc')).toBe('****');
    expect(maskApiKey('abcd1234')).toBe('ab****34');
    expect(maskApiKey('ms-1234567890abcdef8f2a')).toBe('ms-****8f2a');
  });

  it('round-trips v2 EncryptedShareBundle (ai + cloudSync) and stays 100% backward-compatible with v1 payloads', async () => {
    const bundle: EncryptedShareBundle = {
      ai: FULL_CONFIG,
      cloudSync: {
        enabled: true,
        provider: 'github_gist',
        token: 'ghp_bundle_secret_token_9988',
        gistId: 'gist-abc-123',
        autoSync: true,
      },
    };

    const v2Payload = await encryptShareBundleToHashPayload(bundle, 'sync-pass-2026');
    expect(v2Payload).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(v2Payload).not.toContain('ghp_bundle_secret');
    expect(v2Payload).not.toContain('ms-secret');

    const decodedV2 = await decryptShareBundleFromHashPayload(v2Payload, 'sync-pass-2026');
    expect(decodedV2).toEqual(bundle);

    // Backward-compatible decryptAiConfigFromHashPayload also decodes v2 payloads
    const decodedAiOnlyFromV2 = await decryptAiConfigFromHashPayload(v2Payload, 'sync-pass-2026');
    expect(decodedAiOnlyFromV2).toEqual(FULL_CONFIG);

    // Legacy v1 raw payload (produced by encryptAiConfigToHashPayload) decodes cleanly as { ai }
    const v1RawPayload = await encryptAiConfigToHashPayload(FULL_CONFIG, 'legacy-pass');
    const decodedFromRawV1 = await decryptShareBundleFromHashPayload(v1RawPayload, 'legacy-pass');
    expect(decodedFromRawV1).toEqual({ ai: FULL_CONFIG });

    // Legacy v1 envelope payload `{ v: 1, ai }` decodes cleanly as { ai }
    const v1EnvelopePayload = await craftRawEncryptedPayload({ v: 1, ai: FULL_CONFIG }, 'env-pass');
    const decodedFromEnvV1 = await decryptShareBundleFromHashPayload(v1EnvelopePayload, 'env-pass');
    expect(decodedFromEnvV1).toEqual({ ai: FULL_CONFIG });

    // Rejects invalid cloudSync provider in tampered v2 payload
    const badCloudProviderPayload = await craftRawEncryptedPayload(
      {
        v: 2,
        ai: FULL_CONFIG,
        cloudSync: {
          enabled: true,
          provider: 'dropbox',
          token: 'tok',
          gistId: '',
          autoSync: true,
        },
      },
      'bad-cloud-pass',
    );
    await expect(
      decryptShareBundleFromHashPayload(badCloudProviderPayload, 'bad-cloud-pass'),
    ).rejects.toThrow(/云同步服务商类型无效/);
  });
});
