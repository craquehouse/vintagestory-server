/**
 * Story 31.4: the Worlds page (FR413, Epic 31 ADR-7 decision 2).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useGameSetting } from '@/hooks/use-game-config';
import { toast } from 'sonner';
import { WORLDS_CREATING_POLL_INTERVAL, useRefreshOnWorldChange } from '@/hooks/use-worlds';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { queryKeys } from '@/api/query-keys';
import type { World, WorldgenRecommendationsData } from '@/api/types';
import { setViewportWidth } from '../../../tests/viewport';
import { refusal, twoWorlds, world, worldsResponse } from '../../../tests/worlds';
import { rawWorldOptions, unavailableWorldOptions } from '../../../tests/world-options';
import {
  heightConflict,
  rawRecommendations,
  recommendationsData,
  stormlessMod,
  terraPrety,
} from '../../../tests/worldgen-recommendations';
import { WorldsPage } from './WorldsPage';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

type Answer = (url: string, init?: RequestInit) => Promise<unknown>;

/** Story 33.3: each world's recommendations, by id (none unless a test says otherwise). */
let recommendationsFor: Record<string, WorldgenRecommendationsData> = {};

/** Answers the worlds with `worlds` (or `answer`), and the server as stopped. */
function stubApi(worlds: World[] | Answer) {
  const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    if (url.includes('/worldgen-recommendations')) {
      const id = new URL(url, 'http://x').searchParams.get('world') ?? '';
      const data = recommendationsFor[id] ?? recommendationsData([], { world: id });
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: rawRecommendations(data) }),
      });
    }
    // The role is seeded, or stays unknown
    if (url.endsWith('/auth/me')) return new Promise(() => {});
    if (typeof worlds === 'function' && url.includes('/worlds')) return worlds(url, init);
    if (url.includes('/worlds')) return Promise.resolve(worldsResponse(worlds as World[]));
    if (url.endsWith('/server/status')) {
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({ status: 'ok', data: { state: 'installed', version: '1.22.7' } }),
      });
    }
    // Story 32.5: the Reset dialog reads the world options
    if (url.endsWith('/world-options')) {
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({ status: 'ok', data: rawWorldOptions(unavailableWorldOptions()) }),
      });
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderPage(role: 'admin' | 'monitor' | null, extra?: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  if (role) queryClient.setQueryData(queryKeys.auth.me, { status: 'ok', data: { role } });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    );
  }
  return {
    queryClient,
    ...render(
      <>
        <WorldsPage />
        {extra}
      </>,
      { wrapper: Wrapper }
    ),
  };
}

/** The layout's refresh, and the header's server name. */
function ServerNameProbe() {
  useRefreshOnWorldChange();
  const setting = useGameSetting('ServerName');
  return <p data-testid="probe-server-name">{String(setting?.value ?? '')}</p>;
}

const ALL_KINDS: World[] = [
  world({
    id: 'main',
    name: 'Main world',
    primary: true,
    source: { startFrom: 'existing', worldId: null, name: null },
    sizeBytes: Math.round(1.7 * 1024 ** 3),
    sizeAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
  }),
  world({
    id: 'mods',
    name: 'Mods world',
    active: true,
    source: { startFrom: 'mods', worldId: 'main', name: null },
    sizeBytes: 5 * 1024 * 1024,
  }),
  world({
    id: 'blank',
    name: 'Blank world',
    source: { startFrom: 'blank', worldId: null, name: null },
    sizeBytes: null,
    sizeAt: null,
  }),
  world({
    id: 'copy',
    name: 'Copy world',
    state: 'creating',
    source: { startFrom: 'copy', worldId: 'gone', name: null },
    sizeBytes: null,
    sizeAt: null,
  }),
  world({
    id: 'broken',
    name: 'Broken world',
    state: 'failed',
    error: 'no_space',
    source: { startFrom: 'copy', worldId: 'main', name: null },
  }),
];

function row(id: string) {
  return screen.getByTestId(`world-row-${id}`);
}

