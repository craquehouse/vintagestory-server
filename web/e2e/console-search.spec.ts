import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Page, WebSocketRoute } from '@playwright/test';
import { contrast } from '../src/test/contrast';
import { pretendServerInstalled, serveConfigKey } from './config-js';
import { drawnConsole, type DrawnText } from './drawn-console';
import { expect, test } from './test';

/**
 * E2E tests: searching the console (Story 35.4).
 *
 * - The highlights are read from the page, because xterm changes colours as it draws them.
 * - The live console needs a running game, which the CI stack does not have, so its WebSocket is
 *   answered here. The log file is a real one, written with `docker exec`, so that test runs
 *   only in the throwaway container of `just test-e2e-ci` and skips, with the reason, on any
 *   other stack. The file stays until the container is removed, as in console-reconnect.spec.ts.
 * - Every test fails on a Content-Security-Policy violation: highlights set inline styles.
 */

// API key from environment or default from docker-compose.dev.yaml
const API_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const CONSOLE = '/game-server/console';

const THROWAWAY_CONTAINER = 'vintagestory-manager-e2e'; // scripts/e2e-ci.sh CONTAINER, pinned by test-e2e-ci.sh
const LOGS = '/data/serverdata/Logs'; // seeded by scripts/e2e-ci.sh
const NOT_THROWAWAY =
  'writes a log file with docker exec, so it runs only in the throwaway container of ' +
  `just test-e2e-ci (E2E_CONTAINER=${THROWAWAY_CONTAINER})`;

const THEMES = {
  light: { background: '#eff1f5', match: '#b0810a', active: '#431a85', selection: '#ccd0da' },
  dark: { background: '#181825', match: '#806316', active: '#ffd9b8', selection: '#585b70' },
};

const field = (page: Page) => page.getByRole('textbox', { name: 'Find in console' });
const count = (page: Page) => page.getByTestId('console-search-count');

/** Answer the live console's WebSocket with these lines; the connection sends more later. */
async function openConsole(page: Page, lines: readonly string[]): Promise<WebSocketRoute> {
  const connections: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/console\/ws/, (ws) => {
    for (const line of lines) ws.send(line);
    connections.push(ws);
  });
  await page.goto(CONSOLE);
  await expect.poll(async () => (await shownRows(page)).length).toBeGreaterThan(0);
  return connections[0];
}

async function shownRows(page: Page): Promise<string[]> {
  const rows = await page.locator('.xterm-rows > div').allTextContents();
  return rows.map((row) => row.replaceAll('\u00a0', ' ').trimEnd()).filter((row) => row !== '');
}

/** The drawn characters on this background, joined. */
async function textOn(page: Page, background: string): Promise<string> {
  return (await drawnConsole(page))
    .flat()
    .filter((piece) => piece.background === background)
    .map(({ text }) => text)
    .join('');
}

let violations: string[];

test.beforeEach(async ({ page }) => {
  violations = [];
  page.on('console', (message) => {
    if (/Content.Security.Policy/i.test(message.text())) violations.push(message.text());
  });
  await serveConfigKey(page, API_KEY);
  await pretendServerInstalled(page);
});

test.afterEach(() => {
  expect(violations).toEqual([]);
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`highlights are readable over every colour (${colorScheme} theme)`, async ({
    page,
  }, testInfo) => {
    const theme = THEMES[colorScheme];
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme });
    const stamp = '23.12.2026 04:10:35 [Server';
    await openConsole(page, [
      `${stamp} Error] Bob one`,
      `${stamp} Warning] Bob two`,
      `${stamp} Debug] Bob three`,
      `${stamp} Chat] <font color="#eff1f5">Bob</font> <strong><font color="#181825">bob</font></strong>`,
      `${stamp} Event] <font color="yellow"><i>Bob</i></font> <a href="http://x/bob">link</a>`,
      '\x1b[36m[CMD] /op Bob\x1b[0m',
    ]);
    await page.getByRole('button', { name: 'View' }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Colour lines by level' }).click();
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Find in console' }).click();
    await page.keyboard.type('bob');
    await expect(count(page)).toHaveText('1 of 8');
    await expect.poll(() => textOn(page, theme.active)).toBe('Bob');
    await expect.poll(() => textOn(page, theme.match)).toBe('BobBobBobbobBobbobBob');

    const measured = new Map<string, number>();
    const measure = (name: string, piece: DrawnText) => {
      const ratio = contrast(piece.color, piece.background);
      measured.set(`${name} ${piece.color} on ${piece.background}`, ratio);
      expect(ratio, name).toBeGreaterThanOrEqual(4.5);
    };
    // Each match as the active one, so over each line's colour
    for (let i = 1; i <= 8; i++) {
      await expect(count(page)).toHaveText(`${i} of 8`);
      await expect.poll(async () => (await textOn(page, theme.active)).toLowerCase()).toBe('bob');
      for (const piece of (await drawnConsole(page)).flat()) {
        if (piece.background === theme.active) measure('active', piece);
        if (piece.background === theme.match) measure('match', piece);
      }
      await page.keyboard.press('Enter');
    }
    await expect(count(page)).toHaveText('1 of 8');

    // The active match has an outline too, and the highlights stand out
    const outlined = page.locator('.xterm-decoration[style*="outline"]');
    await expect(outlined).toHaveCount(1);
    measured.set('match against the page', contrast(theme.match, theme.background));
    measured.set('active against a match', contrast(theme.active, theme.match));
    expect(contrast(theme.match, theme.background)).toBeGreaterThanOrEqual(3);
    expect(contrast(theme.active, theme.match)).toBeGreaterThanOrEqual(3);

    // Selected text, highlights included, is drawn in the selection's colours
    for (const row of [0, 1]) {
      const box = (await page.locator('.xterm-rows > div').nth(row).boundingBox())!;
      await page.mouse.click(box.x + 20, box.y + box.height / 2, { clickCount: 3 });
      await expect
        .poll(async () =>
          (await drawnConsole(page))[row].every(({ background }) => background === theme.selection)
        )
        .toBe(true);
      for (const piece of (await drawnConsole(page))[row]) measure('selected', piece);
    }
    testInfo.annotations.push({
      type: 'contrast',
      description: [...measured].map(([name, ratio]) => `${name} ${ratio.toFixed(2)}`).join(', '),
    });
  });
}

