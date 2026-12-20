import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode } from 'react';
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { toast } from 'sonner';
import {
  useMods,
  useInstallMod,
  useEnableMod,
  useDisableMod,
  useRemoveMod,
  useModsCompatibility,
  useModsPendingRestart,
  useModUpdates,
  useCheckModUpdates,
  useChangeModVersion,
  useApplyAllModUpdates,
  useDeleteUnusedFile,
  useRescanMods,
  useAddModFromFileOrLink,
  useModComparison,
  useCopyModsFrom,
  useModpackExportPreview,
  useExportModpack,
} from './use-mods';
import { queryKeys } from '@/api/query-keys';
import { handleApiError } from '@/api/error-handler';
import { saveFile } from '@/lib/save-file';

vi.mock('@/lib/save-file', () => ({ saveFile: vi.fn() }));

// Create a fresh QueryClient for each test
function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

// Wrapper component for rendering hooks with QueryClientProvider
function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

// Mock mod data
const mockModsList = {
  status: 'ok',
  data: {
    mods: [
      {
        filename: 'smithingplus-1.0.0.zip',
        slug: 'smithingplus',
        version: '1.0.0',
        enabled: true,
        installed_at: '2025-01-01T00:00:00Z',
        name: 'Smithing Plus',
        authors: ['TestAuthor'],
        description: 'Enhanced smithing',
      },
      {
        filename: 'carrycapacity-2.0.0.zip',
        slug: 'carrycapacity',
        version: '2.0.0',
        enabled: false,
        installed_at: '2025-01-02T00:00:00Z',
        name: 'Carry Capacity',
        authors: null,
        description: null,
      },
    ],
    pending_restart: false,
  },
};

describe('useMods', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('query behavior', () => {
    it('fetches mods list from the correct endpoint', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsList),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useMods(), {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/mods',
        expect.objectContaining({
          headers: expect.any(Headers),
        })
      );
    });

    it('transforms snake_case response to camelCase', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsList),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useMods(), {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      // Verify camelCase transformation
      expect(result.current.data?.data.pendingRestart).toBe(false);
      expect(result.current.data?.data.mods[0].installedAt).toBe('2025-01-01T00:00:00Z');
    });

    it('provides loading state while fetching', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsList),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useMods(), {
        wrapper: createWrapper(queryClient),
      });

      expect(result.current.isLoading).toBe(true);

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.isLoading).toBe(false);
    });

    it('returns mods array and pending restart status', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsList),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useMods(), {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(result.current.data?.data.mods).toHaveLength(2);
      expect(result.current.data?.data.mods[0].slug).toBe('smithingplus');
      expect(result.current.data?.data.mods[1].slug).toBe('carrycapacity');
      expect(result.current.data?.data.pendingRestart).toBe(false);
    });
  });
});

describe('useInstallMod', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('one error toast (Story 21.4)', () => {
    it("shows only the caller's toast for a refused install", async () => {
      const message = "Mod 'newmod' is already installed.";
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        statusText: 'Conflict',
        json: () => Promise.resolve({ detail: { code: 'MOD_ALREADY_INSTALLED', message } }),
      });
      // Built like the app's query client: its default mutation onError shows a toast
      const queryClient = new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false, onError: (error) => handleApiError(error) },
        },
      });
      const { result } = renderHook(() => useInstallMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate(
          { slug: 'newmod' },
          {
            onError: (error) => {
              toast.error('Installation failed', { description: error.message });
            },
          }
        );
      });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Installation failed', { description: message });
    });
  });

  describe('update status after an install (Story 17.4)', () => {
    it('invalidates the update status, so the Installed list shows the new mod status', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'newmod',
              version: '1.5.0',
              filename: 'newmod-1.5.0.zip',
              compatibility: 'compatible',
              pending_restart: false,
            },
          }),
      });
      const queryClient = createTestQueryClient();
      queryClient.setQueryData(queryKeys.mods.updateStatus, { status: 'ok', data: { mods: [] } });
      const { result } = renderHook(() => useInstallMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate({ slug: 'newmod' });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(queryClient.getQueryState(queryKeys.mods.updateStatus)?.isInvalidated).toBe(true);
    });
  });

  describe('mutation behavior', () => {
    it('calls install endpoint with POST method and slug in body', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'newmod',
              version: '1.5.0',
              filename: 'newmod-1.5.0.zip',
              compatibility: 'compatible',
              pending_restart: true,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useInstallMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate({ slug: 'newmod' });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/mods',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ slug: 'newmod' }),
        })
      );
    });

    it('includes version in body when provided', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'newmod',
              version: '1.4.0',
              filename: 'newmod-1.4.0.zip',
              compatibility: 'compatible',
              pending_restart: true,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useInstallMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate({ slug: 'newmod', version: '1.4.0' });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/mods',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ slug: 'newmod', version: '1.4.0' }),
        })
      );
    });

    it('invalidates mods query on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'newmod',
              version: '1.5.0',
              filename: 'newmod-1.5.0.zip',
              compatibility: 'compatible',
              pending_restart: true,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useInstallMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate({ slug: 'newmod' });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['mods'], exact: true });
    });

    /**
     * Story 10.8 - Cross-tab state synchronization (AC: 3)
     *
     * This test verifies that installing a mod from the Browse tab
     * causes the Installed tab to update via cache invalidation.
     * Both tabs use useMods() which listens to queryKeys.mods.all.
     */
    it('triggers useMods subscribers to refetch after install (cross-tab sync)', async () => {
      // Initial empty mods list
      const emptyModsResponse = {
        status: 'ok',
        data: {
          mods: [],
          pending_restart: false,
        },
      };

      // Updated mods list after install
      const updatedModsResponse = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'newmod-1.5.0.zip',
              slug: 'newmod',
              version: '1.5.0',
              enabled: true,
              installed_at: '2025-01-15T00:00:00Z',
              name: 'New Mod',
              authors: ['TestAuthor'],
              description: 'A new mod',
            },
          ],
          pending_restart: true,
        },
      };

      let fetchCount = 0;
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.endsWith('/mods') && !url.includes('POST')) {
          fetchCount++;
          // First fetch returns empty, subsequent fetches return the installed mod
          return {
            ok: true,
            json: () => Promise.resolve(fetchCount === 1 ? emptyModsResponse : updatedModsResponse),
          };
        }
        // Install endpoint
        return {
          ok: true,
          json: () =>
            Promise.resolve({
              status: 'ok',
              data: {
                slug: 'newmod',
                version: '1.5.0',
                filename: 'newmod-1.5.0.zip',
                compatibility: 'compatible',
                pending_restart: true,
              },
            }),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Render useMods hook (simulates InstalledTab subscription)
      const { result: modsResult } = renderHook(() => useMods(), {
        wrapper: createWrapper(queryClient),
      });

      // Wait for initial fetch to complete
      await waitFor(() => expect(modsResult.current.isSuccess).toBe(true));
      expect(modsResult.current.data?.data.mods).toHaveLength(0);

      // Render useInstallMod hook (simulates BrowseTab install action)
      const { result: installResult } = renderHook(() => useInstallMod(), {
        wrapper: createWrapper(queryClient),
      });

      // Perform install
      await act(async () => {
        installResult.current.mutate({ slug: 'newmod', version: '1.5.0' });
      });

      await waitFor(() => expect(installResult.current.isSuccess).toBe(true));

      // Verify the mods list was refetched and now includes the new mod
      await waitFor(() => {
        expect(modsResult.current.data?.data.mods).toHaveLength(1);
        expect(modsResult.current.data?.data.mods[0].slug).toBe('newmod');
      });
    });
  });
});

