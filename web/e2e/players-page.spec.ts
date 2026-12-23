import { test, expect } from '@playwright/test';
import { pretendServerInstalled, serveConfigKey } from './config-js';

/**
 * E2E tests for the Players page (Stories 27.6 and 27.7, FR380 to FR382, Epic 27 ADR-9).
 *
 * On a stack without a running game server (the CI stack): the page is reached from the
 * Game Server navigation, shows the whitelist mode with its meaning and the whitelist
 * (empty without the game's file), and disables adding with "Changes need the server to be
 * running." A Monitor key (stubbed role) sees no change control. At phone width the add
 * controls keep a 44px touch target.
 *
 * Reads only: changes no setting and never starts or stops the game server. Adding and
 * removing on a running game are in `players-whitelist-game.spec.ts` (@game-server).
 *
 * Requirements:
 * - Docker stack on E2E_BASE_URL with a serverconfig.json (the page is shown as installed
 *   by `pretendServerInstalled`): `just test-e2e-ci`
 */

const ADMIN_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const PHONE = { width: 390, height: 844 };

async function serverIsRunning(request: import('@playwright/test').APIRequestContext) {
  const status = await request.get('/api/v1alpha1/server/status', {
    headers: { 'X-API-Key': ADMIN_KEY },
  });
  return ((await status.json()) as { data: { state: string } }).data.state === 'running';
}

test.beforeEach(async ({ page, request }) => {
  test.skip(await serverIsRunning(request), 'needs a stack whose game server is not running');
  await serveConfigKey(page, ADMIN_KEY);
  await pretendServerInstalled(page);
});

test('the Players page is in the Game Server navigation', async ({ page }) => {
  await page.goto('/game-server/settings');
  // In the navigation: the settings link to the "Players page" too, once they have loaded
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await navigation.getByRole('link', { name: 'Players', exact: true }).click();

  await expect(page).toHaveURL(/\/game-server\/players$/);
  await expect(page.getByRole('heading', { name: 'Players' })).toBeVisible();
});

test('the mode, the whitelist and the stopped-server note', async ({ page }) => {
  await page.goto('/game-server/players');

  await expect(page.getByLabel('Whitelist Mode')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('setting-state-WhitelistMode')).not.toBeEmpty();
  await expect(page.getByTestId('whitelist-empty')).toHaveText('No players are whitelisted.');
  await expect(page.getByLabel('Player name')).toBeDisabled();
  await expect(page.getByTestId('whitelist-add')).toBeDisabled();
  await expect(page.getByTestId('whitelist-needs-running')).toContainText(
    'Changes need the server to be running.'
  );
  // The mode can still be changed: it is written to serverconfig.json
  await expect(page.getByLabel('Whitelist Mode')).toBeEnabled();
  // Story 27.7: the bans, read the same way
  await expect(page.getByTestId('bans-empty')).toHaveText('No players are banned.');
  await expect(page.getByTestId('ban-open')).toBeDisabled();
  await expect(page.getByTestId('bans-needs-running')).toContainText(
    'Changes need the server to be running.'
  );
});

test('a Monitor key (stubbed role) sees no change control', async ({ page }) => {
  await page.route('**/api/v1alpha1/auth/me', (route) =>
    route.fulfill({ json: { status: 'ok', data: { role: 'monitor' } } })
  );
  await page.goto('/game-server/players');

  await expect(page.getByTestId('whitelist-empty')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('whitelist-add-form')).toHaveCount(0);
  await expect(page.getByTestId('bans-empty')).toBeVisible();
  await expect(page.getByTestId('ban-open')).toHaveCount(0);
  await expect(page.getByLabel('Whitelist Mode')).toBeDisabled();
});

test('the add controls keep a 44px touch target at phone width', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto('/game-server/players');

  for (const testId of [
    'whitelist-add-input',
    'whitelist-add',
    'setting-choice-WhitelistMode',
    'ban-open',
  ]) {
    const box = await page.getByTestId(testId).boundingBox();
    expect(box, testId).not.toBeNull();
    expect(box!.height, testId).toBeGreaterThanOrEqual(44);
    expect(box!.x + box!.width, testId).toBeLessThanOrEqual(PHONE.width);
  }
});
