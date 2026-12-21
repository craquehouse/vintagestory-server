/**
 * Story 34.6: the Installed tab's "Import modpack…" button (Epic 34 ADR-5 decisions 3, 5).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ImportModpackButton } from './ImportModpackButton';
import { seedRole } from '../../../tests/role';
import { twoWorlds, worldsResponse } from '../../../tests/worlds';

/** The requests sent; the dialog reads the worlds list to notice another active world. */
const requests = (): string[] => vi.mocked(globalThis.fetch).mock.calls.map(([url]) => String(url));

function renderAs(role: 'admin' | 'monitor') {
  const queryClient = seedRole(new QueryClient(), role);
  render(
    <QueryClientProvider client={queryClient}>
      <ImportModpackButton />
    </QueryClientProvider>
  );
}

describe('ImportModpackButton', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => worldsResponse(twoWorlds()))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is "Import modpack…" for an Admin, as tall as the tab’s other buttons, and opens the dialog', async () => {
    const user = userEvent.setup();
    renderAs('admin');
    const button = screen.getByTestId('mods-import-modpack');
    expect(button).toHaveTextContent('Import modpack…');
    expect(button).toHaveClass('max-lg:h-11');
    expect(screen.queryByTestId('modpack-import-dialog')).not.toBeInTheDocument();
    await user.click(button);
    expect(screen.getByRole('heading', { name: 'Import a modpack' })).toBeInTheDocument();
    expect(screen.getByLabelText('Modpack file')).toBeInTheDocument();
    // Story 34.6 review: the worlds list is read; nothing about a modpack before a file is picked
    await waitFor(() => expect(requests()).toHaveLength(1));
    expect(requests()[0]).toMatch(/\/api\/v1alpha1\/worlds$/);
    expect(requests().some((url) => url.includes('/modpack'))).toBe(false);
  });

  it('is "Preview modpack…" for a Monitor (ADR-5 decision 5)', async () => {
    const user = userEvent.setup();
    renderAs('monitor');
    const button = screen.getByTestId('mods-import-modpack');
    expect(button).toHaveTextContent('Preview modpack…');
    await user.click(button);
    expect(screen.getByRole('heading', { name: 'Preview a modpack' })).toBeInTheDocument();
    await waitFor(() => expect(requests()).toHaveLength(1));
  });
});
