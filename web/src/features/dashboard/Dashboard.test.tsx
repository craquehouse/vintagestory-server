/**
 * Tests for Dashboard component.
 *
 * Story 12.4: Dashboard Stats Cards
 * Story 11.6: Dashboard & Navigation Cleanup
 * Story 12.5: Dashboard Time-Series Charts
 *
 * Tests verify the Dashboard shows:
 * - Empty state with link to Installation page when server not installed
 * - Installing state with spinner and link to view progress
 * - Stat cards grid with server status, memory, disk, and uptime when installed
 * - Time-series chart with time range selector when installed (Story 12.5)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { type ReactNode } from 'react';
import { Dashboard } from './Dashboard';
// Loads the chunk before the tests: on a busy machine that can take longer than the 1 s a
// test waits. React.lazy still shows its fallback first (Story 37.3)
import './MetricsChart';
import { queryKeys } from '@/api/query-keys';
import type { ServerStatus, MetricsSnapshot } from '@/api/types';
import { seedRole } from '../../../tests/role';

// Mock ResizeObserver for Recharts ResponsiveContainer
class MockResizeObserver {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}
globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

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

// Wrapper component for rendering with providers (includes MemoryRouter for Link)
function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    );
  };
}

// Create a full ServerStatus with defaults for optional fields
function createServerStatus(
  overrides: Partial<ServerStatus> & Pick<ServerStatus, 'state'>
): ServerStatus {
  return {
    state: overrides.state,
    version: overrides.version ?? null,
    build: overrides.build ?? null,
    buildVersion: overrides.buildVersion ?? null,
    updateVersion: overrides.updateVersion ?? null,
    newerGameVersion: overrides.newerGameVersion ?? null,
    uptimeSeconds: overrides.uptimeSeconds ?? null,
    lastExitCode: overrides.lastExitCode ?? null,
    availableStableVersion: overrides.availableStableVersion ?? null,
    availableUnstableVersion: overrides.availableUnstableVersion ?? null,
    versionLastChecked: overrides.versionLastChecked ?? null,
    diskSpace: overrides.diskSpace ?? null,
  };
}

// Mock server status responses
function mockServerStatus(status: ServerStatus) {
  return {
    ok: true,
    json: () =>
      Promise.resolve({
        status: 'ok',
        data: status,
      }),
  };
}

// Mock metrics history response (Story 12.5)
function mockMetricsHistory(metrics: MetricsSnapshot[]) {
  return {
    ok: true,
    json: () =>
      Promise.resolve({
        status: 'ok',
        data: {
          metrics,
          count: metrics.length,
        },
      }),
  };
}

// Mock API settings response with the seconds between metrics collections
function mockApiSettings(metricsCollectionInterval: number) {
  return {
    ok: true,
    json: () =>
      Promise.resolve({
        status: 'ok',
        data: { settings: { metrics_collection_interval: metricsCollectionInterval } },
      }),
  };
}

// Sample metrics data for chart tests
const sampleMetrics: MetricsSnapshot[] = [
  {
    timestamp: '2026-01-17T10:00:00Z',
    apiMemoryMb: 100,
    apiCpuPercent: 2.0,
    gameMemoryMb: 500,
    gameCpuPercent: 15.0,
    playersOnline: 0,
  },
  {
    timestamp: '2026-01-17T10:10:00Z',
    apiMemoryMb: 105,
    apiCpuPercent: 2.2,
    gameMemoryMb: 510,
    gameCpuPercent: 15.5,
    playersOnline: 1,
  },
];

describe('Dashboard', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('not installed state (AC: 1, 2)', () => {
    it('shows empty state card when server is not installed', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(mockServerStatus(createServerStatus({ state: 'not_installed' })));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('dashboard-empty')).toBeInTheDocument();
      });

      // Should show "Server Not Installed" message
      expect(screen.getByText(/server not installed/i)).toBeInTheDocument();
    });

    it('shows link to Installation page in empty state', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(mockServerStatus(createServerStatus({ state: 'not_installed' })));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('dashboard-empty')).toBeInTheDocument();
      });

      // Should have link to Installation page
      const installLink = screen.getByRole('link', { name: /installation/i });
      expect(installLink).toBeInTheDocument();
      expect(installLink).toHaveAttribute('href', '/game-server/version');
    });

    it('does not show server controls in empty state', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(mockServerStatus(createServerStatus({ state: 'not_installed' })));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('dashboard-empty')).toBeInTheDocument();
      });

      // Control buttons should not be visible
      expect(screen.queryByRole('button', { name: 'Start server' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Stop server' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Restart server' })).not.toBeInTheDocument();
    });
  });

  describe('installing state (AC: 1, 2)', () => {
    it('shows installing state with spinner and progress link', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(mockServerStatus(createServerStatus({ state: 'installing' })));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('dashboard-empty')).toBeInTheDocument();
      });

      // Should show "Installation in Progress" message
      expect(screen.getByText(/installation in progress/i)).toBeInTheDocument();

      // Should have link to view installation progress
      const progressLink = screen.getByRole('link', { name: /view installation progress/i });
      expect(progressLink).toBeInTheDocument();
      expect(progressLink).toHaveAttribute('href', '/game-server/version');
    });

    it('does not show server controls during installation', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(mockServerStatus(createServerStatus({ state: 'installing' })));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('dashboard-empty')).toBeInTheDocument();
      });

      // Control buttons should not be visible
      expect(screen.queryByRole('button', { name: 'Start server' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Stop server' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Restart server' })).not.toBeInTheDocument();
    });
  });

  describe('failed installation', () => {
    it('shows the install error with a link to the Installation page', async () => {
      globalThis.fetch = vi.fn().mockImplementation(async (url: string) =>
        url.endsWith('/install/status')
          ? {
              ok: true,
              json: () =>
                Promise.resolve({
                  status: 'ok',
                  data: {
                    state: 'error',
                    stage: null,
                    percentage: null,
                    version: '1.21.6',
                    error: 'Connection reset during download',
                    error_code: 'INSTALLATION_FAILED',
                    message: null,
                  },
                }),
            }
          : mockServerStatus(createServerStatus({ state: 'error' }))
      );
      render(<Dashboard />, { wrapper: createWrapper(createTestQueryClient()) });

      expect(await screen.findByText('Connection reset during download')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Go to Installation' })).toHaveAttribute(
        'href',
        '/game-server/version'
      );
      expect(screen.queryByTestId('dashboard-stats-grid')).not.toBeInTheDocument();
    });
  });

  describe('stopped state (AC: 3)', () => {
    it('shows ServerStatusBadge with Stopped status', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(
          mockServerStatus(createServerStatus({ state: 'installed', version: '1.21.3' }))
        );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        // Look for the badge specifically (it has the role="status" aria attribute)
        expect(screen.getByRole('status')).toHaveTextContent('Stopped');
      });
    });

    it('displays server version when stopped', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(
          mockServerStatus(createServerStatus({ state: 'installed', version: '1.21.3' }))
        );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Version 1.21.3')).toBeInTheDocument();
      });
    });

    it('enables Start button and disables Stop/Restart when stopped', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(
          mockServerStatus(createServerStatus({ state: 'installed', version: '1.21.3' }))
        );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Start server' })).not.toBeDisabled();
      });

      expect(screen.getByRole('button', { name: 'Stop server' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Restart server' })).toBeDisabled();
    });
  });

  describe('running state (AC: 4)', () => {
    it('shows ServerStatusBadge with Running status', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        mockServerStatus(
          createServerStatus({
            state: 'running',
            version: '1.21.3',
            uptimeSeconds: 3600,
          })
        )
      );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Running')).toBeInTheDocument();
      });
    });

    it('displays server version when running', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        mockServerStatus(
          createServerStatus({
            state: 'running',
            version: '1.21.3',
            uptimeSeconds: 3660, // 1 hour, 1 minute
          })
        )
      );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Version 1.21.3')).toBeInTheDocument();
      });
    });

    it('displays Stratum with its base game version (Story 33.6)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue(
        mockServerStatus(
          createServerStatus({
            state: 'running',
            version: '1.22.7',
            build: 'stratum',
            buildVersion: '1.22.7-stratum.3',
          })
        )
      );

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      expect(await screen.findByTestId('server-status-card-version')).toHaveTextContent(
        'Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)'
      );
    });

    it('enables Stop/Restart buttons and disables Start when running', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        mockServerStatus(
          createServerStatus({
            state: 'running',
            version: '1.21.3',
            uptimeSeconds: 3600,
          })
        )
      );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: 'Stop server' })).not.toBeDisabled();
      });

      expect(screen.getByRole('button', { name: 'Restart server' })).not.toBeDisabled();
      expect(screen.getByRole('button', { name: 'Start server' })).toBeDisabled();
    });
  });

  describe('auto-refresh (AC: 6)', () => {
    it('polls server status using TanStack Query', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        mockServerStatus(
          createServerStatus({
            state: 'running',
            version: '1.21.3',
            uptimeSeconds: 3600,
          })
        )
      );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Running')).toBeInTheDocument();
      });

      // The hook uses useQuery which enables polling
      // We verify the query was made with the correct endpoint
      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:8080/api/v1alpha1/server/status',
        expect.anything()
      );
    });
  });

  describe('loading state', () => {
    it('shows Dashboard heading and loading message while fetching status', () => {
      // Don't resolve the fetch immediately
      const mockFetch = vi.fn().mockImplementation(() => new Promise(() => {}));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
      expect(screen.getByText('Loading server status...')).toBeInTheDocument();
      // One skeleton per card, in the layout the cards will have
      for (const id of ['server-status', 'memory', 'disk', 'uptime', 'players']) {
        expect(screen.getByTestId(`${id}-card`)).toHaveAttribute('aria-busy', 'true');
      }
    });
  });

  describe('error state', () => {
    it('shows Dashboard heading and error message when status fetch fails', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByText('Error Loading Status')).toBeInTheDocument();
      });
      expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    });
  });

  describe('stat cards grid (Story 12.4)', () => {
    it('renders stats grid with 5 cards when server is installed (AC: 1)', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        mockServerStatus(
          createServerStatus({
            state: 'running',
            version: '1.21.3',
            uptimeSeconds: 3600,
            diskSpace: {
              totalGb: 100,
              usedGb: 55,
              availableGb: 45,
              usagePercent: 55,
              warning: false,
            },
          })
        )
      );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('dashboard-stats-grid')).toBeInTheDocument();
      });

      // Verify all 5 stat cards are present
      expect(screen.getByTestId('server-status-card')).toBeInTheDocument();
      expect(screen.getByTestId('memory-card')).toBeInTheDocument();
      expect(screen.getByTestId('disk-card')).toBeInTheDocument();
      expect(screen.getByTestId('uptime-card')).toBeInTheDocument();
      expect(screen.getByTestId('players-card')).toBeInTheDocument();
    });

    it('places the Players card directly after the Uptime card (Story 22.1, AC 8)', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        mockServerStatus(
          createServerStatus({
            state: 'running',
            version: '1.21.3',
            uptimeSeconds: 3600,
          })
        )
      );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('dashboard-stats-grid')).toBeInTheDocument();
      });

      const order = Array.from(screen.getByTestId('dashboard-stats-grid').children).map((child) =>
        child.getAttribute('data-testid')
      );
      expect(order.indexOf('players-card')).toBe(order.indexOf('uptime-card') + 1);
    });

    it('shows Stopped on the Players card when the server is installed but stopped (Story 22.1, AC 8)', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        mockServerStatus(
          createServerStatus({
            state: 'installed',
            version: '1.21.3',
          })
        )
      );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('players-card-value')).toHaveTextContent('Stopped');
      });
      expect(screen.getByTestId('players-card-subtitle')).toHaveTextContent('No players can join');
    });

    it('shows responsive grid layout (AC: 5)', async () => {
      const mockFetch = vi.fn().mockResolvedValue(
        mockServerStatus(
          createServerStatus({
            state: 'installed',
            version: '1.21.3',
          })
        )
      );
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('dashboard-stats-grid')).toBeInTheDocument();
      });

      const grid = screen.getByTestId('dashboard-stats-grid');
      // Check for responsive grid classes (sm breakpoint at 640px)
      expect(grid.className).toContain('grid');
      expect(grid.className).toContain('sm:grid-cols-2');
      expect(grid.className).toContain('lg:grid-cols-3');
      // Server Status takes two columns, so the five cards leave no gap
      expect(screen.getByTestId('server-status-card').parentElement).toHaveClass('sm:col-span-2');
    });

    it('does not show stats grid when server not installed', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(mockServerStatus(createServerStatus({ state: 'not_installed' })));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('dashboard-empty')).toBeInTheDocument();
      });

      expect(screen.queryByTestId('dashboard-stats-grid')).not.toBeInTheDocument();
    });
  });

  describe('metrics chart (Story 12.5)', () => {
    it('renders chart card when server is installed (AC: 1)', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/server/status')) {
          return Promise.resolve(
            mockServerStatus(createServerStatus({ state: 'running', version: '1.21.3' }))
          );
        }
        if (url.includes('/metrics/history')) {
          return Promise.resolve(mockMetricsHistory(sampleMetrics));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('metrics-chart-card')).toBeInTheDocument();
      });

      // Should show chart title
      expect(screen.getByText('Memory Usage Over Time')).toBeInTheDocument();
    });

    it('renders time range selector with all options (AC: 3)', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/server/status')) {
          return Promise.resolve(
            mockServerStatus(createServerStatus({ state: 'installed', version: '1.21.3' }))
          );
        }
        if (url.includes('/metrics/history')) {
          return Promise.resolve(mockMetricsHistory([]));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('time-range-selector')).toBeInTheDocument();
      });

      // Should have all time range options
      expect(screen.getByText('15m')).toBeInTheDocument();
      expect(screen.getByText('1h')).toBeInTheDocument();
      expect(screen.getByText('6h')).toBeInTheDocument();
      expect(screen.getByText('24h')).toBeInTheDocument();
    });

    it('defaults to 1h time range selected (AC: 3)', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/server/status')) {
          return Promise.resolve(
            mockServerStatus(createServerStatus({ state: 'installed', version: '1.21.3' }))
          );
        }
        if (url.includes('/metrics/history')) {
          return Promise.resolve(mockMetricsHistory([]));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('time-range-60')).toHaveAttribute('aria-pressed', 'true');
      });
    });

    it('changes time range when clicking selector (AC: 3)', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/server/status')) {
          return Promise.resolve(
            mockServerStatus(createServerStatus({ state: 'installed', version: '1.21.3' }))
          );
        }
        if (url.includes('/metrics/history')) {
          return Promise.resolve(mockMetricsHistory([]));
        }
        if (url.includes('/config/api')) {
          return Promise.resolve(mockApiSettings(60));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('time-range-selector')).toBeInTheDocument();
      });

      // Click 6h option, offered once the settings say 6 hours are kept
      await waitFor(() => {
        expect(screen.getByText('6h')).toBeEnabled();
      });
      await user.click(screen.getByText('6h'));

      // Should now be selected
      expect(screen.getByTestId('time-range-360')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('time-range-60')).toHaveAttribute('aria-pressed', 'false');
    });

    it('shows loading state for chart while fetching (AC: 1)', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/server/status')) {
          return Promise.resolve(
            mockServerStatus(createServerStatus({ state: 'running', version: '1.21.3' }))
          );
        }
        if (url.includes('/metrics/history')) {
          // Never resolve to keep loading
          return new Promise(() => {});
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('metrics-chart-loading')).toBeInTheDocument();
      });

      expect(screen.getByText('Loading chart...')).toBeInTheDocument();
    });

    it('renders chart with data when loaded (AC: 1, 2)', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/server/status')) {
          return Promise.resolve(
            mockServerStatus(createServerStatus({ state: 'running', version: '1.21.3' }))
          );
        }
        if (url.includes('/metrics/history')) {
          return Promise.resolve(mockMetricsHistory(sampleMetrics));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('metrics-chart')).toBeInTheDocument();
      });
    });

    it('shows empty state when no metrics data (AC: 1)', async () => {
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/server/status')) {
          return Promise.resolve(
            mockServerStatus(createServerStatus({ state: 'installed', version: '1.21.3' }))
          );
        }
        if (url.includes('/metrics/history')) {
          return Promise.resolve(mockMetricsHistory([]));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('metrics-chart-empty')).toBeInTheDocument();
      });

      expect(screen.getByText('No metrics data available')).toBeInTheDocument();
    });

    /** Answer status, history and settings; `history` may change between calls. */
    function stubDashboard(
      history: (url: string) => Promise<unknown>,
      metricsCollectionInterval = 10
    ) {
      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/server/status')) {
          return Promise.resolve(mockServerStatus(createServerStatus({ state: 'running' })));
        }
        if (url.includes('/metrics/history')) {
          return history(url);
        }
        if (url.includes('/config/api')) {
          return Promise.resolve(mockApiSettings(metricsCollectionInterval));
        }
        return Promise.reject(new Error(`Unexpected URL: ${url}`));
      });
      render(<Dashboard />, { wrapper: createWrapper(createTestQueryClient()) });
    }

    it('keeps the chart and its type while another time range loads', async () => {
      const user = userEvent.setup();
      let answer: (value: unknown) => void = () => {};
      stubDashboard((url) =>
        url.includes('minutes=60')
          ? Promise.resolve(mockMetricsHistory(sampleMetrics))
          : new Promise((resolve) => (answer = resolve))
      );
      await user.click(await screen.findByTestId('chart-type-stacked'));
      expect(screen.queryByTestId('metrics-chart-updating')).not.toBeInTheDocument();

      await user.click(screen.getByTestId('time-range-15'));

      expect(screen.getByTestId('metrics-chart-updating')).toBeInTheDocument();
      expect(screen.queryByTestId('metrics-chart-loading')).not.toBeInTheDocument();
      expect(screen.getByTestId('chart-type-stacked')).toHaveAttribute('aria-pressed', 'true');

      answer(mockMetricsHistory(sampleMetrics));
      await waitFor(() => {
        expect(screen.queryByTestId('metrics-chart-updating')).not.toBeInTheDocument();
      });
      expect(screen.getByTestId('chart-type-stacked')).toHaveAttribute('aria-pressed', 'true');
    });

    it('shows the error and Retry, not the empty state, when the history fails to load', async () => {
      const user = userEvent.setup();
      let fails = true;
      stubDashboard(() =>
        fails
          ? Promise.reject(new Error('History is down'))
          : Promise.resolve(mockMetricsHistory(sampleMetrics))
      );

      const error = await screen.findByTestId('metrics-chart-error');
      expect(error).toHaveTextContent('Error loading chart data');
      expect(error).toHaveTextContent('History is down');
      expect(screen.queryByText('No metrics data available')).not.toBeInTheDocument();

      fails = false;
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      expect(await screen.findByTestId('metrics-chart')).toBeInTheDocument();
      expect(screen.queryByTestId('metrics-chart-error')).not.toBeInTheDocument();
    });

    it('disables the ranges the default 10s interval keeps no metrics for', async () => {
      stubDashboard(() => Promise.resolve(mockMetricsHistory(sampleMetrics)));

      expect(await screen.findByTestId('time-range-60')).toBeEnabled();
      expect(screen.getByTestId('time-range-360')).toBeDisabled();
      expect(screen.getByTestId('time-range-1440')).toBeDisabled();
      expect(screen.queryByTestId('metrics-collection-disabled')).not.toBeInTheDocument();
    });

    it('says so when metrics collection is turned off', async () => {
      stubDashboard(() => Promise.resolve(mockMetricsHistory(sampleMetrics)), 0);

      expect(await screen.findByTestId('metrics-collection-disabled')).toHaveTextContent(
        'Metrics collection is turned off'
      );
    });

    it('does not show chart when server not installed', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue(mockServerStatus(createServerStatus({ state: 'not_installed' })));
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });

      await waitFor(() => {
        expect(screen.getByTestId('dashboard-empty')).toBeInTheDocument();
      });

      expect(screen.queryByTestId('metrics-chart-card')).not.toBeInTheDocument();
    });
  });

  describe('mod updates notice (Story 14.5)', () => {
    it('shows the number of mods with updates', async () => {
      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/mods/updates')) {
          return Promise.resolve({
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: { game_version: '1.22.7', checked_at: null, update_count: 3, mods: [] },
              }),
          });
        }
        return Promise.resolve(mockServerStatus(createServerStatus({ state: 'running' })));
      });

      render(<Dashboard />, { wrapper: createWrapper(createTestQueryClient()) });

      const notice = await screen.findByTestId('mod-updates-notice');
      expect(notice).toHaveTextContent('3 mod updates available');
      expect(notice).toHaveAttribute('href', '/game-server/mods/installed?updates=1');
    });
  });

  describe('a failed poll', () => {
    it.each([
      ['running', 'dashboard-stats-grid'],
      ['not_installed', 'dashboard-empty'],
    ] as const)('keeps the %s view with a warning', async (state, testId) => {
      let down = false;
      globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/metrics')) return mockMetricsHistory(sampleMetrics);
        if (down) throw new Error('Network error');
        return mockServerStatus(createServerStatus({ state, version: '1.21.3' }));
      });
      const queryClient = createTestQueryClient();
      render(<Dashboard />, { wrapper: createWrapper(queryClient) });
      const view = await screen.findByTestId(testId);

      down = true;
      await act(() => queryClient.refetchQueries({ queryKey: queryKeys.server.status }));

      expect(await screen.findByTestId('connection-lost-banner')).toHaveTextContent(
        'Connection lost — retrying...'
      );
      expect(screen.getByTestId(testId)).toBe(view);
      expect(screen.queryByText('Error Loading Status')).not.toBeInTheDocument();

      down = false;
      await userEvent.click(screen.getByTestId('connection-lost-retry'));
      await waitFor(() =>
        expect(screen.queryByTestId('connection-lost-banner')).not.toBeInTheDocument()
      );
    });
  });
});
