import { describe, it, expect } from 'vitest';
import * as samples from '@/test/console-markup-samples';
import { readMarkup, type MarkupPiece } from './console-markup';

/** The pieces in a short form: `[orange bi_]text`, or only the text when it has no style. */
function shown(line: string): string[] {
  return readMarkup(line).map(({ text, color, bold, italic, underline }) => {
    const styles = [color, bold && 'bold', italic && 'italic', underline && 'underline'];
    const style = styles.filter(Boolean).join(' ');
    return style ? `[${style}]${text}` : text;
  });
}
const textOf = (line: string) =>
  readMarkup(line)
    .map((piece) => piece.text)
    .join('');
const ORANGE = '#ffa500';
const RED = '#ff0000';

describe('readMarkup on real lines (AC1, AC2)', () => {
  it('shows an announcement with its nested tags', () => {
    expect(shown(samples.ANNOUNCED[2])).toEqual([
      '23.12.2026 04:29:51 [Server Notification] Message to all in group 0: ',
      `[${ORANGE} bold]hello `,
      `[${RED} bold]red`,
      `[${ORANGE} bold] bold `, // the inner <strong> is as bold as the outer one
      `[${ORANGE} bold underline]link`,
      ' (https://example.com)',
      `[${ORANGE} bold] x`,
    ]);
    expect(shown(samples.ANNOUNCED[5]).slice(1)).toEqual([
      `[${ORANGE} bold]it's `,
      `[${ORANGE} bold italic]soon`,
      `[${ORANGE} bold] second line <ok>`,
    ]);
  });

  it('shows help texts, whose tags close on a later line', () => {
    expect(samples.HELP_ANNOUNCE.slice(4).map(shown)).toEqual([
      ['Usage: '],
      ['/announce ', '[italic]<announcement message>', ' ', '[italic][range]', ' '],
      ['[italic][range]', ' is an integer number'],
      [],
    ]);
    expect(textOf(samples.HELP_TP[0])).toMatch(/^ {4}~-5 ~0 ~4 means/);
    expect(textOf(samples.HELP_LIST[1])).toBe(
      '/we  :  Creative mode world editing tools.  If you want to enable the old commands you ' +
        'can do so with /worldconfigcreate bool legacywecommands true ' +
        '(chattype:///worldconfigcreate%20bool%20legacywecommands%20true)'
    );
  });

  it('shows the address of each link of a list', () => {
    expect(shown(samples.SUBCOMMANDS[0]).slice(0, 5)).toEqual([
      '23.12.2026 04:29:44 [Server Notification] Choose a subcommand: ',
      '[underline]add',
      ' (chattype:///whitelist%20add), ',
      '[underline]remove',
      ' (chattype:///whitelist%20remove), ',
    ]);
  });

  it('shows what a player typed as text, tags included', () => {
    expect(samples.PLAYER_CHAT.slice(1, 4).map(shown)).toEqual([
      [
        '23.12.2026 04:30:02 [Server Chat] 0 | TestPlayer: is <strong>this</strong> bold? ' +
          '<font color="red">red?</font>',
      ],
      [
        '23.12.2026 04:30:04 [Server Chat] 0 | TestPlayer: ' +
          '<a href="https://example.com">click me</a> 5 > 3 & 2 < 4',
      ],
      ['23.12.2026 04:30:05 [Server Chat] 0 | TestPlayer: <b> already escaped &amp; {0}'],
    ]);
  });

  it('leaves no tag in any game line, and a stack trace as it is', () => {
    const { STACK_TRACE, PLAYER_CHAT, ...markup } = samples;
    for (const line of Object.values(markup).flat()) {
      if (line.includes('&lt;font')) continue; // a player's, in the log file
      expect(textOf(line)).not.toMatch(/<\/?(font|strong|i|a|code|br)\b/);
    }
    expect(PLAYER_CHAT[0]).toBe(textOf(PLAYER_CHAT[0]));
    for (const line of STACK_TRACE) expect(shown(line)).toEqual([line]);
  });
});

