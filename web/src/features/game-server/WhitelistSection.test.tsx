import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import type { ReactNode } from 'react';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from 'sonner';
import { handleApiError } from '@/api/error-handler';
import { WhitelistSection } from './WhitelistSection';

// Story 27.6: the whitelist on the Players page

const WHITELIST = [
  { name: 'CraqueHead', uid: 'u1', expired: false },
  { name: 'oldfriend', uid: 'u2', expired: true },
];
const PLAYERS = [
  {
    name: 'CraqueHead',
    uid: 'u1',
    last_joined: '11/19/2026 17:32',
    online: true,
    whitelisted: true,
    banned: false,
  },
  {
    name: 'Newcomer',
    uid: 'u3',
    last_joined: '11/20/2026 10:00',
    online: false,
    whitelisted: false,
    banned: false,
  },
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
  // The app's global mutation error toast, as in api/query-client.ts (review M1)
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

describe('WhitelistSection (Story 27.6)', () => {
  const originalFetch = globalThis.fetch;
  const fetchMock = vi.fn();
  let change: () => unknown;

  beforeEach(() => {
    vi.clearAllMocks();
    change = () => ok({ name: 'Newcomer', changed: true, entry: null });
    fetchMock.mockReset();
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'POST' || init?.method === 'DELETE') return Promise.resolve(change());
      if (url.endsWith('/players/whitelist')) return Promise.resolve(ok({ entries: WHITELIST }));
      if (url.endsWith('/players')) return Promise.resolve(ok({ players: PLAYERS }));
      return Promise.reject(new Error(`unexpected ${url}`));
    });
    globalThis.fetch = fetchMock;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('lists each player with Online and Expired', async () => {
    render(<WhitelistSection canChange running />, { wrapper });

    const entries = await screen.findAllByTestId('whitelist-entry');
    expect(entries).toHaveLength(2);
    await waitFor(() => expect(within(entries[0]).getByText('Online')).toBeInTheDocument());
    expect(within(entries[0]).queryByText('Expired')).not.toBeInTheDocument();
    expect(within(entries[1]).getByText('Expired')).toBeInTheDocument();
  });

  it('suggests players who joined and are not listed', async () => {
    render(<WhitelistSection canChange running />, { wrapper });

    await waitFor(() => {
      const options = screen.getByTestId('whitelist-suggestions').querySelectorAll('option');
      expect([...options].map((o) => o.value)).toEqual(['Newcomer']);
    });
    expect(screen.getByTestId('whitelist-add-input')).toHaveAttribute(
      'list',
      screen.getByTestId('whitelist-suggestions').id
    );
  });

  it('adds a typed name and clears the field', async () => {
    const user = userEvent.setup();
    render(<WhitelistSection canChange running />, { wrapper });

    await user.type(screen.getByLabelText('Player name'), ' Newcomer {Enter}');

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Newcomer whitelisted'));
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(String(post?.[0])).toMatch(/\/api\/v1alpha1\/players\/whitelist$/);
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ name: 'Newcomer' });
    expect(screen.getByLabelText('Player name')).toHaveValue('');
  });

  it('says when a player was already listed', async () => {
    const user = userEvent.setup();
    change = () => ok({ name: 'CraqueHead', changed: false, entry: WHITELIST[0] });
    render(<WhitelistSection canChange running />, { wrapper });

    await user.type(screen.getByLabelText('Player name'), 'CraqueHead');
    await user.click(screen.getByTestId('whitelist-add'));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('CraqueHead was already whitelisted')
    );
  });

  it('shows the API error next to the field and keeps the name', async () => {
    const user = userEvent.setup();
    change = () => refused(404, 'PLAYER_NOT_FOUND', 'The game server found no player');
    render(<WhitelistSection canChange running />, { wrapper });

    await user.type(screen.getByLabelText('Player name'), 'nobody{Enter}');

    expect(await screen.findByTestId('whitelist-add-error')).toHaveTextContent(
      'The game server found no player'
    );
    expect(screen.getByLabelText('Player name')).toHaveValue('nobody');
    expect(screen.getByLabelText('Player name')).toHaveAttribute('aria-invalid', 'true');
    // Shown once, next to the field: no global toast as well (review M1)
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('shows a failed remove next to the list, once', async () => {
    const user = userEvent.setup();
    change = () =>
      refused(409, 'PLAYER_COMMAND_NEEDS_RUNNING_SERVER', 'Players can be changed only while');
    render(<WhitelistSection canChange running />, { wrapper });

    await user.click(
      await screen.findByRole('button', { name: 'Remove oldfriend from the whitelist' })
    );
    await user.click(
      within(await screen.findByTestId('whitelist-remove-confirm')).getByRole('button', {
        name: 'Remove',
      })
    );

    expect(await screen.findByTestId('whitelist-remove-error')).toHaveTextContent(
      'Could not remove oldfriend: Players can be changed only while'
    );
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('keeps the last list when a later read fails', async () => {
    let fail = false;
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith('/players/whitelist'))
        return Promise.resolve(
          fail ? refused(502, 'PLAYER_FILE_INVALID', 'unreadable') : ok({ entries: WHITELIST })
        );
      return Promise.resolve(ok({ players: PLAYERS }));
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <WhitelistSection canChange running />
      </QueryClientProvider>
    );
    expect(await screen.findAllByTestId('whitelist-entry')).toHaveLength(2);

    fail = true;
    await queryClient.refetchQueries();

    expect(await screen.findByTestId('whitelist-error')).toHaveTextContent(
      'Could not read the whitelist: unreadable Showing the last list read.'
    );
    expect(screen.getByTestId('whitelist-error')).not.toHaveAttribute('role', 'alert');
    expect(screen.getAllByTestId('whitelist-entry')).toHaveLength(2);
  });

  it('says when the whitelist cannot be read at all', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.endsWith('/players/whitelist')
          ? refused(502, 'PLAYER_FILE_INVALID', 'unreadable')
          : ok({ players: [] })
      )
    );
    render(<WhitelistSection canChange running />, { wrapper });

    expect(await screen.findByTestId('whitelist-error')).toHaveTextContent(
      'Could not read the whitelist: unreadable'
    );
    expect(screen.queryByTestId('whitelist-empty')).not.toBeInTheDocument();
  });

  it('removes a player after confirming', async () => {
    const user = userEvent.setup();
    change = () => ok({ name: 'oldfriend', changed: true, entry: null });
    render(<WhitelistSection canChange running />, { wrapper });

    await user.click(
      await screen.findByRole('button', { name: 'Remove oldfriend from the whitelist' })
    );
    const dialog = await screen.findByTestId('whitelist-remove-confirm');
    expect(dialog).toHaveTextContent('oldfriend can no longer join while the whitelist applies.');
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('oldfriend removed from the whitelist')
    );
    const del = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE');
    expect(String(del?.[0])).toMatch(/\/players\/whitelist\/oldfriend$/);
  });

  it('cancelling the confirmation removes nothing', async () => {
    const user = userEvent.setup();
    render(<WhitelistSection canChange running />, { wrapper });

    await user.click(
      await screen.findByRole('button', { name: 'Remove oldfriend from the whitelist' })
    );
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
  });

  it('disables changes while the server is not running, saying why', async () => {
    render(<WhitelistSection canChange running={false} />, { wrapper });

    await screen.findAllByTestId('whitelist-entry');
    expect(screen.getByLabelText('Player name')).toBeDisabled();
    expect(screen.getByTestId('whitelist-add')).toBeDisabled();
    for (const button of screen.getAllByTestId('whitelist-remove')) {
      expect(button).toBeDisabled();
    }
    const note = screen.getByTestId('whitelist-needs-running');
    expect(note).toHaveTextContent('Changes need the server to be running.');
    expect(screen.getByLabelText('Player name')).toHaveAttribute('aria-describedby', note.id);
  });

  it('shows Monitor the list without change controls', async () => {
    render(<WhitelistSection canChange={false} running />, { wrapper });

    expect(await screen.findAllByTestId('whitelist-entry')).toHaveLength(2);
    expect(screen.queryByTestId('whitelist-add-form')).not.toBeInTheDocument();
    expect(screen.queryByTestId('whitelist-remove')).not.toBeInTheDocument();
  });

  it('says when no one is whitelisted', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(url.endsWith('/whitelist') ? ok({ entries: [] }) : ok({ players: [] }))
    );
    render(<WhitelistSection canChange running />, { wrapper });

    expect(await screen.findByTestId('whitelist-empty')).toHaveTextContent(
      'No players are whitelisted.'
    );
  });

  it('shows which player is being removed', async () => {
    const user = userEvent.setup();
    let answer: (value: unknown) => void = () => {};
    change = () => new Promise((resolve) => (answer = resolve));
    render(<WhitelistSection canChange running />, { wrapper });

    await user.click(
      await screen.findByRole('button', { name: 'Remove oldfriend from the whitelist' })
    );
    await user.click(
      within(await screen.findByTestId('whitelist-remove-confirm')).getByRole('button', {
        name: 'Remove',
      })
    );

    const [first, second] = screen.getAllByTestId('whitelist-remove');
    const [pending, other] = [second, first];
    expect(pending).toHaveTextContent('Removing…');
    expect(pending).toHaveAccessibleName('Removing oldfriend…');
    expect(pending.querySelector('.animate-spin')).toBeInTheDocument();
    expect(other).toHaveTextContent(/^Remove$/);
    expect(other).toBeDisabled();

    answer(ok({ name: 'oldfriend', changed: true, entry: null }));
    await waitFor(() => expect(pending).toHaveTextContent(/^Remove$/));
  });

  it('counts and filters the players', async () => {
    const user = userEvent.setup();
    render(<WhitelistSection canChange={false} running />, { wrapper });

    expect(await screen.findByTestId('whitelist-count')).toHaveTextContent('2 players');
    await user.type(screen.getByLabelText('Filter whitelisted players'), ' OLD');

    expect(screen.getByTestId('whitelist-count')).toHaveTextContent('1 of 2 players');
    expect(screen.getAllByTestId('whitelist-entry')).toHaveLength(1);
    expect(screen.getByTestId('whitelist-entry')).toHaveTextContent('oldfriend');

    await user.type(screen.getByLabelText('Filter whitelisted players'), 'zzz');
    expect(screen.getByTestId('whitelist-count')).toHaveTextContent('0 of 2 players');
    expect(screen.queryByTestId('whitelist-entries')).not.toBeInTheDocument();
  });

  it('counts one player without a filter', async () => {
    fetchMock.mockImplementation((url: string) =>
      Promise.resolve(
        url.endsWith('/whitelist') ? ok({ entries: [WHITELIST[0]] }) : ok({ players: [] })
      )
    );
    render(<WhitelistSection canChange running />, { wrapper });

    expect(await screen.findByTestId('whitelist-count')).toHaveTextContent('1 player');
    expect(screen.queryByTestId('whitelist-filter')).not.toBeInTheDocument();
  });

  it('links to the server controls while the server is not running', async () => {
    render(<WhitelistSection canChange running={false} />, { wrapper });

    expect(await screen.findByRole('link', { name: 'Go to the server controls' })).toHaveAttribute(
      'href',
      '/'
    );
  });
});