describe('useEnableMod', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('mutation behavior', () => {
    it('calls enable endpoint with POST method', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'smithingplus',
              enabled: true,
              pending_restart: true,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useEnableMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate('smithingplus');
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/mods/smithingplus/enable',
        expect.objectContaining({
          method: 'POST',
        })
      );
    });

    it('performs optimistic update', async () => {
      // Initial mods with disabled mod
      const initialMods = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'testmod-1.0.0.zip',
              slug: 'testmod',
              version: '1.0.0',
              enabled: false,
              installed_at: '2025-01-01T00:00:00Z',
              name: 'Test Mod',
              authors: null,
              description: null,
            },
          ],
          pending_restart: false,
        },
      };

      let callCount = 0;
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        callCount++;
        if (url.includes('/enable')) {
          // Delay the enable response
          await new Promise((r) => setTimeout(r, 100));
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: { slug: 'testmod', enabled: true, pending_restart: true },
              }),
          };
        }
        // Initial mods fetch
        return {
          ok: true,
          json: () => Promise.resolve(initialMods),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Pre-populate the cache with initial mods
      queryClient.setQueryData(['mods'], {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'testmod-1.0.0.zip',
              slug: 'testmod',
              version: '1.0.0',
              enabled: false,
              installedAt: '2025-01-01T00:00:00Z',
              name: 'Test Mod',
              authors: null,
              description: null,
            },
          ],
          pendingRestart: false,
        },
      });

      const { result } = renderHook(() => useEnableMod(), {
        wrapper: createWrapper(queryClient),
      });

      // Start the mutation
      act(() => {
        result.current.mutate('testmod');
      });

      // Check optimistic update happened immediately
      await waitFor(() => {
        const cachedData = queryClient.getQueryData(['mods']) as {
          data: { mods: { enabled: boolean }[] };
        };
        expect(cachedData.data.mods[0].enabled).toBe(true);
      });
    });

    it('invalidates mods query on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'smithingplus',
              enabled: true,
              pending_restart: true,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useEnableMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate('smithingplus');
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['mods'], exact: true });
    });

    it('rolls back optimistic update on error', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/enable')) {
          // Simulate API error
          throw new Error('Network error');
        }
        return { ok: true, json: () => Promise.resolve(mockModsList) };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Pre-populate the cache with disabled mod
      const initialData = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'testmod-1.0.0.zip',
              slug: 'testmod',
              version: '1.0.0',
              enabled: false,
              installedAt: '2025-01-01T00:00:00Z',
              name: 'Test Mod',
              authors: null,
              description: null,
            },
          ],
          pendingRestart: false,
        },
      };
      queryClient.setQueryData(['mods'], initialData);

      const { result } = renderHook(() => useEnableMod(), {
        wrapper: createWrapper(queryClient),
      });

      // Trigger mutation
      act(() => {
        result.current.mutate('testmod');
      });

      // Wait for mutation to fail
      await waitFor(() => expect(result.current.isError).toBe(true));

      // Verify rollback - mod should still be disabled
      const cachedData = queryClient.getQueryData(['mods']) as {
        data: { mods: { enabled: boolean }[] };
      };
      expect(cachedData.data.mods[0].enabled).toBe(false);
    });
  });
});