describe('readMarkup tags', () => {
  it.each([
    ['<strong>a</strong>', '[bold]a'],
    ['<b>a</b>', '[bold]a'],
    ['<i>a</i>', '[italic]a'],
    ['<em>a</em>', '[italic]a'],
    ['<code>a</code>', 'a'],
    ['<STRONG>a</Strong >', '[bold]a'],
    ['<font color="orange">a</font>', `[${ORANGE}]a`],
    ["<font color='#f00'>a</font>", `[${RED}]a`],
    ['<font color=Red>a</font>', `[${RED}]a`],
    ['<FONT  COLOR = "#FF0000" >a</FONT>', `[${RED}]a`],
    ['<font color="#80ff0000">a</font>', `[${RED}]a`], // #aarrggbb, as the game reads it
    ['<font size="20" color="red" weight=\'bold\'>a</font>', `[${RED}]a`],
    ['<font opacity="0.6">a</font>', 'a'],
    ['<font>a</font>', 'a'],
    ['a<br>b<br/>c<BR />d', 'a b c d'],
    ['<strong>a', '[bold]a'], // unclosed: to the end of the line
  ])('shows %s as %s', (line, expected) => {
    expect(shown(line)).toEqual([expected]);
  });

  it('goes back to the style around a closed tag', () => {
    expect(shown('<font color="red">a<font color="orange">b</font>c</font>d')).toEqual([
      `[${RED}]a`,
      `[${ORANGE}]b`,
      `[${RED}]c`,
      'd',
    ]);
    expect(shown('<b>a<strong>b</strong>c</b>d')).toEqual(['[bold]abc', 'd']);
    // A font without a colour has the one around it
    expect(shown('<font color="red">a<font size="9">b</font>c</font>')).toEqual([`[${RED}]abc`]);
  });

  it('ends crossed tags where each one says', () => {
    expect(shown('<b>a<font color="red">b</b>c</font>d')).toEqual([
      '[bold]a',
      `[${RED} bold]b`,
      `[${RED}]c`,
      'd',
    ]);
  });

  it('leaves out a closing tag with nothing to close', () => {
    expect(shown('a</strong>b</font></a></code></br>c')).toEqual(['abc']);
    expect(shown('</b><b>a</b></b>b')).toEqual(['[bold]a', 'b']);
  });

  it.each([
    '<script>alert(1)</script>',
    '<img src=x onerror="alert(1)">',
    '<svg/onload=alert(1)>',
    '<font color="red" onclick="alert(1)">a</font>',
    '<strong onmouseover=alert(1)>a</strong>',
    '<br onload="x">',
    '<a href="x:y" target="_blank">a</a>',
    '<a>a</a>',
    '<a href="">a</a>',
    '<a href="good:1" href="evil:2">a</a>',
    '<font color="nocolour">a</font>',
    '<font color="constructor">a</font>',
    '<font color="#ff">a</font>',
    '<font color="#ff00zz">a</font>',
    '<font color="red>a</font>',
    '<font color="red"size="2">a</font>',
    '<font color>a</font>',
    '<font color="red"/>',
    '<strong/>',
    '<hk>jump</hk>',
    '<icon name="x">',
    '<a-b href="x:y">a</a-b>',
    '< strong>a',
    '<',
    '<>',
    '</>',
    '<strong',
    'List<string> a < b > c',
    '<i a<',
    '&amp;lt; &quot; &#60;b&#62; &LT; &lt',
  ])('keeps %s as text', (line) => {
    expect(shown(line)).toEqual([line]);
  });

  it('keeps the closing tag of a tag that is not understood with it', () => {
    expect(shown('<font color="red">a<font color="?">b</font>c</font>d')).toEqual([
      `[${RED}]a<font color="?">b</font>c`,
      'd',
    ]);
  });

  it('finds a tag after a stray <', () => {
    expect(shown('1 < 2 <b>a</b> <<i>b</i>')).toEqual(['1 < 2 ', '[bold]a', ' <', '[italic]b']);
  });

  it('decodes entities once, and never into a tag', () => {
    expect(shown('&lt;b&gt;a&lt;/b&gt;&nbsp;&amp;lt;')).toEqual(['<b>a</b> &amp;lt;']);
    expect(shown('&l<b></b>t;b&gt;')).toEqual(['&lt;b>']);
    expect(shown('&lt;<b>b&gt;</b>')).toEqual(['<', '[bold]b>']);
  });
});

