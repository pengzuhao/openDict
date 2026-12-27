import 'fake-indexeddb/auto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createLocalConfigMiddleware,
  LOCAL_CONFIG_ENDPOINT,
  LOCAL_CONFIG_HEADER_NAME,
  LOCAL_CONFIG_HEADER_VALUE,
  type LocalConfigMiddlewareReq,
  type LocalConfigMiddlewareRes,
} from '../../server/localConfigPlugin';
import {
  reloadSettingsFromLocalFile,
  syncLocalConfigOnBoot,
} from '../../src/core/localConfigSync';
import { getSettings, OpenDictDB, saveSettings } from '../../src/db';

interface MockResponse {
  statusCode: number;
  headers: Record<string, string>;
  bodyText: string;
  json: () => Record<string, unknown>;
}

function invokeMiddleware(
  middleware: ReturnType<typeof createLocalConfigMiddleware>,
  req: LocalConfigMiddlewareReq,
): Promise<{ nextCalled: boolean; res: MockResponse }> {
  return new Promise((resolve) => {
    let settled = false;
    const headers: Record<string, string> = {};
    const resObj: LocalConfigMiddlewareRes = {
      statusCode: 200,
      setHeader(name: string, value: string) {
        headers[name.toLowerCase()] = value;
      },
      end(chunk?: string) {
        if (settled) return;
        settled = true;
        const bodyText = chunk ?? '';
        resolve({
          nextCalled: false,
          res: {
            statusCode: resObj.statusCode,
            headers,
            bodyText,
            json: () => JSON.parse(bodyText) as Record<string, unknown>,
          },
        });
      },
    };

    middleware(req, resObj, () => {
      if (settled) return;
      settled = true;
      resolve({
        nextCalled: true,
        res: {
          statusCode: resObj.statusCode,
          headers,
          bodyText: '',
          json: () => ({}),
        },
      });
    });
  });
}

function createFetchBridge(middleware: ReturnType<typeof createLocalConfigMiddleware>): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    const rawHeaders: Record<string, string> = {};
    if (init?.headers) {
      const h = new Headers(init.headers);
      h.forEach((v, k) => {
        rawHeaders[k] = v;
      });
    }
    const { res } = await invokeMiddleware(middleware, {
      url,
      method: init?.method ?? 'GET',
      headers: rawHeaders,
      socket: { remoteAddress: '127.0.0.1' },
      rawBody: typeof init?.body === 'string' ? init.body : undefined,
    });
    return new Response(res.bodyText, {
      status: res.statusCode,
      headers: res.headers,
    });
  }) as typeof fetch;
}

