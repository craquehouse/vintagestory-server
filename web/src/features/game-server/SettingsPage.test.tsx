/**
 * Tests for SettingsPage component.
 *
 * Story 11.3: Settings Page Extraction
 * Story 17.8: one centered 1280px content width
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Routes, Route } from 'react-router';
import { SettingsPage } from './SettingsPage';
import { PAGE_CONTENT_WIDTH } from '@/components/layout/content-width';
import * as serverStatusHook from '@/hooks/use-server-status';
import type { ApiResponse, ServerState, ServerStatus } from '@/api/types';

// The fields of useServerStatus's result that the page reads
type StatusResult = Pick<
  ReturnType<typeof serverStatusHook.useServerStatus>,
  'data' | 'isLoading' | 'error'
>;

// Mock the server status hook. `statusMock` is the same function as the mocked
// `useServerStatus`, typed with the fields the page reads, so a change to the hook's
// result type breaks these tests at compile time.
const statusMock = vi.hoisted(() => vi.fn<() => StatusResult>());
vi.mock('@/hooks/use-server-status', () => ({
  useServerStatus: statusMock,
}));

// Mock GameConfigPanel to isolate SettingsPage tests
vi.mock('./GameConfigPanel', () => ({
  GameConfigPanel: () => <div data-testid="game-config-panel">GameConfigPanel Mock</div>,
}));

/** A complete status response for `state`. */
function statusResponse(state: ServerState, version: string | null): ApiResponse<ServerStatus> {
  return {
    status: 'ok',
    data: {
      state,
      version,
      build: version === null ? null : 'vanilla',
      buildVersion: version,
      updateVersion: null,
      newerGameVersion: null,
      uptimeSeconds: null,
      lastExitCode: null,
      availableStableVersion: null,
      availableUnstableVersion: null,
      versionLastChecked: null,
      diskSpace: null,
    },
  };
}

// Helper to create a fresh QueryClient for each test
function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

