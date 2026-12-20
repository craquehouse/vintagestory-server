/**
 * ImportModpackDialog tests (Story 34.6, Epic 34 ADR-5 decisions 3 and 5).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ImportModpackDialog } from './ImportModpackDialog';
import { seedRole } from '../../../tests/role';
import {
  IMPORTED,
  PACK,
  STOPPED,
  activePreview,
  ok,
  packFile,
  refused,
} from '../../../tests/modpack';

type User = ReturnType<typeof userEvent.setup>;

interface Stub {
  preview?: () => unknown;
  importAnswer?: () => unknown;
}

function stubApi({
  preview = () => ok(activePreview()),
  importAnswer = () => ok(IMPORTED),
}: Stub = {}) {
  const previews: { url: string; body: unknown }[] = [];
  const imports: unknown[] = [];
  const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.includes('/mods/modpack/preview')) {
      previews.push({ url, body: init?.body });
      return preview();
    }
    if (url.includes('/mods/modpack/import')) {
      imports.push(JSON.parse(String(init?.body)));
      return importAnswer();
    }
    return ok({});
  });
  vi.stubGlobal('fetch', fetchMock);
  return { previews, imports };
}

function renderDialog(role: 'admin' | 'monitor' = 'admin') {
  const queryClient = seedRole(
    new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }),
    role
  );
  render(
    <QueryClientProvider client={queryClient}>
      <ImportModpackDialog open onOpenChange={vi.fn()} />
    </QueryClientProvider>
  );
  return { queryClient };
}

async function pick(user: User, file: File = packFile()) {
  await user.upload(screen.getByLabelText('Modpack file'), file);
}

const checkbox = (name: string) => screen.getByRole('checkbox', { name });

describe('ImportModpackDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('the preview', () => {
    it('sends the picked file against the active world', async () => {
      const { previews } = stubApi();
      const user = userEvent.setup();
      renderDialog();
      const file = packFile();
      await pick(user, file);
      await screen.findByTestId('modpack-preview');
      expect(previews).toHaveLength(1);
      expect(previews[0].url).toContain('/mods/modpack/preview?against=active');
      expect(previews[0].body).toBe(file);
      expect(screen.getByTestId('modpack-file-name')).toHaveTextContent('friends.json');
      expect(screen.getByTestId('modpack-summary')).toHaveTextContent(
        'Friends: 6 mods, 2 settings files, 1 bookmark, for game version 1.21.6.'
      );
    });

    it('groups the mods with the preview’s starting choice', async () => {
      stubApi();
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      await screen.findByTestId('modpack-preview');

      const group = (kind: string) => screen.getByTestId(`modpack-group-${kind}`);
      expect(within(group('added')).getByText('To add (1)')).toBeInTheDocument();
      expect(within(group('version')).getByTestId('modpack-mod-change')).toHaveTextContent(
        '1.2.0 → 1.1.0 (downgrade)'
      );
      expect(within(group('enabled')).getByTestId('modpack-mod-change')).toHaveTextContent(
        'Enable 3.0.0'
      );
      expect(within(group('removed')).getByText('Not in the pack (1)')).toBeInTheDocument();
      expect(within(group('substitute')).getByTestId('modpack-mod-substitute')).toHaveTextContent(
        '0.5.0 is not published; 0.6.4 (compatible) is offered instead.'
      );
      expect(within(group('blocked')).getByTestId('modpack-mod-blocked')).toHaveTextContent(
        "No mod 'zeta' on the mod database"
      );
      expect(screen.getByTestId('modpack-same')).toHaveTextContent(
        'Already as the pack lists it: eta.'
      );

      expect(checkbox('Alpha (alpha)')).toBeChecked();
      expect(checkbox('Gamma (gamma)')).toBeChecked();
      expect(checkbox('Delta (delta)')).toBeChecked();
      expect(checkbox('Epsilon (epsilon)')).toBeChecked();
      expect(checkbox('Beta (beta)')).not.toBeChecked();
      // What cannot be chosen has no checkbox
      expect(screen.queryByRole('checkbox', { name: 'Zeta (zeta)' })).not.toBeInTheDocument();
      expect(checkbox('alpha/config.json')).not.toBeChecked();
      expect(checkbox('new.json')).not.toBeChecked();
      expect(screen.getByTestId('modpack-import-submit')).toHaveTextContent('Import 4 changes');
    });

    it('warns of another game version and reports what RiftLauncher drops', async () => {
      stubApi();
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      expect(await screen.findByTestId('modpack-game-version')).toHaveTextContent(
        'The pack is for game version 1.21.6, older than this server’s 1.22.7.'
      );
      const dropped = screen.getByTestId('modpack-dropped');
      expect(dropped).toHaveTextContent(
        '1 bookmark dropped, as RiftLauncher drops them: Row 1: the port is not 1 to 65535.'
      );
      expect(dropped).toHaveTextContent(
        'The pack lists Alpha again (version 9.9.9); its first entry is used.'
      );
      expect(screen.getByTestId('modpack-group-servers')).toHaveTextContent(
        'Home play.example.org:42420'
      );
    });

    it('reports a dropped settings block, and no warning for the same game version', async () => {
      stubApi({
        preview: () =>
          ok(
            activePreview({
              game_version: { pack: '1.22.7', installed: '1.22.7', comparison: 'same' },
              settings: [],
              dropped: {
                servers_ignored: true,
                dropped_servers: [],
                dropped_server_count: 0,
                servers_past_limit: 2,
                settings_refused: {
                  reason: 'bad-key',
                  key: '../x.json',
                  message: "Key '../x.json' is not a safe path.",
                },
              },
            })
          ),
      });
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      const dropped = await screen.findByTestId('modpack-dropped');
      expect(dropped).toHaveTextContent(
        "The pack’s settings files were dropped, as RiftLauncher drops them: Key '../x.json' is not a safe path."
      );
      expect(dropped).toHaveTextContent('The pack’s bookmarks are not a list');
      expect(dropped).toHaveTextContent('2 bookmarks past the first 50 not read');
      expect(screen.queryByTestId('modpack-game-version')).not.toBeInTheDocument();
      expect(screen.queryByTestId('modpack-group-settings')).not.toBeInTheDocument();
    });

    it('shows a settings file’s changes against the file on disk', async () => {
      stubApi();
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      const row = await screen.findByTestId('modpack-setting-alpha/config.json');
      expect(within(row).getByTestId('modpack-setting-status')).toHaveTextContent(
        'Differs from the file on disk (20 B → 22 B)'
      );
      expect(within(row).queryByTestId('modpack-setting-diff')).not.toBeInTheDocument();
      await user.click(within(row).getByRole('button', { name: 'Show changes' }));
      const diff = within(row).getByTestId('modpack-setting-diff');
      expect(diff).toHaveTextContent('Removed: "b": 2');
      expect(diff).toHaveTextContent('Added: "b": 3');
      await user.click(within(row).getByRole('button', { name: 'Hide changes' }));
      expect(within(row).queryByTestId('modpack-setting-diff')).not.toBeInTheDocument();

      const created = screen.getByTestId('modpack-setting-new.json');
      expect(within(created).getByTestId('modpack-setting-status')).toHaveTextContent(
        'New file, 11 B'
      );
      await user.click(within(created).getByRole('button', { name: 'Show changes' }));
      expect(within(created).getByTestId('modpack-setting-diff')).toHaveTextContent(
        'Added: {"x": true}'
      );
    });

    it.each([
      ['too-large', 'The file on disk is too large to show its changes.'],
      ['not-utf8', 'The file on disk is not UTF-8 text, so its changes cannot be shown.'],
    ])('says why there is no diff: %s', async (omitted, text) => {
      const preview = activePreview();
      preview.settings[0].disk = {
        sha256: 'c',
        size: 9,
        text: null,
        text_omitted: omitted,
      };
      stubApi({ preview: () => ok(preview) });
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      const row = await screen.findByTestId('modpack-setting-alpha/config.json');
      expect(within(row).getByTestId('modpack-setting-omitted')).toHaveTextContent(text);
      expect(within(row).queryByRole('button', { name: 'Show changes' })).not.toBeInTheDocument();
    });

    it('cannot choose a blocked settings file or one whose digest does not match', async () => {
      const preview = activePreview();
      preview.settings = [
        {
          ...preview.settings[0],
          status: 'blocked',
          disk: null,
          choosable: false,
          blocked_reason: 'A symlink is on the way.',
        },
        { ...preview.settings[1], digest_matches: false, choosable: false },
      ];
      stubApi({ preview: () => ok(preview) });
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      await screen.findByTestId('modpack-preview');
      expect(checkbox('alpha/config.json')).toBeDisabled();
      expect(checkbox('new.json')).toBeDisabled();
      const blocked = screen.getAllByTestId('modpack-setting-blocked');
      expect(blocked[0]).toHaveTextContent('A symlink is on the way.');
      expect(blocked[1]).toHaveTextContent(
        'Its sha256 does not match its text, so it cannot be imported.'
      );
    });
  });

  describe('a refused file', () => {
    it('says a file that is not JSON is not a modpack, and previews nothing', async () => {
      const { previews } = stubApi();
      const user = userEvent.setup();
      renderDialog();
      await pick(user, new File(['not json'], 'notes.json'));
      expect(await screen.findByTestId('modpack-file-error')).toHaveTextContent(
        'notes.json is not a JSON file, so it is not a RiftLauncher modpack.'
      );
      expect(previews).toHaveLength(0);
    });

    it('gives the reason and the field RiftLauncher would refuse it for', async () => {
      stubApi({
        preview: () =>
          refused(422, {
            code: 'MODPACK_INVALID',
            message: 'The version is missing.',
            field: 'mods[0].version',
          }),
      });
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      expect(await screen.findByTestId('modpack-preview-error')).toHaveTextContent(
        'RiftLauncher would refuse this file: The version is missing. (mods[0].version)'
      );
      expect(screen.queryByTestId('modpack-import-submit')).not.toBeInTheDocument();
    });

    it('says a pack is too large', async () => {
      stubApi({
        preview: () =>
          refused(422, {
            code: 'MODPACK_TOO_LARGE',
            message: 'A modpack lists at most 2000 mods.',
          }),
      });
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      expect(await screen.findByTestId('modpack-preview-error')).toHaveTextContent(
        'This file is too large for a modpack: A modpack lists at most 2000 mods.'
      );
    });

    it('starts again with the next file picked', async () => {
      const { previews } = stubApi();
      const user = userEvent.setup();
      renderDialog();
      await pick(user, new File(['[]'], 'list.json'));
      expect(await screen.findByTestId('modpack-file-error')).toBeInTheDocument();
      await pick(user);
      await screen.findByTestId('modpack-preview');
      expect(screen.queryByTestId('modpack-file-error')).not.toBeInTheDocument();
      expect(previews).toHaveLength(1);
    });
  });

  describe('the import', () => {
    it('sends the pack as it is, the fingerprint and the checked rows', async () => {
      const { imports } = stubApi();
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      await screen.findByTestId('modpack-preview');
      await user.click(checkbox('Beta (beta)'));
      await user.click(checkbox('Delta (delta)'));
      await user.click(checkbox('alpha/config.json'));
      expect(screen.getByTestId('modpack-import-submit')).toHaveTextContent('Import 5 changes');
      await user.click(screen.getByTestId('modpack-import-submit'));

      await screen.findByTestId('modpack-import-result');
      expect(imports).toEqual([
        {
          pack: PACK,
          fingerprint: 'fp-1',
          mods: [
            { modid: 'alpha' },
            { modid: 'beta' },
            { modid: 'epsilon', version: '0.6.4' },
            { modid: 'gamma' },
          ],
          settings: ['alpha/config.json'],
        },
      ]);
    });

    it('checks and clears a whole group', async () => {
      stubApi();
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      await screen.findByTestId('modpack-preview');
      await user.click(checkbox('All: Not in the pack'));
      expect(checkbox('Beta (beta)')).toBeChecked();
      await user.click(checkbox('All: To add'));
      expect(checkbox('Alpha (alpha)')).not.toBeChecked();
    });

    it('shows what it did: changes, settings, the backup folder, dependencies and the restart', async () => {
      stubApi();
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      await screen.findByTestId('modpack-preview');
      await user.click(screen.getByTestId('modpack-import-submit'));

      const result = await screen.findByTestId('modpack-import-result');
      expect(result).toHaveAttribute('role', 'status');
      expect(result).toHaveTextContent('Changed 5 mods:');
      const done = within(result).getByTestId('modpack-import-done');
      expect(done).toHaveTextContent('alpha added 1.0.0');
      expect(done).toHaveTextContent('beta deleted');
      expect(done).toHaveTextContent('delta enabled');
      expect(done).toHaveTextContent('gamma changed to 1.1.0');
      expect(within(result).getByTestId('modpack-import-settings')).toHaveTextContent(
        'Wrote 1 settings file: alpha/config.json.'
      );
      expect(within(result).getByTestId('modpack-import-backup')).toHaveTextContent(
        'The files it overwrote were copied first to ModConfig/.modpack-backup-20261220T220230Z.'
      );
      const dependencies = within(result).getByTestId('modpack-import-dependencies');
      expect(dependencies).toHaveTextContent('alpha needs alphalib 1.0.0, which is not installed.');
      expect(dependencies).toHaveTextContent('gamma needs helper, which is disabled.');
      expect(within(result).getByTestId('modpack-import-restart')).toHaveTextContent(
        'A server restart is required'
      );
    });

    it('shows where it stopped and what it did not try', async () => {
      stubApi({ importAnswer: () => ok(STOPPED) });
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      await screen.findByTestId('modpack-preview');
      await user.click(screen.getByTestId('modpack-import-submit'));

      const result = await screen.findByTestId('modpack-import-result');
      expect(result).toHaveAttribute('role', 'alert');
      expect(within(result).getByTestId('modpack-import-failed')).toHaveTextContent(
        'The import stopped at delta: delta is no longer installed'
      );
      expect(within(result).getByTestId('modpack-import-not-tried')).toHaveTextContent(
        'gamma changed to 1.1.0'
      );
      expect(within(result).getByTestId('modpack-import-settings')).toHaveTextContent(
        'Settings files not written: alpha/config.json.'
      );
      expect(within(result).queryByTestId('modpack-import-restart')).not.toBeInTheDocument();
    });

    it('says the list changed and previews again on MODS_CHANGED', async () => {
      let previewed = 0;
      const { previews, imports } = stubApi({
        preview: () => {
          previewed += 1;
          return ok(activePreview({ fingerprint: `fp-${previewed}` }));
        },
        importAnswer: () => refused(409, { code: 'MODS_CHANGED', message: 'The mods changed.' }),
      });
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      await screen.findByTestId('modpack-preview');
      await user.click(checkbox('Alpha (alpha)'));
      await user.click(screen.getByTestId('modpack-import-submit'));

      expect(await screen.findByTestId('modpack-import-changed')).toBeInTheDocument();
      await waitFor(() => expect(previews).toHaveLength(2));
      await waitFor(() =>
        expect(screen.getByTestId('modpack-import-changed')).toHaveTextContent(
          'It was previewed again: check the changes and import again.'
        )
      );
      // The new answer starts from its own choice again
      expect(checkbox('Alpha (alpha)')).toBeChecked();
      expect(imports).toHaveLength(1);
      await user.click(screen.getByTestId('modpack-import-submit'));
      await waitFor(() => expect(imports).toHaveLength(2));
      expect((imports[1] as { fingerprint: string }).fingerprint).toBe('fp-2');
    });

    it('shows another refusal and changes nothing', async () => {
      stubApi({
        importAnswer: () =>
          refused(409, { code: 'MODS_BUSY', message: 'Another mod operation is running.' }),
      });
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      await screen.findByTestId('modpack-preview');
      await user.click(screen.getByTestId('modpack-import-submit'));
      expect(await screen.findByTestId('modpack-import-error')).toHaveTextContent(
        'Another mod operation is running.'
      );
      expect(screen.queryByTestId('modpack-import-result')).not.toBeInTheDocument();
    });

    it('cannot import nothing', async () => {
      stubApi();
      const user = userEvent.setup();
      renderDialog();
      await pick(user);
      await screen.findByTestId('modpack-preview');
      for (const group of ['To add', 'Other version', 'To enable', 'Other release offered']) {
        await user.click(checkbox(`All: ${group}`));
      }
      expect(screen.getByTestId('modpack-import-submit')).toHaveTextContent('Import 0 changes');
      expect(screen.getByTestId('modpack-import-submit')).toBeDisabled();
    });
  });

  describe('a Monitor key', () => {
    it('sees the preview and cannot import', async () => {
      const preview = activePreview();
      preview.settings[0].disk = {
        sha256: 'c',
        size: 20,
        text: null,
        text_omitted: 'monitor',
      };
      stubApi({ preview: () => ok(preview) });
      const user = userEvent.setup();
      renderDialog('monitor');
      expect(screen.getByRole('heading', { name: 'Preview a modpack' })).toBeInTheDocument();
      await pick(user);
      await screen.findByTestId('modpack-preview');
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      expect(screen.getByTestId('modpack-group-added')).toHaveTextContent('Alpha');
      expect(screen.queryByTestId('modpack-import-submit')).not.toBeInTheDocument();
      expect(screen.getByTestId('modpack-import-monitor-note')).toHaveTextContent(
        'Only an Admin can import a modpack.'
      );
      expect(screen.getByTestId('modpack-setting-omitted')).toHaveTextContent(
        'Only an Admin key sees the text of the file on disk'
      );
    });
  });
});
