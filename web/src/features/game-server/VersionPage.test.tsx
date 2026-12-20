import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { type ReactNode } from 'react';
import { VersionPage } from './VersionPage';
import { queryKeys } from '@/api/query-keys';
import { toast } from 'sonner';
import { seedRole } from '../../../tests/role';

// Mock sonner toast for verifying toast notifications
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

/**
 * VersionPage Tests - Story 11.2
 *
 * Tests cover:
 * - Loading state
 * - Error state
 * - Not installed state (shows ServerInstallCard)
 * - Installing state (shows ServerInstallCard with progress)
 * - Installed state (shows version info and status)
 * - Update available indicator
 */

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

// Wrapper component for rendering with QueryClientProvider
function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    );
  };
}

// Mock server status responses (snake_case as from API)
const mockNotInstalledStatus = {
  status: 'ok',
  data: {
    state: 'not_installed',
    version: null,
    build: null,
    build_version: null,
    update_version: null,
    newer_game_version: null,
    uptime_seconds: null,
    last_exit_code: null,
    available_stable_version: '1.21.6',
    available_unstable_version: '1.22.0-pre.1',
    version_last_checked: '2026-01-10T10:00:00Z',
    disk_space: null,
  },
};

const mockInstalledStatus = {
  status: 'ok',
  data: {
    state: 'installed',
    version: '1.21.5',
    build: 'vanilla',
    build_version: '1.21.5',
    update_version: '1.21.6',
    newer_game_version: null,
    uptime_seconds: null,
    last_exit_code: 0,
    available_stable_version: '1.21.6',
    available_unstable_version: '1.22.0-pre.1',
    version_last_checked: '2026-01-10T10:00:00Z',
    disk_space: {
      total_gb: 100,
      used_gb: 50,
      available_gb: 50,
      usage_percent: 50,
      warning: false,
    },
  },
};

const mockRunningStatus = {
  status: 'ok',
  data: {
    state: 'running',
    version: '1.21.6',
    build: 'vanilla',
    build_version: '1.21.6',
    update_version: null,
    newer_game_version: null,
    uptime_seconds: 3600,
    last_exit_code: null,
    available_stable_version: '1.21.6',
    available_unstable_version: '1.22.0-pre.1',
    version_last_checked: '2026-01-10T10:00:00Z',
    disk_space: {
      total_gb: 100,
      used_gb: 50,
      available_gb: 50,
      usage_percent: 50,
      warning: false,
    },
  },
};

const mockInstallingStatus = {
  status: 'ok',
  data: {
    state: 'installing',
    version: null,
    build: null,
    build_version: null,
    update_version: null,
    newer_game_version: null,
    uptime_seconds: null,
    last_exit_code: null,
    available_stable_version: '1.21.6',
    available_unstable_version: '1.22.0-pre.1',
    version_last_checked: '2026-01-10T10:00:00Z',
    disk_space: null,
  },
};

const mockInstallProgress = {
  status: 'ok',
  data: {
    state: 'installing',
    stage: 'downloading',
    percentage: 45,
    version: '1.21.6',
    error: null,
    error_code: null,
    message: 'Downloading VintageStory 1.21.6...',
  },
};

// Story 13.3: Mock versions list response
const mockVersionsList = {
  status: 'ok',
  data: {
    versions: [
      {
        version: '1.21.6',
        filename: 'vs_server_linux-x64_1.21.6.tar.gz',
        filesize: '45.2 MB',
        md5: 'abc123',
        cdn_url: 'https://cdn.example.com/1.21.6',
        local_url: '/local/1.21.6',
        is_latest: true,
        channel: 'stable',
      },
      {
        version: '1.21.5',
        filename: 'vs_server_linux-x64_1.21.5.tar.gz',
        filesize: '44.8 MB',
        md5: 'def456',
        cdn_url: 'https://cdn.example.com/1.21.5',
        local_url: '/local/1.21.5',
        is_latest: false,
        channel: 'stable',
      },
      {
        version: '1.22.0-pre.1',
        filename: 'vs_server_linux-x64_1.22.0-pre.1.tar.gz',
        filesize: '46.1 MB',
        md5: 'ghi789',
        cdn_url: 'https://cdn.example.com/1.22.0-pre.1',
        local_url: '/local/1.22.0-pre.1',
        is_latest: true,
        channel: 'unstable',
      },
    ],
    total: 3,
    cached: true,
    cached_at: '2026-01-13T10:00:00Z',
  },
};

const mockStableVersionsList = {
  status: 'ok',
  data: {
    versions: [
      {
        version: '1.21.6',
        filename: 'vs_server_linux-x64_1.21.6.tar.gz',
        filesize: '45.2 MB',
        md5: 'abc123',
        cdn_url: 'https://cdn.example.com/1.21.6',
        local_url: '/local/1.21.6',
        is_latest: true,
        channel: 'stable',
      },
      {
        version: '1.21.5',
        filename: 'vs_server_linux-x64_1.21.5.tar.gz',
        filesize: '44.8 MB',
        md5: 'def456',
        cdn_url: 'https://cdn.example.com/1.21.5',
        local_url: '/local/1.21.5',
        is_latest: false,
        channel: 'stable',
      },
    ],
    total: 2,
    cached: true,
    cached_at: '2026-01-13T10:00:00Z',
  },
};

// Story 33.6: Stratum's releases (GET /versions?build=stratum), newest first
const mockStratumVersionsList = {
  status: 'ok',
  data: {
    build: 'stratum',
    versions: [
      {
        version: '1.22.7-stratum.4-indev.1',
        base_version: '1.22.7',
        prerelease: true,
        published_at: '2026-12-19T10:00:00Z',
        channel: 'unstable',
        is_latest: true,
      },
      {
        version: '1.22.7-stratum.3',
        base_version: '1.22.7',
        prerelease: false,
        published_at: '2026-12-18T10:00:00Z',
        channel: 'stable',
        is_latest: true,
      },
      {
        version: '1.22.6-stratum.2',
        base_version: '1.22.6',
        prerelease: false,
        published_at: '2026-12-01T10:00:00Z',
        channel: 'stable',
        is_latest: false,
      },
    ],
    total: 3,
    cached: true,
    cached_at: '2026-12-20T10:00:00Z',
  },
};

