/**
 * Story 31.4: the worlds hooks: polling, the cache written from each change's answer,
 * no global toast, and the reset of every page's data when the active world changes.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { ApiError, ForbiddenError, UnauthorizedError } from '@/api/errors';
import { queryClient as appQueryClient } from '@/api/query-client';
import { queryKeys } from '@/api/query-keys';
import type { ApiResponse, World, WorldsData } from '@/api/types';
import { refusal, twoWorlds, world, worldsData, worldsResponse } from '../../tests/worlds';
import { rawWorldOptions, worldOptionsData } from '../../tests/world-options';
import {
  rawRecommendations,
  recommendationsData,
  terraPrety,
} from '../../tests/worldgen-recommendations';
import {
  WORLDS_CREATING_POLL_INTERVAL,
  WORLDS_POLL_INTERVAL,
  useActivateWorld,
  useCreateWorld,
  useDeleteWorld,
  useRefreshOnWorldChange,
  useResetWorld,
  useUpdateWorld,
  useWorldOptions,
  useWorldgenRecommendations,
  useWorlds,
  worldsPollInterval,
} from './use-worlds';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

/** A client with the app's defaults: the global mutation toast included. */
function appClient() {
  return new QueryClient({ defaultOptions: appQueryClient.getDefaultOptions() });
}

function wrapperFor(queryClient: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

function answer(worlds: World[]): ApiResponse<WorldsData> {
  return { status: 'ok', data: worldsData(worlds) };
}

describe('worldsPollInterval', () => {
  const ready = answer(twoWorlds());
  const creating = answer([...twoWorlds(), world({ id: 'new', state: 'creating' })]);

  it.each<[string, ApiResponse<WorldsData> | null | undefined, Error | null, number | false]>([
    ['ready worlds', ready, null, WORLDS_POLL_INTERVAL],
    ['a world being created', creating, null, WORLDS_CREATING_POLL_INTERVAL],
    ['no answer yet', undefined, null, WORLDS_POLL_INTERVAL],
    ['an answer without data', null, null, WORLDS_POLL_INTERVAL],
    ['a failed read', ready, new ApiError('X', 'boom', 500), WORLDS_POLL_INTERVAL],
    ['a 403', creating, new ForbiddenError('no'), false],
    ['a 401', ready, new UnauthorizedError('no'), false],
  ])('%s', (_, data, error, expected) => {
    expect(worldsPollInterval({ state: { data, error } })).toBe(expected);
  });

  it('is 2 s and 15 s', () => {
    expect(WORLDS_CREATING_POLL_INTERVAL).toBe(2_000);
    expect(WORLDS_POLL_INTERVAL).toBe(15_000);
  });

  it('tolerates data without a list', () => {
    const odd = { status: 'ok', data: {} } as ApiResponse<WorldsData>;
    expect(worldsPollInterval({ state: { data: odd, error: null } })).toBe(WORLDS_POLL_INTERVAL);
  });
});

describe('useWorlds polling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('polls every 2 s while a world is created, then every 15 s', async () => {
    let worlds: World[] = [...twoWorlds(), world({ id: 'new', state: 'creating' })];
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(worldsResponse(worlds)));
    vi.stubGlobal('fetch', fetchMock);
    renderHook(useWorlds, { wrapper: wrapperFor(appClient()) });

    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(fetchMock).toHaveBeenCalledTimes(3);

    worlds = twoWorlds().concat(world({ id: 'new' }));
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await act(() => vi.advanceTimersByTimeAsync(14_000));
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});

