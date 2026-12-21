/**
 * Story 34.6: the modpack import hooks: the preview keyed by the pick, no global toast, and
 * the queries an import changes refetched when it settles.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { toast } from 'sonner';
import { queryClient as appQueryClient } from '@/api/query-client';
import { queryKeys } from '@/api/query-keys';
import { useImportModpack, useModpackPreview } from './use-modpack';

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

function stubFetch(ok: boolean, body: unknown, status = ok ? 200 : 422) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok,
    status,
    statusText: 'x',
    json: () => Promise.resolve(body),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const REQUEST = { pack: { name: 'p' }, fingerprint: 'f', mods: [], settings: [] };

describe('useModpackPreview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('asks nothing without a file', () => {
    const fetchMock = stubFetch(true, {});
    renderHook(() => useModpackPreview(null, 'active'), { wrapper: wrapperFor(appClient()) });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('previews the picked file under a key of its pick', async () => {
    const fetchMock = stubFetch(true, { status: 'ok', data: { against: 'empty' } });
    const queryClient = appClient();
    const file = new File(['{}'], 'p.json');
    const { result } = renderHook(() => useModpackPreview({ file, pick: 3 }, 'empty'), {
      wrapper: wrapperFor(queryClient),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://localhost:8080/api/v1alpha1/mods/modpack/preview?against=empty'
    );
    expect(queryClient.getQueryData(queryKeys.mods.modpackImportPreview('empty', 3))).toEqual({
      status: 'ok',
      data: { against: 'empty' },
    });
  });

  it('does not send a refused file again', async () => {
    const fetchMock = stubFetch(false, { detail: { code: 'MODPACK_INVALID', message: 'bad' } });
    const { result } = renderHook(
      () => useModpackPreview({ file: new File(['{}'], 'p.json'), pick: 1 }, 'active'),
      { wrapper: wrapperFor(appClient()) }
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.error?.message).toBe('bad');
  });
});

describe('useImportModpack', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const CHANGED = [
    queryKeys.mods.all,
    queryKeys.mods.updateStatus,
    queryKeys.mods.unusedFiles,
    queryKeys.mods.detail('carryon'),
    queryKeys.mods.compare('other'),
    queryKeys.mods.modpackImportPreview('active', 1),
    // Epic 34 join: an import changes what an export (Story 34.5) would hold
    queryKeys.mods.modpackPreview('all'),
    queryKeys.mods.modpackPreview('server'),
    queryKeys.config.files('ModConfig'),
    queryKeys.config.file('ModConfig/a.json'),
    queryKeys.config.directories(),
  ];
  const UNCHANGED = [
    queryKeys.mods.lookup('carryon'),
    queryKeys.mods.tags,
    queryKeys.config.game,
    queryKeys.config.api,
  ];

  it.each([
    ['a success', true],
    ['a refusal', false],
  ])('refetches what an import changes after %s, with no global toast', async (_, ok) => {
    stubFetch(
      ok,
      ok
        ? { status: 'ok', data: {} }
        : { detail: { code: 'MODS_CHANGED', message: 'The mods changed' } },
      ok ? 200 : 409
    );
    const queryClient = appClient();
    for (const key of [...CHANGED, ...UNCHANGED]) {
      queryClient.setQueryData(key, { status: 'ok', data: {} });
    }
    const { result } = renderHook(() => useImportModpack(), { wrapper: wrapperFor(queryClient) });
    await act(async () => {
      await result.current.mutateAsync(REQUEST).catch(() => undefined);
    });
    const invalidated = (key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated;
    expect(CHANGED.map(invalidated)).toEqual(CHANGED.map(() => true));
    expect(UNCHANGED.map(invalidated)).toEqual(UNCHANGED.map(() => false));
    expect(toast.error).not.toHaveBeenCalled();
  });
});
