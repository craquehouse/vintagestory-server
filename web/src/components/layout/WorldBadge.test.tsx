/**
 * Story 31.4: the active world in the header (FR412, Epic 31 ADR-7 decision 1).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { refusal, twoWorlds, world, worldsResponse } from '../../../tests/worlds';
import type { World } from '@/api/types';
import { WorldBadge } from './WorldBadge';

function renderBadge(answer: () => Promise<unknown>) {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(answer));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<WorldBadge />} />
          <Route path="/game-server/worlds" element={<p>Worlds page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function answering(worlds: World[]) {
  return () => Promise.resolve(worldsResponse(worlds));
}

describe('WorldBadge', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is neutral and shows only the name for the primary world', async () => {
    renderBadge(answering(twoWorlds('main')));
    const badge = await screen.findByRole('link', { name: 'Active world: Main world' });
    expect(badge).toHaveTextContent(/^Main world$/);
    expect(badge).not.toHaveClass('text-warning');
    expect(badge).toHaveClass('text-muted-foreground');
    expect(badge).toHaveAttribute('title', 'Main world');
  });

  it('is in the warning colour and marked "Not primary" for another world', async () => {
    renderBadge(answering(twoWorlds('test')));
    const badge = await screen.findByRole('link', {
      name: 'Active world: Test world, not primary',
    });
    expect(badge).toHaveClass('text-warning', 'border-warning/50');
    expect(badge).toHaveTextContent('Test world');
    expect(badge).toHaveTextContent('Not primary');
    expect(badge.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('links to the Worlds page', async () => {
    renderBadge(answering(twoWorlds('test')));
    const badge = await screen.findByTestId('world-badge');
    expect(badge).toHaveAttribute('href', '/game-server/worlds');
    badge.click();
    expect(await screen.findByText('Worlds page')).toBeInTheDocument();
  });

  it('cuts a long name short but keeps it whole in the title and the accessible name', async () => {
    const name = 'A'.repeat(64);
    renderBadge(
      answering([world({ id: 'main', primary: true }), world({ id: 'long', name, active: true })])
    );
    const badge = await screen.findByTestId('world-badge');
    expect(badge).toHaveAttribute('title', name);
    expect(badge).toHaveAccessibleName(`Active world: ${name}, not primary`);
    expect(screen.getByTestId('world-badge-name')).toHaveClass('truncate', 'min-w-0');
  });

  it('is 44px high below md and shrinks with the header', async () => {
    renderBadge(answering(twoWorlds('main')));
    const badge = await screen.findByTestId('world-badge');
    expect(badge).toHaveClass('min-h-11', 'md:min-h-8', 'shrink', 'min-w-0');
  });

  it('shows nothing while loading', () => {
    renderBadge(() => new Promise(() => {}));
    expect(screen.queryByTestId('world-badge')).not.toBeInTheDocument();
  });

  it('shows nothing on a network error', async () => {
    renderBadge(() => Promise.reject(new Error('unreachable')));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId('world-badge')).not.toBeInTheDocument();
  });

  it('shows nothing when the worlds list cannot be read (502)', async () => {
    renderBadge(() =>
      Promise.resolve(
        refusal(502, 'WORLDS_INVALID', 'The worlds list cannot be read (bad); it is left as it is')
      )
    );
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId('world-badge')).not.toBeInTheDocument();
  });

  it('shows nothing for an answer without a list, or without the active world in it', async () => {
    renderBadge(() =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: { mods: [] } }),
      })
    );
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByTestId('world-badge')).not.toBeInTheDocument();
  });
});
