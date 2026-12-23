import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Page, WebSocketRoute } from '@playwright/test';
import { pretendServerInstalled, serveConfigKey } from './config-js';
import { expect, test } from './test';

/**
 * E2E tests: a dropped connection repeats no line on the Console page (Story 35.1).
 *
 * - The log file test reads a real log through the API. It writes the file with `docker exec`,
 *   so it runs only in the throwaway container of `just test-e2e-ci` (scripts/e2e-ci.sh
 *   exports E2E_CONTAINER) and skips, with the reason, on any other stack.
 *   The file stays until the container is removed: another spec may be streaming it (the
 *   Content-Security-Policy spec opens the first log it finds).
 * - The live console needs a running game, which that stack does not have, so the page's
 *   console WebSocket is answered here.
 */

// API key from environment or default from docker-compose.dev.yaml
const API_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const CONSOLE = '/game-server/console';

const THROWAWAY_CONTAINER = 'vintagestory-manager-e2e'; // scripts/e2e-ci.sh CONTAINER, pinned by test-e2e-ci.sh
const LOGS = '/data/serverdata/Logs'; // seeded by scripts/e2e-ci.sh
const NOT_THROWAWAY =
  'writes a log file with docker exec, so it runs only in the throwaway container of ' +
  `just test-e2e-ci (E2E_CONTAINER=${THROWAWAY_CONTAINER})`;

/** A close code the page treats as a dropped connection, so it reconnects by itself. */
const DROPPED = 4999;

/** The terminal's rows that hold text. */
async function shownRows(page: Page): Promise<string[]> {
  const rows = await page.locator('.xterm-rows > div').allTextContents();
  return rows.map((row) => row.replaceAll('\u00a0', ' ').trimEnd()).filter((row) => row !== '');
}

test.beforeEach(async ({ page }) => {
  await serveConfigKey(page, API_KEY);
  await pretendServerInstalled(page);
});

test('a log file shows each line once after a reconnect', async ({ page }) => {
  test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
  // Unique per attempt, so a retry writes its own
  const name = `e2e-reconnect-${randomUUID().slice(0, 8)}.log`;
  // `sh -c` reads the text from its arguments, so nothing in it is run
  const append = (...lines: string[]) =>
    execFileSync('docker', [
      ...['exec', THROWAWAY_CONTAINER, 'sh', '-c', 'f=$1; shift; printf "%s\\n" "$@" >> "$f"'],
      ...['sh', `${LOGS}/${name}`, ...lines],
    ]);

  // Passed through to the API; kept so that the test can drop the connection
  const connections: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/console\/logs\/ws/, (ws) => {
    ws.connectToServer();
    connections.push(ws);
  });

  append('first line', 'second \x1b[31mline');
  await page.goto(CONSOLE);
  await page.getByTestId('source-selector').click();
  await page.getByRole('menuitem', { name }).click();
  await expect.poll(() => shownRows(page)).toEqual(['first line', 'second ␛[31mline']);

  await connections[0].close({ code: DROPPED });
  append('written meanwhile');
  await expect
    .poll(() => shownRows(page))
    .toEqual(['first line', 'second ␛[31mline', 'written meanwhile']);
  expect(connections).toHaveLength(2);

  append('after the reconnect');
  await expect
    .poll(() => shownRows(page))
    .toEqual(['first line', 'second ␛[31mline', 'written meanwhile', 'after the reconnect']);
});

test('the live console shows each line once after a reconnect, and keeps its lines without history', async ({
  page,
}) => {
  const echo = '\x1b[36m[CMD] /time\x1b[0m';
  const histories = [['line 1', echo], ['line 1', echo, 'line 2'], []];
  const connections: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/console\/ws/, (ws) => {
    for (const line of histories[connections.length] ?? []) ws.send(line);
    connections.push(ws);
  });

  await page.goto(CONSOLE);
  await expect.poll(() => shownRows(page)).toEqual(['line 1', '[CMD] /time']);

  await connections[0].close({ code: DROPPED });
  await expect.poll(() => shownRows(page)).toEqual(['line 1', '[CMD] /time', 'line 2']);

  // The third connection sends nothing
  const status = page.getByTestId('console-panel').getByRole('status');
  await connections[1].close({ code: DROPPED });
  await expect.poll(() => connections.length).toBe(3);
  await expect(status).not.toContainText(/connecting|disconnected/i);
  expect(await shownRows(page)).toEqual(['line 1', '[CMD] /time', 'line 2']);
});

test('a reconnect keeps a scrolled view on the same line', async ({ page }) => {
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1} of many`);
  const connections: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/console\/ws/, (ws) => {
    // The second history starts 50 lines later and has 80 new ones
    for (const line of connections.length === 0 ? lines(300) : lines(380).slice(50)) ws.send(line);
    connections.push(ws);
  });

  await page.goto(CONSOLE);
  await expect.poll(async () => (await shownRows(page)).at(-1)).toBe('line 300 of many');

  await page.locator('.xterm-screen').hover();
  await page.mouse.wheel(0, -1500);
  await expect.poll(async () => (await shownRows(page)).at(-1)).not.toBe('line 300 of many');
  // The wheel scrolls smoothly: wait until the view stands still
  let view = '';
  await expect
    .poll(async () => {
      const last = view;
      view = (await shownRows(page)).join('\n');
      return view === last;
    })
    .toBe(true);

  await connections[0].close({ code: DROPPED });
  await expect.poll(() => connections.length).toBe(2);
  // Longer than the new history takes to be drawn, so the view is checked after it
  await page.waitForTimeout(500);
  expect((await shownRows(page)).join('\n')).toBe(view);

  await page.getByTestId('console-scroll-bottom').click();
  await expect.poll(async () => (await shownRows(page)).at(-1)).toBe('line 380 of many');
});
