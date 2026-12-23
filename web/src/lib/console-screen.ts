import type { Terminal } from '@xterm/xterm';
import {
  drawConsoleLine,
  drawConsoleScreen,
  findLineAfterReplacement,
  keepLine,
  readConsoleMessage,
  type ConsoleDrawOptions,
  type ConsoleLine,
  type ConsoleLineSource,
} from './console-lines';
import {
  ConsoleSearch,
  type ConsoleSearchColors,
  type ConsoleSearchQuery,
  type ConsoleSearchResult,
  type ConsoleSearchStep,
} from './console-search';
import { getSearchColors } from './terminal-themes';

/** A new connection's history is drawn when its messages pause for this long. */
export const REPLACEMENT_PAUSE_MS = 100;
/** On a busy console, where they never pause, it is drawn after this long. */
export const REPLACEMENT_LIMIT_MS = 2000;
/** While lines arrive, an open search runs again at most this often. */
export const SEARCH_INTERVAL_MS = 250;

/** The line at the top of the view: how many lines are below it, and its first visible row. */
interface TopLine {
  linesBelow: number;
  rowInLine: number;
}

/** The row below the last line: every line ends with a new line, so the cursor is there. */
function endRow(terminal: Terminal): number {
  const buffer = terminal.buffer.active;
  return buffer.baseY + buffer.cursorY;
}

/** Whether a line starts on this row, and not a wrapped piece of the line above. */
function isLineStart(terminal: Terminal, row: number): boolean {
  return !terminal.buffer.active.getLine(row)?.isWrapped;
}

/** The line at the top of the view, or null when the view follows the output at the bottom. */
function readTopLine(terminal: Terminal, isHeld: boolean): TopLine | null {
  const { viewportY, baseY } = terminal.buffer.active;
  if (viewportY >= baseY && !isHeld) return null;

  let start = viewportY;
  while (start > 0 && !isLineStart(terminal, start)) start--;
  let linesBelow = 0;
  for (let row = viewportY + 1; row < endRow(terminal); row++) {
    if (isLineStart(terminal, row)) linesBelow++;
  }
  return { linesBelow, rowInLine: viewportY - start };
}

/** Scroll so that this line is at the top of the view. */
function scrollToTopLine(terminal: Terminal, { linesBelow, rowInLine }: TopLine): void {
  let nextLine = endRow(terminal);
  let row = nextLine;
  let remaining = linesBelow + 1;
  while (row > 0 && remaining > 0) {
    row--;
    if (isLineStart(terminal, row)) {
      remaining--;
      if (remaining > 0) nextLine = row;
    }
  }
  terminal.scrollToLine(Math.min(row + rowInLine, nextLine - 1));
}

/**
 * The console panel's lines and what the terminal shows of them (Epic 35 ADR-1).
 *
 * It keeps the last lines of the current source, writes new ones to the terminal, and draws
 * them all again when a new connection has sent the history again or a display option changed.
 *
 * xterm only queues what is written and parses it later, while its own `reset()` and
 * `clear()` act at once. So a reset is written into the stream and a clear waits for its
 * turn, or lines still in the queue would appear after it.
 */
export class ConsoleScreen {
  private terminal: Terminal | null = null;
  private lines: ConsoleLine[] = [];
  /** The last line's level. Not read from the list, which can have dropped or cleared it. */
  private level: string | null = null;
  private isNewConnection = false;
  /** The replaced lines, while the terminal still shows them; null when nothing is pending. */
  private replacedLines: ConsoleLine[] | null = null;
  private replacementTimer: ReturnType<typeof setTimeout> | null = null;
  private replacementDeadline = 0;
  private options: ConsoleDrawOptions;
  private readonly search = new ConsoleSearch(
    getSearchColors('dark'),
    () => this.runSearch(null),
    (result) => this.onSearchResult?.(result)
  );
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  /** Until when a new source's history is expected to arrive; an open search waits for it. */
  private loadingDeadline = 0;

  /** Called with what an open search found, each time it ran. */
  onSearchResult: ((result: ConsoleSearchResult) => void) | null = null;

  constructor(options: ConsoleDrawOptions) {
    this.options = options;
  }

  /** Change the display options, for the lines already shown too. */
  setOptions(options: ConsoleDrawOptions): void {
    const { levelColors, markup } = this.options;
    if (options.levelColors === levelColors && options.markup === markup) return;
    this.options = options;
    this.redraw();
  }

  /** A terminal is ready: draw the lines received so far. */
  attach(terminal: Terminal): void {
    this.finishReplacement();
    this.terminal = terminal;
    if (this.lines.length > 0) terminal.write(drawConsoleScreen(this.lines, this.options));
    this.runSearch(null);
  }

  /** The terminal is gone; the lines stay for the next one. */
  detach(): void {
    this.finishReplacement();
    this.stopSearchTimer();
    this.search.leaveTerminal();
    this.terminal = null;
  }

  /** Search for this text from now on and go to a match, or end the search with null. */
  setSearch(query: ConsoleSearchQuery | null): void {
    this.search.setQuery(query);
    this.runSearch('first');
  }

  /** Go to the next match, or from the last one to the first. */
  searchNext(): void {
    this.runSearch('next');
  }

  /** Go to the match before, or from the first one to the last. */
  searchPrevious(): void {
    this.runSearch('previous');
  }