describe('useDisableMod', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('mutation behavior', () => {
    it('calls disable endpoint with POST method', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'smithingplus',
              enabled: false,
              pending_restart: true,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useDisableMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate('smithingplus');
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/mods/smithingplus/disable',
        expect.objectContaining({
          method: 'POST',
        })
      );
    });

    it('performs optimistic update', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/disable')) {
          await new Promise((r) => setTimeout(r, 100));
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: { slug: 'testmod', enabled: false, pending_restart: true },
              }),
          };
        }
        return { ok: true, json: () => Promise.resolve(mockModsList) };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Pre-populate the cache with enabled mod
      queryClient.setQueryData(['mods'], {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'testmod-1.0.0.zip',
              slug: 'testmod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2025-01-01T00:00:00Z',
              name: 'Test Mod',
              authors: null,
              description: null,
            },
          ],
          pendingRestart: false,
        },
      });

      const { result } = renderHook(() => useDisableMod(), {
        wrapper: createWrapper(queryClient),
      });

      act(() => {
        result.current.mutate('testmod');
      });

      // Check optimistic update
      await waitFor(() => {
        const cachedData = queryClient.getQueryData(['mods']) as {
          data: { mods: { enabled: boolean }[] };
        };
        expect(cachedData.data.mods[0].enabled).toBe(false);
      });
    });

    it('rolls back optimistic update on error', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/disable')) {
          // Simulate API error
          throw new Error('Network error');
        }
        return { ok: true, json: () => Promise.resolve(mockModsList) };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Pre-populate the cache with enabled mod
      const initialData = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'testmod-1.0.0.zip',
              slug: 'testmod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2025-01-01T00:00:00Z',
              name: 'Test Mod',
              authors: null,
              description: null,
            },
          ],
          pendingRestart: false,
        },
      };
      queryClient.setQueryData(['mods'], initialData);

      const { result } = renderHook(() => useDisableMod(), {
        wrapper: createWrapper(queryClient),
      });

      // Trigger mutation
      act(() => {
        result.current.mutate('testmod');
      });

      // Wait for mutation to fail
      await waitFor(() => expect(result.current.isError).toBe(true));

      // Verify rollback - mod should still be enabled
      const cachedData = queryClient.getQueryData(['mods']) as {
        data: { mods: { enabled: boolean }[] };
      };
      expect(cachedData.data.mods[0].enabled).toBe(true);
    });

    it('invalidates mods query on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'smithingplus',
              enabled: false,
              pending_restart: true,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useDisableMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate('smithingplus');
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['mods'], exact: true });
    });
  });
});

describe('useRemoveMod', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('mutation behavior', () => {
    it('calls remove endpoint with DELETE method', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'smithingplus',
              pending_restart: true,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useRemoveMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate('smithingplus');
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/mods/smithingplus',
        expect.objectContaining({
          method: 'DELETE',
        })
      );
    });

    it('performs optimistic update (removes mod from list)', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/mods/testmod') && !url.includes('/lookup')) {
          await new Promise((r) => setTimeout(r, 100));
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: { slug: 'testmod', pending_restart: true },
              }),
          };
        }
        return { ok: true, json: () => Promise.resolve(mockModsList) };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Pre-populate the cache with two mods
      queryClient.setQueryData(['mods'], {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'testmod-1.0.0.zip',
              slug: 'testmod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2025-01-01T00:00:00Z',
              name: 'Test Mod',
              authors: null,
              description: null,
            },
            {
              filename: 'othermod-1.0.0.zip',
              slug: 'othermod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2025-01-02T00:00:00Z',
              name: 'Other Mod',
              authors: null,
              description: null,
            },
          ],
          pendingRestart: false,
        },
      });

      const { result } = renderHook(() => useRemoveMod(), {
        wrapper: createWrapper(queryClient),
      });

      act(() => {
        result.current.mutate('testmod');
      });

      // Check optimistic update - testmod should be removed
      await waitFor(() => {
        const cachedData = queryClient.getQueryData(['mods']) as {
          data: { mods: { slug: string }[] };
        };
        expect(cachedData.data.mods).toHaveLength(1);
        expect(cachedData.data.mods[0].slug).toBe('othermod');
      });
    });

    it('invalidates mods query on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'smithingplus',
              pending_restart: true,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useRemoveMod(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate('smithingplus');
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['mods'], exact: true });
    });

    it('rolls back optimistic update on error', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/mods/testmod') && !url.includes('/lookup')) {
          // Simulate API error
          throw new Error('Network error');
        }
        return { ok: true, json: () => Promise.resolve(mockModsList) };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Pre-populate the cache with two mods
      const initialData = {
        status: 'ok',
        data: {
          mods: [
            {
              filename: 'testmod-1.0.0.zip',
              slug: 'testmod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2025-01-01T00:00:00Z',
              name: 'Test Mod',
              authors: null,
              description: null,
            },
            {
              filename: 'othermod-1.0.0.zip',
              slug: 'othermod',
              version: '1.0.0',
              enabled: true,
              installedAt: '2025-01-02T00:00:00Z',
              name: 'Other Mod',
              authors: null,
              description: null,
            },
          ],
          pendingRestart: false,
        },
      };
      queryClient.setQueryData(['mods'], initialData);

      const { result } = renderHook(() => useRemoveMod(), {
        wrapper: createWrapper(queryClient),
      });

      // Trigger mutation
      act(() => {
        result.current.mutate('testmod');
      });

      // Wait for mutation to fail
      await waitFor(() => expect(result.current.isError).toBe(true));

      // Verify rollback - both mods should still be in the list
      const cachedData = queryClient.getQueryData(['mods']) as {
        data: { mods: { slug: string }[] };
      };
      expect(cachedData.data.mods).toHaveLength(2);
      expect(cachedData.data.mods[0].slug).toBe('testmod');
      expect(cachedData.data.mods[1].slug).toBe('othermod');
    });
  });
});

describe('useModsPendingRestart', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns false when no data is available', async () => {
    const mockFetch = vi.fn().mockImplementation(async () => {
      // Delay the response to keep the hook in loading state
      await new Promise((r) => setTimeout(r, 100));
      return {
        ok: true,
        json: () => Promise.resolve(mockModsList),
      };
    });
    globalThis.fetch = mockFetch;

    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useModsPendingRestart(), {
      wrapper: createWrapper(queryClient),
    });

    // Before data is loaded, should return false
    expect(result.current).toBe(false);
  });

  it('returns pending restart status from mods data', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          data: {
            mods: [],
            pending_restart: true,
          },
        }),
    });
    globalThis.fetch = mockFetch;

    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useModsPendingRestart(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => expect(result.current).toBe(true));
  });
});

/**
 * VSS-j3c: Tests for useModsCompatibility hook
 *
 * This hook fetches compatibility status for multiple installed mods
 * by making parallel lookup queries for each slug.
 */
