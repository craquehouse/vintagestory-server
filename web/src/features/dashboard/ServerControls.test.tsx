import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode } from 'react';
import { ServerControls } from './ServerControls';
import type { ServerState } from '@/api/types';
import { toast } from 'sonner';
import { seedRole } from '../../../tests/role';

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

// Create a fresh QueryClient for each test
function createTestQueryClient() {
  return seedRole(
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
  );
}

// Wrapper component for rendering with providers
function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe('ServerControls', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('button states when server is stopped (AC: 3)', () => {
    it('enables Start button when server is installed (stopped)', () => {
      const queryClient = createTestQueryClient();
      render(<ServerControls serverState="installed" />, {
        wrapper: createWrapper(queryClient),
      });

      const startButton = screen.getByRole('button', { name: 'Start server' });
      expect(startButton).not.toBeDisabled();
    });

    it('disables Stop button when server is stopped', () => {
      const queryClient = createTestQueryClient();
      render(<ServerControls serverState="installed" />, {
        wrapper: createWrapper(queryClient),
      });

      const stopButton = screen.getByRole('button', { name: 'Stop server' });
      expect(stopButton).toBeDisabled();
    });

    it('disables Restart button when server is stopped', () => {
      const queryClient = createTestQueryClient();
      render(<ServerControls serverState="installed" />, {
        wrapper: createWrapper(queryClient),
      });

      const restartButton = screen.getByRole('button', { name: 'Restart server' });
      expect(restartButton).toBeDisabled();
    });
  });

  describe('button states when server is running (AC: 4)', () => {
    it('disables Start button when server is running', () => {
      const queryClient = createTestQueryClient();
      render(<ServerControls serverState="running" />, {
        wrapper: createWrapper(queryClient),
      });

      const startButton = screen.getByRole('button', { name: 'Start server' });
      expect(startButton).toBeDisabled();
    });

    it('enables Stop button when server is running', () => {
      const queryClient = createTestQueryClient();
      render(<ServerControls serverState="running" />, {
        wrapper: createWrapper(queryClient),
      });

      const stopButton = screen.getByRole('button', { name: 'Stop server' });
      expect(stopButton).not.toBeDisabled();
    });

    it('enables Restart button when server is running', () => {
      const queryClient = createTestQueryClient();
      render(<ServerControls serverState="running" />, {
        wrapper: createWrapper(queryClient),
      });

      const restartButton = screen.getByRole('button', { name: 'Restart server' });
      expect(restartButton).not.toBeDisabled();
    });
  });

  describe('transitional states', () => {
    const transitionalStates: ServerState[] = ['starting', 'stopping', 'installing'];

    it.each(transitionalStates)('disables all buttons when server is %s', (state) => {
      const queryClient = createTestQueryClient();
      render(<ServerControls serverState={state} />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByRole('button', { name: 'Start server' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Stop server' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Restart server' })).toBeDisabled();
    });
  });

  describe('mutation calls (AC: 5)', () => {
    it('calls start mutation when Start button is clicked', async () => {
      const user = userEvent.setup();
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
      render(<ServerControls serverState="installed" />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByRole('button', { name: 'Start server' }));

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          'http://localhost:8080/api/v1alpha1/server/start',
          expect.objectContaining({ method: 'POST' })
        );
      });
    });

    it('calls stop mutation when Stop button is clicked', async () => {
      const user = userEvent.setup();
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
      render(<ServerControls serverState="running" />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByRole('button', { name: 'Stop server' }));
      await user.click(screen.getByRole('button', { name: 'Stop Server' }));

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          'http://localhost:8080/api/v1alpha1/server/stop',
          expect.objectContaining({ method: 'POST' })
        );
      });
    });

    it('calls restart mutation when Restart button is clicked', async () => {
      const user = userEvent.setup();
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
      render(<ServerControls serverState="running" />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByRole('button', { name: 'Restart server' }));
      await user.click(screen.getByRole('button', { name: 'Restart Server' }));

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith(
          'http://localhost:8080/api/v1alpha1/server/restart',
          expect.objectContaining({ method: 'POST' })
        );
      });
    });
  });

  describe('loading states (AC: 5)', () => {
    it('shows loading spinner on Start button during mutation', async () => {
      const user = userEvent.setup();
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
      render(<ServerControls serverState="installed" />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByRole('button', { name: 'Start server' }));

      // Should show loading spinner (button should have animate-spin class on its svg)
      await waitFor(() => {
        const button = screen.getByRole('button', { name: 'Start server' });
        const spinner = button.querySelector('.animate-spin');
        expect(spinner).toBeInTheDocument();
      });

      // Cleanup
      resolvePromise!();
    });
  });

  describe('error state', () => {
    it('disables all buttons when server is in error state', () => {
      const queryClient = createTestQueryClient();
      render(<ServerControls serverState="error" />, {
        wrapper: createWrapper(queryClient),
      });

      // In error state, Start should be disabled (not installed/stopped)
      // Stop and Restart should also be disabled (not running)
      expect(screen.getByRole('button', { name: 'Start server' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Stop server' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Restart server' })).toBeDisabled();
    });
  });

  describe('error handling', () => {
    it('shows error toast when start mutation fails', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockRejectedValue(new Error('Connection failed'));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<ServerControls serverState="installed" />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByRole('button', { name: 'Start server' }));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Failed to start server', {
          description: 'Connection failed',
        });
      });
    });

    it('shows error toast when stop mutation fails', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockRejectedValue(new Error('Stop operation failed'));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<ServerControls serverState="running" />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByRole('button', { name: 'Stop server' }));
      await user.click(screen.getByRole('button', { name: 'Stop Server' }));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Failed to stop server', {
          description: 'Stop operation failed',
        });
      });
    });

    it('shows error toast when restart mutation fails', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockRejectedValue(new Error('Restart failed'));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<ServerControls serverState="running" />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(screen.getByRole('button', { name: 'Restart server' }));
      await user.click(screen.getByRole('button', { name: 'Restart Server' }));

      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Failed to restart server', {
          description: 'Restart failed',
        });
      });
    });
  });

  describe('confirmation', () => {
    let posts: string[];

    /** Answers the metrics with `players`; 'error' fails them, 'pending' never answers. */
    function mockApi(players: number | null | 'error' | 'pending') {
      posts = [];
      globalThis.fetch = vi.fn().mockImplementation((url: string, options?: RequestInit) => {
        if (options?.method === 'POST') posts.push(url.replace(/.*\/server\//, ''));
        if (url.endsWith('/metrics/current')) {
          if (players === 'pending') return new Promise(() => {});
          if (players === 'error') return Promise.reject(new Error('no metrics'));
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve({ status: 'ok', data: { players_online: players } }),
          });
        }
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ status: 'ok', data: { message: 'ok' } }),
        });
      });
    }

    async function renderRunning() {
      const queryClient = createTestQueryClient();
      const view = render(<ServerControls serverState="running" />, {
        wrapper: createWrapper(queryClient),
      });
      // The metrics request has settled, or never will
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      return view;
    }

    it.each([
      [0, 'No players are online.'],
      [1, '1 player is online and will be disconnected.'],
      [3, '3 players are online and will be disconnected.'],
      [null, 'Any connected players will be disconnected.'],
    ])('asks before a stop with %s players online', async (players, text) => {
      mockApi(players);
      const user = userEvent.setup();
      await renderRunning();

      await user.click(screen.getByRole('button', { name: 'Stop server' }));

      expect(screen.getByTestId('stop-confirm-dialog')).toHaveTextContent(text);
      expect(posts).toEqual([]);
      await user.click(screen.getByRole('button', { name: 'Stop Server' }));
      await waitFor(() => expect(posts).toEqual(['stop']));
    });

    it('does not stop the server when the dialog is cancelled', async () => {
      mockApi(2);
      const user = userEvent.setup();
      await renderRunning();

      await user.click(screen.getByRole('button', { name: 'Stop server' }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByTestId('stop-confirm-dialog')).not.toBeInTheDocument();
      expect(posts).toEqual([]);
    });

    it('restarts with one click when nobody is online', async () => {
      mockApi(0);
      const user = userEvent.setup();
      await renderRunning();

      await user.click(screen.getByRole('button', { name: 'Restart server' }));

      await waitFor(() => expect(posts).toEqual(['restart']));
      expect(screen.queryByTestId('restart-confirm-dialog')).not.toBeInTheDocument();
    });

    it.each([
      [2, '2 players are online'],
      [null, 'Any connected players'],
      ['error', 'Any connected players'],
      ['pending', 'Any connected players'],
    ] as const)('asks before a restart when the player count is %s', async (players, text) => {
      mockApi(players);
      const user = userEvent.setup();
      await renderRunning();

      await user.click(screen.getByRole('button', { name: 'Restart server' }));

      expect(screen.getByTestId('restart-confirm-dialog')).toHaveTextContent(text);
      expect(posts).toEqual([]);
      await user.click(screen.getByRole('button', { name: 'Restart Server' }));
      await waitFor(() => expect(posts).toEqual(['restart']));
    });

    it('does not restart the server when the dialog is cancelled', async () => {
      mockApi(2);
      const user = userEvent.setup();
      await renderRunning();

      await user.click(screen.getByRole('button', { name: 'Restart server' }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByTestId('restart-confirm-dialog')).not.toBeInTheDocument();
      expect(posts).toEqual([]);
    });

    it.each([
      ['stop', 'Stop server'],
      ['restart', 'Restart server'],
    ])('drops the %s question when the server stops meanwhile', async (action, button) => {
      mockApi(2);
      const user = userEvent.setup();
      const { rerender } = await renderRunning();
      await user.click(screen.getByRole('button', { name: button }));
      expect(screen.getByTestId(`${action}-confirm-dialog`)).toBeInTheDocument();

      rerender(<ServerControls serverState="installed" />);
      expect(screen.queryByTestId(`${action}-confirm-dialog`)).not.toBeInTheDocument();
      rerender(<ServerControls serverState="running" />);
      expect(screen.queryByTestId(`${action}-confirm-dialog`)).not.toBeInTheDocument();
    });
  });
});
