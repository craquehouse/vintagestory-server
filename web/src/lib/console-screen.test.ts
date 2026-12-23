import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { MAX_KEPT_LINES, SCROLLBACK_ROWS } from './console-lines';
import { ConsoleScreen, REPLACEMENT_LIMIT_MS, REPLACEMENT_PAUSE_MS } from './console-screen';

// These tests use the real xterm: a terminal that is not opened still parses, wraps and scrolls.

const ROWS = 10;
const COLS = 40;

let terminal: Terminal;
let consoleScreen: ConsoleScreen;

function newTerminal(): Terminal {
  return new Terminal({ rows: ROWS, cols: COLS, convertEol: true, scrollback: SCROLLBACK_ROWS });
}

/** Let xterm parse what was written, and a pending replacement be drawn. */
const settle = () => vi.advanceTimersByTime(REPLACEMENT_PAUSE_MS + 50);

function receive(...lines: string[]): void {
  for (const line of lines) consoleScreen.receive(line, 'console');
}

const numbered = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}`);

/** The terminal's lines, with wrapped rows joined and the empty rows at the end left out. */
function shownLines(): string[] {
  const buffer = terminal.buffer.active;
  const lines: string[] = [];
  for (let row = 0; row < buffer.baseY + buffer.cursorY; row++) {
    const line = buffer.getLine(row)!;
    if (line.isWrapped) lines[lines.length - 1] += line.translateToString(true);
    else lines.push(line.translateToString(true));
  }
  return lines;
}

const topRow = () =>
  terminal.buffer.active.getLine(terminal.buffer.active.viewportY)!.translateToString(true);
const isAtBottom = () => terminal.buffer.active.viewportY === terminal.buffer.active.baseY;

function scrollTo(text: string): void {
  const buffer = terminal.buffer.active;
  for (let row = 0; row < buffer.length; row++) {
    if (buffer.getLine(row)!.translateToString(true) === text) {
      terminal.scrollToLine(row);
      return;
    }
  }
  throw new Error(`no row reads ${text}`);
}

beforeEach(() => {
  vi.useFakeTimers();
  terminal = newTerminal();
  consoleScreen = new ConsoleScreen({ levelColors: false, markup: false });
  consoleScreen.attach(terminal);
  consoleScreen.connectionOpened();
});

afterEach(() => {
  consoleScreen.detach();
  terminal.dispose();
  vi.useRealTimers();
});

describe('ConsoleScreen', () => {
  it('writes lines as they arrive', () => {
    receive('one', 'two');
    vi.advanceTimersByTime(1);
    expect(shownLines()).toEqual(['one', 'two']);
  });

  it('draws the last 2000 lines when the terminal comes after them', () => {
    consoleScreen.detach();
    receive(...numbered(1, MAX_KEPT_LINES + 50));
    consoleScreen.attach(terminal);
    settle();
    expect(shownLines()).toEqual(numbered(51, MAX_KEPT_LINES + 50));
    expect(isAtBottom()).toBe(true);
  });

  it('lets a line change no colour, cursor, title or link', () => {
    const onTitle = vi.fn();
    terminal.onTitleChange(onTitle);
    receive(
      '\x1b[31mred',
      '\x1b]0;title\x07\x9b2J',
      '\x1b]8;;http://x\x07go',
      'a\rb\x08\x1b[5A',
      'x\x1bc',
      'end'
    );
    settle();

    expect(shownLines()).toEqual([
      '␛[31mred',
      '␛]0;title␇\ufffd2J',
      '␛]8;;http://x␇go',
      'a␍b␈␛[5A',
      'x␛c',
      'end',
    ]);
    expect(onTitle).not.toHaveBeenCalled();
    for (let row = 0; row < 6; row++) {
      const line = terminal.buffer.active.getLine(row)!;
      for (let col = 0; col < COLS; col++) {
        expect(line.getCell(col)!.isFgDefault()).toBe(true);
        expect(line.getCell(col)!.isUnderline()).toBe(0);
      }
    }
  });

  it('draws command echoes in cyan and manager errors in red', () => {
    receive('\x1b[36m[CMD] /help\x1b[0m', '{"type":"error","content":"Empty command"}', 'plain');
    settle();

    expect(shownLines()).toEqual(['[CMD] /help', 'Error: Empty command', 'plain']);
    const colour = (row: number) => terminal.buffer.active.getLine(row)!.getCell(0)!.getFgColor();
    expect([colour(0), colour(1), colour(2)]).toEqual([6, 1, -1]);
  });

  describe('a new connection', () => {
    it('shows no line twice, and the lines written meanwhile', () => {
      receive(...numbered(1, 30));
      settle();
      consoleScreen.connectionOpened();
      receive(...numbered(1, 35));
      settle();
      expect(shownLines()).toEqual(numbered(1, 35));

      receive('line 36');
      settle();
      expect(shownLines()).toEqual(numbered(1, 36));
      expect(isAtBottom()).toBe(true);
    });

    it('replaces lines that xterm has not parsed yet', () => {
      receive(...numbered(1, 30));
      consoleScreen.connectionOpened();
      receive(...numbered(1, 31));
      settle();
      expect(shownLines()).toEqual(numbered(1, 31));
    });

    it('keeps the lines when it sends nothing', () => {
      receive(...numbered(1, 30));
      settle();
      consoleScreen.connectionOpened();
      settle();
      consoleScreen.connectionOpened();
      vi.advanceTimersByTime(60_000);
      expect(shownLines()).toEqual(numbered(1, 30));
    });

    it('keeps the lines when it only answers an error, until its first line', () => {
      receive('one');
      consoleScreen.connectionOpened();
      receive('{"type":"error","content":"Server is not running"}');
      settle();
      expect(shownLines()).toEqual(['one', 'Error: Server is not running']);

      receive('one', 'two');
      settle();
      expect(shownLines()).toEqual(['one', 'two']);
    });

    it('that drops before its history is drawn is replaced by the next one', () => {
      receive(...numbered(1, 30));
      settle();
      scrollTo('line 12');
      consoleScreen.connectionOpened();
      receive(...numbered(1, 3));
      consoleScreen.connectionOpened();
      receive(...numbered(5, 40));
      settle();
      expect(shownLines()).toEqual(numbered(5, 40));
      expect(topRow()).toBe('line 12');
    });

    it('is drawn after a limit on a console that never pauses', () => {
      receive('old');
      settle();
      consoleScreen.connectionOpened();
      const step = REPLACEMENT_PAUSE_MS / 2;
      for (let time = 0; time <= REPLACEMENT_LIMIT_MS + step; time += step) {
        receive(`at ${time}`);
        vi.advanceTimersByTime(step);
      }
      expect(shownLines()[0]).toBe('at 0');
      expect(shownLines()).not.toContain('old');
    });

    it('keeps the view on the same line', () => {
      receive(...numbered(1, 100));
      settle();
      scrollTo('line 60');
      consoleScreen.connectionOpened();
      receive(...numbered(11, 130));
      settle();
      expect(shownLines()).toEqual(numbered(11, 130));
      expect(topRow()).toBe('line 60');

      // And new lines do not move it
      receive('line 131');
      settle();
      expect(topRow()).toBe('line 60');
    });

    it('shows the oldest line when the line in view is gone', () => {
      receive(...numbered(1, 100));
      settle();
      scrollTo('line 5');
      consoleScreen.connectionOpened();
      receive(...numbered(50, 150));
      settle();
      expect(topRow()).toBe('line 50');
    });

    it('shows the first row of the oldest line when the view was inside a wrapped one', () => {
      const long = (n: number) => `line ${n} ${'x'.repeat(100)}`;
      const longs = (from: number, to: number) =>
        Array.from({ length: to - from + 1 }, (_, i) => long(from + i));
      receive(...longs(1, 60));
      settle();
      // The third row of line 5
      terminal.scrollToLine(4 * 3 + 2);
      consoleScreen.connectionOpened();
      receive(...longs(30, 90));
      settle();
      expect(topRow()).toMatch(/^line 30 /);
    });
  });

  describe('redraw', () => {
    const long = (n: number) => `line ${n} ${'x'.repeat(100)}`;

    it('keeps a view at the bottom there', () => {
      receive(...numbered(1, 50));
      settle();
      consoleScreen.redraw();
      settle();
      expect(shownLines()).toEqual(numbered(1, 50));
      expect(isAtBottom()).toBe(true);
    });

    it('keeps any other view on the same line and row, wrapped lines included', () => {
      receive(...Array.from({ length: 50 }, (_, i) => long(i + 1)), '', ...numbered(51, 80));
      settle();
      // Every long line takes three rows; put the third row of line 20 at the top
      terminal.scrollToLine(19 * 3 + 2);
      consoleScreen.redraw();
      receive('line 81');
      settle();
      expect(terminal.buffer.active.viewportY).toBe(19 * 3 + 2);

      scrollTo('line 55');
      consoleScreen.redraw();
      settle();
      expect(topRow()).toBe('line 55');
      expect(shownLines()).toHaveLength(82);
    });

    it('shows the oldest kept line when the view was on one that is no longer kept', () => {
      receive(...numbered(1, MAX_KEPT_LINES + 100));
      settle();
      scrollTo('line 20');
      consoleScreen.redraw();
      settle();
      expect(topRow()).toBe('line 101');
    });

    it('shows the first row of the oldest kept line, although the view was inside a wrapped one', () => {
      receive(...Array.from({ length: MAX_KEPT_LINES + 10 }, (_, i) => long(i + 1)));
      settle();
      // The third row of line 5
      terminal.scrollToLine(4 * 3 + 2);
      consoleScreen.redraw();
      settle();
      expect(topRow()).toMatch(/^line 11 /);
    });

    it('draws a pending replacement at once', () => {
      receive(...numbered(1, 50));
      settle();
      scrollTo('line 20');
      consoleScreen.connectionOpened();
      receive(...numbered(5, 60));
      consoleScreen.redraw();
      vi.advanceTimersByTime(1);
      expect(shownLines()).toEqual(numbered(5, 60));
      expect(topRow()).toBe('line 20');
    });
  });

  describe('level colours', () => {
    const stamped = (level: string, text: string) =>
      `23.12.2026 04:10:35 [Server ${level}] ${text}`;
    const TRACE = '   at Game.Tick()';
    const RED = 1;
    const YELLOW = 3;
    const CYAN = 6;
    const DEFAULT = -1;

    /** The palette colour of each shown line's first character that is not a space. */
    function colours(): number[] {
      const buffer = terminal.buffer.active;
      const found: number[] = [];
      for (let row = 0; row < buffer.baseY + buffer.cursorY; row++) {
        const line = buffer.getLine(row)!;
        if (line.isWrapped) continue;
        const col = line.translateToString(true).search(/\S/);
        found.push(line.getCell(Math.max(col, 0))!.getFgColor());
      }
      return found;
    }

    it('changes the lines already shown and new ones, both ways', () => {
      receive(stamped('Error', 'a'), TRACE, stamped('Notification', 'b'));
      settle();
      expect(colours()).toEqual([DEFAULT, DEFAULT, DEFAULT]);

      consoleScreen.setOptions({ levelColors: true, markup: false });
      receive(stamped('Warning', 'c'), TRACE);
      settle();
      expect(colours()).toEqual([RED, RED, DEFAULT, YELLOW, YELLOW]);

      consoleScreen.setOptions({ levelColors: false, markup: false });
      receive(TRACE);
      settle();
      expect(colours()).toEqual(Array(6).fill(DEFAULT));
    });

    it('draws nothing again when no option changed', () => {
      const write = vi.spyOn(terminal, 'write');
      consoleScreen.setOptions({ levelColors: false, markup: false });
      expect(write).not.toHaveBeenCalled();
    });

    it('keeps the view on the same line', () => {
      receive(...numbered(1, 100));
      settle();
      scrollTo('line 40');
      consoleScreen.setOptions({ levelColors: true, markup: false });
      settle();
      expect(topRow()).toBe('line 40');
    });

    it('styles the markup of the lines already shown and new ones, both ways', () => {
      const tagged = 'a <strong>b</strong>';
      const isBold = (row: number) =>
        terminal.buffer.active.getLine(row)!.getCell(2)!.isBold() !== 0;
      receive(tagged);
      settle();
      expect(shownLines()).toEqual([tagged]);

      consoleScreen.setOptions({ levelColors: false, markup: true });
      receive(tagged);
      settle();
      expect(shownLines()).toEqual(['a b', 'a b']);
      expect([isBold(0), isBold(1)]).toEqual([true, true]);

      consoleScreen.setOptions({ levelColors: false, markup: false });
      settle();
      expect(shownLines()).toEqual([tagged, tagged]);
    });

    it('lines up a new history by the raw text, whatever is shown', () => {
      consoleScreen.setOptions({ levelColors: false, markup: true });
      // Shown they are all "same"; only the tags tell them apart
      const tagged = (n: number) => `<font color="#${String(n).padStart(6, '0')}">same</font>`;
      const lines = Array.from({ length: 100 }, (_, i) => tagged(i));
      const topColour = () =>
        terminal.buffer.active.getLine(terminal.buffer.active.viewportY)!.getCell(0)!.getFgColor();
      receive(...lines);
      settle();
      terminal.scrollToLine(40);
      const colour = topColour();
      consoleScreen.connectionOpened();
      receive(...lines.slice(10), tagged(100));
      settle();
      expect(topColour()).toBe(colour);
      expect(terminal.buffer.active.viewportY).toBe(30);
    });

    it('keeps the level through an echo and a manager error', () => {
      consoleScreen.setOptions({ levelColors: true, markup: false });
      receive(stamped('Warning', 'a'), '\x1b[36m[CMD] /help\x1b[0m', TRACE);
      receive('{"type":"error","content":"Empty command"}', TRACE);
      settle();
      expect(colours()).toEqual([YELLOW, CYAN, YELLOW, RED, YELLOW]);
    });

    it('keeps the level when its line is no longer kept, or was cleared', () => {
      consoleScreen.setOptions({ levelColors: true, markup: false });
      receive(stamped('Error', 'a'), ...Array<string>(MAX_KEPT_LINES).fill(TRACE));
      consoleScreen.redraw();
      receive(TRACE);
      settle();
      expect(shownLines()[0]).toBe(TRACE);
      expect(new Set(colours())).toEqual(new Set([RED]));

      consoleScreen.clear();
      receive(TRACE);
      settle();
      expect(colours()).toEqual([RED]);
    });

    it('starts a new history and a new source without a level', () => {
      consoleScreen.setOptions({ levelColors: true, markup: false });
      receive(stamped('Error', 'a'));
      settle();
      consoleScreen.connectionOpened();
      receive(TRACE, stamped('Warning', 'b'), TRACE);
      settle();
      expect(colours()).toEqual([DEFAULT, YELLOW, YELLOW]);

      consoleScreen.changeSource();
      consoleScreen.receive(TRACE, 'logfile');
      consoleScreen.receive('23.12.2026 04:10:35.198 [Error] c', 'logfile');
      settle();
      expect(colours()).toEqual([DEFAULT, RED]);
    });

    it('draws a pending replacement with the new option', () => {
      receive(stamped('Notification', 'a'));
      settle();
      consoleScreen.connectionOpened();
      receive(stamped('Error', 'b'));
      consoleScreen.setOptions({ levelColors: true, markup: false });
      settle();
      expect(colours()).toEqual([RED]);
    });
  });

  describe('clear', () => {
    it('empties the terminal and the kept lines, also those not parsed yet', () => {
      receive(...numbered(1, 50));
      consoleScreen.clear();
      receive('after');
      settle();
      expect(shownLines()).toEqual(['after']);

      consoleScreen.redraw();
      settle();
      expect(shownLines()).toEqual(['after']);
    });

    it("lets a later connection bring the server's history back", () => {
      receive(...numbered(1, 5));
      settle();
      consoleScreen.clear();
      consoleScreen.connectionOpened();
      receive(...numbered(1, 6));
      settle();
      expect(shownLines()).toEqual(numbered(1, 6));
    });
  });

  describe('changeSource', () => {
    it('leaves nothing of the last source, also lines not parsed yet', () => {
      receive(...numbered(1, 50));
      consoleScreen.changeSource();
      consoleScreen.connectionOpened();
      consoleScreen.receive('from the log', 'logfile');
      settle();
      expect(shownLines()).toEqual(['from the log']);
    });

    it('drops a replacement that was not drawn yet', () => {
      receive(...numbered(1, 50));
      settle();
      consoleScreen.connectionOpened();
      receive(...numbered(1, 51));
      consoleScreen.changeSource();
      settle();
      expect(shownLines()).toEqual([]);
    });
  });
});
