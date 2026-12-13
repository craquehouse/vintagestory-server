/**
 * The dialog that adds, edits and removes a player's private note, shared by the Players,
 * whitelist and bans lists (Story 30.3, Epic 30 ADR-5 decisions 5 and 7).
 *
 * What is typed stays until it is saved or discarded: a list that is read again does not
 * touch it, closing asks first, and leaving the page keeps it in memory for the next time.
 */

import { useId, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import type { PlayerNote } from '@/api/types';
import { Button } from '@/components/ui/button';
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
import { useSavePlayerNote } from '@/hooks/use-players';
import { relativeTime } from '@/lib/relative-time';
import { NOTE_READERS_TEXT, PrivateNoteField, PrivateNoteText } from './PrivateNoteParts';
import {
  NOTE_TEXT_MAX,
  changesNote,
  clearNoteDraft,
  getNoteDraft,
  isBlankNote,
  noteLength,
  setNoteDraft,
  type NoteDraft,
  type NotedPlayer,
} from './private-notes';

interface PlayerNoteDialogProps {
  /** The player to write about, a new object each time the dialog opens; null closes it */
  player: NotedPlayer | null;
  /** The notes as last read */
  notes: ReadonlyMap<string, PlayerNote> | undefined;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}

export function PlayerNoteDialog({
  player,
  notes,
  onClose,
  onCloseAutoFocus,
}: PlayerNoteDialogProps) {
  const save = useSavePlayerNote();
  // Kept while the dialog closes, so its text does not change during the animation
  const [shown, setShown] = useState<NotedPlayer | null>(null);
  // Null while nothing was typed: the field then follows the note as it is read
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [restored, setRestored] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const errorId = useId();

  if (player !== null && player !== shown) {
    const kept = getNoteDraft(player.uid) ?? null;
    setShown(player);
    setDraft(kept);
    setRestored(kept !== null);
    setError(null);
  }

  const open = player !== null;
  const note = shown ? notes?.get(shown.uid) : undefined;
  const text = draft?.text ?? note?.text ?? '';
  const dirty = draft !== null && changesNote(draft.text, note);
  const saving = save.isPending;
  const canSave = dirty && noteLength(text) <= NOTE_TEXT_MAX;
  const removes = dirty && isBlankNote(text);
  const changedMeanwhile = dirty && !saving && draft.basedOn !== note?.updatedAt;
  useLeaveWarning(open && dirty);

  const edit = (next: string) => {
    if (!shown) return;
    const edited = { text: next, basedOn: draft ? draft.basedOn : note?.updatedAt };
    setDraft(edited);
    if (changesNote(next, note)) setNoteDraft(shown.uid, edited);
    else clearNoteDraft(shown.uid);
    setError(null);
  };

  const close = () => {
    if (shown) clearNoteDraft(shown.uid);
    setDraft(null);
    onClose();
  };

  const requestClose = () => {
    if (saving) return;
    if (dirty) setConfirming(true);
    else close();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!shown || !canSave || saving) return;
    setError(null);
    try {
      await save.mutateAsync({ uid: shown.uid, name: shown.name, text });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'the request failed');
      return;
    }
    toast.success(removes ? `Note on ${shown.name} removed` : `Note on ${shown.name} saved`);
    close();
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !next && requestClose()}>
        <DialogContent data-testid="player-note-dialog" onCloseAutoFocus={onCloseAutoFocus}>
          <form onSubmit={submit} className="min-w-0 space-y-4">
            <DialogHeader>
              <DialogTitle className="px-6 leading-tight wrap-anywhere sm:pl-0">
                Private note on {shown?.name}
              </DialogTitle>
              <DialogDescription>It is not sent to the game. {NOTE_READERS_TEXT}</DialogDescription>
            </DialogHeader>

            {restored && dirty && (
              <p className="text-sm" data-testid="player-note-restored">
                This is the text you had not saved yet.
              </p>
            )}

            <PrivateNoteField
              label="Note"
              hint="Plain text, for example who they are. An empty note is removed."
              value={text}
              onChange={edit}
              readOnly={saving}
              errorId={error ? errorId : undefined}
              textareaRef={textarea}
              testId="player-note-input"
            />

            {note && !changedMeanwhile && (
              <p className="text-xs text-muted-foreground" data-testid="player-note-changed">
                Last changed{' '}
                <time dateTime={note.updatedAt}>{new Date(note.updatedAt).toLocaleString()}</time> (
                {relativeTime(note.updatedAt)})
              </p>
            )}
            {changedMeanwhile && (
              <div role="status" className="space-y-1" data-testid="player-note-conflict">
                <p className="text-sm text-warning">
                  {note
                    ? 'This note was changed elsewhere since you began. Saving replaces it. It now says:'
                    : 'This note was removed elsewhere since you began. Saving adds it again.'}
                </p>
                {note && <PrivateNoteText note={note} />}
              </div>
            )}

            {error && (
              <p
                id={errorId}
                role="alert"
                className="text-sm text-destructive"
                data-testid="player-note-error"
              >
                The note is not saved: {error}
              </p>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                className="min-h-11"
                onClick={requestClose}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={removes ? 'destructive' : 'default'}
                className="min-h-11 aria-disabled:opacity-50"
                disabled={!canSave && !saving}
                // Not `disabled`, which would lose the keyboard focus when saving fails
                aria-disabled={saving}
                data-testid="player-note-save"
              >
                {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {saving ? 'Saving…' : removes ? 'Remove note' : 'Save note'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={open && confirming}
        title="Discard your note?"
        description={`What you wrote on ${shown?.name ?? 'this player'} is not saved.`}
        confirmLabel="Discard"
        cancelLabel="Keep writing"
        onConfirm={() => {
          setConfirming(false);
          close();
        }}
        onCancel={() => setConfirming(false)}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          textarea.current?.focus();
        }}
        data-testid="player-note-discard"
      />
    </>
  );
}