describe('localConfigPlugin & localConfigSync', () => {
  let tmpDir: string;
  let configPath: string;
  let testDb: OpenDictDB;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opendict-local-cfg-'));
    configPath = path.join(tmpDir, 'opendict.local.json');
    testDb = new OpenDictDB(`OpenDictLocalCfgTest_${Date.now()}_${Math.random()}`);
  });

  afterEach(async () => {
    await testDb.delete();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('returns exists=false when local config file has not been created yet', async () => {
    const middleware = createLocalConfigMiddleware({ filePath: configPath });
    const { res } = await invokeMiddleware(middleware, {
      url: LOCAL_CONFIG_ENDPOINT,
      method: 'GET',
      headers: { [LOCAL_CONFIG_HEADER_NAME]: LOCAL_CONFIG_HEADER_VALUE },
      socket: { remoteAddress: '127.0.0.1' },
    });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.available).toBe(true);
    expect(body.exists).toBe(false);
    expect(body.config).toBeNull();
  });

  it('writes atomically with 0600 permissions and reads back sanitized config', async () => {
    const middleware = createLocalConfigMiddleware({ filePath: configPath });
    const put = await invokeMiddleware(middleware, {
      url: LOCAL_CONFIG_ENDPOINT,
      method: 'PUT',
      headers: {
        [LOCAL_CONFIG_HEADER_NAME]: LOCAL_CONFIG_HEADER_VALUE,
        origin: 'http://localhost:5173',
        'sec-fetch-site': 'same-origin',
      },
      socket: { remoteAddress: '::ffff:127.0.0.1' },
      rawBody: JSON.stringify({
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api-inference.modelscope.cn/v1',
          apiKey: 'ms-test-key-1234',
          model: 'Qwen/Qwen3.8-Flash-Next',
          providerKeys: {
            'openai_compatible::api-inference.modelscope.cn': 'ms-test-key-1234',
          },
        },
        unexpectedSecretJunk: 'should-be-stripped',
      }),
    });

    expect(put.res.statusCode).toBe(200);
    expect(fs.existsSync(configPath)).toBe(true);

    const mode = fs.statSync(configPath).mode & 0o777;
    expect(mode).toBe(0o600);

    const onDisk = JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown>;
    expect(onDisk.version).toBe(1);
    expect(onDisk.unexpectedSecretJunk).toBeUndefined();

    const get = await invokeMiddleware(middleware, {
      url: LOCAL_CONFIG_ENDPOINT,
      method: 'GET',
      headers: { [LOCAL_CONFIG_HEADER_NAME]: LOCAL_CONFIG_HEADER_VALUE },
      socket: { remoteAddress: '::1' },
    });
    expect(get.res.statusCode).toBe(200);
    const body = get.res.json();
    expect(body.exists).toBe(true);
    expect((body.config as { ai?: { apiKey?: string } }).ai?.apiKey).toBe('ms-test-key-1234');
  });

  it('rejects non-loopback LAN clients, missing custom header, and cross-origin requests with 403', async () => {
    const middleware = createLocalConfigMiddleware({ filePath: configPath });

    const lanRes = await invokeMiddleware(middleware, {
      url: LOCAL_CONFIG_ENDPOINT,
      method: 'GET',
      headers: { [LOCAL_CONFIG_HEADER_NAME]: LOCAL_CONFIG_HEADER_VALUE },
      socket: { remoteAddress: '192.168.1.42' },
    });
    expect(lanRes.res.statusCode).toBe(403);

    const noHeaderRes = await invokeMiddleware(middleware, {
      url: LOCAL_CONFIG_ENDPOINT,
      method: 'GET',
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
    });
    expect(noHeaderRes.res.statusCode).toBe(403);

    const badOriginRes = await invokeMiddleware(middleware, {
      url: LOCAL_CONFIG_ENDPOINT,
      method: 'GET',
      headers: {
        [LOCAL_CONFIG_HEADER_NAME]: LOCAL_CONFIG_HEADER_VALUE,
        origin: 'https://evil.example.com',
      },
      socket: { remoteAddress: '127.0.0.1' },
    });
    expect(badOriginRes.res.statusCode).toBe(403);

    const crossSiteRes = await invokeMiddleware(middleware, {
      url: LOCAL_CONFIG_ENDPOINT,
      method: 'GET',
      headers: {
        [LOCAL_CONFIG_HEADER_NAME]: LOCAL_CONFIG_HEADER_VALUE,
        'sec-fetch-site': 'cross-site',
      },
      socket: { remoteAddress: '127.0.0.1' },
    });
    expect(crossSiteRes.res.statusCode).toBe(403);
  });

  it('returns 422 on corrupt JSON file and 413 on oversized PUT body', async () => {
    fs.writeFileSync(configPath, '{broken json', 'utf8');
    const middleware = createLocalConfigMiddleware({ filePath: configPath });

    const corruptGet = await invokeMiddleware(middleware, {
      url: LOCAL_CONFIG_ENDPOINT,
      method: 'GET',
      headers: { [LOCAL_CONFIG_HEADER_NAME]: LOCAL_CONFIG_HEADER_VALUE },
      socket: { remoteAddress: '127.0.0.1' },
    });
    expect(corruptGet.res.statusCode).toBe(422);

    const hugePut = await invokeMiddleware(middleware, {
      url: LOCAL_CONFIG_ENDPOINT,
      method: 'PUT',
      headers: { [LOCAL_CONFIG_HEADER_NAME]: LOCAL_CONFIG_HEADER_VALUE },
      socket: { remoteAddress: '127.0.0.1' },
      rawBody: 'x'.repeat(300 * 1024),
    });
    expect(hugePut.res.statusCode).toBe(413);
  });

  it('auto-seeds file from IndexedDB on boot and hydrates keys back after IndexedDB is wiped', async () => {
    const middleware = createLocalConfigMiddleware({ filePath: configPath });
    const bridgeFetch = createFetchBridge(middleware);

    // 1. User has keys in IndexedDB, no opendict.local.json yet -> boot seeds file
    await saveSettings(
      {
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api-inference.modelscope.cn/v1',
          apiKey: 'ms-persisted-key',
          model: 'Qwen/Qwen3.8-Flash-Next',
          providerKeys: {
            'openai_compatible::api-inference.modelscope.cn': 'ms-persisted-key',
            'openai_compatible::qianfan.baidubce.com': 'qf-persisted-key',
          },
          fallback: {
            enabled: true,
            provider: 'openai_compatible',
            baseUrl: 'https://qianfan.baidubce.com/v2',
            apiKey: 'qf-persisted-key',
            model: 'ernie-5.5-flash-preview',
          },
        },
        issuedInvites: [
          {
            inviteId: 'inv_keep_001',
            label: '朋友测试',
            createdAt: '2026-12-27T01:00:00.000Z',
            primaryHost: 'api-inference.modelscope.cn',
            primaryModel: 'Qwen/Qwen3.8-Flash-Next',
            includesCloudSync: false,
            status: 'active',
          },
        ],
      },
      testDb,
    );

    const seedBoot = await syncLocalConfigOnBoot(testDb, bridgeFetch);
    expect(seedBoot.action).toBe('seeded_file');
    expect(fs.existsSync(configPath)).toBe(true);

    // 2. Simulate browser cache wipe (fresh IndexedDB) -> boot hydrates automatically
    const freshDb = new OpenDictDB(`OpenDictWipedTest_${Date.now()}_${Math.random()}`);
    try {
      const hydrateBoot = await syncLocalConfigOnBoot(freshDb, bridgeFetch);
      expect(hydrateBoot.action).toBe('hydrated');

      const restored = await getSettings(freshDb);
      expect(restored.ai.apiKey).toBe('ms-persisted-key');
      expect(restored.ai.fallback?.apiKey).toBe('qf-persisted-key');
      expect(restored.ai.providerKeys?.['openai_compatible::qianfan.baidubce.com']).toBe(
        'qf-persisted-key',
      );
      expect(restored.issuedInvites).toHaveLength(1);
      expect(restored.issuedInvites?.[0]?.inviteId).toBe('inv_keep_001');

      // 3. Explicit manual reload after external edit to opendict.local.json
      const disk = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
        ai: { apiKey: string };
      };
      disk.ai.apiKey = 'ms-edited-on-disk';
      fs.writeFileSync(configPath, JSON.stringify(disk, null, 2), 'utf8');

      const reloadRes = await reloadSettingsFromLocalFile(freshDb, bridgeFetch);
      expect(reloadRes.ok).toBe(true);
      const afterReload = await getSettings(freshDb);
      expect(afterReload.ai.apiKey).toBe('ms-edited-on-disk');
    } finally {
      await freshDb.delete();
    }
  });
});
