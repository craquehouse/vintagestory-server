import type { Locator, Page } from '@playwright/test';
import { pretendServerInstalled, serveConfigKey } from './config-js';
import { expect, test } from './test';

/**
 * E2E tests for the Players section and the private notes on the Players page (Story 30.3,
 * FR396 to FR398, Epic 30 ADR-5).
 *
 * - A note on a player the game lists nowhere is shown in the Players section, edited with
 *   the keyboard, found by the filter, survives a reload and is removed again. Its text is
 *   shown as typed: no HTML, no sideways scrolling at 320px.
 * - Typed text is not lost by Escape, and the focus returns to the button.
 * - The recorded sessions: last seen, time played, the order and an opened row.
 * - The ban dialog saves its note after the ban, and tries it again without a second ban.
 * - A Monitor key sees the history, no note, and sends no note request.
 *
 * The notes are read and written through the real API. Stubbed, because a stack without a
 * game server has none of it: the players who have joined and their history, and for the
 * ban dialog the running state and the ban's answer.
 *
 * Writes real notes on made-up players, with a UID of their own per test, and removes them
 * afterwards (also after a failure). Residue: an empty notes file in the manager's state.
 *
 * Requirements:
 * - Docker stack on E2E_BASE_URL: `just test-e2e-ci e2e/player-records.spec.ts`
 * - VS_API_KEY_ADMIN, and VS_API_KEY_MONITOR for the Monitor test (skipped without it)
 */

const ADMIN_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const MONITOR_KEY = process.env.VS_API_KEY_MONITOR || '';
const NOTES_URL = '/api/v1alpha1/players/notes';
const HEADERS = { 'X-API-Key': ADMIN_KEY };

const ok = (data: unknown) => ({ json: { status: 'ok', data } });
const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString();

/** A made-up player of this test only, so tests running at once do not meet. */
let player: { uid: string; name: string };

async function putNote(request: import('@playwright/test').APIRequestContext, text: string) {
  const response = await request.put(NOTES_URL, { headers: HEADERS, data: { ...player, text } });
  expect(response.ok()).toBe(true);
}

/** The stored text of this test's player; undefined without a note. */
async function storedNote(request: import('@playwright/test').APIRequestContext) {
  const response = await request.get(NOTES_URL, { headers: HEADERS });
  const body = (await response.json()) as { data: { notes: { uid: string; text: string }[] } };
  return body.data.notes.find((note) => note.uid === player.uid)?.text;
}

async function openPlayers(page: Page, key = ADMIN_KEY) {
  await serveConfigKey(page, key);
  await pretendServerInstalled(page);
  await page.goto('/game-server/players');
  await expect(page.getByTestId('players-recording-since')).toBeVisible({ timeout: 30000 });
}

const rowOf = (page: Page, name: string) =>
  page.getByTestId('player-entry').filter({ hasText: name });

async function expectTouchTarget(locator: Locator, width: number) {
  // Retried: a dialog opens with a zoom, so its controls measure smaller at first
  await expect(async () => {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  }).toPass({ timeout: 10_000 });
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll('main, main *, [role="dialog"]')]
      .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowX) || el.matches('html'))
      .filter((el) => el.scrollWidth > el.clientWidth)
      .map((el) => `${el.tagName}.${el.className}`)
  );
  expect(overflow).toEqual([]);
}

test.beforeEach(({}, testInfo) => {
  const id = `${testInfo.workerIndex}-${Date.now()}`;
  player = { uid: `e2e/${id}+=`, name: `E2E ${id}` };
});

test.afterEach(async ({ request }) => {
  await putNote(request, '');
});

