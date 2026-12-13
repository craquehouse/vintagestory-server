import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router';
import { type ReactNode } from 'react';
import { SettingsPage } from './SettingsPage';
import { PreferencesProvider } from '@/contexts/PreferencesContext';
import { forgetRememberedDurations } from '@/components/DurationSettingField';

// Mock cookies module
vi.mock('@/lib/cookies', () => ({
  getCookie: vi.fn().mockReturnValue(null),
  setCookie: vi.fn(),
}));

// Mock next-themes
vi.mock('next-themes', () => ({
  useTheme: () => ({
    theme: 'system',
    setTheme: vi.fn(),
    systemTheme: 'dark',
    resolvedTheme: 'dark',
  }),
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

/** Shows the URL's query string. */
function Search() {
  return <output data-testid="url-search">{useLocation().search}</output>;
}

// Wrapper component for rendering with QueryClientProvider and PreferencesProvider
function createWrapper(queryClient: QueryClient, url = '/config') {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[url]}>
        <QueryClientProvider client={queryClient}>
          <PreferencesProvider>{children}</PreferencesProvider>
        </QueryClientProvider>
        <Search />
      </MemoryRouter>
    );
  };
}

// Mock API settings response
const mockApiSettings = {
  status: 'ok',
  data: {
    settings: {
      autoStartServer: true,
      blockEnvManagedSettings: true,
      enforceEnvOnRestart: true,
      modListRefreshInterval: 300,
      serverVersionsRefreshInterval: 3600,
      metricsCollectionInterval: 10,
      scheduledRestartTimes: [],
      backupKeepCount: 0,
    },
  },
};

// Mock config files response
const mockConfigFiles = {
  status: 'ok',
  data: {
    files: ['serverconfig.json', 'worldconfig.json'],
  },
};

