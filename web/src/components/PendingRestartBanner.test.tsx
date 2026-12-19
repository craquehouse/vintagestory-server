import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode } from 'react';

// Story 21.4: the failed-restart test counts error toasts
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { toast } from 'sonner';
import { PendingRestartBanner } from './PendingRestartBanner';
import { handleApiError } from '@/api/error-handler';
import { queryKeys } from '@/api/query-keys';
import { queryClient as appQueryClient } from '@/api/query-client';
import { seedRole } from '../../tests/role';
import { useDisableMod, useEnableMod, useRemoveMod } from '@/hooks/use-mods';

/** Answer the player count from the cache: nobody is online, so a restart is one click. */
function seedNobodyOnline(queryClient: QueryClient) {
  queryClient.setQueryData(queryKeys.metrics.current, {
    status: 'ok',
    data: { playersOnline: 0 },
  });
  return queryClient;
}

// Create a fresh QueryClient for each test
function createTestQueryClient() {
  return seedNobodyOnline(
    seedRole(
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: false,
          },
          mutations: {
            retry: false,
          },
        },
      })
    )
  );
}

// Wrapper component for rendering with QueryClientProvider
function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

// Mock responses
const mockModsWithPendingRestart = {
  status: 'ok',
  data: {
    mods: [],
    pendingRestart: true,
  },
};

const mockModsNoPendingRestart = {
  status: 'ok',
  data: {
    mods: [],
    pendingRestart: false,
  },
};

