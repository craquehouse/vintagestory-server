import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Terminal, type IDecorationOptions } from '@xterm/xterm';
import { MAX_KEPT_LINES, SCROLLBACK_ROWS } from './console-lines';
import { ConsoleScreen, REPLACEMENT_PAUSE_MS, SEARCH_INTERVAL_MS } from './console-screen';
import { MAX_COUNTED_MATCHES, type ConsoleSearchResult } from './console-search';
import { getSearchColors } from './terminal-themes';

// The real screen and the real xterm: a terminal that is not opened still parses, wraps,
// scrolls and keeps decorations.

const ROWS = 10;
const COLS = 40;
const ACTIVE = getSearchColors('dark').active.background;

let terminal: Terminal;
let consoleScreen: ConsoleScreen;
let result: ConsoleSearchResult | null;
let decorations: IDecorationOptions[];

/** Let xterm parse what was written, and an open search run on it. */
const settle = () => vi.advanceTimersByTime(SEARCH_INTERVAL_MS + 50);

function receive(...lines: string[]): void {
  for (const line of lines) consoleScreen.receive(line, 'console');
}

function search(text: string, matchCase = false): void {
  consoleScreen.setSearch({ text, matchCase });
  settle();
}

const next = () => (consoleScreen.searchNext(), settle());
const previous = () => (consoleScreen.searchPrevious(), settle());
const count = () => `${result?.active} of ${result?.total}`;
const viewport = () => terminal.buffer.active.viewportY;
const isAtBottom = () => viewport() === terminal.buffer.active.baseY;

const rowText = (row: number) =>
  terminal.buffer.active.getLine(row)?.translateToString(true) ?? 'no such row';

interface Highlight {
  row: number;
  x: number;
  text: string;
  isActive: boolean;
}

/** The highlights there are now, from top to bottom, with the text in their cells. */
function highlights(): Highlight[] {
  return decorations
    .filter(({ marker }) => !marker.isDisposed)
    .map(({ marker, x = 0, width = 1, backgroundColor }) => ({
      row: marker.line,
      x,
      text: terminal.buffer.active.getLine(marker.line)!.translateToString(false, x, x + width),
      isActive: backgroundColor === ACTIVE,
    }))
    .sort((a, b) => a.row - b.row || a.x - b.x);
}

const activeHighlight = () => highlights().filter(({ isActive }) => isActive);

function start(cols = COLS): void {
  terminal = new Terminal({
    rows: ROWS,
    cols,
    convertEol: true,
    scrollback: SCROLLBACK_ROWS,
    allowProposedApi: true,
  });
  decorations = [];
  const register = terminal.registerDecoration.bind(terminal);
  vi.spyOn(terminal, 'registerDecoration').mockImplementation((options) => {
    decorations.push(options);
    return register(options);
  });
  consoleScreen = new ConsoleScreen({ levelColors: false, markup: true });
  result = null;
  consoleScreen.onSearchResult = (found) => (result = found);
  consoleScreen.attach(terminal);
}

beforeEach(() => {
  vi.useFakeTimers();
  start();
});

afterEach(() => {
  terminal.dispose();
  vi.useRealTimers();
});

