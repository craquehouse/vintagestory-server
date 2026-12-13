/**
 * Unsaved config file edits, kept in memory while the app runs (Story 23.5).
 *
 * The app uses `BrowserRouter`, so leaving the Settings page cannot be blocked with
 * React Router's `useBlocker` (a data-router API). Instead an edit is kept here, by path
 * and by the version of the file it started from, and offered again ("Resume editing")
 * when the same file, unchanged on disk, is opened again. When the file did change on
 * disk, the edit is kept as a stale draft until the user loads or discards it. Never
 * written to storage: a config text can hold secrets. Gone when the browser tab is closed
 * or reloaded.
 */

export interface ConfigDraft {
  /** The version of the file the edit started from. */
  version: string;
  text: string;
}

const drafts = new Map<string, ConfigDraft>();

/** The paths with a draft: a new set each time a path is added or removed. */
let draftPaths: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function pathsChanged(): void {
  draftPaths = new Set(drafts.keys());
  for (const listener of listeners) listener();
}

/** The paths of the files with an unsaved edit (a snapshot for `useSyncExternalStore`). */
export function getDraftPaths(): ReadonlySet<string> {
  return draftPaths;
}

/** Calls `listener` when a file gains or loses its draft; returns the unsubscribe. */
export function subscribeToDrafts(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The draft for a file, if it was made from this version. Pure: safe during render. */
export function getDraft(path: string, version: string | undefined): ConfigDraft | undefined {
  const draft = drafts.get(path);
  return draft && draft.version === version ? draft : undefined;
}

/** The draft for a file that changed on disk since the edit. Pure: safe during render. */
export function getStaleDraft(path: string, version: string | undefined): ConfigDraft | undefined {
  const draft = drafts.get(path);
  return draft && version !== undefined && draft.version !== version ? draft : undefined;
}

export function setDraft(path: string, draft: ConfigDraft): void {
  const added = !drafts.has(path);
  drafts.set(path, draft);
  if (added) pathsChanged();
}

/** Forget a file's draft; with `version`, only a draft made from that version. */
export function clearDraft(path: string, version?: string): void {
  if (version !== undefined && drafts.get(path)?.version !== version) return;
  if (drafts.delete(path)) pathsChanged();
}

/** For tests: forget every draft. */
export function clearAllDrafts(): void {
  drafts.clear();
  pathsChanged();
}
