/**
 * CopyModsDialog tests (Story 32.6, Epic 32 ADR-5 decisions 3 and 6).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));

import { toast } from 'sonner';
import { CopyModsDialog } from './CopyModsDialog';
import { seedRole } from '../../../tests/role';
import { refusal, twoWorlds, world, worldsResponse } from '../../../tests/worlds';
import { queryKeys } from '@/api/query-keys';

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

/** A copy that made every change it was asked for, with the game stopped. */
const DONE = {
  copied: [
    { slug: 'alpha', change: 'added' },
    { slug: 'gamma', change: 'version' },
  ],
  failed: null,
  mod_config_files: 0,
  pending_restart: false,
};

const ok = (data: unknown) => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve({ status: 'ok', data }),
});

interface Stub {
  compare?: () => unknown;
  copy?: () => unknown;
  /** Which world is active, read at each fetch of the worlds list. */
  active?: () => 'main' | 'test';
}

/** A promise the test resolves: holds an answer back until the test lets it go. */
function gate<T>(): { promise: Promise<T>; open: (value: T) => void } {
  let open: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/**
 * Answers the worlds list (main active, test ready, new being created, old failed) and the
 * compare.
 */
function stubApi({
  compare = () => ok(COMPARISON),
  copy = () => ok(DONE),
  active = () => 'main',
}: Stub = {}) {
  const compares: string[] = [];
  const copies: unknown[] = [];
  const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.includes('/mods/copy-from') && init?.method === 'POST') {
      copies.push(JSON.parse(String(init.body)));
      return copy();
    }
    if (url.includes('/worlds')) {
      return worldsResponse([
        ...twoWorlds(active()),
        world({ id: 'new', name: 'New world', state: 'creating' }),
        world({ id: 'old', name: 'Old world', state: 'failed' }),
      ]);
    }
    if (url.includes('/mods/compare')) {
      compares.push(new URL(url).searchParams.get('from') ?? '');
      return compare();
    }
    return ok({});
  });
  vi.stubGlobal('fetch', fetchMock);
  return { compares, copies };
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
  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('the world', () => {
    it('offers the other worlds, not the active one, and not a world being created or failed', async () => {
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
      const failed = screen.getByTestId('copy-mods-world-old');
      expect(failed).toHaveTextContent('Old world (failed)');
      expect(failed).toHaveAttribute('aria-disabled', 'true');
    });

    it('starts again when another world becomes active while it is open', async () => {
      let active: 'main' | 'test' = 'main';
      stubApi({ active: () => active });
      const user = userEvent.setup();
      const { queryClient } = renderDialog();
      await pickWorld(user, 'test');
      await screen.findByTestId('copy-mods-differences');
      await user.click(screen.getByTestId('copy-mods-submit'));
      expect(await screen.findByTestId('copy-mods-result')).toBeInTheDocument();

      active = 'test';
      await act(() => queryClient.invalidateQueries({ queryKey: queryKeys.worlds.all }));

      await waitFor(() => expect(screen.queryByTestId('copy-mods-result')).not.toBeInTheDocument());
      expect(screen.queryByTestId('copy-mods-differences')).not.toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'World' })).toHaveTextContent('Pick a world');
      expect(screen.getByTestId('copy-mods-restarted')).toHaveTextContent(
        'Another world became active'
      );
    });

    it('lets a running copy finish before it starts again for another active world', async () => {
      let active: 'main' | 'test' = 'main';
      const answer = gate<unknown>();
      stubApi({ active: () => active, copy: () => answer.promise });
      const user = userEvent.setup();
      const { queryClient } = renderDialog();
      await pickWorld(user, 'test');
      await screen.findByTestId('copy-mods-differences');
      await user.click(screen.getByTestId('copy-mods-submit'));
      await waitFor(() => expect(screen.getByTestId('copy-mods-submit')).toBeDisabled());

      active = 'test';
      await act(() => queryClient.invalidateQueries({ queryKey: queryKeys.worlds.all }));
      await waitFor(() =>
        expect(
          queryClient.getQueryData<{ data: { active: string } }>(queryKeys.worlds.all)?.data.active
        ).toBe('test')
      );

      // Still the same dialog while the copy runs
      expect(screen.getByTestId('copy-mods-differences')).toBeInTheDocument();
      expect(screen.queryByTestId('copy-mods-restarted')).not.toBeInTheDocument();

      answer.open(ok(DONE));

      expect(await screen.findByTestId('copy-mods-restarted')).toHaveTextContent(
        'Any copy that was running has finished'
      );
      expect(screen.getByRole('combobox', { name: 'World' })).toHaveTextContent('Pick a world');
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

  describe('choosing and copying (an Admin)', () => {
    const checkbox = (name: RegExp | string) => screen.getByRole('checkbox', { name });
    const submit = () => screen.getByTestId('copy-mods-submit');

    async function openComparison(user: User, stub: Stub = {}) {
      const api = stubApi(stub);
      const rendered = renderDialog('admin');
      await pickWorld(user, 'test');
      await screen.findByTestId('copy-mods-differences');
      return { ...api, ...rendered };
    }

    it('checks every difference and leaves the mod settings unchecked', async () => {
      const user = userEvent.setup();
      await openComparison(user);
      for (const name of ['Alpha (alpha)', 'Beta (beta)', 'Gamma (gamma)', 'Delta (delta)']) {
        expect(checkbox(name)).toBeChecked();
      }
      expect(screen.getByTestId('copy-mods-config')).not.toBeChecked();
      expect(screen.getByTestId('copy-mods-config')).toBeEnabled();
      expect(submit()).toHaveTextContent('Copy 4 changes');
    });

    it('sends the fingerprint and the checked mods only', async () => {
      const user = userEvent.setup();
      const { copies } = await openComparison(user);
      await user.click(checkbox('Beta (beta)'));
      expect(submit()).toHaveTextContent('Copy 3 changes');
      await user.click(submit());

      await waitFor(() => expect(copies).toHaveLength(1));
      expect(copies[0]).toEqual({
        from: 'test',
        fingerprint: 'fp-1',
        slugs: ['alpha', 'gamma', 'delta'],
        copy_mod_config: false,
      });
    });

    it('sends the mod settings when asked', async () => {
      const user = userEvent.setup();
      const { copies } = await openComparison(user);
      await user.click(screen.getByLabelText('Also copy mod settings (ModConfig)'));
      await user.click(submit());
      await waitFor(() => expect(copies).toHaveLength(1));
      expect(copies[0]).toMatchObject({ copy_mod_config: true });
    });

    it('offers no mod settings when the other world has none', async () => {
      const user = userEvent.setup();
      await openComparison(user, { compare: () => ok({ ...COMPARISON, has_mod_config: false }) });
      expect(screen.getByTestId('copy-mods-config')).toBeDisabled();
      expect(screen.getByText('Test world has no mod settings.')).toBeInTheDocument();
    });

    it('checks or clears a group with its checkbox, mixed when partly checked', async () => {
      const user = userEvent.setup();
      await openComparison(user, {
        compare: () =>
          ok({
            ...COMPARISON,
            differences: [
              COMPARISON.differences[0],
              { ...COMPARISON.differences[0], slug: 'omega', name: 'Omega' },
              COMPARISON.differences[1],
            ],
          }),
      });
      const group = checkbox('All added') as HTMLInputElement;
      expect(group).toBeChecked();
      await user.click(checkbox('Omega (omega)'));
      expect(group.indeterminate).toBe(true);
      expect(group).not.toBeChecked();
      await user.click(group);
      expect(checkbox('Alpha (alpha)')).toBeChecked();
      expect(checkbox('Omega (omega)')).toBeChecked();
      await user.click(group);
      expect(checkbox('Alpha (alpha)')).not.toBeChecked();
      expect(checkbox('Omega (omega)')).not.toBeChecked();
      // Another group is left as it was
      expect(checkbox('Beta (beta)')).toBeChecked();
    });

    it("checks or clears a group from its title, which labels the group's checkbox", async () => {
      const user = userEvent.setup();
      await openComparison(user, {
        compare: () =>
          ok({
            ...COMPARISON,
            differences: [
              COMPARISON.differences[0],
              { ...COMPARISON.differences[0], slug: 'omega', name: 'Omega' },
            ],
          }),
      });
      const title = screen.getByText('Added (2)');
      expect(title.tagName).toBe('LABEL');
      await user.click(title);
      expect(checkbox('Alpha (alpha)')).not.toBeChecked();
      expect(checkbox('Omega (omega)')).not.toBeChecked();
      // Mixed: the title checks the whole group, as the checkbox does
      await user.click(checkbox('Omega (omega)'));
      expect((checkbox('All added') as HTMLInputElement).indeterminate).toBe(true);
      await user.click(title);
      expect(checkbox('Alpha (alpha)')).toBeChecked();
      expect(checkbox('Omega (omega)')).toBeChecked();
      expect((checkbox('All added') as HTMLInputElement).indeterminate).toBe(false);
    });

    it('cannot change the world or the choice while the copy runs', async () => {
      const user = userEvent.setup();
      const answer = gate<unknown>();
      await openComparison(user, { copy: () => answer.promise });
      await user.click(submit());

      await waitFor(() => expect(submit()).toBeDisabled());
      expect(screen.getByRole('combobox', { name: 'World' })).toBeDisabled();
      expect(checkbox('Alpha (alpha)')).toBeDisabled();
      expect(checkbox('All added')).toBeDisabled();
      expect(screen.getByTestId('copy-mods-config')).toBeDisabled();

      answer.open(ok(DONE));
      expect(await screen.findByTestId('copy-mods-result')).toHaveTextContent('Copied 2 changes.');
      expect(screen.getByRole('combobox', { name: 'World' })).toBeEnabled();
    });

    it('cannot copy with nothing checked', async () => {
      const user = userEvent.setup();
      await openComparison(user);
      for (const name of [
        'All added',
        'All removed',
        'All other version',
        'All enabled or disabled',
      ]) {
        await user.click(checkbox(name));
      }
      expect(submit()).toHaveTextContent('Copy 0 changes');
      expect(submit()).toBeDisabled();
    });

    it('reports what was copied, and the restart when the game runs', async () => {
      const user = userEvent.setup();
      await openComparison(user, {
        copy: () => ok({ ...DONE, mod_config_files: 2, pending_restart: true }),
      });
      await user.click(submit());
      const result = await screen.findByTestId('copy-mods-result');
      expect(result).toHaveTextContent('Copied 2 changes. Copied 2 mod settings files.');
      expect(within(result).getByTestId('copy-mods-copied')).toHaveTextContent('alpha added');
      expect(within(result).getByTestId('copy-mods-copied')).toHaveTextContent(
        'gamma version changed'
      );
      expect(within(result).getByTestId('copy-mods-restart')).toBeInTheDocument();
    });

    it('says nothing about a restart with the game stopped', async () => {
      const user = userEvent.setup();
      await openComparison(user);
      await user.click(submit());
      await screen.findByTestId('copy-mods-result');
      expect(screen.queryByTestId('copy-mods-restart')).not.toBeInTheDocument();
    });

    it('shows a copy that stopped part way: what it made and where it stopped', async () => {
      const user = userEvent.setup();
      await openComparison(user, {
        copy: () =>
          ok({
            copied: [{ slug: 'alpha', change: 'added' }],
            failed: {
              slug: 'beta',
              change: 'removed',
              code: 'MOD_FILE_WRITE_FAILED',
              message: 'Could not remove beta-2.0.0.zip',
            },
            mod_config_files: 0,
            pending_restart: false,
          }),
      });
      await user.click(submit());
      const failed = await screen.findByTestId('copy-mods-failed');
      expect(failed).toHaveAttribute('role', 'alert');
      expect(failed).toHaveTextContent('The copy stopped at beta: Could not remove beta-2.0.0.zip');
      expect(failed).toHaveTextContent('Made before it (1); nothing after it was done');
      expect(within(failed).getByTestId('copy-mods-copied')).toHaveTextContent('alpha added');
      expect(screen.queryByTestId('copy-mods-result')).not.toBeInTheDocument();
    });

    it('shows a failed mod settings copy', async () => {
      const user = userEvent.setup();
      await openComparison(user, {
        copy: () =>
          ok({
            ...DONE,
            failed: {
              slug: null,
              change: null,
              code: 'MOD_FILE_WRITE_FAILED',
              message: 'Could not write ModConfig/a.json',
            },
          }),
      });
      await user.click(submit());
      expect(await screen.findByTestId('copy-mods-failed')).toHaveTextContent(
        'The mods were copied, but copying the mod settings failed: Could not write ModConfig/a.json'
      );
    });

    it('says the lists changed, compares again and checks everything again (MODS_CHANGED)', async () => {
      const user = userEvent.setup();
      let answer = 0;
      const again = gate<unknown>();
      const { compares, copies } = await openComparison(user, {
        compare: () => (answer++ === 0 ? ok(COMPARISON) : again.promise),
        copy: () => refusal(409, 'MODS_CHANGED', 'The mod lists changed since the comparison'),
      });
      await user.click(checkbox('Alpha (alpha)'));
      await user.click(submit());

      const notice = await screen.findByTestId('copy-mods-changed');
      expect(notice).toHaveTextContent(
        'The mod lists changed since the comparison, so nothing was copied. Comparing again…'
      );
      await waitFor(() => expect(compares).toEqual(['test', 'test']));
      // Until the new comparison answers, nothing can be chosen or copied: the old one shows
      expect(screen.getByTestId('copy-mods-loading')).toBeInTheDocument();
      expect(checkbox('Beta (beta)')).toBeDisabled();
      expect(checkbox('All removed')).toBeDisabled();
      expect(submit()).toBeDisabled();

      again.open(
        ok({ ...COMPARISON, fingerprint: 'fp-2', differences: COMPARISON.differences.slice(0, 2) })
      );
      await waitFor(() =>
        expect(screen.queryByTestId('mod-difference-gamma')).not.toBeInTheDocument()
      );
      expect(notice).toHaveTextContent(
        'They were compared again: check the changes and copy again.'
      );
      expect(checkbox('Alpha (alpha)')).toBeChecked();
      expect(checkbox('Beta (beta)')).toBeEnabled();
      expect(submit()).toBeEnabled();
      expect(submit()).toHaveTextContent('Copy 2 changes');

      // The next copy sends the new fingerprint
      await user.click(submit());
      await waitFor(() => expect(copies).toHaveLength(2));
      expect(copies[1]).toMatchObject({ fingerprint: 'fp-2' });
    });

    it('says so when comparing again after MODS_CHANGED fails', async () => {
      const user = userEvent.setup();
      let answer = 0;
      await openComparison(user, {
        compare: () =>
          answer++ === 0 ? ok(COMPARISON) : refusal(409, 'WORLD_BUSY', "World 'test' is not ready"),
        copy: () => refusal(409, 'MODS_CHANGED', 'The mod lists changed since the comparison'),
      });
      await user.click(submit());

      expect(await screen.findByTestId('copy-mods-error')).toHaveTextContent(
        "World 'test' is not ready"
      );
      expect(screen.getByTestId('copy-mods-changed')).toHaveTextContent(
        'The mod lists changed since the comparison, so nothing was copied. Comparing again failed.'
      );
      expect(screen.queryByTestId('copy-mods-differences')).not.toBeInTheDocument();
      expect(screen.queryByTestId('copy-mods-submit')).not.toBeInTheDocument();
    });

    it('says so when comparing again after MODS_CHANGED finds no differences', async () => {
      const user = userEvent.setup();
      let answer = 0;
      await openComparison(user, {
        compare: () =>
          ok(answer++ === 0 ? COMPARISON : { ...COMPARISON, fingerprint: 'fp-2', differences: [] }),
        copy: () => refusal(409, 'MODS_CHANGED', 'The mod lists changed since the comparison'),
      });
      await user.click(submit());

      expect(await screen.findByTestId('copy-mods-none')).toBeInTheDocument();
      expect(screen.getByTestId('copy-mods-changed')).toHaveTextContent(
        'The mod lists changed since the comparison, so nothing was copied. Compared again, the worlds no longer differ.'
      );
      expect(screen.queryByTestId('copy-mods-submit')).not.toBeInTheDocument();
    });

    it('shows another refusal in the dialog, and no toast', async () => {
      const user = userEvent.setup();
      await openComparison(user, {
        copy: () => refusal(409, 'MODS_BUSY', 'Another mod operation is running'),
      });
      await user.click(submit());
      expect(await screen.findByTestId('copy-mods-copy-error')).toHaveTextContent(
        'Another mod operation is running'
      );
      expect(toast.error).not.toHaveBeenCalled();
    });
  });

  describe('a Monitor', () => {
    it('sees the comparison with no checkbox, no mod settings and no Copy', async () => {
      const { copies } = stubApi();
      const user = userEvent.setup();
      renderDialog('monitor');
      await pickWorld(user, 'test');
      await screen.findByTestId('copy-mods-differences');

      expect(screen.getByTestId('mod-difference-alpha')).toHaveTextContent('Alpha');
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      expect(screen.queryByTestId('copy-mods-config')).not.toBeInTheDocument();
      expect(screen.queryByTestId('copy-mods-submit')).not.toBeInTheDocument();
      expect(screen.getByTestId('copy-mods-monitor-note')).toHaveTextContent(
        'Only an Admin can copy mods.'
      );
      expect(copies).toEqual([]);
    });
  });
});
