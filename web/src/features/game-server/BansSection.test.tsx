import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import type { ReactNode } from 'react';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from 'sonner';
import { handleApiError } from '@/api/error-handler';
import { BansSection, banUntilLabel } from './BansSection';

// Story 27.7: bans on the Players page

const BANS = [
  { name: 'Griefer', uid: 'u1', until: null, reason: 'griefing the spawn', expired: false },
  {
    name: 'Shortie',
    uid: 'u2',
    until: '2026-12-01T18:50:29+00:00',
    reason: null,
    expired: true,
  },
];
const PLAYERS = [
  { name: 'Griefer', uid: 'u1', last_joined: '', online: false, whitelisted: false, banned: true },
  { name: 'Newcomer', uid: 'u3', last_joined: '', online: true, whitelisted: true, banned: false },
];

function ok(data: unknown) {
  return { ok: true, json: () => Promise.resolve({ status: 'ok', data }) };
}

function refused(status: number, code: string, message: string) {
  return {
    ok: false,
    status,
    statusText: 'Error',
    json: () => Promise.resolve({ detail: { code, message } }),
  };
}

function wrapper({ children }: { children: ReactNode }) {
  // With the app's global mutation error toast, as in api/query-client.ts
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false, onError: (error) => handleApiError(error) },
    },
  });
  return (
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
}

