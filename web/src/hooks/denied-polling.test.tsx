/**
 * The pollers stop after a 401 or 403, do not retry it, and the Admin-only ones can be
 * switched off for other keys. Uses the app's own query defaults.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { queryClient as appQueryClient } from '@/api/query-client';
import { useApiSettings } from './use-api-settings';
import { useDebugStatus } from './use-debug';
import { useGameConfig, useServerConfigPaths } from './use-game-config';
import { useJobs } from './use-jobs';
import { useLogFiles } from './use-log-files';
import { useCurrentMetrics, useMetricsHistory } from './use-metrics';
import { useMods, useModUpdates } from './use-mods';
import { useBans, useKnownPlayers, useWhitelist } from './use-players';
import { useServerStatus } from './use-server-status';
import { useWorlds } from './use-worlds';

const TEN_MINUTES = 10 * 60 * 1000;

function stubFetch(status: number) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: status < 400,
    status,
    statusText: 'Answer',
    json: () =>
      Promise.resolve(
        status < 400 ? { status: 'ok', data: null } : { detail: { code: 'X', message: 'Refused' } }
      ),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function requestsInTenMinutes(useHook: () => unknown, status: number) {
  const fetchMock = stubFetch(status);
  const queryClient = new QueryClient({ defaultOptions: appQueryClient.getDefaultOptions() });
  const { unmount } = renderHook(useHook, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
  await act(() => vi.advanceTimersByTimeAsync(TEN_MINUTES));
  unmount();
  return fetchMock.mock.calls.length;
}

describe('polling with a refused key', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const pollers: [string, () => unknown][] = [
    ['useCurrentMetrics', () => useCurrentMetrics()],
    ['useMetricsHistory', () => useMetricsHistory(60)],
    ['useLogFiles', () => useLogFiles()],
    ['useJobs', useJobs],
    ['useDebugStatus', useDebugStatus],
    ['useApiSettings', useApiSettings],
    ['useGameConfig', useGameConfig],
    ['useServerConfigPaths', useServerConfigPaths],
    ['useMods', useMods],
    ['useModUpdates', useModUpdates],
    ['useKnownPlayers', useKnownPlayers],
    ['useWhitelist', useWhitelist],
    ['useBans', useBans],
    ['useServerStatus', useServerStatus],
    ['useWorlds', useWorlds],
  ];

  it.each(pollers)('%s asks once after a 403 or a 401, and polls otherwise', async (_, useHook) => {
    expect(await requestsInTenMinutes(useHook, 403)).toBe(1);
    expect(await requestsInTenMinutes(useHook, 401)).toBe(1);
    expect(await requestsInTenMinutes(useHook, 200)).toBeGreaterThan(5);
  });

  it.each<[string, () => unknown]>([
    ['useCurrentMetrics', () => useCurrentMetrics({ enabled: false })],
    ['useMetricsHistory', () => useMetricsHistory(60, { enabled: false })],
    ['useLogFiles', () => useLogFiles({ enabled: false })],
  ])('%s never asks when disabled', async (_, useHook) => {
    expect(await requestsInTenMinutes(useHook, 200)).toBe(0);
  });
});
