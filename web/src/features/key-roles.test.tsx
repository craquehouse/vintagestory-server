/**
 * What an Admin key and a Monitor key see on each page, and while the role is loading.
 *
 * The stubbed API refuses a Monitor key what the real one does. Each Monitor page is
 * watched for a minute: it must never ask for anything Admin-only, not even once.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { queryClient as appQueryClient } from '@/api/query-client';
import { PendingRestartBanner } from '@/components/PendingRestartBanner';
import { Sidebar } from '@/components/layout/Sidebar';
import { PreferencesProvider } from '@/contexts/PreferencesContext';
import { SidebarProvider } from '@/contexts/SidebarContext';
import { Dashboard } from '@/features/dashboard/Dashboard';
import { ConsolePage } from '@/features/game-server/ConsolePage';
import { PlayersPage } from '@/features/game-server/PlayersPage';
import { VersionPage } from '@/features/game-server/VersionPage';
import { WorldsPage } from '@/features/game-server/WorldsPage';
import { InstalledTab } from '@/features/mods/InstalledTab';
import { ModDetailPage } from '@/features/mods/ModDetailPage';
import { setViewportWidth } from '../../tests/viewport';
import { rawWorldsData, twoWorlds } from '../../tests/worlds';
import {
  rawRecommendations,
  recommendationsData,
  terraPrety,
} from '../../tests/worldgen-recommendations';

vi.mock('next-themes', () => ({
  useTheme: () => ({ theme: 'dark', setTheme: vi.fn(), resolvedTheme: 'dark' }),
}));

// The terminal and its WebSocket; mounting it is what matters here
vi.mock('@/components/ConsolePanel', () => ({
  ConsolePanel: () => <div data-testid="console-panel" />,
}));

type Role = 'admin' | 'monitor' | 'loading';

const ADMIN_ONLY =
  /\/metrics\/|\/config\/api|\/console\/|\/mods\/unused-files|\/jobs|\/debug|\/players\/notes/;

const RELEASE = {
  filename: 'a.zip',
  file_id: 1,
  modidstr: 'carryon',
  downloads: 1,
  game_versions: ['1.22.7'],
  created: '2026-01-01 00:00:00',
  changelog: null,
};

const COMPATIBILITY = {
  status: 'compatible',
  game_version: '1.22.7',
  mod_version: '1.1.0',
  message: 'Compatible',
};

const INSTALLED_MOD = {
  filename: 'carryon.zip',
  slug: 'carryon',
  version: '1.0.0',
  enabled: true,
  installed_at: '2026-01-01T00:00:00Z',
  asset_id: 1,
  name: 'Carry On',
  authors: [],
  description: null,
  side: 'both',
};

function answer(url: string, mods: unknown[], state: string): unknown {
  // Story 33.3: the active test world has Terra Prety
  if (url.includes('/worldgen-recommendations')) {
    const id = new URL(url, 'http://x').searchParams.get('world');
    return rawRecommendations(
      recommendationsData(id === 'test' ? [terraPrety()] : [], { world: id })
    );
  }
  // Story 31.4: two worlds, the active one not primary
  if (url.includes('/worlds')) return rawWorldsData(twoWorlds('test'));
  if (url.includes('/server/status'))
    return {
      state,
      version: '1.22.6',
      build: 'vanilla',
      build_version: '1.22.6',
      available_stable_version: '1.22.7',
      update_version: '1.22.7',
      uptime_seconds: 5,
    };
  if (url.includes('/server/install/status'))
    return { state: 'error', version: '1.22.7', error: 'Checksum mismatch', error_code: 'E' };
  if (url.includes('/mods/updates'))
    return {
      game_version: '1.22.7',
      checked_at: null,
      update_count: 1,
      mods: [
        {
          slug: 'carryon',
          name: 'Carry On',
          installed_version: '1.0.0',
          status: 'update_available',
          offered_version: '1.1.0',
          offered_compatibility: 'compatible',
          offered_prerelease: false,
          reason: null,
          checked_at: null,
          error: null,
        },
      ],
    };
  if (url.includes('/mods/lookup/'))
    return {
      slug: 'carryon',
      asset_id: 1,
      name: 'Carry On',
      author: 'someone',
      description: null,
      latest_version: '1.1.0',
      install_mod_id: 'carryon',
      downloads: 1,
      follows: 1,
      side: 'both',
      compatibility: COMPATIBILITY,
      logo_url: null,
      releases: [
        { ...RELEASE, version: '1.1.0' },
        { ...RELEASE, version: '1.0.0' },
      ],
      tags: [],
      homepage_url: null,
      source_url: null,
      created: null,
      last_released: null,
    };
  if (url.includes('/mods/unused-files')) return { files: [] };
  if (url.endsWith('/mods')) return { mods, pending_restart: true };
  if (url.includes('/versions'))
    return {
      versions: [
        {
          version: '1.22.7',
          filename: 'a.tar.gz',
          filesize: '40 MB',
          md5: 'x',
          cdn_url: 'x',
          local_url: 'x',
          is_latest: true,
          channel: 'stable',
        },
      ],
      total: 1,
    };
  if (url.includes('/metrics/current'))
    return { api_memory_mb: 100, game_memory_mb: 200, players_online: 3 };
  if (url.includes('/metrics/history')) return { metrics: [], count: 0 };
  if (url.includes('/config/api')) return { settings: { metrics_collection_interval: 10 } };
  if (url.includes('/config/game')) return { settings: [] };
  if (url.includes('/players/history'))
    return {
      recording_since: '2026-12-01T10:00:00Z',
      players: [
        {
          uid: 'u',
          name: 'Ann',
          online: false,
          online_since: null,
          first_seen: '2026-12-01T10:00:00Z',
          last_seen: '2026-12-01T11:00:00Z',
          session_count: 1,
          total_seconds: 3600,
          sessions: [],
        },
      ],
    };
  if (url.includes('/players/notes'))
    return {
      notes: [{ uid: 'u', name: 'Ann', text: 'a secret', updated_at: '2026-12-01T10:00:00Z' }],
    };
  if (url.includes('/players/')) return { entries: [{ uid: 'u', name: 'Ann', until: null }] };
  if (url.includes('/players')) return { players: [] };
  throw new Error(`unexpected ${url}`);
}

/** Every request of the last `visit`, with its method. */
let requests: { url: string; method: string }[] = [];

