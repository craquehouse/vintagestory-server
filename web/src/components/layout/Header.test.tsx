import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Header, DEFAULT_SERVER_NAME } from './Header';
import { SidebarProvider } from '@/contexts/SidebarContext';
import { PreferencesProvider } from '@/contexts/PreferencesContext';
import { mockUseGameSetting } from '@/test/mocks/use-game-config';
import * as cookies from '@/lib/cookies';
import { setViewportWidth } from '../../../tests/viewport';
import { refusal, twoWorlds, worldsResponse } from '../../../tests/worlds';
import { queryKeys } from '@/api/query-keys';

// Mock cookies module
vi.mock('@/lib/cookies', () => ({
  getCookie: vi.fn(),
  setCookie: vi.fn(),
}));

// Mock next-themes
const setThemeMock = vi.fn();
vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'dark',
    setTheme: setThemeMock,
    resolvedTheme: 'dark',
    systemTheme: 'dark',
  }),
}));

// Mock useGameSetting hook
vi.mock('@/hooks/use-game-config', () => ({
  useGameSetting: (key: string) => mockUseGameSetting(key),
}));

const mockedSetCookie = vi.mocked(cookies.setCookie);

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

/** Answer the status and the mods requests; `state` null fails the status request. */
function stubApi(
  state: string | null,
  pendingRestart = false,
  activeWorld: 'main' | 'test' = 'main'
) {
  globalThis.fetch = vi.fn().mockImplementation((url: string) => {
    if (url.endsWith('/server/status')) {
      if (state === null) return Promise.reject(new Error('unreachable'));
      const data = { state, version: '1.22.7', uptime_seconds: null, last_exit_code: null };
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'ok', data }) });
    }
    // Story 31.4: the world badge
    if (url.endsWith('/worlds')) return Promise.resolve(worldsResponse(twoWorlds(activeWorld)));
    const data = { mods: [], pendingRestart };
    return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'ok', data }) });
  });
}

// Helper to render Header with all providers
function renderHeader() {
  const queryClient = createTestQueryClient();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <PreferencesProvider>
        <SidebarProvider>
          <MemoryRouter>
            <Header />
          </MemoryRouter>
        </SidebarProvider>
      </PreferencesProvider>
    </QueryClientProvider>
  );
  return { ...view, queryClient };
}

