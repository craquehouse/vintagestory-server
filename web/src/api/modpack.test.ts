/**
 * Story 34.6: the modpack import client: the preview sends the file's own bytes, the import
 * the file's JSON as `pack` with its keys untouched.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError } from './errors';
import { MAX_MODPACK_BYTES, importModpack, previewModpack } from './modpack';

const BASE = 'http://localhost:8080/api/v1alpha1/mods/modpack';

function stubFetch(answer: { ok: boolean; status?: number; body: unknown }) {
  const fetchMock = vi
    .fn<(url: string, init: RequestInit) => Promise<unknown>>()
    .mockResolvedValue({
      ok: answer.ok,
      status: answer.status ?? 200,
      statusText: 'x',
      json: () => Promise.resolve(answer.body),
    });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('modpack API', () => {
  beforeEach(() => {
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('allows 8 MiB, as RiftLauncher', () => {
    expect(MAX_MODPACK_BYTES).toBe(8 * 1024 * 1024);
  });

  it.each(['active', 'empty'] as const)(
    'previews against %s with the file as the body and reads the answer in camelCase',
    async (against) => {
      const fetchMock = stubFetch({
        ok: true,
        body: {
          status: 'ok',
          data: {
            against,
            game_version: { pack: '1.21', installed: '1.22', comparison: 'older' },
            mods: [{ modid: 'carryon', pack_version: '1.0', blocked_reason: null }],
            settings: [
              { key: 'a_b/c.json', digest_matches: true, disk: { text_omitted: 'monitor' } },
            ],
          },
        },
      });
      const file = new File(['{"name":"x"}'], 'pack.json', { type: 'application/json' });
      const response = await previewModpack(file, against);
      const [url, init] = fetchMock.mock.calls[0];
      expect(url).toBe(`${BASE}/preview?against=${against}`);
      expect(init.method).toBe('POST');
      expect(init.body).toBe(file);
      expect(new Headers(init.headers).get('X-API-Key')).toBe('test-api-key');
      expect(response.data).toMatchObject({
        gameVersion: { comparison: 'older' },
        mods: [{ packVersion: '1.0', blockedReason: null }],
        // A settings key is a value: never changed
        settings: [{ key: 'a_b/c.json', digestMatches: true, disk: { textOmitted: 'monitor' } }],
      });
    }
  );

  it('throws a refusal with its field', async () => {
    stubFetch({
      ok: false,
      status: 422,
      body: {
        detail: {
          code: 'MODPACK_INVALID',
          message: 'mods[0].version: missing',
          field: 'mods[0].version',
        },
      },
    });
    const error = await previewModpack(new File(['{}'], 'p.json'), 'active').catch((e) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: 'MODPACK_INVALID',
      status: 422,
      details: { field: 'mods[0].version' },
    });
  });

  it('imports with the pack passed on as it is and the choices in snake_case', async () => {
    const fetchMock = stubFetch({
      ok: true,
      body: {
        status: 'ok',
        data: {
          done: [],
          failed: null,
          not_tried: [],
          settings: {
            written: [],
            unchanged: [],
            failed: null,
            not_tried: [],
            backup_folder: null,
          },
          pending_restart: false,
          missing_dependencies: [
            { modid: 'lib', version: '*', required_by: 'carryon', status: 'missing' },
          ],
        },
      },
    });
    const pack = {
      name: 'Friends',
      gameVersion: '1.22.7',
      mods: [{ modid: 'carryOn', version: '1.0.0', name: 'Carry On' }],
      servers: [{ id: 's', name: 'Home', host: 'h', port: 2, lastLaunched: -1 }],
    };
    const response = await importModpack({
      pack,
      fingerprint: 'f'.repeat(64),
      mods: [{ modid: 'carryOn' }, { modid: 'ruins', version: '0.6.4' }],
      settings: ['someMod/config.json'],
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${BASE}/import`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      pack,
      fingerprint: 'f'.repeat(64),
      mods: [{ modid: 'carryOn' }, { modid: 'ruins', version: '0.6.4' }],
      settings: ['someMod/config.json'],
    });
    expect(response.data).toMatchObject({
      notTried: [],
      settings: { backupFolder: null, notTried: [] },
      pendingRestart: false,
      missingDependencies: [{ requiredBy: 'carryon' }],
    });
  });
});
