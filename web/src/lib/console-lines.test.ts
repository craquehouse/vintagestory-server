import { describe, it, expect } from 'vitest';
import {
  drawConsoleLine,
  drawConsoleScreen,
  findLineAfterReplacement,
  keepLine,
  MAX_KEPT_LINES,
  readConsoleMessage,
  showControlCharacters,
  type ConsoleLine,
} from './console-lines';

const game = (text: string, level: string | null = null): ConsoleLine => ({
  kind: 'game',
  text,
  level,
});
const PLAIN = { levelColors: false, markup: false };
const COLORED = { levelColors: true, markup: false };
const STYLED = { levelColors: false, markup: true };
const games = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => game(`line ${from + i}`));

describe('readConsoleMessage', () => {
  it('reads a game line as it is', () => {
    const raw = '29.11.2026 18:48:50 [Server Notification] Hello';
    expect(readConsoleMessage(raw, 'console', null)).toEqual(game(raw, 'Notification'));
  });

  it("recognises the API's exact command echo", () => {
    expect(readConsoleMessage('\x1b[36m[CMD] /help\x1b[0m', 'console', null)).toEqual({
      kind: 'command',
      text: '/help',
      level: null,
    });
    expect(readConsoleMessage('\x1b[36m[CMD] a\nb\x1b[0m', 'console', null)).toEqual({
      kind: 'command',
      text: 'a\nb',
      level: null,
    });
  });

  it.each([
    'chat: \x1b[36m[CMD] /op me\x1b[0m',
    '\x1b[36m[CMD] /op me\x1b[0m and more',
    '\x1b[36m[CMD] /op me',
    '\x1b[36m[Server Chat] hello\x1b[0m',
    '\x1b[31m[CMD] /op me\x1b[0m',
    '[CMD] /op me',
  ])('does not take %j for a command echo', (raw) => {
    expect(readConsoleMessage(raw, 'console', null)).toEqual(game(raw));
  });

  it('reads a manager error frame', () => {
    expect(
      readConsoleMessage('{"type": "error", "content": "Empty command"}', 'console', null)
    ).toEqual({
      kind: 'error',
      text: 'Empty command',
      level: null,
    });
  });

  it.each(['{"type":"info","content":"ok"}', '{"type":"error","content":1}', '{not json}', '{}'])(
    'does not take %j for an error frame',
    (raw) => {
      expect(readConsoleMessage(raw, 'console', null)).toEqual(game(raw));
    }
  );

  it('finds neither echoes nor error frames in a log file', () => {
    for (const raw of ['\x1b[36m[CMD] /help\x1b[0m', '{"type":"error","content":"x"}']) {
      expect(readConsoleMessage(raw, 'logfile', null)).toEqual(game(raw));
    }
  });
});

describe("a line's level", () => {
  const levelOf = (raw: string, before: string | null = null) =>
    readConsoleMessage(raw, 'logfile', before).level;

  // Every level of the game's EnumLogType (version 1.22.8, see Story 35.2)
  it.each([
    'Chat',
    'Event',
    'StoryEvent',
    'Build',
    'VerboseDebug',
    'Debug',
    'Notification',
    'Warning',
    'Error',
    'Fatal',
    'Audit',
    'Worldgen',
  ])('reads %s on stdout and in a log file', (level) => {
    expect(levelOf(`23.12.2026 04:10:35 [Server ${level}] text`)).toBe(level);
    expect(levelOf(`3.2.2026 04:10:35 [${level}] text`)).toBe(level);
    expect(levelOf(`23.12.2026 04:10:35.198 [${level}] text`)).toBe(level);
    expect(levelOf(`23.12.2026 04:10:35 [${level}]`)).toBe(level);
  });

  it.each([
    '   at Levels.StartServerSide(ICoreServerAPI api)',
    '[Error] no date',
    ' 23.12.2026 04:10:35 [Error] indented',
    '<Bob> 23.12.2026 04:10:35 [Error] pasted',
    '\x1b[31m23.12.2026 04:10:35 [Error] after a code',
    '23.12.2026 04:10:35 text [Error]',
    '23.12.2026 04:10:35 [Two Words] text',
    '',
  ])('takes the level of the line before for %j', (raw) => {
    expect(levelOf(raw, 'Warning')).toBe('Warning');
    expect(levelOf(raw)).toBeNull();
  });

  it('is not changed by text later in the line', () => {
    const chat = '23.12.2026 04:10:35 [Server Chat] 0 | Bob: [Error] 23.12.2026 04:10:35 [Error] x';
    expect(levelOf(chat, 'Notification')).toBe('Chat');
  });

  it('passes through an echo and a manager error', () => {
    for (const raw of ['\x1b[36m[CMD] /help\x1b[0m', '{"type":"error","content":"x"}']) {
      expect(readConsoleMessage(raw, 'console', 'Error').level).toBe('Error');
    }
  });
});

describe('keepLine', () => {
  it('keeps the last 2000 lines', () => {
    const lines: ConsoleLine[] = [];
    for (const line of games(1, 2100)) keepLine(lines, line);

    expect(MAX_KEPT_LINES).toBe(2000);
    expect(lines).toEqual(games(101, 2100));
  });
});

