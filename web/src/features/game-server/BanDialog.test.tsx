import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { toast } from 'sonner';
import { FakePlayersApi, ok, refused, renderWithApi } from '@/test/players-page';
import { PlayersPage } from './PlayersPage';

// Story 30.3: the private note in the ban dialog (FR398, Epic 30 ADR-5 decision 6)

const player = (uid: string, name: string) => ({
  uid,
  name,
  last_joined: '12/10/2026 10:00',
  online: false,
  whitelisted: false,
  banned: false,
});
const ban = (uid: string, name: string) => ({
  uid,
  name,
  until: null,
  reason: null,
  expired: false,
});
const note = (uid: string, name: string, text: string) => ({
  uid,
  name,
  text,
  updated_at: '2026-12-01T10:00:00Z',
});

describe('the private note in the ban dialog', () => {
  let api: FakePlayersApi;

  beforeEach(() => {
    api = new FakePlayersApi();
    api.answers['GET /players'] = () =>
      ok({ players: [player('u1', 'Mossbeard'), player('u2', 'Griefer')] });
    api.answers['POST /players/bans'] = () =>
      ok({ name: 'Mossbeard', changed: true, entry: ban('u1', 'Mossbeard') });
    api.notes = [note('u2', 'Griefer', 'burnt the barn')];
    api.install();
  });

  afterEach(async () => {
    // A typed note survives leaving the page, so leave none to the next test
    const user = userEvent.setup();
    if (screen.queryByTestId('ban-dialog')) await user.keyboard('{Escape}');
    const discard = screen.queryByTestId('ban-note-discard');
    if (discard) await user.click(within(discard).getByRole('button', { name: 'Discard' }));
    vi.unstubAllGlobals();
  });

  const open = async () => {
    const user = userEvent.setup();
    renderWithApi(<PlayersPage />);
    // Once the notes are read
    await screen.findByRole('button', { name: 'Add note on Mossbeard' });
    const button = screen.getByTestId('ban-open');
    await user.click(button);
    return { user, button, field: await screen.findByLabelText(/^Private note/) };
  };
  const dialog = () => screen.queryByTestId('ban-dialog');
  const bans = () => api.sent('POST /players/bans');
  const notes = () => api.sent('PUT /players/notes');

  it('says who sees the reason and the note', async () => {
    const { field } = await open();

    expect(field).toHaveAccessibleDescription(
      /The reason goes to the game; this note does not\. Everyone who can open this page with an Admin key can read it\./
    );
  });

  it('saves the note under the UID the ban answered with, after the ban', async () => {
    api.answers['POST /players/bans'] = () =>
      ok({ name: 'mossbeard', changed: true, entry: ban('other-uid', 'MossBeard') });
    const { user, field, button } = await open();

    await user.type(screen.getByTestId('ban-name'), 'mossbeard');
    await user.type(screen.getByTestId('ban-reason-input'), 'spam');
    await user.type(field, 'told me twice');
    await user.click(screen.getByTestId('ban-confirm'));

    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(bans()).toEqual([{ name: 'mossbeard', reason: 'spam' }]);
    expect(notes()).toEqual([{ uid: 'other-uid', name: 'MossBeard', text: 'told me twice' }]);
    const order = api.requests.map((r) => r.key).filter((key) => /^(POST|PUT)/.test(key));
    expect(order).toEqual(['POST /players/bans', 'PUT /players/notes']);
    expect(toast.success).toHaveBeenCalledWith('mossbeard banned');
    expect(button).toHaveFocus();
  });

  it('loads the note a named player has and sends nothing when it is not touched', async () => {
    api.answers['POST /players/bans'] = () =>
      ok({ name: 'Griefer', changed: true, entry: ban('u2', 'Griefer') });
    const { user, field } = await open();

    await user.type(screen.getByTestId('ban-name'), 'GRIEFER');
    expect(field).toHaveValue('burnt the barn');
    await user.click(screen.getByTestId('ban-confirm'));

    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(bans()).toHaveLength(1);
    expect(notes()).toEqual([]);
  });

  it('adds to the note that was loaded', async () => {
    api.answers['POST /players/bans'] = () =>
      ok({ name: 'Griefer', changed: true, entry: ban('u2', 'Griefer') });
    const { user, field } = await open();

    await user.type(screen.getByTestId('ban-name'), 'Griefer');
    await user.type(field, ' again');
    expect(screen.queryByTestId('ban-note-replaces')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('ban-confirm'));

    await waitFor(() =>
      expect(notes()).toEqual([{ uid: 'u2', name: 'Griefer', text: 'burnt the barn again' }])
    );
  });

  it('warns when a text typed first would replace a note', async () => {
    const { user, field } = await open();

    await user.type(field, 'mine');
    await user.type(screen.getByTestId('ban-name'), 'Griefer');

    expect(field).toHaveValue('mine');
    const warning = screen.getByTestId('ban-note-replaces');
    expect(warning).toHaveTextContent('Griefer already has a note. Banning replaces it:');
    expect(warning).toHaveTextContent('burnt the barn');

    await user.clear(field);
    expect(screen.getByTestId('ban-note-removes')).toHaveTextContent(
      'Banning removes the note on Griefer.'
    );
  });

  it('saves no note when the ban fails, and keeps the text', async () => {
    api.answers['POST /players/bans'] = () => refused(404, 'PLAYER_NOT_FOUND', 'no such player');
    const { user, field } = await open();

    await user.type(screen.getByTestId('ban-name'), 'nobody');
    await user.type(field, 'who was this');
    await user.click(screen.getByTestId('ban-confirm'));

    expect(await screen.findByTestId('ban-error')).toHaveTextContent('no such player');
    expect(dialog()).toHaveAccessibleName('Ban a player');
    expect(field).toHaveValue('who was this');
    expect(screen.getByTestId('ban-confirm')).toHaveFocus();
    expect(notes()).toEqual([]);
  });

  it('says the player is banned when the note fails, and tries only the note again', async () => {
    const put = api.answers['PUT /players/notes'];
    api.answers['PUT /players/notes'] = () => refused(500, 'X', 'the disk is full');
    const { user, field } = await open();

    await user.type(screen.getByTestId('ban-name'), 'Mossbeard');
    await user.type(field, 'keep me');
    await user.click(screen.getByTestId('ban-confirm'));

    expect(await screen.findByTestId('ban-note-problem')).toHaveTextContent(
      'Mossbeard is banned, but the private note is not saved: the disk is full'
    );
    expect(screen.getByTestId('ban-note-problem')).toHaveAttribute('role', 'alert');
    expect(dialog()).toHaveAccessibleName('Mossbeard is banned');
    expect(screen.queryByTestId('ban-name')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Private note')).toHaveValue('keep me');
    expect(toast.success).toHaveBeenCalledWith('Mossbeard banned');
    expect(toast.error).not.toHaveBeenCalled();

    const retry = screen.getByTestId('ban-confirm');
    expect(retry).toHaveTextContent('Try the note again');
    expect(retry).toHaveFocus();
    await user.click(retry);
    await waitFor(() => expect(notes()).toHaveLength(2));
    expect(await screen.findByTestId('ban-note-problem')).toBeInTheDocument();

    api.answers['PUT /players/notes'] = put;
    await user.type(screen.getByLabelText('Private note'), '!');
    await user.click(retry);
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(bans()).toHaveLength(1);
    expect(api.notes).toContainEqual(
      expect.objectContaining({ uid: 'u1', name: 'Mossbeard', text: 'keep me!' })
    );
  });

  it('looks the UID up in the bans when the answer had none', async () => {
    api.answers['POST /players/bans'] = () => ok({ name: 'Mossbeard', changed: true, entry: null });
    const { user, field } = await open();

    await user.type(screen.getByTestId('ban-name'), 'Mossbeard');
    await user.type(field, 'keep me');
    await user.click(screen.getByTestId('ban-confirm'));

    const problem = await screen.findByTestId('ban-note-problem');
    expect(problem).toHaveTextContent('Mossbeard is banned, but the private note is not saved');
    // Not saved under the UID the name suggests
    expect(notes()).toEqual([]);

    // Still not listed
    await user.click(screen.getByTestId('ban-confirm'));
    expect(await screen.findByTestId('ban-note-problem')).toBeInTheDocument();
    expect(notes()).toEqual([]);

    api.answers['GET /players/bans'] = () => ok({ entries: [ban('u1', 'mossbeard')] });
    await user.click(screen.getByTestId('ban-confirm'));
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(notes()).toEqual([{ uid: 'u1', name: 'Mossbeard', text: 'keep me' }]);
    expect(bans()).toHaveLength(1);
  });

  it('closes after a ban without an entry when no note was written', async () => {
    api.answers['POST /players/bans'] = () => ok({ name: 'Mossbeard', changed: true, entry: null });
    const { user, field } = await open();

    await user.type(screen.getByTestId('ban-name'), 'Mossbeard');
    await user.type(field, 'x');
    await user.clear(field);
    await user.click(screen.getByTestId('ban-confirm'));

    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(notes()).toEqual([]);
  });

  it('does not replace a note that was never shown without asking', async () => {
    // The typed name is unknown here; the ban answers with a player who has a note
    api.answers['POST /players/bans'] = () =>
      ok({ name: 'NewName', changed: true, entry: ban('u2', 'NewName') });
    const { user, field } = await open();

    await user.type(screen.getByTestId('ban-name'), 'NewName');
    await user.type(field, 'mine');
    await user.click(screen.getByTestId('ban-confirm'));

    expect(await screen.findByTestId('ban-note-problem')).toHaveTextContent(
      'The player already has another note, which saving replaces.'
    );
    expect(within(dialog()!).getByTestId('player-note-text')).toHaveTextContent('burnt the barn');
    expect(notes()).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Replace the note' }));
    await waitFor(() => expect(notes()).toEqual([{ uid: 'u2', name: 'NewName', text: 'mine' }]));
    expect(bans()).toHaveLength(1);
  });

  it('says that a note stays when the ban was for another player with that name', async () => {
    api.answers['POST /players/bans'] = () =>
      ok({ name: 'Griefer', changed: true, entry: ban('u9', 'Griefer') });
    const { user, field } = await open();

    await user.type(screen.getByTestId('ban-name'), 'Griefer');
    await user.clear(field);
    expect(screen.getByTestId('ban-note-removes')).toBeInTheDocument();
    await user.click(screen.getByTestId('ban-confirm'));

    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(toast.warning).toHaveBeenCalledWith('The note on Griefer is kept', {
      description: 'The game banned another player with that name.',
    });
    expect(notes()).toEqual([]);
  });

  it('asks before closing loses a typed note', async () => {
    const { user, field, button } = await open();
    await user.type(field, 'precious');

    await user.keyboard('{Escape}');
    const confirm = await screen.findByTestId('ban-note-discard');
    expect(confirm).toHaveTextContent('The player is not banned');
    await user.click(within(confirm).getByRole('button', { name: 'Keep writing' }));
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveValue('precious');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(
      within(await screen.findByTestId('ban-note-discard')).getByRole('button', {
        name: 'Discard',
      })
    );
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(button).toHaveFocus();
    await user.click(button);
    expect(await screen.findByLabelText(/^Private note/)).toHaveValue('');
  });

  it('keeps the form with its note when the page is left', async () => {
    const first = await open();
    await first.user.type(screen.getByTestId('ban-name'), 'Mossbeard');
    await first.user.type(first.field, 'half a tho');
    cleanup();

    const { field } = await open();
    expect(field).toHaveValue('half a tho');
    expect(screen.getByTestId('ban-name')).toHaveValue('Mossbeard');
  });

  it('does not ban with a note that is too long', async () => {
    const { user, field } = await open();
    await user.type(screen.getByTestId('ban-name'), 'Mossbeard');

    fireEvent.change(field, { target: { value: '🙂'.repeat(2000) } });
    expect(screen.getByTestId('ban-confirm')).toBeEnabled();
    fireEvent.change(field, { target: { value: '🙂'.repeat(2001) } });
    expect(screen.getByTestId('ban-confirm')).toBeDisabled();
  });

  it('does not save a kept note over one it cannot read', async () => {
    const first = await open();
    await first.user.type(screen.getByTestId('ban-name'), 'Griefer');
    await first.user.clear(first.field);
    await first.user.type(first.field, 'mine');
    cleanup();
    const readNotes = api.answers['GET /players/notes'];
    api.answers['GET /players/notes'] = () => refused(502, 'PLAYER_RECORDS_INVALID', 'damaged');
    api.answers['POST /players/bans'] = () =>
      ok({ name: 'Griefer', changed: true, entry: ban('u2', 'Griefer') });

    const user = userEvent.setup();
    renderWithApi(<PlayersPage />);
    await screen.findByTestId('players-notes-error');
    await user.click(screen.getByTestId('ban-open'));
    expect(screen.getByTestId('ban-note-unavailable')).toBeInTheDocument();
    await user.click(screen.getByTestId('ban-confirm'));

    expect(await screen.findByTestId('ban-note-problem')).toHaveTextContent(
      'The notes cannot be read now, so the player may already have one.'
    );
    expect(screen.getByLabelText(/^Private note/)).toHaveValue('mine');
    await user.click(screen.getByTestId('ban-confirm'));
    expect(await screen.findByTestId('ban-note-problem')).toBeInTheDocument();
    expect(notes()).toEqual([]);

    // Once the notes can be read, the existing one is shown before it is replaced
    api.answers['GET /players/notes'] = readNotes;
    fireEvent(window, new Event('visibilitychange'));
    await waitFor(() =>
      expect(screen.queryByTestId('players-notes-error')).not.toBeInTheDocument()
    );
    await user.click(screen.getByTestId('ban-confirm'));
    expect(await screen.findByTestId('ban-note-problem')).toHaveTextContent('already has another');
    expect(within(dialog()!).getByTestId('player-note-text')).toHaveTextContent('burnt the barn');
    expect(notes()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Replace the note' }));
    await waitFor(() => expect(notes()).toEqual([{ uid: 'u2', name: 'Griefer', text: 'mine' }]));
    expect(bans()).toHaveLength(1);
  });

  it('bans without a note field while the notes cannot be read', async () => {
    api.answers['GET /players/notes'] = () => refused(502, 'PLAYER_RECORDS_INVALID', 'damaged');
    const user = userEvent.setup();
    renderWithApi(<PlayersPage />);
    await screen.findByTestId('players-notes-error');

    await user.click(screen.getByTestId('ban-open'));
    expect(screen.getByTestId('ban-note-unavailable')).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Private note/)).not.toBeInTheDocument();
    await user.type(screen.getByTestId('ban-name'), 'Mossbeard');
    await user.click(screen.getByTestId('ban-confirm'));
    await waitFor(() => expect(dialog()).not.toBeInTheDocument());
    expect(bans()).toHaveLength(1);
  });
});
