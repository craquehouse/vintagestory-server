/**
 * FileManagerPanel: editing (Story 23.5, FR319, Epic 23 ADR-5).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation, useNavigate } from 'react-router';
import { type ReactNode } from 'react';
import { queryKeys } from '@/api/query-keys';
import { FileManagerPanel } from './FileManagerPanel';
import { clearAllDrafts, getDraft } from './config-drafts';

vi.mock('@/components/code-view/LazyCodeView', () => import('@/test/mocks/lazy-code-view'));
vi.mock(
  '@/components/code-view/LazyRevisionCompare',
  () => import('@/test/mocks/lazy-revision-compare')
);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const TEXT = '{\n  // c\n  "a": 1\n}\n';

function stubApi({
  state = 'installed',
  version = 'v1',
  directoriesFail = () => false,
}: { state?: string; version?: string; directoriesFail?: () => boolean } = {}) {
  globalThis.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const json = (body: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(body) });
    if (url.includes('/server/status')) return json({ status: 'ok', data: { state } });
    if (url.includes('/config/history/')) {
      return json({ status: 'ok', data: { filename: 'x.json', revisions: [] } });
    }
    if (url.includes('/config/files/validate')) {
      return json({ status: 'ok', data: { valid: true, parse_error: null } });
    }
    if (url.includes('/config/directories')) {
      if (directoriesFail()) throw new TypeError('Failed to fetch');
      return json({
        status: 'ok',
        data: { directories: url.includes('directory=') ? [] : ['ModConfig'] },
      });
    }
    if (url.match(/\/config\/files\/[^?]/) && (init?.method ?? 'GET') === 'GET') {
      const name = decodeURIComponent(url.split('/config/files/')[1]);
      return json({
        status: 'ok',
        data: {
          filename: name,
          content: { a: 1 },
          parse_error: null,
          text: TEXT,
          version,
        },
      });
    }
    if (url.includes('/config/files')) {
      return json({
        status: 'ok',
        data: { files: url.includes('directory=') ? ['y.json'] : ['x.json', 'z.json'] },
      });
    }
    return json({ status: 'ok', data: {} });
  });
}

/** The URL's query string and a Back button. */
function Url() {
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="url-search">{useLocation().search}</output>
      <button type="button" data-testid="url-back" onClick={() => navigate(-1)} />
    </>
  );
}

function renderPanel(role: 'admin' | 'monitor' = 'admin', url = '/game-server/files') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryData(queryKeys.auth.me, { status: 'ok', data: { role } });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter initialEntries={[url]}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        <Url />
      </MemoryRouter>
    );
  }
  return render(<FileManagerPanel />, { wrapper: Wrapper });
}

async function openFile(name = 'x.json') {
  await waitFor(() => expect(screen.getByTestId(`file-item-${name}`)).toBeInTheDocument());
  await act(async () => {
    fireEvent.click(screen.getByTestId(`file-item-${name}`));
  });
  await waitFor(() => expect(screen.getByTestId('file-viewer-code')).toBeInTheDocument());
}

async function startEditing() {
  await waitFor(() => expect(screen.getByTestId('file-viewer-edit')).toBeEnabled());
  fireEvent.click(screen.getByTestId('file-viewer-edit'));
  await waitFor(() => expect(screen.getByTestId('config-file-editor')).toBeInTheDocument());
}

function type(text: string) {
  fireEvent.change(screen.getByTestId('config-editor-text'), { target: { value: text } });
}

