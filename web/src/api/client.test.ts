import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  snakeToCamel,
  camelToSnake,
  apiClient,
  apiFetchFile,
  fileNameFromContentDisposition,
  getApiKey,
} from './client';
import { UnauthorizedError, ForbiddenError, ApiError } from './errors';

describe('snakeToCamel', () => {
  it('transforms snake_case keys to camelCase', () => {
    const input = { user_name: 'test', is_active: true };
    const expected = { userName: 'test', isActive: true };
    expect(snakeToCamel(input)).toEqual(expected);
  });

  it('handles nested objects', () => {
    const input = { outer_key: { inner_key: 'value' } };
    const expected = { outerKey: { innerKey: 'value' } };
    expect(snakeToCamel(input)).toEqual(expected);
  });

  it('handles arrays of objects', () => {
    const input = [{ user_id: 1 }, { user_id: 2 }];
    const expected = [{ userId: 1 }, { userId: 2 }];
    expect(snakeToCamel(input)).toEqual(expected);
  });

  it('handles deeply nested structures', () => {
    const input = {
      first_level: {
        second_level: {
          third_level: { deep_value: 'test' },
        },
      },
    };
    const expected = {
      firstLevel: {
        secondLevel: {
          thirdLevel: { deepValue: 'test' },
        },
      },
    };
    expect(snakeToCamel(input)).toEqual(expected);
  });

  it('handles arrays within objects', () => {
    const input = {
      user_list: [{ first_name: 'John' }, { first_name: 'Jane' }],
    };
    const expected = {
      userList: [{ firstName: 'John' }, { firstName: 'Jane' }],
    };
    expect(snakeToCamel(input)).toEqual(expected);
  });

  it('preserves primitive values', () => {
    expect(snakeToCamel('string')).toBe('string');
    expect(snakeToCamel(123)).toBe(123);
    expect(snakeToCamel(true)).toBe(true);
    expect(snakeToCamel(null)).toBe(null);
  });

  it('handles empty objects and arrays', () => {
    expect(snakeToCamel({})).toEqual({});
    expect(snakeToCamel([])).toEqual([]);
  });

  it('handles keys without underscores', () => {
    const input = { name: 'test', active: true };
    expect(snakeToCamel(input)).toEqual({ name: 'test', active: true });
  });

  it('leaves the strings in a list of restart times unchanged (Story 22.6)', () => {
    expect(snakeToCamel({ scheduled_restart_times: ['04:00', '16:00'] })).toEqual({
      scheduledRestartTimes: ['04:00', '16:00'],
    });
  });
});

describe('camelToSnake', () => {
  it('transforms camelCase keys to snake_case', () => {
    const input = { userName: 'test', isActive: true };
    const expected = { user_name: 'test', is_active: true };
    expect(camelToSnake(input)).toEqual(expected);
  });

  it('handles nested objects', () => {
    const input = { outerKey: { innerKey: 'value' } };
    const expected = { outer_key: { inner_key: 'value' } };
    expect(camelToSnake(input)).toEqual(expected);
  });

  it('handles arrays of objects', () => {
    const input = [{ userId: 1 }, { userId: 2 }];
    const expected = [{ user_id: 1 }, { user_id: 2 }];
    expect(camelToSnake(input)).toEqual(expected);
  });

  it('handles deeply nested structures', () => {
    const input = {
      firstLevel: {
        secondLevel: {
          thirdLevel: { deepValue: 'test' },
        },
      },
    };
    const expected = {
      first_level: {
        second_level: {
          third_level: { deep_value: 'test' },
        },
      },
    };
    expect(camelToSnake(input)).toEqual(expected);
  });

  it('preserves primitive values', () => {
    expect(camelToSnake('string')).toBe('string');
    expect(camelToSnake(123)).toBe(123);
    expect(camelToSnake(true)).toBe(true);
    expect(camelToSnake(null)).toBe(null);
  });

  it('handles keys without uppercase letters', () => {
    const input = { name: 'test', active: true };
    expect(camelToSnake(input)).toEqual({ name: 'test', active: true });
  });

  it('leaves the strings in a list value unchanged (Story 22.6)', () => {
    expect(camelToSnake({ value: ['04:00'] })).toEqual({ value: ['04:00'] });
  });
});

