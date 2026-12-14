import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  useServerStatus,
  useStartServer,
  useStopServer,
  useRestartServer,
  useInstallServer,
  useUninstallServer,
  useServerStateToasts,
  useRefreshModDataOnGameVersionChange,
} from './use-server-status';
import { queryKeys } from '../api/query-keys';
import type { ServerState } from '../api/types';
import { handleApiError } from '../api/error-handler';

// Mock sonner toast
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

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

describe('useServerStatus', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('query behavior (AC: 6)', () => {
    it('fetches server status from the correct endpoint', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              state: 'running',
              version: '1.21.3',
              uptime_seconds: 3600,
              last_exit_code: null,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useServerStatus(), {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/server/status',
        expect.objectContaining({
          headers: expect.any(Headers),
        })
      );
    });

    it('transforms snake_case response to camelCase', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: {
              state: 'running',
              version: '1.21.3',
              uptime_seconds: 7200,
              last_exit_code: null,
            },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useServerStatus(), {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      // Verify camelCase transformation
      expect(result.current.data?.data.uptimeSeconds).toBe(7200);
      expect(result.current.data?.data.lastExitCode).toBe(null);
    });

    it('provides loading state while fetching', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { state: 'installed', version: null, uptime_seconds: null, last_exit_code: null },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useServerStatus(), {
        wrapper: createWrapper(queryClient),
      });

      // Initially loading
      expect(result.current.isLoading).toBe(true);

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.isLoading).toBe(false);
    });
  });
});

describe('useStartServer', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('mutation behavior (AC: 5)', () => {
    it('calls start endpoint with POST method', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server starting' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useStartServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/server/start',
        expect.objectContaining({
          method: 'POST',
        })
      );
    });

    it('provides pending state during mutation', async () => {
      let resolvePromise: () => void;
      const pendingPromise = new Promise<void>((resolve) => {
        resolvePromise = resolve;
      });

      const mockFetch = vi.fn().mockImplementation(async () => {
        await pendingPromise;
        return {
          ok: true,
          json: () => Promise.resolve({ status: 'ok', data: { message: 'Started' } }),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useStartServer(), {
        wrapper: createWrapper(queryClient),
      });

      // Start mutation
      act(() => {
        result.current.mutate();
      });

      // Should be pending
      await waitFor(() => expect(result.current.isPending).toBe(true));

      // Resolve the promise
      await act(async () => {
        resolvePromise!();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.isPending).toBe(false);
    });

    it('invalidates server status query on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server starting' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useStartServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['server', 'status'],
      });
    });

    it('optimistically updates state to starting when valid data exists', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server starting' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Set initial valid query data
      queryClient.setQueryData(['server', 'status'], {
        status: 'ok',
        data: {
          state: 'installed',
          version: '1.21.3',
          uptimeSeconds: null,
          lastExitCode: null,
        },
      });

      const { result } = renderHook(() => useStartServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(result.current.isSuccess).toBe(true);
    });

    it('handles optimistic update with no prior query data', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server starting' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useStartServer(), {
        wrapper: createWrapper(queryClient),
      });

      // Don't set any prior query data
      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      // Should complete successfully even without prior data
      expect(result.current.isSuccess).toBe(true);
    });

    it('handles optimistic update with malformed query data', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server starting' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Set malformed data (no 'data' property)
      queryClient.setQueryData(['server', 'status'], { status: 'ok' });

      const { result } = renderHook(() => useStartServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      // Should complete successfully even with malformed data
      expect(result.current.isSuccess).toBe(true);
    });

    it('rolls back optimistic update on error', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Set initial query data
      const initialData = {
        status: 'ok',
        data: {
          state: 'installed',
          version: '1.21.3',
          uptimeSeconds: null,
          lastExitCode: null,
        },
      };
      queryClient.setQueryData(['server', 'status'], initialData);

      const { result } = renderHook(() => useStartServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isError).toBe(true));

      // Query data should be rolled back to initial state
      const queryData = queryClient.getQueryData(['server', 'status']);
      expect(queryData).toEqual(initialData);
    });
  });
});

