/**
 * The dialog that bans a player (Story 27.7), with a private note besides the reason
 * (Story 30.3, FR398, Epic 30 ADR-5 decision 6).
 *
 * The reason goes to the game; the note does not. The note is saved only after the ban
 * succeeded, under the UID the ban answered with, never under the one the name suggests. If
 * it cannot be saved, the dialog stays open: it says that the player is banned, keeps the
 * text and tries the note again without banning a second time.
 */

import { useId, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import type { BanEntry, KnownPlayer, PlayerNote } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ConfirmDialog } from '@/features/settings/ConfirmDialog';
import { useLeaveWarning } from '@/hooks/use-leave-warning';
import { useBanPlayer, useSavePlayerNote } from '@/hooks/use-players';
import { NOTE_READERS_TEXT, PrivateNoteField, PrivateNoteText } from './PrivateNoteParts';
import {
  NOTE_TEXT_MAX,
  changesNote,
  isBlankNote,
  noteLength,
  type NotedPlayer,
} from './private-notes';

/** The same limits as the API (Story 27.4). */
export const BAN_REASON_MAX = 200;
export const BAN_DAYS_MAX = 3650;

/** The ban lengths offered as buttons, as the text of the days field ('' is permanent). */
const BAN_PRESETS = [
  { label: '1 day', days: '1' },
  { label: '7 days', days: '7' },
  { label: '30 days', days: '30' },
  { label: 'Permanent', days: '' },
];

const DAY_MS = 24 * 60 * 60 * 1000;

/** The ban is in place and the note is not saved. */
interface Banned {
  name: string;
  /** Null when the ban's answer did not name the player's UID */
  uid: string | null;
  /** Why the note is not saved; null while it is tried again */
  problem: string | null;
  /** A note the player has that was not shown before the ban, so it is not replaced unasked */
  unseen?: PlayerNote;
  /** The notes could not be read, so a note the player has was not shown either */
  notesUnread?: boolean;
}

interface BanForm {
  name: string;
  reason: string;
  days: string;
  /** Null while nothing was typed: the field then shows the named player's note */
  note: string | null;
  /** The player whose note the typed text started from */
  noteFrom: string | undefined;
  banned: Banned | null;
}

const EMPTY: BanForm = {
  name: '',
  reason: '',
  days: '',
  note: null,
  noteFrom: undefined,
  banned: null,
};

/**
 * A form with a note typed and not saved, kept in memory when the page is left: going back
 * in the browser closes the dialog without asking (as the drafts in `private-notes.ts`).
 */
let keptForm = EMPTY;

const sameName = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

const messageOf = (failure: unknown) =>
  failure instanceof Error ? failure.message : 'the request failed';

interface BanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The players who have joined, newest first; those not banned are suggested */
  known: KnownPlayer[];
  bans: BanEntry[];
  /** Read the bans again now */
  readBans: () => Promise<BanEntry[]>;
  /** The private notes by UID; undefined until they are read */
  notes: ReadonlyMap<string, PlayerNote> | undefined;
  onCloseAutoFocus: (event: Event) => void;
}