describe('SettingsPage', () => {
  const originalFetch = globalThis.fetch;
  // Story 22.5: the role /auth/me answers with (Admin unless a test changes it)
  let role = 'admin';

  beforeEach(() => {
    vi.resetAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
    role = 'admin';

    // Default mock that returns appropriate responses
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/auth/me')) {
        return {
          ok: true,
          json: () => Promise.resolve({ status: 'ok', data: { role } }),
        };
      }
      if (url.includes('/config/files')) {
        return {
          ok: true,
          json: () => Promise.resolve(mockConfigFiles),
        };
      }
      return {
        ok: true,
        json: () => Promise.resolve(mockApiSettings),
      };
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    forgetRememberedDurations();
  });

  describe('rendering', () => {
    it('renders the page container', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('settings-page')).toBeInTheDocument();
    });

    it('renders VSManager Settings h1 heading and omits aria-label on div container', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      expect(
        screen.getByRole('heading', { level: 1, name: 'VSManager Settings' })
      ).toBeInTheDocument();
      expect(screen.getByTestId('settings-page')).not.toHaveAttribute('aria-label');
    });

    it('renders tabs component', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByRole('tablist')).toBeInTheDocument();
    });
  });

  describe('tab navigation', () => {
    it('renders UI Preferences tab', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('ui-preferences-tab')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /ui preferences/i })).toBeInTheDocument();
    });

    it('renders API Settings tab for an Admin', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      expect(await screen.findByTestId('api-settings-tab')).toBeInTheDocument();
      expect(screen.getByRole('tab', { name: /api settings/i })).toBeInTheDocument();
    });

    it('has no File Manager tab (Story 29.2: it is the Config Files page)', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      expect(await screen.findByTestId('api-settings-tab')).toBeInTheDocument();
      expect(screen.queryByTestId('file-manager-tab')).not.toBeInTheDocument();
      expect(screen.queryByRole('tab', { name: /file manager/i })).not.toBeInTheDocument();
      expect(screen.queryByTestId('file-manager-panel')).not.toBeInTheDocument();
    });

    it('UI Preferences tab is active by default', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      const uiPrefsTab = screen.getByTestId('ui-preferences-tab');
      expect(uiPrefsTab).toHaveAttribute('data-state', 'active');
    });

    it('switches to API Settings tab on click', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      const apiTab = await screen.findByTestId('api-settings-tab');
      await user.click(apiTab);

      await waitFor(() => {
        expect(apiTab).toHaveAttribute('data-state', 'active');
      });
      expect(screen.getByTestId('ui-preferences-tab')).toHaveAttribute('data-state', 'inactive');
    });
  });

  describe('UI Preferences tab content', () => {
    it('shows UI Preferences panel by default', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByTestId('ui-preferences-panel')).toBeInTheDocument();
    });

    it('displays appearance settings', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      expect(screen.getByText('Appearance')).toBeInTheDocument();
      expect(screen.getByText('Console')).toBeInTheDocument();
      expect(screen.getByText('Layout')).toBeInTheDocument();
    });
  });

  describe('API Settings tab content', () => {
    it('shows API Settings panel when tab is active', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      // Switch to API Settings tab
      await user.click(await screen.findByTestId('api-settings-tab'));

      await waitFor(() => {
        // Should show API settings content (loading or loaded)
        expect(
          screen.queryByTestId('api-settings-loading') || screen.queryByTestId('api-settings-panel')
        ).toBeInTheDocument();
      });
    });

    it('loads API settings data', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      // Switch to API Settings tab
      await user.click(await screen.findByTestId('api-settings-tab'));

      await waitFor(() => {
        expect(screen.getByTestId('api-settings-panel')).toBeInTheDocument();
      });

      // Verify settings are displayed
      expect(screen.getByText('Server Behavior')).toBeInTheDocument();
    });
  });

  // Story 22.5 (Epic 22 ADR-12): only an Admin key can read the API settings
  describe('API Settings tab for each role (Story 22.5)', () => {
    function fetchedUrls(): string[] {
      return vi
        .mocked(globalThis.fetch)
        .mock.calls.map((call) => (typeof call[0] === 'string' ? call[0] : String(call[0])));
    }

    async function renderAsMonitor() {
      role = 'monitor';
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });
      await waitFor(() => {
        expect(fetchedUrls().some((url) => url.includes('/auth/me'))).toBe(true);
      });
      await waitFor(() => {
        expect(queryClient.getQueryState(['auth', 'me'])?.status).toBe('success');
      });
      return queryClient;
    }

    it('a Monitor sees UI Preferences only', async () => {
      await renderAsMonitor();

      expect(screen.queryByTestId('api-settings-tab')).not.toBeInTheDocument();
      expect(screen.queryByTestId('scheduled-jobs-tab')).not.toBeInTheDocument();
      // One panel needs no tab list
      expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
      expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
      expect(screen.getByTestId('ui-preferences-panel')).toBeInTheDocument();
    });

    it('a Monitor never gets the API Settings panel or its request', async () => {
      await renderAsMonitor();

      expect(screen.queryByTestId('api-settings-panel')).not.toBeInTheDocument();
      expect(screen.queryByTestId('api-settings-loading')).not.toBeInTheDocument();
      expect(screen.queryByTestId('api-settings-error')).not.toBeInTheDocument();
      expect(screen.queryByText('Failed to load settings')).not.toBeInTheDocument();
      expect(fetchedUrls().filter((url) => url.includes('/config/api'))).toHaveLength(0);
    });

    // Story 22.6: the restart and backup groups live in the Admin-only panel
    it('a Monitor sees neither Scheduled Restarts nor Backup Cleanup', async () => {
      await renderAsMonitor();

      expect(screen.queryByText('Scheduled Restarts')).not.toBeInTheDocument();
      expect(screen.queryByText('Backup Cleanup')).not.toBeInTheDocument();
      expect(fetchedUrls().filter((url) => url.includes('/config/api'))).toHaveLength(0);
    });

    it('an Admin sees the API Settings tab, which opens its panel', async () => {
      const user = userEvent.setup();
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      await user.click(await screen.findByTestId('api-settings-tab'));

      expect(await screen.findByTestId('api-settings-panel')).toBeInTheDocument();
    });

    it('shows no API Settings tab while the role is loading', async () => {
      globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/auth/me')) return new Promise(() => {});
        return { ok: true, json: () => Promise.resolve(mockApiSettings) };
      });
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      await waitFor(() => {
        expect(queryClient.getQueryState(['auth', 'me'])?.fetchStatus).toBe('fetching');
      });
      expect(screen.queryByTestId('api-settings-tab')).not.toBeInTheDocument();
      expect(screen.getAllByRole('tab')).toHaveLength(1);
    });
  });

  describe('the tab in the URL', () => {
    it.each([
      ['api-settings', 'API Settings'],
      ['scheduled-jobs', 'Scheduled Jobs'],
    ])('opens ?tab=%s once the role is known', async (tab, name) => {
      render(<SettingsPage />, {
        wrapper: createWrapper(createTestQueryClient(), `/config?tab=${tab}`),
      });

      expect(await screen.findByRole('tab', { name })).toHaveAttribute('data-state', 'active');
      expect(screen.getByTestId('url-search')).toHaveTextContent(`?tab=${tab}`);
    });

    it('follows the chosen tab and keeps other params', async () => {
      const user = userEvent.setup();
      render(<SettingsPage />, {
        wrapper: createWrapper(createTestQueryClient(), '/config?x=1'),
      });

      await user.click(await screen.findByTestId('api-settings-tab'));
      expect(screen.getByTestId('url-search')).toHaveTextContent('?x=1&tab=api-settings');

      await user.click(screen.getByTestId('ui-preferences-tab'));
      expect(screen.getByTestId('url-search').textContent).toBe('?x=1');
      expect(screen.getByTestId('ui-preferences-panel')).toBeInTheDocument();
    });

    it('shows UI Preferences for an unknown tab', async () => {
      render(<SettingsPage />, {
        wrapper: createWrapper(createTestQueryClient(), '/config?tab=nope'),
      });

      expect(await screen.findByTestId('api-settings-tab')).toBeInTheDocument();
      expect(screen.getByTestId('ui-preferences-tab')).toHaveAttribute('data-state', 'active');
    });

    it('shows a Monitor UI Preferences for an Admin tab, without its request', async () => {
      role = 'monitor';
      render(<SettingsPage />, {
        wrapper: createWrapper(createTestQueryClient(), '/config?tab=api-settings'),
      });

      await waitFor(() => expect(screen.queryByRole('tablist')).not.toBeInTheDocument());
      expect(screen.getByTestId('ui-preferences-panel')).toBeInTheDocument();
      const urls = vi.mocked(globalThis.fetch).mock.calls.map((call) => String(call[0]));
      expect(urls.filter((url) => url.includes('/config/api'))).toHaveLength(0);
    });
  });

  describe('layout', () => {
    it('has flex layout for full height', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      const container = screen.getByTestId('settings-page');
      expect(container).toHaveClass('flex');
      expect(container).toHaveClass('h-full');
      expect(container).toHaveClass('flex-col');
    });

    // Story 17.8 (FR192): the four tabs wrap on phones instead of widening the page.
    // jsdom does no layout; e2e/layout-widths.spec.ts checks the real widths.
    it('lets the tab list wrap within the content width', async () => {
      const queryClient = createTestQueryClient();
      render(<SettingsPage />, {
        wrapper: createWrapper(queryClient),
      });

      const tabList = screen.getByRole('tablist');
      expect(tabList).toHaveClass('flex-wrap', 'max-w-full', 'h-auto');
    });
  });
});