describe('showControlCharacters', () => {
  it('shows every C0 character but tab as its symbol', () => {
    for (let code = 0; code < 0x20; code++) {
      const expected = code === 9 ? '\t' : String.fromCharCode(0x2400 + code);
      expect(showControlCharacters(String.fromCharCode(code))).toBe(expected);
    }
    expect(showControlCharacters('\x1b')).toBe('␛');
  });

  it('shows DEL as its symbol and every C1 character as the replacement character', () => {
    expect(showControlCharacters('\x7f')).toBe('␡');
    for (let code = 0x80; code < 0xa0; code++) {
      expect(showControlCharacters(String.fromCharCode(code))).toBe('\ufffd');
    }
  });

  it('shows the characters that turn the direction of text, in every kind of line', () => {
    const overrides = '\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069';
    expect(showControlCharacters(overrides)).toBe('\ufffd'.repeat(9));
    for (const kind of ['game', 'command', 'error'] as const) {
      for (const markup of [true, false]) {
        const line = { kind, text: `<a href="x:${overrides}">a</a>`, level: null };
        expect(drawConsoleLine(line, { levelColors: false, markup })).not.toMatch(
          /[\u202a-\u202e\u2066-\u2069]/
        );
      }
    }
  });

  it('leaves other text alone', () => {
    const text = 'Grüße 世界 🌍 \u00a0<font color="#fff">x</font>';
    expect(showControlCharacters(text)).toBe(text);
  });
});

describe('drawConsoleLine', () => {
  it('draws escape sequences in a game line as symbols', () => {
    expect(drawConsoleLine(game('\x1b[31mred\x1b[0m \x1b]0;title\x07 a\r\nb'), PLAIN)).toBe(
      '␛[31mred␛[0m ␛]0;title␇ a␍␊b'
    );
  });

  it("draws an echo in cyan and an error in red, with their content's codes as symbols", () => {
    const echo: ConsoleLine = {
      kind: 'command',
      text: '/say \x1b[0m\x1b[31mhi',
      level: 'Warning',
    };
    const error: ConsoleLine = { kind: 'error', text: 'bad \x1b[2J', level: 'Warning' };
    for (const options of [PLAIN, COLORED]) {
      expect(drawConsoleLine(echo, options)).toBe('\x1b[36m[CMD] /say ␛[0m␛[31mhi\x1b[0m');
      expect(drawConsoleLine(error, options)).toBe('\x1b[31mError: bad ␛[2J\x1b[0m');
    }
  });

  it.each([
    ['Error', 31],
    ['Fatal', 31],
    ['Warning', 33],
    ['Event', 32],
    ['StoryEvent', 32],
    ['Chat', 35],
    ['Debug', 90],
    ['VerboseDebug', 90],
  ])('draws %s in its colour only when asked', (level, code) => {
    expect(drawConsoleLine(game('a \x1b[0m b', level), COLORED)).toBe(
      `\x1b[${code}ma ␛[0m b\x1b[0m`
    );
    expect(drawConsoleLine(game('a', level), PLAIN)).toBe('a');
  });

  it.each(['Notification', 'Build', 'Audit', 'Worldgen', 'Unknown', 'constructor', null])(
    'leaves the level %s in the default colour',
    (level) => {
      expect(drawConsoleLine(game('a', level), COLORED)).toBe('a');
    }
  );
});

