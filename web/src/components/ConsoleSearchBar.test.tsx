import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ConsoleSearchQuery, ConsoleSearchResult } from '@/lib/console-search';
import { ANNOUNCE_DELAY_MS, ANNOUNCE_INTERVAL_MS, ConsoleSearchBar } from './ConsoleSearchBar';

const handlers = {
  onQueryChange: vi.fn(),
  onNext: vi.fn(),
  onPrevious: vi.fn(),
  onClose: vi.fn(),
};

const found = (active: number, total: number, lineCount = 50): ConsoleSearchResult => ({
  active,
  total,
  lineCount,
  isLimited: lineCount >= 2000,
});

function bar(result: ConsoleSearchResult | null, query: Partial<ConsoleSearchQuery> = {}) {
  return (
    <ConsoleSearchBar
      query={{ text: 'foo', matchCase: false, ...query }}
      result={result}
      inputRef={null}
      {...handlers}
    />
  );
}

const count = () => screen.getByTestId('console-search-count').textContent;
const announced = () => screen.getByRole('status').textContent;
const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe('ConsoleSearchBar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    [found(3, 41), '3 of 41'],
    [found(1000, 1000), '1000 of 1000'],
    [found(5, 1001), 'More than 1000'],
    [found(0, 0), 'No matches'],
    [null, ''],
  ])('says what was found: %o', (result, text) => {
    render(bar(result));
    expect(count()).toBe(text);
  });

  it('says nothing and offers no match for an empty query', () => {
    render(bar(found(0, 0), { text: '' }));
    expect(count()).toBe('');
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Previous match' })).toBeDisabled();
  });

  it('says that only the latest lines are searched when there may be older ones', () => {
    const { rerender } = render(bar(found(1, 2)));
    expect(screen.queryByText(/lines are searched/)).not.toBeInTheDocument();
    rerender(bar(found(1, 2, 2000)));
    expect(screen.getByRole('textbox', { name: 'Find in console' })).toHaveAccessibleDescription(
      'Only the latest 2000 lines are searched'
    );
  });

  it('goes on with Enter, back with Shift+Enter, and not while a word is being composed', () => {
    render(bar(found(1, 2)));
    const input = screen.getByRole('textbox', { name: 'Find in console' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(handlers.onNext).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(handlers.onPrevious).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(handlers.onNext).toHaveBeenCalledTimes(1);
  });

  it('has buttons for the case, the matches and closing', () => {
    render(bar(found(1, 2)));
    const matchCase = screen.getByRole('button', { name: 'Match case' });
    expect(matchCase).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(matchCase);
    expect(handlers.onQueryChange).toHaveBeenCalledWith({ text: 'foo', matchCase: true });
    fireEvent.click(screen.getByRole('button', { name: 'Next match' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous match' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
    expect(handlers.onNext).toHaveBeenCalledTimes(1);
    expect(handlers.onPrevious).toHaveBeenCalledTimes(1);
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
  });

  it('announces the count once the reader pauses', () => {
    const { rerender } = render(bar(null, { text: '' }));
    const input = screen.getByRole('textbox', { name: 'Find in console' });
    fireEvent.change(input, { target: { value: 'f' } });
    rerender(bar(found(1, 90)));
    advance(ANNOUNCE_DELAY_MS - 100);
    fireEvent.change(input, { target: { value: 'fo' } });
    rerender(bar(found(1, 41)));
    advance(ANNOUNCE_DELAY_MS - 100);
    expect(announced()).toBe('');
    advance(100);
    expect(announced()).toBe('1 of 41');
  });

  it('announces the count of a kept search text soon after the bar opens', () => {
    const { rerender } = render(bar(null));
    advance(250);
    rerender(bar(found(1, 41)));
    advance(ANNOUNCE_DELAY_MS);
    expect(announced()).toBe('1 of 41');
  });

  it('announces new lines now and then, not one by one', () => {
    const { rerender } = render(bar(found(1, 1)));
    advance(ANNOUNCE_INTERVAL_MS);
    expect(announced()).toBe('1 of 1');

    const heard = new Set<string | null>();
    for (let i = 1; i <= 100; i++) {
      rerender(bar(found(1, 1 + i)));
      advance(250);
      heard.add(announced());
    }
    expect(count()).toBe('1 of 101');
    expect([...heard]).toEqual(['1 of 1', '1 of 41', '1 of 81']);

    // A key is answered soon all the same
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find in console' }), { key: 'Enter' });
    rerender(bar(found(2, 101)));
    advance(ANNOUNCE_DELAY_MS);
    expect(announced()).toBe('2 of 101');
  });
});
