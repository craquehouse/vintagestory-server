import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from 'sonner';
import { FakePlayersApi, ok, refused, renderWithApi } from '@/test/players-page';
import { PlayersPage } from './PlayersPage';
import { clearNoteDraft } from './private-notes';

// Story 30.3: private notes on the whole page: one dialog for the three lists (FR397)

const player = (uid: string, name: string) => ({
  uid,
  name,
  last_joined: '12/10/2026 10:00',
  online: false,
  whitelisted: false,
  banned: false,
});
const note = (uid: string, name: string, text: string) => ({
  uid,
  name,
  text,
  updated_at: '2026-12-01T10:00:00Z',
});

describe('private notes on the Players page', () => {
  let api: FakePlayersApi;

  beforeEach(() => {
    api = new FakePlayersApi();
    api.answers['GET /players'] = () => ok({ players: [player('u1', 'Mossbeard')] });
    api.answers['GET /players/whitelist'] = () =>
      ok({ entries: [{ uid: 'u1', name: 'Mossbeard', expired: false }] });
    api.answers['GET /players/bans'] = () =>
      ok({
        entries: [{ uid: 'u2', name: 'Griefer', until: null, reason: 'fire', expired: false }],
      });
    api.notes = [note('u2', 'Griefer', 'burnt the barn'), note('u9', 'Hermit', 'moved away')];
    api.install();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const uid of ['u1', 'u2', 'u9']) clearNoteDraft(uid);
  });

  const open = async (name: string) => {
    const user = userEvent.setup();
    const button = (await screen.findAllByRole('button', { name }))[0];
    await user.click(button);
    return { user, button, field: await screen.findByLabelText('Note') };
  };
  const dialog = () => screen.queryByTestId('player-note-dialog');
  const save = () => screen.getByTestId('player-note-save');

  it('shows a note in each list its player is in', async () => {
    renderWithApi(<PlayersPage />);

    const ban = await screen.findByTestId('ban-entry');
    await waitFor(() => expect(ban).toHaveTextContent('burnt the barn'));
    const [griefer, hermit] = screen.getAllByTestId('player-note-text').map((n) => n.textContent);
    expect([griefer, hermit].sort()).toEqual(['burnt the barn', 'moved away']);
  });

  it('adds a note from the whitelist and shows it in both lists', async () => {
    renderWithApi(<PlayersPage />);
    const entry = await screen.findByTestId('whitelist-entry');
    const button = await within(entry).findByRole('button', { name: 'Add note on Mossbeard' });
    const user = userEvent.setup();
    await user.click(button);

    expect(dialog()).toHaveAccessibleName('Private note on Mossbeard');
    expect(dialog()).toHaveTextContent('It is not sent to the game.');
    expect(dialog()).toHaveTextContent(
      'Everyone who can open this page with an Admin key can read it.'
    );
    const field = screen.getByLabelText('Note');
    expect(field).toHaveFocus();
    expect(save()).toBeDisabled();
    await user.type(field, 'line one{Enter}<i>two</i>');
    await user.click(save());

    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(api.sent('PUT /players/notes')).toEqual([
      { uid: 'u1', name: 'Mossbeard', text: 'line one\n<i>two</i>' },
    ]);
    expect(toast.success).toHaveBeenCalledWith('Note on Mossbeard saved');
    expect(within(entry).getByTestId('player-note-text').textContent).toBe('line one\n<i>two</i>');
    expect(screen.getAllByRole('button', { name: 'Edit note on Mossbeard' })).toHaveLength(2);
    expect(button).toHaveFocus();
  });

  it('edits a note from the bans while the game server is stopped', async () => {
    api.answers['GET /server/status'] = () => ok({ state: 'installed', version: '1.22.7' });
    renderWithApi(<PlayersPage />);
    const entry = await screen.findByTestId('ban-entry');
    const user = userEvent.setup();
    await user.click(await within(entry).findByRole('button', { name: 'Edit note on Griefer' }));

    const field = screen.getByLabelText('Note');
    expect(field).toHaveValue('burnt the barn');
    expect(screen.getByTestId('player-note-changed')).toHaveTextContent(
      new Date('2026-12-01T10:00:00Z').toLocaleString()
    );
    await user.type(field, ', twice');
    await user.click(save());

    await waitFor(() => expect(entry).toHaveTextContent('burnt the barn, twice'));
  });

  it('removes a note with an empty text, and the row of a player only it listed', async () => {
    renderWithApi(<PlayersPage />);
    const { user, field } = await open('Edit note on Hermit');

    await user.clear(field);
    expect(save()).toHaveTextContent('Remove note');
    await user.click(save());

    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(toast.success).toHaveBeenCalledWith('Note on Hermit removed');
    expect(screen.queryByText('Hermit')).not.toBeInTheDocument();
    // Its button is gone, so the focus goes to the page's heading, not to nowhere
    expect(screen.getByRole('heading', { name: 'Players' })).toHaveFocus();
  });

  it('counts characters as the API does and refuses one too many', async () => {
    renderWithApi(<PlayersPage />);
    const { field } = await open('Add note on Mossbeard');

    fireEvent.change(field, { target: { value: '🙂'.repeat(1999) + '\n' } });
    expect(screen.getByTestId('player-note-input-left')).toHaveTextContent(
      '0 of 2000 characters left'
    );
    expect(save()).toBeEnabled();

    fireEvent.change(field, { target: { value: '🙂'.repeat(2001) } });
    expect(screen.getByTestId('player-note-input-left')).toHaveTextContent(
      '1 character over the limit of 2000'
    );
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(/1 character over the limit/);
    expect(save()).toBeDisabled();
  });

  it('keeps the text when saving fails and can save it again', async () => {
    renderWithApi(<PlayersPage />);
    const { user, field } = await open('Add note on Mossbeard');
    const put = api.answers['PUT /players/notes'];
    api.answers['PUT /players/notes'] = () => refused(500, 'X', 'the disk is full');

    await user.type(field, 'keep me');
    await user.click(save());

    expect(await screen.findByTestId('player-note-error')).toHaveTextContent(
      'The note is not saved: the disk is full'
    );
    expect(field).toHaveValue('keep me');
    expect(save()).toHaveFocus();
    // Once, in the dialog
    expect(toast.error).not.toHaveBeenCalled();

    api.answers['PUT /players/notes'] = put;
    await user.keyboard('{Enter}');
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(api.notes).toContainEqual(expect.objectContaining({ uid: 'u1', text: 'keep me' }));
  });

  it('sends the note once and stays open while it is being saved', async () => {
    let answer: (value: unknown) => void = () => {};
    renderWithApi(<PlayersPage />);
    const { user, field } = await open('Add note on Mossbeard');
    api.answers['PUT /players/notes'] = () => new Promise((resolve) => (answer = resolve));

    await user.type(field, 'x');
    await user.dblClick(save());
    await user.keyboard('{Escape}');

    expect(dialog()).toBeInTheDocument();
    expect(screen.queryByTestId('player-note-discard')).not.toBeInTheDocument();
    expect(save()).toHaveTextContent('Saving…');
    expect(api.sent('PUT /players/notes')).toHaveLength(1);
    answer(ok({ note: note('u1', 'Mossbeard', 'x') }));
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
  });

  it('asks before Escape, Close or Cancel throws typed text away', async () => {
    renderWithApi(<PlayersPage />);
    const { user, field, button } = await open('Add note on Mossbeard');
    await user.type(field, 'precious');

    await user.keyboard('{Escape}');
    const confirm = await screen.findByTestId('player-note-discard');
    expect(confirm).toHaveTextContent('What you wrote on Mossbeard is not saved.');
    await user.click(within(confirm).getByRole('button', { name: 'Keep writing' }));
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveValue('precious');

    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.keyboard('{Escape}');
    expect(field).toHaveValue('precious');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(
      within(await screen.findByTestId('player-note-discard')).getByRole('button', {
        name: 'Discard',
      })
    );
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(api.sent('PUT /players/notes')).toEqual([]);
    expect(button).toHaveFocus();

    // Discarded for good
    await user.click(button);
    expect(await screen.findByLabelText('Note')).toHaveValue('');
  });

  it('closes without asking when nothing changed', async () => {
    renderWithApi(<PlayersPage />);
    const { user, button } = await open('Edit note on Hermit');

    await user.keyboard('{Escape}');

    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(button).toHaveFocus();
  });

  it('keeps typed text when the lists are read again, and says the note changed', async () => {
    const { queryClient } = renderWithApi(<PlayersPage />);
    const { user, field } = await open('Edit note on Griefer');
    await user.type(field, ' and more');

    api.notes = [{ ...note('u2', 'Griefer', 'apologised'), updated_at: '2026-12-02T10:00:00Z' }];
    await act(() => queryClient.refetchQueries());

    expect(field).toHaveValue('burnt the barn and more');
    const conflict = await screen.findByTestId('player-note-conflict');
    expect(conflict).toHaveTextContent('Saving replaces it.');
    expect(conflict).toHaveTextContent('apologised');
  });

  it('follows the note while nothing is typed', async () => {
    const { queryClient } = renderWithApi(<PlayersPage />);
    const { field } = await open('Edit note on Griefer');

    api.notes = [{ ...note('u2', 'Griefer', 'apologised'), updated_at: '2026-12-02T10:00:00Z' }];
    await act(() => queryClient.refetchQueries());

    await waitFor(() => expect(field).toHaveValue('apologised'));
  });

  it('keeps typed text when every read fails', async () => {
    const { queryClient } = renderWithApi(<PlayersPage />);
    const { user, field } = await open('Add note on Mossbeard');
    await user.type(field, 'still here');

    for (const key of Object.keys(api.answers)) {
      if (key.startsWith('GET')) api.answers[key] = () => refused(500, 'DOWN', 'api down');
    }
    await act(() => queryClient.refetchQueries());

    expect(await screen.findByTestId('players-notes-error')).toHaveTextContent(
      'Could not read the private notes: api down Showing the last ones read.'
    );
    expect(field).toHaveValue('still here');
    expect(screen.getByTestId('whitelist-entry')).toBeInTheDocument();
    expect(screen.getByTestId('ban-entry')).toBeInTheDocument();
  });

  it('brings typed text back after the page was left', async () => {
    renderWithApi(<PlayersPage />);
    const first = await open('Add note on Mossbeard');
    await first.user.type(first.field, 'half a tho');
    cleanup();

    renderWithApi(<PlayersPage />);
    const { field } = await open('Add note on Mossbeard');

    expect(field).toHaveValue('half a tho');
    expect(screen.getByTestId('player-note-restored')).toBeInTheDocument();
  });

  it('has the browser ask before a reload loses typed text', async () => {
    renderWithApi(<PlayersPage />);
    const { user, field } = await open('Add note on Mossbeard');
    const reload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(reload()).toBe(false);
    await user.type(field, 'x');
    expect(reload()).toBe(true);
  });

  it('hides no list when the notes cannot be read, and offers no blind edit', async () => {
    api.answers['GET /players/notes'] = () =>
      refused(502, 'PLAYER_RECORDS_INVALID', 'the notes file is damaged');
    renderWithApi(<PlayersPage />);

    expect(await screen.findByTestId('players-notes-error')).toHaveTextContent(
      'Could not read the private notes: the notes file is damaged'
    );
    expect(await screen.findByTestId('player-entry')).toHaveTextContent('Mossbeard');
    expect(await screen.findByTestId('whitelist-entry')).toBeInTheDocument();
    expect(await screen.findByTestId('ban-entry')).toBeInTheDocument();
    expect(screen.queryByTestId('player-note-edit')).not.toBeInTheDocument();
  });

  it('finds whitelisted and banned players by their note', async () => {
    api.notes = [note('u1', 'Mossbeard', 'my cousin'), note('u2', 'Griefer', 'burnt the barn')];
    api.answers['GET /players/whitelist'] = () =>
      ok({
        entries: [
          { uid: 'u1', name: 'Mossbeard', expired: false },
          { uid: 'u3', name: 'Other', expired: false },
        ],
      });
    api.answers['GET /players/bans'] = () =>
      ok({
        entries: [
          { uid: 'u2', name: 'Griefer', until: null, reason: 'fire', expired: false },
          { uid: 'u4', name: 'Another', until: null, reason: null, expired: false },
        ],
      });
    const user = userEvent.setup();
    renderWithApi(<PlayersPage />);

    await user.type(await screen.findByLabelText('Filter whitelist by name or note'), 'COUSIN');
    expect(screen.getByTestId('whitelist-entry')).toHaveTextContent('Mossbeard');
    await user.type(await screen.findByLabelText('Filter bans by player, reason or note'), 'barn');
    expect(screen.getByTestId('ban-entry')).toHaveTextContent('Griefer');
  });

  it('gives a Monitor key the players without notes, and never asks for them', async () => {
    const { queryClient } = renderWithApi(<PlayersPage />, 'monitor');

    expect(await screen.findByTestId('player-entry')).toHaveTextContent('Mossbeard');
    await screen.findByTestId('players-recording-since');
    await act(() => queryClient.refetchQueries());
    expect(api.requests.filter((r) => r.key.includes('notes'))).toEqual([]);
    expect(screen.queryByTestId('player-note-edit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('player-note')).not.toBeInTheDocument();
    expect(screen.queryByText(/note/i)).not.toBeInTheDocument();
  });
});
