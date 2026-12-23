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

const game = (text: string): ConsoleLine => ({ kind: 'game', text });
const games = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => game(`line ${from + i}`));

describe('readConsoleMessage', () => {
  it('reads a game line as it is', () => {
    const raw = '29.11.2026 18:48:50 [Server Notification] Hello';
    expect(readConsoleMessage(raw, 'console')).toEqual(game(raw));
  });

  it("recognises the API's exact command echo", () => {
    expect(readConsoleMessage('\x1b[36m[CMD] /help\x1b[0m', 'console')).toEqual({
      kind: 'command',
      text: '/help',
    });
    expect(readConsoleMessage('\x1b[36m[CMD] a\nb\x1b[0m', 'console')).toEqual({
      kind: 'command',
      text: 'a\nb',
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
    expect(readConsoleMessage(raw, 'console')).toEqual(game(raw));
  });

  it('reads a manager error frame', () => {
    expect(readConsoleMessage('{"type": "error", "content": "Empty command"}', 'console')).toEqual({
      kind: 'error',
      text: 'Empty command',
    });
  });

  it.each(['{"type":"info","content":"ok"}', '{"type":"error","content":1}', '{not json}', '{}'])(
    'does not take %j for an error frame',
    (raw) => {
      expect(readConsoleMessage(raw, 'console')).toEqual(game(raw));
    }
  );

  it('finds neither echoes nor error frames in a log file', () => {
    for (const raw of ['\x1b[36m[CMD] /help\x1b[0m', '{"type":"error","content":"x"}']) {
      expect(readConsoleMessage(raw, 'logfile')).toEqual(game(raw));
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

  it('leaves other text alone', () => {
    const text = 'Grüße 世界 🌍 \u00a0<font color="#fff">x</font>';
    expect(showControlCharacters(text)).toBe(text);
  });
});

describe('drawConsoleLine', () => {
  it('draws escape sequences in a game line as symbols', () => {
    expect(drawConsoleLine(game('\x1b[31mred\x1b[0m \x1b]0;title\x07 a\r\nb'))).toBe(
      '␛[31mred␛[0m ␛]0;title␇ a␍␊b'
    );
  });

  it("draws an echo in cyan and an error in red, with their content's codes as symbols", () => {
    expect(drawConsoleLine({ kind: 'command', text: '/say \x1b[0m\x1b[31mhi' })).toBe(
      '\x1b[36m[CMD] /say ␛[0m␛[31mhi\x1b[0m'
    );
    expect(drawConsoleLine({ kind: 'error', text: 'bad \x1b[2J' })).toBe(
      '\x1b[31mError: bad ␛[2J\x1b[0m'
    );
  });
});

describe('drawConsoleScreen', () => {
  it('resets the terminal, then draws each line', () => {
    expect(drawConsoleScreen([game('a'), game('b')])).toBe('\x1bca\r\nb\r\n');
    expect(drawConsoleScreen([])).toBe('\x1bc');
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
    const lines = ['a', 'x', 'b', 'x', 'c', 'x'].map(game);
    expect(findLineAfterReplacement(lines, 3, [...lines.slice(1), game('d')])).toBe(2);
  });

  it('skips manager errors in both lists', () => {
    const error: ConsoleLine = { kind: 'error', text: 'Server is not running' };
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
    const previous = ['x', 'y', 'a', 'b', 'c', 'd'].map(game);
    const next = ['a', 'b', 'q', 'r', 'c', 'd'].map(game);
    expect(findLineAfterReplacement(previous, 2, next)).toBe(0);
  });
});
