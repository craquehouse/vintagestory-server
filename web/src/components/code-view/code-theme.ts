/**
 * The look of CodeView and RevisionCompare, from the app's theme tokens.
 *
 * The tokens change with the page's theme by themselves. CodeMirror's own styles (cursor,
 * panels, search and the merge view's change marks) come in a light and a dark form, and
 * `darkMode` picks which; keep it in a Compartment so a theme change can replace it.
 */

import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

const SELECTION = 'color-mix(in srgb, var(--primary) 25%, transparent)';

export const codeTheme: Extension = EditorView.theme({
  '&': { fontSize: '0.875rem', backgroundColor: 'transparent' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono, ui-monospace, monospace)' },
  '.cm-content': { caretColor: 'var(--foreground)' },
  '.cm-cursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--muted-foreground)',
    borderRight: '1px solid var(--border)',
  },
  '.cm-activeLineGutter': { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' },
  // As specific as CodeMirror's own rules, so the focused selection is covered too
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    { background: SELECTION },
  '.cm-content ::selection': { backgroundColor: SELECTION },
  '.cm-selectionMatch': {
    backgroundColor: 'color-mix(in srgb, var(--success) 20%, transparent)',
  },
  '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--warning) 25%, transparent)' },
  '.cm-searchMatch-selected': { outline: '2px solid var(--ring)' },
  '.cm-panels': { backgroundColor: 'var(--popover)', color: 'var(--popover-foreground)' },
  '.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
  '.cm-textfield': {
    backgroundColor: 'var(--background)',
    color: 'var(--foreground)',
    border: '1px solid var(--input)',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--secondary)',
    color: 'var(--secondary-foreground)',
    border: '1px solid var(--input)',
    '&:active': { backgroundImage: 'none', backgroundColor: 'var(--accent)' },
  },
});

/** Whether CodeMirror uses the dark form of its own styles. */
export function darkMode(dark: boolean): Extension {
  return EditorView.darkTheme.of(dark);
}
