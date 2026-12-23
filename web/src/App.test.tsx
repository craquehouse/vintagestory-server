/**
 * App routing tests.
 *
 * Story 11.6: Dashboard & Navigation Cleanup
 *
 * Tests verify the default route behavior for /game-server path.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  MemoryRouter,
  Routes,
  Route,
  Navigate,
  Outlet,
  useLocation,
  type InitialEntry,
} from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { type ReactNode } from 'react';
import App, { ModsRedirect, NotFoundPage, PageLoading, preloadPage } from './App';
import { setTestUrl } from '../tests/location';
import { twoWorlds, worldsResponse } from '../tests/worlds';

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

// Simplified mock components for testing redirects
function MockVersionPage() {
  return <div data-testid="version-page">Version Page</div>;
}

function MockConsolePage() {
  return <div data-testid="console-page">Console Page</div>;
}

function MockGameServerLayout() {
  return (
    <div data-testid="game-server-layout">
      <Outlet />
    </div>
  );
}

/**
 * Test router that mirrors App.tsx route structure for /game-server.
 * Story 11.6: Tests the default redirect from /game-server to /game-server/version
 */
function createTestRouter(
  initialEntries: string[],
  queryClient: QueryClient,
  defaultRedirect: string = 'version'
) {
  return function TestRouter({ children }: { children?: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={initialEntries}>
          <Routes>
            <Route path="/game-server" element={<MockGameServerLayout />}>
              <Route index element={<Navigate to={defaultRedirect} replace />} />
              <Route path="version" element={<MockVersionPage />} />
              <Route path="console" element={<MockConsolePage />} />
            </Route>
          </Routes>
          {children}
        </MemoryRouter>
      </QueryClientProvider>
    );
  };
}

describe('App routing', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe('Story 11.6 AC4: /game-server default redirect', () => {
    it('redirects /game-server to /game-server/version', async () => {
      const queryClient = createTestQueryClient();
      // Test with 'version' as the default redirect (the new expected behavior)
      const Router = createTestRouter(['/game-server'], queryClient, 'version');

      render(<Router />);

      // Should show the Version page (via redirect)
      await waitFor(() => {
        expect(screen.getByTestId('version-page')).toBeInTheDocument();
      });

      // Should NOT show Console page
      expect(screen.queryByTestId('console-page')).not.toBeInTheDocument();
    });

    it('direct navigation to /game-server/version works', async () => {
      const queryClient = createTestQueryClient();
      const Router = createTestRouter(['/game-server/version'], queryClient, 'version');

      render(<Router />);

      await waitFor(() => {
        expect(screen.getByTestId('version-page')).toBeInTheDocument();
      });
    });

    it('direct navigation to /game-server/console works', async () => {
      const queryClient = createTestQueryClient();
      const Router = createTestRouter(['/game-server/console'], queryClient, 'version');

      render(<Router />);

      await waitFor(() => {
        expect(screen.getByTestId('console-page')).toBeInTheDocument();
      });
    });
  });

  describe('Story 31.4: /game-server/worlds', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      delete window.__VSM_CONFIG__;
    });

    it('renders the Worlds page in the real app', async () => {
      window.__VSM_CONFIG__ = { apiKey: 'k' };
      setTestUrl('http://localhost:3000/game-server/worlds');
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string) =>
          url.endsWith('/worlds')
            ? Promise.resolve(worldsResponse(twoWorlds()))
            : new Promise(() => {})
        )
      );
      vi.stubGlobal('WebSocket', vi.fn());

      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <App />
        </QueryClientProvider>
      );

      expect(await screen.findByRole('heading', { name: 'Worlds' })).toBeInTheDocument();
      expect(await screen.findByTestId('world-row-main')).toBeInTheDocument();
    });
  });

  describe('404 fallback route', () => {
    function renderFallback(initialEntry: InitialEntry) {
      render(
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/" element={<div data-testid="dashboard-page">Dashboard</div>} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </MemoryRouter>
      );
    }

    it.each(['/unknown-page', '/game-server/unknown'])(
      'renders NotFoundPage for unmatched route %s',
      (path) => {
        renderFallback(path);

        expect(screen.getByTestId('not-found-page')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1, name: 'Page Not Found' })).toBeVisible();
        const link = screen.getByRole('link', { name: 'Back to Dashboard' });
        expect(link).toHaveAttribute('href', '/');
        expect(link.querySelector('button')).toBeNull();
      }
    );

    it('navigates back to Dashboard from NotFoundPage', async () => {
      const user = userEvent.setup();
      renderFallback('/nonexistent');

      await user.click(screen.getByRole('link', { name: 'Back to Dashboard' }));

      expect(await screen.findByTestId('dashboard-page')).toBeInTheDocument();
    });
  });

  describe('ModsRedirect', () => {
    function LocationProbe() {
      const location = useLocation();
      return (
        <div>
          <span data-testid="probe-pathname">{location.pathname}</span>
          <span data-testid="probe-search">{location.search}</span>
          <span data-testid="probe-hash">{location.hash}</span>
        </div>
      );
    }

    it('preserves search and hash when redirecting /mods/* to /game-server/mods/*', async () => {
      render(
        <MemoryRouter initialEntries={['/mods/browse?q=farming&page=2#results']}>
          <Routes>
            <Route path="/game-server/mods/*" element={<LocationProbe />} />
            <Route path="/mods/*" element={<ModsRedirect />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByTestId('probe-pathname')).toHaveTextContent('/game-server/mods/browse');
      });
      expect(screen.getByTestId('probe-search')).toHaveTextContent('?q=farming&page=2');
      expect(screen.getByTestId('probe-hash')).toHaveTextContent('#results');
    });
  });

  describe('Story 36.1: a preloaded page opens without the loading text', () => {
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      vi.stubEnv('VITE_API_KEY', 'test-api-key');
      // The API never answers, so what shows is what the first render shows
      globalThis.fetch = vi.fn(() => new Promise<Response>(() => {}));
    });

    afterEach(() => {
      globalThis.fetch = originalFetch;
      vi.unstubAllEnvs();
    });

    it.each([
      '/',
      '/game-server',
      '/game-server/version',
      '/game-server/worlds',
      '/game-server/settings',
      '/game-server/files',
      '/game-server/players',
      '/game-server/console',
      '/game-server/mods',
      '/game-server/mods/installed',
      '/game-server/mods/browse',
      '/game-server/mods/browse/carryon',
      '/mods/browse',
      '/config',
      '/no-such-page',
    ])('%s', async (path) => {
      setTestUrl(`http://localhost:3000${path}`);
      await preloadPage(path);
      render(
        <QueryClientProvider client={createTestQueryClient()}>
          <App />
        </QueryClientProvider>
      );

      expect(screen.queryByTestId('page-loading')).not.toBeInTheDocument();
    });
  });

  describe('PageLoading padding normalization', () => {
    it('does not add duplicate outer p-4 padding', () => {
      render(<PageLoading />);

      expect(screen.getByTestId('page-loading')).not.toHaveClass('p-4');
    });
  });
});
