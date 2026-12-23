import { Suspense } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { pageChunk, type LazyPage } from './lazy-page';

const chunk = {
  First: () => <p>first page</p>,
  Second: () => <p>second page</p>,
};

function renderPage(Page: LazyPage) {
  return render(
    <Suspense fallback={<p>loading</p>}>
      <Page />
    </Suspense>
  );
}

describe('pageChunk (Story 36.1)', () => {
  it('shows the fallback, then the page, when the chunk was not preloaded', async () => {
    const First = pageChunk(async () => chunk)((m) => m.First);
    renderPage(First);

    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(await screen.findByText('first page')).toBeInTheDocument();
  });

  it('renders a preloaded page at once, without the fallback', async () => {
    const First = pageChunk(async () => chunk)((m) => m.First);
    await First.preload();
    renderPage(First);

    expect(screen.queryByText('loading')).not.toBeInTheDocument();
    expect(screen.getByText('first page')).toBeInTheDocument();
  });

  it('makes every page of the chunk ready when one is preloaded', async () => {
    const page = pageChunk(async () => chunk);
    const First = page((m) => m.First);
    const Second = page((m) => m.Second);
    await First.preload();
    renderPage(Second);

    expect(screen.getByText('second page')).toBeInTheDocument();
  });

  it('keeps the page mounted when the chunk is preloaded again', async () => {
    const First = pageChunk(async () => chunk)((m) => m.First);
    const view = renderPage(First);
    const shown = await screen.findByText('first page');
    await First.preload();
    view.rerender(
      <Suspense fallback={<p>loading</p>}>
        <First />
      </Suspense>
    );

    expect(screen.getByText('first page')).toBe(shown);
  });

  it('can load the chunk when rendered after a preload that failed', async () => {
    const load = vi.fn(async () => chunk).mockRejectedValueOnce(new Error('offline'));
    const First = pageChunk(load)((m) => m.First);

    await expect(First.preload()).rejects.toThrow('offline');
    renderPage(First);
    expect(await screen.findByText('first page')).toBeInTheDocument();
  });
});