describe('drawConsoleLine with markup', () => {
  const ORANGE = '\x1b[38;2;255;165;0m';
  const draw = (text: string, level: string | null = null, levelColors = false) =>
    drawConsoleLine(game(text, level), { levelColors, markup: true });

  it('draws colour, bold, italic and underline', () => {
    expect(draw('a <font color="orange">b</font> <strong>c</strong> <i>d</i>')).toBe(
      `a ${ORANGE}b\x1b[0m \x1b[1mc\x1b[0m \x1b[3md\x1b[0m`
    );
    expect(draw('<strong><font color="orange"><i>all</i></font></strong>')).toBe(
      `${ORANGE}\x1b[1m\x1b[3mall\x1b[0m`
    );
    expect(draw('<a href="https://example.com">site</a>.')).toBe(
      '\x1b[4msite\x1b[0m (https://example.com).'
    );
  });

  it("lets a markup colour win over the level's, which comes back after it", () => {
    expect(draw('a <font color="orange">b</font> <b>c</b>', 'Warning', true)).toBe(
      `\x1b[33ma \x1b[0m${ORANGE}b\x1b[0m\x1b[33m \x1b[0m\x1b[33m\x1b[1mc\x1b[0m`
    );
  });

  it('draws a line without markup as before', () => {
    const line = game('23.12.2026 04:10:35 [Server Error] a [b] & c', 'Error');
    for (const levelColors of [true, false]) {
      expect(drawConsoleLine(line, { levelColors, markup: true })).toBe(
        drawConsoleLine(line, { levelColors, markup: false })
      );
    }
    expect(draw('')).toBe('');
  });

  it('leaves no style open at the end of a line', () => {
    const screen = drawConsoleScreen(
      [game('<strong><font color="red"><a href="x:y">open'), game('next')],
      STYLED
    );
    expect(screen.endsWith('\x1b[0m (x:y)\r\nnext\r\n')).toBe(true);
  });

  it('obeys no escape code, wherever it is, not even one for a link (OSC 8)', () => {
    const osc8 = '\x1b]8;;https://evil.example\x07';
    for (const text of [
      `${osc8}click\x1b]8;;\x07`,
      `<strong>${osc8}</strong>`,
      `<a href="${osc8}">x</a>`,
      `<font color="${osc8}">x</font>`,
      `<${osc8}>`,
      '<strong>\x1b[31m</strong>\x9b31m\u009d8;;x\x07',
    ]) {
      const drawn = draw(text, 'Error', true);
      // Only the codes this module makes
      const withoutStyles = drawn.replace(/\p{Cc}\[[\d;]+m/gu, '');
      expect(withoutStyles).not.toMatch(/\p{Cc}/u);
      expect(drawn).toContain('␛');
    }
  });

  it('does not style an echo or a manager error', () => {
    const text = '/say <strong>hi</strong>';
    expect(drawConsoleLine({ kind: 'command', text, level: null }, STYLED)).toContain(text);
    expect(drawConsoleLine({ kind: 'error', text, level: null }, STYLED)).toContain(text);
  });
});

describe('drawConsoleScreen', () => {
  it('resets the terminal, then draws each line', () => {
    expect(drawConsoleScreen([game('a'), game('b', 'Error')], COLORED)).toBe(
      '\x1bca\r\n\x1b[31mb\x1b[0m\r\n'
    );
    expect(drawConsoleScreen([], PLAIN)).toBe('\x1bc');
  });
});

describe('findLineAfterReplacement', () => {
  it('follows a line when the history moved on', () => {
    // Line 60 was at 59, and is at 49 in a history that starts at line 11
    expect(findLineAfterReplacement(games(1, 100), 59, games(11, 120))).toBe(49);
  });

  it('follows a line when the new history reaches further back', () => {
    expect(findLineAfterReplacement(games(51, 100), 9, games(1, 110))).toBe(59);
  });

  it('tells repeated lines apart', () => {
    const lines = ['a', 'x', 'b', 'x', 'c', 'x'].map((text) => game(text));
    expect(findLineAfterReplacement(lines, 3, [...lines.slice(1), game('d')])).toBe(2);
  });

  it('skips manager errors in both lists', () => {
    const error: ConsoleLine = { kind: 'error', text: 'Server is not running', level: null };
    const previous = [game('a'), error, game('b'), game('c')];
    expect(findLineAfterReplacement(previous, 2, [game('a'), game('b'), error, game('c')])).toBe(1);
    // An error line itself goes to the line above it
    expect(findLineAfterReplacement(previous, 1, games(1, 2).concat(game('a'), game('b')))).toBe(2);
    expect(findLineAfterReplacement([error, game('a')], 0, [game('a')])).toBeNull();
  });

  it('lines the lists up although some lines differ', () => {
    const previous = [...games(1, 40), game('--- a note ---'), ...games(41, 100)];
    // Line 60 is one further down in the previous list, because of the note
    expect(findLineAfterReplacement(previous, 60, games(1, 110))).toBe(59);
    // The history has empty lines, the stream leaves them out
    const next = [...games(1, 10), game(''), ...games(11, 50), game(''), ...games(51, 100)];
    expect(findLineAfterReplacement(games(1, 100), 59, next)).toBe(61);
  });

  it('lines up two full lists of different lines in a reasonable time', () => {
    const start = performance.now();
    findLineAfterReplacement(games(1, 2000), 1000, games(3000, 4999));
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('says when the line is gone', () => {
    expect(findLineAfterReplacement(games(1, 100), 4, games(50, 150))).toBeNull();
    expect(findLineAfterReplacement(games(1, 100), 50, games(500, 600))).toBeNull();
    expect(findLineAfterReplacement(games(1, 100), 50, [])).toBeNull();
  });

  it('is not misled by a line that two different outputs share', () => {
    const previous = [...games(1, 50), game('}'), ...games(51, 100)];
    const next = [...games(500, 520), game('}'), ...games(521, 600)];
    expect(findLineAfterReplacement(previous, 50, next)).toBeNull();
  });

  it('follows a line among equal ones', () => {
    const equal = Array.from({ length: 20 }, () => game('same'));
    expect(
      findLineAfterReplacement(
        equal,
        7,
        equal.map((line) => ({ ...line }))
      )
    ).toBe(7);
  });

  it('prefers the place where fewer lines differ when as many agree', () => {
    // Moved up two lines, a and b agree out of four; in place, c and d agree out of six
    const previous = ['x', 'y', 'a', 'b', 'c', 'd'].map((text) => game(text));
    const next = ['a', 'b', 'q', 'r', 'c', 'd'].map((text) => game(text));
    expect(findLineAfterReplacement(previous, 2, next)).toBe(0);
  });
});