// Wrapper component with providers
function renderWithProviders(ui: React.ReactElement) {
  const queryClient = createTestQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('page header', () => {
    it('renders page title "Game Settings"', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'running', version: '1.21.3' } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.getByRole('heading', { name: /game settings/i })).toBeInTheDocument();
    });

    it('renders ServerStatusBadge in header when server is installed', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'running', version: '1.21.3' } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      // ServerStatusBadge renders with role="status"
      expect(screen.getByRole('status')).toBeInTheDocument();
      expect(screen.getByText('Running')).toBeInTheDocument();
    });

    it('renders ServerStatusBadge showing "Stopped" when server is installed but stopped', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'installed', version: '1.21.3' } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.getByRole('status')).toBeInTheDocument();
      expect(screen.getByText('Stopped')).toBeInTheDocument();
    });
  });

  describe('loading state', () => {
    it('renders loading indicator when server status is loading', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: undefined,
        isLoading: true,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.getByTestId('settings-page-loading')).toBeInTheDocument();
      expect(screen.getByText(/loading/i)).toBeInTheDocument();
    });
  });

  describe('error state', () => {
    it('renders error message when server status fetch fails', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error('Failed to connect'),
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.getByTestId('settings-page-error')).toBeInTheDocument();
      expect(screen.getByText(/failed to connect/i)).toBeInTheDocument();
    });
  });

  describe('installed state (AC: 1, 4)', () => {
    it('renders GameConfigPanel when server is installed', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'installed', version: '1.21.3' } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.getByTestId('game-config-panel')).toBeInTheDocument();
    });

    it('renders GameConfigPanel when server is running', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'running', version: '1.21.3' } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.getByTestId('game-config-panel')).toBeInTheDocument();
    });

    it('has full-width layout container', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'running', version: '1.21.3' } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      const page = screen.getByTestId('settings-page');
      expect(page).toBeInTheDocument();
      // Verify it has the expected layout classes
      expect(page).toHaveClass('h-full');
    });
  });

  describe('not installed state (AC: 2)', () => {
    it('renders empty state when server is not installed', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'not_installed', version: null } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.getByTestId('settings-page-empty')).toBeInTheDocument();
      expect(screen.getByText(/server not installed/i)).toBeInTheDocument();
    });

    it('shows link to Installation page when server is not installed', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'not_installed', version: null } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      const installLink = screen.getByRole('link', { name: /installation/i });
      expect(installLink).toBeInTheDocument();
      expect(installLink).toHaveAttribute('href', '/game-server/version');
    });

    it('does not render GameConfigPanel when server is not installed', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'not_installed', version: null } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.queryByTestId('game-config-panel')).not.toBeInTheDocument();
    });
  });

  describe('installing state', () => {
    it('shows installation in progress message when server is installing', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'installing', version: null } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.getByTestId('settings-page-empty')).toBeInTheDocument();
      expect(screen.getByText(/installation in progress/i)).toBeInTheDocument();
    });

    it('does not render GameConfigPanel when server is installing', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'installing', version: null } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.queryByTestId('game-config-panel')).not.toBeInTheDocument();
    });
  });

  describe('data-testid attributes', () => {
    it('has settings-page testid on main container', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'running', version: '1.21.3' } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      expect(screen.getByTestId('settings-page')).toBeInTheDocument();
    });
  });

  describe('responsive layout', () => {
    it('adds no padding of its own (Layout pads every page)', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'running', version: '1.21.3' } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      const page = screen.getByTestId('settings-page');
      expect(page.className).not.toMatch(/(^|\s)(\w+:)*p[xy]?-\d/);
    });
  });

  describe('installing state link', () => {
    it('shows "View Installation Progress" link when server is installing', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'installing', version: null } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      renderWithProviders(<SettingsPage />);

      const progressLink = screen.getByRole('link', { name: /view installation progress/i });
      expect(progressLink).toBeInTheDocument();
      expect(progressLink).toHaveAttribute('href', '/game-server/version');
    });
  });

  describe('route integration', () => {
    it('renders SettingsPage at /game-server/settings route', () => {
      vi.mocked(serverStatusHook.useServerStatus).mockReturnValue({
        data: { data: { state: 'running', version: '1.21.3' } },
        isLoading: false,
        error: null,
      } as ReturnType<typeof serverStatusHook.useServerStatus>);

      const queryClient = createTestQueryClient();
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/game-server/settings']}>
            <Routes>
              <Route path="/game-server/settings" element={<SettingsPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      );

      expect(screen.getByTestId('settings-page')).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: /game settings/i })).toBeInTheDocument();
    });
  });

  // Story 17.8 (FR193): the title row and the settings share one centered 1280px width,
  // in every state, so the title does not move when the status arrives
  describe('content width (Story 17.8)', () => {
    function expectCappedContent(pageTestId: string): HTMLElement {
      const content = screen.getByTestId('settings-page-content');
      expect(screen.getByTestId(pageTestId)).toContainElement(content);
      expect(content).toHaveClass(...PAGE_CONTENT_WIDTH.split(' '));
      expect(content).toContainElement(screen.getByRole('heading', { name: 'Game Settings' }));
      return content;
    }

    it('caps the loading state', () => {
      statusMock.mockReturnValue({ data: undefined, isLoading: true, error: null });
      renderWithProviders(<SettingsPage />);

      expectCappedContent('settings-page-loading');
    });

    it('caps the error state', () => {
      statusMock.mockReturnValue({
        data: undefined,
        isLoading: false,
        error: new Error('Failed to connect'),
      });
      renderWithProviders(<SettingsPage />);

      expectCappedContent('settings-page-error');
    });

    it('puts the header with the status badge and the settings panel in the same width', () => {
      statusMock.mockReturnValue({
        data: statusResponse('installed', '1.21.3'),
        isLoading: false,
        error: null,
      });
      renderWithProviders(<SettingsPage />);

      const content = expectCappedContent('settings-page');
      const header = screen.getByTestId('settings-page-header');
      expect(content).toContainElement(header);
      expect(header).toContainElement(screen.getByRole('status'));
      expect(header).toContainElement(screen.getByRole('heading', { name: 'Game Settings' }));
      expect(content).toContainElement(screen.getByTestId('game-config-panel'));
    });

    it('caps the empty state when the server is not installed', () => {
      statusMock.mockReturnValue({
        data: statusResponse('not_installed', null),
        isLoading: false,
        error: null,
      });
      renderWithProviders(<SettingsPage />);

      const content = expectCappedContent('settings-page');
      expect(content).toContainElement(screen.getByTestId('settings-page-empty'));
    });
  });
});
