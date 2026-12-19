/**
 * CopyModsDialog tests (Story 32.6, Epic 32 ADR-5 decisions 3 and 6).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

import { CopyModsDialog } from './CopyModsDialog';
import { seedRole } from '../../../tests/role';
import { refusal, twoWorlds, world, worldsResponse } from '../../../tests/worlds';

type User = ReturnType<typeof userEvent.setup>;

const side = (version: string, enabled = true, filename = `x-${version}.zip`) => ({
  filename,
  version,
  enabled,
  source: 'moddb',
  source_url: null,
  asset_id: 0,
});

/** A comparison as the API sends it: one difference of each kind. */
const COMPARISON = {
  from: 'test',
  active: 'main',
  differences: [
    { slug: 'alpha', name: 'Alpha', change: 'added', from_mod: side('1.0.0'), active_mod: null },
    { slug: 'beta', name: 'Beta', change: 'removed', from_mod: null, active_mod: side('2.0.0') },
    {
      slug: 'gamma',
      name: 'Gamma',
      change: 'version',
      from_mod: side('1.2.0'),
      active_mod: side('1.1.0'),
    },
    {
      slug: 'delta',
      name: 'Delta',
      change: 'enabled',
      from_mod: side('3.0.0', false),
      active_mod: side('3.0.0'),
    },
  ],
  fingerprint: 'fp-1',
  has_mod_config: true,
};

const ok = (data: unknown) => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve({ status: 'ok', data }),
});

interface Stub {
  compare?: () => unknown;
}

/** Answers the worlds list (main active, test ready, new being created) and the compare. */
function stubApi({ compare = () => ok(COMPARISON) }: Stub = {}) {
  const compares: string[] = [];
  globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
    if (url.includes('/worlds')) {
      return worldsResponse([
        ...twoWorlds(),
        world({ id: 'new', name: 'New world', state: 'creating' }),
      ]);
    }
    if (url.includes('/mods/compare')) {
      compares.push(new URL(url).searchParams.get('from') ?? '');
      return compare();
    }
    return ok({});
  });
  return { compares };
}

function renderDialog(role: 'admin' | 'monitor' = 'admin') {
  const queryClient = seedRole(
    new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }),
    role
  );
  const onOpenChange = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <CopyModsDialog open onOpenChange={onOpenChange} />
    </QueryClientProvider>
  );
  return { queryClient, onOpenChange };
}

/** Opens the world select from the keyboard: under jsdom a click does not open one. */
async function pickWorld(user: User, id: string) {
  screen.getByRole('combobox', { name: 'World' }).focus();
  await user.keyboard('{Enter}');
  await user.click(await screen.findByTestId(`copy-mods-world-${id}`));
}

describe('CopyModsDialog', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('the world', () => {
    it('offers the other worlds, not the active one, and not a world being created', async () => {
      stubApi();
      const user = userEvent.setup();
      renderDialog();
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());

      screen.getByRole('combobox', { name: 'World' }).focus();
      await user.keyboard('{Enter}');
      expect(await screen.findByTestId('copy-mods-world-test')).toHaveTextContent('Test world');
      expect(screen.queryByTestId('copy-mods-world-main')).not.toBeInTheDocument();
      const creating = screen.getByTestId('copy-mods-world-new');
      expect(creating).toHaveTextContent('New world (being created)');
      expect(creating).toHaveAttribute('aria-disabled', 'true');
    });

    it('compares nothing before a world is picked', async () => {
      const { compares } = stubApi();
      renderDialog();
      await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
      expect(compares).toEqual([]);
      expect(screen.queryByTestId('copy-mods-differences')).not.toBeInTheDocument();
    });
  });

  describe('the comparison', () => {
    it('shows the differences grouped, in the order added, removed, other version, enabled', async () => {
      const { compares } = stubApi();
      const user = userEvent.setup();
      renderDialog();
      await pickWorld(user, 'test');

      const list = await screen.findByTestId('copy-mods-differences');
      expect(compares).toEqual(['test']);
      const headings = within(list)
        .getAllByRole('heading')
        .map((h) => h.textContent);
      expect(headings).toEqual([
        'Added (1)',
        'Removed (1)',
        'Other version (1)',
        'Enabled or disabled (1)',
      ]);
      expect(
        within(screen.getByTestId('copy-mods-group-added')).getByText(/Only in Test world/)
      ).toBeInTheDocument();

      const sides = (slug: string) =>
        within(screen.getByTestId(`mod-difference-${slug}`)).getByTestId('mod-difference-sides');
      expect(screen.getByTestId('mod-difference-alpha')).toHaveTextContent('Alpha');
      expect(screen.getByTestId('mod-difference-alpha')).toHaveTextContent('alpha');
      expect(sides('alpha')).toHaveTextContent('not installed → 1.0.0');
      expect(sides('beta')).toHaveTextContent('2.0.0 → not installed');
      expect(sides('gamma')).toHaveTextContent('1.1.0 → 1.2.0');
      expect(sides('delta')).toHaveTextContent('enabled → disabled');
    });

    it('marks a disabled copy in the other groups', async () => {
      stubApi({
        compare: () =>
          ok({
            ...COMPARISON,
            differences: [
              {
                slug: 'alpha',
                name: 'Alpha',
                change: 'added',
                from_mod: side('1.0.0', false),
                active_mod: null,
              },
            ],
          }),
      });
      const user = userEvent.setup();
      renderDialog();
      await pickWorld(user, 'test');
      expect(await screen.findByTestId('mod-difference-sides')).toHaveTextContent(
        'not installed → 1.0.0 (disabled)'
      );
    });

    it('says when there are no differences', async () => {
      stubApi({ compare: () => ok({ ...COMPARISON, differences: [] }) });
      const user = userEvent.setup();
      renderDialog();
      await pickWorld(user, 'test');
      expect(await screen.findByTestId('copy-mods-none')).toHaveTextContent('No differences');
    });

    it("shows a refusal's message", async () => {
      stubApi({
        compare: () =>
          refusal(
            409,
            'MODS_SOURCE_UNREADABLE',
            "World 'test' has a mods.json that cannot be read"
          ),
      });
      const user = userEvent.setup();
      renderDialog();
      await pickWorld(user, 'test');
      expect(await screen.findByTestId('copy-mods-error')).toHaveTextContent(
        "World 'test' has a mods.json that cannot be read"
      );
    });
  });

  describe('the role', () => {
    it('is titled for copying for an Admin', async () => {
      stubApi();
      renderDialog('admin');
      expect(
        screen.getByRole('heading', { name: 'Copy mods from another world' })
      ).toBeInTheDocument();
    });

    it('is titled for comparing for a Monitor, who sees the comparison', async () => {
      stubApi();
      const user = userEvent.setup();
      renderDialog('monitor');
      expect(
        screen.getByRole('heading', { name: 'Compare mods with another world' })
      ).toBeInTheDocument();
      await pickWorld(user, 'test');
      expect(await screen.findByTestId('copy-mods-differences')).toBeInTheDocument();
    });
  });
});