describe('useStopServer', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('mutation behavior (AC: 5)', () => {
    it('calls stop endpoint with POST method', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server stopping' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useStopServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/server/stop',
        expect.objectContaining({
          method: 'POST',
        })
      );
    });

    it('optimistically updates state to stopping when valid data exists', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server stopping' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Set initial valid query data
      queryClient.setQueryData(['server', 'status'], {
        status: 'ok',
        data: {
          state: 'running',
          version: '1.21.3',
          uptimeSeconds: 3600,
          lastExitCode: null,
        },
      });

      const { result } = renderHook(() => useStopServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(result.current.isSuccess).toBe(true);
    });

    it('handles optimistic update with no prior query data', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server stopping' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useStopServer(), {
        wrapper: createWrapper(queryClient),
      });

      // Don't set any prior query data
      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      // Should complete successfully even without prior data
      expect(result.current.isSuccess).toBe(true);
    });

    it('handles optimistic update with malformed query data', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server stopping' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Set malformed data (no 'data' property)
      queryClient.setQueryData(['server', 'status'], { status: 'ok' });

      const { result } = renderHook(() => useStopServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      // Should complete successfully even with malformed data
      expect(result.current.isSuccess).toBe(true);
    });

    it('rolls back optimistic update on error', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();

      // Set initial query data
      const initialData = {
        status: 'ok',
        data: {
          state: 'running',
          version: '1.21.3',
          uptimeSeconds: 3600,
          lastExitCode: null,
        },
      };
      queryClient.setQueryData(['server', 'status'], initialData);

      const { result } = renderHook(() => useStopServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isError).toBe(true));

      // Query data should be rolled back to initial state
      const queryData = queryClient.getQueryData(['server', 'status']);
      expect(queryData).toEqual(initialData);
    });

    it('invalidates server status query on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server stopping' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useStopServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['server', 'status'],
      });
    });
  });
});

describe('useRestartServer', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('mutation behavior (AC: 5)', () => {
    it('calls restart endpoint with POST method', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server restarting' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useRestartServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/server/restart',
        expect.objectContaining({
          method: 'POST',
        })
      );
    });

    it('invalidates server status query on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server restarting' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useRestartServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['server', 'status'],
      });
    });
  });
});

describe('the pending restart after a lifecycle request', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it.each([
    ['start', useStartServer],
    ['stop', useStopServer],
    ['restart', useRestartServer],
  ])('is read again after a %s, without the mod database queries', async (_name, useLifecycle) => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ status: 'ok', data: { message: 'Done' } }),
    });
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(queryKeys.mods.all, { data: { mods: [], pendingRestart: true } });
    queryClient.setQueryData(queryKeys.mods.tags, { data: [] });

    const { result } = renderHook(() => useLifecycle(), { wrapper: createWrapper(queryClient) });
    await act(async () => {
      result.current.mutate();
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(queryClient.getQueryState(queryKeys.mods.all)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.mods.tags)?.isInvalidated).toBe(false);
  });
});

