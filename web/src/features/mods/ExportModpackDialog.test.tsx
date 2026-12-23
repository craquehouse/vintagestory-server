/**
 * ExportModpackDialog tests (Story 34.5, Epic 34 ADR-5 decisions 1, 2 and 5, ADR-2 decision 6).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() },
}));
vi.mock('@/lib/save-file', () => ({ saveFile: vi.fn() }));

import { toast } from 'sonner';
import { saveFile } from '@/lib/save-file';
import { ExportModpackDialog } from './ExportModpackDialog';
import { seedRole } from '../../../tests/role';

/** A preview as the API sends it for `variant`, with `overrides` on top. */
function preview(variant: 'all' | 'server', overrides: Record<string, unknown> = {}) {
  return {
    variant,
    name: variant === 'server' ? 'Craquehouse (Server)' : 'Craquehouse',
    file_name: variant === 'server' ? 'Craquehouse (Server).json' : 'Craquehouse.json',
    game_version: '1.22.7',
    mods: [
      { slug: 'carryon', version: '1.8.0', name: 'Carry On' },
      { slug: 'noname', version: '0.1.0', name: null },
    ],
    left_out: [
      { slug: 'uploaded', version: '1.0.0', name: 'Uploaded Mod', source: 'upload' },
      { slug: 'linked', version: '2.0.0', name: 'Linked Mod', source: 'url' },
      { slug: 'handmade', version: '3.0.0', name: 'handmade', source: 'folder' },
    ],
    client_only:
      variant === 'server'
        ? [{ slug: 'automap', version: '1.0.0', name: 'Auto Map', source: 'moddb' }]
        : [],
    config_files: [],
    config_files_skipped: [],
    config_files_truncated: false,
    can_include_configs: true,
    bookmark: { available: false, host: null, name: null, port: null, reason: 'no host' },
    ...overrides,
  };
}

const ok = (data: unknown) => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve({ status: 'ok', data }),
});

const refusal = (status: number, code: string, message: string) => ({
  ok: false,
  status,
  statusText: 'Refused',
  json: () => Promise.resolve({ detail: { code, message } }),
});

const file = (name: string, leftOut = '0') =>
  new Response('{"name":"x"}', {
    status: 200,
    headers: {
      'Content-Disposition': `attachment; filename="${name}"`,
      'X-Modpack-Left-Out-Count': leftOut,
    },
  });

interface Stub {
  preview?: (variant: 'all' | 'server') => unknown;
  download?: () => unknown;
}

/** The requests `stubApi` recorded. */
type Requests = ReturnType<typeof stubApi>;

/** Answers the preview and the download, recording each request's query. */
function stubApi({
  preview: answerPreview = (variant) => ok(preview(variant)),
  download = () => file('Craquehouse.json'),
}: Stub = {}) {
  const previews: string[] = [];
  const downloads: URLSearchParams[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith('/mods/modpack/preview-export')) {
        const variant = parsed.searchParams.get('variant') as 'all' | 'server';
        previews.push(variant);
        return answerPreview(variant);
      }
      if (parsed.pathname.endsWith('/mods/modpack')) {
        downloads.push(parsed.searchParams);
        return download();
      }
      return ok({});
    })
  );
  return { previews, downloads };
}

function renderDialog(role: 'admin' | 'monitor' = 'admin') {
  const queryClient = seedRole(
    new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } }),
    role
  );
  const onOpenChange = vi.fn();
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <ExportModpackDialog open onOpenChange={onOpenChange} />
      </QueryClientProvider>
    </MemoryRouter>
  );
  return { onOpenChange };
}

const dialog = () => screen.getByTestId('export-modpack-dialog');

/** Wait for the preview to be shown and nothing loading. */
async function previewShown() {
  await screen.findByTestId('export-modpack-mods');
  await waitFor(() => expect(screen.queryByTestId('export-modpack-loading')).toBeNull());
}

