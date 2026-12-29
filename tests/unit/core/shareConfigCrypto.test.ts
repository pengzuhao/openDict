import { describe, expect, it } from 'vitest';
import {
  EMPTY_CREDENTIALS_ERROR_MESSAGE,
  FORMAT_VERSION_V1,
  FORMAT_VERSION_V2,
  FORMAT_VERSION_V3,
  PBKDF2_ITERATIONS_LEGACY,
  buildEncryptedInviteUrl,
  decryptAiConfigFromHashPayload,
  decryptShareBundleFromHashPayload,
  encryptAiConfigToHashPayload,
  encryptShareBundleToHashPayload,
  extractEncryptedHashPayload,
  generateInviteId,
  generateStrongPassphrase,
  hasShareableCredentials,
  isAllowedRevocationUrl,
  maskApiKey,
  type EncryptedShareBundle,
} from '../../../src/core/shareConfigCrypto';
import { AI_PROVIDER_PRESETS, type AiProviderConfig } from '../../../src/types';

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(payload: string): Uint8Array {
  const padded = payload.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(padded.padEnd(Math.ceil(padded.length / 4) * 4, '='));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function craftLegacyEncryptedPayload(
  versionByte: number,
  obj: unknown,
  passphrase: string,
): Promise<string> {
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
      iterations: PBKDF2_ITERATIONS_LEGACY,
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
  packed[0] = versionByte;
  packed.set(salt, 1);
  packed.set(iv, 17);
  packed.set(cipher, 29);

  return bytesToBase64Url(packed);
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
    baseUrl: AI_PROVIDER_PRESETS.qianfan.baseUrl,
    apiKey: 'qf-secret-fallback-9c3b',
    model: AI_PROVIDER_PRESETS.qianfan.model,
  },
};