describe('the world changes', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let changeAnswer: () => unknown;
  let worlds: World[];

  beforeEach(() => {
    vi.mocked(toast.error).mockClear();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
    worlds = twoWorlds();
    changeAnswer = () => worldsResponse(worlds);
    fetchMock = vi
      .fn()
      .mockImplementation((_url: string, init?: RequestInit) =>
        Promise.resolve(init?.method ? changeAnswer() : worldsResponse(twoWorlds()))
      );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function renderChange<T>(useChange: () => T) {
    const queryClient = appClient();
    queryClient.setQueryData(queryKeys.worlds.all, answer(twoWorlds()));
    const view = renderHook(useChange, { wrapper: wrapperFor(queryClient) });
    return { queryClient, ...view };
  }

  const cases: [string, () => { mutate: (arg: never, options?: never) => void }, unknown][] = [
    ['create', useCreateWorld, { name: 'New', startFrom: 'blank' }],
    ['activate', useActivateWorld, 'test'],
    ['update', useUpdateWorld, { id: 'test', change: { primary: true } }],
    ['delete', useDeleteWorld, 'test'],
    ['reset', useResetWorld, { id: 'test', request: { seed: null }, active: false }],
  ];

  it.each(cases)('%s writes the answer into the cache', async (_, useChange, arg) => {
    worlds = [...twoWorlds('test'), world({ id: 'other', name: 'Other' })];
    changeAnswer = () => worldsResponse(worlds, { world_id: 'other' });
    const { result, queryClient } = renderChange(useChange);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    act(() => result.current.mutate(arg as never));

    await waitFor(() =>
      expect(queryClient.getQueryData(queryKeys.worlds.all)).toEqual(answer(worlds))
    );
    // The create's and the reset's worldId is not part of the list
    expect(
      queryClient.getQueryData<ApiResponse<WorldsData>>(queryKeys.worlds.all)?.data
    ).not.toHaveProperty('worldId');
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.worlds.all });
  });

  describe('the other queries a change makes stale (Story 32.5 review)', () => {
    const SERVER_CONFIG_KEYS = [
      { queryKey: queryKeys.config.file('serverconfig.json') },
      { queryKey: queryKeys.config.history('serverconfig.json'), exact: true },
      { queryKey: queryKeys.config.game },
    ];

    async function staleAfter<T extends { mutate: (arg: never) => void; isSuccess: boolean }>(
      useChange: () => T,
      arg: unknown
    ) {
      changeAnswer = () => worldsResponse(twoWorlds(), { world_id: 'test', old_save: null });
      const { result, queryClient } = renderChange(useChange);
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
      act(() => result.current.mutate(arg as never));
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      return invalidate.mock.calls.map(([filters]) => filters);
    }

    it('a new primary refetches the world options', async () => {
      const stale = await staleAfter(useUpdateWorld, { id: 'test', change: { primary: true } });
      expect(stale).toContainEqual({ queryKey: queryKeys.worldOptions.all });
    });

    it('a rename does not', async () => {
      const stale = await staleAfter(useUpdateWorld, { id: 'test', change: { name: 'New' } });
      expect(stale).not.toContainEqual({ queryKey: queryKeys.worldOptions.all });
    });

    it.each<[string, Record<string, unknown>]>([
      ['a new random seed', { seed: null }],
      ['a typed seed', { seed: '42' }],
      ['a play style', { playStyle: 'exploration' }],
      ['options', { worldOptions: { daysPerMonth: '3' } }],
      ['a height (Story 33.3)', { mapSizeY: 448 }],
    ])(
      "a reset of another world with %s refetches the world options, not the config's",
      async (_, request) => {
        const stale = await staleAfter(useResetWorld, { id: 'test', request, active: false });
        expect(stale).toContainEqual({ queryKey: queryKeys.worldOptions.all });
        for (const filters of SERVER_CONFIG_KEYS) expect(stale).not.toContainEqual(filters);
      }
    );

    it("a reset of the active world with a seed also refetches serverconfig.json's reads", async () => {
      const stale = await staleAfter(useResetWorld, {
        id: 'test',
        request: { seed: '42', keepOldSave: true },
        active: true,
      });
      expect(stale).toContainEqual({ queryKey: queryKeys.worldOptions.all });
      for (const filters of SERVER_CONFIG_KEYS) expect(stale).toContainEqual(filters);
    });

    it('a reset that keeps the seed and chooses nothing writes no config: nothing more', async () => {
      const stale = await staleAfter(useResetWorld, {
        id: 'test',
        request: { keepOldSave: true },
        active: true,
      });
      expect(stale).toEqual([{ queryKey: queryKeys.worlds.all }]);
    });

    it('the world options of every world are under the key a change refetches', async () => {
      const queryClient = appClient();
      queryClient.setQueryData(queryKeys.worldOptions.all, { status: 'ok' });
      queryClient.setQueryData(queryKeys.worldOptions.forWorld('test'), { status: 'ok' });
      await queryClient.invalidateQueries({ queryKey: queryKeys.worldOptions.all });
      expect(queryClient.getQueryState(queryKeys.worldOptions.all)?.isInvalidated).toBe(true);
      expect(
        queryClient.getQueryState(queryKeys.worldOptions.forWorld('test'))?.isInvalidated
      ).toBe(true);
    });
  });

  it.each(cases)('a failed %s shows no global toast', async (_, useChange, arg) => {
    changeAnswer = () => refusal(409, 'WORLD_BUSY', 'Busy');
    const { result } = renderChange(useChange);
    const onError = vi.fn();

    act(() => result.current.mutate(arg as never, { onError } as never));

    await waitFor(() => expect(onError).toHaveBeenCalled());
    expect(onError.mock.calls[0][0]).toMatchObject({ code: 'WORLD_BUSY', message: 'Busy' });
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('useRefreshOnWorldChange', () => {
  let active: 'main' | 'test';
  let gameRequests: number;

  beforeEach(() => {
    active = 'main';
    gameRequests = 0;
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.endsWith('/worlds')) return Promise.resolve(worldsResponse(twoWorlds(active)));
        return Promise.reject(new Error(`Unexpected request: ${url}`));
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /**
   * Seeds the role, the mods and the server status with no observer, and watches the
   * game settings with one, as a page on screen does.
   */
  async function renderWatcher() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(queryKeys.auth.me, { status: 'ok', data: { role: 'admin' } });
    queryClient.setQueryData(queryKeys.mods.all, { status: 'ok', data: { mods: [] } });
    queryClient.setQueryData(queryKeys.server.status, {
      status: 'ok',
      data: { state: 'installed' },
    });
    const view = renderHook(
      () => {
        useRefreshOnWorldChange();
        return useQuery({
          queryKey: queryKeys.config.game,
          queryFn: () => {
            gameRequests += 1;
            return Promise.resolve({ request: gameRequests });
          },
          staleTime: Infinity,
        });
      },
      { wrapper: wrapperFor(queryClient) }
    );
    await waitFor(() => expect(queryClient.getQueryData(queryKeys.worlds.all)).toBeDefined());
    await waitFor(() => expect(view.result.current.data).toEqual({ request: 1 }));
    return { queryClient, ...view };
  }

  function seeded(queryClient: QueryClient) {
    return {
      me: queryClient.getQueryData(queryKeys.auth.me),
      mods: queryClient.getQueryData(queryKeys.mods.all),
      status: queryClient.getQueryData(queryKeys.server.status),
    };
  }

  it('resets nothing on the first answer', async () => {
    const { queryClient } = await renderWatcher();
    expect(seeded(queryClient).mods).toBeDefined();
    expect(seeded(queryClient).status).toBeDefined();
    expect(gameRequests).toBe(1);
  });

  it('resets nothing on an answer with the same active world', async () => {
    const { queryClient } = await renderWatcher();
    await act(() => queryClient.refetchQueries({ queryKey: queryKeys.worlds.all }));
    expect(seeded(queryClient).mods).toBeDefined();
    expect(seeded(queryClient).status).toBeDefined();
    expect(gameRequests).toBe(1);
  });

  it('resets every other query when a change writes another active world', async () => {
    const { queryClient, result } = await renderWatcher();
    const reset = vi.spyOn(queryClient, 'resetQueries');

    act(() => {
      queryClient.setQueryData(queryKeys.worlds.all, answer(twoWorlds('test')));
    });

    await waitFor(() => expect(result.current.data).toEqual({ request: 2 }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(seeded(queryClient).mods).toBeUndefined();
    expect(seeded(queryClient).status).toBeUndefined();
    expect(seeded(queryClient).me).toEqual({ status: 'ok', data: { role: 'admin' } });
    expect(
      queryClient.getQueryData<ApiResponse<WorldsData>>(queryKeys.worlds.all)?.data.active
    ).toBe('test');
  });

  it('resets every other query when a poll sees a switch made elsewhere', async () => {
    const { queryClient, result } = await renderWatcher();
    active = 'test';

    await act(() => queryClient.refetchQueries({ queryKey: queryKeys.worlds.all }));

    await waitFor(() => expect(result.current.data).toEqual({ request: 2 }));
    expect(seeded(queryClient).mods).toBeUndefined();
    expect(seeded(queryClient).status).toBeUndefined();
    expect(seeded(queryClient).me).toBeDefined();
  });
});

// Story 32.5
describe('useWorldOptions', () => {
  beforeEach(() => {
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the world options under their own key, with the game keys as they are', async () => {
    const data = worldOptionsData();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ status: 'ok', data: rawWorldOptions(data) }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const queryClient = appClient();
    const { result } = renderHook(() => useWorldOptions(), { wrapper: wrapperFor(queryClient) });

    await waitFor(() => expect(result.current.data?.data).toEqual(data));
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1alpha1/world-options');
    expect(queryClient.getQueryData(queryKeys.worldOptions.all)).toEqual({ status: 'ok', data });
  });

  it("reads one world's own values under its own key with ?world=", async () => {
    const data = worldOptionsData({
      world: { ...worldOptionsData().primary, worldId: 'test', playStyle: 'exploration' },
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ status: 'ok', data: rawWorldOptions(data) }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const queryClient = appClient();
    const { result } = renderHook(() => useWorldOptions({ worldId: 'test' }), {
      wrapper: wrapperFor(queryClient),
    });

    await waitFor(() => expect(result.current.data?.data).toEqual(data));
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1alpha1/world-options?world=test');
    expect(queryClient.getQueryData(queryKeys.worldOptions.forWorld('test'))).toEqual({
      status: 'ok',
      data,
    });
    expect(queryClient.getQueryData(queryKeys.worldOptions.all)).toBeUndefined();
  });

  it('reads nothing while not enabled', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderHook(() => useWorldOptions({ enabled: false }), { wrapper: wrapperFor(appClient()) });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// Story 33.3
describe('useWorldgenRecommendations', () => {
  beforeEach(() => {
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reads one world's recommendations under its own key, with the game keys as they are", async () => {
    const data = recommendationsData([
      terraPrety({ worldOptions: { landformScale: '3', upheavel_commonness: '0' } }),
    ]);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ status: 'ok', data: rawRecommendations(data) }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const queryClient = appClient();
    const { result } = renderHook(() => useWorldgenRecommendations({ worldId: 'source' }), {
      wrapper: wrapperFor(queryClient),
    });

    await waitFor(() => expect(result.current.data?.data).toEqual(data));
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1alpha1/worldgen-recommendations?world=source');
    expect(queryClient.getQueryData(queryKeys.worldgenRecommendations.forWorld('source'))).toEqual({
      status: 'ok',
      data,
    });
  });

  it.each<[string, { worldId: string | undefined; enabled?: boolean }]>([
    ['without a world (a blank world has no mods)', { worldId: undefined }],
    ['with an empty world id', { worldId: '' }],
    ['while not enabled', { worldId: 'source', enabled: false }],
  ])('reads nothing %s', (_, options) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderHook(() => useWorldgenRecommendations(options), { wrapper: wrapperFor(appClient()) });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
