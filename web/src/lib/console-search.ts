import type { IBuffer, IBufferLine, IDisposable, IMarker, Terminal } from '@xterm/xterm';
import { findLineAfterReplacement, MAX_KEPT_LINES, type ConsoleLine } from './console-lines';

/** Up to this many matches are counted for the reader; past it the bar says "More than 1000". */
export const MAX_COUNTED_MATCHES = 1000;

export interface ConsoleSearchQuery {
  /** Plain text, never a pattern. */
  text: string;
  matchCase: boolean;
}

export interface ConsoleSearchResult {
  /** Which match is the active one, from 1; 0 when there is none. */
  active: number;
  total: number;
  /** How many lines were searched. */
  lineCount: number;
  /** Whether older lines may exist that were not searched. */
  isLimited: boolean;
}

/** The highlights' colours, as `#rrggbb`. */
export interface ConsoleSearchColors {
  match: { background: string; foreground: string };
  active: { background: string; foreground: string; outline: string };
}

/** Where a search goes: to a match for a new query, or on from the active one. */
export type ConsoleSearchStep = 'first' | 'next' | 'previous';

/** The match the reader is at. A kept line stays the same object wherever it is on the screen. */
interface ActiveMatch {
  line: ConsoleLine;
  /** The number of the match in its line, for the same query on a line that is drawn differently */
  ordinal: number;
  /** Where it starts in its line, for another query */
  start: number;
}

/** The matches of the last search, in order, and where the lines were on the screen. */
interface Matches {
  lines: readonly ConsoleLine[];
  /** The first row of every line in the terminal, and at the end the row below the last one */
  rows: number[];
  /** `lines[firstLine]` is the line at `rows[0]` */
  firstLine: number;
  /** For each match, its index in `rows` and where it starts in the line's text */
  matchLines: number[];
  matchStarts: number[];
  /** Below the last line. It moves with the rows when xterm drops the oldest ones. */
  anchor: IMarker;
}

