import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FakePlayersApi, ok, refused, renderWithApi } from '@/test/players-page';
import { PlayersSection } from './PlayersSection';
import type { PrivateNotes } from './private-notes';

// Story 30.3: the Players section (Epic 30 ADR-5 decisions 1 to 5)

const NOW = new Date('2026-12-13T15:00:00Z');
const local = (iso: string) => new Date(iso).toLocaleString();

const KNOWN = [
  {
    name: 'Mossbeard',
    uid: 'u1',
    last_joined: '12/13/2026 13:00',
    online: true,
    whitelisted: true,
    banned: false,
  },
  {
    name: 'Fernhollow',
    uid: 'u2',
    last_joined: '12/10/2026 10:00',
    online: false,
    whitelisted: false,
    banned: true,
  },
  {
    name: 'Oldtimer',
    uid: 'u3',
    last_joined: '03/04/2025 21:07',
    online: false,
    whitelisted: false,
    banned: false,
  },
];
const HISTORY = {
  recording_since: '2026-12-01T08:00:00Z',
  players: [
    {
      uid: 'u1',
      name: 'Mossbeard',
      online: true,
      online_since: '2026-12-13T13:00:00Z',
      first_seen: '2026-12-01T08:00:00Z',
      last_seen: '2026-12-13T15:00:00Z',
      session_count: 3,
      total_seconds: 45210,
      sessions: [
        { joined_at: '2026-12-13T13:00:00Z', left_at: null },
        { joined_at: '2026-12-12T10:00:00Z', left_at: '2026-12-12T11:30:05Z' },
      ],
    },
    {
      uid: 'u2',
      name: 'Fernhollow',
      online: false,
      online_since: null,
      first_seen: '2026-12-10T10:00:00Z',
      last_seen: '2026-12-10T10:00:40Z',
      session_count: 1,
      total_seconds: 40,
      sessions: [{ joined_at: '2026-12-10T10:00:00Z', left_at: '2026-12-10T10:00:40Z' }],
    },
  ],
};

function notesOf(...notes: [uid: string, name: string, text: string][]): PrivateNotes {
  return {
    byUid: new Map(
      notes.map(([uid, name, text]) => [
        uid,
        { uid, name, text, updatedAt: '2026-12-01T10:00:00Z' },
      ])
    ),
    onEdit: vi.fn(),
  };
}