// Story 32.5: maps keyed by the game's own names pass through both transforms unchanged
describe('opaque keys', () => {
  const opaque = new Set(['world_options', 'world_config']);

  it('turns the field name into snake_case and leaves the keys inside its value', () => {
    expect(
      camelToSnake(
        { playStyle: 'exploration', worldOptions: { worldClimate: 'realistic', a_b: true } },
        opaque
      )
    ).toEqual({
      play_style: 'exploration',
      world_options: { worldClimate: 'realistic', a_b: true },
    });
  });

  it('turns the field name into camelCase and leaves the keys inside its value', () => {
    expect(
      snakeToCamel(
        { play_styles: [{ list_order: 1, world_config: { worldClimate: 'x', mod_key: 1 } }] },
        opaque
      )
    ).toEqual({ playStyles: [{ listOrder: 1, worldConfig: { worldClimate: 'x', mod_key: 1 } }] });
  });

  it('transforms everything without opaque keys, as before', () => {
    expect(camelToSnake({ worldOptions: { worldClimate: 'x' } })).toEqual({
      world_options: { world_climate: 'x' },
    });
  });
});

describe('apiClient', () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = { ...import.meta.env };

  beforeEach(() => {
    vi.resetAllMocks();
    // Set up environment variables for tests
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete window.__VSM_CONFIG__;
    // Restore original env
    Object.keys(import.meta.env).forEach((key) => {
      if (!(key in originalEnv)) {
        delete import.meta.env[key];
      }
    });
    Object.assign(import.meta.env, originalEnv);
  });

  // Story 32.5
  it('passes opaque fields on as they are in the body and the answer', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({ status: 'ok', data: { world_options: { worldClimate: 'x', a_b: 1 } } }),
    });
    globalThis.fetch = fetchMock;
    const result = await apiClient<{ data: unknown }>('/test', {
      method: 'POST',
      body: { worldOptions: { daysPerMonth: '6' }, keepOldSave: true },
      opaqueKeys: ['world_options'],
    });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(init.body))).toEqual({
      world_options: { daysPerMonth: '6' },
      keep_old_save: true,
    });
    expect(result.data).toEqual({ worldOptions: { worldClimate: 'x', a_b: 1 } });
    expect(init).not.toHaveProperty('opaqueKeys');
  });

  // Story 28.4 (Epic 28 ADR-6)
  describe('raw body', () => {
    function okFetch() {
      return vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: {} }),
      });
    }

    it('sends a Blob as is with its content type, not as JSON', async () => {
      const mockFetch = okFetch();
      globalThis.fetch = mockFetch;
      const file = new File(['bytes'], 'demo.zip', { type: 'application/zip' });

      await apiClient('/upload', { method: 'POST', rawBody: file });

      const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(init.body).toBe(file);
      const headers = new Headers(init.headers);
      expect(headers.get('Content-Type')).toBe('application/zip');
      expect(headers.get('X-API-Key')).toBe('test-api-key');
      expect(init).not.toHaveProperty('rawBody');
    });

    it('labels a Blob without a type as octet-stream', async () => {
      const mockFetch = okFetch();
      globalThis.fetch = mockFetch;

      await apiClient('/upload', { method: 'POST', rawBody: new Blob(['x']) });

      const [, init] = mockFetch.mock.calls[0] as [string, RequestInit];
      expect(new Headers(init.headers).get('Content-Type')).toBe('application/octet-stream');
    });
  });

  describe('header injection', () => {
    it('adds X-API-Key header to requests', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: {} }),
      });
      globalThis.fetch = mockFetch;

      await apiClient('/test');

      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [, options] = mockFetch.mock.calls[0];
      const headers = options.headers as Headers;
      expect(headers.get('X-API-Key')).toBe('test-api-key');
    });

    it('adds Content-Type header to requests', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: {} }),
      });
      globalThis.fetch = mockFetch;

      await apiClient('/test');

      const [, options] = mockFetch.mock.calls[0];
      const headers = options.headers as Headers;
      expect(headers.get('Content-Type')).toBe('application/json');
    });

    it('uses base URL from config', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: {} }),
      });
      globalThis.fetch = mockFetch;

      await apiClient('/api/v1/test');

      const [url] = mockFetch.mock.calls[0];
      expect(url).toBe('http://localhost:8080/api/v1/test');
    });

    it('uses empty string when VITE_API_KEY is not set', async () => {
      delete import.meta.env.VITE_API_KEY;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: {} }),
      });
      globalThis.fetch = mockFetch;

      await apiClient('/test');

      const [, options] = mockFetch.mock.calls[0];
      const headers = options.headers as Headers;
      expect(headers.get('X-API-Key')).toBe('');
    });

    describe('runtime configuration', () => {
      async function sentKey(): Promise<string | null> {
        const mockFetch = vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve({ status: 'ok', data: {} }),
        });
        globalThis.fetch = mockFetch;
        await apiClient('/test');
        const [, options] = mockFetch.mock.calls[0];
        return (options.headers as Headers).get('X-API-Key');
      }

      it('sends the runtime API key', async () => {
        delete import.meta.env.VITE_API_KEY;
        window.__VSM_CONFIG__ = { apiKey: 'runtime-key' };

        expect(await sentKey()).toBe('runtime-key');
      });

      it('prefers the runtime key over VITE_API_KEY', async () => {
        window.__VSM_CONFIG__ = { apiKey: 'runtime-key' };

        expect(await sentKey()).toBe('runtime-key');
      });

      it('falls back to VITE_API_KEY when the runtime key is empty', async () => {
        window.__VSM_CONFIG__ = { apiKey: '' };

        expect(await sentKey()).toBe('test-api-key');
      });

      it('falls back to VITE_API_KEY with the placeholder config', async () => {
        window.__VSM_CONFIG__ = {};

        expect(await sentKey()).toBe('test-api-key');
      });

      describe('getApiKey', () => {
        it('returns the runtime key', () => {
          window.__VSM_CONFIG__ = { apiKey: 'runtime-key' };

          expect(getApiKey()).toBe('runtime-key');
        });

        it('falls back to VITE_API_KEY', () => {
          window.__VSM_CONFIG__ = { apiKey: '' };

          expect(getApiKey()).toBe('test-api-key');
        });

        it('is empty when neither is set', () => {
          window.__VSM_CONFIG__ = { apiKey: '' };
          delete import.meta.env.VITE_API_KEY;

          expect(getApiKey()).toBe('');
        });
      });
    });
  });

  describe('response transformation', () => {
    it('transforms snake_case response keys to camelCase', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { user_name: 'john', is_admin: true },
          }),
      });
      globalThis.fetch = mockFetch;

      const result = await apiClient<{
        status: string;
        data: { userName: string; isAdmin: boolean };
      }>('/test');

      expect(result).toEqual({
        status: 'ok',
        data: { userName: 'john', isAdmin: true },
      });
    });
  });

  describe('transformResponse: false (Story 23.1)', () => {
    it('returns the response keys untouched', async () => {
      const body = { status: 'ok', data: { parse_error: null, content: { spawn_rate: 1 } } };
      const mockFetch = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(body) });
      globalThis.fetch = mockFetch;

      const result = await apiClient('/test', { transformResponse: false });

      expect(result).toEqual(body);
    });

    it('does not pass the option to fetch', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue({ ok: true, json: () => Promise.resolve({ status: 'ok', data: {} }) });
      globalThis.fetch = mockFetch;

      await apiClient('/test', { transformResponse: false });

      const init = mockFetch.mock.calls[0][1] as Record<string, unknown>;
      expect(init).not.toHaveProperty('transformResponse');
    });
  });

  describe('request body transformation', () => {
    it('transforms camelCase request body to snake_case', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: {} }),
      });
      globalThis.fetch = mockFetch;

      await apiClient('/test', {
        method: 'POST',
        body: { userName: 'john', isAdmin: true },
      });

      const [, options] = mockFetch.mock.calls[0];
      expect(JSON.parse(options.body)).toEqual({
        user_name: 'john',
        is_admin: true,
      });
    });
  });

  describe('error handling', () => {
    // Story 23.5: the save's 422 puts parse_error directly in the detail
    it("passes a detail's other keys on as details", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        statusText: 'Unprocessable',
        json: () =>
          Promise.resolve({
            detail: {
              code: 'CONFIG_FILE_INVALID',
              message: 'bad',
              parse_error: { message: 'x', line: 1, column: 2 },
            },
          }),
      });

      const error = await apiClient('/test').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).details).toEqual({
        parse_error: { message: 'x', line: 1, column: 2 },
      });
    });

    it('keeps an explicit details object as it is', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        statusText: 'Conflict',
        json: () => Promise.resolve({ detail: { code: 'X', message: 'm', details: { a: 1 } } }),
      });

      const error = await apiClient('/test').catch((e: unknown) => e);

      expect((error as ApiError).details).toEqual({ a: 1 });
    });

    it('has no details when the detail has only a code and a message', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        statusText: 'Conflict',
        json: () => Promise.resolve({ detail: { code: 'X', message: 'm' } }),
      });

      const error = await apiClient('/test').catch((e: unknown) => e);

      expect((error as ApiError).details).toBeUndefined();
    });

    it('throws UnauthorizedError for 401 responses', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        json: () =>
          Promise.resolve({
            detail: { code: 'UNAUTHORIZED', message: 'Invalid API key' },
          }),
      });
      globalThis.fetch = mockFetch;

      await expect(apiClient('/test')).rejects.toThrow(UnauthorizedError);
      await expect(apiClient('/test')).rejects.toThrow('Invalid API key');
    });

    it('throws ForbiddenError for 403 responses', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        json: () =>
          Promise.resolve({
            detail: { code: 'FORBIDDEN', message: 'Admin role required' },
          }),
      });
      globalThis.fetch = mockFetch;

      await expect(apiClient('/test')).rejects.toThrow(ForbiddenError);
      await expect(apiClient('/test')).rejects.toThrow('Admin role required');
    });

    it('throws ApiError for other error responses', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        json: () =>
          Promise.resolve({
            detail: { code: 'NOT_FOUND', message: 'Resource not found' },
          }),
      });
      globalThis.fetch = mockFetch;

      await expect(apiClient('/test')).rejects.toThrow(ApiError);
      await expect(apiClient('/test')).rejects.toThrow('Resource not found');
    });

    it('keeps structured error details on ApiError', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        statusText: 'Conflict',
        json: () =>
          Promise.resolve({
            detail: {
              code: 'MOD_CONFIRMATION_REQUIRED',
              message: 'Confirm to continue',
              details: { reasons: ['older'], compatibility: 'compatible' },
            },
          }),
      });

      const error = await apiClient('/test').catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe('MOD_CONFIRMATION_REQUIRED');
      expect((error as ApiError).details).toEqual({
        reasons: ['older'],
        compatibility: 'compatible',
      });
    });

    it('handles string detail in error response', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        json: () => Promise.resolve({ detail: 'Validation error occurred' }),
      });
      globalThis.fetch = mockFetch;

      await expect(apiClient('/test')).rejects.toThrow('Validation error occurred');
    });

    it('handles non-JSON error responses', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: () => Promise.reject(new Error('Not JSON')),
      });
      globalThis.fetch = mockFetch;

      await expect(apiClient('/test')).rejects.toThrow(ApiError);
      await expect(apiClient('/test')).rejects.toThrow('Internal Server Error');
    });

    it('uses UNKNOWN code when detail object has no code', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: () => Promise.resolve({ detail: { message: 'Something went wrong' } }),
      });
      globalThis.fetch = mockFetch;

      try {
        await apiClient('/test');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).code).toBe('UNKNOWN');
        expect((error as ApiError).message).toBe('Something went wrong');
      }
    });

    it('uses statusText when detail object has no message', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: () => Promise.resolve({ detail: { code: 'SERVER_ERROR' } }),
      });
      globalThis.fetch = mockFetch;

      try {
        await apiClient('/test');
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).code).toBe('SERVER_ERROR');
        expect((error as ApiError).message).toBe('Internal Server Error');
      }
    });
  });

  // Story 13.2: Version types transformation tests
  describe('version types transformation', () => {
    it('transforms VersionInfo from snake_case to camelCase', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              version: '1.21.6',
              filename: 'vs_server_linux-x64_1.21.6.tar.gz',
              filesize: '40.2 MB',
              md5: 'abc123',
              cdn_url: 'https://cdn.example.com/vs_server_1.21.6.tar.gz',
              local_url: '/downloads/vs_server_1.21.6.tar.gz',
              is_latest: true,
              channel: 'stable',
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const result = await apiClient<{
        status: string;
        data: {
          version: string;
          filename: string;
          filesize: string;
          md5: string;
          cdnUrl: string;
          localUrl: string;
          isLatest: boolean;
          channel: string;
        };
      }>('/api/v1alpha1/versions/1.21.6');

      expect(result.data).toEqual({
        version: '1.21.6',
        filename: 'vs_server_linux-x64_1.21.6.tar.gz',
        filesize: '40.2 MB',
        md5: 'abc123',
        cdnUrl: 'https://cdn.example.com/vs_server_1.21.6.tar.gz',
        localUrl: '/downloads/vs_server_1.21.6.tar.gz',
        isLatest: true,
        channel: 'stable',
      });
    });

    it('transforms VersionListResponse from snake_case to camelCase', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              versions: [
                {
                  version: '1.21.6',
                  filename: 'vs_server_1.21.6.tar.gz',
                  filesize: '40.2 MB',
                  md5: 'abc123',
                  cdn_url: 'https://cdn.example.com/stable/1.21.6',
                  local_url: '/downloads/stable/1.21.6',
                  is_latest: true,
                  channel: 'stable',
                },
                {
                  version: '1.21.5',
                  filename: 'vs_server_1.21.5.tar.gz',
                  filesize: '39.8 MB',
                  md5: 'def456',
                  cdn_url: 'https://cdn.example.com/stable/1.21.5',
                  local_url: '/downloads/stable/1.21.5',
                  is_latest: false,
                  channel: 'stable',
                },
              ],
              total: 2,
              cached: true,
              cached_at: '2026-01-12T10:00:00Z',
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const result = await apiClient<{
        status: string;
        data: {
          versions: Array<{
            version: string;
            cdnUrl: string;
            localUrl: string;
            isLatest: boolean;
          }>;
          total: number;
          cached: boolean;
          cachedAt: string;
        };
      }>('/api/v1alpha1/versions');

      expect(result.data.versions).toHaveLength(2);
      expect(result.data.versions[0].cdnUrl).toBe('https://cdn.example.com/stable/1.21.6');
      expect(result.data.versions[0].localUrl).toBe('/downloads/stable/1.21.6');
      expect(result.data.versions[0].isLatest).toBe(true);
      expect(result.data.versions[1].isLatest).toBe(false);
      expect(result.data.total).toBe(2);
      expect(result.data.cached).toBe(true);
      expect(result.data.cachedAt).toBe('2026-01-12T10:00:00Z');
    });

    it('transforms VersionDetailResponse from snake_case to camelCase', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              version: {
                version: '1.21.6',
                filename: 'vs_server_1.21.6.tar.gz',
                filesize: '40.2 MB',
                md5: 'abc123',
                cdn_url: 'https://cdn.example.com/1.21.6',
                local_url: '/downloads/1.21.6',
                is_latest: true,
                channel: 'stable',
              },
              cached: false,
              cached_at: null,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const result = await apiClient<{
        status: string;
        data: {
          version: {
            version: string;
            cdnUrl: string;
            localUrl: string;
            isLatest: boolean;
            channel: string;
          };
          cached: boolean;
          cachedAt: string | null;
        };
      }>('/api/v1alpha1/versions/1.21.6');

      expect(result.data.version.cdnUrl).toBe('https://cdn.example.com/1.21.6');
      expect(result.data.version.localUrl).toBe('/downloads/1.21.6');
      expect(result.data.version.isLatest).toBe(true);
      expect(result.data.version.channel).toBe('stable');
      expect(result.data.cached).toBe(false);
      expect(result.data.cachedAt).toBe(null);
    });
  });
});

