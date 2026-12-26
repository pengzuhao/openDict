import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OpenDictDB, getSettings, saveSettings } from '../../../src/db';
import {
  REVOCATION_GIST_DESCRIPTION,
  REVOCATION_GIST_FILENAME,
  checkInviteRevoked,
  isValidInviteId,
  revokeActiveInviteGrant,
  syncRevocationListToGist,
} from '../../../src/core/inviteRevocation';

let testDb: OpenDictDB;

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

beforeEach(() => {
  testDb = new OpenDictDB(
    `OpenDictRevocation_${Date.now()}_${Math.random().toString(36).slice(2)}`,
  );
});

afterEach(async () => {
  vi.restoreAllMocks();
  await testDb.delete();
});

describe('inviteRevocation - secret-free revocable invites', () => {
  it('validates opaque inviteId format strictly', () => {
    expect(isValidInviteId('inv_a1b2c3d4')).toBe(true);
    expect(isValidInviteId('inv_AB12_xy-9')).toBe(true);
    expect(isValidInviteId('inv_123')).toBe(false); // < 4 suffix chars
    expect(isValidInviteId('sk-secret-key-123456')).toBe(false);
    expect(isValidInviteId('inv_bad/path')).toBe(false);
    expect(isValidInviteId('')).toBe(false);
    expect(isValidInviteId(null)).toBe(false);
  });

  it('syncRevocationListToGist creates a secret-free public Gist and returns a commit-SHA-free stable raw URL', async () => {
    let capturedBody = '';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementationOnce(async (_url, init) => {
      capturedBody = String(init?.body ?? '');
      return makeJsonResponse(
        {
          id: 'rev-gist-900',
          public: true,
          owner: { login: 'octocat' },
          files: {
            [REVOCATION_GIST_FILENAME]: {
              raw_url:
                'https://gist.githubusercontent.com/octocat/rev-gist-900/raw/deadbeef1234/opendict-revocations.json',
            },
          },
        },
        201,
      );
    });

    const result = await syncRevocationListToGist('ghp_owner_token_secret_999', [
      'inv_1111aaaa',
      'inv_2222bbbb',
      'inv_1111aaaa', // duplicate should be deduplicated
    ]);

    expect(result.gistId).toBe('rev-gist-900');
    expect(result.rawUrl).toBe(
      'https://gist.githubusercontent.com/octocat/rev-gist-900/raw/opendict-revocations.json',
    );
    expect(Date.parse(result.updatedAt)).not.toBeNaN();

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/gists',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer ghp_owner_token_secret_999',
        }),
      }),
    );

    const requestJson = JSON.parse(capturedBody);
    expect(requestJson.public).toBe(true);
    expect(requestJson.description).toBe(REVOCATION_GIST_DESCRIPTION);
    const fileContent = String(requestJson.files[REVOCATION_GIST_FILENAME].content);
    expect(fileContent).not.toContain('ghp_owner_token_secret_999');

    const payload = JSON.parse(fileContent);
    expect(Object.keys(payload).sort()).toEqual(['revokedIds', 'schemaVersion', 'updatedAt']);
    expect(payload.schemaVersion).toBe(1);
    expect(payload.revokedIds).toEqual(['inv_1111aaaa', 'inv_2222bbbb']);
  });

  it('syncRevocationListToGist PATCHes existing Gist and falls back to /user when owner.login is absent', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(makeJsonResponse({ id: 'existing-rev-gist' }, 200))
      .mockResolvedValueOnce(makeJsonResponse({ login: 'studyhost' }, 200));

    const result = await syncRevocationListToGist(
      'ghp_patch_token_12345',
      ['inv_abcd1234'],
      'existing-rev-gist',
    );

    expect(result.gistId).toBe('existing-rev-gist');
    expect(result.rawUrl).toBe(
      'https://gist.githubusercontent.com/studyhost/existing-rev-gist/raw/opendict-revocations.json',
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://api.github.com/gists/existing-rev-gist',
      expect.objectContaining({ method: 'PATCH' }),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://api.github.com/user',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('syncRevocationListToGist strictly rejects invalid IDs or secrets before any network call', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    await expect(
      syncRevocationListToGist('ghp_valid_token_123', ['inv_good1234', 'sk-leaked-api-key']),
    ).rejects.toThrow(/无效的邀请 ID/);

    await expect(syncRevocationListToGist('   ', ['inv_good1234'])).rejects.toThrow(/Token/);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checkInviteRevoked checks localRevokedIds first, then fetches remote revocationUrl without Authorization header', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    // 1. Local hit -> no network fetch
    const localHit = await checkInviteRevoked(
      'inv_local999',
      'https://gist.githubusercontent.com/octocat/rev/raw/opendict-revocations.json',
      ['inv_local999'],
    );
    expect(localHit).toEqual({ revoked: true, checkedRemote: false });
    expect(fetchMock).not.toHaveBeenCalled();

    // 2. Remote hit -> plain GET with cache: 'no-store' and NO Authorization header
    fetchMock.mockResolvedValueOnce(
      makeJsonResponse({
        schemaVersion: 1,
        updatedAt: '2026-06-10T00:00:00.000Z',
        revokedIds: ['inv_remote777'],
      }),
    );
    const remoteHit = await checkInviteRevoked(
      'inv_remote777',
      'https://gist.githubusercontent.com/octocat/rev/raw/opendict-revocations.json',
      [],
    );
    expect(remoteHit).toEqual({ revoked: true, checkedRemote: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const fetchInit = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(fetchInit?.method).toBe('GET');
    expect(fetchInit?.cache).toBe('no-store');
    expect(fetchInit?.headers).toBeUndefined();

    // 3. Remote miss -> active
    fetchMock.mockResolvedValueOnce(
      makeJsonResponse({
        schemaVersion: 1,
        updatedAt: '2026-06-10T00:00:00.000Z',
        revokedIds: ['inv_other111'],
      }),
    );
    const activeCheck = await checkInviteRevoked(
      'inv_stillgood',
      'https://gist.githubusercontent.com/octocat/rev/raw/opendict-revocations.json',
    );
    expect(activeCheck).toEqual({ revoked: false, checkedRemote: true });
  });

  it('checkInviteRevoked fails open gracefully offline and rejects non-HTTPS URLs without fetching', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    // Non-HTTPS URL rejected without calling fetch
    const unsafeRes = await checkInviteRevoked(
      'inv_test1234',
      'http://evil.example.com/opendict-revocations.json',
    );
    expect(unsafeRes.revoked).toBe(false);
    expect(unsafeRes.checkedRemote).toBe(false);
    expect(unsafeRes.error).toContain('HTTPS');
    expect(fetchMock).not.toHaveBeenCalled();

    // Network offline -> fail open cleanly
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const offlineRes = await checkInviteRevoked(
      'inv_test1234',
      'https://gist.githubusercontent.com/octocat/rev/raw/opendict-revocations.json',
    );
    expect(offlineRes.revoked).toBe(false);
    expect(offlineRes.checkedRemote).toBe(false);
    expect(offlineRes.error).toBeDefined();

    // Malformed remote JSON -> fail open cleanly
    fetchMock.mockResolvedValueOnce(makeJsonResponse({ bad: true }, 200));
    const malformedRes = await checkInviteRevoked(
      'inv_test1234',
      'https://gist.githubusercontent.com/octocat/rev/raw/opendict-revocations.json',
    );
    expect(malformedRes.revoked).toBe(false);
    expect(malformedRes.checkedRemote).toBe(false);
    expect(malformedRes.error).toContain('JSON');
  });

  it('revokeActiveInviteGrant clears AI keys, disables fallback, purges providerKeys, and clears activeInviteGrant while preserving other settings', async () => {
    // Verify clean defaults on read-only cold start
    const initial = await getSettings(testDb);
    expect(initial.issuedInvites).toEqual([]);
    expect(initial.activeInviteGrant).toBeNull();
    expect(initial.inviteRevocation).toEqual({
      revocationGistId: '',
      revocationRawUrl: '',
    });

    await saveSettings(
      {
        accent: 'us',
        theme: 'dark',
        ai: {
          provider: 'openai_compatible',
          baseUrl: 'https://api-inference.modelscope.cn/v1',
          apiKey: 'ms-shared-key-1234',
          model: 'Qwen/Qwen3.8-Flash-Next',
          fallback: {
            enabled: true,
            provider: 'openai_compatible',
            baseUrl: 'https://qianfan.baidubce.com/v2',
            apiKey: 'qf-shared-fallback-5678',
            model: 'ernie-5.5-flash-preview',
          },
          providerKeys: {
            modelscope: 'ms-shared-key-1234',
            qianfan: 'qf-shared-fallback-5678',
          },
        },
        activeInviteGrant: {
          inviteId: 'inv_revoked01',
          label: '朋友共享',
          activatedAt: '2026-06-01T00:00:00.000Z',
          revocationUrl:
            'https://gist.githubusercontent.com/octocat/rev/raw/opendict-revocations.json',
        },
        issuedInvites: [
          {
            inviteId: 'inv_owned001',
            label: '我的邀请',
            createdAt: '2026-06-01T00:00:00.000Z',
            primaryHost: 'api-inference.modelscope.cn',
            primaryModel: 'Qwen/Qwen3.8-Flash-Next',
            includesCloudSync: false,
            status: 'active',
          },
        ],
        inviteRevocation: {
          revocationGistId: 'rev-gist-1',
          revocationRawUrl:
            'https://gist.githubusercontent.com/octocat/rev-gist-1/raw/opendict-revocations.json',
        },
      },
      testDb,
    );

    await revokeActiveInviteGrant(testDb);

    const after = await getSettings(testDb);
    expect(after.ai.apiKey).toBe('');
    expect(after.ai.fallback?.enabled).toBe(false);
    expect(after.ai.fallback?.apiKey).toBe('');
    expect(after.ai.providerKeys).toEqual({});
    expect(after.activeInviteGrant).toBeNull();

    // Non-credential user settings remain intact
    expect(after.accent).toBe('us');
    expect(after.theme).toBe('dark');
    expect(after.issuedInvites).toHaveLength(1);
    expect(after.inviteRevocation?.revocationGistId).toBe('rev-gist-1');
  });
});
