import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { queryKeys } from '@/api/query-keys';
import { PlayersPage } from './PlayersPage';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// Story 27.6: the Players page

function ok(data: unknown) {
  return { ok: true, json: () => Promise.resolve({ status: 'ok', data }) };
}

const MODE = {
  key: 'WhitelistMode',
  value: 'on',
  type: 'choice',
  live_update: true,
  env_managed: false,
  default: 'default',
  choices: [
    { value: 'default', description: 'On for a dedicated server' },
    { value: 'off', description: 'Anyone can join' },
    { value: 'on', description: 'Only whitelisted players can join' },
  ],
};

function renderPage(role: string, state: string) {
  globalThis.fetch = vi.fn((url: string) => {
    if (url.endsWith('/server/status')) return Promise.resolve(ok({ state, version: '1.22.7' }));
    if (url.endsWith('/config/game'))
      return Promise.resolve(
        ok({ settings: [MODE], source_file: 'serverconfig.json', last_modified: '' })
      );
    if (url.endsWith('/players/whitelist'))
      return Promise.resolve(ok({ entries: [{ name: 'CraqueHead', uid: 'u1', expired: false }] }));
    if (url.endsWith('/players/bans')) return Promise.resolve(ok({ entries: [] }));
    if (url.endsWith('/players')) return Promise.resolve(ok({ players: [] }));
    return Promise.reject(new Error(`unexpected ${url}`));
  }) as unknown as typeof fetch;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(queryKeys.auth.me, { status: 'ok', data: { role } });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    );
  }
  render(<PlayersPage />, { wrapper: Wrapper });
}

describe('PlayersPage (Story 27.6)', () => {
  const originalFetch = globalThis.fetch;
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('shows the mode and the whitelist for an installed server', async () => {
    renderPage('admin', 'running');

    expect(await screen.findByRole('heading', { name: 'Players' })).toBeInTheDocument();
    expect(await screen.findByLabelText('Whitelist Mode')).toHaveTextContent('On');
    expect(screen.getByTestId('setting-state-WhitelistMode')).toHaveTextContent(
      'Only whitelisted players can join'
    );
    expect(await screen.findByText('CraqueHead')).toBeInTheDocument();
    expect(screen.getByTestId('whitelist-add-form')).toBeInTheDocument();
    expect(await screen.findByTestId('bans-empty')).toHaveTextContent('No players are banned.');
    expect(screen.getByTestId('ban-open')).toBeEnabled();
  });

  it('gives Monitor the lists and a read-only mode', async () => {
    renderPage('monitor', 'running');

    expect(await screen.findByText('CraqueHead')).toBeInTheDocument();
    expect(await screen.findByLabelText('Whitelist Mode')).toBeDisabled();
    expect(
      screen.getByText('Only an Admin key can change the whitelist mode.')
    ).toBeInTheDocument();
    expect(screen.queryByTestId('whitelist-add-form')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ban-open')).not.toBeInTheDocument();
  });

  it('keeps the mode settable while the server is stopped', async () => {
    renderPage('admin', 'installed');

    expect(await screen.findByLabelText('Whitelist Mode')).toBeEnabled();
    expect(await screen.findByTestId('whitelist-needs-running')).toBeInTheDocument();
  });

  it('shows the empty state before a server is installed', async () => {
    renderPage('admin', 'not_installed');

    expect(await screen.findByTestId('players-page-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('whitelist-add-form')).not.toBeInTheDocument();
  });
});
