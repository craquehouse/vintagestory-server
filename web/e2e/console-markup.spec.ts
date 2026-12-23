import type { Page } from '@playwright/test';
import { contrast } from '../src/test/contrast';
import { ANNOUNCED, PLAYER_CHAT, SUBCOMMANDS } from '../src/test/console-markup-samples';
import { pretendServerInstalled, serveConfigKey } from './config-js';
import { drawnConsole, type DrawnText } from './drawn-console';
import { expect, test } from './test';

/**
 * E2E tests: the game's markup shown as styling (Story 35.3).
 *
 * What a reader sees is checked on the text xterm drew: its styles, its contrast, and that a
 * line from a player or a mod adds no element, script or link to the page. The console needs a
 * running game, which the CI stack does not have, so its WebSocket is answered here.
 */

// API key from environment or default from docker-compose.dev.yaml
const API_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const CONSOLE = '/game-server/console';
const OPTION = 'Show markup as styling';

async function openConsole(page: Page, lines: readonly string[]): Promise<void> {
  await serveConfigKey(page, API_KEY);
  await pretendServerInstalled(page);
  await page.routeWebSocket(/\/console\/ws/, (ws) => {
    for (const line of lines) ws.send(line);
  });
  await page.goto(CONSOLE);
}

/** The whole text of the console. A long line goes on in the next row, without a break. */
const consoleText = async (page: Page) =>
  (await drawnConsole(page))
    .flat()
    .map(({ text }) => text)
    .join('')
    .replaceAll('\u00a0', ' ');

/** The drawn pieces that hold this text. */
const drawnAs = async (page: Page, text: string): Promise<DrawnText[]> =>
  (await drawnConsole(page)).flat().filter((piece) => piece.text.includes(text));

/** Colours by how close they are to a theme's background, and some far from both. */
const COLOURS = [
  '#eff1f5', // the light theme's background itself
  'white',
  '#eeeeee',
  'yellow',
  'orange',
  'lime',
  '#808080',
  'red',
  'blue',
  'navy',
  'black',
  '#1e1e2e',
  '#181825', // the dark theme's background itself
];