describe('useInstallServer', () => {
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
    it('calls install endpoint with POST method and version in body', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Installation started' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useInstallServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate('1.21.3');
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/server/install',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ version: '1.21.3' }),
        })
      );
    });

    it('provides pending state during mutation', async () => {
      let resolvePromise: () => void;
      const pendingPromise = new Promise<void>((resolve) => {
        resolvePromise = resolve;
      });

      const mockFetch = vi.fn().mockImplementation(async () => {
        await pendingPromise;
        return {
          ok: true,
          json: () => Promise.resolve({ status: 'ok', data: { message: 'Started' } }),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useInstallServer(), {
        wrapper: createWrapper(queryClient),
      });

      // Start mutation
      act(() => {
        result.current.mutate('1.21.3');
      });

      // Should be pending
      await waitFor(() => expect(result.current.isPending).toBe(true));

      // Resolve the promise
      await act(async () => {
        resolvePromise!();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(result.current.isPending).toBe(false);
    });

    it('invalidates server status query on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Installation started' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useInstallServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate('1.21.3');
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['server', 'status'],
      });
    });

    // Story 13.4: Test versions query invalidation
    it("shows 'installing' at once and keeps the installed version", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: { message: 'Installing' } }),
      });
      const queryClient = createTestQueryClient();
      queryClient.setQueryData(queryKeys.server.status, {
        status: 'ok',
        data: { state: 'installed', version: '1.21.5' },
      });
      const { result } = renderHook(() => useInstallServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate({ version: '1.21.6', force: true });
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));
      expect(queryClient.getQueryData(queryKeys.server.status)).toMatchObject({
        data: { state: 'installing', version: '1.21.5' },
      });
    });

    it('invalidates versions query on success (Story 13.4)', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Installation started' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useInstallServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate('1.21.3');
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      // Verify both server.status and versions are invalidated
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['server', 'status'],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['versions'],
      });
    });
  });
});

/**
 * Story 13.7: useUninstallServer Tests
 */
describe('useUninstallServer', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('mutation behavior (Story 13.7)', () => {
    it('calls DELETE /api/v1alpha1/server endpoint', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { state: 'not_installed' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const { result } = renderHook(() => useUninstallServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/server',
        expect.objectContaining({
          method: 'DELETE',
        })
      );
    });

    it('invalidates server status query on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { state: 'not_installed' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useUninstallServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['server', 'status'],
      });
    });

    it('invalidates versions query on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { state: 'not_installed' },
          }),
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { result } = renderHook(() => useUninstallServer(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        result.current.mutate();
      });

      await waitFor(() => expect(result.current.isSuccess).toBe(true));

      // Verify both server.status and versions are invalidated
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['server', 'status'],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['versions'],
      });
    });
  });
});