/** The first index whose value is at least this one, in a sorted list. */
function lowerBound(values: readonly number[], value: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (values[middle] < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Lower case, with every character at the place it had: a few get longer ("İ"), and stay. */
function foldCase(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  return Array.from(text, (character) => {
    const folded = character.toLowerCase();
    return folded.length === character.length ? folded : character;
  }).join('');
}

/** The text of a row. A wide character that did not fit leaves an empty cell at its end. */
function rowText(line: IBufferLine, next: IBufferLine | undefined): string {
  if (!next) return line.translateToString(true);
  const isPadded =
    line.getCell(line.length - 1)?.getChars() === '' &&
    line.getCell(line.length - 1)?.getWidth() === 1 &&
    next.getCell(0)?.getWidth() === 2;
  return line.translateToString(false, 0, isPadded ? line.length - 1 : line.length);
}

/** The text of each row of a line that takes the rows from `start` to before `end`. */
function lineRows(buffer: IBuffer, start: number, end: number): string[] {
  const rows: string[] = [];
  for (let row = start; row < end; row++) {
    const line = buffer.getLine(row);
    if (!line) break;
    rows.push(rowText(line, row + 1 < end ? buffer.getLine(row + 1) : undefined));
  }
  return rows;
}

/** The cells that show the characters `start` to before `end` of a row's text. */
function cellsOf(line: IBufferLine, start: number, end: number): { x: number; width: number } {
  let offset = 0;
  let x = -1;
  let column = 0;
  while (column < line.length && offset < end) {
    const cell = line.getCell(column);
    offset += cell?.getChars().length || 1;
    if (x === -1 && offset > start) x = column;
    column += cell?.getWidth() || 1;
  }
  return { x: Math.max(0, x), width: column - Math.max(0, x) };
}

/**
 * Finds text in the lines the terminal shows and highlights it (Epic 35 ADR-6).
 *
 * The terminal's own text is searched, so what is found is what the reader sees. It must be
 * called when xterm has parsed the lines it is given, which are the last ones on the screen.
 * Only a step, which the reader asks for, moves the view.
 */
export class ConsoleSearch {
  private query: ConsoleSearchQuery | null = null;
  /** The query that `activeMatch` was found with */
  private activeQuery: ConsoleSearchQuery | null = null;
  private activeMatch: ActiveMatch | null = null;
  private terminal: Terminal | null = null;
  private matches: Matches | null = null;
  private activeIndex = -1;
  private listeners: IDisposable[] = [];
  private highlights: IMarker[] = [];
  /** The rows whose matches have a highlight, counted from the anchor */
  private highlighted = { from: 0, to: 0 };
  private frame: number | null = null;
  private colors: ConsoleSearchColors;
  private readonly onResize: () => void;
  private readonly onResult: (result: ConsoleSearchResult) => void;

  /**
   * Whether the view must stay at the top. A console that fills less than one page cannot be
   * scrolled up, so xterm would follow the output as soon as it grows.
   */
  holdsTop = false;

  constructor(
    colors: ConsoleSearchColors,
    onResize: () => void,
    onResult: (result: ConsoleSearchResult) => void
  ) {
    this.colors = colors;
    this.onResize = onResize;
    this.onResult = onResult;
  }

  get isOpen(): boolean {
    return this.query !== null;
  }

  /** What `update` searches for from now on; null ends the search. */
  setQuery(query: ConsoleSearchQuery | null): void {
    this.query = query;
    if (query === null) {
      this.leaveTerminal();
      this.activeMatch = null;
      this.holdsTop = false;
    }
  }

  setColors(colors: ConsoleSearchColors): void {
    this.colors = colors;
    if (this.matches) this.highlight();
  }

  /** Forget the terminal and remove everything added to it. */
  leaveTerminal(): void {
    this.forgetMatches();
    for (const listener of this.listeners) listener.dispose();
    this.listeners = [];
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.terminal = null;
  }

  /** A new connection's history took the place of the lines: the active match is in it again. */
  followReplacement(previous: readonly ConsoleLine[], next: readonly ConsoleLine[]): void {
    if (!this.activeMatch) return;
    const index = previous.indexOf(this.activeMatch.line);
    const newIndex = index < 0 ? null : findLineAfterReplacement(previous, index, next);
    this.activeMatch = newIndex === null ? null : { ...this.activeMatch, line: next[newIndex] };
  }

  /** Search the lines on the screen again, and go to a match if the reader asked for it. */
  update(terminal: Terminal, lines: readonly ConsoleLine[], step: ConsoleSearchStep | null): void {
    if (this.query === null) return;
    if (this.terminal !== terminal) {
      this.leaveTerminal();
      this.terminal = terminal;
      this.listeners = [
        terminal.onResize(this.onResize),
        terminal.onScroll(() => this.scheduleHighlight()),
      ];
    }

    this.forgetMatches();
    this.matches = this.find(terminal, lines, this.query);
    const { matchLines, matchStarts, firstLine, rows } = this.matches;
    const total = matchLines.length;

    let index = this.findActive();
    if (total > 0 && step === 'next') index = (index + 1) % total;
    if (total > 0 && step === 'previous') index = (index - 1 + total) % total;
    this.activeIndex = index;
    this.activeMatch =
      index < 0
        ? null
        : {
            line: lines[firstLine + matchLines[index]],
            ordinal: index - lowerBound(matchLines, matchLines[index]),
            start: matchStarts[index],
          };
    this.activeQuery = this.query;

    if (index < 0) this.holdsTop = false;
    else if (step !== null) this.reveal();
    this.highlight();

    const lineCount = rows.length - 1;
    this.onResult({
      active: index + 1,
      total,
      lineCount,
      isLimited: lines.length >= MAX_KEPT_LINES || lineCount < lines.length,
    });
  }

  private forgetMatches(): void {
    this.removeHighlights();
    this.matches?.anchor.dispose();
    this.matches = null;
    this.activeIndex = -1;
  }

  private find(
    terminal: Terminal,
    lines: readonly ConsoleLine[],
    query: ConsoleSearchQuery
  ): Matches {
    const buffer = terminal.buffer.active;
    // Every line ends with a new line, so the cursor is below the last one. The lines are
    // counted from there: above them the terminal can hold lines that are no longer kept, and
    // with many wrapped rows it can have dropped the oldest kept ones.
    const end = buffer.baseY + buffer.cursorY;
    const rows = [end];
    for (let row = end - 1; row >= 0 && rows.length <= lines.length; row--) {
      if (row === 0 || !buffer.getLine(row)?.isWrapped) rows.push(row);
    }
    rows.reverse();

    const matchLines: number[] = [];
    const matchStarts: number[] = [];
    const text = query.matchCase ? query.text : foldCase(query.text);
    for (let line = 0; text !== '' && line < rows.length - 1; line++) {
      const shown = lineRows(buffer, rows[line], rows[line + 1]).join('');
      const searched = query.matchCase ? shown : foldCase(shown);
      let start = searched.indexOf(text);
      while (start !== -1) {
        matchLines.push(line);
        matchStarts.push(start);
        start = searched.indexOf(text, start + text.length);
      }
    }
    return {
      lines,
      rows,
      firstLine: lines.length - (rows.length - 1),
      matchLines,
      matchStarts,
      anchor: terminal.registerMarker(0),
    };
  }

  /** The active match in the matches just found, or the one to start from; -1 without any. */
  private findActive(): number {
    const { lines, rows, firstLine, matchLines, matchStarts } = this.matches!;
    if (matchLines.length === 0) return -1;
    const last = matchLines.length - 1;

    const active = this.activeMatch;
    const line = active ? lines.indexOf(active.line) - firstLine : -1;
    if (active && line >= 0) {
      const isSameQuery =
        this.activeQuery?.text === this.query!.text &&
        this.activeQuery.matchCase === this.query!.matchCase;
      const inLine = lowerBound(matchLines, line);
      const afterLine = lowerBound(matchLines, line + 1);
      if (isSameQuery && inLine < afterLine)
        return Math.min(inLine + active.ordinal, afterLine - 1);
      let index = inLine;
      while (!isSameQuery && index < afterLine && matchStarts[index] < active.start) index++;
      return Math.min(index, last);
    }

    // The first one in the view or below it, or else the nearest above
    const top = this.terminal!.buffer.active.viewportY;
    return Math.min(lowerBound(matchLines, lowerBound(rows, top + 1) - 1), last);
  }

  /** How far the rows have moved since the search, as xterm drops the oldest ones. */
  private rowShift(): number {
    const { anchor, rows } = this.matches!;
    return anchor.line - rows[rows.length - 1];
  }

  /** Put the active match in the view, and stop the view from following the output. */
  private reveal(): void {
    const terminal = this.terminal!;
    const { rows, matchLines, matchStarts } = this.matches!;
    const { viewportY, baseY } = terminal.buffer.active;
    this.holdsTop = baseY === 0;
    if (baseY === 0) return;

    const line = matchLines[this.activeIndex];
    let row = rows[line];
    let offset = matchStarts[this.activeIndex];
    for (const text of lineRows(terminal.buffer.active, row, rows[line + 1])) {
      if (offset < text.length) break;
      offset -= text.length;
      row++;
    }
    const isInView = row >= viewportY && row < viewportY + terminal.rows;
    const target = isInView ? viewportY : Math.max(0, row - Math.floor(terminal.rows / 2));
    // One row above the bottom is enough to stop following; the last line is still in view
    const top = Math.min(target, baseY - 1);
    if (top !== viewportY) terminal.scrollToLine(top);
  }

  private removeHighlights(): void {
    // A decoration goes with its marker
    for (const marker of this.highlights) marker.dispose();
    this.highlights = [];
  }

  /** The view moved. Lines being parsed say so one by one, so wait for the next frame. */
  private scheduleHighlight(): void {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      if (!this.matches || !this.terminal || this.matches.anchor.isDisposed) return;
      const { viewportY } = this.terminal.buffer.active;
      const top = viewportY - this.matches.anchor.line;
      const { from, to } = this.highlighted;
      if (top < from || top + this.terminal.rows > to) this.highlight();
    });
  }

  /**
   * Highlight the matches in the view and one page above and below it. xterm looks at every
   * decoration whenever it draws, so not every match of a long console has one.
   */
  private highlight(): void {
    this.removeHighlights();
    const terminal = this.terminal!;
    const { rows, matchLines, matchStarts, anchor } = this.matches!;
    const buffer = terminal.buffer.active;
    const shift = this.rowShift();
    const from = buffer.viewportY - terminal.rows;
    const to = buffer.viewportY + 2 * terminal.rows;
    this.highlighted = { from: from - anchor.line, to: to - anchor.line };

    let index = lowerBound(matchLines, lowerBound(rows, from - shift + 1) - 1);
    while (index < matchLines.length && rows[matchLines[index]] + shift < to) {
      const line = matchLines[index];
      const texts = lineRows(buffer, rows[line] + shift, rows[line + 1] + shift);
      // The matches are in order, so one pass over the rows finds them all
      let row = rows[line] + shift;
      let rowStart = 0;
      let i = 0;
      for (; matchLines[index] === line; index++) {
        const start = matchStarts[index];
        const end = start + this.query!.text.length;
        while (i < texts.length - 1 && start >= rowStart + texts[i].length) {
          rowStart += texts[i++].length;
          row++;
        }
        for (let j = i, offset = rowStart; j < texts.length && offset < end; j++) {
          const pieceRow = row + j - i;
          if (pieceRow >= from && pieceRow < to) {
            this.highlightCells(
              pieceRow,
              cellsOf(buffer.getLine(pieceRow)!, Math.max(0, start - offset), end - offset),
              index === this.activeIndex
            );
          }
          offset += texts[j].length;
        }
      }
    }
  }

  private highlightCells(
    row: number,
    { x, width }: { x: number; width: number },
    isActive: boolean
  ): void {
    const terminal = this.terminal!;
    const buffer = terminal.buffer.active;
    const marker = terminal.registerMarker(row - buffer.baseY - buffer.cursorY);
    this.highlights.push(marker);
    const { background, foreground } = isActive ? this.colors.active : this.colors.match;
    const decoration = terminal.registerDecoration({
      marker,
      x,
      width,
      backgroundColor: background,
      foregroundColor: foreground,
    });
    if (!isActive) return;
    const { outline } = this.colors.active;
    decoration?.onRender((element) => {
      element.style.outline = `2px solid ${outline}`;
    });
  }
}