describe('useModsCompatibility', () => {
  const originalFetch = globalThis.fetch;
  const installed = (...slugs: string[]) => slugs.map((slug) => ({ slug, version: '1.0.0' }));

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('query behavior', () => {
    it.each([
      [404, 1],
      [500, 2],
    ])('after a %i, asks %i time(s) in all', async (status, calls) => {
      vi.useFakeTimers();
      try {
        const mockFetch = vi.fn().mockResolvedValue({
          ok: false,
          status,
          statusText: 'Refused',
          json: () => Promise.resolve({ detail: { code: 'X', message: 'Refused' } }),
        });
        globalThis.fetch = mockFetch;

        const { result } = renderHook(() => useModsCompatibility(installed('localmod')), {
          wrapper: createWrapper(createTestQueryClient()),
        });
        await act(() => vi.advanceTimersByTimeAsync(30_000));

        expect(mockFetch).toHaveBeenCalledTimes(calls);
        expect(result.current.compatibilityMap.get('localmod')).toBe('not_verified');
      } finally {
        vi.useRealTimers();
      }
    });

    it('fetches compatibility for all provided slugs', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/lookup/mod1')) {
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: {
                  slug: 'mod1',
                  name: 'Mod 1',
                  compatibility: {
                    status: 'compatible',
                    game_version: '1.21.3',
                    mod_version: '1.0.0',
                    message: 'Compatible',
                  },
                },
              }),
          };
        }
        if (url.includes('/lookup/mod2')) {
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: {
                  slug: 'mod2',
                  name: 'Mod 2',
                  compatibility: {
                    status: 'incompatible',
                    game_version: '1.21.3',
                    mod_version: '2.0.0',
                    message: 'Not compatible with server version',
                  },
                },
              }),
          };
        }
        return { ok: false, status: 404 };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useModsCompatibility(installed('mod1', 'mod2')), {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => expect(result.current.isAllFetched).toBe(true));

      expect(result.current.compatibilityMap.get('mod1')).toBe('compatible');
      expect(result.current.compatibilityMap.get('mod2')).toBe('incompatible');
    });

    it('keeps the same maps until an answer changes', async () => {
      const answer = (status: string) =>
        vi.fn().mockImplementation(() =>
          Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: { slug: 'mod1', side: 'Both', compatibility: { status } },
              }),
          })
        );
      globalThis.fetch = answer('compatible');
      const queryClient = createTestQueryClient();
      const mods = installed('mod1');
      const { result, rerender } = renderHook(() => useModsCompatibility(mods), {
        wrapper: createWrapper(queryClient),
      });
      await waitFor(() => expect(result.current.isAllFetched).toBe(true));
      const { compatibilityMap, compatibilityDetails, sideMap } = result.current;

      rerender();
      // A refetch with the same answer is no change either
      await act(() => queryClient.refetchQueries());

      expect(result.current.compatibilityMap).toBe(compatibilityMap);
      expect(result.current.compatibilityDetails).toBe(compatibilityDetails);
      expect(result.current.sideMap).toBe(sideMap);

      globalThis.fetch = answer('incompatible');
      await act(() => queryClient.refetchQueries());

      await waitFor(() => expect(result.current.compatibilityMap.get('mod1')).toBe('incompatible'));
      expect(result.current.compatibilityMap).not.toBe(compatibilityMap);
    });

    it('returns empty map for empty slug array', async () => {
      const mockFetch = vi.fn();
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useModsCompatibility([]), {
        wrapper: createWrapper(queryClient),
      });

      // Should not be loading with empty array
      expect(result.current.isLoading).toBe(false);
      expect(result.current.compatibilityMap.size).toBe(0);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('handles mixed success and failure gracefully', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/lookup/goodmod')) {
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: {
                  slug: 'goodmod',
                  name: 'Good Mod',
                  compatibility: {
                    status: 'not_verified',
                    game_version: '1.21.3',
                    mod_version: '1.0.0',
                    message: 'Not verified for current version',
                  },
                },
              }),
          };
        }
        // badmod lookup fails - throw error to properly simulate API failure
        throw new Error('Not found');
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useModsCompatibility(installed('goodmod', 'badmod')), {
        wrapper: createWrapper(queryClient),
      });

      // Wait for all queries to finish (either success or error after retries)
      await waitFor(
        () => {
          expect(result.current.isAllFetched).toBe(true);
        },
        { timeout: 5000 }
      );

      // goodmod should have its status
      expect(result.current.compatibilityMap.get('goodmod')).toBe('not_verified');
      // Story 24.7 review: a settled failure (404) reads as not verified, as its badge
      // shows, so the "Not verified" filter finds it; it has no details
      expect(result.current.compatibilityMap.get('badmod')).toBe('not_verified');
      expect(result.current.compatibilityDetails.has('badmod')).toBe(false);
    });

    it('reports loading state while queries are in flight', async () => {
      let resolvePromise: () => void;
      const delayPromise = new Promise<void>((resolve) => {
        resolvePromise = resolve;
      });

      const mockFetch = vi.fn().mockImplementation(async () => {
        await delayPromise;
        return {
          ok: true,
          json: () =>
            Promise.resolve({
              status: 'ok',
              data: {
                slug: 'slowmod',
                name: 'Slow Mod',
                compatibility: {
                  status: 'compatible',
                  game_version: '1.21.3',
                  mod_version: '1.0.0',
                  message: 'Compatible',
                },
              },
            }),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useModsCompatibility(installed('slowmod')), {
        wrapper: createWrapper(queryClient),
      });

      // Should be loading initially
      expect(result.current.isLoading).toBe(true);
      expect(result.current.isAllFetched).toBe(false);

      // Resolve the fetch
      await act(async () => {
        resolvePromise!();
      });

      await waitFor(() => expect(result.current.isAllFetched).toBe(true));
      expect(result.current.isLoading).toBe(false);
    });

    it('caches results and does not refetch for same slugs', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'cachedmod',
              name: 'Cached Mod',
              compatibility: {
                status: 'compatible',
                game_version: '1.21.3',
                mod_version: '1.0.0',
                message: 'Compatible',
              },
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // First render
      const { result: result1 } = renderHook(() => useModsCompatibility(installed('cachedmod')), {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => expect(result1.current.isAllFetched).toBe(true));

      const fetchCountAfterFirst = mockFetch.mock.calls.length;

      // Second render with same slugs
      const { result: result2 } = renderHook(() => useModsCompatibility(installed('cachedmod')), {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => expect(result2.current.isAllFetched).toBe(true));

      // Should not have made additional fetch calls due to caching
      expect(mockFetch.mock.calls.length).toBe(fetchCountAfterFirst);
      expect(result2.current.compatibilityMap.get('cachedmod')).toBe('compatible');
    });

    it('extracts side information from mod lookup data', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/lookup/clientmod')) {
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: {
                  slug: 'clientmod',
                  name: 'Client Mod',
                  side: 'Client',
                  compatibility: {
                    status: 'compatible',
                    game_version: '1.21.3',
                    mod_version: '1.0.0',
                    message: 'Compatible',
                  },
                },
              }),
          };
        }
        if (url.includes('/lookup/servermod')) {
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: {
                  slug: 'servermod',
                  name: 'Server Mod',
                  side: 'Server',
                  compatibility: {
                    status: 'compatible',
                    game_version: '1.21.3',
                    mod_version: '2.0.0',
                    message: 'Compatible',
                  },
                },
              }),
          };
        }
        return { ok: false, status: 404 };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(
        () => useModsCompatibility(installed('clientmod', 'servermod')),
        {
          wrapper: createWrapper(queryClient),
        }
      );

      await waitFor(() => expect(result.current.isAllFetched).toBe(true));

      // Verify both compatibility and side maps are populated
      expect(result.current.compatibilityMap.get('clientmod')).toBe('compatible');
      expect(result.current.compatibilityMap.get('servermod')).toBe('compatible');
      expect(result.current.sideMap.get('clientmod')).toBe('Client');
      expect(result.current.sideMap.get('servermod')).toBe('Server');
    });
  });

  describe('installed release (Story 16.3)', () => {
    it('asks about each installed version and keeps the full compatibility', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              slug: 'playercorpse',
              name: 'Player Corpse',
              compatibility: {
                status: 'incompatible',
                game_version: '1.22.7',
                mod_version: '1.11.1',
                message: 'Last supported game version: 1.21.1.',
                latest_supported_game_version: '1.21.1',
              },
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(
        () => useModsCompatibility([{ slug: 'playercorpse', version: '1.11.1' }]),
        { wrapper: createWrapper(queryClient) }
      );

      await waitFor(() => expect(result.current.isAllFetched).toBe(true));

      expect(mockFetch.mock.calls[0][0]).toBe(
        'http://localhost:8080/api/v1alpha1/mods/lookup/playercorpse?version=1.11.1'
      );
      expect(result.current.compatibilityMap.get('playercorpse')).toBe('incompatible');
      expect(result.current.compatibilityDetails.get('playercorpse')).toEqual({
        status: 'incompatible',
        gameVersion: '1.22.7',
        modVersion: '1.11.1',
        message: 'Last supported game version: 1.21.1.',
        latestSupportedGameVersion: '1.21.1',
      });
      // Cached apart from the detail page's lookup of the newest release
      expect(
        queryClient.getQueryData(['mods', 'lookup', 'playercorpse', { version: '1.11.1' }])
      ).toBeDefined();
      expect(queryClient.getQueryData(['mods', 'lookup', 'playercorpse'])).toBeUndefined();
    });
  });
});

