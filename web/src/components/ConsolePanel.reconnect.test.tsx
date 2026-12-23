/**
 * The console panel with its real hooks, a fake WebSocket and the real xterm buffer
 * (Stories 35.1 to 35.4): what a reconnect, a change of source and a display option leave on
 * the screen, and what a search finds there. The settings panel is beside it, because both change the same options.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import type { Terminal } from '@xterm/xterm';

const xterm = vi.hoisted(() => ({ terminal: null as Terminal | null }));

// jsdom cannot measure characters, so the terminal is never opened in the page
vi.mock('@/components/terminal/TerminalView', async () => {
  const { Terminal } = await import('@xterm/xterm');
  const { SCROLLBACK_ROWS } = await import('@/lib/console-lines');
  return {
    TerminalView: function TerminalView({
      onReady,
      onDispose,
    }: {
      onReady?: (terminal: Terminal) => void;
      onDispose?: () => void;
    }) {
      useEffect(() => {
        const terminal = new Terminal({
          rows: 10,
          cols: 80,
          convertEol: true,
          scrollback: SCROLLBACK_ROWS,
          allowProposedApi: true,
        });
        xterm.terminal = terminal;
        onReady?.(terminal);
        return () => {
          terminal.dispose();
          onDispose?.();
        };
      }, [onReady, onDispose]);
      return null;
    },
  };
});

vi.mock('@/api/ws-token', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/ws-token')>()),
  requestWebSocketToken: () =>
    Promise.resolve({ token: 'token', expiresAt: '2026-12-22T12:00:00Z', expiresInSeconds: 300 }),
}));
vi.mock('@/hooks/use-server-status', () => ({
  useServerStatus: () => ({ data: { data: { state: 'running' } } }),
}));
vi.mock('@/hooks/use-log-files', () => ({
  useLogFiles: () => ({
    data: { data: { files: [{ name: 'a.log' }, { name: 'b.log' }] } },
  }),
}));

import { ConsolePanel } from './ConsolePanel';
import { UIPreferencesPanel } from '@/features/settings/UIPreferencesPanel';
import { PreferencesProvider } from '@/contexts/PreferencesContext';
import { ANNOUNCED, HELP_ANNOUNCE, LOG_FILE } from '@/test/console-markup-samples';

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static readonly OPEN = 1;
  readyState = 0;
  onopen: (() => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  close = vi.fn();
  send = vi.fn();
  readonly url: string;
  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }
  open(...lines: string[]) {
    this.readyState = 1;
    this.onopen?.();
    for (const data of lines) this.onmessage?.(new MessageEvent('message', { data }));
  }
  drop() {
    this.onclose?.(new CloseEvent('close', { code: 1006 }));
  }
}

/** Wait for the nth connection and return it. */
async function connection(n: number): Promise<FakeWebSocket> {
  await waitFor(() => expect(FakeWebSocket.instances).toHaveLength(n), { timeout: 5000 });
  return FakeWebSocket.instances[n - 1];
}

function shownLines(): string[] {
  const buffer = xterm.terminal!.buffer.active;
  return Array.from({ length: buffer.baseY + buffer.cursorY }, (_, row) =>
    buffer.getLine(row)!.translateToString(true)
  );
}

/** The palette colour each shown row starts with; -1 is the default colour. */
function shownColours(): number[] {
  const buffer = xterm.terminal!.buffer.active;
  return Array.from({ length: buffer.baseY + buffer.cursorY }, (_, row) =>
    buffer.getLine(row)!.getCell(0)!.getFgColor()
  );
}

async function choose(source: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByTestId('source-selector'));
  await user.click(await screen.findByRole('menuitem', { name: source }));
}

