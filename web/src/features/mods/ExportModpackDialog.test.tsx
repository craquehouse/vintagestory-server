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

  it('is shown to a Monitor too, who can download (ADR-5 decision 5)', async () => {
    const user = userEvent.setup();
    const { downloads } = stubApi();
    renderDialog('monitor');
    await previewShown();
    await user.click(within(dialog()).getByTestId('export-modpack-download'));
    await waitFor(() => expect(downloads).toHaveLength(1));
  });
});