test('a note is shown, edited, found and removed', async ({ page, request }) => {
  await putNote(request, 'first text');
  await openPlayers(page);

  // Listed although no list of the game has the player
  const row = rowOf(page, player.name);
  await expect(row.getByTestId('player-note-text')).toHaveText('first text');
  const button = row.getByRole('button', { name: `Edit note on ${player.name}` });
  await button.focus();
  await page.keyboard.press('Enter');

  const dialog = page.getByTestId('player-note-dialog');
  const field = dialog.getByLabel('Note', { exact: true });
  await expect(field).toBeFocused();
  await expect(dialog).toContainText(
    'Everyone who can open this page with an Admin key can read it.'
  );
  const text = '<img src=x onerror=alert(1)> **bold**\n\n  needle 🙂';
  await field.fill(text);

  // Escape asks first, and what was typed stays
  await page.keyboard.press('Escape');
  const discard = page.getByTestId('player-note-discard');
  await expect(discard).toBeVisible();
  await discard.getByRole('button', { name: 'Keep writing' }).click();
  await expect(discard).toHaveCount(0);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(text);

  await dialog.getByRole('button', { name: 'Save note' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();
  expect(await storedNote(request)).toBe(text);

  await page.reload();
  const shown = row.getByTestId('player-note-text');
  await expect(shown).toBeVisible({ timeout: 30000 });
  expect(await shown.evaluate((el) => el.textContent)).toBe(text);
  await expect(shown.locator('*')).toHaveCount(0);

  await button.click();
  await field.fill('');
  await dialog.getByRole('button', { name: 'Remove note' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(row).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Players' })).toBeFocused();
  expect(await storedNote(request)).toBeUndefined();
});

test('a long note fits a phone, with 44px controls', async ({ page, request }) => {
  const width = 320;
  await page.setViewportSize({ width, height: 700 });
  await putNote(request, 'W'.repeat(1000) + '\nhttps://example.test/' + 'a'.repeat(300));
  // A second player, so the filter and the sort control are shown
  await page.route('**/api/v1alpha1/players', (route) =>
    route.fulfill(
      ok({
        players: [
          {
            uid: 'e2e-known',
            name: 'XXXXXXXXXXXXXXXX',
            last_joined: '11/19/2026 17:32',
            online: true,
            whitelisted: true,
            banned: true,
          },
        ],
      })
    )
  );
  await openPlayers(page);

  const row = rowOf(page, player.name);
  await expect(row.getByTestId('player-note-text')).toBeVisible();
  await expect(rowOf(page, 'XXXXXXXXXXXXXXXX')).toBeVisible();
  await row.getByTestId('player-toggle').click();
  await expectNoSidewaysScroll(page);
  for (const control of [
    row.getByTestId('player-toggle'),
    row.getByTestId('player-note-edit'),
    page.getByTestId('players-filter'),
    page.getByTestId('players-sort-column'),
    page.getByTestId('players-sort-direction'),
  ]) {
    await expectTouchTarget(control, width);
  }

  await row.getByTestId('player-note-edit').click();
  const dialog = page.getByTestId('player-note-dialog');
  await expect(dialog.getByTestId('player-note-changed')).toBeVisible();
  await expectNoSidewaysScroll(page);
  await expectTouchTarget(dialog.getByRole('button', { name: 'Cancel' }), width);
  await expectTouchTarget(dialog.getByTestId('player-note-save'), width);
});

test('the Players section shows, sorts and opens the recorded sessions', async ({
  page,
  request,
}) => {
  await putNote(request, 'my cousin');
  const joined = hoursAgo(50);
  const entry = (uid: string, name: string, hours: number, totalSeconds: number) => ({
    uid,
    name,
    online: false,
    online_since: null,
    first_seen: hoursAgo(500),
    last_seen: hoursAgo(hours),
    session_count: 1,
    total_seconds: totalSeconds,
    sessions: [{ joined_at: joined, left_at: hoursAgo(hours) }],
  });
  await page.route('**/api/v1alpha1/players/history', (route) =>
    route.fulfill(
      ok({
        recording_since: hoursAgo(500),
        players: [
          entry('e2e-a', 'Fernhollow', 49, 3600),
          entry(player.uid, player.name, 48, 7200),
          { ...entry('e2e-b', 'Mossbeard', 0, 60), uid: null },
        ],
      })
    )
  );
  await openPlayers(page);

  // Other tests' notes can be listed too, so only these three are compared
  const order = async () =>
    (await page.getByTestId('player-toggle').allTextContents())
      .map((text) => [player.name, 'Fernhollow', 'Mossbeard'].find((name) => text.includes(name)))
      .filter(Boolean);
  expect(await order()).toEqual(['Mossbeard', player.name, 'Fernhollow']);
  await expect(rowOf(page, player.name).getByTestId('player-last-seen')).toHaveText(
    'Last seen 2 days ago'
  );

  await page.getByRole('combobox', { name: 'Sort by' }).click();
  await page.getByRole('option', { name: 'Time played' }).click();
  expect(await order()).toEqual([player.name, 'Fernhollow', 'Mossbeard']);
  await page.getByTestId('players-sort-direction').click();
  expect(await order()).toEqual(['Mossbeard', 'Fernhollow', player.name]);

  const toggle = rowOf(page, 'Fernhollow').getByTestId('player-toggle');
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(rowOf(page, 'Fernhollow').getByTestId('player-session')).toContainText('1h');
  const start = rowOf(page, 'Fernhollow').getByTestId('player-session').locator('time');
  expect(await start.textContent()).toBe(
    await page.evaluate((iso) => new Date(iso).toLocaleString(), joined)
  );

  await page.getByLabel('Filter players by name or note').fill('COUSIN');
  expect(await order()).toEqual([player.name]);
});

test('the ban dialog saves its note after the ban, without banning twice', async ({
  page,
  request,
}) => {
  // Registered after `pretendServerInstalled`, so it answers first
  await openPlayers(page);
  await page.route('**/api/v1alpha1/server/status', (route) =>
    route.fulfill(ok({ state: 'running', version: '1.22.7', uptime_seconds: 60 }))
  );
  let bans = 0;
  await page.route('**/api/v1alpha1/players/bans', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    bans += 1;
    const entry = { ...player, until: null, reason: null, expired: false };
    return route.fulfill(ok({ name: player.name, changed: true, entry }));
  });
  let refuse = true;
  await page.route(`**${NOTES_URL}`, (route) => {
    if (route.request().method() !== 'PUT' || !refuse) return route.fallback();
    refuse = false;
    return route.fulfill({
      status: 500,
      json: { detail: { code: 'PLAYER_RECORDS_WRITE_FAILED', message: 'not saved' } },
    });
  });
  await page.reload();

  await page.getByTestId('ban-open').click({ timeout: 30000 });
  const dialog = page.getByTestId('ban-dialog');
  await dialog.getByLabel('Player name').fill('Somebody');
  await dialog.getByLabel('Private note').fill('why they were banned');
  await dialog.getByTestId('ban-confirm').click();

  await expect(dialog.getByRole('alert')).toContainText(
    `${player.name} is banned, but the private note is not saved`
  );
  await expect(dialog.getByLabel('Private note')).toHaveValue('why they were banned');
  const retry = dialog.getByRole('button', { name: 'Try the note again' });
  await expect(retry).toBeFocused();
  await retry.click();

  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('ban-open')).toBeFocused();
  expect(await storedNote(request)).toBe('why they were banned');
  expect(bans).toBe(1);
});

test('a Monitor key sees the history and never asks for a note', async ({ page, request }) => {
  test.skip(!MONITOR_KEY, 'needs VS_API_KEY_MONITOR');
  await putNote(request, 'not for everyone');
  const asked: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().includes(NOTES_URL)) asked.push(sent.method());
  });

  await openPlayers(page, MONITOR_KEY);
  await expect(page.getByTestId('whitelist-read-only')).toBeVisible();
  await expect(page.getByTestId('bans-empty')).toBeVisible();

  await expect(page.getByText('not for everyone')).toHaveCount(0);
  await expect(page.getByTestId('player-note-edit')).toHaveCount(0);
  expect(asked).toEqual([]);
});