describe('finding', () => {
  it('highlights every match, the active one differently, and goes round both ways', () => {
    receive('Bob joined', 'nothing', 'bob and BOB');
    search('bob');
    expect(count()).toBe('1 of 3');
    expect(highlights()).toEqual([
      { row: 0, x: 0, text: 'Bob', isActive: true },
      { row: 2, x: 0, text: 'bob', isActive: false },
      { row: 2, x: 8, text: 'BOB', isActive: false },
    ]);

    next();
    next();
    expect(count()).toBe('3 of 3');
    expect(activeHighlight()).toEqual([{ row: 2, x: 8, text: 'BOB', isActive: true }]);
    next();
    expect(count()).toBe('1 of 3');
    previous();
    expect(count()).toBe('3 of 3');
    previous();
    expect(count()).toBe('2 of 3');
  });

  it('respects case when asked', () => {
    receive('Bob bob BOB');
    search('bob', true);
    expect(highlights().map(({ text }) => text)).toEqual(['bob']);
    search('bob');
    expect(result?.total).toBe(3);
  });

  it('finds nothing for a missing word and for an empty query', () => {
    receive('one', 'two');
    for (const text of ['three', '', 'one\ntwo']) {
      search(text);
      expect(result).toMatchObject({ active: 0, total: 0 });
      expect(highlights()).toEqual([]);
    }
    next();
    previous();
    expect(result).toMatchObject({ active: 0, total: 0 });
  });

  it.each(['.*', '[Server', '(', '\\d+', '$^', 'a|b', '<x>', '?'])(
    'reads %s as text, not as a pattern',
    (text) => {
      receive('plain a b 12', `before ${text} after`);
      search(text);
      expect(highlights()).toMatchObject([{ row: 1, x: 7, text }]);
    }
  );

  it('finds a match across the end of a row, and one of several rows', () => {
    receive('x'.repeat(COLS - 3) + 'needle in a wrapped line', 'after');
    search('needle');
    expect(count()).toBe('1 of 1');
    expect(highlights()).toEqual([
      { row: 0, x: COLS - 3, text: 'nee', isActive: true },
      { row: 1, x: 0, text: 'dle', isActive: true },
    ]);

    const long = 'abcdefghijklm'.repeat(300);
    receive(long);
    search(long);
    expect(count()).toBe('1 of 1');
    search(`${long}n`);
    expect(count()).toBe('0 of 0');
    search('z'.repeat(200_000));
    expect(count()).toBe('0 of 0');
  });

  it('highlights the right cells after wide, combined and longer lower-case characters', () => {
    receive('日本 e\u0301 😀 İstanbul Bob', '日'.repeat(COLS / 2 - 1) + 'a日Bob');
    search('bob');
    expect(highlights()).toMatchObject([
      { row: 0, text: 'Bob' },
      { row: 2, x: 2, text: 'Bob' },
    ]);
    search('日a日');
    expect(highlights()).toMatchObject([{ row: 1 }, { row: 2, x: 0 }]);
    search('istanbul');
    expect(count()).toBe('0 of 0');
    search('İSTANBUL');
    expect(count()).toBe('1 of 1');
  });

  it('counts matches that do not overlap, so next reaches each one', () => {
    receive('aaaa');
    search('aa');
    expect(count()).toBe('1 of 2');
    next();
    expect(activeHighlight()).toMatchObject([{ x: 2, text: 'aa' }]);
  });

  it('tells 1000 matches from more', () => {
    receive(...Array.from({ length: MAX_COUNTED_MATCHES }, () => 'foo'));
    search('foo');
    expect(result?.total).toBe(1000);
    receive('foo');
    settle();
    expect(result?.total).toBe(1001);
    // The ones on the screen are highlighted all the same
    terminal.scrollToBottom();
    vi.advanceTimersByTime(50);
    expect(highlights().some(({ row }) => row === 1000)).toBe(true);
  });

  it('searches one line that takes thousands of rows', () => {
    receive('x'.repeat(COLS * 5000) + 'needle');
    search('needle');
    expect(count()).toBe('1 of 1');
    expect(activeHighlight()).toMatchObject([{ row: 5000, text: 'needle' }]);
  });

  it('finds what is shown: styled markup without its tags, and raw text with them', () => {
    receive('<font color="red">red</font> &lt;b&gt; <a href="http://x/é">link</a>');
    const found = (text: string) => {
      search(text);
      return result!.total;
    };
    expect([found('font'), found('<b>'), found('&lt;'), found('/%C3%A9')]).toEqual([0, 1, 0, 1]);
    consoleScreen.setOptions({ levelColors: false, markup: false });
    expect([found('font'), found('<b>'), found('&lt;'), found('/%C3%A9')]).toEqual([2, 0, 1, 0]);
  });
});

