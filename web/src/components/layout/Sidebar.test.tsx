import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Sidebar } from './Sidebar';
import { APP_VERSION } from '@/lib/version';
import { SidebarProvider } from '@/contexts/SidebarContext';
import { PreferencesProvider } from '@/contexts/PreferencesContext';
import * as cookies from '@/lib/cookies';
import { setViewportWidth } from '../../../tests/viewport';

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

// Mock server status hook
const mockServerState = { data: { state: 'installed' } };
vi.mock('@/hooks/use-server-status', () => ({
  useServerStatus: () => ({ data: mockServerState }),
}));

// Mock mod update status (Story 14.5 badge)
const mockUpdates = { updateCount: 0 };
vi.mock('@/hooks/use-mods', () => ({
  useModUpdates: () => ({ data: { data: mockUpdates } }),
}));

const mockedGetCookie = vi.mocked(cookies.getCookie);

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

const renderWithProviders = (ui: React.ReactElement, { initialRoute = '/' } = {}) => {
  const queryClient = createTestQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <PreferencesProvider>
        <SidebarProvider>
          <MemoryRouter initialEntries={[initialRoute]}>{ui}</MemoryRouter>
        </SidebarProvider>
      </PreferencesProvider>
    </QueryClientProvider>
  );
};

describe('Sidebar', () => {
  beforeEach(() => {
    // Clear localStorage to ensure consistent initial state (sidebar expanded)
    localStorage.clear();
    // Reset server state to installed
    mockServerState.data.state = 'installed';
    mockUpdates.updateCount = 0;
    mockedGetCookie.mockReturnValue(null);
  });

  describe('Navigation Structure', () => {
    it('renders Dashboard link', () => {
      renderWithProviders(<Sidebar />);

      const dashboardLink = screen.getByRole('link', { name: /dashboard/i });
      expect(dashboardLink).toBeInTheDocument();
      expect(dashboardLink).toHaveAttribute('href', '/');
    });

    it('renders expandable Game Server section', () => {
      renderWithProviders(<Sidebar />);

      // Game Server is now a button (expandable), not a direct link
      const gameServerToggle = screen.getByTestId('expandable-nav-toggle');
      expect(gameServerToggle).toBeInTheDocument();
      expect(screen.getByText('Game Server')).toBeInTheDocument();
    });

    // Story 11.4: Top-level Mods link removed - now only under Game Server
    it('does not render top-level Mods link', () => {
      renderWithProviders(<Sidebar />);

      // Only one Mods link should exist - the sub-item under Game Server
      const modsLinks = screen.getAllByRole('link', { name: /^mods$/i });
      expect(modsLinks.length).toBe(1);
      expect(modsLinks[0]).toHaveAttribute('href', '/game-server/mods');
    });

    it('renders VSManager (Settings) link', () => {
      renderWithProviders(<Sidebar />);

      const settingsLink = screen.getByRole('link', { name: /vsmanager/i });
      expect(settingsLink).toBeInTheDocument();
      expect(settingsLink).toHaveAttribute('href', '/config');
    });
  });

  describe('Game Server Expandable Navigation', () => {
    it('shows sub-items when expanded (default state)', () => {
      renderWithProviders(<Sidebar />);

      // Default state is expanded, so sub-items should be visible
      expect(screen.getByRole('link', { name: /version/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /^settings$/i })).toBeInTheDocument();
      // Story 11.4: "Mods" now only appears once - as sub-item under Game Server
      const modsLinks = screen.getAllByRole('link', { name: /mods/i });
      expect(modsLinks.length).toBe(1); // Only sub-item
      expect(modsLinks[0]).toHaveAttribute('href', '/game-server/mods');
      expect(screen.getByRole('link', { name: /console/i })).toBeInTheDocument();
    });

    it('lists Worlds after Version (Story 31.4)', () => {
      renderWithProviders(<Sidebar />);

      expect(screen.getByRole('link', { name: 'Worlds' })).toHaveAttribute(
        'href',
        '/game-server/worlds'
      );
    });

    it('lists Config Files after Settings (Story 29.2)', () => {
      renderWithProviders(<Sidebar />);

      const order = screen
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
        .filter((href) => href?.startsWith('/game-server/'));
      expect(order).toEqual([
        '/game-server/version',
        '/game-server/worlds',
        '/game-server/settings',
        '/game-server/files',
        '/game-server/mods',
        '/game-server/players',
        '/game-server/console',
      ]);
      expect(screen.getByRole('link', { name: 'Config Files' })).toHaveAttribute(
        'href',
        '/game-server/files'
      );
    });

    it('collapses Game Server sub-items when toggle clicked', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Sidebar />);

      const gameServerToggle = screen.getByTestId('expandable-nav-toggle');
      await user.click(gameServerToggle);

      // Sub-items container should be collapsed (hidden)
      const container = screen.getByTestId('sub-items-container');
      expect(container).toHaveClass('grid-rows-[0fr]', 'opacity-0');
    });

    it('expands Game Server sub-items when toggle clicked again', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Sidebar />);

      const gameServerToggle = screen.getByTestId('expandable-nav-toggle');

      // Collapse first
      await user.click(gameServerToggle);
      // Then expand
      await user.click(gameServerToggle);

      const container = screen.getByTestId('sub-items-container');
      expect(container).toHaveClass('grid-rows-[1fr]', 'opacity-100');
    });

    it('shows correct sub-item links', () => {
      renderWithProviders(<Sidebar />);

      expect(screen.getByRole('link', { name: /version/i })).toHaveAttribute(
        'href',
        '/game-server/version'
      );
      expect(screen.getByRole('link', { name: /^settings$/i })).toHaveAttribute(
        'href',
        '/game-server/settings'
      );
      expect(screen.getByRole('link', { name: /console/i })).toHaveAttribute(
        'href',
        '/game-server/console'
      );
    });
  });

  describe('Dynamic Version/Installation Label (AC 4, 5)', () => {
    it('shows "Version" label when server is installed', () => {
      mockServerState.data.state = 'installed';
      renderWithProviders(<Sidebar />);

      expect(screen.getByRole('link', { name: /version/i })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /installation/i })).not.toBeInTheDocument();
    });

    it('shows "Installation" label when server is not installed', () => {
      mockServerState.data.state = 'not_installed';
      renderWithProviders(<Sidebar />);

      expect(screen.getByRole('link', { name: /installation/i })).toBeInTheDocument();
    });
  });

  describe('Active Route Highlighting', () => {
    // Story 11.4: Updated to use /game-server/mods instead of /mods
    it('highlights active sub-route without stringifying className function', () => {
      renderWithProviders(<Sidebar />, { initialRoute: '/game-server/mods' });

      // Find Mods link under Game Server (href="/game-server/mods")
      const modsLink = screen.getByRole('link', { name: /^mods$/i });
      expect(modsLink).toHaveAttribute('href', '/game-server/mods');
      expect(modsLink).toHaveAttribute('aria-current', 'page');
      expect(modsLink).toHaveClass(
        'bg-sidebar-border/40',
        'text-sidebar-foreground',
        'font-medium'
      );
      expect(modsLink.className).not.toContain('=>');
    });

    it('highlights active top-level route in expanded mode', () => {
      renderWithProviders(<Sidebar />, { initialRoute: '/' });

      const dashboardLink = screen.getByRole('link', { name: /dashboard/i });
      expect(dashboardLink).toHaveAttribute('aria-current', 'page');
      expect(dashboardLink).toHaveClass(
        'bg-sidebar-border/40',
        'text-sidebar-foreground',
        'font-medium'
      );
      expect(dashboardLink.className).not.toContain('=>');
    });

    it('highlights active top-level route in collapsed mode', () => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ sidebar: 'collapsed' }));
      renderWithProviders(<Sidebar />, { initialRoute: '/config' });

      const vsManagerLink = screen.getByRole('link', { name: 'VSManager' });
      expect(vsManagerLink).toHaveAttribute('aria-current', 'page');
      expect(vsManagerLink).toHaveClass(
        'bg-sidebar-border/40',
        'text-sidebar-foreground',
        'font-medium'
      );
      expect(vsManagerLink.className).not.toContain('=>');
    });

    it('does not highlight inactive routes', () => {
      renderWithProviders(<Sidebar />, { initialRoute: '/game-server/mods' });

      const dashboardLink = screen.getByRole('link', { name: /dashboard/i });
      expect(dashboardLink).not.toHaveAttribute('aria-current');
      expect(dashboardLink).not.toHaveClass('bg-sidebar-border/40');
      expect(dashboardLink).not.toHaveClass('bg-sidebar-accent');
      expect(dashboardLink).not.toHaveClass('text-sidebar-primary');
      expect(dashboardLink.className).not.toContain('=>');
    });
  });

  describe('Landmark & Collapsed Accessibility', () => {
    it('renders aside and named scrollable nav outside the mobile sheet', () => {
      renderWithProviders(<Sidebar />);

      expect(screen.getByRole('complementary')).toBeInTheDocument();
      const nav = screen.getByRole('navigation', { name: 'Main navigation' });
      expect(nav).toHaveClass('overflow-y-auto');
    });

    it('renders div instead of aside when inSheet is true', () => {
      renderWithProviders(<Sidebar inSheet />);

      expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
      expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
    });

    it('gives collapsed icon links accessible names at rest and 44px touch targets below lg', () => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ sidebar: 'collapsed' }));
      renderWithProviders(<Sidebar />);

      const dashboardLink = screen.getByRole('link', { name: 'Dashboard' });
      const vsManagerLink = screen.getByRole('link', { name: 'VSManager' });
      const gameServerTrigger = screen.getByRole('button', { name: 'Game Server' });
      const collapseToggle = screen.getByRole('button', { name: 'Expand sidebar' });

      expect(dashboardLink).toHaveClass('max-lg:size-11');
      expect(vsManagerLink).toHaveClass('max-lg:size-11');
      expect(gameServerTrigger).toHaveClass('max-lg:size-11');
      expect(collapseToggle).toHaveClass('max-lg:size-11');
    });
  });

  describe('Sidebar Collapse Behavior', () => {
    it('shows collapse button when expanded', () => {
      renderWithProviders(<Sidebar />);

      const collapseButton = screen.getByRole('button', { name: 'Collapse sidebar' });
      expect(collapseButton).toBeInTheDocument();
    });

    it('toggles collapse state when collapse button clicked', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Sidebar />);

      const collapseButton = screen.getByRole('button', { name: 'Collapse sidebar' });

      await user.click(collapseButton);

      const collapsedButton = screen.getByRole('button', { name: 'Expand sidebar' });
      expect(collapsedButton).toBeInTheDocument();
    });

    it('hides version label when collapsed', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Sidebar />);

      const collapseButton = screen.getByRole('button', { name: 'Collapse sidebar' });

      await user.click(collapseButton);

      const version = screen.queryByText(`v${APP_VERSION}`);
      expect(version).not.toBeInTheDocument();
    });

    it('shows the manager version when expanded', () => {
      renderWithProviders(<Sidebar />);

      expect(screen.getByText(`v${APP_VERSION}`)).toBeInTheDocument();
    });

    it('hides nav labels when collapsed', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Sidebar />);

      const collapseButton = screen.getByRole('button', { name: 'Collapse sidebar' });

      await user.click(collapseButton);

      // All nav labels should be hidden
      expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
      expect(screen.queryByText('Game Server')).not.toBeInTheDocument();
      // Top-level Mods link label should be hidden
      expect(screen.queryByText('VSManager')).not.toBeInTheDocument();
    });
  });

  describe('In the phone sheet (Story 21.8)', () => {
    function expectFullSidebarWithoutToggle() {
      expect(screen.getByText('Dashboard')).toBeInTheDocument();
      expect(screen.getByText('Game Server')).toBeInTheDocument();
      expect(screen.getByText('VSManager')).toBeInTheDocument();
      expect(screen.getByRole('img', { name: /vintage story/i })).toHaveAttribute(
        'src',
        '/vintagestory-logo.webp'
      );
      expect(screen.getByText(`v${APP_VERSION}`)).toBeInTheDocument();
      expect(screen.queryByTestId('sidebar-toggle')).not.toBeInTheDocument();
    }

    it('shows the full sidebar and no toggle with stored collapsed', () => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ sidebar: 'collapsed' }));

      renderWithProviders(<Sidebar inSheet />);

      expectFullSidebarWithoutToggle();
    });

    it('shows the full sidebar and no toggle with auto at 390px', () => {
      setViewportWidth(390);

      renderWithProviders(<Sidebar inSheet />);

      expectFullSidebarWithoutToggle();
    });

    it('shows icons only outside the sheet with stored collapsed', () => {
      mockedGetCookie.mockReturnValue(JSON.stringify({ sidebar: 'collapsed' }));

      renderWithProviders(<Sidebar />);

      expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
      expect(screen.getByRole('img', { name: /vs/i })).toHaveAttribute(
        'src',
        '/vintagestory-icon.webp'
      );
      expect(screen.getByTestId('sidebar-toggle')).toBeInTheDocument();
    });

    it('names the toggle in both states', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Sidebar />);

      await user.click(screen.getByRole('button', { name: 'Collapse sidebar' }));

      expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBe(
        screen.getByTestId('sidebar-toggle')
      );
    });
  });

  describe('Logo and Branding', () => {
    it('renders logo image when expanded', () => {
      renderWithProviders(<Sidebar />);

      const logo = screen.getByRole('img', { name: /vintage story/i });
      expect(logo).toBeInTheDocument();
      expect(logo).toHaveAttribute('src', '/vintagestory-logo.webp');
    });

    it('renders icon when collapsed', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Sidebar />);

      const collapseButton = screen.getByRole('button', { name: 'Collapse sidebar' });

      await user.click(collapseButton);

      const icon = screen.getByRole('img', { name: /vs/i });
      expect(icon).toBeInTheDocument();
      expect(icon).toHaveAttribute('src', '/vintagestory-icon.webp');
      expect(screen.queryByRole('img', { name: /vintage story/i })).not.toBeInTheDocument();
    });
  });

  describe('External Links', () => {
    it('renders GitHub link with correct href', () => {
      renderWithProviders(<Sidebar />);

      // Story 21.6: named by hidden text, not aria-label, so the new-tab note is read
      const githubLink = screen.getByRole('link', { name: 'GitHub (opens in a new tab)' });
      expect(githubLink).not.toHaveAttribute('aria-label');
      expect(githubLink).toHaveAttribute(
        'href',
        'https://github.com/craquehouse/vintagestory-server'
      );
      expect(githubLink).toHaveAttribute('target', '_blank');
      expect(githubLink).toHaveAttribute('rel', 'noopener noreferrer');
    });
  });

  describe('Tooltips', () => {
    it('shows tooltips when sidebar is collapsed', async () => {
      const user = userEvent.setup();
      renderWithProviders(<Sidebar />);

      const collapseButton = screen.getByRole('button', { name: 'Collapse sidebar' });

      await user.click(collapseButton);

      // Check that tooltip-trigger elements are present
      const tooltipTriggers = document.querySelectorAll('[data-slot="tooltip-trigger"]');
      expect(tooltipTriggers.length).toBeGreaterThan(0);
    });
  });

  describe('Mod update badge (Story 14.5)', () => {
    it('shows the update count on Mods, which opens the mods page', () => {
      mockUpdates.updateCount = 2;
      renderWithProviders(<Sidebar />, { initialRoute: '/game-server/version' });

      expect(screen.getByTestId('nav-badge-Mods')).toHaveTextContent('2');
      expect(screen.getByRole('link', { name: /Mods.*2 mod updates available/ })).toHaveAttribute(
        'href',
        '/game-server/mods'
      );
    });

    it('shows no badge without updates', () => {
      renderWithProviders(<Sidebar />, { initialRoute: '/game-server/version' });

      expect(screen.queryByTestId('nav-badge-Mods')).not.toBeInTheDocument();
    });
  });
});