describe('mod update hooks', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function mockOk(data: unknown) {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ status: 'ok', data }),
    });
    globalThis.fetch = mockFetch;
    return mockFetch;
  }

  it('useModUpdates fetches the update status under its own key', async () => {
    const mockFetch = mockOk({
      game_version: '1.22.7',
      checked_at: null,
      update_count: 0,
      mods: [],
    });
    const queryClient = createTestQueryClient();

    const { result } = renderHook(() => useModUpdates(), {
      wrapper: createWrapper(queryClient),
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockFetch.mock.calls[0][0]).toBe('http://localhost:8080/api/v1alpha1/mods/updates');
    expect(result.current.data?.data.gameVersion).toBe('1.22.7');
    expect(queryClient.getQueryData(['mods', '@updates'])).toBeDefined();
  });

  it('useCheckModUpdates posts and invalidates only the update status', async () => {
    const mockFetch = mockOk({
      game_version: '1.22.7',
      checked_at: '2026-11-09T00:00:00Z',
      update_count: 0,
      mods: [],
      check: { checked: 0, failed: 0, failed_slugs: [] },
    });
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useCheckModUpdates(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      result.current.mutate();
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(mockFetch.mock.calls[0][1].method).toBe('POST');
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['mods', '@updates'] });
    expect(invalidateSpy).not.toHaveBeenCalledWith({ queryKey: ['mods'], exact: true });
  });

  it('useChangeModVersion puts the version and invalidates mod queries', async () => {
    const mockFetch = mockOk({
      slug: 'carryon',
      previous_version: '1.14.1',
      version: '1.14.3',
      filename: 'carryon_1.14.3.zip',
      compatibility: 'compatible',
      changed: true,
      pending_restart: true,
    });
    const queryClient = createTestQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    const { result } = renderHook(() => useChangeModVersion(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      result.current.mutate({ slug: 'carryon', version: '1.14.3', confirm: true });
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    const [url, options] = mockFetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/carryon/version');
    expect(JSON.parse(options.body)).toEqual({ version: '1.14.3', confirm: true });
    expect(result.current.data?.data.pendingRestart).toBe(true);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['mods'], exact: true });
  });

  function conflictWithGlobalHandler() {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      statusText: 'Conflict',
      json: () =>
        Promise.resolve({
          detail: { code: 'MOD_CONFIRMATION_REQUIRED', message: 'Confirm', details: {} },
        }),
    });
    const globalOnError = vi.fn();
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false, onError: globalOnError } },
    });
    return { globalOnError, wrapper: createWrapper(queryClient) };
  }

  it('useCheckModUpdates leaves error reporting to its caller', async () => {
    const { globalOnError, wrapper } = conflictWithGlobalHandler();
    const { result } = renderHook(() => useCheckModUpdates(), { wrapper });

    await act(async () => {
      result.current.mutate();
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(globalOnError).not.toHaveBeenCalled();
  });

  it('useChangeModVersion does not refetch after a confirmation request', async () => {
    conflictWithGlobalHandler(); // mocks a 409 MOD_CONFIRMATION_REQUIRED response
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useChangeModVersion(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      result.current.mutate({ slug: 'carryon', version: '1.14.0' });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it('useChangeModVersion refetches after a failed change', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      json: () =>
        Promise.resolve({ detail: { code: 'MOD_VERSION_CHANGE_FAILED', message: 'disk' } }),
    });
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useChangeModVersion(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      result.current.mutate({ slug: 'carryon', version: '1.14.0' });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['mods'], exact: true });
  });

  it('useApplyAllModUpdates posts and refetches mod queries even on failure', async () => {
    const { globalOnError } = conflictWithGlobalHandler();
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { retry: false, onError: globalOnError } },
    });
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useApplyAllModUpdates(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      result.current.mutate();
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    const [url, options] = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/updates/apply-all');
    expect(options.method).toBe('POST');
    expect(globalOnError).not.toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['mods'], exact: true });
  });

  it('useChangeModVersion leaves error reporting to its caller', async () => {
    const { globalOnError, wrapper } = conflictWithGlobalHandler();
    const { result } = renderHook(() => useChangeModVersion(), { wrapper });

    await act(async () => {
      result.current.mutate({ slug: 'carryon', version: '1.14.0' });
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(globalOnError).not.toHaveBeenCalled();
  });
});