describe('FileManagerPanel editing (Story 23.5)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearAllDrafts();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('gives an Admin key an Edit button that opens the editor', async () => {
    stubApi();
    renderPanel();
    await openFile();

    await startEditing();

    expect(screen.getByTestId('config-editor-text')).toHaveValue(TEXT);
  });

  it('gives a Monitor key no Edit button', async () => {
    stubApi();
    renderPanel('monitor');
    await waitFor(() => expect(screen.getByTestId('file-item-x.json')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByTestId('file-item-x.json'));
    });

    await waitFor(() => expect(screen.getByTestId('file-viewer')).toBeInTheDocument());
    expect(screen.queryByTestId('file-viewer-edit')).not.toBeInTheDocument();
  });

  it.each(['running', 'starting', 'stopping', 'installing'])(
    'disables Edit and says why while the server is %s',
    async (state) => {
      stubApi({ state });
      renderPanel();
      await openFile();

      await waitFor(() =>
        expect(screen.getByTestId('config-editor-server-note')).toHaveTextContent(
          'Stop the game server to edit files'
        )
      );
      expect(screen.getByTestId('file-viewer-edit')).toBeDisabled();
    }
  );

  it('asks before leaving a file with changes, and stays on Keep editing', async () => {
    stubApi();
    renderPanel();
    await openFile();
    await startEditing();
    type('{"a": 2}');

    await act(async () => {
      fireEvent.click(screen.getByTestId('file-item-z.json'));
    });

    expect(await screen.findByText('Discard your changes to x.json?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() =>
      expect(screen.queryByText('Discard your changes to x.json?')).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('config-editor-text')).toHaveValue('{"a": 2}');
  });

  it('runs the navigation on Discard', async () => {
    stubApi();
    renderPanel();
    await openFile();
    await startEditing();
    type('{"a": 2}');

    await act(async () => {
      fireEvent.click(screen.getByTestId('file-item-ModConfig'));
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));

    await waitFor(() =>
      expect(screen.getByTestId('path-breadcrumb-current')).toHaveTextContent('ModConfig')
    );
    expect(screen.queryByTestId('config-file-editor')).not.toBeInTheDocument();
  });

  it('asks before the breadcrumb leaves a file with changes', async () => {
    stubApi();
    renderPanel();
    await waitFor(() => expect(screen.getByTestId('file-item-ModConfig')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByTestId('file-item-ModConfig'));
    });
    await openFile('y.json');
    await startEditing();
    type('{"a": 2}');

    await act(async () => {
      fireEvent.click(screen.getByTestId('path-breadcrumb-root'));
    });

    expect(
      await screen.findByText('Discard your changes to ModConfig/y.json?')
    ).toBeInTheDocument();
  });

  it('leaves a file without changes without asking', async () => {
    stubApi();
    renderPanel();
    await openFile();
    await startEditing();

    await act(async () => {
      fireEvent.click(screen.getByTestId('file-item-z.json'));
    });

    expect(screen.queryByText(/Discard your changes/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('config-file-editor')).not.toBeInTheDocument());
  });

  it('offers to resume a kept draft after the panel is opened again', async () => {
    stubApi();
    const first = renderPanel();
    await openFile();
    await startEditing();
    type('{"draft": 1}');
    first.unmount();

    renderPanel();
    await openFile();

    await waitFor(() =>
      expect(screen.getByTestId('file-viewer-edit')).toHaveTextContent('Resume editing')
    );
    fireEvent.click(screen.getByTestId('file-viewer-edit'));
    await waitFor(() =>
      expect(screen.getByTestId('config-editor-text')).toHaveValue('{"draft": 1}')
    );
  });

  // Story 23.7
  it('opens the history panel from the History button, Admin only', async () => {
    stubApi();
    renderPanel();
    await openFile();

    fireEvent.click(screen.getByTestId('file-viewer-history'));

    expect(await screen.findByTestId('config-history-panel')).toBeInTheDocument();
    expect(await screen.findByTestId('config-history-empty')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('config-history-close'));
    await waitFor(() => expect(screen.getByTestId('file-viewer-code')).toBeInTheDocument());
  });

  it('closes the history panel when another file is chosen', async () => {
    stubApi();
    renderPanel();
    await openFile();
    fireEvent.click(screen.getByTestId('file-viewer-history'));
    await screen.findByTestId('config-history-panel');

    await act(async () => {
      fireEvent.click(screen.getByTestId('file-item-z.json'));
    });

    await waitFor(() =>
      expect(screen.queryByTestId('config-history-panel')).not.toBeInTheDocument()
    );
  });

  it('gives a Monitor key no History button', async () => {
    stubApi();
    renderPanel('monitor');
    await waitFor(() => expect(screen.getByTestId('file-item-x.json')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByTestId('file-item-x.json'));
    });

    await waitFor(() => expect(screen.getByTestId('file-viewer')).toBeInTheDocument());
    expect(screen.queryByTestId('file-viewer-history')).not.toBeInTheDocument();
  });

  describe('the place in the URL', () => {
    const search = () => screen.getByTestId('url-search').textContent;

    it('follows the folder and the file, and Back returns to them', async () => {
      stubApi();
      renderPanel();
      await waitFor(() => expect(screen.getByTestId('file-item-ModConfig')).toBeInTheDocument());

      fireEvent.click(screen.getByTestId('file-item-ModConfig'));
      await openFile('y.json');
      expect(search()).toBe('?dir=ModConfig&file=y.json');
      expect(screen.getByTestId('file-item-y.json')).toHaveAttribute('aria-selected', 'true');

      fireEvent.click(screen.getByTestId('url-back'));
      await waitFor(() => expect(screen.getByTestId('file-viewer-empty')).toBeInTheDocument());
      fireEvent.click(screen.getByTestId('url-back'));
      expect(await screen.findByTestId('file-item-x.json')).toBeInTheDocument();
      expect(search()).toBe('');
    });

    it('opens the folder and file of a link', async () => {
      stubApi();
      renderPanel('admin', '/game-server/files?dir=ModConfig&file=y.json');

      expect(await screen.findByTestId('file-viewer-code')).toBeInTheDocument();
      expect(screen.getByTestId('file-viewer')).toHaveTextContent('ModConfig/y.json');
      expect(screen.getByTestId('path-breadcrumb-current')).toHaveTextContent('ModConfig');
    });

    it('returns to the last place when opened without one', async () => {
      stubApi();
      const first = renderPanel('admin', '/game-server/files?dir=ModConfig&file=y.json');
      await screen.findByTestId('file-viewer-code');
      first.unmount();

      renderPanel();

      expect(await screen.findByTestId('file-viewer-code')).toBeInTheDocument();
      expect(search()).toBe('?dir=ModConfig&file=y.json');
    });

    it('ends an edit on Back and keeps its text as a draft of its own file', async () => {
      stubApi();
      renderPanel();
      await openFile('z.json');
      await openFile('x.json');
      await startEditing();
      type('{"mine": 1}');

      fireEvent.click(screen.getByTestId('url-back'));

      await waitFor(() => expect(screen.getByTestId('file-viewer')).toHaveTextContent('z.json'));
      expect(screen.queryByTestId('config-file-editor')).not.toBeInTheDocument();
      expect(getDraft('x.json', 'v1')?.text).toBe('{"mine": 1}');
      expect(getDraft('z.json', 'v1')).toBeUndefined();
    });
  });

  it('keeps word wrap when editing starts', async () => {
    stubApi();
    renderPanel();
    await openFile();
    fireEvent.click(screen.getByTestId('file-viewer-wrap-toggle'));

    await startEditing();
    expect(screen.getByTestId('config-editor-text')).toHaveAttribute('data-wrap', 'true');

    fireEvent.click(screen.getByTestId('config-editor-wrap-toggle'));
    fireEvent.click(screen.getByTestId('config-editor-cancel'));
    expect(await screen.findByTestId('file-viewer-code')).toHaveAttribute('data-wrap', 'false');
  });

  it('marks the file with unsaved changes in the list until they are discarded', async () => {
    stubApi();
    renderPanel();
    await openFile();
    await startEditing();
    expect(screen.queryByTestId('file-draft-x.json')).not.toBeInTheDocument();

    type('{"a": 2}');
    expect(screen.getByTestId('file-draft-x.json')).toBeInTheDocument();
    expect(screen.queryByTestId('file-draft-z.json')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('config-editor-cancel'));
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByTestId('file-draft-x.json')).not.toBeInTheDocument());
  });

  describe('a draft of a file that changed on disk', () => {
    async function leaveDraftThenChangeFile() {
      stubApi();
      const first = renderPanel();
      await openFile();
      await startEditing();
      type('{"mine": 1}');
      first.unmount();
      stubApi({ version: 'v2' });
      renderPanel();
      await openFile();
    }

    it('says so, keeps it and lets the editor load it', async () => {
      await leaveDraftThenChangeFile();

      expect(screen.getByTestId('stale-draft-notice')).toHaveTextContent('changed on disk');
      expect(screen.getByTestId('file-viewer-edit')).toHaveTextContent(/^Edit$/);
      await startEditing();
      expect(screen.getByTestId('config-editor-text')).toHaveValue(TEXT);
      fireEvent.click(screen.getByTestId('stale-draft-load'));
      expect(screen.getByTestId('config-editor-text')).toHaveValue('{"mine": 1}');
    });

    it('is kept when the edit is cancelled, and forgotten on Discard', async () => {
      await leaveDraftThenChangeFile();
      await startEditing();
      fireEvent.click(screen.getByTestId('config-editor-cancel'));

      expect(await screen.findByTestId('stale-draft-notice')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('stale-draft-discard'));

      expect(screen.queryByTestId('stale-draft-notice')).not.toBeInTheDocument();
      expect(screen.queryByTestId('file-draft-x.json')).not.toBeInTheDocument();
    });
  });

  it('says when the folders cannot be loaded, still lists the files, and tries again', async () => {
    let fail = true;
    stubApi({ directoriesFail: () => fail });
    renderPanel();

    expect(await screen.findByTestId('file-manager-directories-error')).toHaveTextContent(
      'Folders could not be loaded: Failed to fetch'
    );
    expect(await screen.findByTestId('file-item-x.json')).toBeInTheDocument();

    fail = false;
    fireEvent.click(screen.getByTestId('file-manager-directories-retry'));
    expect(await screen.findByTestId('file-item-ModConfig')).toBeInTheDocument();
    expect(screen.queryByTestId('file-manager-directories-error')).not.toBeInTheDocument();
  });
});