describe('ConsolePanel connections', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    // No jitter, so the first retry comes after one second
    vi.spyOn(Math, 'random').mockReturnValue(0);
    render(
      <PreferencesProvider>
        <ConsolePanel />
        <UIPreferencesPanel />
      </PreferencesProvider>
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.cookie = 'vs_ui_prefs=; path=/; max-age=0';
  });

  it.each(['Live Console', 'a.log'])('%s: a reconnect repeats no line', async (source) => {
    let n = 1;
    if (source !== 'Live Console') {
      await connection(n++);
      await choose(source);
    }
    const first = await connection(n);
    expect(first.url).toContain('history_lines=2000');
    act(() => first.open('one', 'two'));
    await waitFor(() => expect(shownLines()).toEqual(['one', 'two']));

    act(() => first.drop());
    const second = await connection(n + 1);
    act(() => second.open('one', 'two', 'three'));
    await waitFor(() => expect(shownLines()).toEqual(['one', 'two', 'three']));
  });

  it.each(['Live Console', 'a.log'])(
    '%s: a reconnect without history keeps the lines',
    async (source) => {
      let n = 1;
      if (source !== 'Live Console') {
        await connection(n++);
        await choose(source);
      }
      const first = await connection(n);
      act(() => first.open('one', 'two'));
      act(() => first.drop());
      await userEvent.setup().click(screen.getByTestId('console-reconnect'));
      const second = await connection(n + 1);
      act(() => second.open());
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Connected'));
      // Longer than a new history takes to be drawn
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(shownLines()).toEqual(['one', 'two']);
    }
  );

  it('changing the source while reconnecting shows only the new source', async () => {
    const live = await connection(1);
    act(() => live.open('live one'));
    act(() => live.drop());

    await choose('a.log');
    const log = await connection(2);
    expect(log.url).toContain('file=a.log');
    act(() => log.open('a one'));
    await waitFor(() => expect(shownLines()).toEqual(['a one']));

    // Wait past the live console's retry: it must not come
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(FakeWebSocket.instances).toHaveLength(2);

    act(() => log.drop());
    await choose('b.log');
    const other = await connection(3);
    expect(other.url).toContain('file=b.log');
    act(() => other.open());
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(shownLines()).toEqual([]);

    await choose('Live Console');
    const again = await connection(4);
    act(() => again.open('live one', 'live two'));
    await waitFor(() => expect(shownLines()).toEqual(['live one', 'live two']));
  });

  it('colours the lines by level from the View menu and the settings, shown and new ones', async () => {
    const user = userEvent.setup();
    const RED = 1;
    const YELLOW = 3;
    const MAGENTA = 5;
    const live = await connection(1);
    const stamp = '23.12.2026 04:10:35 [Server';
    act(() =>
      live.open(`${stamp} Warning] slow`, `${stamp} Chat] 0 | Bob: [Error]`, `${stamp} Error] boom`)
    );
    await waitFor(() => expect(shownColours()).toEqual([-1, -1, -1]));
    const setting = screen.getByRole('switch', { name: 'Colour lines by level' });
    expect(setting).not.toBeChecked();

    // By keyboard; the menu stays open and says what is on
    screen.getByRole('button', { name: 'View' }).focus();
    await user.keyboard('{Enter}');
    const item = await screen.findByRole('menuitemcheckbox', { name: 'Colour lines by level' });
    expect(item).toHaveFocus();
    expect(item).not.toBeChecked();
    await user.keyboard(' ');
    expect(item).toBeChecked();
    await waitFor(() => expect(shownColours()).toEqual([YELLOW, MAGENTA, RED]));
    act(() => live.onmessage?.(new MessageEvent('message', { data: 'at Game.Tick()' })));
    await waitFor(() => expect(shownColours()).toEqual([YELLOW, MAGENTA, RED, RED]));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: 'View' })).toHaveFocus();
    expect(setting).toBeChecked();

    // A log file has the same colours
    await choose('a.log');
    const log = await connection(2);
    act(() => log.open('23.12.2026 04:10:35.198 [Warning] late'));
    await waitFor(() => expect(shownColours()).toEqual([YELLOW]));

    // And off again from the settings
    await user.click(setting);
    await waitFor(() => expect(shownColours()).toEqual([-1]));
    await user.click(screen.getByRole('button', { name: 'View' }));
    expect(
      await screen.findByRole('menuitemcheckbox', { name: 'Colour lines by level' })
    ).not.toBeChecked();
  });

  it('styles markup from the View menu and the settings, shown and new lines', async () => {
    const user = userEvent.setup();
    const live = await connection(1);
    const unwrapped = () => {
      const buffer = xterm.terminal!.buffer.active;
      return shownLines().reduce<string[]>((lines, text, row) => {
        if (buffer.getLine(row)!.isWrapped) lines[lines.length - 1] += text;
        else lines.push(text);
        return lines;
      }, []);
    };
    const raw = ANNOUNCED[1];
    const styled =
      '23.12.2026 04:29:51 [Server Event] Console Admin announced: hello red bold link ' +
      '(https://example.com) x.';
    act(() => live.open(raw));
    await waitFor(() => expect(unwrapped()).toEqual([styled]));

    // Off by keyboard: the line already shown and a new one are raw
    screen.getByRole('button', { name: 'View' }).focus();
    await user.keyboard('{Enter}{ArrowDown}');
    const item = await screen.findByRole('menuitemcheckbox', { name: 'Show markup as styling' });
    expect(item).toHaveFocus();
    expect(item).toBeChecked();
    await user.keyboard(' ');
    expect(item).not.toBeChecked();
    act(() => live.onmessage?.(new MessageEvent('message', { data: HELP_ANNOUNCE[6] })));
    await waitFor(() => expect(unwrapped()).toEqual([raw, HELP_ANNOUNCE[6]]));
    await user.keyboard('{Escape}');

    // A log file follows the same option, which the settings turn on again
    await choose('a.log');
    const log = await connection(2);
    act(() => log.open(LOG_FILE[2]));
    await waitFor(() => expect(unwrapped()).toEqual([LOG_FILE[2]]));
    const setting = screen.getByRole('switch', { name: 'Show markup as styling' });
    expect(setting).not.toBeChecked();
    await user.click(setting);
    const shown = LOG_FILE[2].replaceAll(/<.*?>/g, '');
    await waitFor(() => expect(unwrapped()).toEqual([shown]));
  });

  it('a reconnect repeats no line that has markup', async () => {
    const first = await connection(1);
    act(() => first.open('<b>one</b>', '<i>two</i>'));
    await waitFor(() => expect(shownLines()).toEqual(['one', 'two']));
    act(() => first.drop());
    const second = await connection(2);
    act(() => second.open('<b>one</b>', '<i>two</i>', '<b>three'));
    await waitFor(() => expect(shownLines()).toEqual(['one', 'two', 'three']));
  });

  it('draws the lines once with the stored option when it opens', async () => {
    document.cookie = `vs_ui_prefs=${encodeURIComponent('{"consoleLevelColors":true,"consoleMarkup":false}')}; path=/`;
    cleanup();
    render(
      <PreferencesProvider>
        <ConsolePanel />
      </PreferencesProvider>
    );
    const write = vi.spyOn(xterm.terminal!, 'write');
    const live = await connection(FakeWebSocket.instances.length + 1);
    act(() => live.open('23.12.2026 04:10:35 [Server Error] <b>boom</b>'));
    await waitFor(() => expect(shownColours()).toEqual([1]));
    expect(shownLines()).toEqual(['23.12.2026 04:10:35 [Server Error] <b>boom</b>']);
    expect(write).not.toHaveBeenCalled(); // one writeln, and no redraw
  });

  describe('search', () => {
    const field = () => screen.getByRole('textbox', { name: 'Find in console' });
    const command = () => screen.getByRole('textbox', { name: 'Command input' });
    const count = () => screen.getByTestId('console-search-count').textContent;
    const say = (socket: FakeWebSocket, data: string) =>
      act(() => socket.onmessage?.(new MessageEvent('message', { data })));

    it.each(['Control', 'Meta'])(
      '%s+F in the panel opens the bar, and Escape returns the focus',
      async (key) => {
        const user = userEvent.setup();
        const live = await connection(1);
        act(() => live.open('foo'));
        await waitFor(() => expect(command()).toBeEnabled());
        await user.type(command(), '/ti');
        await user.keyboard(`{${key}>}f{/${key}}`);
        expect(field()).toHaveFocus();
        await user.keyboard('foo');
        await waitFor(() => expect(count()).toBe('1 of 1'));

        await user.keyboard('{Enter}{Escape}');
        expect(screen.queryByRole('search')).not.toBeInTheDocument();
        expect(command()).toHaveFocus();
        expect(command()).toHaveValue('/ti');
        expect(live.send).not.toHaveBeenCalled();
        expect(xterm.terminal!.markers).toEqual([]);

        // Again: the last text is there, selected, so typing replaces it
        await user.keyboard(`{${key}>}f{/${key}}`);
        expect(field()).toHaveValue('foo');
        await waitFor(() => expect(count()).toBe('1 of 1'));
        await user.keyboard('x');
        expect(field()).toHaveValue('x');
      }
    );

    it("leaves the browser's search alone outside the panel, and other keys in it", async () => {
      await connection(1);
      const press = (target: Element, init: KeyboardEventInit) => {
        const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
        act(() => void target.dispatchEvent(event));
        return event.defaultPrevented;
      };
      const outside = screen.getByRole('switch', { name: 'Colour lines by level' });
      expect(press(outside, { key: 'f', ctrlKey: true })).toBe(false);
      expect(press(document.body, { key: 'f', metaKey: true })).toBe(false);
      const inside = screen.getByTestId('console-clear');
      expect(press(inside, { key: 'f' })).toBe(false);
      expect(press(inside, { key: 'f', ctrlKey: true, shiftKey: true })).toBe(false);
      expect(press(inside, { key: 'Escape' })).toBe(false);

      // The panel's open menu is not in the panel on the page
      await userEvent.setup().click(screen.getByRole('button', { name: 'View' }));
      expect(press(await screen.findByRole('menu'), { key: 'f', ctrlKey: true })).toBe(false);
      expect(screen.queryByTestId('console-search')).not.toBeInTheDocument();
      await userEvent.setup().keyboard('{Escape}');
      expect(press(inside, { key: 'F', ctrlKey: true })).toBe(true);
      expect(field()).toHaveFocus();
    });

    it('opens and closes with its button', async () => {
      const user = userEvent.setup();
      await connection(1);
      const button = screen.getByRole('button', { name: 'Find in console' });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      await user.click(button);
      expect(field()).toHaveFocus();
      expect(button).toHaveAttribute('aria-expanded', 'true');
      await user.click(screen.getByRole('button', { name: 'Close search' }));
      expect(button).toHaveFocus();
      await user.click(button);
      await user.click(button);
      expect(screen.queryByTestId('console-search')).not.toBeInTheDocument();
      expect(button).toHaveFocus();
    });

    it('steps through the matches and follows new lines, options, sources, Clear and reconnects', async () => {
      const user = userEvent.setup();
      const live = await connection(1);
      act(() => live.open('foo', '<i>foo</i> i', 'Foo'));
      await user.click(screen.getByRole('button', { name: 'Find in console' }));
      await user.keyboard('foo');
      await waitFor(() => expect(count()).toBe('1 of 3'));
      await user.keyboard('{Enter}');
      await waitFor(() => expect(count()).toBe('2 of 3'));
      await user.keyboard('{Shift>}{Enter}{Enter}{/Shift}');
      await waitFor(() => expect(count()).toBe('3 of 3'));
      await user.click(screen.getByRole('button', { name: 'Match case' }));
      await waitFor(() => expect(count()).toBe('2 of 2'));
      await user.click(screen.getByRole('button', { name: 'Match case' }));

      say(live, 'more foo');
      await waitFor(() => expect(count()).toBe('2 of 4'));

      // The tags are found only as raw text
      await user.clear(field());
      await user.type(field(), '<i>');
      await waitFor(() => expect(count()).toBe('No matches'));
      await user.click(screen.getByRole('switch', { name: 'Show markup as styling' }));
      await waitFor(() => expect(count()).toBe('1 of 1'));

      act(() => live.drop());
      const again = await connection(2);
      act(() => again.open('<i>1</i>', '<i>2</i>'));
      await waitFor(() => expect(count()).toMatch(/of 2$/));

      await user.click(screen.getByTestId('console-clear'));
      await waitFor(() => expect(count()).toBe('No matches'));

      await choose('a.log');
      const log = await connection(3);
      act(() => log.open('<i>a', '<i>b', '<i>c'));
      await waitFor(() => expect(count()).toMatch(/of 3$/));
      expect(live.send).not.toHaveBeenCalled();
    });

    it('says so when the list of lines is full', async () => {
      const live = await connection(1);
      act(() => live.open(...Array.from({ length: 1999 }, () => 'foo')));
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Find in console' }));
      await user.keyboard('foo');
      await waitFor(() => expect(count()).toBe('More than 1000'));
      expect(screen.queryByText(/lines are searched/)).not.toBeInTheDocument();
      say(live, 'one more');
      await screen.findByText('Only the latest 2000 lines are searched');
    });
  });
});