// Story 17.3 review (AC 8): the hooks' own onError replaces the query client's default
// one, so they report the error themselves after rolling back.
describe('enable, disable and remove report errors', () => {
  const originalFetch = globalThis.fetch;
  const BUSY =
    "Another operation on mod 'smithingplus' is in progress. Try again when it has finished.";

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  function failWith(status: number, code: string, message: string) {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status,
      statusText: 'Error',
      json: () => Promise.resolve({ detail: { code, message } }),
    });
  }

  const hooks = [
    { name: 'useEnableMod', useHook: useEnableMod },
    { name: 'useDisableMod', useHook: useDisableMod },
    { name: 'useRemoveMod', useHook: useRemoveMod },
  ] as const;

  for (const { name, useHook } of hooks) {
    it(`${name} rolls back and shows the API message for a busy mod`, async () => {
      failWith(409, 'MOD_OPERATION_IN_PROGRESS', BUSY);
      const queryClient = createTestQueryClient();
      queryClient.setQueryData(['mods'], mockModsList);
      const { result } = renderHook(() => useHook(), { wrapper: createWrapper(queryClient) });

      await act(async () => {
        result.current.mutate('smithingplus');
      });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Error', { description: BUSY });
      expect(queryClient.getQueryData(['mods'])).toEqual(mockModsList);
    });

    it(`${name} shows the message of any other failure`, async () => {
      failWith(500, 'INTERNAL_ERROR', 'disk full');
      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useHook(), { wrapper: createWrapper(queryClient) });

      await act(async () => {
        result.current.mutate('smithingplus');
      });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Error', { description: 'disk full' });
    });
  }

  // Story 19.4 AC 18 (FR218, FR222): the file refusals reach the admin as the API wrote them
  const fileRefusals = [
    {
      name: 'useEnableMod',
      useHook: useEnableMod,
      code: 'MOD_FILE_CONFLICT',
      message:
        "Cannot enable 'smithingplus': a file named smithingplus_1.8.3.zip already exists in the mods directory.",
    },
    {
      name: 'useEnableMod',
      useHook: useEnableMod,
      code: 'MOD_FILE_MISSING',
      message:
        "Cannot enable 'smithingplus': its file smithingplus_1.8.3.zip.disabled is no longer in the mods directory. Remove the mod and install it again.",
    },
    {
      name: 'useDisableMod',
      useHook: useDisableMod,
      code: 'MOD_FILE_CONFLICT',
      message:
        "Cannot disable 'smithingplus': a file named smithingplus_1.8.3.zip.disabled already exists in the mods directory.",
    },
    {
      name: 'useDisableMod',
      useHook: useDisableMod,
      code: 'MOD_FILE_MISSING',
      message:
        "Cannot disable 'smithingplus': its file smithingplus_1.8.3.zip is no longer in the mods directory. Remove the mod and install it again.",
    },
  ] as const;

  for (const { name, useHook, code, message } of fileRefusals) {
    it(`${name} rolls back and shows the API message for ${code}`, async () => {
      failWith(409, code, message);
      const queryClient = createTestQueryClient();
      queryClient.setQueryData(['mods'], mockModsList);
      const { result } = renderHook(() => useHook(), { wrapper: createWrapper(queryClient) });

      await act(async () => {
        result.current.mutate('smithingplus');
      });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Error', { description: message });
      expect(queryClient.getQueryData(['mods'])).toEqual(mockModsList);
    });
  }
});

