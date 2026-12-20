/**
 * Story 34.6: the Installed tab's "Import modpack…" button (Epic 34 ADR-5 decisions 3, 5).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ImportModpackButton } from './ImportModpackButton';
import { seedRole } from '../../../tests/role';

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
    vi.stubGlobal('fetch', vi.fn());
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
    // Nothing is asked before a file is picked
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('is "Preview modpack…" for a Monitor (ADR-5 decision 5)', async () => {
    const user = userEvent.setup();
    renderAs('monitor');
    const button = screen.getByTestId('mods-import-modpack');
    expect(button).toHaveTextContent('Preview modpack…');
    await user.click(button);
    expect(screen.getByRole('heading', { name: 'Preview a modpack' })).toBeInTheDocument();
  });
});
