/**
 * Private player notes on the Players page (Story 30.3, Epic 30 ADR-4 and ADR-5): what the
 * lists and the two dialogs share.
 */

import type { PlayerNote } from '@/api/types';

/** The same limit as the API (Story 30.2), in characters (code points). */
export const NOTE_TEXT_MAX = 2000;

export interface NotedPlayer {
  uid: string;
  name: string;
}

/**
 * The notes, for an Admin key once they are read. Every other case is `undefined`, and a
 * list without it shows no note and no note control.
 */
export interface PrivateNotes {
  byUid: ReadonlyMap<string, PlayerNote>;
  /** Open the shared dialog; `opener` gets the focus back when it closes */
  onEdit: (player: NotedPlayer, opener: HTMLElement) => void;
}

/** The text as the API keeps it. */
export function normalizeNote(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

/** The length as the API counts it: an emoji is one character, not two. */
export function noteLength(text: string): number {
  return [...normalizeNote(text)].length;
}

/** A blank text removes the note. */
export function isBlankNote(text: string): boolean {
  return text.trim() === '';
}

/** Whether saving `text` would change a player's note. */
export function changesNote(text: string, note: PlayerNote | undefined): boolean {
  if (isBlankNote(text)) return note !== undefined;
  return normalizeNote(text) !== note?.text;
}

export interface NoteDraft {
  text: string;
  /** `updatedAt` of the note the edit started from; undefined when there was none */
  basedOn: string | undefined;
}

/**
 * Unsaved notes, by player UID, kept in memory while the app runs: going back in the browser
 * closes the dialog without asking, and `BrowserRouter` cannot block that (as
 * `config-drafts.ts`, Story 23.5). Never written to storage: a note can hold a real name.
 */
const drafts = new Map<string, NoteDraft>();

/** Pure: safe during render. */
export function getNoteDraft(uid: string): NoteDraft | undefined {
  return drafts.get(uid);
}

export function setNoteDraft(uid: string, draft: NoteDraft): void {
  drafts.set(uid, draft);
}

export function clearNoteDraft(uid: string): void {
  drafts.delete(uid);
}