describe('what a change to the installed mods refetches', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const CATALOG_KEYS = [
    queryKeys.mods.browse({ page: 1 }),
    queryKeys.mods.lookup('carryon', '1.0.0'),
    queryKeys.mods.lookup('smithingplus', '1.5.0'),
    queryKeys.mods.tags,
    queryKeys.mods.gameVersions,
  ];
  const INSTALLED_KEYS = [
    queryKeys.mods.all,
    queryKeys.mods.updateStatus,
    queryKeys.mods.unusedFiles,
  ];
  const DETAIL_KEY = queryKeys.mods.detail('carryon');

  // The details of a mod say which installed mod they were judged for, so they are
  // refetched only when the set of installed mods changes
  it.each<[string, boolean, () => { mutateAsync: () => Promise<unknown> }]>([
    ['useEnableMod', false, () => bind(useEnableMod(), 'carryon')],
    ['useDisableMod', false, () => bind(useDisableMod(), 'carryon')],
    [
      'useChangeModVersion',
      false,
      () => bind(useChangeModVersion(), { slug: 'carryon', version: '1.1.0' }),
    ],
    ['useApplyAllModUpdates', false, () => bind(useApplyAllModUpdates(), undefined)],
    ['useDeleteUnusedFile', false, () => bind(useDeleteUnusedFile(), 'old.zip')],
    ['useInstallMod', true, () => bind(useInstallMod(), { slug: 'carryon' })],
    ['useRemoveMod', true, () => bind(useRemoveMod(), 'carryon')],
    ['useRescanMods', true, () => bind(useRescanMods(), undefined)],
    [
      'useAddModFromFileOrLink',
      true,
      () => bind(useAddModFromFileOrLink(), { url: 'https://example.com/a.zip' }),
    ],
    [
      'useCopyModsFrom',
      true,
      () =>
        bind(useCopyModsFrom(), {
          from: 'test',
          fingerprint: 'fp',
          slugs: ['carryon'],
          copyModConfig: false,
        }),
    ],
  ])('%s leaves the mod database queries alone', async (_name, details, useChange) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ status: 'ok', data: {} }),
    });
    const queryClient = createTestQueryClient();
    for (const key of [...CATALOG_KEYS, ...INSTALLED_KEYS, DETAIL_KEY]) {
      queryClient.setQueryData(key, { status: 'ok', data: { mods: [] } });
    }
    const { result } = renderHook(useChange, { wrapper: createWrapper(queryClient) });

    await act(async () => {
      await result.current.mutateAsync();
    });

    const invalidated = (key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated;
    expect(INSTALLED_KEYS.map(invalidated)).toEqual([true, true, true]);
    expect(CATALOG_KEYS.map(invalidated)).toEqual([false, false, false, false, false]);
    expect(invalidated(DETAIL_KEY)).toBe(details);
  });

  it.each([
    ['useEnableMod', useEnableMod],
    ['useDisableMod', useDisableMod],
    ['useRemoveMod', useRemoveMod],
  ])('%s does not cancel a running lookup', async (_name, useChange) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ status: 'ok', data: {} }),
    });
    const queryClient = createTestQueryClient();
    const key = queryKeys.mods.lookup('carryon', '1.0.0');
    let finish: (value: string) => void = () => {};
    const lookup = queryClient.fetchQuery({
      queryKey: key,
      // Reading the signal makes a cancelled query revert instead of finishing
      queryFn: ({ signal }) =>
        new Promise<string>((resolve, reject) => {
          finish = resolve;
          signal.addEventListener('abort', () => reject(new Error('cancelled')));
        }),
    });
    const { result } = renderHook(() => useChange(), { wrapper: createWrapper(queryClient) });

    await act(async () => {
      await result.current.mutateAsync('carryon');
    });
    finish('done');

    await expect(lookup).resolves.toBe('done');
  });
});

function bind<T>(
  mutation: { mutateAsync: (variables: T) => Promise<unknown> },
  variables: T
): { mutateAsync: () => Promise<unknown> } {
  return { mutateAsync: () => mutation.mutateAsync(variables) };
}

describe('the restart notice follows the answer (Story 32.6, VSS-hnt1)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const cachedList = (pendingRestart: boolean) => ({
    status: 'ok',
    data: {
      mods: [
        { filename: 'a.zip', slug: 'alpha', version: '1.0.0', enabled: true, name: 'Alpha' },
        { filename: 'b.zip', slug: 'beta', version: '1.0.0', enabled: false, name: 'Beta' },
      ],
      pendingRestart,
    },
  });

  /** Answers a change after `release()` with `pending_restart`; nothing else is fetched. */
  function stubChange(pendingRestart: boolean) {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      await gate;
      const slug = url.includes('alpha') ? 'alpha' : 'beta';
      return {
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { slug, enabled: url.endsWith('/enable'), pending_restart: pendingRestart },
          }),
      };
    });
    return () => release();
  }

  const pendingOf = (queryClient: QueryClient) =>
    (queryClient.getQueryData(queryKeys.mods.all) as ReturnType<typeof cachedList>).data
      .pendingRestart;

  /** What these tests use of the three mutations. */
  type ChangeHook = () => {
    mutate: (slug: string) => void;
    isPending: boolean;
    isSuccess: boolean;
  };
  const cases: [string, ChangeHook, string][] = [
    ['disable', useDisableMod, 'alpha'],
    ['enable', useEnableMod, 'beta'],
    ['remove', useRemoveMod, 'alpha'],
  ];

  for (const [name, useHook, slug] of cases) {
    it(`${name} does not set the notice while in flight, and sets it on a true answer`, async () => {
      const release = stubChange(true);
      const queryClient = createTestQueryClient();
      // Keep the refetch out: what shows is the answer's own doing
      vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
      queryClient.setQueryData(queryKeys.mods.all, cachedList(false));
      const { result } = renderHook(useHook, { wrapper: createWrapper(queryClient) });

      act(() => result.current.mutate(slug));
      await waitFor(() => expect(result.current.isPending).toBe(true));
      // The optimistic row change happened; the notice did not
      await waitFor(() => {
        const mods = (queryClient.getQueryData(queryKeys.mods.all) as ReturnType<typeof cachedList>)
          .data.mods;
        expect(
          name === 'remove'
            ? mods.some((m) => m.slug === slug)
            : mods.find((m) => m.slug === slug)?.enabled
        ).toBe(name === 'enable');
      });
      expect(pendingOf(queryClient)).toBe(false);

      release();
      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(pendingOf(queryClient)).toBe(true);
    });

    it(`${name} answered false leaves the notice as it was`, async () => {
      for (const before of [false, true]) {
        const release = stubChange(false);
        const queryClient = createTestQueryClient();
        vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
        queryClient.setQueryData(queryKeys.mods.all, cachedList(before));
        const { result } = renderHook(useHook, { wrapper: createWrapper(queryClient) });

        act(() => result.current.mutate(slug));
        release();
        await waitFor(() => expect(result.current.isSuccess).toBe(true));
        // An earlier change may still need the restart: a false answer does not clear it
        expect(pendingOf(queryClient)).toBe(before);
      }
    });
  }
});