for (const colorScheme of ['light', 'dark'] as const) {
  test(`markup in any colour is readable (${colorScheme} theme)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme });
    await openConsole(
      page,
      COLOURS.map(
        (color, i) =>
          `<font color="${color}">plain${i}.</font> ` +
          `<strong><i><font color="${color}">styled${i}.</font></i></strong> ` +
          `<a href="x:y"><font color="${color}">link${i}.</font></a>`
      )
    );
    const last = COLOURS.length - 1;
    await expect.poll(async () => (await drawnAs(page, `link${last}.`)).length).toBe(1);

    const measured: string[] = [];
    for (const [i, color] of COLOURS.entries()) {
      for (const kind of ['plain', 'styled', 'link']) {
        const [drawn] = await drawnAs(page, `${kind}${i}.`);
        expect(drawn.background).toBe(colorScheme === 'light' ? '#eff1f5' : '#181825');
        const ratio = contrast(drawn.color, drawn.background);
        expect(ratio, `${kind} ${color} as ${drawn.color}`).toBeGreaterThanOrEqual(4.5);
        expect(drawn).toMatchObject({
          isBold: kind === 'styled',
          isItalic: kind === 'styled',
          isUnderlined: kind === 'link',
        });
        if (kind === 'plain') measured.push(`${color} ${drawn.color} ${ratio.toFixed(2)}`);
      }
    }
    testInfo.annotations.push({ type: 'contrast', description: measured.join(', ') });
  });
}

test('an announcement shows its styles, and its raw text when the option is off', async ({
  page,
}) => {
  await openConsole(page, [ANNOUNCED[2], PLAYER_CHAT[1]]);
  const announcement = 'hello red bold link (https://example.com) x';
  await expect.poll(() => consoleText(page)).toContain(announcement);
  // The game escapes a player's tags, so they show as typed
  expect(await consoleText(page)).toContain('is <strong>this</strong> bold?');
  expect((await drawnAs(page, 'red'))[0]).toMatchObject({ isBold: true, isUnderlined: false });

  await page.getByRole('button', { name: 'View' }).click();
  await page.getByRole('menuitemcheckbox', { name: OPTION }).click();
  await page.keyboard.press('Escape');
  await expect.poll(() => consoleText(page)).toContain('<strong><font color="orange">hello');
  expect(await consoleText(page)).toContain('is &lt;strong&gt;this');

  // The choice is kept, and the settings page has it too
  await page.reload();
  await expect.poll(() => consoleText(page)).toContain('<strong><font color="orange">hello');
  await page.goto('/config');
  const setting = page.getByRole('switch', { name: OPTION });
  await expect(setting).not.toBeChecked();
  await setting.click();
  await page.goto(CONSOLE);
  await expect.poll(() => consoleText(page)).toContain(announcement);
});

test('a hostile line adds nothing to the page, and no link can be clicked', async ({
  page,
  context,
}) => {
  const problems: string[] = [];
  page.on('dialog', (dialog) => {
    problems.push(`dialog ${dialog.message()}`);
    void dialog.dismiss();
  });
  page.on('console', (message) => {
    if (/Content.Security.Policy/i.test(message.text())) problems.push(message.text());
  });
  context.on('page', (opened) => problems.push(`opened ${opened.url()}`));
  await page.setViewportSize({ width: 1280, height: 900 });
  await openConsole(page, [
    '<script>alert(1)</script>',
    '<img src=x onerror="alert(1)">',
    '<a href="javascript:alert(1)">script link</a>',
    '<a href="https://evil.example" onclick="alert(1)">event link</a>',
    '<a href="https://evil.example">web link</a>',
    '\x1b]8;;https://evil.example\x07osc link\x1b]8;;\x07',
    '<a href="https://evil.example/moc.elpmaxe.doog//:sptth">\u202eturned</a>',
    '<strong><font color="red">never closed',
    SUBCOMMANDS[0],
    'last line',
  ]);
  await expect.poll(() => consoleText(page)).toContain('last line');

  const text = await consoleText(page);
  expect(text).toContain('<script>alert(1)</script>');
  expect(text).toContain('<img src=x onerror="alert(1)">');
  expect(text).toContain('script link (javascript:alert(1))');
  expect(text).toContain('<a href="https://evil.example" onclick="alert(1)">event link</a>');
  expect(text).toContain('web link (https://evil.example)');
  expect(text).toContain('␛]8;;https://evil.example␇osc link');
  expect(text).toContain('\ufffdturned (https://evil.example/moc.elpmaxe.doog//:sptth)');

  // No style reaches the next line
  const [last] = await drawnAs(page, 'last line');
  expect(last).toMatchObject({ isBold: false, isUnderlined: false });
  const [plain] = await drawnAs(page, 'Choose a subcommand');
  expect(last.color).toBe(plain.color);

  // Only xterm's own spans, and nothing to follow
  const console_ = page.getByRole('application', { name: 'Server console terminal' });
  expect(await console_.locator('.xterm-rows').locator('*:not(div):not(span)').count()).toBe(0);
  expect(await console_.locator('a, script, img, iframe, svg').count()).toBe(0);
  const url = page.url();
  for (const link of ['script link', 'web link', 'osc link']) {
    // The row, not its span: xterm makes new spans whenever it draws the row again
    const row = console_.locator('.xterm-rows > div', { hasText: link }).first();
    const box = (await row.boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await expect(console_.locator('.xterm-cursor-pointer')).toHaveCount(0);
    for (const modifier of [undefined, 'Control', 'Meta'] as const) {
      if (modifier) await page.keyboard.down(modifier);
      await page.mouse.click(box.x + 20, box.y + box.height / 2);
      if (modifier) await page.keyboard.up(modifier);
    }
  }
  expect(page.url()).toBe(url);
  expect(problems).toEqual([]);
});

test('both options work together in the View menu at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openConsole(page, ['23.12.2026 04:10:35 [Server Warning] a <font color="lime">b</font> c']);
  await expect.poll(() => consoleText(page)).toContain('a b c');
  await page.getByRole('button', { name: 'View' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Colour lines by level' }).click();
  const menu = page.getByRole('menu');
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  await page.keyboard.press('Escape');

  // The markup's colour wins, and the level's comes back after it
  await expect
    .poll(async () => {
      const pieces = (await drawnConsole(page)).flat();
      const colourOf = (text: string) =>
        pieces.find((piece) => piece.text.trim().endsWith(text))?.color;
      const level = colourOf('a');
      return level !== undefined && colourOf('c') === level && colourOf('b') !== level;
    })
    .toBe(true);
});