/** Render with the app's query defaults and let a minute pass. Returns the requested URLs. */
async function visit(
  ui: ReactElement,
  role: Role,
  { mods = [INSTALLED_MOD] as unknown[], state = 'running' } = {}
) {
  const urls: string[] = [];
  requests = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      urls.push(url);
      requests.push({ url, method: init?.method ?? 'GET' });
      if (url.includes('/auth/me')) {
        if (role === 'loading') return new Promise(() => {});
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ status: 'ok', data: { role } }),
        });
      }
      if (role !== 'admin' && ADMIN_ONLY.test(url)) {
        return Promise.resolve({
          ok: false,
          status: 403,
          statusText: 'Forbidden',
          json: () => Promise.resolve({ detail: { code: 'FORBIDDEN', message: 'Admin only' } }),
        });
      }
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: answer(url, mods, state) }),
      });
    })
  );
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: appQueryClient.getDefaultOptions() })}
    >
      <PreferencesProvider>
        <SidebarProvider>
          <MemoryRouter initialEntries={['/carryon']}>
            <Routes>
              <Route path="/:slug" element={ui} />
            </Routes>
          </MemoryRouter>
        </SidebarProvider>
      </PreferencesProvider>
    </QueryClientProvider>
  );
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  return urls;
}

const adminOnly = (urls: string[]) => urls.filter((url) => ADMIN_ONLY.test(url));