describe('PendingRestartBanner', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('visibility (AC: 9)', () => {
    it('shows banner when pendingRestart is true', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('pending-restart-banner')).toBeInTheDocument();
      });
    });

    it('hides banner when pendingRestart is false', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsNoPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      // Wait for the query to settle
      await waitFor(() => {
        expect(globalThis.fetch).toHaveBeenCalled();
      });

      // Give component time to render (or not render)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      expect(screen.queryByTestId('pending-restart-banner')).not.toBeInTheDocument();
    });
  });

  describe('content', () => {
    it('displays restart icon', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('restart-icon')).toBeInTheDocument();
      });
    });

    it('displays "Restart required" text', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Restart required')).toBeInTheDocument();
      });
    });

    it('displays "Restart Now" button', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('restart-button')).toBeInTheDocument();
        expect(screen.getByText('Restart Now')).toBeInTheDocument();
      });
    });
  });

  describe('restart functionality', () => {
    it('calls restart API when button is clicked', async () => {
      const restartFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server restarting' },
          }),
      });

      globalThis.fetch = vi.fn().mockImplementation((url: string, options) => {
        if (options?.method === 'POST' && url.includes('/restart')) {
          return restartFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsWithPendingRestart),
        });
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('restart-button')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('restart-button'));
      });

      await waitFor(() => {
        expect(restartFetch).toHaveBeenCalled();
      });
    });

    it('calls onRestart callback after successful restart', async () => {
      const restartFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server restarting' },
          }),
      });

      globalThis.fetch = vi.fn().mockImplementation((url: string, options) => {
        if (options?.method === 'POST' && url.includes('/restart')) {
          return restartFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsWithPendingRestart),
        });
      });

      const onRestart = vi.fn();
      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner onRestart={onRestart} />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('restart-button')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('restart-button'));
      });

      await waitFor(() => {
        expect(onRestart).toHaveBeenCalled();
      });
    });

    it('shows loading state during restart', async () => {
      let resolveRestart: () => void;
      const restartPromise = new Promise<void>((resolve) => {
        resolveRestart = resolve;
      });

      const restartFetch = vi.fn().mockImplementation(async () => {
        await restartPromise;
        return {
          ok: true,
          json: () =>
            Promise.resolve({
              status: 'ok',
              data: { message: 'Server restarting' },
            }),
        };
      });

      globalThis.fetch = vi.fn().mockImplementation((url: string, options) => {
        if (options?.method === 'POST' && url.includes('/restart')) {
          return restartFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsWithPendingRestart),
        });
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('restart-button')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('restart-button'));
      });

      // Should show loading state
      await waitFor(() => {
        expect(screen.getByText('Restarting...')).toBeInTheDocument();
        expect(screen.getByTestId('restart-button')).toBeDisabled();
      });

      // Resolve the restart
      await act(async () => {
        resolveRestart!();
      });

      // Should go back to normal state
      await waitFor(() => {
        expect(screen.getByText('Restart Now')).toBeInTheDocument();
      });
    });
  });

  describe('confirmation', () => {
    type Players = number | null | 'error' | 'pending';
    let api: { players: Players; state: string; pendingRestart: boolean };
    let posts: string[];
    let metricsRequests: number;

    beforeEach(() => {
      api = { players: 0, state: 'running', pendingRestart: true };
      posts = [];
      metricsRequests = 0;
      const answer = (data: unknown) =>
        Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'ok', data }) });
      globalThis.fetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
        if (options?.method === 'POST') {
          posts.push(url.replace(/.*\/server\//, ''));
          return answer({ message: 'ok' });
        }
        if (url.endsWith('/metrics/current')) {
          metricsRequests += 1;
          if (api.players === 'pending') return new Promise(() => {});
          if (api.players === 'error') return Promise.reject(new Error('no metrics'));
          return answer({ players_online: api.players });
        }
        if (url.endsWith('/server/status')) return answer({ state: api.state });
        return answer({ mods: [], pending_restart: api.pendingRestart });
      });
    });

    const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

    /** Renders with no player count in the cache, and waits for the requests to settle. */
    async function renderBanner(role: 'admin' | 'monitor' = 'admin') {
      const queryClient = seedRole(
        new QueryClient({ defaultOptions: { queries: { retry: false } } }),
        role
      );
      const onRestart = vi.fn();
      render(<PendingRestartBanner onRestart={onRestart} />, {
        wrapper: createWrapper(queryClient),
      });
      if (api.pendingRestart) await screen.findByTestId('pending-restart-banner');
      await settle();
      return { queryClient, onRestart };
    }

    it('restarts with one click when nobody is online', async () => {
      const user = userEvent.setup();
      const { onRestart } = await renderBanner();

      await user.click(screen.getByRole('button', { name: 'Restart Now' }));

      await waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
      expect(posts).toEqual(['restart']);
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it.each<[Players, string]>([
      [1, '1 player is online and will be disconnected.'],
      [3, '3 players are online and will be disconnected.'],
      [null, 'Any connected players will be disconnected.'],
      ['error', 'Any connected players will be disconnected.'],
      ['pending', 'Any connected players will be disconnected.'],
    ])('asks before a restart when the player count is %s', async (players, text) => {
      api.players = players;
      const user = userEvent.setup();
      const { onRestart } = await renderBanner();

      await user.click(screen.getByRole('button', { name: 'Restart Now' }));

      const dialog = screen.getByRole('alertdialog', { name: 'Restart the server?' });
      expect(dialog).toHaveTextContent(`The server will shut down and start again. ${text}`);
      expect(posts).toEqual([]);

      await user.click(screen.getByRole('button', { name: 'Restart Server' }));
      await waitFor(() => expect(onRestart).toHaveBeenCalledTimes(1));
      expect(posts).toEqual(['restart']);
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('does not restart when the dialog is cancelled', async () => {
      api.players = 2;
      const user = userEvent.setup();
      await renderBanner();

      await user.click(screen.getByRole('button', { name: 'Restart Now' }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Restart Now' })).toBeEnabled();
      expect(posts).toEqual([]);
    });

    it('does not ask when the server is stopped', async () => {
      Object.assign(api, { players: null, state: 'installed' });
      const user = userEvent.setup();
      await renderBanner();

      await user.click(screen.getByRole('button', { name: 'Restart Now' }));

      await waitFor(() => expect(posts).toEqual(['restart']));
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('drops the question when the restart is no longer pending', async () => {
      api.players = 2;
      const user = userEvent.setup();
      const { queryClient } = await renderBanner();
      await user.click(screen.getByRole('button', { name: 'Restart Now' }));

      for (const pendingRestart of [false, true]) {
        api.pendingRestart = pendingRestart;
        await act(() => queryClient.refetchQueries({ queryKey: queryKeys.mods.all }));
        await settle();
        expect(screen.queryAllByTestId('pending-restart-banner')).toHaveLength(
          pendingRestart ? 1 : 0
        );
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      }
      expect(posts).toEqual([]);
    });

    it('never asks for the player count with a Monitor key', async () => {
      await renderBanner('monitor');

      expect(screen.getByTestId('pending-restart-banner')).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(metricsRequests).toBe(0);
    });

    describe('over time', () => {
      beforeEach(() => {
        vi.useFakeTimers();
      });

      afterEach(() => {
        vi.useRealTimers();
      });

      /** Renders with the app's query defaults. */
      function renderWithAppDefaults() {
        const queryClient = seedRole(
          new QueryClient({ defaultOptions: appQueryClient.getDefaultOptions() })
        );
        return {
          queryClient,
          show: () => render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) }),
        };
      }

      it('polls the player count only while a restart is pending', async () => {
        api.pendingRestart = false;
        const { queryClient, show } = renderWithAppDefaults();
        show();
        await act(() => vi.advanceTimersByTimeAsync(60_000));
        expect(metricsRequests).toBe(0);

        api.pendingRestart = true;
        await act(() => queryClient.refetchQueries({ queryKey: queryKeys.mods.all }));
        await act(() => vi.advanceTimersByTimeAsync(30_000));
        expect(metricsRequests).toBeGreaterThan(1);

        api.pendingRestart = false;
        await act(() => queryClient.refetchQueries({ queryKey: queryKeys.mods.all }));
        metricsRequests = 0;
        await act(() => vi.advanceTimersByTimeAsync(60_000));
        expect(metricsRequests).toBe(0);
      });

      it('asks when the last known count, nobody online, is old', async () => {
        const { queryClient, show } = renderWithAppDefaults();
        seedNobodyOnline(queryClient);
        await vi.advanceTimersByTimeAsync(60_000);
        api.players = 'pending';
        show();
        await act(() => vi.advanceTimersByTimeAsync(1000));

        fireEvent.click(screen.getByTestId('restart-button'));

        expect(screen.getByRole('alertdialog')).toHaveTextContent('Any connected players');
        expect(posts).toEqual([]);
      });
    });
  });

  describe('styling', () => {
    it('uses primary color for styling', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const banner = screen.getByTestId('pending-restart-banner');
        // Uses semantic primary class for theme-aware colors
        expect(banner).toHaveClass('bg-primary/20');
      });
    });

    it('applies correct text styling', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const banner = screen.getByTestId('pending-restart-banner');
        const text = screen.getByText('Restart required');
        expect(text).toHaveClass('text-primary');
        expect(banner).toHaveClass('text-sm');
      });
    });
  });

  describe('accessibility', () => {
    it('has proper aria-hidden on icon', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const icon = screen.getByTestId('restart-icon');
        expect(icon).toHaveAttribute('aria-hidden', 'true');
      });
    });

    it('is a status region with a 44px button on phones', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner className="h-full" />, { wrapper: createWrapper(queryClient) });

      const banner = await screen.findByRole('status');
      expect(banner).toHaveTextContent('Restart required');
      expect(banner).toHaveClass('h-full');
      expect(screen.getByTestId('restart-button')).toHaveClass('h-11', 'md:h-6');
    });

    it('button is keyboard accessible', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const button = screen.getByTestId('restart-button');
        expect(button).toHaveProperty('tagName', 'BUTTON');
        expect(button).not.toHaveAttribute('tabIndex', '-1');
      });
    });
  });

  describe('button states', () => {
    it('button is enabled when not restarting', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const button = screen.getByTestId('restart-button');
        expect(button).not.toBeDisabled();
      });
    });

    it('button shows spinner icon during restart', async () => {
      let resolveRestart: () => void;
      const restartPromise = new Promise<void>((resolve) => {
        resolveRestart = resolve;
      });

      const restartFetch = vi.fn().mockImplementation(async () => {
        await restartPromise;
        return {
          ok: true,
          json: () =>
            Promise.resolve({
              status: 'ok',
              data: { message: 'Server restarting' },
            }),
        };
      });

      globalThis.fetch = vi.fn().mockImplementation((url: string, options) => {
        if (options?.method === 'POST' && url.includes('/restart')) {
          return restartFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsWithPendingRestart),
        });
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('restart-button')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('restart-button'));
      });

      // Should show spinner during loading
      await waitFor(() => {
        const button = screen.getByTestId('restart-button');
        const spinner = button.querySelector('.animate-spin');
        expect(spinner).toBeInTheDocument();
      });

      // Resolve the restart
      await act(async () => {
        resolveRestart!();
      });
    });
  });

  describe('error handling', () => {
    it('does not crash when mods query fails', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      // Should not render banner on error
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      expect(screen.queryByTestId('pending-restart-banner')).not.toBeInTheDocument();
    });

    it('does not call onRestart callback when restart fails', async () => {
      const restartFetch = vi.fn().mockRejectedValue(new Error('Restart failed'));

      globalThis.fetch = vi.fn().mockImplementation((url: string, options) => {
        if (options?.method === 'POST' && url.includes('/restart')) {
          return restartFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsWithPendingRestart),
        });
      });

      const onRestart = vi.fn();
      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner onRestart={onRestart} />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('restart-button')).toBeInTheDocument();
      });

      await act(async () => {
        fireEvent.click(screen.getByTestId('restart-button'));
      });

      // Wait for the mutation to settle
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      expect(onRestart).not.toHaveBeenCalled();
    });

    it('shows one toast when the restart is refused (Story 21.4)', async () => {
      const message = 'Server is not running.';
      globalThis.fetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
        if (options?.method === 'POST' && url.includes('/restart')) {
          return Promise.resolve({
            ok: false,
            status: 409,
            statusText: 'Conflict',
            json: () => Promise.resolve({ detail: { code: 'SERVER_NOT_RUNNING', message } }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsWithPendingRestart),
        });
      });
      // Built like the app's query client: its default mutation onError shows a toast
      const queryClient = seedNobodyOnline(
        seedRole(
          new QueryClient({
            defaultOptions: {
              queries: { retry: false },
              mutations: { retry: false, onError: (error) => handleApiError(error) },
            },
          })
        )
      );
      const onRestart = vi.fn();
      render(<PendingRestartBanner onRestart={onRestart} />, {
        wrapper: createWrapper(queryClient),
      });

      fireEvent.click(await screen.findByTestId('restart-button'));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalled();
        expect(screen.getByTestId('restart-button')).toBeEnabled();
      });
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Failed to restart server', {
        description: message,
      });
      expect(onRestart).not.toHaveBeenCalled();
    });

    it('handles malformed API response gracefully', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: {} }), // Missing mods and pendingRestart
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
      });

      // Should not render banner with malformed response
      expect(screen.queryByTestId('pending-restart-banner')).not.toBeInTheDocument();
    });
  });

  describe('edge cases', () => {
    it('handles missing onRestart callback', async () => {
      const restartFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            status: 'ok',
            data: { message: 'Server restarting' },
          }),
      });

      globalThis.fetch = vi.fn().mockImplementation((url: string, options) => {
        if (options?.method === 'POST' && url.includes('/restart')) {
          return restartFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsWithPendingRestart),
        });
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('restart-button')).toBeInTheDocument();
      });

      // Should not crash when clicking without onRestart callback
      await act(async () => {
        fireEvent.click(screen.getByTestId('restart-button'));
      });

      await waitFor(() => {
        expect(restartFetch).toHaveBeenCalled();
      });
    });

    it('button becomes disabled after first click to prevent rapid clicks', async () => {
      let resolveRestart: () => void;
      const restartPromise = new Promise<void>((resolve) => {
        resolveRestart = resolve;
      });

      const restartFetch = vi.fn().mockImplementation(async () => {
        await restartPromise;
        return {
          ok: true,
          json: () =>
            Promise.resolve({
              status: 'ok',
              data: { message: 'Server restarting' },
            }),
        };
      });

      globalThis.fetch = vi.fn().mockImplementation((url: string, options) => {
        if (options?.method === 'POST' && url.includes('/restart')) {
          return restartFetch();
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockModsWithPendingRestart),
        });
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('restart-button')).toBeInTheDocument();
      });

      const button = screen.getByTestId('restart-button');

      // Click the button
      await act(async () => {
        fireEvent.click(button);
      });

      // Button should be disabled after click
      await waitFor(() => {
        expect(button).toBeDisabled();
      });

      // Resolve the restart
      await act(async () => {
        resolveRestart!();
      });

      // Button should be enabled again after restart completes
      await waitFor(() => {
        expect(button).not.toBeDisabled();
      });
    });

    it('transitions from visible to hidden when pendingRestart changes to false', async () => {
      let modsData = mockModsWithPendingRestart;

      globalThis.fetch = vi.fn().mockImplementation(() => {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(modsData),
        });
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('pending-restart-banner')).toBeInTheDocument();
      });

      // Change the data to no pending restart
      modsData = mockModsNoPendingRestart;

      // Invalidate query to trigger refetch
      await act(async () => {
        await queryClient.invalidateQueries({ queryKey: ['mods'] });
      });

      await waitFor(() => {
        expect(screen.queryByTestId('pending-restart-banner')).not.toBeInTheDocument();
      });
    });
  });

  describe('layout', () => {
    it('arranges elements in a horizontal flex layout', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const banner = screen.getByTestId('pending-restart-banner');
        expect(banner).toHaveClass('flex');
        expect(banner).toHaveClass('items-center');
        expect(banner).toHaveClass('gap-2');
      });
    });

    it('applies correct spacing and padding', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockModsWithPendingRestart),
      });

      const queryClient = createTestQueryClient();
      render(<PendingRestartBanner />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        const banner = screen.getByTestId('pending-restart-banner');
        expect(banner).toHaveClass('px-3');
        expect(banner).toHaveClass('py-1.5');
        expect(banner).toHaveClass('rounded-md');
      });
    });
  });
});