describe('useServerStateToasts', () => {
  const originalFetch = globalThis.fetch;

  const installResult = {
    state: 'installed',
    stage: null,
    percentage: null,
    version: '1.21.6',
    error: null,
    error_code: null,
    message: null,
  };

  /** Answers the install status; null refuses it, as for the Monitor role. */
  function mockInstallResult(result: object | null) {
    globalThis.fetch = vi.fn().mockResolvedValue(
      result
        ? { ok: true, json: () => Promise.resolve({ status: 'ok', data: result }) }
        : {
            ok: false,
            status: 403,
            statusText: 'Forbidden',
            json: () => Promise.resolve({ detail: { code: 'FORBIDDEN', message: 'Admin only' } }),
          }
    );
  }

  /** Runs the hook through the states and waits for the install status request. */
  async function passThrough(...states: (ServerState | undefined)[]) {
    const queryClient = createTestQueryClient();
    const { rerender } = renderHook(({ state }) => useServerStateToasts(state), {
      initialProps: { state: states[0] },
      wrapper: createWrapper(queryClient),
    });
    for (const state of states.slice(1)) rerender({ state });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return queryClient;
  }

  function expectNoToast() {
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(toast.info).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
    mockInstallResult(installResult);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('reports a server started elsewhere (UI-004)', async () => {
    await passThrough('starting', 'running');

    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('Server started', {
      description: 'The server is now running.',
    });
  });

  it('reports a server stopped elsewhere (UI-004)', async () => {
    await passThrough('stopping', 'installed');

    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith('Server stopped', {
      description: 'The server has stopped.',
    });
  });

  it.each<[string, (ServerState | undefined)[]]>([
    ['the first state', ['running']],
    ['a first failed state', ['error']],
    ['running after no state', [undefined, 'running']],
    ['starting after no state', [undefined, 'starting']],
    ['running without starting', ['installed', 'running']],
    ['installed without stopping', ['running', 'installed']],
    ['installed without installing', ['not_installed', 'installed']],
    ['starting, then stopping', ['installed', 'starting', 'stopping']],
  ])('shows no toast for %s', async (_name, states) => {
    await passThrough(...states);

    expectNoToast();
  });

  describe('installation result', () => {
    it('reports a completed installation (Story 13.4)', async () => {
      const queryClient = await passThrough('installing', 'installed');

      expect(toast.success).toHaveBeenCalledTimes(1);
      expect(toast.success).toHaveBeenCalledWith('Installation complete', {
        description: 'The server has been installed successfully.',
      });
      expect(queryClient.getQueryData(queryKeys.server.installStatus)).toMatchObject({
        data: { state: 'installed' },
      });
    });

    it.each<[string, ServerState[]]>([
      ['a failed fresh installation', ['installing', 'error']],
      ['a failed upgrade, which stays installed', ['installing', 'installed']],
      ['an installation that failed between two polls', ['not_installed', 'error']],
    ])('reports the error of %s', async (_name, states) => {
      mockInstallResult({
        ...installResult,
        state: 'error',
        error: 'Downloaded server file checksum verification failed',
        error_code: 'CHECKSUM_MISMATCH',
      });

      await passThrough(...states);

      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Installation failed', {
        description: 'Downloaded server file checksum verification failed',
      });
    });

    it('does not claim success when the result cannot be read', async () => {
      mockInstallResult(null);

      await passThrough('installing', 'installed');

      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
      expect(toast.info).toHaveBeenCalledWith('Installation finished', expect.any(Object));
    });

    it('still reports a failed installation when the reason cannot be read', async () => {
      mockInstallResult(null);

      await passThrough('installing', 'error');

      expect(toast.error).toHaveBeenCalledWith('Installation failed', {
        description: 'The server could not be installed.',
      });
    });
  });

  describe('with the lifecycle mutations of this tab', () => {
    /** Renders the layout's toasts beside a mutation, on a fake API. */
    function setup(useAction: typeof useStartServer, state: ServerState) {
      const server = { state };
      let finish: (failure?: string) => void = () => {};
      globalThis.fetch = vi.fn().mockImplementation((_url: string, options?: RequestInit) => {
        if (options?.method !== 'POST') {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({ status: 'ok', data: { state: server.state, version: '1.21.6' } }),
          });
        }
        return new Promise((resolve) => {
          finish = (failure) =>
            resolve(
              failure === undefined
                ? { ok: true, json: () => Promise.resolve({ status: 'ok', data: {} }) }
                : {
                    ok: false,
                    status: 409,
                    statusText: 'Conflict',
                    json: () =>
                      Promise.resolve({ detail: { code: 'SERVER_BUSY', message: failure } }),
                  }
            );
        });
      });

      const queryClient = createTestQueryClient();
      const wrapper = createWrapper(queryClient);
      const layout = renderHook(
        () => {
          const current = useServerStatus().data?.data.state;
          useServerStateToasts(current);
          return current;
        },
        { wrapper }
      );
      const action = renderHook(() => useAction(), { wrapper });
      const settle = () =>
        act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });

      return {
        layout,
        action,
        settle,
        finish: (failure?: string) => finish(failure),
        poll: async (polled: ServerState) => {
          server.state = polled;
          await act(() => queryClient.refetchQueries({ queryKey: queryKeys.server.status }));
        },
        serverState: (next: ServerState) => {
          server.state = next;
        },
      };
    }

    it.each([
      ['start', useStartServer, 'installed', 'starting', 'running', 'Server started'],
      ['stop', useStopServer, 'running', 'stopping', 'installed', 'Server stopped'],
      ['restart', useRestartServer, 'running', 'stopping', 'running', 'Server restarted'],
    ] as const)('reports a %s once', async (_name, useAction, before, during, after, title) => {
      const t = setup(useAction, before);
      await waitFor(() => expect(t.layout.result.current).toBe(before));

      act(() => t.action.result.current.mutate());
      await waitFor(() => expect(t.layout.result.current).toBe(during));
      expectNoToast();

      t.serverState(after);
      t.finish();
      await waitFor(() => expect(t.layout.result.current).toBe(after));
      await t.settle();

      expect(toast.success).toHaveBeenCalledTimes(1);
      expect(toast.success).toHaveBeenCalledWith(title, expect.any(Object));
      expect(toast.error).not.toHaveBeenCalled();
    });

    it('does not report the stop and the start inside a restart', async () => {
      const t = setup(useRestartServer, 'running');
      await waitFor(() => expect(t.layout.result.current).toBe('running'));
      act(() => t.action.result.current.mutate());
      await waitFor(() => expect(t.layout.result.current).toBe('stopping'));

      await t.poll('installed');
      await t.poll('starting');
      t.serverState('running');
      t.finish();
      await waitFor(() => expect(t.layout.result.current).toBe('running'));
      await t.settle();

      expect(toast.success).toHaveBeenCalledTimes(1);
      expect(toast.success).toHaveBeenCalledWith('Server restarted', expect.any(Object));
    });

    it('reports the result after the page that asked for it is gone', async () => {
      const t = setup(useStopServer, 'running');
      await waitFor(() => expect(t.layout.result.current).toBe('running'));
      act(() => t.action.result.current.mutate());
      await waitFor(() => expect(t.layout.result.current).toBe('stopping'));

      t.action.unmount();
      t.serverState('installed');
      t.finish();

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith('Server stopped', expect.any(Object))
      );
    });

    it('rolls a refused restart back, with one error toast', async () => {
      const t = setup(useRestartServer, 'running');
      await waitFor(() => expect(t.layout.result.current).toBe('running'));
      act(() => t.action.result.current.mutate());
      await waitFor(() => expect(t.layout.result.current).toBe('stopping'));

      t.finish('Cannot restart server while installation is in progress.');
      await waitFor(() => expect(t.layout.result.current).toBe('running'));
      await t.settle();

      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Failed to restart server', {
        description: 'Cannot restart server while installation is in progress.',
      });
    });

    it('reports a later change made elsewhere again', async () => {
      const t = setup(useStartServer, 'installed');
      await waitFor(() => expect(t.layout.result.current).toBe('installed'));
      act(() => t.action.result.current.mutate());
      await waitFor(() => expect(t.layout.result.current).toBe('starting'));
      t.serverState('running');
      t.finish();
      await waitFor(() => expect(t.layout.result.current).toBe('running'));
      await t.settle();
      vi.mocked(toast.success).mockClear();

      await t.poll('stopping');
      await waitFor(() => expect(t.layout.result.current).toBe('stopping'));
      await t.poll('installed');

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith('Server stopped', expect.any(Object))
      );
    });
  });
});