describe('useModComparison (Story 32.6)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('asks nothing without a world', () => {
    globalThis.fetch = vi.fn();
    const queryClient = createTestQueryClient();
    renderHook(() => useModComparison(null), { wrapper: createWrapper(queryClient) });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('reads the comparison with the world, under its own key, in camelCase', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          data: {
            from: 'test',
            active: 'main',
            differences: [],
            fingerprint: 'fp',
            has_mod_config: true,
          },
        }),
    });
    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useModComparison('test'), {
      wrapper: createWrapper(queryClient),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'http://localhost:8080/api/v1alpha1/mods/compare?from=test',
      expect.anything()
    );
    expect(result.current.data?.data.hasModConfig).toBe(true);
    expect(queryClient.getQueryData(queryKeys.mods.compare('test'))).toBeDefined();
  });
});

describe('useCopyModsFrom (Story 32.6)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const request = { from: 'test', fingerprint: 'fp', slugs: ['alpha'], copyModConfig: true };

  it('posts the request in snake_case and refetches the mods and the comparison', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          status: 'ok',
          data: { copied: [], failed: null, mod_config_files: 0, pending_restart: false },
        }),
    });
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useCopyModsFrom(), {
      wrapper: createWrapper(queryClient),
    });

    act(() => result.current.mutate(request));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [url, init] = vi.mocked(globalThis.fetch).mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/v1alpha1/mods/copy-from');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      from: 'test',
      fingerprint: 'fp',
      slugs: ['alpha'],
      copy_mod_config: true,
    });
    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toContainEqual(queryKeys.mods.all);
    expect(keys).toContainEqual(queryKeys.mods.compare('test'));
  });

  it('refetches after a refusal too, and leaves the error to its caller', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      json: () => Promise.resolve({ detail: { code: 'MODS_CHANGED', message: 'Changed' } }),
    });
    // Built like the app's query client: its default mutation onError shows a toast
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false, onError: (error) => handleApiError(error) },
      },
    });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useCopyModsFrom(), {
      wrapper: createWrapper(queryClient),
    });

    act(() => result.current.mutate(request));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(invalidate.mock.calls.map(([f]) => f?.queryKey)).toContainEqual(
      queryKeys.mods.compare('test')
    );
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('useModpackExportPreview (Story 34.5)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const preview = (variant: string) => ({
    status: 'ok',
    data: {
      variant,
      name: 'W',
      file_name: 'W.json',
      game_version: '1.22.7',
      mods: [],
      left_out: [],
      client_only: [],
      config_files: [],
      config_files_skipped: [],
      config_files_truncated: false,
      can_include_configs: false,
      bookmark: { available: false, host: null, name: null, port: null, reason: 'r' },
    },
  });

  it('reads the preview of the variant under its own key, again when the variant changes', async () => {
    globalThis.fetch = vi.fn((url: string) =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve(preview(new URL(url).searchParams.get('variant') ?? '')),
      })
    ) as unknown as typeof fetch;
    const queryClient = createTestQueryClient();
    const { result, rerender } = renderHook(
      ({ variant }: { variant: 'all' | 'server' }) => useModpackExportPreview(variant),
      { wrapper: createWrapper(queryClient), initialProps: { variant: 'all' } }
    );
    await waitFor(() => expect(result.current.data?.data.variant).toBe('all'));

    rerender({ variant: 'server' });

    await waitFor(() => expect(result.current.data?.data.variant).toBe('server'));
    expect(vi.mocked(globalThis.fetch).mock.calls.map(([url]) => url)).toEqual([
      'http://localhost:8080/api/v1alpha1/mods/modpack/preview-export?variant=all',
      'http://localhost:8080/api/v1alpha1/mods/modpack/preview-export?variant=server',
    ]);
    expect(queryClient.getQueryData(queryKeys.mods.modpackPreview('server'))).toBeDefined();
  });

  it('does not retry a refusal', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: () => Promise.resolve({ detail: { code: 'MODPACK_INVALID', message: 'Too long' } }),
    });
    // Retries on, as in the app, so the hook's own rule decides
    const queryClient = new QueryClient();
    const { result } = renderHook(() => useModpackExportPreview('all'), {
      wrapper: createWrapper(queryClient),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe('Too long');
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });
});

describe('useExportModpack (Story 34.5)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("saves the file under the server's name and answers the download", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('{"name":"W"}', {
        status: 200,
        headers: {
          'Content-Disposition': 'attachment; filename="W (Server).json"',
          'X-Modpack-Left-Out-Count': '1',
        },
      })
    );
    const queryClient = createTestQueryClient();
    const { result } = renderHook(() => useExportModpack(), {
      wrapper: createWrapper(queryClient),
    });

    act(() =>
      result.current.mutate({
        request: { variant: 'server', configs: [], bookmark: false },
        fallbackName: 'fallback.json',
      })
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // The Response's Blob is of another realm under vmThreads, so its text is compared
    const [blob, name] = vi.mocked(saveFile).mock.calls[0];
    expect(name).toBe('W (Server).json');
    expect(await blob.text()).toBe('{"name":"W"}');
    expect(result.current.data?.leftOutCount).toBe(1);
  });

  it('leaves a refusal to its caller: no toast, no file', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ detail: { code: 'MODPACK_TOO_LARGE', message: 'Over 8 MiB' } }),
          { status: 422 }
        )
      );
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false, onError: (error) => handleApiError(error) },
      },
    });
    const { result } = renderHook(() => useExportModpack(), {
      wrapper: createWrapper(queryClient),
    });

    act(() => result.current.mutate({ request: { variant: 'all', configs: [], bookmark: false } }));
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(result.current.error?.message).toBe('Over 8 MiB');
    expect(saveFile).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
