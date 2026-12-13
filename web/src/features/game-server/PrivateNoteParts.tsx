/**
 * The pieces of a private note (Story 30.3, Epic 30 ADR-5 decisions 5 to 7): the text in a
 * list, the button that opens the shared dialog, and the field both dialogs write it in.
 */

import { useId, type ReactNode, type RefObject } from 'react';
import { NotebookPen } from 'lucide-react';
import type { PlayerNote } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { NOTE_TEXT_MAX, noteLength, type NotedPlayer, type PrivateNotes } from './private-notes';

/** Who can read a note, said wherever one is written (ADR-5 decision 7). */
export const NOTE_READERS_TEXT = 'Everyone who can open this page with an Admin key can read it.';

/** A player's note, if they have one: the plain text as typed, with its line breaks. */
export function PrivateNoteText({
  note,
  className,
}: {
  note: PlayerNote | undefined;
  className?: string;
}) {
  if (!note) return null;
  return (
    <div
      className={cn('min-w-0 border-l-2 border-primary/50 pl-2 text-sm', className)}
      data-testid="player-note"
    >
      <span className="text-xs text-muted-foreground">Private note</span>
      <p className="whitespace-pre-wrap wrap-anywhere" data-testid="player-note-text">
        {note.text}
      </p>
    </div>
  );
}

/** "Add note" or "Edit note". It works whether or not the game server runs. */
export function PrivateNoteButton({ notes, player }: { notes: PrivateNotes; player: NotedPlayer }) {
  const label = notes.byUid.has(player.uid) ? 'Edit note' : 'Add note';
  return (
    <Button
      variant="outline"
      size="sm"
      className="min-h-11"
      onClick={(event) => notes.onEdit({ uid: player.uid, name: player.name }, event.currentTarget)}
      aria-label={`${label} on ${player.name}`}
      data-testid="player-note-edit"
    >
      <NotebookPen className="mr-2 h-4 w-4" aria-hidden="true" />
      {label}
    </Button>
  );
}

interface PrivateNoteFieldProps {
  label: ReactNode;
  /** Who sees the note, and who does not */
  hint: ReactNode;
  value: string;
  onChange: (text: string) => void;
  /** The text is being sent: it can be read but not changed */
  readOnly?: boolean;
  /** An element that says what went wrong */
  errorId?: string;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  /** Prefix of the test IDs */
  testId: string;
}

export function PrivateNoteField({
  label,
  hint,
  value,
  onChange,
  readOnly = false,
  errorId,
  textareaRef,
  testId,
}: PrivateNoteFieldProps) {
  const ids = { field: useId(), hint: useId(), left: useId() };
  const left = NOTE_TEXT_MAX - noteLength(value);
  const tooLong = left < 0;
  return (
    <div className="space-y-1">
      <label htmlFor={ids.field} className="text-sm font-medium">
        {label}
      </label>
      <p id={ids.hint} className="text-sm text-muted-foreground" data-testid={`${testId}-hint`}>
        {hint}
      </p>
      <Textarea
        id={ids.field}
        ref={textareaRef}
        rows={5}
        className="max-h-[40dvh] min-h-24 wrap-anywhere"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        readOnly={readOnly}
        aria-invalid={tooLong || errorId !== undefined}
        aria-describedby={[ids.hint, ids.left, errorId].filter(Boolean).join(' ')}
        data-testid={testId}
      />
      <p
        id={ids.left}
        className={cn('text-xs', tooLong ? 'text-destructive' : 'text-muted-foreground')}
        data-testid={`${testId}-left`}
      >
        {tooLong
          ? `${-left} ${left === -1 ? 'character' : 'characters'} over the limit of ${NOTE_TEXT_MAX}`
          : `${left} of ${NOTE_TEXT_MAX} characters left`}
      </p>
    </div>
  );
}