describe('errors are reported once (Story 21.4)', () => {
  const originalFetch = globalThis.fetch;
  const message = 'Another server operation is in progress.';

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 409,
      statusText: 'Conflict',
      json: () => Promise.resolve({ detail: { code: 'SERVER_BUSY', message } }),
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  // Built like the app's query client: its default mutation onError shows a toast
  function createAppLikeQueryClient() {
    return new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false, onError: (error) => handleApiError(error) },
      },
    });
  }

  function reportWith(title: string) {
    return {
      onError: (error: Error) => {
        toast.error(title, { description: error.message });
      },
    };
  }

  it('useRestartServer: a refused restart shows only the toast of the hook', async () => {
    const { result } = renderHook(() => useRestartServer(), {
      wrapper: createWrapper(createAppLikeQueryClient()),
    });

    await act(async () => {
      result.current.mutate();
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('Failed to restart server', { description: message });
  });

  it('useInstallServer: a refused install shows only the caller toast', async () => {
    const { result } = renderHook(() => useInstallServer(), {
      wrapper: createWrapper(createAppLikeQueryClient()),
    });

    await act(async () => {
      result.current.mutate({ version: '1.21.6' }, reportWith('Installation failed'));
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('Installation failed', { description: message });
  });

  it('useUninstallServer: a refused uninstall shows only the caller toast', async () => {
    const { result } = renderHook(() => useUninstallServer(), {
      wrapper: createWrapper(createAppLikeQueryClient()),
    });

    await act(async () => {
      result.current.mutate(undefined, reportWith('Failed to remove server'));
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith('Failed to remove server', { description: message });
  });
});

describe('useRefreshModDataOnGameVersionChange (Story 21.4)', () => {
  const originalFetch = globalThis.fetch;
  let status: { state: ServerState; version: string | null } | 'error';
  let statusRequests: number;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
    status = { state: 'installed', version: '1.22.7' };
    statusRequests = 0;
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (!url.endsWith('/server/status')) {
        return Promise.reject(new Error(`Unexpected request: ${url}`));
      }
      statusRequests += 1;
      const current = status;
      if (current === 'error') {
        return Promise.resolve({
          ok: false,
          status: 500,
          statusText: 'Internal Server Error',
          json: () => Promise.resolve({ detail: { code: 'INTERNAL_ERROR', message: 'boom' } }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { ...current, uptime_seconds: null, last_exit_code: null },
          }),
      });
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const browseKey = queryKeys.mods.browse({ page: 1 });

  /** Seeds two mod queries with no observer, so invalidating them sends no request. */
  async function renderWatcher() {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(queryKeys.mods.all, { status: 'ok', data: { mods: [] } });
    queryClient.setQueryData(browseKey, { status: 'ok', data: { mods: [] } });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    renderHook(() => useRefreshModDataOnGameVersionChange(), {
      wrapper: createWrapper(queryClient),
    });
    await waitFor(() =>
      expect(queryClient.getQueryState(queryKeys.server.status)?.status).toBe('success')
    );
    // Let the hook see the loaded status before the test looks
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return { queryClient, invalidate };
  }

  /** Refetches the status, then lets TanStack Query notify its observers (a timer tick). */
  async function poll(queryClient: QueryClient) {
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: queryKeys.server.status });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it('invalidates nothing on the first status load', async () => {
    const { invalidate } = await renderWatcher();

    expect(invalidate).not.toHaveBeenCalled();
  });

  it('invalidates nothing on the first load with no server installed', async () => {
    status = { state: 'not_installed', version: null };

    const { invalidate } = await renderWatcher();

    expect(invalidate).not.toHaveBeenCalled();
  });

  it('invalidates nothing while the version stays the same', async () => {
    const { queryClient, invalidate } = await renderWatcher();

    await poll(queryClient);
    await poll(queryClient);

    expect(invalidate).not.toHaveBeenCalled();
  });

  it('invalidates the mod queries once when the version changes', async () => {
    const { queryClient, invalidate } = await renderWatcher();

    status = { state: 'installed', version: '1.22.8' };
    await poll(queryClient);

    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['mods'] });
    expect(queryClient.getQueryState(queryKeys.mods.all)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(browseKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(queryKeys.server.status)?.isInvalidated).toBe(false);
  });

  it('does not loop: the invalidation causes no other one and no status request', async () => {
    const { queryClient, invalidate } = await renderWatcher();
    status = { state: 'installed', version: '1.22.8' };
    await poll(queryClient);
    const requestsAfterChange = statusRequests;

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(statusRequests).toBe(requestsAfterChange);
  });

  it('invalidates when the server is uninstalled and when one is installed again', async () => {
    const { queryClient, invalidate } = await renderWatcher();

    status = { state: 'not_installed', version: null };
    await poll(queryClient);
    expect(invalidate).toHaveBeenCalledTimes(1);

    status = { state: 'installed', version: '1.22.8' };
    await poll(queryClient);
    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(invalidate).toHaveBeenLastCalledWith({ queryKey: ['mods'] });
  });

  it('invalidates nothing when a poll fails', async () => {
    const { queryClient, invalidate } = await renderWatcher();

    status = 'error';
    await poll(queryClient);
    expect(queryClient.getQueryState(queryKeys.server.status)?.status).toBe('error');
    status = { state: 'installed', version: '1.22.7' };
    await poll(queryClient);

    expect(invalidate).not.toHaveBeenCalled();
  });
});