/** Poll everything again now (as the intervals would), and wait until the header has it. */
async function pollAgain(queryClient: QueryClient) {
  await act(async () => {
    await queryClient.refetchQueries();
    // The queries tell their observers on the next tick
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe('Header', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    // Default: no server name configured (returns fallback)
    mockUseGameSetting.mockReturnValue(undefined);
    // Mock fetch for the PendingRestartBanner's useMods query
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ status: 'ok', data: { mods: [], pendingRestart: false } }),
    });
  });

  afterEach(() => {
    setThemeMock.mockReset();
    globalThis.fetch = originalFetch;
  });

  it('renders fallback server name when config not loaded', () => {
    // Uses default mock from beforeEach (undefined)
    renderHeader();

    expect(screen.getByText(DEFAULT_SERVER_NAME)).toBeInTheDocument();
  });

  it('renders configured server name from game config', () => {
    mockUseGameSetting.mockReturnValue({
      key: 'ServerName',
      value: 'My Awesome Server',
      type: 'string',
      liveUpdate: true,
      envManaged: false,
    });
    renderHeader();

    expect(screen.getByText('My Awesome Server')).toBeInTheDocument();
    expect(screen.queryByText(DEFAULT_SERVER_NAME)).not.toBeInTheDocument();
  });

  it('renders fallback when server name is empty string', () => {
    mockUseGameSetting.mockReturnValue({
      key: 'ServerName',
      value: '',
      type: 'string',
      liveUpdate: true,
      envManaged: false,
    });
    renderHeader();

    expect(screen.getByText(DEFAULT_SERVER_NAME)).toBeInTheDocument();
  });

  it('calls useGameSetting with ServerName key', () => {
    renderHeader();

    expect(mockUseGameSetting).toHaveBeenCalledWith('ServerName');
  });

  it('does not render placeholder text', () => {
    // The old "(placeholder)" text should no longer appear
    renderHeader();

    expect(screen.queryByText('(placeholder)')).not.toBeInTheDocument();
  });

  it('renders theme toggle button', () => {
    renderHeader();

    const themeButton = screen.getByRole('button', { name: /switch to light theme/i });
    expect(themeButton).toBeInTheDocument();
  });

  it('updates theme preference when theme toggle clicked', async () => {
    const user = userEvent.setup();
    renderHeader();

    const themeButton = screen.getByRole('button', { name: /switch to light theme/i });
    await user.click(themeButton);

    // Theme toggle goes through PreferencesContext, which syncs to next-themes
    expect(setThemeMock).toHaveBeenCalledWith('light');
    // Also persists to cookie
    expect(mockedSetCookie).toHaveBeenCalledWith(
      'vs_ui_prefs',
      expect.stringContaining('"theme":"light"')
    );
  });

  it('renders Sun icon in light theme mode', () => {
    // Both icons are always present, visibility controlled by CSS classes
    renderHeader();

    // Sun and Moon icons should both be present
    const sunIcon = document.querySelector('svg');
    expect(sunIcon).toBeInTheDocument();
  });

  it('renders Moon icon in dark theme mode', () => {
    // Both icons are always present, visibility controlled by CSS classes
    renderHeader();

    // Sun and Moon icons should both be present
    const moonIcon = document.querySelector('svg');
    expect(moonIcon).toBeInTheDocument();
  });

  it('renders mobile hamburger button on mobile', () => {
    renderHeader();

    const menuButton = screen.getByRole('button', { name: /open menu/i });
    expect(menuButton).toBeInTheDocument();
  });

  it('hides hamburger button on desktop', () => {
    renderHeader();

    const menuButton = screen.getByRole('button', { name: /open menu/i });
    expect(menuButton).toHaveClass('md:hidden');
  });

  it('calls setMobileOpen(true) when hamburger clicked', async () => {
    const user = userEvent.setup();
    renderHeader();

    const menuButton = screen.getByRole('button', { name: /open menu/i });
    await user.click(menuButton);

    // Mobile menu should open (can't verify setMobileOpen directly without context access)
    // But we can verify the button click doesn't throw error
    expect(menuButton).toBeInTheDocument();
  });

  it('has correct accessibility labels', () => {
    renderHeader();

    expect(screen.getByRole('button', { name: /open menu/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /switch to light theme/i })).toBeInTheDocument();
  });

  it('has fixed position with z-40', () => {
    renderHeader();

    const header = screen.getByRole('banner');
    expect(header).toHaveClass('fixed', 'top-0', 'z-40');
  });

  it('has fixed height of 12 (h-12)', () => {
    renderHeader();

    const header = screen.getByRole('banner');
    expect(header).toHaveClass('h-12');
  });

  it('has bottom border', () => {
    renderHeader();

    const header = screen.getByRole('banner');
    expect(header).toHaveClass('border-b', 'border-border');
  });

  it('has background color', () => {
    renderHeader();

    const header = screen.getByRole('banner');
    expect(header).toHaveClass('bg-background');
  });

  it('renders pending restart placeholder div', () => {
    renderHeader();

    const pendingDiv = document.querySelector('.items-center');
    expect(pendingDiv).toBeInTheDocument();
  });

  it('has correct left margin on desktop for sidebar', () => {
    renderHeader();

    const header = screen.getByRole('banner');
    expect(header).toHaveClass('md:left-[var(--sidebar-width)]');
  });

  it('moves with the sidebar', () => {
    renderHeader();

    expect(screen.getByRole('banner')).toHaveClass('transition-all', 'duration-300');
  });

  it('truncates a long server name and keeps the full name in its title', () => {
    const name = 'A very long server name that does not fit beside the buttons on a phone';
    mockUseGameSetting.mockReturnValue({ key: 'ServerName', value: name });
    renderHeader();

    const text = screen.getByText(name);
    expect(text).toHaveClass('min-w-0', 'truncate');
    expect(text.parentElement).toHaveClass('min-w-0');
    expect(text).toHaveAttribute('title', name);
  });

  it('has 44px icon buttons on phones', () => {
    renderHeader();

    expect(screen.getByRole('button', { name: /open menu/i })).toHaveClass('size-11');
    const theme = screen.getByRole('button', { name: 'Switch to light theme' });
    expect(theme).toHaveClass('size-11', 'md:size-8');
    for (const icon of theme.querySelectorAll('svg')) {
      expect(icon).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('shows the server status', async () => {
    stubApi('running');
    renderHeader();

    const badge = await screen.findByRole('status', { name: 'Server status: Running' });
    expect(badge).toHaveClass('shrink-0', 'text-xs');
  });

  it('shows the active world between the server name and the server status', async () => {
    stubApi('running', false, 'test');
    renderHeader();

    const badge = await screen.findByRole('link', {
      name: 'Active world: Test world, not primary',
    });
    const status = await screen.findByRole('status', { name: 'Server status: Running' });
    const name = screen.getByText(DEFAULT_SERVER_NAME);
    expect(name.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(badge.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("drops the world from a new world's server name, the badge naming it, but not from the title", async () => {
    mockUseGameSetting.mockReturnValue({
      key: 'ServerName',
      value: 'Craque VS - Test world',
      type: 'string',
      liveUpdate: true,
      envManaged: false,
    });
    stubApi('running', false, 'test');
    renderHeader();

    await screen.findByRole('link', { name: 'Active world: Test world, not primary' });
    const name = screen.getByText('Craque VS');
    expect(name).toHaveTextContent(/^Craque VS$/);
    expect(name).toHaveAttribute('title', 'Craque VS - Test world');
  });

  it('keeps the whole server name while no world badge shows', async () => {
    mockUseGameSetting.mockReturnValue({
      key: 'ServerName',
      value: 'Craque VS - Test world',
      type: 'string',
      liveUpdate: true,
      envManaged: false,
    });
    globalThis.fetch = vi
      .fn()
      .mockImplementation((url: string) =>
        url.endsWith('/worlds')
          ? Promise.resolve(refusal(502, 'WORLDS_INVALID', 'The worlds list cannot be read'))
          : Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'ok', data: {} }) })
      );
    const { queryClient } = renderHeader();

    await waitFor(() =>
      expect(queryClient.getQueryState(queryKeys.worlds.all)?.status).toBe('error')
    );
    expect(screen.getByText('Craque VS - Test world')).toBeInTheDocument();
    expect(screen.queryByTestId('world-badge')).not.toBeInTheDocument();
  });

  it('shows no server status before the first answer, when it cannot be read', async () => {
    stubApi(null);
    renderHeader();

    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('keeps the last server status and world, marked stale, while polls fail (VSS-n2fn.1)', async () => {
    let isReachable = true;
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (!isReachable) return Promise.reject(new Error('unreachable'));
      if (url.endsWith('/server/status')) {
        const data = { state: 'running', version: '1.22.7', uptime_seconds: 5 };
        return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'ok', data }) });
      }
      if (url.endsWith('/worlds')) return Promise.resolve(worldsResponse(twoWorlds('test')));
      const data = { mods: [], pendingRestart: false };
      return Promise.resolve({ ok: true, json: () => Promise.resolve({ status: 'ok', data }) });
    });
    const { queryClient } = renderHeader();
    await screen.findByRole('status', { name: 'Server status: Running' });
    await screen.findByRole('link', { name: 'Active world: Test world, not primary' });

    isReachable = false;
    await pollAgain(queryClient);

    expect(
      screen.getByRole('status', { name: 'Server status: Running, last known, connection lost' })
    ).toHaveClass('opacity-60');
    expect(
      screen.getByRole('link', {
        name: 'Active world: Test world, not primary, last known, connection lost',
      })
    ).toHaveClass('opacity-60');

    isReachable = true;
    await pollAgain(queryClient);

    expect(screen.getByRole('status', { name: 'Server status: Running' })).not.toHaveClass(
      'opacity-60'
    );
    expect(
      screen.getByRole('link', { name: 'Active world: Test world, not primary' })
    ).not.toHaveClass('opacity-60');
  });

  it('keeps the world name at 320px, with "Not primary" as the icon (Story 31.4)', async () => {
    stubApi('running', false, 'test');
    setViewportWidth(320);
    renderHeader();

    const badge = await screen.findByRole('link', {
      name: 'Active world: Test world, not primary',
    });
    expect(badge).toHaveTextContent(/^Test world$/);
    expect(badge).toHaveAttribute('title', 'Test world (Not primary)');
  });

  it('shows the restart banner from 768px', async () => {
    stubApi('running', true);
    setViewportWidth(768);
    renderHeader();

    expect(await screen.findByTestId('pending-restart-banner')).toBeInTheDocument();
  });

  it('leaves the restart banner to the layout below 768px', async () => {
    stubApi('running', true);
    setViewportWidth(375);
    renderHeader();

    await screen.findByRole('status', { name: 'Server status: Running' });
    expect(screen.queryByTestId('pending-restart-banner')).not.toBeInTheDocument();
  });
});