describe('pages by key role', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = vi.fn();
      }
    );
    setViewportWidth(1280);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('Dashboard', () => {
    it('shows an Admin the controls and the metrics', async () => {
      const urls = await visit(<Dashboard />, 'admin');

      expect(screen.getByRole('button', { name: 'Stop server' })).toBeEnabled();
      expect(screen.getByTestId('memory-card')).toHaveTextContent('300.0 MB');
      expect(screen.getByTestId('players-card')).toHaveTextContent('3 players online');
      expect(screen.queryByTestId('metrics-chart-admin-only')).not.toBeInTheDocument();
      expect(urls.some((url) => url.includes('/metrics/history'))).toBe(true);
    });

    it('shows a Monitor the status and says the metrics are Admin-only', async () => {
      const urls = await visit(<Dashboard />, 'monitor');

      expect(screen.getByText('Running')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /server$/ })).not.toBeInTheDocument();
      expect(screen.getByTestId('memory-card')).toHaveTextContent('Admin only');
      expect(screen.getByTestId('players-card')).toHaveTextContent('Admin only');
      expect(screen.getByTestId('metrics-chart-admin-only')).toBeInTheDocument();
      expect(screen.queryByText('Error')).not.toBeInTheDocument();
      expect(screen.queryByText('Error loading chart data')).not.toBeInTheDocument();
      expect(adminOnly(urls)).toEqual([]);
    });

    it('tells a Monitor the server is stopped, not that the players are Admin-only', async () => {
      await visit(<Dashboard />, 'monitor', { state: 'installed' });

      expect(screen.getByTestId('players-card')).toHaveTextContent('Stopped');
    });

    it('keeps the controls in place, disabled, while the role loads', async () => {
      const urls = await visit(<Dashboard />, 'loading');

      expect(screen.getByRole('button', { name: 'Stop server' })).toBeDisabled();
      expect(screen.getByTestId('memory-card')).toHaveAttribute('aria-busy', 'true');
      expect(screen.getByTestId('metrics-chart-loading')).toBeInTheDocument();
      expect(screen.queryByText(/Only an Admin key/)).not.toBeInTheDocument();
      expect(adminOnly(urls)).toEqual([]);
    });

    it('does not ask for the history before a server is installed', async () => {
      const urls = await visit(<Dashboard />, 'admin', { state: 'not_installed' });

      expect(adminOnly(urls)).toEqual([]);
    });
  });

  describe('ConsolePage', () => {
    it('mounts the console for an Admin', async () => {
      await visit(<ConsolePage />, 'admin');

      expect(screen.getByTestId('console-panel')).toBeInTheDocument();
      expect(screen.queryByTestId('console-page-admin-only')).not.toBeInTheDocument();
    });

    it('shows a Monitor a note and never mounts the console', async () => {
      const urls = await visit(<ConsolePage />, 'monitor');

      expect(screen.getByTestId('console-page-admin-only')).toHaveTextContent(
        'Only an Admin key can use the server console.'
      );
      expect(screen.queryByTestId('console-panel')).not.toBeInTheDocument();
      expect(adminOnly(urls)).toEqual([]);
    });

    it('shows neither while the role loads', async () => {
      await visit(<ConsolePage />, 'loading');

      expect(screen.getByTestId('console-page-role-loading')).toBeInTheDocument();
      expect(screen.queryByTestId('console-panel')).not.toBeInTheDocument();
      expect(screen.queryByTestId('console-page-admin-only')).not.toBeInTheDocument();
    });
  });

  describe('WorldsPage', () => {
    it('lets an Admin create, switch, rename and make primary', async () => {
      await visit(<WorldsPage />, 'admin');

      expect(screen.getByTestId('world-row-test')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'New world' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Switch to Main world' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Rename Main world' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Make Test world primary' })).toBeEnabled();
      // Story 32.5: every ready world, the primary included
      expect(screen.getByRole('button', { name: 'Reset Main world' })).toBeEnabled();
      expect(screen.queryByTestId('worlds-read-only')).not.toBeInTheDocument();
    });

    it('shows a Monitor the worlds, no control, the note, and sends no change', async () => {
      await visit(<WorldsPage />, 'monitor');

      // Story 33.3: the recommendations show, and nothing can apply them
      expect(screen.getByTestId('world-recommendations-test')).toHaveTextContent(
        'Recommended by Terra Prety'
      );

      expect(screen.getByTestId('world-row-main')).toBeInTheDocument();
      expect(screen.getByTestId('world-row-test')).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.getByTestId('worlds-read-only')).toHaveTextContent(
        'Only an Admin key can create, switch, rename, reset or delete worlds.'
      );
      expect(requests.filter((request) => request.method !== 'GET')).toEqual([]);
      expect(requests.some((request) => request.url.endsWith('/worlds'))).toBe(true);
    });

    it('shows New world disabled and no note while the role loads', async () => {
      await visit(<WorldsPage />, 'loading');

      expect(screen.getByRole('button', { name: 'New world' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Switch to Main world' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Reset Main world' })).toBeDisabled();
      expect(screen.queryByTestId('worlds-read-only')).not.toBeInTheDocument();
    });
  });

  describe('Sidebar', () => {
    it.each<[Role, number]>([
      ['admin', 1],
      ['loading', 1],
      ['monitor', 0],
    ])('%s: %i Console link(s)', async (role, count) => {
      await visit(<Sidebar />, role);

      expect(screen.getByRole('link', { name: 'Players' })).toBeInTheDocument();
      expect(screen.queryAllByRole('link', { name: 'Console' })).toHaveLength(count);
    });
  });

  describe('PendingRestartBanner', () => {
    it.each<[Role, number]>([
      ['admin', 1],
      ['loading', 0],
      ['monitor', 0],
    ])('%s: the status, and %i Restart Now button(s)', async (role, count) => {
      const urls = await visit(<PendingRestartBanner />, role);

      expect(screen.getByTestId('pending-restart-banner')).toHaveTextContent('Restart required');
      expect(screen.queryAllByTestId('restart-button')).toHaveLength(count);
      // The player count, for the confirmation, is Admin-only
      expect(adminOnly(urls).length > 0).toBe(role === 'admin');
    });
  });

  describe.each([
    ['table', 1280],
    ['cards', 390],
  ])('InstalledTab as %s', (_, width) => {
    beforeEach(() => setViewportWidth(width));

    it('lets an Admin change mods', async () => {
      await visit(<InstalledTab />, 'admin');

      expect(screen.getByTestId('mod-updates-update-all')).toBeInTheDocument();
      expect(screen.getByTestId('mod-updates-check')).toBeInTheDocument();
      expect(screen.getByTestId('mod-toggle-carryon')).toBeEnabled();
      expect(screen.getByTestId('mod-update-button-carryon')).toBeInTheDocument();
      expect(screen.getByTestId('mod-remove-carryon')).toBeInTheDocument();
      expect(screen.queryByTestId('mods-read-only-note')).not.toBeInTheDocument();
    });

    it('shows a Monitor the mods and the offered update without any action', async () => {
      const urls = await visit(<InstalledTab />, 'monitor');

      expect(screen.getByTestId('mod-update-carryon')).toHaveTextContent('v1.1.0');
      const toggle = screen.getByTestId('mod-toggle-carryon');
      expect(toggle).toBeDisabled();
      expect(toggle).toBeChecked();
      expect(toggle).toHaveAccessibleDescription(
        'Only an Admin key can change, update or remove mods.'
      );
      for (const id of [
        'mod-updates-update-all',
        'mod-updates-check',
        'mod-update-button-carryon',
        'mod-remove-carryon',
      ]) {
        expect(screen.queryByTestId(id), id).not.toBeInTheDocument();
      }
      expect(adminOnly(urls)).toEqual([]);
    });

    it('shows no note while the role loads', async () => {
      await visit(<InstalledTab />, 'loading');

      expect(screen.getByTestId('mod-toggle-carryon')).toBeDisabled();
      expect(screen.queryByTestId('mods-read-only-note')).not.toBeInTheDocument();
    });
  });

  describe('ModDetailPage', () => {
    it('lets an Admin install, or update an installed mod', async () => {
      await visit(<ModDetailPage />, 'admin');

      expect(screen.getByTestId('mod-detail-update-button')).toBeEnabled();
      expect(screen.queryByTestId('mod-detail-admin-only')).not.toBeInTheDocument();
    });

    it('shows a Monitor a note in place of Install', async () => {
      await visit(<ModDetailPage />, 'monitor', { mods: [] });

      expect(screen.getByTestId('mod-detail-admin-only')).toHaveTextContent(
        'Only an Admin key can install mods.'
      );
      expect(screen.queryByTestId('mod-detail-install-button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mod-detail-version-select')).not.toBeInTheDocument();
    });

    it('shows a Monitor the installed version and the offered update', async () => {
      await visit(<ModDetailPage />, 'monitor');

      expect(screen.getByTestId('mod-detail-installed-indicator')).toHaveTextContent('v1.0.0');
      expect(screen.getByTestId('mod-detail-update-available')).toHaveTextContent('v1.1.0');
      expect(screen.getByTestId('mod-detail-admin-only')).toBeInTheDocument();
      expect(screen.queryByTestId('mod-detail-update-button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('mod-detail-version-select')).not.toBeInTheDocument();
    });
  });

  describe('VersionPage', () => {
    it('offers only an Admin to retry a failed installation', async () => {
      await visit(<VersionPage />, 'admin', { state: 'error' });
      expect(screen.getByTestId('install-retry-button')).toHaveTextContent('Retry 1.22.7');
      cleanup();

      await visit(<VersionPage />, 'monitor', { state: 'error' });
      expect(screen.getByTestId('install-error-card')).toHaveTextContent('Checksum mismatch');
      expect(screen.queryByTestId('install-retry-button')).not.toBeInTheDocument();
      expect(screen.queryByText(/Choose a version below/)).not.toBeInTheDocument();
    });

    const CONTROLS = [
      'remove-server-button',
      'quick-install-button',
      'version-table-select-1.22.7',
    ];

    it('lets an Admin change the server', async () => {
      await visit(<VersionPage />, 'admin');

      for (const id of CONTROLS) expect(screen.getByTestId(id), id).toBeEnabled();
      expect(screen.queryByTestId('version-read-only-note')).not.toBeInTheDocument();
    });

    it('shows a Monitor the versions with a note', async () => {
      await visit(<VersionPage />, 'monitor');

      expect(screen.getByTestId('installed-version')).toHaveTextContent('1.22.6');
      expect(screen.getByTestId('version-table-version-1.22.7')).toBeInTheDocument();
      expect(screen.getByTestId('version-read-only-note')).toHaveTextContent(
        'Only an Admin key can install, update or remove the server.'
      );
      for (const id of CONTROLS) expect(screen.queryByTestId(id), id).not.toBeInTheDocument();
    });

    it('shows no note while the role loads', async () => {
      await visit(<VersionPage />, 'loading');

      expect(screen.getByTestId('installed-version')).toBeInTheDocument();
      expect(screen.queryByTestId('version-read-only-note')).not.toBeInTheDocument();
    });
  });

  describe('PlayersPage', () => {
    it('reads the notes for an Admin and shows them in each list', async () => {
      const urls = await visit(<PlayersPage />, 'admin');

      expect(adminOnly(urls).length).toBeGreaterThan(0);
      expect(screen.getAllByText('a secret')).toHaveLength(3);
      expect(screen.getAllByRole('button', { name: 'Edit note on Ann' })).toHaveLength(3);
      expect(screen.getByTestId('player-time-played')).toHaveTextContent('Played 1h');
    });

    it.each<Role>(['monitor', 'loading'])(
      'shows the history but asks for no note and offers none: %s',
      async (role) => {
        const urls = await visit(<PlayersPage />, role);

        expect(urls.some((url) => url.includes('/players/history'))).toBe(true);
        expect(screen.getByTestId('player-time-played')).toHaveTextContent('Played 1h');
        expect(adminOnly(urls)).toEqual([]);
        expect(screen.queryByText('a secret')).not.toBeInTheDocument();
        expect(screen.queryByTestId('player-note-edit')).not.toBeInTheDocument();
        expect(screen.queryByText(/private note/i)).not.toBeInTheDocument();
      }
    );

    it('tells a Monitor each section is read-only', async () => {
      await visit(<PlayersPage />, 'monitor');

      expect(screen.getAllByRole('note').map((note) => note.textContent)).toEqual([
        'Only an Admin key can change the whitelist mode.',
        'Only an Admin key can change the whitelist.',
        'Only an Admin key can ban or unban players.',
      ]);
      expect(screen.queryByTestId('whitelist-remove')).not.toBeInTheDocument();
      expect(screen.queryByTestId('ban-unban')).not.toBeInTheDocument();
    });

    it.each<Role>(['admin', 'loading'])('shows no such note: %s', async (role) => {
      await visit(<PlayersPage />, role);

      expect(screen.getAllByText('Ann').length).toBeGreaterThan(0);
      expect(screen.queryByRole('note')).not.toBeInTheDocument();
    });
  });
});
