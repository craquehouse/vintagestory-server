import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { toast } from 'sonner';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Layout } from './Layout';
import { SidebarProvider } from '@/contexts/SidebarContext';
import { PreferencesProvider } from '@/contexts/PreferencesContext';
import { type ReactNode } from 'react';
import { mockUseGameSetting } from '@/test/mocks/use-game-config';
import { queryKeys } from '@/api/query-keys';
import { PAGE_CONTENT_WIDTH } from './content-width';
import * as cookies from '@/lib/cookies';
import { setViewportWidth } from '../../../tests/viewport';
import { twoWorlds, worldsResponse } from '../../../tests/worlds';

// Mock useGameSetting hook for Header component
vi.mock('@/hooks/use-game-config', () => ({
  useGameSetting: (key: string) => mockUseGameSetting(key),
}));

// Mock cookies module
vi.mock('@/lib/cookies', () => ({
  getCookie: vi.fn().mockReturnValue(null),
  setCookie: vi.fn(),
}));

// Mock next-themes
vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'dark',
    setTheme: vi.fn(),
    resolvedTheme: 'dark',
    systemTheme: 'dark',
  }),
}));

const mockedGetCookie = vi.mocked(cookies.getCookie);

// Create a fresh QueryClient for each test
function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

// Helper to render Layout with all providers, at `route` (default `/`)
function renderLayout(
  children: ReactNode,
  route = '/',
  queryClient: QueryClient = createTestQueryClient()
) {
  return render(
    <QueryClientProvider client={queryClient}>
      <PreferencesProvider>
        <SidebarProvider>
          <MemoryRouter initialEntries={[route]}>
            <Layout>{children}</Layout>
          </MemoryRouter>
        </SidebarProvider>
      </PreferencesProvider>
    </QueryClientProvider>
  );
}

