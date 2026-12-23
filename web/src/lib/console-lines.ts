/**
 * The console's lines: how a message becomes a line, how many are kept, and how a line is
 * drawn (Epic 35 ADR-1 to ADR-4). Every escape code the web sends to the terminal is made
 * in this file; control characters in the content are shown as symbols, never obeyed.
 */
import { readMarkup, type MarkupPiece } from './console-markup';

/** Lines kept for the current source, and lines of history asked for on every connection. */
export const MAX_KEPT_LINES = 2000;

/** Rows the terminal scrolls back: more than the kept lines, because a long line wraps. */
export const SCROLLBACK_ROWS = 10_000;

/** Where a message came from. Only the live console carries command echoes and error frames. */
export type ConsoleLineSource = 'console' | 'logfile';

export interface ConsoleLine {
  /** `command`: the API's echo of a sent command; `error`: an error the manager answered */
  kind: 'game' | 'command' | 'error';
  /** The content as received, without the echo's colour codes or the error frame's JSON */
  text: string;
  /**
   * The level in the stamp at the start of the line, as the game names it; without a stamp,
   * the level of the line before it, so that a stack trace stays with its error. Null when no
   * line had one yet.
   */
  level: string | null;
}

/** The display options of the console's "View" menu. */
export interface ConsoleDrawOptions {
  levelColors: boolean;
  /** Show the game's markup as styling, instead of the raw text with its tags. */
  markup: boolean;
}

// Entries of the terminal theme's palette, so they follow the theme without a redraw
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const MAGENTA = '\x1b[35m';
const CYAN = '\x1b[36m';
/** Not the dim style: xterm gives dim text only half of the minimum contrast. */
const MUTED = '\x1b[90m';
const RESET_STYLE = '\x1b[0m';
// Styles of the game's markup; xterm keeps any colour it gives readable (`minimumContrastRatio`)
const BOLD = '\x1b[1m';
const ITALIC = '\x1b[3m';
const UNDERLINE = '\x1b[4m';
/** ESC c, a full reset. In the stream, so that lines still waiting to be parsed go too. */
const RESET_TERMINAL = '\x1bc';
const END_OF_LINE = '\r\n';

/** The API's echo starts and ends exactly like this (`send_command` in services/server.py). */
const ECHO_START = `${CYAN}[CMD] `;

/**
 * The game's stamp: `29.11.2026 18:48:50 [Server Warning] ` on stdout, `[Warning]` without
 * "Server" in a log file, where the time can have milliseconds. Only the start of the line
 * counts, so a chat message that holds "[Error]" is still chat.
 */
const STAMP = /^\d{1,2}\.\d{1,2}\.\d{4} \d{2}:\d{2}:\d{2}(?:\.\d+)? \[(?:Server )?(\w+)\]/;

/**
 * The colours of the game's levels (`EnumLogType` in its API). The others keep the default
 * colour: Notification, Build, Audit, Worldgen, and any the game adds.
 */
const LEVEL_COLORS: ReadonlyMap<string, string> = new Map([
  ['Error', RED],
  ['Fatal', RED],
  ['Warning', YELLOW],
  ['Event', GREEN],
  ['StoryEvent', GREEN],
  ['Chat', MAGENTA],
  ['Debug', MUTED],
  ['VerboseDebug', MUTED],
]);

/** The text of a manager error frame (`{"type": "error", "content": "..."}`), or null. */
function errorFrameText(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (
      parsed !== null &&
      typeof parsed === 'object' &&
      'type' in parsed &&
      parsed.type === 'error' &&
      'content' in parsed &&
      typeof parsed.content === 'string'
    ) {
      return parsed.content;
    }
  } catch {
    // Not JSON: a console line that happens to be in braces
  }
  return null;
}

/**
 * Turn a WebSocket message into a line.
 *
 * @param levelBefore The level of the line before it. An echo or an error frame has none of
 *   its own and passes it on.
 */
export function readConsoleMessage(
  raw: string,
  source: ConsoleLineSource,
  levelBefore: string | null
): ConsoleLine {
  if (source === 'console') {
    const error = errorFrameText(raw);
    if (error !== null) return { kind: 'error', text: error, level: levelBefore };
    if (raw.startsWith(ECHO_START) && raw.endsWith(RESET_STYLE)) {
      const text = raw.slice(ECHO_START.length, -RESET_STYLE.length);
      return { kind: 'command', text, level: levelBefore };
    }
  }
  return { kind: 'game', text: raw, level: STAMP.exec(raw)?.[1] ?? levelBefore };
}

/** Add a line to the list, dropping the oldest ones past the limit. */
export function keepLine(lines: ConsoleLine[], line: ConsoleLine): void {
  lines.push(line);
  if (lines.length > MAX_KEPT_LINES) lines.splice(0, lines.length - MAX_KEPT_LINES);
}