// Story 34.5: the modpack download, the web's first file download
describe('apiFetchFile', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('sends the key and answers the body as it is, with the headers', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('{\n  "name": "x"\n}', {
        status: 200,
        headers: { 'Content-Disposition': 'attachment; filename="x.json"' },
      })
    );
    globalThis.fetch = fetchMock;

    const file = await apiFetchFile('/api/v1alpha1/mods/modpack?variant=all');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/modpack?variant=all');
    expect(new Headers(init.headers).get('X-API-Key')).toBe('test-api-key');
    expect(await file.blob.text()).toBe('{\n  "name": "x"\n}');
    expect(file.headers.get('Content-Disposition')).toBe('attachment; filename="x.json"');
  });

  it('throws an ApiError with the code and message of a refusal', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ detail: { code: 'MODPACK_TOO_LARGE', message: 'Over 8 MiB' } }),
          { status: 422, statusText: 'Unprocessable Content' }
        )
      );

    const error = await apiFetchFile('/x').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ code: 'MODPACK_TOO_LARGE', message: 'Over 8 MiB', status: 422 });
  });

  it('throws a ForbiddenError for 403', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ detail: { code: 'FORBIDDEN', message: 'Admin only' } }), {
        status: 403,
      })
    );

    const error = await apiFetchFile('/x').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as Error).message).toBe('Admin only');
  });
});

