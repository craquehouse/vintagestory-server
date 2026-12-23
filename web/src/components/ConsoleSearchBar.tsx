import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, Ref } from 'react';
import { CaseSensitive, ChevronDown, ChevronUp, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  MAX_COUNTED_MATCHES,
  type ConsoleSearchQuery,
  type ConsoleSearchResult,
} from '@/lib/console-search';
import { cn } from '@/lib/utils';

/** The count is announced this long after the reader's last key or click. */
export const ANNOUNCE_DELAY_MS = 500;
/** While only new lines change it, it is announced at most this often. */
export const ANNOUNCE_INTERVAL_MS = 10_000;

/** Larger to touch on phones, but small enough that the console keeps room for its lines. */
const BUTTON_CLASS = 'h-7 w-7 max-lg:size-9';

export interface ConsoleSearchBarProps {
  query: ConsoleSearchQuery;
  /** What was found; null before the first search. */
  result: ConsoleSearchResult | null;
  inputRef: Ref<HTMLInputElement>;
  onQueryChange: (query: ConsoleSearchQuery) => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
}

/** The count as the bar shows it. */
function countText({ text }: ConsoleSearchQuery, result: ConsoleSearchResult | null): string {
  if (text === '' || result === null) return '';
  if (result.total === 0) return 'No matches';
  if (result.total > MAX_COUNTED_MATCHES) return `More than ${MAX_COUNTED_MATCHES}`;
  return `${result.active} of ${result.total}`;
}

/**
 * The count for a screen reader: soon after the reader did something, and only now and then
 * while new lines change it.
 */
function useAnnouncedCount(count: string): { announced: string; noteAction: () => void } {
  const [announced, setAnnounced] = useState('');
  const latest = useRef(count);
  const lastAction = useRef(0);
  const timer = useRef<{ id: number; due: number } | null>(null);

  // Opening the bar is an action too: a search text that was kept is answered soon
  useEffect(() => {
    lastAction.current = Date.now();
  }, []);

  useEffect(() => {
    latest.current = count;
    const now = Date.now();
    const isFromReader = now - lastAction.current < ANNOUNCE_DELAY_MS;
    const due = now + (isFromReader ? ANNOUNCE_DELAY_MS : ANNOUNCE_INTERVAL_MS);
    if (timer.current) {
      if (!isFromReader && timer.current.due <= due) return;
      window.clearTimeout(timer.current.id);
    }
    const id = window.setTimeout(() => {
      timer.current = null;
      setAnnounced(latest.current);
    }, due - now);
    timer.current = { id, due };
  }, [count]);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current.id);
      timer.current = null;
    },
    []
  );

  return { announced, noteAction: () => (lastAction.current = Date.now()) };
}

/**
 * The console's search bar (Epic 35 ADR-6). Enter goes to the next match and Shift+Enter to the
 * previous one; Escape is the panel's, because it works in the terminal too.
 */
export function ConsoleSearchBar({
  query,
  result,
  inputRef,
  onQueryChange,
  onNext,
  onPrevious,
  onClose,
}: ConsoleSearchBarProps) {
  const noteId = useId();
  const count = countText(query, result);
  const { announced, noteAction } = useAnnouncedCount(count);
  const hasMatches = query.text !== '' && result !== null && result.total > 0;

  const act = (action: () => void) => () => {
    noteAction();
    action();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter also ends the input of a Chinese or Japanese word
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    act(event.shiftKey ? onPrevious : onNext)();
  };

  return (
    <div
      role="search"
      aria-label="Console"
      className="flex flex-shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-muted/50 px-3 py-1.5"
      data-testid="console-search"
    >
      <Input
        ref={inputRef}
        type="text"
        value={query.text}
        onChange={(event) =>
          act(() => onQueryChange({ ...query, text: event.currentTarget.value }))()
        }
        onKeyDown={handleKeyDown}
        placeholder="Find in console"
        aria-label="Find in console"
        aria-describedby={result?.isLimited ? noteId : undefined}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        className="h-8 min-w-40 flex-1 basis-48 font-mono max-lg:h-9"
      />
      <div className="flex items-center gap-1">
        <span
          className="min-w-20 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
          data-testid="console-search-count"
        >
          {count}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={act(() => onQueryChange({ ...query, matchCase: !query.matchCase }))}
          aria-label="Match case"
          aria-pressed={query.matchCase}
          title="Match case"
          className={cn(BUTTON_CLASS, query.matchCase && 'bg-accent text-accent-foreground')}
        >
          <CaseSensitive className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={act(onPrevious)}
          disabled={!hasMatches}
          aria-label="Previous match"
          title="Previous match (Shift+Enter)"
          className={BUTTON_CLASS}
        >
          <ChevronUp className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={act(onNext)}
          disabled={!hasMatches}
          aria-label="Next match"
          title="Next match (Enter)"
          className={BUTTON_CLASS}
        >
          <ChevronDown className="h-4 w-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label="Close search"
          title="Close search (Escape)"
          className={BUTTON_CLASS}
        >
          <X className="h-4 w-4" />
        </Button>
      </div>
      {result?.isLimited && (
        <p id={noteId} className="basis-full text-xs text-muted-foreground">
          Only the latest {result.lineCount} lines are searched
        </p>
      )}
      <span role="status" className="sr-only" data-testid="console-search-announcement">
        {announced}
      </span>
    </div>
  );
}