describe('BansSection (Story 27.7)', () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = vi.fn();
  let change: () => unknown;

  beforeEach(() => {
    vi.clearAllMocks();
    change = () => ok({ name: 'Newcomer', changed: true, entry: null });
    fetchMock.mockReset();
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'POST' || init?.method === 'DELETE') return Promise.resolve(change());
      if (url.endsWith('/players/bans')) return Promise.resolve(ok({ entries: BANS }));
      if (url.endsWith('/players')) return Promise.resolve(ok({ players: PLAYERS }));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    globalThis.fetch = fetchMock;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const posted = () => {
    const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    return call ? JSON.parse(String(call[1]?.body)) : undefined;
  };

  it('lists each ban with its end and reason', async () => {
    render(<BansSection canChange running />, { wrapper });

    const [griefer, shortie] = await screen.findAllByTestId('ban-entry');
    expect(within(griefer).getByTestId('ban-until')).toHaveTextContent('Permanent');
    expect(within(griefer).getByTestId('ban-reason')).toHaveTextContent('griefing the spawn');
    expect(within(shortie).getByTestId('ban-until')).toHaveTextContent(/^Until /);
    expect(within(shortie).getByText('Expired')).toBeInTheDocument();
    expect(within(shortie).queryByTestId('ban-reason')).not.toBeInTheDocument();
  });

  it('bans for some days with a reason', async () => {
    const user = userEvent.setup();
    render(<BansSection canChange running />, { wrapper });

    await user.click(await screen.findByTestId('ban-open'));
    const dialog = await screen.findByTestId('ban-dialog');
    expect(dialog).toHaveTextContent('A banned player who is online is disconnected.');
    await user.type(within(dialog).getByLabelText('Player name'), 'Newcomer');
    await user.type(within(dialog).getByLabelText(/Reason/), ' spam ');
    await user.type(within(dialog).getByLabelText(/Days/), '7');
    await user.click(within(dialog).getByRole('button', { name: 'Ban Newcomer for 7 days' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Newcomer banned'));
    expect(posted()).toEqual({ name: 'Newcomer', reason: 'spam', days: 7 });
    await waitFor(() => expect(screen.queryByTestId('ban-dialog')).not.toBeInTheDocument());
  });

  it('bans permanently without a reason', async () => {
    const user = userEvent.setup();
    render(<BansSection canChange running />, { wrapper });

    await user.click(await screen.findByTestId('ban-open'));
    await user.type(screen.getByTestId('ban-name'), 'Newcomer');
    await user.click(screen.getByRole('button', { name: 'Ban Newcomer permanently' }));

    await waitFor(() => expect(posted()).toEqual({ name: 'Newcomer' }));
  });

  it('suggests players who are not banned', async () => {
    const user = userEvent.setup();
    render(<BansSection canChange running />, { wrapper });

    await user.click(await screen.findByTestId('ban-open'));

    await waitFor(() => {
      const options = screen.getByTestId('ban-suggestions').querySelectorAll('option');
      expect([...options].map((o) => o.value)).toEqual(['Newcomer']);
    });
  });

  it.each(['0', '3651', '1.5', '-1', '3o', '1e3', 'thirty'])(
    'refuses %s days before sending',
    async (value) => {
      const user = userEvent.setup();
      render(<BansSection canChange running />, { wrapper });

      await user.click(await screen.findByTestId('ban-open'));
      await user.type(screen.getByTestId('ban-name'), 'Newcomer');
      await user.type(screen.getByTestId('ban-days'), value);

      const invalid = screen.getByTestId('ban-days-invalid');
      expect(screen.getByTestId('ban-days')).toHaveAttribute('aria-describedby', invalid.id);
      expect(screen.getByTestId('ban-confirm')).toBeDisabled();
      // Review L1: the button never says "permanently" for a value that is not empty
      expect(screen.getByTestId('ban-confirm')).toHaveTextContent('Ban Newcomer');
      expect(screen.getByTestId('ban-confirm')).not.toHaveTextContent('permanently');
      expect(posted()).toBeUndefined();
    }
  );

  it('shows the API error in the dialog and keeps the input', async () => {
    const user = userEvent.setup();
    change = () => refused(404, 'PLAYER_NOT_FOUND', 'The game server found no player');
    render(<BansSection canChange running />, { wrapper });

    await user.click(await screen.findByTestId('ban-open'));
    await user.type(screen.getByTestId('ban-name'), 'nobody');
    await user.click(screen.getByTestId('ban-confirm'));

    expect(await screen.findByTestId('ban-error')).toHaveTextContent(
      'The game server found no player'
    );
    expect(screen.getByTestId('ban-name')).toHaveValue('nobody');
    expect(screen.getByTestId('ban-name')).toHaveAttribute(
      'aria-describedby',
      screen.getByTestId('ban-error').id
    );
    expect(toast.error).not.toHaveBeenCalled();

    // Review L2: editing any field clears it
    await user.type(screen.getByTestId('ban-days'), '2');
    expect(screen.queryByTestId('ban-error')).not.toBeInTheDocument();
  });

  it('stays open while the ban is being sent', async () => {
    const user = userEvent.setup();
    let answer: (value: unknown) => void = () => {};
    change = () => new Promise((resolve) => (answer = resolve));
    render(<BansSection canChange running />, { wrapper });

    await user.click(await screen.findByTestId('ban-open'));
    await user.type(screen.getByTestId('ban-name'), 'Newcomer');
    await user.click(screen.getByTestId('ban-confirm'));
    await user.keyboard('{Escape}');

    expect(screen.getByTestId('ban-dialog')).toBeInTheDocument();
    expect(screen.getByTestId('ban-confirm')).toHaveTextContent('Banning…');
    answer(ok({ name: 'Newcomer', changed: true, entry: null }));
    await waitFor(() => expect(screen.queryByTestId('ban-dialog')).not.toBeInTheDocument());

    // Opened again, the fields are empty
    await user.click(screen.getByTestId('ban-open'));
    expect(screen.getByTestId('ban-name')).toHaveValue('');
    expect(screen.getByTestId('ban-days')).toHaveValue('');
  });

  it('shows a failed unban next to the list', async () => {
    const user = userEvent.setup();
    change = () => refused(502, 'PLAYER_COMMAND_FAILED', 'The game server did not answer in time');
    render(<BansSection canChange running />, { wrapper });

    await user.click(await screen.findByRole('button', { name: 'Unban Griefer' }));
    await user.click(
      within(await screen.findByTestId('ban-unban-confirm')).getByRole('button', {
        name: 'Unban',
      })
    );

    expect(await screen.findByTestId('ban-unban-error')).toHaveTextContent(
      'Could not unban Griefer: The game server did not answer in time'
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('unbans after confirming', async () => {
    const user = userEvent.setup();
    change = () => ok({ name: 'Griefer', changed: true, entry: null });
    render(<BansSection canChange running />, { wrapper });

    await user.click(await screen.findByRole('button', { name: 'Unban Griefer' }));
    const dialog = await screen.findByTestId('ban-unban-confirm');
    expect(dialog).toHaveTextContent('Griefer can join again');
    await user.click(within(dialog).getByRole('button', { name: 'Unban' }));

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Griefer unbanned'));
    const del = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(String(del?.[0])).toMatch(/\/players\/bans\/Griefer$/);
  });

  it('disables changes while the server is not running', async () => {
    render(<BansSection canChange running={false} />, { wrapper });

    await screen.findAllByTestId('ban-entry');
    expect(screen.getByTestId('ban-open')).toBeDisabled();
    for (const button of screen.getAllByTestId('ban-unban')) expect(button).toBeDisabled();
    expect(screen.getByTestId('bans-needs-running')).toHaveTextContent(
      'Changes need the server to be running.'
    );
  });

  it('shows Monitor the bans only', async () => {
    render(<BansSection canChange={false} running />, { wrapper });

    expect(await screen.findAllByTestId('ban-entry')).toHaveLength(2);
    expect(screen.queryByTestId('ban-open')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ban-unban')).not.toBeInTheDocument();
  });

  it('labels the end of a ban', () => {
    expect(banUntilLabel({ until: null })).toBe('Permanent');
    expect(banUntilLabel({ until: '2026-12-01T18:50:29+00:00' })).toMatch(/^Until /);
  });

  it('shows which player is being unbanned', async () => {
    const user = userEvent.setup();
    let answer: (value: unknown) => void = () => {};
    change = () => new Promise((resolve) => (answer = resolve));
    render(<BansSection canChange running />, { wrapper });

    await user.click(await screen.findByRole('button', { name: 'Unban Griefer' }));
    await user.click(
      within(await screen.findByTestId('ban-unban-confirm')).getByRole('button', { name: 'Unban' })
    );

    const [first, second] = screen.getAllByTestId('ban-unban');
    const [pending, other] = [first, second];
    expect(pending).toHaveTextContent('Unbanning…');
    expect(pending).toHaveAccessibleName('Unbanning Griefer…');
    expect(pending.querySelector('.animate-spin')).toBeInTheDocument();
    expect(other).toHaveTextContent(/^Unban$/);
    expect(other).toBeDisabled();

    answer(ok({ name: 'Griefer', changed: true, entry: null }));
    await waitFor(() => expect(pending).toHaveTextContent(/^Unban$/));
  });

  it('counts the bans and filters them by player or reason', async () => {
    const user = userEvent.setup();
    render(<BansSection canChange={false} running />, { wrapper });

    expect(await screen.findByTestId('bans-count')).toHaveTextContent('2 bans');
    const filter = screen.getByLabelText('Filter bans by player or reason');
    await user.type(filter, 'short');
    expect(screen.getByTestId('ban-entry')).toHaveTextContent('Shortie');

    await user.clear(filter);
    await user.type(filter, 'the SPAWN');
    expect(screen.getByTestId('ban-entry')).toHaveTextContent('Griefer');
    expect(screen.getByTestId('bans-count')).toHaveTextContent('1 of 2 bans');
  });

  it('links to the server controls while the server is not running', async () => {
    render(<BansSection canChange running={false} />, { wrapper });

    expect(await screen.findByRole('link', { name: 'Go to the server controls' })).toHaveAttribute(
      'href',
      '/'
    );
  });

  it('offers common lengths and shows when the ban ends', async () => {
    const user = userEvent.setup();
    render(<BansSection canChange running />, { wrapper });
    await user.click(await screen.findByTestId('ban-open'));
    await user.type(screen.getByTestId('ban-name'), 'Newcomer');
    const preset = (name: string) =>
      within(screen.getByRole('group', { name: 'Ban length' })).getByRole('button', { name });

    expect(preset('Permanent')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('ban-ends')).toHaveTextContent('The ban does not end.');

    await user.click(preset('7 days'));
    expect(screen.getByTestId('ban-days')).toHaveValue('7');
    expect(preset('7 days')).toHaveAttribute('aria-pressed', 'true');
    expect(preset('Permanent')).toHaveAttribute('aria-pressed', 'false');
    const end = new Date(Date.now() + 7 * 24 * 3600_000).toLocaleDateString();
    expect(screen.getByTestId('ban-ends')).toHaveTextContent(`Ends ${end}`);
    expect(screen.getByTestId('ban-confirm')).toHaveTextContent('Ban Newcomer for 7 days');

    await user.click(preset('Permanent'));
    expect(screen.getByTestId('ban-days')).toHaveValue('');
    expect(screen.getByTestId('ban-confirm')).toHaveTextContent('Ban Newcomer permanently');
  });

  it('counts the characters left for the reason', async () => {
    const user = userEvent.setup();
    render(<BansSection canChange running />, { wrapper });
    await user.click(await screen.findByTestId('ban-open'));

    expect(screen.getByTestId('ban-reason-left')).toHaveTextContent('200 of 200 characters left');
    await user.type(screen.getByTestId('ban-reason-input'), 'spam');
    expect(screen.getByTestId('ban-reason-left')).toHaveTextContent('196 of 200 characters left');
  });
});
