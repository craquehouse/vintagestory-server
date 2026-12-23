/**
 * The console's lines: how a message becomes a line, how many are kept, and how a line is
 * drawn (Epic 35 ADR-1 and ADR-2). Every escape code the web sends to the terminal is made
 * in this file; control characters in the content are shown as symbols, never obeyed.
 */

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
}

const CYAN = '\x1b[36m';
const RED = '\x1b[31m';
const RESET_STYLE = '\x1b[0m';
/** ESC c, a full reset. In the stream, so that lines still waiting to be parsed go too. */
const RESET_TERMINAL = '\x1bc';
const END_OF_LINE = '\r\n';

/** The API's echo starts and ends exactly like this (`send_command` in services/server.py). */
const ECHO_START = `${CYAN}[CMD] `;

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

/** Turn a WebSocket message into a line. */
export function readConsoleMessage(raw: string, source: ConsoleLineSource): ConsoleLine {
  if (source === 'console') {
    const error = errorFrameText(raw);
    if (error !== null) return { kind: 'error', text: error };
    if (raw.startsWith(ECHO_START) && raw.endsWith(RESET_STYLE)) {
      return { kind: 'command', text: raw.slice(ECHO_START.length, -RESET_STYLE.length) };
    }
  }
  return { kind: 'game', text: raw };
}

/** Add a line to the list, dropping the oldest ones past the limit. */
export function keepLine(lines: ConsoleLine[], line: ConsoleLine): void {
  lines.push(line);
  if (lines.length > MAX_KEPT_LINES) lines.splice(0, lines.length - MAX_KEPT_LINES);
}

/**
 * Replace every control character except tab with a visible one: C0 and DEL with their
 * symbol from Unicode's Control Pictures (escape becomes ␛), C1 with the replacement character.
 */
export function showControlCharacters(text: string): string {
  return text.replace(/\p{Cc}/gu, (character) => {
    if (character === '\t') return character;
    const code = character.charCodeAt(0);
    if (code < 0x20) return String.fromCharCode(0x2400 + code);
    return code === 0x7f ? '\u2421' : '\ufffd';
  });
}

/** The text that draws one line, without the end of line. */
export function drawConsoleLine(line: ConsoleLine): string {
  const text = showControlCharacters(line.text);
  switch (line.kind) {
    case 'command':
      return `${CYAN}[CMD] ${text}${RESET_STYLE}`;
    case 'error':
      return `${RED}Error: ${text}${RESET_STYLE}`;
    case 'game':
      return text;
  }
}

/** The text that empties the terminal and draws these lines. */
export function drawConsoleScreen(lines: readonly ConsoleLine[]): string {
  return RESET_TERMINAL + lines.map((line) => drawConsoleLine(line) + END_OF_LINE).join('');
}

/**
 * Where a line of the previous list is in the next one, when a new connection sent the
 * server's history again. Both lists are pieces of the same output, so they are lined up by
 * their longest common stretch, which also tells repeated lines apart. Manager errors are
 * skipped: the server does not keep them.
 *
 * @returns The line's index in `next`, or 0 (the oldest line) when it is no longer there.
 */
export function findLineAfterReplacement(
  previous: readonly ConsoleLine[],
  index: number,
  next: readonly ConsoleLine[]
): number {
  const isHistory = (line: ConsoleLine) => line.kind !== 'error';
  const before = previous.filter(isHistory);
  const after = next.filter(isHistory);
  // The line itself, or for an error the line above it
  const position = previous.slice(0, index + 1).filter(isHistory).length - 1;
  if (position < 0) return 0;

  const overlap = (shift: number) =>
    Math.min(before.length, after.length - shift) - Math.max(0, -shift);
  // shift: how much further down a line is in `after` than in `before`
  const shifts = Array.from(
    { length: Math.max(0, before.length + after.length - 1) },
    (_, i) => i - before.length + 1
  ).sort((a, b) => overlap(b) - overlap(a));

  for (const shift of shifts) {
    const start = Math.max(0, -shift);
    const end = start + overlap(shift);
    let i = start;
    while (
      i < end &&
      before[i].text === after[i + shift].text &&
      before[i].kind === after[i + shift].kind
    ) {
      i++;
    }
    if (i === end) {
      const line = after[position + shift];
      return line ? next.indexOf(line) : 0;
    }
  }
  return 0;
}
