import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  activateWorld,
  createWorld,
  deleteWorld,
  fetchWorldOptions,
  fetchWorldgenRecommendations,
  fetchWorlds,
  resetWorld,
  updateWorld,
} from './worlds';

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
                source: { start_from: 'existing', world_id: null, name: null },
                size_bytes: 2048,
                size_at: '2026-12-01T10:05:00Z',
                reset_at: null,
                error_message: null,
                missing_dependencies: [
                  {
                    modid: 'carryonlib',
                    version: '1.0.0',
                    required_by: 'carryon',
                    status: 'missing',
                  },
                ],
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
      source: { startFrom: 'existing', worldId: null, name: null },
      sizeBytes: 2048,
      sizeAt: '2026-12-01T10:05:00Z',
      errorMessage: null,
      // Story 34.4
      missingDependencies: [
        { modid: 'carryonlib', version: '1.0.0', requiredBy: 'carryon', status: 'missing' },
      ],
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

  // Story 32.5: option codes go as the game writes them
  it('creates a world with a play style and options keyed as the game writes them', async () => {
    const fetchMock = stubFetch();
    await createWorld({
      name: 'Test',
      startFrom: 'blank',
      playStyle: 'exploration',
      worldOptions: { worldClimate: 'realistic', allowFallingBlocks: false },
    });
    expect(call(fetchMock).body).toEqual({
      name: 'Test',
      start_from: 'blank',
      play_style: 'exploration',
      world_options: { worldClimate: 'realistic', allowFallingBlocks: false },
    });
  });

  // Story 34.6: the modpack is the file's own JSON, so its keys reach the API unchanged
  it('creates a world from a modpack with the pack passed on as it is', async () => {
    const fetchMock = stubFetch();
    const modpack = {
      name: 'Friends',
      gameVersion: '1.22.7',
      mods: [{ modid: 'carryon', version: '2.0.0' }],
      servers: [{ id: 'a', name: 'Home', host: 'h', port: 1, lastLaunched: -1 }],
      settings: { 'carryOn/config.json': { sha256: 'a'.repeat(64), text: '{"maxWeight":1}' } },
    };
    await createWorld({
      name: 'Pack',
      startFrom: 'modpack',
      modpack,
      mods: [{ modid: 'carryon' }, { modid: 'betterRuins', version: '0.6.4' }],
      settings: ['carryOn/config.json'],
      seed: '7',
      mapSizeY: 384,
    });
    expect(call(fetchMock).body).toEqual({
      name: 'Pack',
      start_from: 'modpack',
      modpack,
      mods: [{ modid: 'carryon' }, { modid: 'betterRuins', version: '0.6.4' }],
      settings: ['carryOn/config.json'],
      seed: '7',
      map_size_y: 384,
    });
  });

  it('reads the world options with the game keys as they are', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          data: {
            available: true,
            reason: null,
            game_version: '1.22.7',
            play_styles: [
              {
                code: 'exploration',
                label: 'Exploration',
                description: null,
                lang_code: 'preset-exploration',
                world_type: 'standard',
                play_list_code: null,
                mods: [],
                list_order: 2,
                world_config: { worldClimate: 'realistic', some_mod_key: '1' },
              },
            ],
            categories: [],
            primary: {
              world_id: 'main',
              play_style: 'exploration',
              play_style_lang_code: null,
              world_type: 'standard',
              world_configuration: { daysPerMonth: '6', other_mod: true },
              map_size_y: 256,
            },
          },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const response = await fetchWorldOptions();
    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:8080/api/v1alpha1/world-options');
    expect(response.data.gameVersion).toBe('1.22.7');
    expect(response.data.playStyles[0]).toMatchObject({
      langCode: 'preset-exploration',
      listOrder: 2,
      worldConfig: { worldClimate: 'realistic', some_mod_key: '1' },
    });
    expect(response.data.primary).toEqual({
      worldId: 'main',
      playStyle: 'exploration',
      playStyleLangCode: null,
      worldType: 'standard',
      worldConfiguration: { daysPerMonth: '6', other_mod: true },
      mapSizeY: 256,
    });
  });

  it("asks for one world's own values with ?world=, its game keys as they are", async () => {
    const values = {
      world_id: 'test 1',
      play_style: 'wilderness',
      play_style_lang_code: 'wildernesssurvival',
      world_type: 'standard',
      world_configuration: { daysPerMonth: '3', other_mod: 1 },
      map_size_y: 448,
    };
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          data: {
            available: false,
            reason: 'The game is not installed',
            game_version: null,
            play_styles: [],
            categories: [],
            primary: { ...values, world_id: 'main' },
            world: values,
          },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const response = await fetchWorldOptions('test 1');
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://localhost:8080/api/v1alpha1/world-options?world=test%201'
    );
    expect(response.data.world).toEqual({
      worldId: 'test 1',
      playStyle: 'wilderness',
      playStyleLangCode: 'wildernesssurvival',
      worldType: 'standard',
      worldConfiguration: { daysPerMonth: '3', other_mod: 1 },
      mapSizeY: 448,
    });
  });

  it('asks for every worldgen recommendation, with no ?world', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          data: {
            world: null,
            game_version: null,
            recommendations: [],
            conflicts: [],
            override_error: 'worldgen-recommendations.json is not valid JSON',
          },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const response = await fetchWorldgenRecommendations();
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://localhost:8080/api/v1alpha1/worldgen-recommendations'
    );
    expect(response.data.overrideError).toBe('worldgen-recommendations.json is not valid JSON');
  });

  it("asks for one world's worldgen recommendations, its option codes as they are", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          data: {
            world: 'test 1',
            game_version: '1.22.7',
            recommendations: [
              {
                modid: 'terraprety',
                name: 'Terra Prety',
                source_url: 'https://mods.vintagestory.at/terraprety',
                checked_version: '7.11.2-pre.1',
                map_size_y: 448,
                world_options: { landformScale: '3', some_mod_option: true },
                note: 'A note',
                origin: 'shipped',
                installed_version: '7.11.2-pre.1',
                enabled: false,
                ignored: [{ code: 'upheavel_commonness', reason: 'Not offered' }],
              },
            ],
            conflicts: [
              {
                code: 'map_size_y',
                values: [{ modid: 'terraprety', name: 'Terra Prety', value: 448 }],
              },
            ],
            override_error: null,
          },
        }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const response = await fetchWorldgenRecommendations('test 1');
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://localhost:8080/api/v1alpha1/worldgen-recommendations?world=test%201'
    );
    expect(response.data).toEqual({
      world: 'test 1',
      gameVersion: '1.22.7',
      recommendations: [
        {
          modid: 'terraprety',
          name: 'Terra Prety',
          sourceUrl: 'https://mods.vintagestory.at/terraprety',
          checkedVersion: '7.11.2-pre.1',
          mapSizeY: 448,
          worldOptions: { landformScale: '3', some_mod_option: true },
          note: 'A note',
          origin: 'shipped',
          installedVersion: '7.11.2-pre.1',
          enabled: false,
          ignored: [{ code: 'upheavel_commonness', reason: 'Not offered' }],
        },
      ],
      conflicts: [
        { code: 'map_size_y', values: [{ modid: 'terraprety', name: 'Terra Prety', value: 448 }] },
      ],
      overrideError: null,
    });
  });

  it('resets a world with its id as confirm', async () => {
    const fetchMock = stubFetch();
    await resetWorld('test-1', {
      seed: null,
      playStyle: 'exploration',
      worldOptions: { daysPerMonth: '6' },
      keepOldSave: false,
    });
    expect(call(fetchMock)).toEqual({
      url: `${BASE}/test-1/reset`,
      method: 'POST',
      body: {
        confirm: 'test-1',
        seed: null,
        play_style: 'exploration',
        world_options: { daysPerMonth: '6' },
        keep_old_save: false,
      },
    });
  });

  it('leaves seed out of a reset that keeps it', async () => {
    const fetchMock = stubFetch();
    await resetWorld('a/b', {});
    expect(call(fetchMock)).toEqual({
      url: `${BASE}/a%2Fb/reset`,
      method: 'POST',
      body: { confirm: 'a/b' },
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