describe('VersionPage', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('loading state', () => {
    it('shows loading state while fetching server status', () => {
      // Make fetch never resolve
      globalThis.fetch = vi.fn().mockReturnValue(new Promise(() => {}));

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('version-page-loading')).toBeInTheDocument();
      expect(screen.getByText('Loading server status...')).toBeInTheDocument();
    });
  });

  describe('error state', () => {
    it('shows error message on fetch failure', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        json: () => Promise.resolve({ detail: 'Server error' }),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-page-error')).toBeInTheDocument();
      });
    });
  });

  /**
   * Story 13.5: Not installed state now shows version browser instead of ServerInstallCard
   */
  describe('not installed state (AC: 1, Story 13.5)', () => {
    it('shows "Server Installation" title when not installed', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockNotInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-page')).toBeInTheDocument();
      });

      expect(screen.getByTestId('version-page-title')).toHaveTextContent('Server Installation');
    });

    it('shows version browser instead of ServerInstallCard when not installed', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockNotInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-page')).toBeInTheDocument();
      });

      // Should NOT show ServerInstallCard anymore
      expect(screen.queryByText('Install Server')).not.toBeInTheDocument();
      expect(
        screen.queryByPlaceholderText('e.g., stable, unstable, 1.21.6')
      ).not.toBeInTheDocument();

      // Should show version browser components
      await waitFor(() => {
        expect(screen.getByTestId('version-table')).toBeInTheDocument();
      });
      expect(screen.getByTestId('channel-filter')).toBeInTheDocument();
      expect(screen.getByText('Available Versions')).toBeInTheDocument();
    });

    it('shows VersionTable with versions when not installed', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockNotInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-table')).toBeInTheDocument();
      });

      // Should show all versions
      expect(screen.getByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      expect(screen.getByTestId('version-table-row-1.21.5')).toBeInTheDocument();
      expect(screen.getByTestId('version-table-row-1.22.0-pre.1')).toBeInTheDocument();
    });

    it('opens InstallVersionDialog on Select button click when not installed', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockNotInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      // Wait for versions to load
      await waitFor(() => {
        expect(screen.getByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      });

      // Click Select button for a version
      await user.click(screen.getByTestId('version-table-select-1.21.6'));

      // Dialog should open showing "Install" action (since not installed)
      await waitFor(() => {
        expect(screen.getByTestId('install-version-dialog')).toBeInTheDocument();
      });
      expect(screen.getByTestId('dialog-title')).toHaveTextContent('Install Server Version');
    });

    it('enables channel filter when not installed', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions?channel=stable')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockStableVersionsList),
          };
        }
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockNotInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('channel-filter')).toBeInTheDocument();
      });

      // Initially shows all versions including unstable
      await waitFor(() => {
        expect(screen.getByTestId('version-table-row-1.22.0-pre.1')).toBeInTheDocument();
      });

      // Click Stable tab
      await user.click(screen.getByTestId('channel-filter-stable'));

      // Wait for filtered results - unstable should be removed
      await waitFor(() => {
        expect(screen.queryByTestId('version-table-row-1.22.0-pre.1')).not.toBeInTheDocument();
      });

      // Stable versions should still be present
      expect(screen.getByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      expect(screen.getByTestId('version-table-row-1.21.5')).toBeInTheDocument();
    });
  });

  describe('installed state (AC: 2)', () => {
    it('shows "Server Version" title when installed', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockInstalledStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-page')).toBeInTheDocument();
      });

      expect(screen.getByTestId('version-page-title')).toHaveTextContent('Server Version');
    });

    it('shows installed version prominently', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockInstalledStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('installed-version-card')).toBeInTheDocument();
      });

      expect(screen.getByTestId('installed-version')).toHaveTextContent('1.21.5');
      expect(screen.getByText('Installed Version')).toBeInTheDocument();
    });

    it('shows server status badge when stopped (installed state)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockInstalledStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('installed-version-card')).toBeInTheDocument();
      });

      // 'installed' state shows as "Stopped" in ServerStatusBadge
      expect(screen.getByText('Stopped')).toBeInTheDocument();
    });

    it('shows server status badge when running', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockRunningStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('installed-version-card')).toBeInTheDocument();
      });

      expect(screen.getByText('Running')).toBeInTheDocument();
    });
  });

  describe('installing state (AC: 3)', () => {
    it('shows ServerInstallCard with progress during installation', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/install/status')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockInstallProgress),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstallingStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-page')).toBeInTheDocument();
      });

      // Should show ServerInstallCard in installing mode
      expect(screen.getByText('Installation in progress...')).toBeInTheDocument();

      // Wait for install status to load and show progress
      await waitFor(() => {
        expect(screen.getByText('45%')).toBeInTheDocument();
      });
      expect(screen.getByText('Downloading...')).toBeInTheDocument();
    });

    it('shows "Server Installation" title during installation', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockInstallingStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-page')).toBeInTheDocument();
      });

      expect(screen.getByTestId('version-page-title')).toHaveTextContent('Server Installation');
    });
  });

  describe('update available indicator (AC: 4)', () => {
    it('shows update available banner when newer version exists', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockInstalledStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('installed-version-card')).toBeInTheDocument();
      });

      // mockInstalledStatus has version 1.21.5 and availableStableVersion 1.21.6
      expect(screen.getByTestId('update-available-banner')).toBeInTheDocument();
      expect(screen.getByText('Update Available: 1.21.6')).toBeInTheDocument();
    });

    it('does not show update banner when version is current', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockRunningStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('installed-version-card')).toBeInTheDocument();
      });

      // mockRunningStatus has version 1.21.6 and availableStableVersion 1.21.6 (same)
      expect(screen.queryByTestId('update-available-banner')).not.toBeInTheDocument();
    });

    // Story 33.6: the update is the status's `updateVersion` (Story 33.5, Epic 33 ADR-4
    // decision 3); the API applies Story 21.5's precedence rule for Vintage Story
    describe('update offer follows the status (Story 33.6)', () => {
      afterEach(() => {
        vi.unstubAllGlobals();
      });

      function stubStatus(data: Record<string, unknown>) {
        const status = { ...mockInstalledStatus, data: { ...mockInstalledStatus.data, ...data } };
        vi.stubGlobal(
          'fetch',
          vi.fn().mockImplementation(async (url: string) => ({
            ok: true,
            json: () =>
              Promise.resolve(
                url.includes('/versions')
                  ? url.includes('build=stratum')
                    ? mockStratumVersionsList
                    : mockVersionsList
                  : status
              ),
          }))
        );
      }

      it('offers no update when the status names none, whatever the latest stable is', async () => {
        stubStatus({ version: '1.21.5', available_stable_version: '1.21.6', update_version: null });
        render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

        expect(await screen.findByTestId('installed-version')).toHaveTextContent('1.21.5');
        expect(screen.queryByTestId('update-available-banner')).not.toBeInTheDocument();
      });

      it('does not fetch the stable versions for an installed server', async () => {
        stubStatus({ version: '1.21.5', update_version: '1.21.6' });
        render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

        expect(await screen.findByTestId('quick-install-button')).toHaveTextContent(
          'Update to 1.21.6'
        );
        expect(await screen.findByTestId('version-table-row-1.21.6')).toBeInTheDocument();
        const urls = vi.mocked(fetch).mock.calls.map(([url]) => String(url));
        expect(urls.some((url) => url.includes('channel=stable'))).toBe(false);
      });

      it('shows Stratum with its base game version and offers its newer release', async () => {
        stubStatus({
          version: '1.22.7',
          build: 'stratum',
          build_version: '1.22.7-stratum.3',
          update_version: '1.22.7-stratum.4',
          available_stable_version: '1.22.8',
        });
        render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

        expect(await screen.findByTestId('installed-version')).toHaveTextContent(
          'Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)'
        );
        const banner = screen.getByTestId('update-available-banner');
        expect(banner).toHaveTextContent('Update Available: Stratum 1.22.7-stratum.4');
        expect(banner).toHaveTextContent('A newer version of Stratum is available.');
        expect(await screen.findByTestId('quick-install-button')).toHaveTextContent(
          'Update to Stratum 1.22.7-stratum.4'
        );
      });

      it('shows a newer Vintage Story as information, not as an update, with Stratum', async () => {
        stubStatus({
          version: '1.22.7',
          build: 'stratum',
          build_version: '1.22.7-stratum.3',
          update_version: null,
          newer_game_version: '1.22.8',
          available_stable_version: '1.22.8',
        });
        render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

        expect(await screen.findByTestId('newer-game-version')).toHaveTextContent(
          'Vintage Story 1.22.8 is out; Stratum has not caught up yet.'
        );
        expect(screen.queryByTestId('update-available-banner')).not.toBeInTheDocument();
        await screen.findByTestId('version-table');
        expect(screen.queryByTestId('quick-install-button')).not.toBeInTheDocument();
      });

      it('does not show the newer game version with Vintage Story installed', async () => {
        stubStatus({ newer_game_version: '1.22.8' });
        render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

        await screen.findByTestId('installed-version-card');
        expect(screen.queryByTestId('newer-game-version')).not.toBeInTheDocument();
      });

      it('shows a Monitor the build and the update, and no install control (ADR-5 decision 6)', async () => {
        stubStatus({
          version: '1.22.7',
          build: 'stratum',
          build_version: '1.22.7-stratum.3',
          update_version: '1.22.7-stratum.4',
        });
        const queryClient = seedRole(createTestQueryClient(), 'monitor');
        render(<VersionPage />, { wrapper: createWrapper(queryClient) });

        expect(await screen.findByTestId('installed-version')).toHaveTextContent(
          'Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)'
        );
        expect(screen.getByTestId('update-available-banner')).toBeInTheDocument();
        await screen.findByTestId('version-table');
        expect(screen.queryByTestId('quick-install-button')).not.toBeInTheDocument();
        expect(screen.queryByTestId('remove-server-button')).not.toBeInTheDocument();
        expect(screen.queryByTestId('version-table-select-1.21.6')).not.toBeInTheDocument();
      });

      it('retries a failed Stratum install as Stratum, and says which build is still installed', async () => {
        const user = userEvent.setup();
        const installBodies: unknown[] = [];
        const status = {
          ...mockInstalledStatus,
          data: {
            ...mockInstalledStatus.data,
            version: '1.22.7',
            build: 'stratum',
            build_version: '1.22.7-stratum.3',
            update_version: null,
          },
        };
        vi.stubGlobal(
          'fetch',
          vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
            const answer = (body: unknown) => ({ ok: true, json: () => Promise.resolve(body) });
            if (url.includes('/versions')) return answer(mockVersionsList);
            if (url.endsWith('/install/status')) {
              return answer({
                status: 'ok',
                data: {
                  state: 'error',
                  stage: null,
                  percentage: null,
                  version: '1.22.7-stratum.4',
                  error: 'Stratum could not be prepared',
                  error_code: 'INSTALLATION_FAILED',
                  message: null,
                },
              });
            }
            if (url.endsWith('/install')) {
              installBodies.push(JSON.parse(String(options?.body)));
              return answer({ status: 'ok', data: { message: 'Installing' } });
            }
            return answer(status);
          })
        );
        render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

        const card = await screen.findByTestId('install-error-card');
        expect(card).toHaveTextContent(
          'Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7) is still installed.'
        );
        await user.click(screen.getByTestId('install-retry-button'));

        await waitFor(() =>
          expect(installBodies).toEqual([
            { version: '1.22.7-stratum.4', force: true, build: 'stratum' },
          ])
        );
      });
    });
  });

  /**
   * Story 13.3: Version List Section Tests
   *
   * AC 1: Available Versions section shown when installed
   * AC 2: Channel filter with All, Stable, Unstable tabs
   * AC 3: Filtering by channel works
   * AC 4: Versions sorted by version number (newest first - handled by API)
   */
  describe('version list section (Story 13.3)', () => {
    it('shows Available Versions section when installed (AC: 1)', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('available-versions-section')).toBeInTheDocument();
      });

      expect(screen.getByText('Available Versions')).toBeInTheDocument();
    });

    // Story 13.5: Now shows version browser when not installed too
    it('shows Available Versions section when not installed (Story 13.5)', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockNotInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-page')).toBeInTheDocument();
      });

      // Story 13.5: Now shows available versions section even when not installed
      await waitFor(() => {
        expect(screen.getByTestId('available-versions-section')).toBeInTheDocument();
      });
    });

    it('renders ChannelFilter with All, Stable, Unstable tabs (AC: 2)', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('channel-filter')).toBeInTheDocument();
      });

      expect(screen.getByTestId('channel-filter-all')).toBeInTheDocument();
      expect(screen.getByTestId('channel-filter-stable')).toBeInTheDocument();
      expect(screen.getByTestId('channel-filter-unstable')).toBeInTheDocument();
    });

    it('renders VersionTable with versions (AC: 4)', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-table')).toBeInTheDocument();
      });

      // Should show all three versions
      expect(screen.getByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      expect(screen.getByTestId('version-table-row-1.21.5')).toBeInTheDocument();
      expect(screen.getByTestId('version-table-row-1.22.0-pre.1')).toBeInTheDocument();
    });

    it('shows installed badge on current version', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-table')).toBeInTheDocument();
      });

      // mockInstalledStatus has version 1.21.5 installed
      expect(screen.getByTestId('version-table-installed-1.21.5')).toBeInTheDocument();
      // Other versions should not show installed
      expect(screen.queryByTestId('version-table-installed-1.21.6')).not.toBeInTheDocument();
    });

    it('filters by channel when tab clicked (AC: 3)', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions?channel=stable')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockStableVersionsList),
          };
        }
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      // Wait for initial load
      await waitFor(() => {
        expect(screen.getByTestId('version-table')).toBeInTheDocument();
      });

      // Initially shows all versions including unstable
      expect(screen.getByTestId('version-table-row-1.22.0-pre.1')).toBeInTheDocument();

      // Click Stable tab
      await user.click(screen.getByTestId('channel-filter-stable'));

      // Wait for filtered results - unstable should be removed
      await waitFor(() => {
        expect(screen.queryByTestId('version-table-row-1.22.0-pre.1')).not.toBeInTheDocument();
      });

      // Stable versions should still be present
      expect(screen.getByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      expect(screen.getByTestId('version-table-row-1.21.5')).toBeInTheDocument();
    });

    it('shows loading skeleton while fetching versions', async () => {
      // Make versions request hang
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return new Promise(() => {}); // Never resolves
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('available-versions-section')).toBeInTheDocument();
      });

      // Should show loading state
      expect(screen.getByTestId('version-table-loading')).toBeInTheDocument();
    });

    // Story 33.6 review: a page re-render with the same versions keeps the table's cells, so a
    // Select button is not replaced under a click
    it('keeps the Select buttons across a status poll that leaves the versions unchanged', async () => {
      let status = mockInstalledStatus;
      globalThis.fetch = vi.fn().mockImplementation(async (url: string) => ({
        ok: true,
        json: () => Promise.resolve(url.includes('/versions') ? mockVersionsList : status),
      }));
      const queryClient = createTestQueryClient();
      render(<VersionPage />, { wrapper: createWrapper(queryClient) });

      const select = await screen.findByTestId('version-table-select-1.21.6');
      expect(screen.getByTestId('quick-install-button')).toHaveTextContent('Update to 1.21.6');

      status = {
        ...mockInstalledStatus,
        data: { ...mockInstalledStatus.data, update_version: '1.21.7' },
      };
      await act(() => queryClient.refetchQueries({ queryKey: queryKeys.server.status }));

      // The page re-rendered with the new status, and the button is the same element
      await waitFor(() =>
        expect(screen.getByTestId('quick-install-button')).toHaveTextContent('Update to 1.21.7')
      );
      expect(screen.getByTestId('version-table-select-1.21.6')).toBe(select);
    });
  });

  /**
   * Story 13.4: Install/Upgrade Dialog Integration Tests
   *
   * AC 1: Dialog opens when clicking version Select button
   * AC 2: Dialog shows correct action type (upgrade/reinstall/downgrade)
   * AC 3: Dialog closes on cancel
   */
  describe('install/upgrade dialog (Story 13.4)', () => {
    it('opens dialog when clicking a version Select button (AC: 1)', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      // Wait for versions to load
      await waitFor(() => {
        expect(screen.getByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      });

      // Click Select button for a version
      await user.click(screen.getByTestId('version-table-select-1.21.6'));

      // Dialog should open
      await waitFor(() => {
        expect(screen.getByTestId('install-version-dialog')).toBeInTheDocument();
      });
    });

    it('shows upgrade dialog when selecting newer version (AC: 2)', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus), // version 1.21.5
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      });

      // Click Select button for newer version (1.21.6 vs installed 1.21.5)
      await user.click(screen.getByTestId('version-table-select-1.21.6'));

      await waitFor(() => {
        expect(screen.getByTestId('dialog-title')).toHaveTextContent('Upgrade Server Version');
      });
    });

    it('shows reinstall dialog when selecting same version (AC: 2)', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus), // version 1.21.5
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-table-row-1.21.5')).toBeInTheDocument();
      });

      // Click Select button for same version (1.21.5)
      await user.click(screen.getByTestId('version-table-select-1.21.5'));

      await waitFor(() => {
        expect(screen.getByTestId('dialog-title')).toHaveTextContent('Reinstall Server Version');
      });
    });

    it('closes dialog when cancel is clicked (AC: 3)', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      });

      // Open dialog
      await user.click(screen.getByTestId('version-table-select-1.21.6'));

      await waitFor(() => {
        expect(screen.getByTestId('install-version-dialog')).toBeInTheDocument();
      });

      // Click cancel
      await user.click(screen.getByTestId('cancel-button'));

      // Dialog should close
      await waitFor(() => {
        expect(screen.queryByTestId('install-version-dialog')).not.toBeInTheDocument();
      });
    });

    it('shows server running warning when server is running', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockRunningStatus), // Server is running
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-table-row-1.21.5')).toBeInTheDocument();
      });

      // Click Select button for a different version
      await user.click(screen.getByTestId('version-table-select-1.21.5'));

      await waitFor(() => {
        expect(screen.getByTestId('server-running-warning')).toBeInTheDocument();
      });
    });
  });

  /**
   * Story 13.5: Quick Install Button Tests
   *
   * AC 4: Quick action buttons for install/update
   */
  describe('quick install button (Story 13.5)', () => {
    it('shows "Install Latest Stable" button when not installed', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockNotInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('quick-install-button')).toBeInTheDocument();
      });

      // Check button contains the expected text
      const button = screen.getByTestId('quick-install-button');
      expect(button).toHaveTextContent(/Install Latest Stable/);
      expect(button).toHaveTextContent(/1\.21\.6/);
    });

    it('shows "Update to" button when update available', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus), // version 1.21.5
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('quick-install-button')).toBeInTheDocument();
      });

      // Check button contains the expected text
      const button = screen.getByTestId('quick-install-button');
      expect(button).toHaveTextContent(/Update to/);
      expect(button).toHaveTextContent(/1\.21\.6/);
    });

    it('does not show button when version is current', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockRunningStatus), // version 1.21.6 (current)
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      // Wait for page to load
      await waitFor(() => {
        expect(screen.getByTestId('version-page')).toBeInTheDocument();
      });

      // Wait for versions to load
      await waitFor(() => {
        expect(screen.getByTestId('version-table')).toBeInTheDocument();
      });

      // Button should not be present when up to date
      expect(screen.queryByTestId('quick-install-button')).not.toBeInTheDocument();
    });
  });

  /**
   * Story 13.7: Server Uninstall Tests
   *
   * AC 1: Remove Server button visible when installed
   * AC 4: Success toast and page transition on uninstall
   * AC 5: Cancel closes dialog without action
   * AC 6: Error toast on failure
   */
  describe('server uninstall (Story 13.7)', () => {
    it('shows Remove Server button when server is installed (AC: 1)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockInstalledStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('installed-version-card')).toBeInTheDocument();
      });

      expect(screen.getByTestId('remove-server-button')).toBeInTheDocument();
      expect(screen.getByTestId('remove-server-button')).toHaveTextContent('Remove Server');
    });

    it('hides Remove Server button when not installed', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockNotInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('version-page')).toBeInTheDocument();
      });

      expect(screen.queryByTestId('remove-server-button')).not.toBeInTheDocument();
    });

    it('disables Remove Server button during transitional states', async () => {
      const mockStartingStatus = {
        ...mockInstalledStatus,
        data: {
          ...mockInstalledStatus.data,
          state: 'starting',
        },
      };

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockStartingStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('installed-version-card')).toBeInTheDocument();
      });

      expect(screen.getByTestId('remove-server-button')).toBeDisabled();
    });

    it('opens dialog when Remove Server clicked (AC: 5)', async () => {
      const user = userEvent.setup();
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockInstalledStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('remove-server-button')).toBeInTheDocument();
      });

      await user.click(screen.getByTestId('remove-server-button'));

      await waitFor(() => {
        expect(screen.getByTestId('uninstall-confirm-dialog')).toBeInTheDocument();
      });
    });

    it('closes dialog when Cancel clicked (AC: 5)', async () => {
      const user = userEvent.setup();
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockInstalledStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('remove-server-button')).toBeInTheDocument();
      });

      // Open dialog
      await user.click(screen.getByTestId('remove-server-button'));

      await waitFor(() => {
        expect(screen.getByTestId('uninstall-confirm-dialog')).toBeInTheDocument();
      });

      // Click cancel
      await user.click(screen.getByTestId('cancel-button'));

      // Dialog should close
      await waitFor(() => {
        expect(screen.queryByTestId('uninstall-confirm-dialog')).not.toBeInTheDocument();
      });
    });

    it('shows server running warning when server is running (AC: 2)', async () => {
      const user = userEvent.setup();
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockRunningStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('remove-server-button')).toBeInTheDocument();
      });

      await user.click(screen.getByTestId('remove-server-button'));

      await waitFor(() => {
        expect(screen.getByTestId('server-running-warning')).toBeInTheDocument();
      });
    });

    it('shows success toast after successful uninstall (AC: 4)', async () => {
      const user = userEvent.setup();
      let fetchCallCount = 0;
      const mockFetch = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
        // Handle DELETE request for uninstall
        if (options?.method === 'DELETE') {
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: { state: 'not_installed' },
              }),
          };
        }
        // Handle GET requests for server status
        if (url.includes('/server')) {
          fetchCallCount++;
          // First call: installed, subsequent calls: not_installed (after uninstall)
          if (fetchCallCount === 1) {
            return {
              ok: true,
              json: () => Promise.resolve(mockInstalledStatus),
            };
          }
          return {
            ok: true,
            json: () => Promise.resolve(mockNotInstalledStatus),
          };
        }
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('remove-server-button')).toBeInTheDocument();
      });

      // Open dialog
      await user.click(screen.getByTestId('remove-server-button'));

      await waitFor(() => {
        expect(screen.getByTestId('uninstall-confirm-dialog')).toBeInTheDocument();
      });

      // Confirm uninstall
      await user.click(screen.getByTestId('confirm-button'));

      // Verify success toast was called
      await waitFor(() => {
        expect(toast.success).toHaveBeenCalledWith('Server removed', expect.any(Object));
      });
    });

    it('changes page title to "Server Installation" after uninstall (AC: 4)', async () => {
      const user = userEvent.setup();
      let fetchCallCount = 0;
      const mockFetch = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
        // Handle DELETE request for uninstall
        if (options?.method === 'DELETE') {
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                status: 'ok',
                data: { state: 'not_installed' },
              }),
          };
        }
        // Handle GET requests for server status
        if (url.includes('/server') && !url.includes('/versions')) {
          fetchCallCount++;
          // First call: installed, subsequent calls: not_installed (after uninstall)
          if (fetchCallCount === 1) {
            return {
              ok: true,
              json: () => Promise.resolve(mockInstalledStatus),
            };
          }
          return {
            ok: true,
            json: () => Promise.resolve(mockNotInstalledStatus),
          };
        }
        if (url.includes('/versions')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockVersionsList),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      // Verify initial title is "Server Version"
      await waitFor(() => {
        expect(screen.getByTestId('version-page-title')).toHaveTextContent('Server Version');
      });

      // Open dialog
      await user.click(screen.getByTestId('remove-server-button'));

      await waitFor(() => {
        expect(screen.getByTestId('uninstall-confirm-dialog')).toBeInTheDocument();
      });

      // Confirm uninstall
      await user.click(screen.getByTestId('confirm-button'));

      // Verify page title changes to "Server Installation"
      await waitFor(() => {
        expect(screen.getByTestId('version-page-title')).toHaveTextContent('Server Installation');
      });
    });

    it('shows error toast when uninstall API fails (AC: 6)', async () => {
      const user = userEvent.setup();
      const mockFetch = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
        // Handle DELETE request for uninstall - simulate failure
        if (options?.method === 'DELETE') {
          return {
            ok: false,
            status: 500,
            statusText: 'Internal Server Error',
            json: () =>
              Promise.resolve({
                detail: { code: 'INTERNAL_ERROR', message: 'Failed to remove server' },
              }),
          };
        }
        // Handle GET requests for server status
        if (url.includes('/server')) {
          return {
            ok: true,
            json: () => Promise.resolve(mockInstalledStatus),
          };
        }
        return {
          ok: true,
          json: () => Promise.resolve(mockInstalledStatus),
        };
      });
      globalThis.fetch = mockFetch;

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(screen.getByTestId('remove-server-button')).toBeInTheDocument();
      });

      // Open dialog
      await user.click(screen.getByTestId('remove-server-button'));

      await waitFor(() => {
        expect(screen.getByTestId('uninstall-confirm-dialog')).toBeInTheDocument();
      });

      // Confirm uninstall
      await user.click(screen.getByTestId('confirm-button'));

      // Verify error toast was called
      await waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith('Failed to remove server', expect.any(Object));
      });
    });
  });

  describe('installation lifecycle', () => {
    /** The API: `status` is the server status, changed by the test. */
    let status: { data: { state: string; version: string | null; [field: string]: unknown } };
    let installStatus: object;
    let installBodies: unknown[];
    let failVersions: boolean;

    beforeEach(() => {
      installStatus = mockInstallProgress;
      installBodies = [];
      failVersions = false;
      const answer = (body: unknown) => ({ ok: true, json: () => Promise.resolve(body) });
      globalThis.fetch = vi.fn().mockImplementation(async (url: string, options?: RequestInit) => {
        if (url.includes('/versions')) {
          if (failVersions) {
            return {
              ok: false,
              status: 502,
              statusText: 'Bad Gateway',
              json: () => Promise.resolve({ detail: { code: 'E', message: 'CDN unreachable' } }),
            };
          }
          const channel = new URL(url).searchParams.get('channel');
          const versions = mockVersionsList.data.versions.filter(
            (v) => channel === null || v.channel === channel
          );
          return answer({ status: 'ok', data: { ...mockVersionsList.data, versions } });
        }
        if (url.endsWith('/install/status')) return answer(installStatus);
        if (url.endsWith('/install')) {
          installBodies.push(JSON.parse(String(options?.body)));
          status = {
            ...mockInstallingStatus,
            data: { ...mockInstallingStatus.data, version: status.data.version },
          };
          return answer({ status: 'ok', data: { message: 'Installing' } });
        }
        return answer(status);
      });
    });

    function renderPage() {
      const queryClient = createTestQueryClient();
      render(<VersionPage />, { wrapper: createWrapper(queryClient) });
      return queryClient;
    }

    it('does not open the dialog again as "Reinstall" after the installation', async () => {
      const user = userEvent.setup();
      status = mockInstalledStatus;
      const queryClient = renderPage();

      await user.click(await screen.findByTestId('version-table-select-1.21.6'));
      await user.click(screen.getByTestId('confirm-button'));

      expect(await screen.findByTestId('install-progress')).toBeInTheDocument();
      expect(installBodies).toEqual([{ version: '1.21.6', force: true, build: 'vanilla' }]);
      expect(toast.success).toHaveBeenCalledWith('Upgrading to version 1.21.6', expect.any(Object));

      status = { data: { ...mockInstalledStatus.data, version: '1.21.6' } };
      await act(() => queryClient.refetchQueries({ queryKey: ['server', 'status'] }));

      expect(await screen.findByTestId('installed-version')).toHaveTextContent('1.21.6');
      expect(screen.queryByTestId('install-version-dialog')).not.toBeInTheDocument();
    });

    it('shows why a fresh installation failed, and retries the same version', async () => {
      const user = userEvent.setup();
      status = { data: { ...mockNotInstalledStatus.data, state: 'error' } };
      installStatus = {
        status: 'ok',
        data: {
          state: 'error',
          stage: null,
          percentage: null,
          version: '1.21.5',
          error: 'Downloaded server file checksum verification failed',
          error_code: 'CHECKSUM_MISMATCH',
          message: null,
        },
      };
      renderPage();

      expect(await screen.findByText(/checksum verification failed/)).toBeInTheDocument();
      expect(screen.getByTestId('version-page-title')).toHaveTextContent('Server Installation');
      expect(screen.queryByTestId('remove-server-button')).not.toBeInTheDocument();
      expect(screen.getByTestId('available-versions-section')).toBeInTheDocument();

      await user.click(screen.getByTestId('install-retry-button'));

      expect(await screen.findByTestId('install-progress')).toBeInTheDocument();
      expect(installBodies).toEqual([{ version: '1.21.5', force: false, build: 'vanilla' }]);
    });

    describe('a failed update of an installed server', () => {
      const reason = 'The download server stopped sending data.';
      const failedUpdate = (version: string | null = '1.21.6') => ({
        status: 'ok',
        data: {
          state: 'error',
          stage: null,
          percentage: null,
          version,
          error: reason,
          error_code: 'INSTALLATION_FAILED',
          message: null,
        },
      });

      it('shows the reason and that the installed version is still there', async () => {
        status = mockInstalledStatus;
        installStatus = failedUpdate();
        renderPage();

        const card = await screen.findByTestId('install-error-card');
        expect(card).toHaveTextContent('Installation of 1.21.6 failed');
        expect(card).toHaveTextContent(reason);
        expect(card).toHaveTextContent('Version 1.21.5 is still installed.');
        expect(screen.getByTestId('installed-version')).toHaveTextContent('1.21.5');
      });

      it('retries the same version as an update, and goes away after it succeeded', async () => {
        const user = userEvent.setup();
        status = mockInstalledStatus;
        installStatus = failedUpdate();
        const queryClient = renderPage();

        await user.click(await screen.findByTestId('install-retry-button'));

        expect(installBodies).toEqual([{ version: '1.21.6', force: true, build: 'vanilla' }]);
        expect(await screen.findByTestId('install-progress')).toBeInTheDocument();
        expect(screen.queryByTestId('install-error-card')).not.toBeInTheDocument();

        installStatus = {
          status: 'ok',
          data: { ...mockInstallProgress.data, state: 'installed', stage: null, percentage: null },
        };
        status = { data: { ...mockInstalledStatus.data, version: '1.21.6' } };
        await act(() => queryClient.refetchQueries({ queryKey: queryKeys.server.status }));

        expect(await screen.findByTestId('installed-version')).toHaveTextContent('1.21.6');
        await waitFor(() =>
          expect(queryClient.isFetching({ queryKey: queryKeys.server.installStatus })).toBe(0)
        );
        expect(screen.queryByTestId('install-error-card')).not.toBeInTheDocument();
      });

      it('goes away when another client has installed a version since', async () => {
        status = mockInstalledStatus;
        installStatus = failedUpdate();
        const queryClient = renderPage();
        await screen.findByTestId('install-error-card');

        installStatus = {
          status: 'ok',
          data: { ...mockInstallProgress.data, state: 'installed', stage: null, percentage: null },
        };
        status = { data: { ...mockInstalledStatus.data, version: '1.21.6' } };
        await act(() => queryClient.refetchQueries({ queryKey: queryKeys.server.status }));

        await waitFor(() =>
          expect(screen.queryByTestId('install-error-card')).not.toBeInTheDocument()
        );
      });

      it('does not show a failure from the cache before the API has answered', async () => {
        status = mockInstalledStatus;
        installStatus = {
          status: 'ok',
          data: { ...mockInstallProgress.data, state: 'installed', stage: null, percentage: null },
        };
        const queryClient = createTestQueryClient();
        queryClient.setQueryData(queryKeys.server.installStatus, failedUpdate());
        const shown: boolean[] = [];
        const observer = new MutationObserver(() =>
          shown.push(screen.queryByTestId('install-error-card') !== null)
        );
        observer.observe(document.body, { childList: true, subtree: true });

        render(<VersionPage />, { wrapper: createWrapper(queryClient) });
        await screen.findByTestId('version-table-row-1.21.6');
        observer.disconnect();

        expect(shown).not.toContain(true);
      });

      it('shows a Monitor the reason only', async () => {
        status = mockInstalledStatus;
        installStatus = failedUpdate();
        const queryClient = seedRole(createTestQueryClient(), 'monitor');
        render(<VersionPage />, { wrapper: createWrapper(queryClient) });

        expect(await screen.findByTestId('install-error-card')).toHaveTextContent(reason);
        expect(screen.getByTestId('update-error-still-installed')).toBeInTheDocument();
        expect(screen.queryByTestId('install-retry-button')).not.toBeInTheDocument();
      });

      it('offers Retry only once a running server is stopped', async () => {
        status = { data: { ...mockRunningStatus.data, version: '1.21.5' } };
        installStatus = failedUpdate();
        renderPage();

        expect(await screen.findByTestId('install-retry-button')).toBeDisabled();
        expect(screen.getByTestId('install-error-card')).toHaveTextContent(
          'Stop it first to try again.'
        );
      });

      it('offers no Retry when the failed version is unknown', async () => {
        status = mockInstalledStatus;
        installStatus = failedUpdate(null);
        renderPage();

        expect(await screen.findByTestId('install-error-card')).toHaveTextContent(
          'Choose a version below to try again.'
        );
        expect(screen.queryByTestId('install-retry-button')).not.toBeInTheDocument();
      });

      it('shows nothing after an installation that worked', async () => {
        status = mockInstalledStatus;
        installStatus = {
          status: 'ok',
          data: { ...mockInstallProgress.data, state: 'installed', stage: null, percentage: null },
        };
        renderPage();

        await screen.findByTestId('version-table-row-1.21.6');
        expect(screen.queryByTestId('install-error-card')).not.toBeInTheDocument();
      });
    });

    it('shows an error with a retry when the versions cannot be loaded', async () => {
      const user = userEvent.setup();
      status = mockInstalledStatus;
      failVersions = true;
      renderPage();

      expect(await screen.findByTestId('versions-error')).toHaveTextContent('CDN unreachable');
      expect(screen.queryByText('No versions found for this channel.')).not.toBeInTheDocument();

      failVersions = false;
      await user.click(screen.getByTestId('versions-retry-button'));

      expect(await screen.findByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      expect(screen.queryByTestId('versions-error')).not.toBeInTheDocument();
      expect(await screen.findByTestId('quick-install-button')).toBeInTheDocument();
    });

    it('keeps the update button, before Remove Server, when the list shows Unstable', async () => {
      const user = userEvent.setup();
      status = mockInstalledStatus;
      renderPage();

      const update = await screen.findByTestId('quick-install-button');
      expect(
        update.compareDocumentPosition(screen.getByTestId('remove-server-button')) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy();

      await user.click(screen.getByRole('tab', { name: 'Unstable' }));
      await waitFor(() =>
        expect(screen.queryByTestId('version-table-row-1.21.6')).not.toBeInTheDocument()
      );

      expect(await screen.findByTestId('version-table-row-1.22.0-pre.1')).toBeInTheDocument();
      expect(screen.getByTestId('quick-install-button')).toHaveTextContent('Update to 1.21.6');
    });
  });

  // Story 33.6 (Epic 33 ADR-5 decisions 4 to 6)
  describe('the build of the version list (Story 33.6)', () => {
    let stratumFails: boolean;
    let requested: string[];
    let stratumList: typeof mockStratumVersionsList;

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function stub(status: object) {
      stratumFails = false;
      requested = [];
      stratumList = mockStratumVersionsList;
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation(async (url: string) => {
          requested.push(url);
          const answer = (body: unknown) => ({ ok: true, json: () => Promise.resolve(body) });
          if (url.includes('build=stratum')) {
            if (stratumFails) {
              return {
                ok: false,
                status: 503,
                statusText: 'Service Unavailable',
                json: () =>
                  Promise.resolve({
                    detail: { code: 'EXTERNAL_API_ERROR', message: 'GitHub could not be read' },
                  }),
              };
            }
            const channel = new URL(url).searchParams.get('channel');
            const versions = stratumList.data.versions.filter(
              (v) => channel === null || v.channel === channel
            );
            return answer({ ...stratumList, data: { ...stratumList.data, versions } });
          }
          if (url.includes('/versions')) return answer(mockVersionsList);
          if (url.endsWith('/install/status')) return answer(mockInstallProgress);
          return answer(status);
        })
      );
    }

    const stratumInstalled = {
      ...mockInstalledStatus,
      data: {
        ...mockInstalledStatus.data,
        version: '1.21.5',
        build: 'stratum',
        build_version: '1.22.7-stratum.3',
        update_version: null,
      },
    };

    it('shows Vintage Story first when it is installed, and Stratum on a change', async () => {
      const user = userEvent.setup();
      stub(mockInstalledStatus);
      render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

      expect(await screen.findByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      expect(screen.getByTestId('version-list-build-vanilla')).toBeChecked();
      expect(screen.getByTestId('version-list-build-stratum-link')).toHaveAttribute(
        'href',
        'https://stratumvs.dev'
      );

      await user.click(screen.getByTestId('version-list-build-stratum'));

      expect(await screen.findByTestId('version-table-row-1.22.7-stratum.3')).toBeInTheDocument();
      expect(screen.queryByTestId('version-table-row-1.21.6')).not.toBeInTheDocument();
      expect(screen.getByTestId('version-table-base-1.22.7-stratum.3')).toHaveTextContent(
        'Vintage Story 1.22.7'
      );

      await user.click(screen.getByRole('tab', { name: 'Stable' }));

      await waitFor(() =>
        expect(
          screen.queryByTestId('version-table-row-1.22.7-stratum.4-indev.1')
        ).not.toBeInTheDocument()
      );
      expect(requested).toContain(
        'http://localhost:8080/api/v1alpha1/versions?build=stratum&channel=stable'
      );
    });

    it("starts at Stratum when it is installed, and marks only Stratum's release installed", async () => {
      const user = userEvent.setup();
      stub(stratumInstalled);
      render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

      expect(
        await screen.findByTestId('version-table-installed-1.22.7-stratum.3')
      ).toBeInTheDocument();
      expect(screen.getByTestId('version-list-build-stratum')).toBeChecked();

      await user.click(screen.getByTestId('version-list-build-vanilla'));

      // Vintage Story 1.21.5 is Stratum's base here, not an installed Vintage Story
      expect(await screen.findByTestId('version-table-row-1.21.5')).toBeInTheDocument();
      expect(screen.queryByTestId('version-table-installed-1.21.5')).not.toBeInTheDocument();
    });

    it('compares by the whole list on a channel, so a release is not newer than its later indev build', async () => {
      const user = userEvent.setup();
      stub({
        ...stratumInstalled,
        data: { ...stratumInstalled.data, build_version: '1.22.7-stratum.3-indev.1' },
      });
      // The indev build was published after its release, so the API lists it first
      stratumList = {
        ...mockStratumVersionsList,
        data: {
          ...mockStratumVersionsList.data,
          versions: [
            {
              ...mockStratumVersionsList.data.versions[0],
              version: '1.22.7-stratum.3-indev.1',
            },
            ...mockStratumVersionsList.data.versions.slice(1),
          ],
        },
      };
      render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

      expect(
        await screen.findByTestId('version-table-installed-1.22.7-stratum.3-indev.1')
      ).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: 'Stable' }));

      await waitFor(() =>
        expect(
          screen.queryByTestId('version-table-row-1.22.7-stratum.3-indev.1')
        ).not.toBeInTheDocument()
      );
      expect(screen.getByTestId('version-table-row-1.22.7-stratum.3')).not.toHaveClass(
        'bg-primary/5'
      );
    });

    it("shows why Stratum's list could not be loaded, with a retry", async () => {
      const user = userEvent.setup();
      stub(mockInstalledStatus);
      stratumFails = true;
      render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

      await user.click(await screen.findByTestId('version-list-build-stratum'));

      expect(await screen.findByTestId('versions-error')).toHaveTextContent(
        'GitHub could not be read'
      );

      stratumFails = false;
      await user.click(screen.getByTestId('versions-retry-button'));

      expect(await screen.findByTestId('version-table-row-1.22.7-stratum.3')).toBeInTheDocument();
    });

    it('opens the install dialog at Stratum for a Stratum release', async () => {
      const user = userEvent.setup();
      stub(mockInstalledStatus);
      render(<VersionPage />, { wrapper: createWrapper(createTestQueryClient()) });

      await user.click(await screen.findByTestId('version-list-build-stratum'));
      await user.click(await screen.findByTestId('version-table-select-1.22.7-stratum.3'));

      expect(screen.getByTestId('install-build-stratum')).toBeChecked();
      expect(screen.getByTestId('dialog-title')).toHaveTextContent('Switch to Stratum');
      expect(screen.getByTestId('switch-notice')).toHaveTextContent(
        'Worlds, mods and configs are kept.'
      );
    });

    it('lets a Monitor browse either list, with no Select (ADR-5 decision 6)', async () => {
      const user = userEvent.setup();
      stub(stratumInstalled);
      const queryClient = seedRole(createTestQueryClient(), 'monitor');
      render(<VersionPage />, { wrapper: createWrapper(queryClient) });

      expect(await screen.findByTestId('version-table-row-1.22.7-stratum.3')).toBeInTheDocument();
      expect(screen.getByTestId('installed-version')).toHaveTextContent(
        'Stratum 1.22.7-stratum.3 (Vintage Story 1.21.5)'
      );
      expect(screen.queryByTestId('version-table-select-1.22.7-stratum.3')).not.toBeInTheDocument();

      await user.click(screen.getByTestId('version-list-build-vanilla'));

      expect(await screen.findByTestId('version-table-row-1.21.6')).toBeInTheDocument();
      expect(screen.queryByTestId('version-table-select-1.21.6')).not.toBeInTheDocument();
      expect(screen.queryByTestId('install-version-dialog')).not.toBeInTheDocument();
    });
  });

  describe('a failed poll', () => {
    it.each([
      ['installed', mockInstalledStatus, 'installed-version-card'],
      ['installing', mockInstallingStatus, 'version-page'],
    ])('keeps the %s page with a warning', async (_state, status, testId) => {
      let down = false;
      globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (down) throw new Error('Network error');
        return {
          ok: true,
          json: () => Promise.resolve(url.includes('/versions') ? mockVersionsList : status),
        };
      });
      const queryClient = createTestQueryClient();
      render(<VersionPage />, { wrapper: createWrapper(queryClient) });
      const view = await screen.findByTestId(testId);

      down = true;
      await act(() => queryClient.refetchQueries({ queryKey: queryKeys.server.status }));

      expect(await screen.findByTestId('connection-lost-banner')).toBeInTheDocument();
      expect(screen.getByTestId(testId)).toBe(view);
      expect(screen.queryByTestId('version-page-error')).not.toBeInTheDocument();

      down = false;
      fireEvent.click(screen.getByTestId('connection-lost-retry'));
      await waitFor(() =>
        expect(screen.queryByTestId('connection-lost-banner')).not.toBeInTheDocument()
      );
    });
  });

  describe('padding normalization', () => {
    it('does not add duplicate outer p-4 padding', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockInstalledStatus),
      });

      const queryClient = createTestQueryClient();
      render(<VersionPage />, {
        wrapper: createWrapper(queryClient),
      });

      const page = await screen.findByTestId('version-page');
      expect(page).not.toHaveClass('p-4');
    });
  });
});
