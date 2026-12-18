/**
 * Story 31.4: the player count before a stop, restart or switch (`usePlayersOnline`).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { queryKeys } from '@/api/query-keys';
import type { ServerState } from '@/api/types';
import { usePlayersOnline } from './use-confirmed-restart';

function stubMetrics(answer: number | 'error' | 'pending') {
  const fetchMock = vi.fn().mockImplementation(() => {
    if (answer === 'pending') return new Promise(() => {});
    if (answer === 'error') return Promise.reject(new Error('no metrics'));
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve({ status: 'ok', data: { players_online: answer } }),
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderCount(
  serverState: ServerState | undefined,
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
) {
  return renderHook(() => usePlayersOnline({ enabled: true, serverState }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

describe('usePlayersOnline', () => {
  beforeEach(() => {
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is 0 when the game is stopped, whatever the metrics say', async () => {
    stubMetrics(3);
    const { result } = renderCount('installed');
    expect(result.current).toBe(0);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(result.current).toBe(0);
  });

  it("is the metrics' fresh count while the game runs", async () => {
    stubMetrics(3);
    const { result } = renderCount('running');
    await waitFor(() => expect(result.current).toBe(3));
  });

  it('is null while the metrics load', () => {
    stubMetrics('pending');
    const { result } = renderCount('running');
    expect(result.current).toBeNull();
  });

  it('is null when the metrics fail after a count was read', async () => {
    stubMetrics(3);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderCount('running', queryClient);
    await waitFor(() => expect(result.current).toBe(3));

    // The failed read keeps the last count in the cache. TanStack Query also marks it stale
    // then (a failed fetch invalidates the query), so `isError` and `isStale` both say null
    stubMetrics('error');
    await act(() => queryClient.refetchQueries({ queryKey: queryKeys.metrics.current }));
    expect(queryClient.getQueryState(queryKeys.metrics.current)?.status).toBe('error');
    await waitFor(() => expect(result.current).toBeNull());
  });

  it('is null when the count is stale', () => {
    stubMetrics('pending');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(
      queryKeys.metrics.current,
      { status: 'ok', data: { playersOnline: 3 } },
      { updatedAt: Date.now() - 5 * 60_000 }
    );
    const { result } = renderCount('running', queryClient);
    expect(result.current).toBeNull();
  });

  it('is null when the state is not known', () => {
    stubMetrics('pending');
    const { result } = renderCount(undefined);
    expect(result.current).toBeNull();
  });
});