/**
 * Story 32.6 (VSS-hnt1, FR423, Epic 32 ADR-5 decision 4): enabling, disabling or removing a
 * mod while the game is stopped never shows the banner, not even for one render; while it
 * runs, the banner shows as soon as the API answers that a restart is needed.
 */
describe('PendingRestartBanner after enabling, disabling or removing a mod (Story 32.6)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const mod = (slug: string, enabled: boolean) => ({
    filename: `${slug}-1.0.0.zip`,
    slug,
    version: '1.0.0',
    enabled,
    installed_at: '2025-01-01T00:00:00Z',
    name: slug,
    authors: null,
    description: null,
  });

  /**
   * A stack whose game is `state`: each change answers `pending_restart` as the API does
   * (true only while the game runs), after a short delay so a guess would have time to show,
   * or once `hold` lets it go.
   */
  function stubApi(state: 'running' | 'stopped', hold?: Promise<void>) {
    const running = state === 'running';
    let pending = false;
    const answer = (data: unknown) =>
      Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'ok', data }) });
    const fetchMock = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
      const method = options?.method ?? 'GET';
      if (url.endsWith('/server/status')) return answer({ state });
      if (url.endsWith('/metrics/current')) return answer({ players_online: 0 });
      const change = url.match(/\/mods\/([^/]+)(\/enable|\/disable)?$/);
      if (change && method !== 'GET') {
        await (hold ?? new Promise((resolve) => setTimeout(resolve, 50)));
        pending = pending || running;
        const slug = change[1];
        return answer(
          change[2]
            ? { slug, enabled: change[2] === '/enable', pending_restart: running }
            : { slug, pending_restart: running }
        );
      }
      if (url.endsWith('/mods')) {
        return answer({ mods: [mod('alpha', true), mod('beta', false)], pending_restart: pending });
      }
      return answer({});
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  function Harness() {
    const enable = useEnableMod();
    const disable = useDisableMod();
    const remove = useRemoveMod();
    return (
      <>
        <PendingRestartBanner />
        <button onClick={() => disable.mutate('alpha')}>disable</button>
        <button onClick={() => enable.mutate('beta')}>enable</button>
        <button onClick={() => remove.mutate('alpha')}>remove</button>
        <span data-testid="idle">{String(queryIdle(enable, disable, remove))}</span>
      </>
    );
  }

  function queryIdle(...mutations: { isPending: boolean }[]) {
    return mutations.every((m) => !m.isPending);
  }

  /** Records whether the banner was ever in the page, on every DOM change. */
  function watchBanner(): { wasShown: () => boolean; stop: () => void } {
    let shown = false;
    const check = () => {
      if (document.querySelector('[data-testid="pending-restart-banner"]')) shown = true;
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return { wasShown: () => shown, stop: () => observer.disconnect() };
  }

  async function renderLoaded(queryClient: QueryClient) {
    render(<Harness />, { wrapper: createWrapper(queryClient) });
    await waitFor(() => expect(queryClient.getQueryData(queryKeys.mods.all)).toBeDefined());
  }

  it('never shows the banner while the game is stopped', async () => {
    stubApi('stopped');
    const queryClient = createTestQueryClient();
    await renderLoaded(queryClient);
    const watch = watchBanner();

    for (const action of ['disable', 'enable', 'remove']) {
      fireEvent.click(screen.getByRole('button', { name: action }));
      // In flight: the row changed, the notice did not
      await waitFor(() => expect(screen.getByTestId('idle')).toHaveTextContent('false'));
      await waitFor(() => expect(screen.getByTestId('idle')).toHaveTextContent('true'));
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
    }

    watch.stop();
    expect(watch.wasShown()).toBe(false);
    expect(screen.queryByTestId('pending-restart-banner')).not.toBeInTheDocument();
  });

  it.each([
    ['disable', (mods: { slug: string; enabled: boolean }[]) => !mods[0].enabled],
    ['enable', (mods: { slug: string; enabled: boolean }[]) => mods[1].enabled],
    ['remove', (mods: { slug: string; enabled: boolean }[]) => mods.length === 1],
  ])(
    '%s while the game runs: shows the banner as the API answers, not before',
    async (action, applied) => {
      let release: () => void = () => {};
      const fetchMock = stubApi(
        'running',
        new Promise<void>((resolve) => {
          release = resolve;
        })
      );
      const queryClient = createTestQueryClient();
      // No refetch after the change, so the banner can only come from the answer itself
      const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
      await renderLoaded(queryClient);

      fireEvent.click(screen.getByRole('button', { name: action }));
      // In flight, past onMutate: the row changed and the request was sent, but no answer yet
      await waitFor(() => {
        const list = queryClient.getQueryData<{
          data: { mods: { slug: string; enabled: boolean }[] };
        }>(queryKeys.mods.all);
        expect(list && applied(list.data.mods)).toBe(true);
      });
      await waitFor(() =>
        expect(fetchMock.mock.calls.some(([, init]) => init?.method && init.method !== 'GET')).toBe(
          true
        )
      );
      expect(screen.getByTestId('idle')).toHaveTextContent('false');
      expect(screen.queryByTestId('pending-restart-banner')).not.toBeInTheDocument();

      release();
      expect(await screen.findByTestId('pending-restart-banner')).toBeInTheDocument();
      invalidate.mockRestore();
    }
  );
});