describe('ExportModpackDialog (Story 34.5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = 'http://localhost:8080';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('mods and variant (AC1)', () => {
    it('reads the preview of all enabled mods first and lists the mods included', async () => {
      const { previews } = stubApi();
      renderDialog();
      await previewShown();

      expect(previews).toEqual(['all']);
      expect(screen.getByTestId('export-modpack-variant-all')).toBeChecked();
      expect(screen.getByTestId('export-modpack-summary')).toHaveTextContent(
        'Craquehouse for game version 1.22.7'
      );
      const included = screen.getByTestId('export-modpack-included');
      expect(included).toHaveTextContent('Included (2)');
      expect(within(included).getByTestId('export-modpack-mod-carryon')).toHaveTextContent(
        'Carry On carryon 1.8.0'
      );
      // A mod with no metadata is shown by its mod ID
      expect(within(included).getByTestId('export-modpack-mod-noname')).toHaveTextContent(
        'noname noname 0.1.0'
      );
    });

    it('shows the mods left out, each with why, before downloading', async () => {
      stubApi();
      renderDialog();
      await previewShown();

      const leftOut = screen.getByTestId('export-modpack-left-out');
      expect(leftOut).toHaveTextContent('Left out (3)');
      expect(leftOut).toHaveTextContent('RiftLauncher installs mods only from the mod database.');
      expect(within(leftOut).getByTestId('export-modpack-left-out-uploaded')).toHaveTextContent(
        'uploaded, not from the mod database'
      );
      expect(within(leftOut).getByTestId('export-modpack-left-out-linked')).toHaveTextContent(
        'installed from a link, not from the mod database'
      );
      expect(within(leftOut).getByTestId('export-modpack-left-out-handmade')).toHaveTextContent(
        'added to the Mods folder by hand, not from the mod database'
      );
      expect(screen.queryByTestId('export-modpack-client-only')).toBeNull();
      expect(vi.mocked(globalThis.fetch).mock.calls.map(([url]) => String(url))).not.toContain(
        expect.stringContaining('/mods/modpack?')
      );
    });

    it('reads the preview again for server-side mods only, listing the client-side ones', async () => {
      const user = userEvent.setup();
      const { previews } = stubApi();
      renderDialog();
      await previewShown();

      await user.click(screen.getByTestId('export-modpack-variant-server'));

      await waitFor(() =>
        expect(screen.getByTestId('export-modpack-summary')).toHaveTextContent(
          'Craquehouse (Server)'
        )
      );
      expect(previews).toEqual(['all', 'server']);
      const clientOnly = screen.getByTestId('export-modpack-client-only');
      expect(clientOnly).toHaveTextContent('Client-side only (1)');
      expect(clientOnly).toHaveTextContent('Auto Map automap 1.0.0');
      expect(clientOnly).toHaveTextContent('marked client-side only');
    });

    it('says so when the pack lists no mods', async () => {
      stubApi({ preview: (variant) => ok(preview(variant, { mods: [] })) });
      renderDialog();
      expect(await screen.findByTestId('export-modpack-no-mods')).toHaveTextContent(
        'No mods to include'
      );
    });

    it("shows the preview's refusal", async () => {
      stubApi({
        preview: () => refusal(422, 'MODPACK_INVALID', 'The mod ID of x is too long'),
      });
      renderDialog();
      expect(await screen.findByTestId('export-modpack-preview-error')).toHaveTextContent(
        'The mod ID of x is too long'
      );
      expect(screen.getByTestId('export-modpack-download')).toBeDisabled();
    });

    it('drops a cached preview whose read again fails: no stale mods, no download', async () => {
      const user = userEvent.setup();
      let allReads = 0;
      stubApi({
        preview: (variant) => {
          if (variant === 'server') return ok(preview(variant));
          allReads += 1;
          return allReads === 1
            ? ok(preview(variant))
            : refusal(422, 'MODPACK_INVALID', 'The mod ID of x is too long');
        },
      });
      renderDialog();
      await previewShown();
      await user.click(screen.getByTestId('export-modpack-variant-server'));
      await waitFor(() =>
        expect(screen.getByTestId('export-modpack-summary')).toHaveTextContent('(Server)')
      );

      // Back to the cached variant, whose read again now answers 422
      await user.click(screen.getByTestId('export-modpack-variant-all'));

      expect(await screen.findByTestId('export-modpack-preview-error')).toHaveTextContent(
        'The mod ID of x is too long'
      );
      expect(allReads).toBe(2);
      expect(screen.queryByTestId('export-modpack-summary')).toBeNull();
      expect(screen.queryByTestId('export-modpack-mods')).toBeNull();
      expect(screen.queryByTestId('export-modpack-extras')).toBeNull();
      expect(screen.getByTestId('export-modpack-download')).toBeDisabled();
    });

    it('disables the extras and the download while a cached preview is read again', async () => {
      const user = userEvent.setup();
      let allReads = 0;
      let answerRead: (answer: unknown) => void = () => {};
      stubApi({
        preview: (variant) => {
          if (variant === 'server') return ok(preview(variant));
          allReads += 1;
          return allReads === 1
            ? ok(preview(variant))
            : new Promise((resolve) => {
                answerRead = resolve;
              });
        },
      });
      renderDialog();
      await previewShown();
      expect(screen.getByTestId('export-modpack-extras')).toBeEnabled();
      await user.click(screen.getByTestId('export-modpack-variant-server'));
      await waitFor(() =>
        expect(screen.getByTestId('export-modpack-summary')).toHaveTextContent('(Server)')
      );

      await user.click(screen.getByTestId('export-modpack-variant-all'));

      // The cached answer shows while it is read again, but nothing can be chosen from it
      await screen.findByTestId('export-modpack-loading');
      expect(screen.getByTestId('export-modpack-summary')).toHaveTextContent(/^Craquehouse for/);
      expect(screen.getByTestId('export-modpack-extras')).toBeDisabled();
      expect(screen.getByTestId('export-modpack-bookmark')).toBeDisabled();
      expect(screen.getByTestId('export-modpack-configs')).toBeDisabled();
      expect(screen.getByTestId('export-modpack-download')).toBeDisabled();

      answerRead(ok(preview('all')));

      await previewShown();
      expect(screen.getByTestId('export-modpack-extras')).toBeEnabled();
      expect(screen.getByTestId('export-modpack-download')).toBeEnabled();
    });

    it('says a game server must be installed and offers no download without a game version', async () => {
      stubApi({ preview: (variant) => ok(preview(variant, { game_version: null })) });
      renderDialog();
      await previewShown();
      expect(screen.getByTestId('export-modpack-no-game')).toHaveTextContent(
        'No game server is installed'
      );
      expect(screen.getByTestId('export-modpack-summary')).toHaveTextContent(/^Craquehouse$/);
      expect(screen.getByTestId('export-modpack-download')).toBeDisabled();
    });
  });

  describe('download (AC1)', () => {
    it("downloads the variant chosen, saves it under the server's name and closes", async () => {
      const user = userEvent.setup();
      const { downloads } = stubApi({ download: () => file('Craquehouse (Server).json', '3') });
      const { onOpenChange } = renderDialog();
      await previewShown();
      await user.click(screen.getByTestId('export-modpack-variant-server'));
      await waitFor(() =>
        expect(screen.getByTestId('export-modpack-summary')).toHaveTextContent('(Server)')
      );
      await waitFor(() => expect(screen.getByTestId('export-modpack-download')).toBeEnabled());

      await user.click(screen.getByTestId('export-modpack-download'));

      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      expect(downloads.map((query) => query.toString())).toEqual(['variant=server']);
      expect(vi.mocked(saveFile).mock.calls[0][1]).toBe('Craquehouse (Server).json');
      expect(toast.success).toHaveBeenCalledWith('Downloaded Craquehouse (Server).json', {
        description: '3 mods not from the mod database left out.',
      });
    });

    it("shows a refusal's message in the dialog and saves nothing", async () => {
      const user = userEvent.setup();
      stubApi({
        download: () => refusal(422, 'MODPACK_TOO_LARGE', 'The modpack would be over 8 MiB'),
      });
      const { onOpenChange } = renderDialog();
      await previewShown();

      await user.click(screen.getByTestId('export-modpack-download'));

      expect(await screen.findByTestId('export-modpack-error')).toHaveTextContent(
        'The modpack would be over 8 MiB'
      );
      expect(saveFile).not.toHaveBeenCalled();
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
      // A new choice clears it
      await user.click(screen.getByTestId('export-modpack-variant-server'));
      expect(screen.queryByTestId('export-modpack-error')).toBeNull();
    });

    it('shows the 409 when the game server went away since the preview', async () => {
      const user = userEvent.setup();
      stubApi({
        download: () => refusal(409, 'SERVER_NOT_INSTALLED', 'No game server is installed'),
      });
      renderDialog();
      await previewShown();
      await user.click(screen.getByTestId('export-modpack-download'));
      expect(await screen.findByTestId('export-modpack-error')).toHaveTextContent(
        'No game server is installed'
      );
    });
  });

  describe('bookmark (AC1, AC2)', () => {
    const AVAILABLE = {
      available: true,
      host: 'play.example.org',
      name: 'Craquehouse',
      port: 42420,
      reason: null,
    };

    it('is disabled with a link to Settings while the public address is not set', async () => {
      stubApi();
      renderDialog();
      await previewShown();
      expect(screen.getByTestId('export-modpack-bookmark')).toBeDisabled();
      expect(screen.getByTestId('export-modpack-bookmark-hint')).toHaveTextContent(
        "Set the server's public address in VSManager settings first: it is what players type to join."
      );
      expect(screen.getByTestId('export-modpack-settings-link')).toHaveAttribute(
        'href',
        '/config?tab=api-settings'
      );
      // The hint describes the checkbox to a screen reader
      expect(
        screen.getByRole('checkbox', { name: 'Add this server as a bookmark' })
      ).toHaveAccessibleDescription(
        "Set the server's public address in VSManager settings first: it is what players type to join."
      );
    });

    it('tells a Monitor that an Admin sets the address, with no link', async () => {
      stubApi();
      renderDialog('monitor');
      await previewShown();
      expect(screen.getByTestId('export-modpack-bookmark')).toBeDisabled();
      expect(screen.getByTestId('export-modpack-bookmark-hint')).toHaveTextContent(
        "An Admin sets the server's public address in VSManager settings first"
      );
      expect(screen.queryByTestId('export-modpack-settings-link')).toBeNull();
    });

    it("is disabled with the API's reason when the server config gives no bookmark", async () => {
      stubApi({
        preview: (variant) =>
          ok(
            preview(variant, {
              bookmark: {
                available: false,
                host: 'play.example.org',
                name: null,
                port: null,
                reason: 'the Port in serverconfig.json is not between 1 and 65535',
              },
            })
          ),
      });
      renderDialog();
      await previewShown();
      expect(screen.getByTestId('export-modpack-bookmark')).toBeDisabled();
      expect(screen.getByTestId('export-modpack-bookmark-hint')).toHaveTextContent(
        'the Port in serverconfig.json is not between 1 and 65535'
      );
    });

    it('shows the row it adds and downloads with bookmark=true when ticked', async () => {
      const user = userEvent.setup();
      const { downloads } = stubApi({
        preview: (variant) => ok(preview(variant, { bookmark: AVAILABLE })),
      });
      renderDialog();
      await previewShown();
      expect(screen.getByTestId('export-modpack-bookmark-hint')).toHaveTextContent(
        "Adds “Craquehouse” at play.example.org:42420 to the players' server list."
      );

      await user.click(screen.getByTestId('export-modpack-bookmark'));
      await user.click(screen.getByTestId('export-modpack-download'));

      await waitFor(() => expect(downloads).toHaveLength(1));
      expect(downloads[0].toString()).toBe('variant=all&bookmark=true');
    });

    it('shows an IPv6 address in brackets', async () => {
      stubApi({
        preview: (variant) =>
          ok(preview(variant, { bookmark: { ...AVAILABLE, host: '2001:db8::1' } })),
      });
      renderDialog();
      await previewShown();
      expect(screen.getByTestId('export-modpack-bookmark-hint')).toHaveTextContent(
        '[2001:db8::1]:42420'
      );
    });

    it("shows the bookmark's refusal", async () => {
      const user = userEvent.setup();
      stubApi({
        preview: (variant) => ok(preview(variant, { bookmark: AVAILABLE })),
        download: () =>
          refusal(422, 'MODPACK_BOOKMARK_UNAVAILABLE', "set the server's public address first"),
      });
      renderDialog();
      await previewShown();
      await user.click(screen.getByTestId('export-modpack-bookmark'));
      await user.click(screen.getByTestId('export-modpack-download'));
      expect(await screen.findByTestId('export-modpack-error')).toHaveTextContent(
        "set the server's public address first"
      );
    });
  });

  describe('config files (AC1, AC3)', () => {
    const WITH_CONFIGS = {
      config_files: [
        { key: 'carryon.json', size: 8 },
        { key: 'sub/dir/other.json', size: 2048 },
      ],
      config_files_skipped: [{ path: 'latin1.json', reason: 'the file is not UTF-8 text' }],
    };

    it('lists the files to tick once included, with sizes and the files skipped', async () => {
      const user = userEvent.setup();
      stubApi({ preview: (variant) => ok(preview(variant, WITH_CONFIGS)) });
      renderDialog();
      await previewShown();
      expect(screen.queryByTestId('export-modpack-config-files')).toBeNull();

      await user.click(screen.getByTestId('export-modpack-configs'));

      const files = screen.getByTestId('export-modpack-config-files');
      expect(within(files).getByRole('checkbox', { name: 'carryon.json' })).not.toBeChecked();
      // Named by its key alone, with its size as the description
      expect(
        within(files).getByRole('checkbox', { name: 'sub/dir/other.json' })
      ).toHaveAccessibleDescription('2.0 KiB');
      expect(files).toHaveTextContent('sub/dir/other.json');
      expect(files).toHaveTextContent('2.0 KiB');
      expect(screen.getByTestId('export-modpack-configs-skipped')).toHaveTextContent(
        'latin1.json: the file is not UTF-8 text'
      );
      expect(screen.queryByTestId('export-modpack-configs-truncated')).toBeNull();
      // Nothing is ticked yet, so no warning
      expect(screen.queryByTestId('export-modpack-config-warning')).toBeNull();
    });

    it('warns that config files can hold passwords or keys once one is ticked (AC3)', async () => {
      const user = userEvent.setup();
      stubApi({ preview: (variant) => ok(preview(variant, WITH_CONFIGS)) });
      renderDialog();
      await previewShown();
      await user.click(screen.getByTestId('export-modpack-configs'));

      await user.click(screen.getByRole('checkbox', { name: 'carryon.json' }));

      expect(screen.getByTestId('export-modpack-config-warning')).toHaveTextContent(
        'Config files can hold passwords or keys. Anyone with the modpack can read this file'
      );
      await user.click(screen.getByRole('checkbox', { name: 'sub/dir/other.json' }));
      expect(screen.getByTestId('export-modpack-config-warning')).toHaveTextContent(
        'these 2 files'
      );
    });

    it('downloads with the ticked files only while they are included', async () => {
      const user = userEvent.setup();
      const { downloads } = stubApi({ preview: (variant) => ok(preview(variant, WITH_CONFIGS)) });
      const { onOpenChange } = renderDialog();
      await previewShown();
      await user.click(screen.getByTestId('export-modpack-configs'));
      await user.click(screen.getByRole('checkbox', { name: 'sub/dir/other.json' }));
      await user.click(screen.getByRole('checkbox', { name: 'carryon.json' }));

      await user.click(screen.getByTestId('export-modpack-download'));
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));

      expect(downloads[0].getAll('configs')).toEqual(['carryon.json', 'sub/dir/other.json']);
    });

    it('sends no file once the option is unticked again', async () => {
      const user = userEvent.setup();
      const { downloads } = stubApi({ preview: (variant) => ok(preview(variant, WITH_CONFIGS)) });
      renderDialog();
      await previewShown();
      await user.click(screen.getByTestId('export-modpack-configs'));
      await user.click(screen.getByRole('checkbox', { name: 'carryon.json' }));
      await user.click(screen.getByTestId('export-modpack-configs'));
      expect(screen.queryByTestId('export-modpack-config-warning')).toBeNull();

      await user.click(screen.getByTestId('export-modpack-download'));

      await waitFor(() => expect(downloads).toHaveLength(1));
      expect(downloads[0].getAll('configs')).toEqual([]);
    });

    describe('chosen together (Story 35.5)', () => {
      const THREE = {
        config_files: [
          { key: 'a.json', size: 1 },
          { key: 'b.json', size: 2 },
          { key: 'sub/c.json', size: 3 },
        ],
        config_files_skipped: [{ path: 'latin1.json', reason: 'the file is not UTF-8 text' }],
      };
      const selectAll = () => screen.getByRole('checkbox', { name: /^Select all/ });
      const invert = () => screen.getByRole('button', { name: 'Invert selection' });
      const fileBox = (key: string) => screen.getByRole('checkbox', { name: key });

      /** The ticks, the header and the warning all say that exactly `chosen` of `listed` go in. */
      function expectChosen(chosen: string[], listed = ['a.json', 'b.json', 'sub/c.json']) {
        for (const key of listed) {
          if (chosen.includes(key)) expect(fileBox(key)).toBeChecked();
          else expect(fileBox(key)).not.toBeChecked();
        }
        expect(selectAll()).toHaveAccessibleName(
          `Select all (${chosen.length} of ${listed.length})`
        );
        if (chosen.length === 0) {
          expect(selectAll()).not.toBeChecked();
          expect(selectAll()).not.toBePartiallyChecked();
        } else if (chosen.length === listed.length) {
          expect(selectAll()).toBeChecked();
          expect(selectAll()).not.toBePartiallyChecked();
        } else {
          expect(selectAll()).toBePartiallyChecked();
        }
        const warning = screen.queryByTestId('export-modpack-config-warning');
        if (chosen.length === 0) expect(warning).toBeNull();
        else {
          expect(warning).toHaveTextContent(
            chosen.length === 1 ? 'can read this file:' : `can read these ${chosen.length} files:`
          );
        }
      }

      /** The config files the download asks for. */
      async function downloaded(user: ReturnType<typeof userEvent.setup>, stub: Requests) {
        await user.click(screen.getByTestId('export-modpack-download'));
        await waitFor(() => expect(stub.downloads).toHaveLength(1));
        return stub.downloads[0].getAll('configs');
      }

      async function openFiles(overrides: Record<string, unknown> = THREE) {
        const user = userEvent.setup();
        const stub = stubApi({ preview: (variant) => ok(preview(variant, overrides)) });
        renderDialog();
        await previewShown();
        await user.click(screen.getByTestId('export-modpack-configs'));
        return { user, stub };
      }

      it('selects every file, and only the files that can be included', async () => {
        const { user, stub } = await openFiles();
        expectChosen([]);

        await user.click(selectAll());

        expectChosen(['a.json', 'b.json', 'sub/c.json']);
        expect(await downloaded(user, stub)).toEqual(['a.json', 'b.json', 'sub/c.json']);
      });

      it('clears every file when all are chosen', async () => {
        const { user, stub } = await openFiles();
        await user.click(selectAll());
        await user.click(selectAll());

        expectChosen([]);
        expect(await downloaded(user, stub)).toEqual([]);
      });

      it('is mixed with the count when some are chosen, and then selects the rest', async () => {
        const { user } = await openFiles();
        await user.click(fileBox('b.json'));
        expectChosen(['b.json']);

        await user.click(selectAll());
        expectChosen(['a.json', 'b.json', 'sub/c.json']);

        // All but one: select all, then untick it
        await user.click(fileBox('a.json'));
        expectChosen(['b.json', 'sub/c.json']);
      });

      it('inverts the selection: exactly the others are chosen', async () => {
        const { user, stub } = await openFiles();
        await user.click(fileBox('b.json'));

        await user.click(invert());

        expectChosen(['a.json', 'sub/c.json']);
        expect(await downloaded(user, stub)).toEqual(['a.json', 'sub/c.json']);
      });

      it('inverts none to all, and all to none', async () => {
        const { user } = await openFiles();
        await user.click(invert());
        expectChosen(['a.json', 'b.json', 'sub/c.json']);
        await user.click(invert());
        expectChosen([]);
      });

      it('works from the keyboard', async () => {
        const { user } = await openFiles();
        await user.tab();
        expect(selectAll()).toHaveFocus();
        await user.keyboard(' ');
        expectChosen(['a.json', 'b.json', 'sub/c.json']);

        await user.click(fileBox('a.json'));
        await user.tab({ shift: true });
        expect(invert()).toHaveFocus();
        await user.keyboard('{Enter}');
        expectChosen(['a.json']);
      });

      it('counts and selects only the files of a cut-off list', async () => {
        const { user, stub } = await openFiles({ ...THREE, config_files_truncated: true });
        await user.click(selectAll());
        expectChosen(['a.json', 'b.json', 'sub/c.json']);
        expect(screen.getByTestId('export-modpack-configs-truncated')).toHaveTextContent(
          'Only the first 4 files are listed.'
        );
        expect(await downloaded(user, stub)).toEqual(['a.json', 'b.json', 'sub/c.json']);
      });

      it('is not offered when no file can be included', async () => {
        await openFiles({ ...THREE, config_files: [] });
        expect(screen.getByTestId('export-modpack-configs-skipped')).toBeInTheDocument();
        expect(screen.queryByRole('checkbox', { name: /^Select all/ })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Invert selection' })).toBeNull();
      });

      it('clears an earlier refusal', async () => {
        const user = userEvent.setup();
        stubApi({
          preview: (variant) => ok(preview(variant, THREE)),
          download: () => refusal(422, 'MODPACK_TOO_LARGE', 'The modpack would be over 8 MiB'),
        });
        renderDialog();
        await previewShown();
        await user.click(screen.getByTestId('export-modpack-configs'));
        for (const control of [selectAll, invert]) {
          await user.click(screen.getByTestId('export-modpack-download'));
          await screen.findByTestId('export-modpack-error');
          await user.click(control());
          expect(screen.queryByTestId('export-modpack-error')).toBeNull();
        }
      });

      describe('when the preview lists other files than before', () => {
        const A_B = { config_files: THREE.config_files.slice(0, 2) };
        const A_C = { config_files: [THREE.config_files[0], THREE.config_files[2]] };

        /** `all` lists a and b, `server` a and c. */
        async function openChanging() {
          const user = userEvent.setup();
          const stub = stubApi({
            preview: (variant) => ok(preview(variant, variant === 'all' ? A_B : A_C)),
          });
          renderDialog();
          await previewShown();
          await user.click(screen.getByTestId('export-modpack-configs'));
          const show = async (variant: 'all' | 'server') => {
            await user.click(screen.getByTestId(`export-modpack-variant-${variant}`));
            await screen.findByRole('checkbox', {
              name: variant === 'all' ? 'b.json' : 'sub/c.json',
            });
            await previewShown();
          };
          return { user, stub, show };
        }

        it('does not choose a new file because all were chosen', async () => {
          const { user, stub, show } = await openChanging();
          await user.click(selectAll());
          expectChosen(['a.json', 'b.json'], ['a.json', 'b.json']);

          await show('server');

          expectChosen(['a.json'], ['a.json', 'sub/c.json']);
          expect(await downloaded(user, stub)).toEqual(['a.json']);
        });

        it.each([
          { action: 'clearing', clicks: 2 },
          { action: 'selecting all', clicks: 1 },
        ])('$action drops a chosen file that is no longer listed', async ({ clicks }) => {
          const { user, show } = await openChanging();
          await user.click(fileBox('b.json'));
          await show('server');
          expectChosen([], ['a.json', 'sub/c.json']);

          for (let i = 0; i < clicks; i++) await user.click(selectAll());
          await show('all');

          // b.json is not ticked again behind the user's back
          expectChosen(clicks === 2 ? [] : ['a.json'], ['a.json', 'b.json']);
        });

        it('inverting drops a chosen file that is no longer listed', async () => {
          const { user, show } = await openChanging();
          await user.click(fileBox('b.json'));
          await show('server');

          await user.click(invert());
          expectChosen(['a.json', 'sub/c.json'], ['a.json', 'sub/c.json']);
          await show('all');

          expectChosen(['a.json'], ['a.json', 'b.json']);
        });
      });

      it('waits while a cached preview is read again', async () => {
        const user = userEvent.setup();
        let release = () => {};
        let isHeld = false;
        stubApi({
          preview: async (variant) => {
            if (isHeld) await new Promise<void>((resolve) => (release = resolve));
            return ok(preview(variant, THREE));
          },
        });
        renderDialog();
        await previewShown();
        await user.click(screen.getByTestId('export-modpack-configs'));
        await user.click(fileBox('a.json'));
        await user.click(screen.getByTestId('export-modpack-variant-server'));
        await previewShown();
        isHeld = true;

        await user.click(screen.getByTestId('export-modpack-variant-all'));

        await screen.findByTestId('export-modpack-loading');
        expect(selectAll()).toBeDisabled();
        expect(invert()).toBeDisabled();
        expectChosen(['a.json']);
        release();
        await previewShown();
        expect(selectAll()).toBeEnabled();
        expect(invert()).toBeEnabled();
        expectChosen(['a.json']);
      });
    });

    it("shows a config file's refusal, naming it", async () => {
      const user = userEvent.setup();
      stubApi({
        preview: (variant) => ok(preview(variant, WITH_CONFIGS)),
        download: () =>
          refusal(422, 'MODPACK_CONFIG_INVALID', 'carryon.json: the file is not in ModConfig'),
      });
      renderDialog();
      await previewShown();
      await user.click(screen.getByTestId('export-modpack-configs'));
      await user.click(screen.getByRole('checkbox', { name: 'carryon.json' }));
      await user.click(screen.getByTestId('export-modpack-download'));
      expect(await screen.findByTestId('export-modpack-error')).toHaveTextContent(
        'carryon.json: the file is not in ModConfig'
      );
    });

    it('says when the list was cut short', async () => {
      const user = userEvent.setup();
      stubApi({
        preview: (variant) =>
          ok(preview(variant, { ...WITH_CONFIGS, config_files_truncated: true })),
      });
      renderDialog();
      await previewShown();
      await user.click(screen.getByTestId('export-modpack-configs'));
      expect(screen.getByTestId('export-modpack-configs-truncated')).toHaveTextContent(
        'Only the first 3 files are listed.'
      );
    });

    it('is disabled when the world has no config files', async () => {
      stubApi();
      renderDialog();
      await previewShown();
      expect(screen.getByTestId('export-modpack-configs')).toBeDisabled();
      expect(screen.getByTestId('export-modpack-configs-hint')).toHaveTextContent(
        'The active world has no mod config files.'
      );
    });

    it('is disabled for a Monitor, saying only an Admin can include them (ADR-5 decision 5)', async () => {
      stubApi({
        preview: (variant) => ok(preview(variant, { ...WITH_CONFIGS, can_include_configs: false })),
      });
      renderDialog('monitor');
      await previewShown();
      expect(screen.getByTestId('export-modpack-configs')).toBeDisabled();
      expect(screen.getByTestId('export-modpack-configs-hint')).toHaveTextContent(
        'Only an Admin can include mod config files: they can hold passwords or keys.'
      );
      expect(
        screen.getByRole('checkbox', { name: 'Include mod config files…' })
      ).toHaveAccessibleDescription(
        'Only an Admin can include mod config files: they can hold passwords or keys.'
      );
      expect(screen.queryByTestId('export-modpack-config-files')).toBeNull();
    });
  });

  it('is shown to a Monitor too, who can download (ADR-5 decision 5)', async () => {
    const user = userEvent.setup();
    const { downloads } = stubApi();
    renderDialog('monitor');
    await previewShown();
    await user.click(within(dialog()).getByTestId('export-modpack-download'));
    await waitFor(() => expect(downloads).toHaveLength(1));
  });
});
