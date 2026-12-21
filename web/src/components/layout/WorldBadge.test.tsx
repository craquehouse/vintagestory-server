/**
 * Story 31.4: the active world in the header (FR412, Epic 31 ADR-7 decision 1).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { refusal, twoWorlds, world, worldsResponse } from '../../../tests/worlds';
import { setViewportWidth } from '../../../tests/viewport';
import { queryKeys } from '@/api/query-keys';
import type { World } from '@/api/types';
import { WorldBadge } from './WorldBadge';

function renderBadge(answer: () => Promise<unknown>) {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(answer));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<WorldBadge />} />
          <Route path="/game-server/worlds" element={<p>Worlds page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...view, queryClient };
}

/** Answer with `worlds` once, then fail every later request with `failure`. */
function answeringOnceThen(worlds: World[], failure: () => Promise<unknown>) {
  let answered = false;
  return () => {
    if (answered) return failure();
    answered = true;
    return Promise.resolve(worldsResponse(worlds));
  };
}

/** Poll again now (as the interval would), and wait until the badge has the answer. */
async function pollAgain(queryClient: QueryClient) {
  await act(async () => {
    await queryClient.refetchQueries({ queryKey: queryKeys.worlds.all });
    // The query tells its observers on the next tick
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/**
 * Wait until the worlds read has settled and the badge has rendered what it gave. The query
 * tells its observers on the next tick, so that tick is waited for inside act: outside it,
 * the badge's update warned (VSS-cm1p).
 */
async function readSettled(queryClient: QueryClient) {
  await waitFor(() =>
    expect(queryClient.getQueryState(queryKeys.worlds.all)?.status).not.toBe('pending')
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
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
    expect(badge).toHaveClass('text-warning');
    expect(screen.getByTestId('world-badge-pill')).toHaveClass('border-warning/50');
    expect(badge).toHaveTextContent('Test world');
    expect(badge).toHaveTextContent('Not primary');
    expect(badge.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('links to the Worlds page', async () => {
    renderBadge(answering(twoWorlds('test')));
    const badge = await screen.findByTestId('world-badge');
    expect(badge).toHaveAttribute('href', '/game-server/worlds');
    // Inside act: the click navigates, which updates the router
    act(() => badge.click());
    expect(await screen.findByText('Worlds page')).toBeInTheDocument();
  });

  it('cuts a long name short but keeps it whole in the title and the accessible name', async () => {
    const name = 'A'.repeat(64);
    renderBadge(
      answering([world({ id: 'main', primary: true }), world({ id: 'long', name, active: true })])
    );
    const badge = await screen.findByTestId('world-badge');
    expect(badge).toHaveAttribute('title', `${name} (Not primary)`);
    expect(badge).toHaveAccessibleName(`Active world: ${name}, not primary`);
    expect(screen.getByTestId('world-badge-name')).toHaveClass('truncate', 'min-w-0');
  });

  it('is a 44px tap area below md and shrinks with the header', async () => {
    renderBadge(answering(twoWorlds('main')));
    const badge = await screen.findByTestId('world-badge');
    expect(badge).toHaveClass('min-h-11', 'md:min-h-8', 'shrink', 'min-w-0');
    expect(badge).not.toHaveClass('min-w-[4.5rem]');
    expect(badge).not.toHaveClass('border');
  });

  it('draws its pill as tall as the status badge beside it, inside the tap area', async () => {
    renderBadge(answering(twoWorlds('main')));
    const badge = await screen.findByTestId('world-badge');
    const pill = screen.getByTestId('world-badge-pill');
    expect(badge).toContainElement(pill);
    expect(pill).toHaveClass('h-5', 'rounded-full', 'border', 'min-w-0');
    expect(pill).toContainElement(screen.getByTestId('world-badge-name'));
  });

  it('keeps room for a few letters beside the warning icon below md', async () => {
    renderBadge(answering(twoWorlds('test')));
    const badge = await screen.findByTestId('world-badge');
    expect(badge).toHaveClass('min-w-[4.5rem]', 'md:min-w-0');
  });

  it('shows nothing while loading', () => {
    renderBadge(() => new Promise(() => {}));
    expect(screen.queryByTestId('world-badge')).not.toBeInTheDocument();
  });

  it('shows nothing on a network error', async () => {
    const { queryClient } = renderBadge(() => Promise.reject(new Error('unreachable')));
    await readSettled(queryClient);
    expect(screen.queryByTestId('world-badge')).not.toBeInTheDocument();
  });

  it('keeps "Not primary" as text from md up, where the header has room', async () => {
    setViewportWidth(768);
    renderBadge(answering(twoWorlds('test')));
    const badge = await screen.findByTestId('world-badge');
    expect(badge).toHaveTextContent(/^Test worldNot primary$/);
    expect(badge).toHaveAttribute('title', 'Test world (Not primary)');
  });

  it('makes "Not primary" the warning icon below md, keeping the name and the label', async () => {
    setViewportWidth(767);
    renderBadge(answering(twoWorlds('test')));
    const badge = await screen.findByRole('link', {
      name: 'Active world: Test world, not primary',
    });
    expect(badge).toHaveTextContent(/^Test world$/);
    expect(screen.getByTestId('world-badge-name')).toHaveTextContent('Test world');
    expect(screen.getByTestId('world-badge-warning-icon')).toHaveAttribute('aria-hidden', 'true');
    expect(badge).toHaveAttribute('title', 'Test world (Not primary)');
    expect(badge).toHaveClass('text-warning');
  });

  it('shows the text again when the window widens to md', async () => {
    setViewportWidth(320);
    renderBadge(answering(twoWorlds('test')));
    const badge = await screen.findByTestId('world-badge');
    expect(badge).not.toHaveTextContent('Not primary');
    act(() => setViewportWidth(1024));
    expect(badge).toHaveTextContent('Not primary');
  });

  it('keeps the last world, marked as stale, when a later poll fails', async () => {
    const { queryClient } = renderBadge(
      answeringOnceThen(twoWorlds('test'), () => Promise.reject(new Error('unreachable')))
    );
    const badge = await screen.findByTestId('world-badge');
    expect(badge).not.toHaveAttribute('data-stale');
    expect(screen.queryByTestId('world-badge-stale-icon')).not.toBeInTheDocument();

    await pollAgain(queryClient);

    expect(screen.getByTestId('world-badge')).toBe(badge);
    expect(badge).toHaveAttribute('data-stale', 'true');
    expect(badge).toHaveClass('opacity-60', 'text-warning');
    expect(badge).toHaveTextContent('Test world');
    expect(badge).toHaveAccessibleName(
      'Active world: Test world, not primary, last known, connection lost'
    );
    expect(badge).toHaveAttribute(
      'title',
      'Test world (Not primary) (last known, connection lost, retrying)'
    );
    expect(screen.getByTestId('world-badge-stale-icon')).toHaveAttribute('aria-hidden', 'true');
  });

  it('below md, marks a stale world by dimming it, keeping the room for the name', async () => {
    setViewportWidth(320);
    const { queryClient } = renderBadge(
      answeringOnceThen(twoWorlds('test'), () => Promise.reject(new Error('unreachable')))
    );
    await screen.findByTestId('world-badge');
    await pollAgain(queryClient);

    const badge = screen.getByRole('link', {
      name: 'Active world: Test world, not primary, last known, connection lost',
    });
    expect(badge).toHaveClass('opacity-60');
    expect(badge).toHaveTextContent(/^Test world$/);
    expect(screen.getByTestId('world-badge-warning-icon')).toBeInTheDocument();
    expect(screen.queryByTestId('world-badge-stale-icon')).not.toBeInTheDocument();
  });

  it('keeps the last world on a server error too (a 500 is not the damaged list)', async () => {
    const { queryClient } = renderBadge(
      answeringOnceThen(twoWorlds('main'), () =>
        Promise.resolve(refusal(500, 'INTERNAL_ERROR', 'Something broke'))
      )
    );
    await screen.findByTestId('world-badge');
    await pollAgain(queryClient);
    expect(screen.getByRole('link', { name: /^Active world: Main world, last known/ })).toHaveClass(
      'opacity-60'
    );
  });

  it('is back to normal on the next good poll', async () => {
    let failing = false;
    const { queryClient } = renderBadge(() =>
      failing
        ? Promise.reject(new Error('unreachable'))
        : Promise.resolve(worldsResponse(twoWorlds('test')))
    );
    await screen.findByTestId('world-badge');
    failing = true;
    await pollAgain(queryClient);
    expect(screen.getByTestId('world-badge')).toHaveAttribute('data-stale', 'true');

    failing = false;
    await pollAgain(queryClient);
    const badge = screen.getByTestId('world-badge');
    expect(badge).not.toHaveAttribute('data-stale');
    expect(badge).not.toHaveClass('opacity-60');
    expect(badge).toHaveAccessibleName('Active world: Test world, not primary');
    expect(screen.queryByTestId('world-badge-stale-icon')).not.toBeInTheDocument();
  });

  it('hides the last world when the list turns out damaged (WORLDS_INVALID), as decided', async () => {
    const { queryClient } = renderBadge(
      answeringOnceThen(twoWorlds('test'), () =>
        Promise.resolve(
          refusal(
            502,
            'WORLDS_INVALID',
            'The worlds list cannot be read (bad); it is left as it is'
          )
        )
      )
    );
    await screen.findByTestId('world-badge');
    await pollAgain(queryClient);
    expect(screen.queryByTestId('world-badge')).not.toBeInTheDocument();
  });

  it('shows nothing when the worlds list cannot be read (502)', async () => {
    const { queryClient } = renderBadge(() =>
      Promise.resolve(
        refusal(502, 'WORLDS_INVALID', 'The worlds list cannot be read (bad); it is left as it is')
      )
    );
    await readSettled(queryClient);
    expect(screen.queryByTestId('world-badge')).not.toBeInTheDocument();
  });

  it('shows nothing for an answer without a list, or without the active world in it', async () => {
    const { queryClient } = renderBadge(() =>
      Promise.resolve({
        ok: true,
        json: () => Promise.resolve({ status: 'ok', data: { mods: [] } }),
      })
    );
    await readSettled(queryClient);
    expect(screen.queryByTestId('world-badge')).not.toBeInTheDocument();
  });
});