describe('fileNameFromContentDisposition', () => {
  it('reads a quoted ASCII name', () => {
    expect(fileNameFromContentDisposition('attachment; filename="Craquehouse.json"')).toBe(
      'Craquehouse.json'
    );
  });

  it('prefers the UTF-8 name over the ASCII stand-in', () => {
    expect(
      fileNameFromContentDisposition(
        `attachment; filename="Caf_ (Server).json"; filename*=UTF-8''Caf%C3%A9%20%28Server%29.json`
      )
    ).toBe('Café (Server).json');
  });

  it('falls back to the plain name when the UTF-8 name is malformed', () => {
    expect(
      fileNameFromContentDisposition(`attachment; filename="a.json"; filename*=UTF-8''%E0%A4`)
    ).toBe('a.json');
  });

  it('reads an unquoted name and unescapes a quoted one', () => {
    expect(fileNameFromContentDisposition('attachment; filename=pack.json')).toBe('pack.json');
    expect(fileNameFromContentDisposition('attachment; filename="a\\"b.json"')).toBe('a"b.json');
  });

  it('reads a parameter only at its start, not inside another name', () => {
    expect(
      fileNameFromContentDisposition('attachment; x-filename="evil.json"; filename="pack.json"')
    ).toBe('pack.json');
    expect(
      fileNameFromContentDisposition(`attachment; x-filename*=UTF-8''evil.json; filename=pack.json`)
    ).toBe('pack.json');
    expect(fileNameFromContentDisposition('attachment; x-filename=evil.json')).toBeNull();
  });

  it('makes the name safe: no path separators, control characters or edge dots', () => {
    expect(fileNameFromContentDisposition('attachment; filename="../../evil.json"')).toBe(
      '_.._evil.json'
    );
    expect(fileNameFromContentDisposition(`attachment; filename*=UTF-8''..%2F..%5Cx%0A.json`)).toBe(
      '_.._x_.json'
    );
  });

  it('falls back to the plain name, or null, when the safe name is empty', () => {
    expect(
      fileNameFromContentDisposition(`attachment; filename="pack.json"; filename*=UTF-8''..`)
    ).toBe('pack.json');
    expect(fileNameFromContentDisposition('attachment; filename=" . "')).toBeNull();
  });

  it('gives null without a header or a name', () => {
    expect(fileNameFromContentDisposition(null)).toBeNull();
    expect(fileNameFromContentDisposition('attachment')).toBeNull();
  });
});