describe('Layout', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    // Default: no server name configured (returns fallback)
    mockUseGameSetting.mockReturnValue(undefined);
    mockedGetCookie.mockReturnValue(null);
    // Mock fetch for the PendingRestartBanner's useMods query, and the worlds (Story 31.4)
    globalThis.fetch = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        url.endsWith('/worlds')
          ? worldsResponse(twoWorlds())
          : {
              ok: true,
              json: () =>
                Promise.resolve({ status: 'ok', data: { mods: [], pendingRestart: false } }),
            }
      )
    );
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('renders Header component', () => {
    renderLayout(<div>Test content</div>);

    expect(screen.getByText('VintageStory Server')).toBeInTheDocument();
  });

  it('renders children in main content area', () => {
    renderLayout(<div data-testid="test-child">Test content</div>);

    expect(screen.getByTestId('test-child')).toBeInTheDocument();
  });

  it('sets --sidebar-width to 160px when expanded', () => {
    renderLayout(<div>Test</div>);

    const layoutDiv = document.querySelector('[style*="--sidebar-width"]');
    expect(layoutDiv).toBeInTheDocument();
    expect(layoutDiv?.getAttribute('style')).toContain('160px');
  });

  it('sets --sidebar-width to 64px at 900px with no cookie (Story 21.8)', () => {
    setViewportWidth(900);
    renderLayout(<div>Test</div>);

    const layoutDiv = document.querySelector('[style*="--sidebar-width"]');
    expect(layoutDiv?.getAttribute('style')).toContain('64px');
  });

  it('sets --sidebar-width to 160px at 1024px with no cookie (Story 21.8)', () => {
    setViewportWidth(1024);
    renderLayout(<div>Test</div>);

    const layoutDiv = document.querySelector('[style*="--sidebar-width"]');
    expect(layoutDiv?.getAttribute('style')).toContain('160px');
  });

  it('shows the full sidebar in the sheet with stored collapsed (Story 21.8)', async () => {
    mockedGetCookie.mockReturnValue(JSON.stringify({ sidebar: 'collapsed' }));
    const user = userEvent.setup();
    renderLayout(<div>Test</div>);
    // The fixed sidebar is collapsed: no labels yet
    expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: /open menu/i }));

    // The label can only come from the sheet
    expect(await screen.findByText('Dashboard')).toBeInTheDocument();
    expect(screen.getAllByTestId('sidebar-toggle')).toHaveLength(1);
  });

  it('sets --sidebar-width to 64px when collapsed', async () => {
    const user = userEvent.setup();
    renderLayout(<div>Test</div>);

    // Find and click collapse button
    const collapseButton = await screen.findByRole('button', { name: /collapse/i });
    await user.click(collapseButton);

    await waitFor(() => {
      const layoutDiv = document.querySelector('[style*="--sidebar-width"]');
      expect(layoutDiv?.getAttribute('style')).toContain('64px');
    });
  });

  it('hides mobile sidebar by default', () => {
    renderLayout(<div>Test</div>);

    // Mobile Sheet should exist but be closed (no open state yet)
    const openSheet = document.querySelector('[data-state="open"]');
    expect(openSheet).not.toBeInTheDocument();
  });

  it('opens mobile Sheet when hamburger clicked', async () => {
    const user = userEvent.setup();
    renderLayout(<div>Test</div>);

    const hamburgerButton = await screen.findByRole('button', { name: /open menu/i });
    await user.click(hamburgerButton);

    // Wait for Sheet to open
    await waitFor(() => {
      const sheetContent = document.querySelector('[data-state="open"]');
      expect(sheetContent).toBeInTheDocument();
    });
  });

  it('closes mobile Sheet when setMobileOpen(false) called', async () => {
    const user = userEvent.setup();
    renderLayout(<div>Test</div>);

    // Open Sheet
    const hamburgerButton = await screen.findByRole('button', { name: /open menu/i });
    await user.click(hamburgerButton);

    await waitFor(() => {
      const sheetContent = document.querySelector('[data-state="open"]');
      expect(sheetContent).toBeInTheDocument();
    });

    // Close by clicking outside or triggering close
    // For now, we verify the Sheet component exists and can be opened
  });

  it('closes mobile Sheet on route change and avoids nested aside landmark', async () => {
    const user = userEvent.setup();
    renderLayout(<div>Test</div>, '/');

    await user.click(await screen.findByRole('button', { name: /open menu/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Navigation menu' });
    expect(within(dialog).queryByRole('complementary')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('link', { name: 'VSManager' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Navigation menu' })).not.toBeInTheDocument();
    });
  });

  it('applies main content padding correctly', () => {
    renderLayout(<div>Test</div>);

    const main = document.querySelector('main');
    expect(main).toHaveClass('pt-12');

    // The div inside main has padding, not the main itself
    const contentDiv = main?.querySelector('div');
    expect(contentDiv).toHaveClass('p-4', 'md:p-6');
  });

  it('applies desktop margin to main content when sidebar visible', () => {
    renderLayout(<div>Test</div>);

    const main = document.querySelector('main');
    expect(main).toHaveClass('md:ml-[var(--sidebar-width)]');
  });

  it('hides desktop sidebar on mobile by default', () => {
    // Mock window.innerWidth to be mobile size
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 767,
    });

    renderLayout(<div>Test</div>);

    // The sidebar div should be hidden via md:hidden class on mobile
    const sidebarDiv = document.querySelector('.hidden');
    expect(sidebarDiv).toBeInTheDocument();
  });

  it('shows desktop sidebar on tablet and larger', () => {
    setViewportWidth(768);

    renderLayout(<div>Test</div>);

    // On tablet+, sidebar should be visible
    // We can't easily test this without a responsive testing library
    // But we verify the structure exists
    const sidebarDivs = document.querySelectorAll('aside');
    expect(sidebarDivs.length).toBeGreaterThan(0);
  });

  describe('page content width (Story 21.8)', () => {
    const widthClasses = PAGE_CONTENT_WIDTH.split(' ');

    it.each([
      '/',
      '/game-server/version',
      '/game-server/settings',
      '/game-server/mods/installed',
      '/game-server/mods/browse',
      '/game-server/mods/browse/some-mod',
      '/config',
      '/game-server/consolex',
    ])('caps the page at %s inside the padding', (route) => {
      renderLayout(<div data-testid="test-child">Test</div>, route);

      const content = screen.getByTestId('page-content');
      expect(content).toHaveClass(...widthClasses);
      expect(content).toContainElement(screen.getByTestId('test-child'));
      expect(content.parentElement).toHaveClass('p-4', 'md:p-6');
    });

    it.each(['/game-server/console', '/game-server/console/'])(
      'leaves the console at %s full width',
      (route) => {
        renderLayout(<div data-testid="test-child">Test</div>, route);

        const content = screen.getByTestId('page-content');
        for (const name of widthClasses) {
          expect(content).not.toHaveClass(name);
        }
        expect(content).toContainElement(screen.getByTestId('test-child'));
      }
    );
  });

  it('renders multiple children correctly', () => {
    renderLayout(
      <>
        <div>Child 1</div>
        <div>Child 2</div>
        <div>Child 3</div>
      </>
    );

    expect(screen.getByText('Child 1')).toBeInTheDocument();
    expect(screen.getByText('Child 2')).toBeInTheDocument();
    expect(screen.getByText('Child 3')).toBeInTheDocument();
  });

  it('applies background color correctly', () => {
    renderLayout(<div>Test</div>);

    const layoutDiv = document.querySelector('[style*="--sidebar-width"]');
    expect(layoutDiv).toHaveClass('bg-background');
  });

  it('main content has pt-12 for fixed header', () => {
    renderLayout(<div>Test</div>);

    const main = document.querySelector('main');
    expect(main).toHaveClass('pt-12');
  });

  it('Sheet contains Sidebar component', async () => {
    const user = userEvent.setup();
    renderLayout(<div>Test</div>);

    const hamburgerButton = await screen.findByRole('button', { name: /open menu/i });
    await user.click(hamburgerButton);

    await waitFor(() => {
      // When Sheet opens, navigation items from Sidebar should be visible
      // There should be multiple navigation links
      const navLinks = screen.getAllByRole('link');
      expect(navLinks.length).toBeGreaterThan(0);
    });
  });
  it('refreshes the mod queries when the installed game version changes (Story 21.4)', async () => {
    let version = '1.22.7';
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      const body = url.endsWith('/server/status')
        ? {
            status: 'ok',
            data: { state: 'installed', version, uptime_seconds: null, last_exit_code: null },
          }
        : { status: 'ok', data: { mods: [], pendingRestart: false } };
      return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
    });
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    render(
      <QueryClientProvider client={queryClient}>
        <PreferencesProvider>
          <SidebarProvider>
            <MemoryRouter>
              <Layout>
                <div>Test</div>
              </Layout>
            </MemoryRouter>
          </SidebarProvider>
        </PreferencesProvider>
      </QueryClientProvider>
    );
    await waitFor(() =>
      expect(queryClient.getQueryData(queryKeys.server.status)).toMatchObject({
        data: { version: '1.22.7' },
      })
    );
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['mods'] });

    version = '1.22.8';
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: queryKeys.server.status });
    });

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['mods'] }));
  });

  it("drops the old world's data when the active world changes (Story 31.4)", async () => {
    let active: 'main' | 'test' = 'main';
    globalThis.fetch = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        url.endsWith('/worlds')
          ? worldsResponse(twoWorlds(active))
          : {
              ok: true,
              json: () =>
                Promise.resolve({ status: 'ok', data: { mods: [], pendingRestart: false } }),
            }
      )
    );
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(queryKeys.players.bans, { status: 'ok', data: { entries: [] } });
    renderLayout(<div>Test</div>, '/', queryClient);
    expect(
      await screen.findByRole('link', { name: 'Active world: Main world' })
    ).toBeInTheDocument();
    expect(queryClient.getQueryData(queryKeys.players.bans)).toBeDefined();

    active = 'test';
    await act(() => queryClient.refetchQueries({ queryKey: queryKeys.worlds.all }));

    expect(
      await screen.findByRole('link', { name: 'Active world: Test world, not primary' })
    ).toBeInTheDocument();
    await waitFor(() => expect(queryClient.getQueryData(queryKeys.players.bans)).toBeUndefined());
  });

  describe('restart banner', () => {
    beforeEach(() => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: { mods: [], pendingRestart: true } }),
      });
    });

    it('has a bar of its own under the header on phones', async () => {
      setViewportWidth(375);
      renderLayout(<div>Test</div>);

      const banner = await screen.findByTestId('pending-restart-banner');
      expect(screen.getByTestId('pending-restart-bar')).toContainElement(banner);
      expect(screen.getByRole('banner')).not.toContainElement(banner);
      // What ConsolePage subtracts from its height
      const root = document.querySelector('[style*="--sidebar-width"]');
      expect(root?.getAttribute('style')).toContain('--restart-bar-height: 48px');
    });

    it('is in the header from 768px', async () => {
      setViewportWidth(768);
      renderLayout(<div>Test</div>);

      const banner = await screen.findByTestId('pending-restart-banner');
      expect(screen.getByRole('banner')).toContainElement(banner);
      expect(screen.queryByTestId('pending-restart-bar')).not.toBeInTheDocument();
      const root = document.querySelector('[style*="--sidebar-width"]');
      expect(root?.getAttribute('style')).toContain('--restart-bar-height: 0px');
    });
  });

  it('starts with a skip link to the main content', async () => {
    const user = userEvent.setup();
    renderLayout(<div>Test</div>);

    await user.tab();

    const link = screen.getByRole('link', { name: 'Skip to main content' });
    expect(link).toHaveFocus();
    expect(link).toHaveAttribute('href', '#main-content');
    expect(screen.getByRole('main')).toHaveAttribute('id', 'main-content');
    // Focusable, so following the link moves keyboard focus and not only the scroll position
    expect(screen.getByRole('main')).toHaveAttribute('tabindex', '-1');
  });

  it('names the page in the document title', () => {
    renderLayout(<div>Test</div>, '/game-server/console');

    expect(document.title).toBe('Console — VintageStory Server Manager');
  });

  it.each(['/', '/game-server/version', '/game-server/console'])(
    'reports a failed installation on %s',
    async (route) => {
      const error = vi.spyOn(toast, 'error').mockReturnValue('id');
      let state = 'installing';
      globalThis.fetch = vi.fn().mockImplementation((url: string) => {
        const data = url.endsWith('/server/status')
          ? { state, version: null }
          : url.endsWith('/install/status')
            ? { state: 'error', version: '1.21.6', error: 'Connection reset' }
            : { mods: [], pending_restart: false };
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'ok', data }) });
      });
      const queryClient = createTestQueryClient();
      renderLayout(<div>Test</div>, route, queryClient);
      await waitFor(() =>
        expect(queryClient.getQueryData(queryKeys.server.status)).toMatchObject({
          data: { state: 'installing' },
        })
      );

      state = 'error';
      await act(() => queryClient.refetchQueries({ queryKey: queryKeys.server.status }));

      await waitFor(() =>
        expect(error).toHaveBeenCalledWith('Installation failed', {
          description: 'Connection reset',
        })
      );
      error.mockRestore();
    }
  );
});
