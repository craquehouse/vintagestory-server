import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import type { ReactNode } from 'react';
import { queryKeys } from '@/api/query-keys';
import { FilesPage } from './FilesPage';

// Story 29.2: the file manager as the Game Server page Config Files

function ok(data: unknown) {
  return { ok: true, json: () => Promise.resolve({ status: 'ok', data }) };
}

function renderPage(serverState: string) {
  globalThis.fetch = vi.fn((url: string) => {
    if (url.includes('/config/directories'))
      return Promise.resolve(ok({ directories: ['ModConfig'], modified: {} }));
    if (url.includes('/config/files'))
      return Promise.resolve(
        ok({
          files: ['worldconfig.json', 'serverconfig.json'],
          modified: { 'serverconfig.json': '2026-11-20T08:30:00+00:00' },
        })
      );
    if (url.endsWith('/server/status')) return Promise.resolve(ok({ state: serverState }));
    return Promise.reject(new Error(`unexpected ${url}`));
  }) as unknown as typeof fetch;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(queryKeys.auth.me, { status: 'ok', data: { role: 'admin' } });
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <MemoryRouter>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </MemoryRouter>
    );
  }
  render(<FilesPage />, { wrapper: Wrapper });
}

describe('FilesPage (Story 29.2)', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('shows the file manager under its title, sorted', async () => {
    renderPage('running');

    expect(screen.getByTestId('files-page')).toContainElement(
      screen.getByRole('heading', { name: 'Config Files' })
    );
    expect(screen.getByTestId('file-manager-panel')).toBeInTheDocument();
    expect(await screen.findByTestId('file-item-serverconfig.json')).toBeInTheDocument();
    const names = screen
      .getAllByTestId(/^file-item-/)
      .map((item) => item.getAttribute('data-testid'));
    expect(names).toEqual([
      'file-item-ModConfig',
      'file-item-serverconfig.json',
      'file-item-worldconfig.json',
    ]);
    expect(screen.getByTestId('file-sort')).toBeInTheDocument();
  });

  it('shows the files whether or not a game server is installed', async () => {
    renderPage('not_installed');

    expect(await screen.findByTestId('file-item-serverconfig.json')).toBeInTheDocument();
  });
});