describe('the active match', () => {
  it('starts in the view or below it, or else at the nearest above', () => {
    receive(...Array.from({ length: 100 }, (_, i) => (i % 10 === 0 ? `match ${i}` : `line ${i}`)));
    settle();
    terminal.scrollToLine(35);
    search('match');
    expect(count()).toBe('5 of 10');
    consoleScreen.setSearch(null);
    terminal.scrollToBottom();
    search('match 2');
    expect(rowText(activeHighlight()[0].row)).toBe('match 20');
  });

  it('stays while the reader types more of the word', () => {
    receive('error one', 'error two', 'errors three');
    search('err');
    next();
    expect(count()).toBe('2 of 3');
    search('error');
    expect(count()).toBe('2 of 3');
    search('errors');
    expect(count()).toBe('1 of 1');
  });

  it('is shown in the view, which then no longer follows the output', () => {
    receive(...Array.from({ length: 50 }, (_, i) => `line ${i + 1}`));
    search('line 50');
    // The match was in view; the view gave up following and still shows it
    expect(isAtBottom()).toBe(false);
    const top = viewport();
    expect(activeHighlight()[0].row).toBeLessThan(top + ROWS);
    receive(...Array.from({ length: 30 }, () => 'more'));
    settle();
    expect(viewport()).toBe(top);

    search('line 7');
    expect(rowText(activeHighlight()[0].row)).toBe('line 7');
    expect(viewport()).toBeLessThanOrEqual(6);
    expect(viewport() + ROWS).toBeGreaterThan(6);
  });

  it('stays in view when a console of less than a page grows', () => {
    receive('needle');
    search('needle');
    receive(...Array.from({ length: 40 }, () => 'more'));
    settle();
    expect(viewport()).toBe(0);
    terminal.scrollToBottom();
    receive('more');
    settle();
    expect(isAtBottom()).toBe(true);
  });

  it('is kept by a new width, and highlighted where it is now', () => {
    receive(`${'x'.repeat(50)} needle`, 'needle two');
    search('needle');
    next();
    previous();
    terminal.resize(30, ROWS);
    settle();
    expect(count()).toBe('1 of 2');
    expect(activeHighlight()).toEqual([{ row: 1, x: 21, text: 'needle', isActive: true }]);
  });

  it('is kept by a changed option, though other matches come before it', () => {
    receive('<font color="red">a</font>', 'color one', 'color two');
    search('color');
    next();
    expect(rowText(activeHighlight()[0].row)).toBe('color two');
    consoleScreen.setOptions({ levelColors: false, markup: false });
    settle();
    expect(count()).toBe('3 of 3');
    expect(rowText(activeHighlight()[0].row)).toBe('color two');
  });

  it('is kept by a reconnect while its line is there', () => {
    const lines = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i} foo`);
    receive(...lines(1, 60));
    search('foo');
    search('line 30 foo');
    search('foo');
    expect(count()).toBe('30 of 60');
    const inView = rowText(viewport());

    consoleScreen.connectionOpened();
    receive(...lines(11, 80));
    settle();
    expect(count()).toBe('20 of 70');
    expect(rowText(activeHighlight()[0].row)).toBe('line 30 foo');
    expect(rowText(viewport())).toBe(inView);

    consoleScreen.connectionOpened();
    receive(...lines(50, 120));
    settle();
    expect(result?.total).toBe(71);
    expect(result?.active).toBeGreaterThan(0);
  });
});

describe('new lines', () => {
  it('are counted while they keep coming, and never move the view or the active match', () => {
    receive(...Array.from({ length: 40 }, (_, i) => `foo ${i + 1}`));
    search('foo 5');
    search('foo');
    expect(count()).toBe('5 of 40');
    const top = viewport();
    const seen = new Set<number>();
    for (let i = 0; i < 20; i++) {
      receive('foo again');
      vi.advanceTimersByTime(100);
      seen.add(result!.total);
      expect(viewport()).toBe(top);
    }
    expect(seen.size).toBeGreaterThan(5);
    settle();
    expect(count()).toBe('5 of 60');
  });

  it('are searched a few times a second, however many there are', () => {
    receive('foo');
    search('foo');
    const onResult = vi.fn();
    consoleScreen.onSearchResult = onResult;
    for (let i = 0; i < 200; i++) {
      receive('foo');
      vi.advanceTimersByTime(5);
    }
    expect(onResult.mock.calls.length).toBeLessThanOrEqual(1000 / SEARCH_INTERVAL_MS);
  });

  it('bring the first match without moving the view', () => {
    receive(...Array.from({ length: 40 }, () => 'line'));
    settle();
    terminal.scrollToLine(3);
    search('foo');
    receive('foo');
    settle();
    expect(count()).toBe('1 of 1');
    expect(viewport()).toBe(3);
  });

  it('push the oldest out of the search, though the terminal still shows them', () => {
    receive(...Array.from({ length: 100 }, () => 'old foo'));
    search('foo');
    expect(result).toMatchObject({ total: 100, lineCount: 100, isLimited: false });
    receive(...Array.from({ length: MAX_KEPT_LINES - 100 }, () => 'other'));
    settle();
    expect(result).toMatchObject({ total: 100, lineCount: MAX_KEPT_LINES, isLimited: true });
    receive(...Array.from({ length: 90 }, () => 'other'));
    settle();
    // The view started at the end, so the active match is the 92nd and still there
    expect(result).toMatchObject({ active: 2, total: 10, lineCount: MAX_KEPT_LINES });
    expect(activeHighlight()[0].row).toBe(91);
    expect(rowText(0)).toBe('old foo');
  });

  it('that make xterm drop rows leave the highlights on their text, and are told', () => {
    terminal.dispose();
    start();
    // Seven rows each: 2000 of them do not fit
    const long = (i: number) => `foo ${i} ${'x'.repeat(COLS * 6)}`;
    receive(...Array.from({ length: MAX_KEPT_LINES }, (_, i) => long(i)));
    search('foo');
    expect(result!.lineCount).toBeLessThan(MAX_KEPT_LINES);
    expect(result!.lineCount).toBeGreaterThan(1400);
    expect(result).toMatchObject({ isLimited: true });
    const active = rowText(activeHighlight()[0].row);
    receive(...Array.from({ length: 3 }, (_, i) => long(i)));
    vi.advanceTimersByTime(20); // parsed, and not searched again yet
    expect(rowText(activeHighlight()[0].row)).toBe(active);
    expect(highlights().every(({ text }) => text === 'foo')).toBe(true);
    settle();
    expect(rowText(activeHighlight()[0].row)).toBe(active);
  });
});

describe('the console', () => {
  it('searches again after Clear and on another source', () => {
    receive('foo', 'foo');
    search('foo');
    consoleScreen.clear();
    settle();
    expect(result).toMatchObject({ total: 0, lineCount: 0 });
    receive('foo');
    settle();
    expect(count()).toBe('1 of 1');

    consoleScreen.changeSource();
    settle();
    expect(result?.total).toBe(0);
    expect(highlights()).toEqual([]);
    consoleScreen.connectionOpened();
    receive(...Array.from({ length: 50 }, (_, i) => `foo ${i}`));
    vi.advanceTimersByTime(REPLACEMENT_PAUSE_MS + 50);
    // As if searched afresh when the whole file is there, which still opens at its end
    expect(result?.total).toBe(50);
    expect(isAtBottom()).toBe(true);
    expect(activeHighlight()[0].row).toBe(viewport());
  });

  it('waits for the new history while the old one is on the screen', () => {
    receive('foo old');
    settle();
    consoleScreen.connectionOpened();
    receive('foo 1', 'foo 2');
    consoleScreen.setSearch({ text: 'foo', matchCase: false });
    vi.advanceTimersByTime(REPLACEMENT_PAUSE_MS / 2);
    expect(count()).toBe('1 of 1');
    settle();
    expect(result?.total).toBe(2);
  });

  it('highlights the matches a reader scrolls to', () => {
    receive(...Array.from({ length: 500 }, (_, i) => `foo ${i}`));
    search('foo 0');
    search('foo');
    expect(highlights().length).toBeLessThanOrEqual(3 * ROWS);
    for (const row of [200, 205, 480, 0]) {
      terminal.scrollToLine(row);
      vi.advanceTimersByTime(50);
      const shown = highlights().map((highlight) => highlight.row);
      for (let i = row; i < row + ROWS; i++) expect(shown).toContain(i);
    }
  });

  it('leaves nothing in the terminal when the search ends', () => {
    receive('foo', 'other');
    search('foo');
    consoleScreen.setSearch(null);
    settle();
    expect(highlights()).toEqual([]);
    expect(terminal.markers).toEqual([]);
    result = null;
    receive('foo');
    settle();
    expect(result).toBeNull();
  });

  it('goes on in a new terminal', () => {
    receive('foo');
    search('foo');
    consoleScreen.detach();
    terminal.dispose();
    receive('foo');
    const screenBefore = consoleScreen;
    start();
    consoleScreen = screenBefore;
    consoleScreen.attach(terminal);
    settle();
    expect(result?.total).toBe(2);
    expect(highlights()).toHaveLength(2);
  });
});