describe('PlayersSection', () => {
  let api: FakePlayersApi;

  beforeAll(() => {
    // jsdom lacks what the Radix select uses to open
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.releasePointerCapture ??= () => {};
  });

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    api = new FakePlayersApi();
    api.answers['GET /players'] = () => ok({ players: KNOWN });
    api.answers['GET /players/history'] = () => ok(HISTORY);
    api.install();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const rowOf = (name: string) => {
    const row = screen.getAllByTestId('player-entry').find((r) => r.textContent?.includes(name));
    if (!row) throw new Error(`no row for ${name}`);
    return within(row);
  };
  /** The section once history is joined in. */
  const ready = () => screen.findByTestId('players-recording-since');
  const order = () =>
    screen
      .getAllByTestId('player-toggle')
      .map(
        (row) => /Mossbeard|Fernhollow|Oldtimer|Stranger|Hermit/.exec(row.textContent ?? '')?.[0]
      );

  it('lists last seen, time played and marks, online first', async () => {
    renderWithApi(<PlayersSection />);
    await ready();

    expect(order()).toEqual(['Mossbeard', 'Fernhollow', 'Oldtimer']);
    const online = rowOf('Mossbeard');
    expect(online.getByText('Online')).toBeInTheDocument();
    expect(online.getByText('Whitelisted')).toBeInTheDocument();
    expect(online.getByTestId('player-last-seen')).toHaveTextContent('Joined 2 hours ago');
    expect(online.getByTestId('player-time-played')).toHaveTextContent(/^Played 12h 33m$/);

    const away = rowOf('Fernhollow');
    expect(away.getByText('Banned')).toBeInTheDocument();
    const age = away.getByText('3 days ago');
    expect(age).toHaveAttribute('datetime', '2026-12-10T10:00:40Z');
    expect(age).toHaveAttribute('title', local('2026-12-10T10:00:40Z'));
    expect(away.getByTestId('player-time-played')).toHaveTextContent('Played 40s');
  });

  it('shows the game’s own date as the game wrote it when nothing is recorded', async () => {
    renderWithApi(<PlayersSection />);
    await ready();

    const old = rowOf('Oldtimer');
    expect(old.getByTestId('player-last-seen')).toHaveTextContent(
      'Last joined 03/04/2025 21:07, server time'
    );
    expect(old.getByTestId('player-time-played')).toHaveTextContent('Time played not recorded yet');
  });

  it('says since when time is recorded', async () => {
    renderWithApi(<PlayersSection />);

    expect(await ready()).toHaveTextContent(
      `Time played is recorded since ${local('2026-12-01T08:00:00Z')}`
    );
  });

  it('says when nothing was recorded yet, and when no one has joined', async () => {
    api.answers['GET /players/history'] = () => ok({ recording_since: null, players: [] });
    api.answers['GET /players'] = () => ok({ players: [] });
    renderWithApi(<PlayersSection />);

    expect(await ready()).toHaveTextContent('No time played is recorded yet.');
    expect(await screen.findByTestId('players-empty')).toHaveTextContent(
      'No player has joined yet.'
    );
  });

  it('opens a row to the sessions with exact times and lengths', async () => {
    const user = userEvent.setup();
    renderWithApi(<PlayersSection />);
    await ready();

    const toggle = screen.getByRole('button', { name: /Mossbeard/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    toggle.focus();
    await user.keyboard('{Enter}');

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const details = rowOf('Mossbeard').getByTestId('player-details');
    expect(toggle).toHaveAttribute('aria-controls', details.id);
    expect(details).toBeVisible();
    const [first, second] = within(details).getAllByTestId('player-session');
    expect(first).toHaveTextContent(`${local('2026-12-13T13:00:00Z')} · 2h so far`);
    expect(second).toHaveTextContent(`${local('2026-12-12T10:00:00Z')} · 1h 30m 5s`);
    expect(details).toHaveTextContent('12 hours 33 minutes 30 seconds in 3 sessions');
    expect(within(details).getByTestId('player-sessions-older')).toHaveTextContent(
      'The newest 2 of 3. Single sessions are kept for one year, totals for good.'
    );
    expect(details).toHaveTextContent("The game's own last join date: 12/13/2026 13:00");

    await user.keyboard('{Enter}');
    expect(details).not.toBeVisible();
  });

  it('keeps a row open when the list is read again', async () => {
    const user = userEvent.setup();
    const { queryClient } = renderWithApi(<PlayersSection />);
    await ready();
    await user.click(screen.getByRole('button', { name: /Fernhollow/ }));

    api.answers['GET /players/history'] = () =>
      ok({ ...HISTORY, players: [{ ...HISTORY.players[1], total_seconds: 100 }] });
    await queryClient.refetchQueries();

    await waitFor(() =>
      expect(rowOf('Fernhollow').getByTestId('player-details')).toHaveTextContent(
        '1 minute 40 seconds in 1 session'
      )
    );
  });

  it('lists a player without a UID by name, without a note control', async () => {
    const user = userEvent.setup();
    api.answers['GET /players/history'] = () =>
      ok({
        ...HISTORY,
        players: [{ ...HISTORY.players[1], uid: null, name: 'Stranger' }],
      });
    renderWithApi(<PlayersSection notes={notesOf()} />);
    await ready();

    const row = rowOf('Stranger');
    expect(row.getByTestId('player-time-played')).toHaveTextContent('Played 40s');
    expect(row.queryByTestId('player-note-edit')).not.toBeInTheDocument();
    await user.click(row.getByTestId('player-toggle'));
    expect(row.getByTestId('player-no-uid')).toHaveTextContent(
      'A private note can be added once it is.'
    );
  });

  it('sorts by each column in either direction', async () => {
    const user = userEvent.setup();
    renderWithApi(<PlayersSection />);
    await ready();

    await user.click(screen.getByRole('button', { name: /Order: Newest first/ }));
    expect(order()).toEqual(['Oldtimer', 'Fernhollow', 'Mossbeard']);

    await user.click(screen.getByRole('combobox', { name: 'Sort by' }));
    await user.click(await screen.findByRole('option', { name: 'Name' }));
    expect(order()).toEqual(['Fernhollow', 'Mossbeard', 'Oldtimer']);
    expect(screen.getByTestId('players-sort-direction')).toHaveTextContent('A to Z');

    await user.click(screen.getByRole('combobox', { name: 'Sort by' }));
    await user.click(await screen.findByRole('option', { name: 'Time played' }));
    expect(screen.getByTestId('players-sort-direction')).toHaveTextContent('Most first');
    expect(order()).toEqual(['Mossbeard', 'Fernhollow', 'Oldtimer']);
  });

  it('shows notes as the plain text typed and finds players by them', async () => {
    const user = userEvent.setup();
    const text = '<b>Ann</b> **from work**\n  second line';
    const notes = notesOf(['u2', 'Fernhollow', text]);
    renderWithApi(<PlayersSection notes={notes} />);
    await ready();

    const note = screen.getByTestId('player-note-text');
    expect(note.textContent).toBe(text);
    expect(note.children).toHaveLength(0);
    expect(note).toHaveClass('whitespace-pre-wrap', 'wrap-anywhere');

    await user.type(screen.getByLabelText('Filter players by name or note'), 'FROM WORK');
    expect(order()).toEqual(['Fernhollow']);
    expect(screen.getByTestId('players-count')).toHaveTextContent('1 of 3 players');
  });

  it('lists a noted player the game lists nowhere', async () => {
    const user = userEvent.setup();
    const notes = notesOf(['u9', 'Hermit', 'moved away']);
    renderWithApi(<PlayersSection notes={notes} />);
    await ready();

    const row = rowOf('Hermit');
    expect(row.getByTestId('player-last-seen')).toHaveTextContent('Last seen not known');
    const edit = row.getByRole('button', { name: 'Edit note on Hermit' });
    await user.click(edit);
    expect(notes.onEdit).toHaveBeenCalledWith({ uid: 'u9', name: 'Hermit' }, edit);
    expect(screen.getByRole('button', { name: 'Add note on Mossbeard' })).toBeInTheDocument();
  });

  it('shows no note and no control without the notes', async () => {
    renderWithApi(<PlayersSection />);
    await ready();

    expect(screen.queryByTestId('player-note-edit')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Filter players by name')).toBeInTheDocument();
  });

  it('still lists the players when the history cannot be read', async () => {
    const user = userEvent.setup();
    api.answers['GET /players/history'] = () => refused(500, 'INTERNAL', 'no history');
    renderWithApi(<PlayersSection notesError={new Error('no notes')} />);

    expect(await screen.findByTestId('players-history-error')).toHaveTextContent(
      'Could not read the recorded sessions: no history'
    );
    expect(screen.getByTestId('players-notes-error')).toHaveTextContent(
      'Could not read the private notes: no notes'
    );
    await waitFor(() => expect(order()).toHaveLength(3));
    expect(rowOf('Mossbeard').getByTestId('player-last-seen')).toHaveTextContent('Online now');
    // Not "not recorded yet", which nobody knows now
    expect(rowOf('Oldtimer').getByTestId('player-time-played')).toHaveTextContent(
      'Time played not available'
    );
    await user.click(rowOf('Oldtimer').getByTestId('player-toggle'));
    expect(screen.getByTestId('player-no-sessions')).toHaveTextContent('could not be read');
  });

  it('keeps the last sessions when a later read fails', async () => {
    const { queryClient } = renderWithApi(<PlayersSection />);
    await ready();

    api.answers['GET /players/history'] = () => refused(500, 'INTERNAL', 'no history');
    await queryClient.refetchQueries();

    expect(await screen.findByTestId('players-history-error')).toHaveTextContent(
      'Showing the last ones read.'
    );
    expect(rowOf('Fernhollow').getByTestId('player-time-played')).toHaveTextContent('Played 40s');
  });

  it('still lists recorded and noted players when the game’s list cannot be read', async () => {
    api.answers['GET /players'] = () => refused(502, 'PLAYER_FILE_INVALID', 'unreadable');
    renderWithApi(<PlayersSection notes={notesOf(['u9', 'Hermit', 'x'])} />);
    await ready();

    expect(await screen.findByTestId('players-error')).toHaveTextContent('unreadable');
    expect(order()).toEqual(['Mossbeard', 'Fernhollow', 'Hermit']);
    expect(screen.queryByTestId('players-empty')).not.toBeInTheDocument();
  });

  it('ages the times with each read, also when nothing changed', async () => {
    const { queryClient } = renderWithApi(<PlayersSection />);
    await ready();
    expect(rowOf('Mossbeard').getByTestId('player-last-seen')).toHaveTextContent('2 hours ago');

    vi.setSystemTime(new Date(NOW.getTime() + 3600_000));
    await queryClient.refetchQueries();

    await waitFor(() =>
      expect(rowOf('Mossbeard').getByTestId('player-last-seen')).toHaveTextContent('3 hours ago')
    );
  });
});