describe('shareConfigCrypto - Web Crypto v3 AES-256-GCM invite links', () => {
  it('generates valid random invite IDs and high-entropy unambiguous strong passphrases', () => {
    const id1 = generateInviteId();
    const id2 = generateInviteId();
    expect(id1).toMatch(/^inv_[a-z0-9]{8}$/);
    expect(id2).toMatch(/^inv_[a-z0-9]{8}$/);
    expect(id1).not.toBe(id2);

    const p1 = generateStrongPassphrase();
    const p2 = generateStrongPassphrase();
    const strongPattern =
      /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{4}-[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]{4}$/;
    expect(p1).toMatch(strongPattern);
    expect(p2).toMatch(strongPattern);
    expect(p1).not.toBe(p2);
    expect(p1.length).toBe(14);
    // Must not contain ambiguous characters I, O, i, l, o, 0, 1
    expect(p1).not.toMatch(/[IOilo01]/);
  });

  it('round-trips full Primary + Fallback AiProviderConfig using v3 format with random salt/IV and URL-safe Base64url', async () => {
    const payload1 = await encryptAiConfigToHashPayload(FULL_CONFIG, 'ielts2026');
    const payload2 = await encryptAiConfigToHashPayload(FULL_CONFIG, 'ielts2026');

    expect(payload1).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(payload1).not.toContain('=');
    expect(payload1).not.toContain('+');
    expect(payload1).not.toContain('/');
    expect(payload1).not.toContain('ms-secret');
    expect(payload1).not.toContain('qf-secret');
    expect(payload1).not.toBe(payload2);

    // Binary header version byte MUST be v3
    expect(base64UrlToBytes(payload1)[0]).toBe(FORMAT_VERSION_V3);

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

    const payload = await encryptAiConfigToHashPayload(localOllama, 'local-pass-8');
    const decrypted = await decryptAiConfigFromHashPayload(payload, 'local-pass-8');
    expect(decrypted).toEqual(localOllama);
  });

  it('enforces >= 8 char passphrase on v3 encryption for both bundle and AI-only helpers', async () => {
    const expectedErr = '解锁口令至少需要 8 位字符，建议使用自动生成的随机强口令';

    await expect(encryptAiConfigToHashPayload(FULL_CONFIG, '1234567')).rejects.toThrow(expectedErr);
    await expect(encryptAiConfigToHashPayload(FULL_CONFIG, '   abc   ')).rejects.toThrow(
      expectedErr,
    );
    await expect(encryptShareBundleToHashPayload({ ai: FULL_CONFIG }, 'short7!')).rejects.toThrow(
      expectedErr,
    );
    await expect(encryptShareBundleToHashPayload({ ai: FULL_CONFIG }, '1234')).rejects.toThrow(
      expectedErr,
    );
  });

  it('rejects wrong passphrase and ANY tampering of v3 AAD header (version, salt, IV) or ciphertext', async () => {
    const pass = generateStrongPassphrase();
    const payload = await encryptShareBundleToHashPayload(
      {
        ai: FULL_CONFIG,
        inviteId: generateInviteId(),
        label: '测试设备',
        createdAt: '2026-06-01T00:00:00.000Z',
      },
      pass,
    );

    // Wrong passphrase
    await expect(decryptShareBundleFromHashPayload(payload, 'WrongPass-9999')).rejects.toThrow(
      '解锁口令错误或激活链接已损坏，请核对后重试',
    );

    const originalBytes = base64UrlToBytes(payload);
    expect(originalBytes[0]).toBe(FORMAT_VERSION_V3);

    // 1. Tamper version byte (3 -> 2 downgrade attempt)
    const downgradeBytes = new Uint8Array(originalBytes);
    downgradeBytes[0] = FORMAT_VERSION_V2;
    await expect(
      decryptShareBundleFromHashPayload(bytesToBase64Url(downgradeBytes), pass),
    ).rejects.toThrow('解锁口令错误或激活链接已损坏，请核对后重试');

    // 2. Tamper version byte (3 -> 99 unsupported)
    const unsupportedVersionBytes = new Uint8Array(originalBytes);
    unsupportedVersionBytes[0] = 99;
    await expect(
      decryptShareBundleFromHashPayload(bytesToBase64Url(unsupportedVersionBytes), pass),
    ).rejects.toThrow('解锁口令错误或激活链接已损坏，请核对后重试');

    // 3. Tamper salt byte inside 29-byte AAD header
    const tamperedSalt = new Uint8Array(originalBytes);
    tamperedSalt[5] ^= 0xff;
    await expect(
      decryptShareBundleFromHashPayload(bytesToBase64Url(tamperedSalt), pass),
    ).rejects.toThrow('解锁口令错误或激活链接已损坏，请核对后重试');

    // 4. Tamper IV byte inside 29-byte AAD header
    const tamperedIv = new Uint8Array(originalBytes);
    tamperedIv[20] ^= 0xff;
    await expect(
      decryptShareBundleFromHashPayload(bytesToBase64Url(tamperedIv), pass),
    ).rejects.toThrow('解锁口令错误或激活链接已损坏，请核对后重试');

    // 5. Tamper ciphertext/tag byte
    const tamperedCipher = new Uint8Array(originalBytes);
    tamperedCipher[tamperedCipher.length - 1] ^= 0xff;
    await expect(
      decryptShareBundleFromHashPayload(bytesToBase64Url(tamperedCipher), pass),
    ).rejects.toThrow('解锁口令错误或激活链接已损坏，请核对后重试');

    // 6. Truncated payload
    await expect(decryptShareBundleFromHashPayload('AAAA', pass)).rejects.toThrow(
      '解锁口令错误或激活链接已损坏，请核对后重试',
    );
  });

  it('strictly rejects javascript:, arbitrary http://, spoofed localhost, invalid provider, and unsafe revocationUrl', async () => {
    const pass = 'test-pass-1234';

    const jsPayload = await craftLegacyEncryptedPayload(
      FORMAT_VERSION_V1,
      {
        provider: 'openai_compatible',
        baseUrl: 'javascript:alert(1)',
        apiKey: 'sk-1234',
        model: 'gpt-4o-mini',
      },
      pass,
    );
    await expect(decryptAiConfigFromHashPayload(jsPayload, pass)).rejects.toThrow(/不安全/);

    const plainHttpPayload = await craftLegacyEncryptedPayload(
      FORMAT_VERSION_V1,
      {
        provider: 'openai_compatible',
        baseUrl: 'http://evil.example.com/v1',
        apiKey: 'sk-1234',
        model: 'gpt-4o-mini',
      },
      pass,
    );
    await expect(decryptAiConfigFromHashPayload(plainHttpPayload, pass)).rejects.toThrow(/不安全/);

    const spoofedLocalhostPayload = await craftLegacyEncryptedPayload(
      FORMAT_VERSION_V1,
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

    const badFallbackUrlPayload = await craftLegacyEncryptedPayload(
      FORMAT_VERSION_V1,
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

    const badProviderPayload = await craftLegacyEncryptedPayload(
      FORMAT_VERSION_V1,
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

    // Unsafe revocationUrl & invalid inviteId rejected on encrypt
    expect(
      isAllowedRevocationUrl(
        'https://gist.githubusercontent.com/octocat/abc123/raw/opendict-revocations.json',
      ),
    ).toBe(true);
    expect(isAllowedRevocationUrl('https://revocations.example.com/list.json')).toBe(true);
    expect(isAllowedRevocationUrl('http://gist.githubusercontent.com/octocat/raw/list.json')).toBe(
      false,
    );
    expect(isAllowedRevocationUrl('javascript:alert(1)')).toBe(false);
    expect(
      isAllowedRevocationUrl('https://user:pass@gist.githubusercontent.com/a/b/raw/list.json'),
    ).toBe(false);

    await expect(
      encryptShareBundleToHashPayload(
        {
          ai: FULL_CONFIG,
          revocationUrl: 'http://insecure.example.com/revocations.json',
        },
        pass,
      ),
    ).rejects.toThrow(/吊销列表地址不安全/);

    await expect(
      encryptShareBundleToHashPayload(
        {
          ai: FULL_CONFIG,
          inviteId: 'not-a-valid-id',
        },
        pass,
      ),
    ).rejects.toThrow(/邀请 ID 格式无效/);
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

  it('round-trips v3 permanent revocable EncryptedShareBundle and remains 100% backward-compatible with legacy v1 and v2 payloads', async () => {
    const bundle: EncryptedShareBundle = {
      inviteId: 'inv_a1b2c3d4',
      label: '朋友小明',
      createdAt: '2026-06-10T08:00:00.000Z',
      revocationUrl:
        'https://gist.githubusercontent.com/octocat/rev-gist-01/raw/opendict-revocations.json',
      ai: FULL_CONFIG,
      cloudSync: {
        enabled: true,
        provider: 'github_gist',
        token: 'ghp_bundle_secret_token_9988',
        gistId: 'gist-abc-123',
        autoSync: true,
      },
    };

    const v3Payload = await encryptShareBundleToHashPayload(bundle, 'sync-pass-2026');
    expect(v3Payload).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(v3Payload).not.toContain('ghp_bundle_secret');
    expect(v3Payload).not.toContain('ms-secret');
    expect(base64UrlToBytes(v3Payload)[0]).toBe(FORMAT_VERSION_V3);

    const decodedV3 = await decryptShareBundleFromHashPayload(v3Payload, 'sync-pass-2026');
    expect(decodedV3).toEqual(bundle);
    // Permanent invite: no forced exp expiration field
    expect('exp' in decodedV3).toBe(false);

    // Backward-compatible decryptAiConfigFromHashPayload also decodes v3 payloads
    const decodedAiOnlyFromV3 = await decryptAiConfigFromHashPayload(v3Payload, 'sync-pass-2026');
    expect(decodedAiOnlyFromV3).toEqual(FULL_CONFIG);

    // Legacy v2 payload (120k PBKDF2, no AAD, even with a legacy 4-char passphrase) decodes seamlessly
    const legacyV2Payload = await craftLegacyEncryptedPayload(
      FORMAT_VERSION_V2,
      {
        v: 2,
        ai: FULL_CONFIG,
        cloudSync: bundle.cloudSync,
      },
      '1234',
    );
    const decodedLegacyV2 = await decryptShareBundleFromHashPayload(legacyV2Payload, '1234');
    expect(decodedLegacyV2).toEqual({ ai: FULL_CONFIG, cloudSync: bundle.cloudSync });

    // Legacy v1 raw payload (120k PBKDF2, no AAD) decodes cleanly as { ai }
    const legacyV1RawPayload = await craftLegacyEncryptedPayload(
      FORMAT_VERSION_V1,
      FULL_CONFIG,
      'abcd',
    );
    const decodedFromRawV1 = await decryptShareBundleFromHashPayload(legacyV1RawPayload, 'abcd');
    expect(decodedFromRawV1).toEqual({ ai: FULL_CONFIG });

    // Legacy v1 envelope payload `{ v: 1, ai }` decodes cleanly as { ai }
    const v1EnvelopePayload = await craftLegacyEncryptedPayload(
      FORMAT_VERSION_V1,
      { v: 1, ai: FULL_CONFIG },
      'env-pass',
    );
    const decodedFromEnvV1 = await decryptShareBundleFromHashPayload(v1EnvelopePayload, 'env-pass');
    expect(decodedFromEnvV1).toEqual({ ai: FULL_CONFIG });

    // Rejects invalid cloudSync provider in tampered v2 payload
    const badCloudProviderPayload = await craftLegacyEncryptedPayload(
      FORMAT_VERSION_V2,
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

  it('rejects empty-key invite payloads for non-Ollama providers while allowing fallback key, cloudSync token, or Ollama', async () => {
    const pass = 'StrongPass-2026';
    const emptyOpenAi: AiProviderConfig = {
      provider: 'openai_compatible',
      baseUrl: AI_PROVIDER_PRESETS.modelscope.baseUrl,
      apiKey: '   ',
      model: AI_PROVIDER_PRESETS.modelscope.model,
    };

    expect(hasShareableCredentials({ ai: emptyOpenAi })).toBe(false);
    await expect(encryptAiConfigToHashPayload(emptyOpenAi, pass)).rejects.toThrow(
      EMPTY_CREDENTIALS_ERROR_MESSAGE,
    );
    await expect(
      encryptShareBundleToHashPayload({ ai: emptyOpenAi }, pass),
    ).rejects.toThrow(EMPTY_CREDENTIALS_ERROR_MESSAGE);

    // Disabled fallback with a key does NOT count as usable credentials
    const disabledFallbackWithKey: AiProviderConfig = {
      ...emptyOpenAi,
      fallback: {
        enabled: false,
        provider: 'openai_compatible',
        baseUrl: AI_PROVIDER_PRESETS.qianfan.baseUrl,
        apiKey: 'qf-not-enabled-key',
        model: AI_PROVIDER_PRESETS.qianfan.model,
      },
    };
    await expect(
      encryptShareBundleToHashPayload({ ai: disabledFallbackWithKey }, pass),
    ).rejects.toThrow(EMPTY_CREDENTIALS_ERROR_MESSAGE);

    // Enabled fallback with non-empty API key IS allowed
    const enabledFallbackWithKey: AiProviderConfig = {
      ...emptyOpenAi,
      fallback: {
        enabled: true,
        provider: 'openai_compatible',
        baseUrl: AI_PROVIDER_PRESETS.qianfan.baseUrl,
        apiKey: 'qf-valid-fallback-key',
        model: AI_PROVIDER_PRESETS.qianfan.model,
      },
    };
    expect(hasShareableCredentials({ ai: enabledFallbackWithKey })).toBe(true);
    await expect(
      encryptShareBundleToHashPayload({ ai: enabledFallbackWithKey }, pass),
    ).resolves.toMatch(/^[A-Za-z0-9_-]+$/);

    // Bundled valid cloudSync token IS allowed even with empty AI key
    expect(
      hasShareableCredentials({
        ai: emptyOpenAi,
        cloudSync: { enabled: true, token: 'ghp_valid_token_123' },
      }),
    ).toBe(true);
    await expect(
      encryptShareBundleToHashPayload(
        {
          ai: emptyOpenAi,
          cloudSync: {
            enabled: true,
            provider: 'github_gist',
            token: 'ghp_valid_token_123',
            gistId: '',
            autoSync: true,
          },
        },
        pass,
      ),
    ).resolves.toMatch(/^[A-Za-z0-9_-]+$/);

    // Whitespace-only cloudSync token is still rejected
    await expect(
      encryptShareBundleToHashPayload(
        {
          ai: emptyOpenAi,
          cloudSync: {
            enabled: true,
            provider: 'github_gist',
            token: '   ',
            gistId: '',
            autoSync: true,
          },
        },
        pass,
      ),
    ).rejects.toThrow(EMPTY_CREDENTIALS_ERROR_MESSAGE);
  });
});
