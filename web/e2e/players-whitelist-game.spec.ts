import { test, expect } from '@playwright/test';
import { serveConfigKey } from './config-js';

/**
 * E2E tests for changing players on a running game: adding and removing a whitelisted
 * player (Story 27.6, FR368, FR369, FR380), banning and unbanning (Story 27.7, FR376,
 * FR377, FR381; the ban uses the longest reason and duration, Story 27.4 review L2).
 *
 * Needs a running game server that can reach the Vintage Story auth server, and the name
 * of a real player account in E2E_PLAYER_NAME (skipped without it). The player is added
 * and then removed again, so the whitelist ends as it started; a player who was already
 * listed is put back.
 *
 * Requirements:
 * - E2E_PLAYER_NAME=<a player> just test-e2e-web e2e/players-whitelist-game.spec.ts
 */

const ADMIN_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const PLAYER = process.env.E2E_PLAYER_NAME || '';

// @game-server: needs a running game server and a real player name
test(
  'an Admin adds and removes a whitelisted player',
  { tag: '@game-server' },
  async ({ page, request }) => {
    test.skip(PLAYER === '', 'E2E_PLAYER_NAME is not set');
    const headers = { 'X-API-Key': ADMIN_KEY };
    const whitelist = async () =>
      (
        (await (await request.get('/api/v1alpha1/players/whitelist', { headers })).json()) as {
          data: { entries: { name: string }[] };
        }
      ).data.entries.map((e) => e.name.toLowerCase());
    const wasListed = (await whitelist()).includes(PLAYER.toLowerCase());
    if (wasListed) {
      await request.delete(`/api/v1alpha1/players/whitelist/${PLAYER}`, { headers });
    }

    await serveConfigKey(page, ADMIN_KEY);
    await page.goto('/game-server/players');
    await expect(page.getByLabel('Player name')).toBeEnabled({ timeout: 30000 });

    await page.getByLabel('Player name').fill(PLAYER);
    await page.getByTestId('whitelist-add').click();
    const row = page.getByTestId('whitelist-entry').filter({ hasText: new RegExp(PLAYER, 'i') });
    await expect(row).toBeVisible({ timeout: 15000 });
    await expect(page.getByLabel('Player name')).toHaveValue('');

    await row.getByTestId('whitelist-remove').click();
    await page
      .getByTestId('whitelist-remove-confirm')
      .getByRole('button', { name: 'Remove' })
      .click();
    await expect(row).toHaveCount(0, { timeout: 15000 });

    if (wasListed) {
      await request.post('/api/v1alpha1/players/whitelist', { headers, data: { name: PLAYER } });
    }
  }
);

// @game-server: needs a running game server and a real player name
test('an Admin bans and unbans a player', { tag: '@game-server' }, async ({ page, request }) => {
  test.skip(PLAYER === '', 'E2E_PLAYER_NAME is not set');
  const headers = { 'X-API-Key': ADMIN_KEY };
  const bansResponse = await request.get('/api/v1alpha1/players/bans', { headers });
  // Review L3: an error answer fails here, legibly, instead of as a TypeError
  expect(bansResponse.status(), await bansResponse.text()).toBe(200);
  const bans = (await bansResponse.json()) as { data: { entries: { name: string }[] } };
  test.skip(
    bans.data.entries.some((e) => e.name.toLowerCase() === PLAYER.toLowerCase()),
    `${PLAYER} is banned on this stack`
  );
  const reason = `e2e ${'x'.repeat(196)}`;

  await serveConfigKey(page, ADMIN_KEY);
  await page.goto('/game-server/players');
  await expect(page.getByTestId('ban-open')).toBeEnabled({ timeout: 30000 });
  await page.getByTestId('ban-open').click();
  await page.getByTestId('ban-name').fill(PLAYER);
  await page.getByTestId('ban-reason-input').fill(reason);
  await page.getByTestId('ban-days').fill('3650');
  await page.getByTestId('ban-confirm').click();

  const row = page.getByTestId('ban-entry').filter({ hasText: new RegExp(PLAYER, 'i') });
  // Review L4: a reply can take 10 s and the file 3 s more
  await expect(row).toBeVisible({ timeout: 30000 });
  await expect(row.getByTestId('ban-reason')).toHaveText(reason);
  await expect(row.getByTestId('ban-until')).toHaveText(/^Until /);

  await row.getByTestId('ban-unban').click();
  await page.getByTestId('ban-unban-confirm').getByRole('button', { name: 'Unban' }).click();
  await expect(row).toHaveCount(0, { timeout: 15000 });
});
