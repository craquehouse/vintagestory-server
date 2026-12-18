/**
 * Story 31.4: the Delete dialog (Epic 31 ADR-7 decision 5).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { refusal, twoWorlds, world, worldsResponse } from '../../../tests/worlds';
import { DeleteWorldDialog } from './DeleteWorldDialog';

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}));

let requests: { url: string; method: string }[];
let answer: () => unknown;

const TARGET = world({ id: 'spring', name: 'Spring Test' });

function renderDialog() {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method) {
        requests.push({ url, method: init.method });
        return Promise.resolve(answer());
      }
      return Promise.resolve(worldsResponse(twoWorlds()));
    })
  );
  const onClose = vi.fn();
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      <DeleteWorldDialog world={TARGET} onClose={onClose} />
    </QueryClientProvider>
  );
  return { onClose };
}

const field = () => screen.getByLabelText('Type Spring Test to confirm');
const submit = () => screen.getByTestId('delete-world-submit');

describe('DeleteWorldDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    import.meta.env.VITE_API_KEY = 'test-api-key';
    import.meta.env.VITE_API_BASE_URL = '';
    requests = [];
    answer = () => worldsResponse(twoWorlds());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('lists what is removed and what stays', () => {
    renderDialog();
    const dialog = screen.getByRole('dialog');
    expect(screen.getByRole('heading', { name: 'Delete Spring Test?' })).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      'its game data: the save, mods, mod settings, serverconfig.json, whitelist, bans and roles, logs and backups'
    );
    expect(dialog).toHaveTextContent(
      'its manager state: the mod list, config history, pending game settings and player history'
    );
    expect(dialog).toHaveTextContent(
      'Player notes stay: they are shared by every world. This cannot be undone.'
    );
    expect(submit()).toHaveClass('bg-destructive');
  });

  it.each([
    '',
    'Spring',
    'spring test',
    'SPRING TEST',
    'Spring Test ',
    ' Spring Test',
    'Spring Test!',
  ])('keeps Delete disabled for %j', async (text) => {
    const user = userEvent.setup();
    renderDialog();
    if (text) await user.type(field(), text);
    expect(submit()).toBeDisabled();
  });

  it('deletes with the id as confirm once the exact name is typed, and closes', async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();
    await user.type(field(), 'Spring Test');
    expect(submit()).toBeEnabled();
    await user.click(submit());

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(requests).toEqual([
      { url: '/api/v1alpha1/worlds/spring?confirm=spring', method: 'DELETE' },
    ]);
    expect(toast.success).toHaveBeenCalledWith('World "Spring Test" deleted');
  });

  it.each([
    ['WORLD_PROTECTED', 409, 'The active world cannot be deleted; switch to another'],
    ['WORLD_PROTECTED', 409, 'A world that a new world is copied from cannot be deleted'],
    ['WORLD_BUSY', 409, "This world's last delete is still being cleaned up; try again soon"],
    ['WORLD_CONFIRM_MISMATCH', 422, 'To delete a world, send its id as confirm'],
  ])('shows %s in the dialog', async (code, status, message) => {
    answer = () => refusal(status, code, message);
    const user = userEvent.setup();
    const { onClose } = renderDialog();
    await user.type(field(), 'Spring Test');
    await user.click(submit());

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(onClose).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});