describe('readMarkup links', () => {
  const link = (href: string, text = 'site') => shown(`<a href="${href}">${text}</a>`);

  it('shows the address after the text, in no style, whatever is around it', () => {
    expect(shown('<b><font color="red">x <a href="https://evil.example">y</a></font></b>')).toEqual(
      [`[${RED} bold]x `, `[${RED} bold underline]y`, ' (https://evil.example)']
    );
    expect(link('https://evil.example', 'site (https://good.example)')).toEqual([
      '[underline]site (https://good.example)',
      ' (https://evil.example)',
    ]);
  });

  it('shows every address: unclosed, nested, crossed and without text', () => {
    expect(shown('<a href="x:1">a')).toEqual(['[underline]a', ' (x:1)']);
    expect(shown('<a href="x:1">a<a href="x:2">b')).toEqual(['[underline]ab', ' (x:2) (x:1)']);
    expect(shown('<a href="x:1">a<a href="x:2">b</a>c</a>d')).toEqual([
      '[underline]ab',
      ' (x:2)',
      '[underline]c',
      ' (x:1)d',
    ]);
    expect(shown('<b><a href="x:1">a</b>b</a>')).toEqual([
      '[bold underline]a',
      '[underline]b',
      ' (x:1)',
    ]);
    expect(shown('<a href="x:1"></a>')).toEqual([' (x:1)']);
  });

  it.each([
    ['https://a.b/c?d=e&f=%20#g', 'https://a.b/c?d=e&f=%20#g'],
    ['https://good.example) then (x', 'https://good.example)%20then%20(x'],
    ['https://ex\u0430mple.com', 'https://ex%D0%B0mple.com'], // a Cyrillic a
    ['https://a.b\u200b/\u00a0\t', 'https://a.b%E2%80%8B/%C2%A0%09'],
    ['x:\u{1f600}\ud83d', 'x:%F0%9F%98%80\ufffd'],
    ['x:␛[31m', 'x:␛[31m'],
    ['x:&lt;', 'x:&lt;'],
    ["x:'", "x:'"],
  ])('shows the address %j as %j', (href, expected) => {
    expect(link(href)).toEqual(['[underline]site', ` (${expected})`]);
  });

  it('shows a very long address in full, so that its end cannot be hidden', () => {
    const href = `https://good.example${'-'.repeat(5000)}@evil.example`;
    expect(link(href)[1]).toBe(` (${href})`);
  });

  it('does not let text turn round what follows it', () => {
    const overrides = '\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069';
    const line = `${overrides}<a href="x:${overrides}">${overrides}</a>`;
    expect(shown(line)).toEqual([
      '\ufffd'.repeat(9),
      `[underline]${'\ufffd'.repeat(9)}`,
      ` (x:${'\ufffd'.repeat(9)})`,
    ]);
  });
});

describe('readMarkup on hostile lines', () => {
  const N = 200_000;
  it.each([
    ['<', '<'.repeat(N)],
    ['< and >', '<'.repeat(N) + '>'.repeat(N)],
    ['nested tags', '<font color="red">'.repeat(N / 10) + 'x'],
    ['nested and closed tags', '<b>'.repeat(N / 4) + '</b>'.repeat(N / 4)],
    ['nested links', '<a href="x:y">'.repeat(N / 10)],
    ['crossed tags', '<b><i></b></i>x'.repeat(N / 10)],
    ['tags that are not understood', '<font color="?">'.repeat(N / 10) + '</font>'.repeat(N / 10)],
    ['closing tags', '</strong>'.repeat(N / 10)],
    ['one tag of spaces', `<font${' '.repeat(N)}x>`],
    ['one closing tag of spaces', `</b${' '.repeat(N)}x>`],
    ['one name', `<${'a'.repeat(N)}>`],
    ['one attribute', `<font ${'a'.repeat(N)}>`],
    ['one value', `<font color=${'a'.repeat(N)}>`],
    ['spaces around =', `<font color${' '.repeat(N)}=${' '.repeat(N)}>`],
    ['an open quote', `<font color="${'a '.repeat(N)}>`],
    ['many attributes', `<font${' size=1'.repeat(N / 10)}>`],
    ['one address', `<a href="${'\u0430'.repeat(N)}">`],
    ['entities', '&lt;'.repeat(N / 4)],
    ['&', '&'.repeat(N)],
  ])('reads a long line of %s in a short time', (_, line) => {
    const start = performance.now();
    readMarkup(line);
    // Milliseconds when the time grows with the length; many seconds with its square
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it('makes no control character out of anything', () => {
    const pieces: MarkupPiece[] = readMarkup(
      '<font color="red">&#27;[31m</font>&#x1b;<a href="&#27;">'
    );
    expect(pieces.map((piece) => piece.text).join('')).not.toMatch(/\p{Cc}/u);
  });
});
