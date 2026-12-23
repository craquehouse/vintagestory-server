import { test, expect, type Page } from '@playwright/test';
import { contrast } from '../src/test/contrast';
import { pretendServerInstalled, serveConfigKey } from './config-js';

/**
 * E2E tests: console lines in the colour of their level (Story 35.2).
 *
 * The contrast is measured on the text xterm drew, because xterm changes a colour as it draws
 * it (`minimumContrastRatio`): the palette alone does not say what a reader sees. The console
 * needs a running game, which the CI stack does not have, so its WebSocket is answered here.
 */

// API key from environment or default from docker-compose.dev.yaml
const API_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const CONSOLE = '/game-server/console';
const OPTION = 'Colour lines by level';

const line = (level: string, text: string) => `23.12.2026 04:10:35 [Server ${level}] ${text}`;
/** What the console sends, with the group whose colour each line has. */
const LINES: [group: string, line: string][] = [
  ['default', line('Notification', 'Server map set')],
  ['error', line('Error', 'Exception: boom')],
  ['error', '   at Game.Tick()'],
  ['error', line('Fatal', 'gone')],
  ['warning', line('Warning', 'Server overloaded')],
  ['event', line('Event', 'World saved!')],
  ['event', line('StoryEvent', 'It begins')],
  ['chat', line('Chat', '0 | Bob: [Error] is this red?')],
  ['muted', line('Debug', 'Loading leaf block decay system')],
  ['muted', line('VerboseDebug', 'Starting system')],
  ['default', line('Build', 'built')],
  ['default', line('Audit', 'audited')],
  ['default', line('Worldgen', 'generated')],
  ['echo', '\x1b[36m[CMD] /time\x1b[0m'],
];
const GROUPS = LINES.map(([group]) => group);

interface DrawnRow {
  color: string;
  background: string;
}

/** The text and background colours of each row that holds text, as the browser shows them. */
async function drawnRows(page: Page): Promise<DrawnRow[]> {
  return page.locator('.xterm-rows > div').evaluateAll((rows) => {
    const hex = (color: string) =>
      '#' +
      (color.match(/\d+/g) ?? [])
        .slice(0, 3)
        .map((channel) => Number(channel).toString(16).padStart(2, '0'))
        .join('');
    const isSeeThrough = (color: string) => /^rgba\(.*, 0\)$/.test(color);
    return rows.flatMap((row) => {
      const text = [...row.querySelectorAll('span')].find((span) => span.textContent?.trim());
      if (!text) return [];
      let behind: Element = text;
      while (isSeeThrough(getComputedStyle(behind).backgroundColor) && behind.parentElement) {
        behind = behind.parentElement;
      }
      return {
        color: hex(getComputedStyle(text).color),
        background: hex(getComputedStyle(behind).backgroundColor),
      };
    });
  });
}

/** The groups of the rows, taking rows of the same colour as one, named after LINES. */
function groupsByColour(rows: DrawnRow[]): string[] {
  const names = new Map<string, string>();
  return rows.map(({ color }, i) => {
    if (!names.has(color)) names.set(color, GROUPS[i]);
    return names.get(color)!;
  });
}

test.beforeEach(async ({ page }) => {
  await serveConfigKey(page, API_KEY);
  await pretendServerInstalled(page);
  await page.routeWebSocket(/\/console\/ws/, (ws) => {
    for (const [, text] of LINES) ws.send(text);
  });
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`every level is readable in its colour (${colorScheme} theme)`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(CONSOLE);
    const uncoloured = LINES.map(([group]) => (group === 'echo' ? 'echo' : 'default'));
    await expect.poll(async () => groupsByColour(await drawnRows(page))).toEqual(uncoloured);

    await page.getByRole('button', { name: 'View' }).click();
    await page.getByRole('menuitemcheckbox', { name: OPTION }).click();
    await page.keyboard.press('Escape');
    await expect.poll(async () => groupsByColour(await drawnRows(page))).toEqual(GROUPS);

    const rows = await drawnRows(page);
    expect(new Set(rows.map((row) => row.background))).toEqual(
      new Set([colorScheme === 'light' ? '#eff1f5' : '#181825'])
    );
    const measured = rows.map(
      ({ color, background }, i) =>
        [GROUPS[i], color, Number(contrast(color, background).toFixed(2))] as const
    );
    testInfo.annotations.push({
      type: 'contrast',
      description: [...new Set(measured.map((entry) => entry.join(' ')))].join(', '),
    });
    for (const [group, color, ratio] of measured) {
      expect(ratio, `${group} ${color}`).toBeGreaterThanOrEqual(4.5);
    }

    // The choice is kept
    await page.reload();
    await expect.poll(async () => groupsByColour(await drawnRows(page))).toEqual(GROUPS);

    // Selected text is on another background
    const before = (await drawnRows(page))[1].color;
    // By position: xterm's own layer lies over the rows and takes the click
    const box = (await page.locator('.xterm-rows > div').nth(1).boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + box.height / 2, { clickCount: 3 });
    const selection = page.locator('.xterm-selection > div').first();
    await expect(selection).toBeVisible();
    const behind = colorScheme === 'light' ? '#ccd0da' : '#585b70';
    await expect(selection).toHaveCSS(
      'background-color',
      `rgb(${[1, 3, 5].map((i) => parseInt(behind.slice(i, i + 2), 16)).join(', ')})`
    );
    await expect.poll(async () => (await drawnRows(page))[1].color).not.toBe(before);
    expect(contrast((await drawnRows(page))[1].color, behind)).toBeGreaterThanOrEqual(4.5);
  });
}

test('the View menu works by keyboard and fits at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(CONSOLE);
  await expect.poll(async () => (await drawnRows(page)).length).toBeGreaterThan(0);

  const view = page.getByRole('button', { name: 'View' });
  await view.focus();
  await page.keyboard.press('Enter');
  const item = page.getByRole('menuitemcheckbox', { name: OPTION });
  await expect(item).toBeFocused();
  await expect(item).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Space');
  await expect(item).toHaveAttribute('aria-checked', 'true');

  // By test id: the open menu hides the rest of the page from assistive technology
  for (const part of [page.getByTestId('console-view-menu'), page.getByRole('menu')]) {
    const box = (await part.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
  }
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBe(0);

  await page.keyboard.press('Escape');
  await expect(view).toBeFocused();
});