test('the keys work in the panel only, and Escape gives the focus back to the terminal', async ({
  page,
}) => {
  await openConsole(page, ['foo', 'bar']);
  await page
    .getByRole('link', { name: /dashboard/i })
    .first()
    .focus();
  await page.keyboard.press('Control+f');
  await page.keyboard.press('Meta+f');
  await expect(field(page)).toHaveCount(0);

  const terminal = page.getByRole('application', { name: 'Server console terminal' });
  for (const key of ['Control+f', 'Meta+f']) {
    await terminal.click();
    await expect(terminal.locator('textarea')).toBeFocused();
    await page.keyboard.press(key);
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('foo');
    await expect(count(page)).toHaveText('1 of 1');
    await expect(terminal.locator('.xterm-decoration')).not.toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(field(page)).toHaveCount(0);
    await expect(terminal.locator('textarea')).toBeFocused();
    await expect(terminal.locator('.xterm-decoration')).toHaveCount(0);
  }

  // Escape in the terminal closes the bar too
  await page.keyboard.press('Control+f');
  await terminal.click();
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
});

test('new lines are counted, and move neither the view nor a selection', async ({ page }) => {
  const live = await openConsole(
    page,
    Array.from({ length: 300 }, (_, i) => `line ${i + 1}${i % 10 === 0 ? ' needle' : ''}`)
  );
  await expect.poll(async () => (await shownRows(page)).at(-1)).toBe('line 300');
  await page.getByRole('button', { name: 'Find in console' }).click();
  await page.keyboard.type('needle');
  await expect(count(page)).toHaveText(/of 30$/);
  const position = Number((await count(page).textContent())!.split(' ')[0]) - 4;
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+Enter');
  await expect(count(page)).toHaveText(`${position} of 30`);
  const row = page.locator('.xterm-rows > div').nth(3);
  const box = (await row.boundingBox())!;
  await page.mouse.click(box.x + 5, box.y + box.height / 2, { clickCount: 3 });
  await expect(page.locator('.xterm-selection > div').first()).toBeVisible();
  const view = await shownRows(page);

  for (let i = 1; i <= 40; i++) {
    live.send(`later needle ${i}`);
    await page.waitForTimeout(25);
  }
  await expect(count(page)).toHaveText(`${position} of 70`);
  expect(await shownRows(page)).toEqual(view);
  await expect(page.locator('.xterm-selection > div').first()).toBeVisible();
});

test('a log file is searched, and its new lines are counted', async ({ page }) => {
  test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
  // Unique per attempt, so a retry writes its own
  const name = `e2e-search-${randomUUID().slice(0, 8)}.log`;
  // `sh -c` reads the text from its arguments, so nothing in it is run
  const append = (...lines: string[]) =>
    execFileSync('docker', [
      ...['exec', THROWAWAY_CONTAINER, 'sh', '-c', 'f=$1; shift; printf "%s\\n" "$@" >> "$f"'],
      ...['sh', `${LOGS}/${name}`, ...lines],
    ]);
  append('23.12.2026 04:10:35 [Event] Bob joined', '23.12.2026 04:10:36 [Error] a [b] c');

  await openConsole(page, ['Bob on the console', 'Bob', 'Bob']);
  await page.getByRole('button', { name: 'Find in console' }).click();
  await page.keyboard.type('bob');
  await expect(count(page)).toHaveText('1 of 3');

  // The open search goes on in the other source
  await page.getByTestId('source-selector').click();
  await page.getByRole('menuitem', { name }).click();
  await expect(count(page)).toHaveText('1 of 1');
  append('23.12.2026 04:10:40 [Event] Bob left');
  await expect(count(page)).toHaveText('1 of 2');
  await field(page).fill('[b]');
  await expect(count(page)).toHaveText('1 of 1');
  await field(page).fill('nobody');
  await expect(count(page)).toHaveText('No matches');
});

for (const width of [320, 390, 1280]) {
  test(`the bar fits at ${width}px, with the note about older lines`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await openConsole(
      page,
      Array.from({ length: 2000 }, (_, i) => `needle ${i}`)
    );
    await page.getByRole('button', { name: 'Find in console' }).click();
    await page.keyboard.type('needle');
    await expect(count(page)).toHaveText('More than 1000');
    await expect(page.getByText('Only the latest 2000 lines are searched')).toBeVisible();

    const bar = page.getByTestId('console-search');
    const parts = [bar, field(page), count(page), ...(await bar.getByRole('button').all())];
    for (const part of parts) {
      const box = (await part.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
    }
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBe(0);
    // The console keeps room for its lines
    const rows = (await page.locator('.xterm-screen').boundingBox())!;
    expect(rows.height).toBeGreaterThan(120);
  });
}
