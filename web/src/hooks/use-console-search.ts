import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { ConsoleScreen } from '@/lib/console-screen';
import type { ConsoleSearchQuery, ConsoleSearchResult } from '@/lib/console-search';

/**
 * The console panel's search: whether its bar is open, what it looks for and found, the keys
 * that open and close it, and where the focus goes back to (Epic 35 ADR-6).
 */
export function useConsoleSearch(consoleScreen: ConsoleScreen) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState<ConsoleSearchQuery>({ text: '', matchCase: false });
  const [result, setResult] = useState<ConsoleSearchResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    consoleScreen.onSearchResult = setResult;
    return () => {
      consoleScreen.onSearchResult = null;
    };
  }, [consoleScreen]);

  const focusInput = useCallback(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);
  useEffect(() => {
    if (isOpen) focusInput();
  }, [isOpen, focusInput]);

  const isInBar = (element: Element | null) =>
    !!element && !!inputRef.current?.closest('[role="search"]')?.contains(element);

  const open = () => {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && !isInBar(focused)) {
      // Safari does not focus a button that is clicked
      returnFocusRef.current = focused === document.body ? null : focused;
    }
    if (isOpen) {
      focusInput();
      return;
    }
    setIsOpen(true);
    consoleScreen.setSearch(query);
  };

  const close = () => {
    if (isInBar(document.activeElement)) {
      returnFocusRef.current?.focus();
      // It can be gone or disabled by now
      if (isInBar(document.activeElement)) buttonRef.current?.focus();
    }
    returnFocusRef.current = null;
    setIsOpen(false);
    setResult(null);
    consoleScreen.setSearch(null);
  };

  const changeQuery = (changed: ConsoleSearchQuery) => {
    setQuery(changed);
    consoleScreen.setSearch(changed);
  };

  /**
   * For the panel's capture phase: xterm takes Ctrl+F for itself and stops it. A menu of the
   * panel is drawn elsewhere on the page, and its keys come here too, but are left alone.
   */
  const handleKeyDownCapture = (event: KeyboardEvent<HTMLElement>) => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    const isFind =
      event.key.toLowerCase() === 'f' &&
      event.ctrlKey !== event.metaKey &&
      !event.altKey &&
      !event.shiftKey;
    const isEscape = event.key === 'Escape' && isOpen && !event.nativeEvent.isComposing;
    if (!isFind && !isEscape) return;
    event.preventDefault();
    event.stopPropagation();
    if (isFind) open();
    else close();
  };

  return {
    isOpen,
    query,
    result,
    inputRef,
    buttonRef,
    open,
    close,
    changeQuery,
    handleKeyDownCapture,
  };
}
