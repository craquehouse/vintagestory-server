/**
 * RevisionCompare: an earlier version of a config file compared with its current text
 * (Story 23.7, Epic 23 ADR-8 decision 2).
 *
 * CodeMirror's merge view, read-only: side by side (the earlier version left, the current
 * text right) when `split`, else one view of the current text with the earlier lines shown
 * as deletions. Loaded on demand with the rest of CodeMirror (`LazyRevisionCompare`).
 */

import { useEffect, useRef } from 'react';
import { Compartment, EditorState, type Extension } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { syntaxHighlighting } from '@codemirror/language';
import { MergeView, unifiedMergeView } from '@codemirror/merge';
import { useTheme } from '@/hooks/use-theme';
import { cn } from '@/lib/utils';
import { codeTheme, darkMode } from './code-theme';
import { json5HighlightStyle, json5Language } from './json5-language';

export interface RevisionCompareProps {
  /** The earlier version's text. */
  original: string;
  /** The file's current text. */
  current: string;
  /** Side by side (wide screens) or unified (narrow ones). */
  split: boolean;
  wordWrap?: boolean;
  className?: string;
  'data-testid'?: string;
}

function readOnly(wordWrap: boolean, colorMode: Extension): Extension[] {
  return [
    lineNumbers(),
    json5Language,
    syntaxHighlighting(json5HighlightStyle),
    EditorState.readOnly.of(true),
    EditorView.editable.of(false),
    wordWrap ? EditorView.lineWrapping : [],
    codeTheme,
    colorMode,
  ];
}

export default function RevisionCompare({
  original,
  current,
  split,
  wordWrap = false,
  className,
  ...rest
}: RevisionCompareProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const host = useRef<HTMLDivElement>(null);
  const views = useRef<EditorView[]>([]);
  const colorMode = useRef(new Compartment());

  useEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const extensions = readOnly(wordWrap, colorMode.current.of(darkMode(isDark)));
    if (split) {
      const view = new MergeView({
        a: { doc: original, extensions },
        b: { doc: current, extensions },
        parent,
        gutter: true,
      });
      views.current = [view.a, view.b];
      return () => {
        view.destroy();
        views.current = [];
      };
    }
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: current,
        extensions: [
          ...extensions,
          unifiedMergeView({ original, mergeControls: false, gutter: true }),
        ],
      }),
    });
    views.current = [view];
    return () => {
      view.destroy();
      views.current = [];
    };
    // isDark is only the first value: the effect below sends theme changes into the views,
    // so they keep their scroll position
  }, [original, current, split, wordWrap]);

  useEffect(() => {
    for (const view of views.current) {
      view.dispatch({ effects: colorMode.current.reconfigure(darkMode(isDark)) });
    }
  }, [isDark]);

  return (
    <div
      ref={host}
      className={cn('h-full overflow-auto', className)}
      data-split={split ? 'true' : 'false'}
      data-testid={rest['data-testid']}
    />
  );
}