export function BanDialog({
  open,
  onOpenChange,
  known,
  bans,
  readBans,
  notes,
  onCloseAutoFocus,
}: BanDialogProps) {
  const ban = useBanPlayer();
  const saveNote = useSavePlayerNote();
  const [form, setFormState] = useState(keptForm);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'ban' | 'note' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const noteField = useRef<HTMLTextAreaElement>(null);
  const ids = {
    name: useId(),
    reason: useId(),
    reasonLeft: useId(),
    days: useId(),
    daysNote: useId(),
    list: useId(),
    error: useId(),
    noteProblem: useId(),
  };

  const setForm = (next: BanForm) => {
    keptForm = next.note === null ? EMPTY : next;
    setFormState(next);
  };

  const { reason, days, banned } = form;
  const typed = form.name.trim();
  // A text field of digits (review M1): a number field hands back '' for anything it
  // cannot parse ("3o"), which would read as "permanent"
  const daysText = days.trim();
  const dayCount = daysText === '' ? undefined : /^\d+$/.test(daysText) ? Number(daysText) : NaN;
  const daysValid =
    dayCount === undefined ||
    (Number.isInteger(dayCount) && dayCount >= 1 && dayCount <= BAN_DAYS_MAX);
  const permanent = dayCount === undefined;

  // Whom the name means, to show the note they have; the ban's answer decides whose it is
  const named: NotedPlayer | undefined = typed
    ? [...known, ...bans, ...(notes?.values() ?? [])].find((p) => sameName(p.name, typed))
    : undefined;
  const namedNote = named && notes?.get(named.uid);
  const noteText = form.note ?? namedNote?.text ?? '';
  const noteTooLong = noteLength(noteText) > NOTE_TEXT_MAX;
  const noteTyped = form.note !== null && (banned !== null || changesNote(form.note, namedNote));
  useLeaveWarning(open && noteTyped);

  const edit = (change: Partial<BanForm>) => {
    setForm({ ...form, ...change });
    // Any edit clears the last error (review L2)
    setError(null);
  };
  const editNote = (text: string) =>
    edit({
      note: text,
      noteFrom: form.note === null ? namedNote?.uid : form.noteFrom,
    });

  const close = () => {
    setForm(EMPTY);
    setError(null);
    onOpenChange(false);
  };

  const requestClose = () => {
    if (busy) return;
    if (noteTyped) setConfirming(true);
    else close();
  };

  /**
   * Save the typed note under the banned player's UID, then close.
   *
   * @param seen - The player whose note, if any, the admin has seen it replaces
   */
  const keepNote = async (player: { name: string; uid: string | null }, seen?: string) => {
    const text = form.note ?? '';
    const notSaved = (problem: string, more: Pick<Banned, 'unseen' | 'notesUnread'> = {}) =>
      setForm({ ...form, banned: { ...player, problem, ...more } });

    if (player.uid === null) {
      // Nothing to write and no note to remove
      if (isBlankNote(text) && !namedNote) close();
      else notSaved('The game did not say yet which player ID it banned.');
      return;
    }
    // An emptied field means "no note", not "remove one that was never shown"
    if (isBlankNote(text) && player.uid !== seen) {
      if (namedNote && namedNote.uid !== player.uid) {
        toast.warning(`The note on ${namedNote.name} is kept`, {
          description: 'The game banned another player with that name.',
        });
      }
      close();
      return;
    }
    if (!notes) {
      notSaved('The notes cannot be read now, so the player may already have one.', {
        notesUnread: true,
      });
      return;
    }
    const current = notes.get(player.uid);
    if (!changesNote(text, current)) {
      close();
      return;
    }
    if (current && player.uid !== seen) {
      notSaved('The player already has another note, which saving replaces.', { unseen: current });
      return;
    }
    setBusy('note');
    try {
      await saveNote.mutateAsync({ uid: player.uid, name: player.name, text });
    } catch (failure) {
      notSaved(messageOf(failure));
      return;
    } finally {
      setBusy(null);
    }
    toast.success(
      isBlankNote(text) ? `Note on ${player.name} removed` : `Note on ${player.name} saved`
    );
    close();
  };

  const submitBan = async () => {
    if (!typed || !daysValid || noteTooLong) return;
    setError(null);
    setBusy('ban');
    const reasonText = reason.trim();
    let answer;
    try {
      answer = (
        await ban.mutateAsync({
          name: typed,
          ...(reasonText ? { reason: reasonText } : {}),
          ...(dayCount !== undefined ? { days: dayCount } : {}),
        })
      ).data;
    } catch (failure) {
      setError(messageOf(failure));
      return;
    } finally {
      setBusy(null);
    }
    toast.success(`${answer.name} banned`);
    if (form.note === null) close();
    else
      await keepNote(
        { name: answer.entry?.name ?? answer.name, uid: answer.entry?.uid ?? null },
        named?.uid
      );
  };

  /** The ban is in place: only the note is tried again. */
  const retryNote = async ({ name, uid, unseen, notesUnread }: Banned) => {
    if (noteTooLong) return;
    // Cleared first, so the same message is announced again
    setForm({ ...form, banned: { name, uid, problem: null, unseen, notesUnread } });
    if (uid !== null) {
      await keepNote({ name, uid }, notesUnread ? undefined : uid);
      return;
    }
    setBusy('note');
    const found = (await readBans()).filter((entry) => sameName(entry.name, name));
    setBusy(null);
    // Two bans under one name do not say which player it was
    await keepNote({ name, uid: found.length === 1 ? found[0].uid : null }, named?.uid);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    void (banned ? retryNote(banned) : submitBan());
  };

  const noteFieldProps = {
    value: noteText,
    onChange: editNote,
    readOnly: busy !== null,
    textareaRef: noteField,
    testId: 'ban-note',
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : requestClose())}>
        <DialogContent data-testid="ban-dialog" onCloseAutoFocus={onCloseAutoFocus}>
          <form onSubmit={submit} className="min-w-0 space-y-4">
            <DialogHeader>
              <DialogTitle className="px-6 leading-tight wrap-anywhere sm:pl-0">
                {banned ? `${banned.name} is banned` : 'Ban a player'}
              </DialogTitle>
              <DialogDescription>
                {banned
                  ? 'The game server keeps them out. Trying the note again does not ban them again.'
                  : 'The game server keeps them out until the ban ends. A banned player who is online is disconnected.'}
              </DialogDescription>
            </DialogHeader>

            {banned ? (
              <>
                {banned.problem && (
                  <div
                    id={ids.noteProblem}
                    role="alert"
                    className="text-sm text-destructive"
                    data-testid="ban-note-problem"
                  >
                    {banned.name} is banned, but the private note is not saved: {banned.problem}
                  </div>
                )}
                <PrivateNoteText note={banned.unseen} />
                <PrivateNoteField
                  label="Private note"
                  hint={`It is not sent to the game. ${NOTE_READERS_TEXT}`}
                  errorId={banned.problem ? ids.noteProblem : undefined}
                  {...noteFieldProps}
                />
              </>
            ) : (
              <>
                <div className="space-y-1">
                  <label htmlFor={ids.name} className="text-sm font-medium">
                    Player name
                  </label>
                  <Input
                    id={ids.name}
                    list={ids.list}
                    autoComplete="off"
                    maxLength={16}
                    className="min-h-11"
                    value={form.name}
                    onChange={(event) => edit({ name: event.target.value })}
                    aria-invalid={error !== null}
                    aria-describedby={error ? ids.error : undefined}
                    data-testid="ban-name"
                  />
                  <datalist id={ids.list} data-testid="ban-suggestions">
                    {known
                      .filter((player) => !player.banned)
                      .map((player) => (
                        <option key={player.uid} value={player.name} />
                      ))}
                  </datalist>
                </div>

                <div className="space-y-1">
                  <label htmlFor={ids.reason} className="text-sm font-medium">
                    Reason <span className="font-normal text-muted-foreground">(optional)</span>
                  </label>
                  <Input
                    id={ids.reason}
                    maxLength={BAN_REASON_MAX}
                    className="min-h-11"
                    value={reason}
                    onChange={(event) => edit({ reason: event.target.value })}
                    aria-describedby={ids.reasonLeft}
                    data-testid="ban-reason-input"
                  />
                  <p
                    id={ids.reasonLeft}
                    className="text-xs text-muted-foreground"
                    data-testid="ban-reason-left"
                  >
                    {BAN_REASON_MAX - reason.length} of {BAN_REASON_MAX} characters left
                  </p>
                </div>

                {notes ? (
                  <div className="space-y-2">
                    <PrivateNoteField
                      label={
                        <>
                          Private note{' '}
                          <span className="font-normal text-muted-foreground">(optional)</span>
                        </>
                      }
                      hint={`The reason goes to the game; this note does not. ${NOTE_READERS_TEXT}`}
                      {...noteFieldProps}
                    />
                    {noteTyped && namedNote && isBlankNote(noteText) && (
                      <p
                        role="status"
                        className="text-sm text-warning"
                        data-testid="ban-note-removes"
                      >
                        Banning removes the note on {namedNote.name}.
                      </p>
                    )}
                    {noteTyped &&
                      namedNote &&
                      !isBlankNote(noteText) &&
                      form.noteFrom !== namedNote.uid && (
                        <div role="status" className="space-y-1" data-testid="ban-note-replaces">
                          <p className="text-sm text-warning">
                            {namedNote.name} already has a note. Banning replaces it:
                          </p>
                          <PrivateNoteText note={namedNote} />
                        </div>
                      )}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground" data-testid="ban-note-unavailable">
                    No private note can be written now: the notes are not read yet.
                  </p>
                )}

                <div className="space-y-1">
                  <label htmlFor={ids.days} className="text-sm font-medium">
                    Days{' '}
                    <span className="font-normal text-muted-foreground">(empty for permanent)</span>
                  </label>
                  <div className="flex flex-wrap gap-2" role="group" aria-label="Ban length">
                    {BAN_PRESETS.map((preset) => (
                      <Button
                        key={preset.label}
                        type="button"
                        size="sm"
                        variant={daysText === preset.days ? 'secondary' : 'outline'}
                        className="min-h-11"
                        aria-pressed={daysText === preset.days}
                        onClick={() => edit({ days: preset.days })}
                      >
                        {preset.label}
                      </Button>
                    ))}
                  </div>
                  <Input
                    id={ids.days}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    className="min-h-11 max-w-xs"
                    value={days}
                    onChange={(event) => edit({ days: event.target.value })}
                    aria-invalid={!daysValid}
                    aria-describedby={ids.daysNote}
                    data-testid="ban-days"
                  />
                  {daysValid ? (
                    <p
                      id={ids.daysNote}
                      className="text-sm text-muted-foreground"
                      data-testid="ban-ends"
                    >
                      {dayCount === undefined
                        ? 'The ban does not end.'
                        : `Ends ${new Date(Date.now() + dayCount * DAY_MS).toLocaleString()}, your local time.`}
                    </p>
                  ) : (
                    <p
                      id={ids.daysNote}
                      className="text-sm text-destructive"
                      data-testid="ban-days-invalid"
                    >
                      A ban lasts 1 to {BAN_DAYS_MAX} days, or is permanent.
                    </p>
                  )}
                </div>

                {error && (
                  <p
                    id={ids.error}
                    role="alert"
                    className="text-sm text-destructive"
                    data-testid="ban-error"
                  >
                    {error}
                  </p>
                )}
              </>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={requestClose}
                disabled={busy !== null}
              >
                {banned ? 'Close without the note' : 'Cancel'}
              </Button>
              <Button
                type="submit"
                variant={banned ? 'default' : 'destructive'}
                className="min-h-11 aria-disabled:opacity-50"
                disabled={noteTooLong || (banned === null && (!typed || !daysValid))}
                // Not `disabled`, which would lose the keyboard focus before the next step
                aria-disabled={busy !== null}
                data-testid="ban-confirm"
              >
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {busy === 'ban'
                  ? 'Banning…'
                  : busy === 'note'
                    ? 'Saving the note…'
                    : banned
                      ? banned.unseen
                        ? 'Replace the note'
                        : 'Try the note again'
                      : typed
                        ? `Ban ${typed}${permanent ? ' permanently' : daysValid ? ` for ${dayCount} ${dayCount === 1 ? 'day' : 'days'}` : ''}`
                        : 'Ban'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={open && confirming}
        title="Discard your note?"
        description={
          banned
            ? `${banned.name} stays banned. The note you wrote is not saved.`
            : 'The player is not banned, and the note you wrote is not saved.'
        }
        confirmLabel="Discard"
        cancelLabel="Keep writing"
        onConfirm={() => {
          setConfirming(false);
          close();
        }}
        onCancel={() => setConfirming(false)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          noteField.current?.focus();
        }}
        data-testid="ban-note-discard"
      />
    </>
  );
}