  setSearchColors(colors: ConsoleSearchColors): void {
    this.search.setColors(colors);
  }

  /**
   * A new connection sends the server's history again, so its first line replaces the kept
   * ones. They stay if it sends nothing.
   */
  connectionOpened(): void {
    this.isNewConnection = true;
  }

  receive(raw: string, source: ConsoleLineSource): void {
    let line = readConsoleMessage(raw, source, this.level);

    // An error is the manager's answer to a command, not the start of the history
    if (this.isNewConnection && line.kind !== 'error') {
      this.isNewConnection = false;
      if (this.terminal && this.lines.length > 0 && this.replacedLines === null) {
        this.replacedLines = this.lines;
        this.replacementDeadline = Date.now() + REPLACEMENT_LIMIT_MS;
      } else {
        this.loadingDeadline = Date.now() + REPLACEMENT_LIMIT_MS;
      }
      this.lines = [];
      // The history starts at an earlier line than the last one, so that one's level is not its
      line = readConsoleMessage(raw, source, null);
    }

    this.level = line.level;
    keepLine(this.lines, line);
    if (this.replacedLines !== null) {
      this.scheduleReplacement();
      return;
    }
    this.terminal?.writeln(drawConsoleLine(line, this.options));
    if (this.terminal && this.search.isOpen) {
      this.holdView(this.terminal);
      this.scheduleSearch();
    }
  }

  /**
   * Draw every kept line again, in one write. A view at the bottom stays there; any other
   * view stays on the same line.
   */
  redraw(): void {
    const replaced = this.finishReplacement();
    const terminal = this.terminal;
    if (!terminal) return;

    // A copy: the callbacks run later, when the list may have more lines
    const lines = [...this.lines];
    const shown = replaced ?? lines;
    let target: TopLine | null = null;
    terminal.write('', () => {
      const top = readTopLine(terminal, this.search.holdsTop);
      if (!top) return;
      const index = shown.length - 1 - top.linesBelow;
      // The terminal can still show lines older than the kept ones
      let newIndex = index < 0 ? null : index;
      if (replaced && newIndex !== null) {
        newIndex = findLineAfterReplacement(replaced, newIndex, lines);
      }
      target =
        newIndex === null
          ? { linesBelow: lines.length - 1, rowInLine: 0 } // It is gone: the oldest line
          : { ...top, linesBelow: lines.length - 1 - newIndex };
    });
    terminal.write(drawConsoleScreen(lines, this.options), () => {
      if (target) scrollToTopLine(terminal, target);
      if (terminal.buffer.active.baseY > 0) this.search.holdsTop = false;
      if (replaced) this.search.followReplacement(replaced, lines);
    });
    this.runSearch(null);
  }

  /** Empty the console. A later reconnect brings the server's history back. */
  clear(): void {
    this.finishReplacement();
    this.lines = [];
    const terminal = this.terminal;
    terminal?.write('', () => terminal.clear());
    this.runSearch(null);
  }

  /** Another source is shown from here on: nothing of the last one stays. */
  changeSource(): void {
    this.finishReplacement();
    this.isNewConnection = false;
    this.lines = [];
    this.level = null;
    this.terminal?.write(drawConsoleScreen([], this.options));
    this.runSearch(null);
  }

  /** Search what the terminal shows, when it has parsed everything written so far. */
  private runSearch(step: ConsoleSearchStep | null): void {
    this.stopSearchTimer();
    const terminal = this.terminal;
    if (!terminal || !this.search.isOpen) return;
    // A copy, as in redraw(); the new history is not on the screen before it is drawn
    const lines = [...(this.replacedLines ?? this.lines)];
    terminal.write('', () => {
      if (this.terminal === terminal) this.search.update(terminal, lines, step);
    });
  }

  /** New lines came: search again soon, or when the history of a new source has arrived. */
  private scheduleSearch(): void {
    const untilLoaded = this.loadingDeadline - Date.now();
    if (untilLoaded > 0) this.stopSearchTimer();
    this.searchTimer ??= setTimeout(
      () => {
        this.loadingDeadline = 0;
        this.runSearch(null);
      },
      untilLoaded > 0 ? Math.min(REPLACEMENT_PAUSE_MS, untilLoaded) : SEARCH_INTERVAL_MS
    );
  }

  private stopSearchTimer(): void {
    if (this.searchTimer !== null) clearTimeout(this.searchTimer);
    this.searchTimer = null;
  }

  /** Keep the reader's place when a console of less than a page grows past it. */
  private holdView(terminal: Terminal): void {
    terminal.write('', () => {
      if (!this.search.holdsTop || terminal.buffer.active.baseY === 0) return;
      this.search.holdsTop = false;
      terminal.scrollToLine(0);
    });
  }

  private scheduleReplacement(): void {
    if (this.replacementTimer !== null) clearTimeout(this.replacementTimer);
    const untilLimit = Math.max(0, this.replacementDeadline - Date.now());
    this.replacementTimer = setTimeout(
      () => this.redraw(),
      Math.min(REPLACEMENT_PAUSE_MS, untilLimit)
    );
  }

  /** End a pending replacement and return the lines the terminal still shows, if there was one. */
  private finishReplacement(): ConsoleLine[] | null {
    if (this.replacementTimer !== null) clearTimeout(this.replacementTimer);
    this.replacementTimer = null;
    const replaced = this.replacedLines;
    this.replacedLines = null;
    return replaced;
  }
}