/**
 * Replace every control character except tab with a visible one: C0 and DEL with their
 * symbol from Unicode's Control Pictures (escape becomes ␛), C1 with the replacement character.
 * So are the characters that turn the direction of the text after them: the browser obeys them
 * in the terminal too, and they could show a link's address or a name backwards.
 */
export function showControlCharacters(text: string): string {
  return text.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, (character) => {
    if (character === '\t') return character;
    const code = character.charCodeAt(0);
    if (code < 0x20) return String.fromCharCode(0x2400 + code);
    return code === 0x7f ? '\u2421' : '\ufffd';
  });
}

/** The code of a colour given as `#rrggbb`. */
function textColor(color: string): string {
  const channels = [1, 3, 5].map((start) => parseInt(color.slice(start, start + 2), 16));
  return `\x1b[38;2;${channels.join(';')}m`;
}

/** A piece of a line in its style. Its own colour wins over the line's. */
function drawPiece(piece: MarkupPiece, lineColor: string): string {
  const style =
    (piece.color === null ? lineColor : textColor(piece.color)) +
    (piece.bold ? BOLD : '') +
    (piece.italic ? ITALIC : '') +
    (piece.underline ? UNDERLINE : '');
  return style ? style + piece.text + RESET_STYLE : piece.text;
}

/** The text that draws one line, without the end of line. */
export function drawConsoleLine(line: ConsoleLine, options: ConsoleDrawOptions): string {
  const text = showControlCharacters(line.text);
  switch (line.kind) {
    case 'command':
      return `${CYAN}[CMD] ${text}${RESET_STYLE}`;
    case 'error':
      return `${RED}Error: ${text}${RESET_STYLE}`;
    case 'game': {
      const levelColor = options.levelColors && line.level !== null && LEVEL_COLORS.get(line.level);
      const lineColor = levelColor || '';
      if (options.markup) {
        return readMarkup(text)
          .map((piece) => drawPiece(piece, lineColor))
          .join('');
      }
      return lineColor ? lineColor + text + RESET_STYLE : text;
    }
  }
}

/** The text that empties the terminal and draws these lines. */
export function drawConsoleScreen(
  lines: readonly ConsoleLine[],
  options: ConsoleDrawOptions
): string {
  return (
    RESET_TERMINAL + lines.map((line) => drawConsoleLine(line, options) + END_OF_LINE).join('')
  );
}

/**
 * Where a line of the previous list is in the next one, when a new connection sent the
 * server's history again. Both lists are pieces of the same output, so they are lined up where
 * the most lines agree, which also tells repeated lines apart. They need not all agree: the
 * stream adds notes to a log file ("Log file rotated") that its history does not have. Manager
 * errors and empty lines are skipped: the server does not send them in both.
 *
 * @returns The line's index in `next`, or null when it is no longer there.
 */
export function findLineAfterReplacement(
  previous: readonly ConsoleLine[],
  index: number,
  next: readonly ConsoleLine[]
): number | null {
  const isInBoth = (line: ConsoleLine) => line.kind !== 'error' && line.text !== '';
  // Lines as numbers, because every line is compared with every other
  const numbers = new Map<string, number>();
  const numberOf = (line: ConsoleLine) => {
    const key = `${line.kind} ${line.text}`;
    const number = numbers.get(key) ?? numbers.size;
    numbers.set(key, number);
    return number;
  };
  const nextLines = next.filter(isInBoth);
  const before = previous.filter(isInBoth).map(numberOf);
  const after = nextLines.map(numberOf);
  // The line itself, or for a skipped one the line above it
  const position = previous.slice(0, index + 1).filter(isInBoth).length - 1;
  if (position < 0) return null;

  // shift: how much further down a line is in `after` than in `before`
  let best = { shift: 0, matches: 0, overlap: 0 };
  for (let shift = 1 - before.length; shift < after.length; shift++) {
    const start = Math.max(0, -shift);
    const end = Math.min(before.length, after.length - shift);
    let matches = 0;
    for (let i = start; i < end; i++) {
      if (before[i] === after[i + shift]) matches++;
    }
    const overlap = end - start;
    // Of two with as many agreeing lines, the one where fewer differ
    if (matches > best.matches || (matches === best.matches && overlap < best.overlap)) {
      best = { shift, matches, overlap };
    }
  }
  // A stray line that both have by chance ("}") does not line up two different outputs
  const isSameOutput =
    best.matches >= Math.min(2, before.length, after.length) && best.matches * 4 >= best.overlap;
  const line = isSameOutput ? nextLines[position + best.shift] : undefined;
  return line ? next.indexOf(line) : null;
}
