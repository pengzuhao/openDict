import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { OpenDictDB, getSettings, saveSettings } from '../../../src/db';
import { applyEmbeddedLocalConfigOnBoot } from '../../../src/core/localConfigSync';

const createdDbs: OpenDictDB[] = [];

function createTempDb(suffix: string): OpenDictDB {
  const db = new OpenDictDB(`OpenDictEmbeddedTest_${suffix}_${Date.now()}_${Math.random()}`);
  createdDbs.push(db);
  return db;
}

describe('applyEmbeddedLocalConfigOnBoot (--local-ai personal APK)', () => {
  afterEach(async () => {
    while (createdDbs.length > 0) {
      const d = createdDbs.pop()!;
      await d.delete();
    }
  });

  it('hydrates primary AI, fallback AI, and enabled cloudSync on cold start when embedded', async () => {
    const testDb = createTempDb('hydrate');

    const res = await applyEmbeddedLocalConfigOnBoot(testDb, {
      ai: {
        provider: 'openai_compatible',
        baseUrl: 'https://api-inference.modelscope.cn/v1',
        apiKey: 'ms-local-test-key',
        model: 'Qwen/Qwen3.8-Flash-Next',
        label: '魔搭 ModelScope（每日免费）',
        fallback: {
          enabled: true,
          provider: 'openai_compatible',
          baseUrl: 'https://qianfan.baidubce.com/v2',
          apiKey: 'qf-local-test-key',
          model: 'ernie-5.5-flash-preview',
        },
        providerKeys: {
          modelscope: 'ms-local-test-key',
          qianfan: 'qf-local-test-key',
        },
      },
      cloudSync: {
        enabled: true,
        provider: 'github_gist',
        token: 'ghp_local_test_token',
        gistId: 'gist-123',
        autoSync: true,
      },
    });

    expect(res.applied).toBe(true);
    const saved = await getSettings(testDb);
    expect(saved.ai.apiKey).toBe('ms-local-test-key');
    expect(saved.ai.model).toBe('Qwen/Qwen3.8-Flash-Next');
    expect(saved.ai.fallback?.enabled).toBe(true);
    expect(saved.ai.fallback?.apiKey).toBe('qf-local-test-key');
    expect(saved.ai.providerKeys?.qianfan).toBe('qf-local-test-key');
    expect(saved.cloudSync.enabled).toBe(true);
    expect(saved.cloudSync.token).toBe('ghp_local_test_token');
  });

  it('preserves user-edited AI keys in IndexedDB instead of clobbering them on subsequent boots', async () => {
    const testDb = createTempDb('preserve');
    await saveSettings(
      {
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api.deepseek.com/v1',
          apiKey: 'sk-user-custom-key',
          model: 'deepseek-chat',
        },
      },
      testDb,
    );

    const res = await applyEmbeddedLocalConfigOnBoot(testDb, {
      ai: {
        provider: 'openai_compatible',
        baseUrl: 'https://api-inference.modelscope.cn/v1',
        apiKey: 'ms-embedded-key',
        model: 'Qwen/Qwen3.8-Flash-Next',
      },
    });

    expect(res.applied).toBe(false);
    const saved = await getSettings(testDb);
    expect(saved.ai.apiKey).toBe('sk-user-custom-key');
    expect(saved.ai.model).toBe('deepseek-chat');
  });

  it('stays a strict no-op in public Release builds where embedded config is null', async () => {
    const testDb = createTempDb('public');
    const res = await applyEmbeddedLocalConfigOnBoot(testDb, null);
    expect(res.applied).toBe(false);

    const saved = await getSettings(testDb);
    expect(saved.ai.apiKey).toBe('');
    expect(saved.cloudSync.token).toBe('');
  });
});