describe('WorldsPage', () => {
  beforeEach(() => {
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists every world with its name, marks, state, created date, source and size', async () => {
    stubApi(ALL_KINDS);
    renderPage('admin');

    expect(await screen.findByRole('heading', { name: 'Worlds' })).toBeInTheDocument();
    await screen.findByTestId('world-row-main');
    expect(within(screen.getByTestId('world-rows')).getAllByRole('listitem')).toHaveLength(5);

    const main = row('main');
    expect(within(main).getByTestId('world-name')).toHaveTextContent('Main world');
    expect(within(main).getByTestId('world-primary')).toHaveTextContent('Primary');
    expect(within(main).queryByTestId('world-active')).not.toBeInTheDocument();
    expect(within(main).queryByTestId('world-state')).not.toBeInTheDocument();
    expect(within(main).getByTestId('world-source')).toHaveTextContent('Existing world');
    expect(within(main).getByTestId('world-size')).toHaveTextContent('1.7 GiB');
    expect(within(main).getByTestId('world-size')).toHaveAttribute('title', 'Measured 3 hours ago');
    const created = within(main).getByTestId('world-created');
    expect(created).toHaveTextContent(new Date('2026-12-01T10:00:00Z').toLocaleDateString());
    expect(created).toHaveAttribute('title', new Date('2026-12-01T10:00:00Z').toLocaleString());

    const mods = row('mods');
    expect(within(mods).getByTestId('world-active')).toHaveTextContent('Active');
    expect(within(mods).queryByTestId('world-primary')).not.toBeInTheDocument();
    expect(within(mods).getByTestId('world-source')).toHaveTextContent('Mods from Main world');
    expect(within(mods).getByTestId('world-size')).toHaveTextContent('5.0 MiB');

    const blank = row('blank');
    expect(within(blank).getByTestId('world-source')).toHaveTextContent('Blank');
    expect(within(blank).getByTestId('world-size')).toHaveTextContent('Not measured yet');
    expect(within(blank).getByTestId('world-size')).not.toHaveAttribute('title');

    const copy = row('copy');
    const creating = within(copy).getByRole('status');
    expect(creating).toHaveTextContent('Creating…');
    expect(creating.querySelector('svg')).toHaveClass('animate-spin');
    expect(within(copy).getByTestId('world-source')).toHaveTextContent('Copy of gone');

    const broken = row('broken');
    expect(within(broken).getByTestId('world-state')).toHaveTextContent(
      'Failed: The disk filled up while copying. Free some space, delete this entry and try again.'
    );
    expect(within(broken).getByTestId('world-source')).toHaveTextContent('Copy of Main world');
  });

  it.each([
    ['copy_failed', 'Copying failed. Nothing was left behind; delete this entry and try again.'],
    [
      'source_changed',
      "The source world's mods changed during the copy. Delete this entry and try again.",
    ],
    ['paths_shared', "Its serverconfig.json would have pointed into another world's folder."],
    ['interrupted', 'The manager stopped while the world was being created.'],
    ['other', 'Failed (other).'],
  ])('shows why a world failed: %s', async (code, text) => {
    stubApi([...twoWorlds(), world({ id: 'x', state: 'failed', error: code })]);
    renderPage('admin');
    const state = await within(await screen.findByTestId('world-row-x')).findByTestId(
      'world-state'
    );
    expect(state).toHaveTextContent(text);
  });

  it('Story 34.4: shows a world made from a modpack and why one failed', async () => {
    stubApi([
      ...twoWorlds(),
      world({
        id: 'packed',
        source: { startFrom: 'modpack', worldId: null, name: 'Friends' },
      }),
      world({
        id: 'broken-pack',
        state: 'failed',
        error: 'mod_download_failed',
        errorMessage: 'Could not download carryon 2.0.0 from the mod database: HTTP 500',
        source: { startFrom: 'modpack', worldId: null, name: 'Friends' },
      }),
    ]);
    renderPage('admin');
    const packed = await screen.findByTestId('world-row-packed');
    expect(within(packed).getByTestId('world-source')).toHaveTextContent('From modpack Friends');
    const broken = screen.getByTestId('world-row-broken-pack');
    expect(within(broken).getByTestId('world-state')).toHaveTextContent(
      'Failed: A mod could not be downloaded. Nothing was left behind. Could not download ' +
        'carryon 2.0.0 from the mod database: HTTP 500'
    );
  });

  it('Story 34.6: lists what the mods of a world made from a modpack lack, once it is ready', async () => {
    const missingDependencies = [
      { modid: 'carryonlib', version: '1.0.0', requiredBy: 'carryon', status: 'missing' as const },
      { modid: 'helper', version: '*', requiredBy: 'carryon', status: 'disabled' as const },
    ];
    const source = { startFrom: 'modpack' as const, worldId: null, name: 'Friends' };
    stubApi([
      ...twoWorlds(),
      world({ id: 'packed', source, missingDependencies }),
      world({ id: 'creating', state: 'creating', source, missingDependencies }),
      world({ id: 'complete', source, missingDependencies: [] }),
    ]);
    renderPage('monitor');
    const list = await screen.findByTestId('world-missing-dependencies-packed');
    expect(list).toHaveTextContent('carryon needs carryonlib 1.0.0, which is not installed.');
    expect(list).toHaveTextContent('carryon needs helper, which is disabled.');
    expect(screen.queryByTestId('world-missing-dependencies-creating')).not.toBeInTheDocument();
    expect(screen.queryByTestId('world-missing-dependencies-complete')).not.toBeInTheDocument();
  });

  it('explains an unreadable worlds.json (502), with the API message', async () => {
    stubApi(() =>
      Promise.resolve(
        refusal(
          502,
          'WORLDS_INVALID',
          'The worlds list cannot be read (bad JSON); it is left as it is'
        )
      )
    );
    renderPage('admin');
    const alert = await screen.findByTestId('worlds-invalid');
    expect(alert).toHaveTextContent(
      'The worlds list (worlds.json) cannot be read, so worlds cannot be shown or changed. The manager runs the main world until it is repaired; see the README, Worlds.'
    );
    expect(alert).toHaveTextContent(
      'The worlds list cannot be read (bad JSON); it is left as it is'
    );
    expect(screen.queryByTestId('world-rows')).not.toBeInTheDocument();
    expect(screen.getByTestId('world-new')).toBeDisabled();
  });

  it('drops the notes of a world being created read earlier when the list turns out damaged', async () => {
    let invalid = false;
    stubApi(() =>
      invalid
        ? Promise.resolve(refusal(502, 'WORLDS_INVALID', 'The worlds list cannot be read'))
        : Promise.resolve(
            worldsResponse([
              ...twoWorlds(),
              world({
                id: 'new',
                state: 'creating',
                source: { startFrom: 'copy', worldId: 'main', name: null },
              }),
            ])
          )
    );
    const { queryClient } = renderPage('admin');
    expect(await screen.findByTestId('worlds-copying-active')).toBeInTheDocument();
    expect(screen.getByTestId('worlds-one-at-a-time')).toBeInTheDocument();
    expect(screen.getByTestId('worlds-creating-note')).toBeInTheDocument();

    invalid = true;
    await act(() => queryClient.refetchQueries({ queryKey: queryKeys.worlds.all }));

    expect(await screen.findByTestId('worlds-invalid')).toBeInTheDocument();
    expect(screen.queryByTestId('worlds-copying-active')).not.toBeInTheDocument();
    expect(screen.queryByTestId('worlds-one-at-a-time')).not.toBeInTheDocument();
    expect(screen.queryByTestId('worlds-creating-note')).not.toBeInTheDocument();
    expect(screen.getByTestId('world-new')).not.toHaveAccessibleDescription();
  });

  it('shows another error and keeps the last list', async () => {
    let fail = false;
    stubApi(() =>
      fail
        ? Promise.resolve(refusal(500, 'INTERNAL_ERROR', 'boom'))
        : Promise.resolve(worldsResponse(twoWorlds()))
    );
    const { queryClient } = renderPage('admin');
    await screen.findByTestId('world-row-main');
    fail = true;
    await queryClient.refetchQueries({ queryKey: queryKeys.worlds.all });
    expect(await screen.findByTestId('worlds-error')).toHaveTextContent(
      'Could not read the worlds: boom Showing the last list read.'
    );
    expect(screen.getByTestId('world-row-main')).toBeInTheDocument();
  });

  it('shows the error alone when nothing was read', async () => {
    stubApi(() => Promise.reject(new Error('unreachable')));
    renderPage('admin');
    expect(await screen.findByTestId('worlds-error')).toHaveTextContent(
      /^Could not read the worlds: unreachable$/
    );
  });

  it('shows a loading text first', () => {
    stubApi(() => new Promise(() => {}));
    renderPage('admin');
    expect(screen.getByText('Loading worlds…')).toBeInTheDocument();
  });

  it('gives an Admin the New world button and no note', async () => {
    stubApi(twoWorlds());
    renderPage('admin');
    await screen.findByTestId('world-row-main');
    expect(screen.getByRole('button', { name: 'New world' })).toBeEnabled();
    expect(screen.queryByTestId('worlds-read-only')).not.toBeInTheDocument();
  });

  it('shows New world disabled and no note while the role loads', async () => {
    stubApi(twoWorlds());
    renderPage(null);
    await screen.findByTestId('world-row-main');
    expect(screen.getByRole('button', { name: 'New world' })).toBeDisabled();
    expect(screen.queryByTestId('worlds-read-only')).not.toBeInTheDocument();
  });

  it('gives a Monitor the list only, with the note and no button', async () => {
    const fetchMock = stubApi(twoWorlds('test'));
    renderPage('monitor');
    await screen.findByTestId('world-row-main');
    expect(screen.getByTestId('world-row-test')).toBeInTheDocument();
    expect(screen.getByTestId('worlds-read-only')).toHaveTextContent(
      'Only an Admin key can create, switch, rename, reset or delete worlds.'
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    for (const [, init] of fetchMock.mock.calls) {
      expect((init as RequestInit | undefined)?.method ?? 'GET').toBe('GET');
    }
  });

  // Story 33.3 (Epic 33 ADR-5 decision 6)
  describe("each world's recommended settings", () => {
    beforeEach(() => {
      recommendationsFor = {
        test: recommendationsData([terraPrety(), stormlessMod()], {
          world: 'test',
          conflicts: [heightConflict()],
          overrideError: 'Entry broken: name is missing',
        }),
      };
    });

    afterEach(() => {
      recommendationsFor = {};
    });

    it('shows a Monitor them read-only: no Apply, and still no button on the page', async () => {
      const fetchMock = stubApi(twoWorlds('test'));
      renderPage('monitor');
      const area = await screen.findByTestId('world-recommendations-test');
      expect(
        within(screen.getByTestId('world-row-test')).getByTestId('world-recommendations-test')
      ).toBe(area);
      expect(area).toHaveTextContent('Recommended by Terra Prety');
      expect(area).toHaveTextContent('Height 448');
      expect(within(area).getByTestId('recommendation-conflict')).toHaveTextContent(
        'Height: 448 (Terra Prety), 384 (Stormless)'
      );
      expect(within(area).getAllByRole('link')).toHaveLength(2);
      // The dialogs report the operator's file; the rows do not repeat it on every world
      expect(screen.queryByTestId('recommendations-override-error')).not.toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      for (const [, init] of fetchMock.mock.calls) {
        expect((init as RequestInit | undefined)?.method ?? 'GET').toBe('GET');
      }
    });

    it('shows an Admin them too, and nothing for a world without any', async () => {
      stubApi(twoWorlds('test'));
      renderPage('admin');
      expect(await screen.findByTestId('world-recommendations-test')).toHaveTextContent(
        'Recommended by Terra Prety'
      );
      expect(screen.queryByTestId('world-recommendations-main')).not.toBeInTheDocument();
      expect(
        within(screen.getByTestId('world-recommendations-test')).queryByRole('button')
      ).not.toBeInTheDocument();
    });

    it('asks for no world that is being created or failed', async () => {
      const fetchMock = stubApi([
        ...twoWorlds(),
        world({ id: 'busy', name: 'Busy', state: 'creating' }),
        world({ id: 'broken', name: 'Broken', state: 'failed', error: 'copy_failed' }),
      ]);
      renderPage('monitor');
      await screen.findByTestId('world-recommendations-test');
      const asked = fetchMock.mock.calls
        .map(([url]) => String(url))
        .filter((url) => url.includes('/worldgen-recommendations'));
      expect(asked.some((url) => url.endsWith('world=busy') || url.endsWith('world=broken'))).toBe(
        false
      );
    });
  });

  it('fits a phone: rows wrap and the button is 44px high', async () => {
    setViewportWidth(320);
    stubApi(twoWorlds());
    renderPage('admin');
    const main = await screen.findByTestId('world-row-main');
    expect(main).toHaveClass('flex-wrap');
    expect(within(main).getByTestId('world-name')).toHaveClass('break-all');
    expect(screen.getByRole('button', { name: 'New world' })).toHaveClass('min-h-11');
    await waitFor(() => expect(screen.getByTestId('world-row-test')).toBeInTheDocument());
  });

  describe('Switch', () => {
    it('is offered on every ready world that is not active', async () => {
      stubApi(ALL_KINDS);
      renderPage('admin');
      await screen.findByTestId('world-row-main');
      expect(
        within(row('main')).getByRole('button', { name: 'Switch to Main world' })
      ).toBeInTheDocument();
      expect(
        within(row('blank')).getByRole('button', { name: 'Switch to Blank world' })
      ).toBeInTheDocument();
      for (const id of ['mods', 'copy', 'broken']) {
        expect(within(row(id)).queryByTestId('world-switch'), id).not.toBeInTheDocument();
      }
    });

    it('is disabled, with a note, while a world is being created', async () => {
      stubApi(ALL_KINDS);
      renderPage('admin');
      const button = within(await screen.findByTestId('world-row-main')).getByTestId(
        'world-switch'
      );
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription(
        'A world is being created; switch when it is done.'
      );
    });

    it('is enabled, without the note, when no world is being created', async () => {
      stubApi(twoWorlds());
      renderPage('admin');
      const button = within(await screen.findByTestId('world-row-test')).getByTestId(
        'world-switch'
      );
      expect(button).toBeEnabled();
      expect(screen.queryByTestId('worlds-creating-note')).not.toBeInTheDocument();
    });

    it('opens the dialog for the row', async () => {
      stubApi(twoWorlds());
      const user = userEvent.setup();
      renderPage('admin');
      await user.click(await screen.findByRole('button', { name: 'Switch to Test world' }));
      expect(screen.getByRole('heading', { name: 'Switch to Test world?' })).toBeInTheDocument();
    });

    it("shows the new world's game settings after the switch, without a reload", async () => {
      let active: 'main' | 'test' = 'main';
      const serverName = () => (active === 'main' ? 'My Server' : 'My Server - Test world');
      vi.stubGlobal(
        'fetch',
        vi.fn().mockImplementation((url: string, init?: RequestInit) => {
          if (url.endsWith('/auth/me')) return new Promise(() => {});
          if (url.endsWith('/activate') && init?.method === 'POST') {
            active = 'test';
            return Promise.resolve(worldsResponse(twoWorlds('test')));
          }
          if (url.endsWith('/worlds')) return Promise.resolve(worldsResponse(twoWorlds(active)));
          const ok = (data: unknown) => ({
            ok: true,
            json: () => Promise.resolve({ status: 'ok', data }),
          });
          if (url.endsWith('/server/status'))
            return Promise.resolve(ok({ state: 'installed', version: '1.22.7' }));
          if (url.endsWith('/config/game'))
            return Promise.resolve(
              ok({
                settings: [{ key: 'ServerName', value: serverName(), type: 'string' }],
                source_file: 'serverconfig.json',
                last_modified: '',
              })
            );
          return Promise.reject(new Error(`unexpected ${url}`));
        })
      );
      const user = userEvent.setup();
      renderPage('admin', <ServerNameProbe />);
      await waitFor(() =>
        expect(screen.getByTestId('probe-server-name')).toHaveTextContent(/^My Server$/)
      );

      await user.click(await screen.findByRole('button', { name: 'Switch to Test world' }));
      await user.click(screen.getByTestId('switch-world-confirm'));

      await waitFor(() =>
        expect(screen.getByTestId('probe-server-name')).toHaveTextContent('My Server - Test world')
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(within(row('test')).getByTestId('world-active')).toBeInTheDocument();
    });
  });

  describe('New world', () => {
    it('opens the dialog, and the new world shows as being created at once', async () => {
      let created = false;
      const creatingWorld = world({ id: 'new', name: 'Spring', state: 'creating' });
      stubApi((_url, init) => {
        if (init?.method === 'POST') {
          created = true;
          return Promise.resolve(
            worldsResponse([...twoWorlds(), creatingWorld], { world_id: 'new' })
          );
        }
        // The next read is slow: the row comes from the create's answer
        return created ? new Promise(() => {}) : Promise.resolve(worldsResponse(twoWorlds()));
      });
      const user = userEvent.setup();
      renderPage('admin');
      await user.click(await screen.findByRole('button', { name: 'New world' }));
      await user.type(screen.getByLabelText('Name'), 'Spring');
      await user.click(screen.getByTestId('new-world-create'));

      const row = await screen.findByTestId('world-row-new');
      expect(within(row).getByRole('status')).toHaveTextContent('Creating…');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(toast.success).toHaveBeenCalledWith('Creating world "Spring"');
    });

    it('opens with an empty form each time', async () => {
      stubApi(twoWorlds());
      const user = userEvent.setup();
      renderPage('admin');
      await user.click(await screen.findByRole('button', { name: 'New world' }));
      await user.type(screen.getByLabelText('Name'), 'Draft');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await user.click(screen.getByRole('button', { name: 'New world' }));
      expect(screen.getByLabelText('Name')).toHaveValue('');
    });

    it('is disabled, with a note, while a world is being created', async () => {
      stubApi([
        ...twoWorlds(),
        world({
          id: 'new',
          state: 'creating',
          source: { startFrom: 'blank', worldId: null, name: null },
        }),
      ]);
      renderPage('admin');
      await screen.findByTestId('world-row-new');
      const button = screen.getByRole('button', { name: 'New world' });
      expect(button).toBeDisabled();
      expect(button).toHaveAccessibleDescription('A world is being created; one at a time.');
      expect(screen.queryByTestId('worlds-copying-active')).not.toBeInTheDocument();
    });

    it('says the game cannot start while the active world is being copied', async () => {
      stubApi([
        ...twoWorlds(),
        world({
          id: 'new',
          state: 'creating',
          source: { startFrom: 'copy', worldId: 'main', name: null },
        }),
      ]);
      renderPage('monitor');
      expect(await screen.findByTestId('worlds-copying-active')).toHaveTextContent(
        'The game server cannot be started until the copy is done.'
      );
    });

    it.each([
      [
        'a mods world of the active one',
        { startFrom: 'mods' as const, worldId: 'main', name: null },
      ],
      ['a copy of another world', { startFrom: 'copy' as const, worldId: 'test', name: null }],
    ])('says nothing about starting for %s', async (_, source) => {
      stubApi([...twoWorlds(), world({ id: 'new', state: 'creating', source })]);
      renderPage('admin');
      await screen.findByTestId('world-row-new');
      expect(screen.queryByTestId('worlds-copying-active')).not.toBeInTheDocument();
    });
  });

  describe('a world being created', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.mocked(toast.success).mockClear();
      vi.mocked(toast.error).mockClear();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function creating(after: World['state'], error: string | null = null) {
      let reads = 0;
      const fetchMock = stubApi(() => {
        reads += 1;
        const state = reads < 3 ? 'creating' : after;
        return Promise.resolve(
          worldsResponse([
            ...twoWorlds(),
            world({ id: 'new', name: 'Spring', state, error: state === 'failed' ? error : null }),
          ])
        );
      });
      return { fetchMock, reads: () => reads };
    }

    it('polls every 2 s until it is ready, and says so once', async () => {
      const { reads } = creating('ready');
      renderPage('admin');
      const row = await screen.findByTestId('world-row-new');
      expect(within(row).getByRole('status')).toHaveTextContent('Creating…');
      expect(within(row).getByRole('status').querySelector('svg')).toHaveClass('animate-spin');
      expect(reads()).toBe(1);

      await act(() => vi.advanceTimersByTimeAsync(WORLDS_CREATING_POLL_INTERVAL));
      expect(reads()).toBe(2);
      await act(() => vi.advanceTimersByTimeAsync(WORLDS_CREATING_POLL_INTERVAL));
      expect(reads()).toBe(3);

      await waitFor(() =>
        expect(
          within(screen.getByTestId('world-row-new')).queryByTestId('world-state')
        ).not.toBeInTheDocument()
      );
      expect(toast.success).toHaveBeenCalledWith('World "Spring" is ready');
      expect(toast.success).toHaveBeenCalledTimes(1);

      // Ready now: back to 15 s, and no second toast
      await act(() => vi.advanceTimersByTimeAsync(WORLDS_CREATING_POLL_INTERVAL * 2));
      expect(reads()).toBe(3);
      await act(() => vi.advanceTimersByTimeAsync(15_000));
      expect(reads()).toBe(4);
      expect(toast.success).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['copy_failed', 'Copying failed. Nothing was left behind; delete this entry and try again.'],
      [
        'no_space',
        'The disk filled up while copying. Free some space, delete this entry and try again.',
      ],
      [
        'source_changed',
        "The source world's mods changed during the copy. Delete this entry and try again.",
      ],
      ['paths_shared', "Its serverconfig.json would have pointed into another world's folder."],
      ['interrupted', 'The manager stopped while the world was being created.'],
    ])('shows a failure (%s) on the row and in one toast', async (code, text) => {
      creating('failed', code);
      renderPage('admin');
      await screen.findByTestId('world-row-new');
      await act(() => vi.advanceTimersByTimeAsync(WORLDS_CREATING_POLL_INTERVAL * 2));

      await waitFor(() =>
        expect(
          within(screen.getByTestId('world-row-new')).getByTestId('world-state')
        ).toHaveTextContent(`Failed: ${text}`)
      );
      expect(toast.error).toHaveBeenCalledWith(`World "Spring" could not be created: ${text}`);
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(toast.error).toHaveBeenCalledTimes(1);
    });

    it('says nothing for a world that was already ready or failed when the page opened', async () => {
      stubApi([...twoWorlds(), world({ id: 'old', state: 'failed', error: 'copy_failed' })]);
      renderPage('admin');
      await screen.findByTestId('world-row-old');
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
    });
  });

  describe('Rename, Make primary and Delete', () => {
    function actionsOf(id: string) {
      return within(row(id))
        .queryAllByRole('button')
        .map((button) => button.textContent);
    }

    it('gives each kind of row its actions', async () => {
      stubApi(
        ALL_KINDS.map((w) => (w.state === 'creating' ? { ...w, state: 'ready' as const } : w))
      );
      renderPage('admin');
      await screen.findByTestId('world-row-main');
      // The primary (not active): no Make primary, no Delete
      expect(actionsOf('main')).toEqual(['Switch', 'Rename', 'Reset']);
      // The active world: no Switch, no Delete
      expect(actionsOf('mods')).toEqual(['Rename', 'Make primary', 'Reset']);
      // A ready world: everything
      expect(actionsOf('blank')).toEqual(['Switch', 'Rename', 'Make primary', 'Reset', 'Delete']);
      // A failed world: rename or delete it (nothing to reset)
      expect(actionsOf('broken')).toEqual(['Rename', 'Delete']);
    });

    // Story 32.5 (Epic 32 ADR-5 decision 2)
    it('offers Reset on the primary and the active world, and opens its dialog', async () => {
      const user = userEvent.setup();
      stubApi(twoWorlds('test'));
      renderPage('admin');
      await screen.findByTestId('world-row-main');
      expect(within(row('main')).getByRole('button', { name: 'Reset Main world' })).toBeEnabled();
      await user.click(within(row('test')).getByRole('button', { name: 'Reset Test world' }));
      expect(await screen.findByRole('dialog')).toHaveTextContent('Reset Test world?');
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('shows Reset disabled while the role loads', async () => {
      stubApi(twoWorlds());
      renderPage(null);
      await screen.findByTestId('world-row-main');
      expect(within(row('main')).getByTestId('world-reset')).toBeDisabled();
    });

    it('gives a world being created no action', async () => {
      stubApi(ALL_KINDS);
      renderPage('admin');
      await screen.findByTestId('world-row-copy');
      expect(actionsOf('copy')).toEqual([]);
    });

    it('never offers Delete for the primary or the active world', async () => {
      stubApi(twoWorlds('main'));
      renderPage('admin');
      await screen.findByTestId('world-row-main');
      expect(within(row('main')).queryByTestId('world-delete')).not.toBeInTheDocument();
      expect(within(row('test')).getByTestId('world-delete')).toBeInTheDocument();
    });

    it('never offers Delete for an active world that is not primary', async () => {
      stubApi(twoWorlds('test'));
      renderPage('admin');
      await screen.findByTestId('world-row-test');
      expect(within(row('test')).getByTestId('world-rename')).toBeInTheDocument();
      expect(within(row('test')).queryByTestId('world-delete')).not.toBeInTheDocument();
      expect(within(row('main')).queryByTestId('world-delete')).not.toBeInTheDocument();
    });

    it('gives every action a 44px target', async () => {
      stubApi(twoWorlds('main'));
      renderPage('admin');
      await screen.findByTestId('world-row-test');
      for (const button of within(row('test')).getAllByRole('button')) {
        expect(button).toHaveClass('min-h-11');
      }
    });

    it('opens Rename for the row', async () => {
      stubApi(twoWorlds());
      const user = userEvent.setup();
      renderPage('admin');
      await user.click(await screen.findByRole('button', { name: 'Rename Test world' }));
      expect(screen.getByLabelText('Name')).toHaveValue('Test world');
    });

    it('asks before making a world primary, then sends primary: true', async () => {
      const requests: { url: string; body: unknown }[] = [];
      let worlds = twoWorlds();
      stubApi((url, init) => {
        if (init?.method === 'PATCH') {
          requests.push({ url, body: JSON.parse(String(init.body)) });
          worlds = worlds.map((w) => ({ ...w, primary: w.id === 'test' }));
        }
        return Promise.resolve(worldsResponse(worlds));
      });
      const user = userEvent.setup();
      renderPage('admin');
      await user.click(await screen.findByRole('button', { name: 'Make Test world primary' }));

      const dialog = screen.getByTestId('world-primary-confirm');
      expect(within(dialog).getByRole('heading')).toHaveTextContent(
        'Make Test world the primary world?'
      );
      expect(dialog).toHaveTextContent(
        'New blank and mods worlds take their settings from the primary world, it cannot be deleted, and the header warns while another world is active. Main world stops being primary.'
      );
      await user.click(within(dialog).getByRole('button', { name: 'Make primary' }));

      await waitFor(() => expect(requests).toHaveLength(1));
      expect(requests[0]).toEqual({ url: '/api/v1alpha1/worlds/test', body: { primary: true } });
      await waitFor(() =>
        expect(within(row('test')).getByTestId('world-primary')).toBeInTheDocument()
      );
      expect(toast.success).toHaveBeenCalledWith('Test world is now the primary world');
    });

    it('sends nothing when Make primary is cancelled', async () => {
      const fetchMock = stubApi(twoWorlds());
      const user = userEvent.setup();
      renderPage('admin');
      await user.click(await screen.findByRole('button', { name: 'Make Test world primary' }));
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(
        fetchMock.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method)
      ).toBe(false);
    });

    it('shows a refused Make primary next to the list', async () => {
      stubApi((_url, init) =>
        Promise.resolve(
          init?.method === 'PATCH'
            ? refusal(
                409,
                'WORLD_BUSY',
                'A world that is being created or failed cannot be primary'
              )
            : worldsResponse(twoWorlds())
        )
      );
      const user = userEvent.setup();
      renderPage('admin');
      await user.click(await screen.findByRole('button', { name: 'Make Test world primary' }));
      await user.click(screen.getByRole('button', { name: 'Make primary' }));

      expect(await screen.findByTestId('worlds-primary-error')).toHaveTextContent(
        'Could not make Test world the primary world: A world that is being created or failed cannot be primary'
      );
      expect(screen.getByTestId('worlds-primary-error')).toHaveAttribute('role', 'alert');
    });

    it('removes the row after a delete', async () => {
      let deleted = false;
      stubApi((_url, init) => {
        if (init?.method === 'DELETE') deleted = true;
        return Promise.resolve(worldsResponse(deleted ? twoWorlds().slice(0, 1) : twoWorlds()));
      });
      const user = userEvent.setup();
      renderPage('admin');
      await user.click(await screen.findByRole('button', { name: 'Delete Test world' }));
      await user.type(screen.getByLabelText('Type Test world to confirm'), 'Test world');
      await user.click(screen.getByTestId('delete-world-submit'));

      await waitFor(() => expect(screen.queryByTestId('world-row-test')).not.toBeInTheDocument());
      expect(screen.getByTestId('world-row-main')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
