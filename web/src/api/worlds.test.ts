import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { activateWorld, createWorld, deleteWorld, fetchWorlds, updateWorld } from './worlds';

/** Story 31.4: the worlds API client. */

const BASE = 'http://localhost:8080/api/v1alpha1/worlds';

function stubFetch() {
  const fetchMock = vi
    .fn<(url: string, init: RequestInit) => Promise<unknown>>()
    .mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          data: {
            active: 'main',
            primary: 'main',
            worlds: [
              {
                id: 'main',
                name: 'Main',
                active: true,
                primary: true,
                state: 'ready',
                error: null,
                created_at: '2026-12-01T10:00:00Z',
                source: { start_from: 'existing', world_id: null },
                size_bytes: 2048,
                size_at: '2026-12-01T10:05:00Z',
              },
            ],
          },
        }),
    });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function call(fetchMock: ReturnType<typeof stubFetch>) {
  const [url, init] = fetchMock.mock.calls[0];
  return {
    url,
    method: init.method ?? 'GET',
    body: init.body ? JSON.parse(String(init.body)) : undefined,
  };
}

describe('worlds API', () => {
  beforeEach(() => {
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the list and turns its keys into camelCase', async () => {
    const fetchMock = stubFetch();
    const response = await fetchWorlds();
    expect(call(fetchMock)).toEqual({ url: BASE, method: 'GET', body: undefined });
    expect(response.data.worlds[0]).toMatchObject({
      createdAt: '2026-12-01T10:00:00Z',
      source: { startFrom: 'existing', worldId: null },
      sizeBytes: 2048,
      sizeAt: '2026-12-01T10:05:00Z',
    });
  });

  it('creates a world with a snake_case body', async () => {
    const fetchMock = stubFetch();
    await createWorld({
      name: 'Test',
      startFrom: 'mods',
      source: 'main',
      seed: '42',
      copyModConfig: false,
      copyPlayersFrom: 'main',
    });
    expect(call(fetchMock)).toEqual({
      url: BASE,
      method: 'POST',
      body: {
        name: 'Test',
        start_from: 'mods',
        source: 'main',
        seed: '42',
        copy_mod_config: false,
        copy_players_from: 'main',
      },
    });
  });

  it('activates a world', async () => {
    const fetchMock = stubFetch();
    await activateWorld('test-1');
    expect(call(fetchMock)).toEqual({
      url: `${BASE}/test-1/activate`,
      method: 'POST',
      body: undefined,
    });
  });

  it('renames a world and makes it primary', async () => {
    const fetchMock = stubFetch();
    await updateWorld('test-1', { name: 'New name' });
    await updateWorld('test-1', { primary: true });
    const [rename, primary] = fetchMock.mock.calls.map(([url, init]) => ({
      url,
      method: init.method,
      body: JSON.parse(String(init.body)),
    }));
    expect(rename).toEqual({ url: `${BASE}/test-1`, method: 'PATCH', body: { name: 'New name' } });
    expect(primary).toEqual({ url: `${BASE}/test-1`, method: 'PATCH', body: { primary: true } });
  });

  it('deletes a world with its id as confirm', async () => {
    const fetchMock = stubFetch();
    await deleteWorld('test-1');
    expect(call(fetchMock)).toEqual({
      url: `${BASE}/test-1?confirm=test-1`,
      method: 'DELETE',
      body: undefined,
    });
  });

  it('encodes the ids in the URL', async () => {
    const fetchMock = stubFetch();
    await activateWorld('a/b?c');
    await updateWorld('a/b?c', { name: 'x' });
    await deleteWorld('a/b?c');
    const urls = fetchMock.mock.calls.map(([url]) => url);
    expect(urls).toEqual([
      `${BASE}/a%2Fb%3Fc/activate`,
      `${BASE}/a%2Fb%3Fc`,
      `${BASE}/a%2Fb%3Fc?confirm=a%2Fb%3Fc`,
    ]);
  });
});
