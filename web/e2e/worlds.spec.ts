import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { serveConfigKey } from './config-js';

/**
 * E2E tests for the worlds in the web UI (Story 31.4, FR412, FR413, Epic 31 ADR-7).
 *
 * - Create and switch: a blank world is created from the Worlds page, switched to, and every
 *   page shows it without a reload (the header's badge and server name); then the primary is
 *   active again and the world is deleted by typing its name.
 * - Phone: 390px wide, no sideways scrolling and 44px buttons.
 * - Monitor: the list, no change control, and no change request.
 * - Reset (Story 32.5, FR419, FR420): a blank world gets a save file in the throwaway
 *   container (`docker exec`), is reset from the Worlds page with a typed seed, keeping the
 *   old save; the save is then in its BackupSaves folder and its config has the seed. No
 *   game server runs, so the World generation section is not offered (no options known).
 *
 * A switch changes the active world, which every other spec reads. So these tests run alone
 * and one after another: tagged `@worlds`, in a Playwright run of their own with one worker,
 * after the untagged tests and in the same throwaway container (scripts/e2e-ci.sh). They run
 * only in that container (E2E_CONTAINER) and skip on any other stack, so they never change a
 * developer's worlds. Every test leaves the primary active and deletes its worlds, also
 * after a failure (afterEach, through the API).
 *
 * Requirements:
 * - `just test-e2e-ci`: a container with no game server, so a switch needs no stop, and
 *   1 GiB free for the new world's margin (a blank world copies only the config)
 * - VS_API_KEY_ADMIN, and VS_API_KEY_MONITOR for the Monitor test
 * - docker on the PATH, for the reset test's save file
 */

const ADMIN_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const MONITOR_KEY = process.env.VS_API_KEY_MONITOR || '';
const HEADERS = { 'X-API-Key': ADMIN_KEY };
const WORLDS_URL = '/api/v1alpha1/worlds';
const E2E_PREFIX = 'E2E world ';
// The fixture's ServerName (web/e2e/fixtures/serverconfig.json, pinned by test-e2e-ci.sh)
const FIXTURE_SERVER_NAME = 'E2E Fixture Server';

const THROWAWAY_CONTAINER = 'vintagestory-manager-e2e'; // scripts/e2e-ci.sh CONTAINER, pinned by test-e2e-ci.sh
const NOT_THROWAWAY =
  'changes the active world and creates worlds, so it runs only in the throwaway container ' +
  `of just test-e2e-ci (E2E_CONTAINER=${THROWAWAY_CONTAINER})`;

interface ApiWorld {
  id: string;
  name: string;
  active: boolean;
  primary: boolean;
  state: 'creating' | 'ready' | 'failed';
}

interface ApiWorlds {
  active: string;
  primary: string;
  worlds: ApiWorld[];
}

async function readWorlds(request: APIRequestContext): Promise<ApiWorlds> {
  const response = await request.get(WORLDS_URL, { headers: HEADERS });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { data: ApiWorlds }).data;
}

/** A name of this attempt only: `E2E world <8 hex>`. */
function e2eName(): string {
  return `${E2E_PREFIX}${randomBytes(4).toString('hex')}`;
}

/** Create a blank world through the API and wait until it is ready. */
async function createReadyWorld(request: APIRequestContext, name: string): Promise<void> {
  const response = await request.post(WORLDS_URL, {
    headers: HEADERS,
    data: { name, start_from: 'blank' },
  });
  expect(response.status()).toBe(202);
  await expect
    .poll(async () => (await readWorlds(request)).worlds.find((w) => w.name === name)?.state, {
      timeout: 30_000,
    })
    .toBe('ready');
}

/** Run a command in the throwaway container, as its user (vsmanager); answers its output. */
function inContainer(...command: string[]): string {
  return execFileSync('docker', ['exec', THROWAWAY_CONTAINER, ...command], { encoding: 'utf8' });
}

/** A world's data folder in the container (`<data>/worlds/<id>`, Epic 31). */
const worldDataDir = (id: string) => `/data/worlds/${id}`;

const badge = (page: Page) => page.getByTestId('world-badge');
const rowOf = (page: Page, name: string) =>
  page.locator('[data-testid^="world-row-"]').filter({
    has: page.getByTestId('world-name').getByText(name, { exact: true }),
  });

// @worlds: switches the active world, which every other spec reads; runs alone, see above
test.describe('Worlds in the web UI', { tag: '@worlds' }, () => {
  test.describe.configure({ mode: 'serial' });

  test.afterEach(async ({ request }) => {
    if (process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER) return;
    // First wait for the worlds being created: while one is, a switch is refused
    // (409 WORLD_SWITCH_BLOCKED, world_creating) and the world cannot be deleted
    await expect
      .poll(
        async () =>
          (await readWorlds(request)).worlds.filter(
            (w) => w.name.startsWith(E2E_PREFIX) && w.state === 'creating'
          ).length,
        { timeout: 60_000 }
      )
      .toBe(0);
    let data = await readWorlds(request);
    if (data.active !== data.primary) {
      const response = await request.post(`${WORLDS_URL}/${data.primary}/activate`, {
        headers: HEADERS,
      });
      expect(response.ok()).toBe(true);
    }
    data = await readWorlds(request);
    for (const world of data.worlds.filter((w) => w.name.startsWith(E2E_PREFIX))) {
      const response = await request.delete(`${WORLDS_URL}/${world.id}`, {
        headers: HEADERS,
        params: { confirm: world.id },
      });
      expect(response.ok()).toBe(true);
    }
  });

  test('creates a world, switches to it and back, and deletes it', async ({ page, request }) => {
    test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
    test.setTimeout(120_000);
    const initial = await readWorlds(request);
    const primary = initial.worlds.find((w) => w.id === initial.primary)!;
    const name = e2eName();

    await serveConfigKey(page, ADMIN_KEY);
    await page.goto('/game-server/worlds');
    await expect(page.getByRole('heading', { name: 'Worlds' })).toBeVisible({ timeout: 30_000 });
    await expect(badge(page)).toHaveAccessibleName(`Active world: ${primary.name}`);
    await expect(badge(page)).not.toContainText('Not primary');

    // New world: Blank, Create
    await page.getByRole('button', { name: 'New world', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill(name);
    await expect(dialog.getByRole('radio', { name: 'Blank' })).toBeChecked();
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(dialog).toBeHidden();

    // "Creating…", or already ready: a blank world can be ready before the first poll
    const row = rowOf(page, name);
    await expect(row).toBeVisible();
    await expect(row.getByTestId('world-state')).toHaveCount(0, { timeout: 30_000 });
    await expect(row.getByTestId('world-source')).toHaveText('Blank');

    // No game server in this container: the plain Switch
    await row.getByRole('button', { name: `Switch to ${name}` }).click();
    await expect(page.getByRole('dialog')).toContainText(`From ${primary.name} to ${name}.`);
    await page.getByTestId('switch-world-confirm').click();
    await expect(page.getByRole('dialog')).toBeHidden();

    // Without a reload: the header shows the new world, and its own ServerName
    await expect(badge(page)).toHaveAccessibleName(`Active world: ${name}, not primary`);
    await expect(badge(page)).toContainText('Not primary');
    await expect(
      page.locator('header').getByTitle(`${FIXTURE_SERVER_NAME} - ${name}`)
    ).toBeVisible();
    await expect(row.getByTestId('world-active')).toBeVisible();

    // Back to the primary, from its row
    await rowOf(page, primary.name)
      .getByRole('button', { name: `Switch to ${primary.name}` })
      .click();
    await page.getByTestId('switch-world-confirm').click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(badge(page)).toHaveAccessibleName(`Active world: ${primary.name}`);
    await expect(
      page.locator('header').getByTitle(FIXTURE_SERVER_NAME, { exact: true })
    ).toBeVisible();

    // Delete, by typing the name
    await row.getByRole('button', { name: `Delete ${name}` }).click();
    const submit = page.getByTestId('delete-world-submit');
    await expect(submit).toBeDisabled();
    await page.getByLabel(`Type ${name} to confirm`).fill(name);
    await submit.click();
    await expect(row).toHaveCount(0);
    expect((await readWorlds(request)).worlds.some((w) => w.name === name)).toBe(false);
  });

  // Story 32.5 (Epic 32 ADR-5 decision 2)
  test('resets a world with a new seed, keeping its old save in BackupSaves', async ({
    page,
    request,
  }) => {
    test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
    test.setTimeout(90_000);
    const name = e2eName();
    await createReadyWorld(request, name);
    const id = (await readWorlds(request)).worlds.find((w) => w.name === name)!.id;
    const data = worldDataDir(id);
    // A save as a game server leaves it (SaveFileLocation is null: Saves/default.vcdbs);
    // the folder goes to sh as an argument, not into the script
    inContainer(
      'sh',
      '-c',
      'mkdir -p "$1/Saves" && echo e2e-save > "$1/Saves/default.vcdbs"',
      'sh',
      data
    );
    const seed = String(100000 + (randomBytes(2).readUInt16BE() % 900000));

    await serveConfigKey(page, ADMIN_KEY);
    await page.goto('/game-server/worlds');
    const row = rowOf(page, name);
    await expect(row).toBeVisible({ timeout: 30_000 });
    await row.getByRole('button', { name: `Reset ${name}` }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toHaveAccessibleName(`Reset ${name}?`);
    await expect(dialog.getByTestId('reset-world-lost')).toContainText('the save');
    await expect(dialog.getByTestId('reset-world-kept')).toContainText('mods and mod settings');
    // No game server here, so the game's world options are not known
    await expect(dialog.getByRole('button', { name: 'World generation' })).toHaveCount(0);
    await expect(
      dialog.getByRole('switch', { name: 'Keep the old save in BackupSaves' })
    ).toBeChecked();
    await dialog.getByRole('radio', { name: 'This seed:' }).check();
    await dialog.getByRole('textbox', { name: 'Seed' }).fill(seed);
    const submit = page.getByTestId('reset-world-submit');
    await expect(submit).toBeDisabled();
    await dialog.getByLabel(`Type ${name} to confirm`).fill(name);
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByText(`World "${name}" was reset. Its old save is in BackupSaves/`)
    ).toBeVisible();

    // The save moved into BackupSaves under the reset name, and the config has the seed
    expect(inContainer('ls', `${data}/Saves`).trim()).toBe('');
    const backup = inContainer('ls', `${data}/BackupSaves`).trim();
    expect(backup).toMatch(/^default-before-reset-\d{8}T\d{6}Z\.vcdbs$/);
    expect(inContainer('cat', `${data}/BackupSaves/${backup}`).trim()).toBe('e2e-save');
    const config = JSON.parse(inContainer('cat', `${data}/serverconfig.json`)) as {
      WorldConfig: { Seed: string | null };
    };
    expect(config.WorldConfig.Seed).toBe(seed);
  });

  test('fits a phone: no sideways scrolling, 44px buttons', async ({ page, request }) => {
    test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
    test.setTimeout(90_000);
    const name = e2eName();
    await createReadyWorld(request, name);

    await page.setViewportSize({ width: 390, height: 844 });
    await serveConfigKey(page, ADMIN_KEY);
    await page.goto('/game-server/worlds');
    await expect(rowOf(page, name)).toBeVisible({ timeout: 30_000 });
    await expect(badge(page)).toBeVisible();

    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(sideways).toBeLessThanOrEqual(0);

    const buttons = [
      page.getByRole('button', { name: 'New world', exact: true }),
      ...(await page.getByTestId('world-rows').getByRole('button').all()),
    ];
    expect(buttons.length).toBeGreaterThan(3);
    for (const button of buttons) {
      if (!(await button.isVisible())) continue;
      const label = (await button.textContent()) ?? '';
      const box = await button.boundingBox();
      expect(box, label).not.toBeNull();
      expect(box!.height, label).toBeGreaterThanOrEqual(44);
    }
    const badgeBox = await badge(page).boundingBox();
    expect(badgeBox!.height).toBeGreaterThanOrEqual(44);
    // The drawn pill lines up with the server status badge beside it; only the tap area
    // around it is 44px (maintainer feedback on 31.4)
    const pillBox = await page.getByTestId('world-badge-pill').boundingBox();
    const statusBox = await page
      .locator('header')
      .getByRole('status', { name: /^Server status/ })
      .boundingBox();
    expect(pillBox).not.toBeNull();
    expect(statusBox).not.toBeNull();
    expect(Math.abs(pillBox!.height - statusBox!.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(pillBox!.y - statusBox!.y)).toBeLessThanOrEqual(1);
  });

  test('shows a Monitor the worlds without any change control or change request', async ({
    page,
    request,
  }) => {
    test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
    test.skip(!MONITOR_KEY, 'needs VS_API_KEY_MONITOR');
    test.setTimeout(90_000);
    const name = e2eName();
    await createReadyWorld(request, name);
    const changes: string[] = [];
    page.on('request', (sent) => {
      if (sent.url().includes(WORLDS_URL) && sent.method() !== 'GET') {
        changes.push(`${sent.method()} ${sent.url()}`);
      }
    });

    await serveConfigKey(page, MONITOR_KEY);
    await page.goto('/game-server/worlds');
    await expect(rowOf(page, name)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('worlds-read-only')).toHaveText(
      'Only an Admin key can create, switch, rename, reset or delete worlds.'
    );
    // Not exact: no button on the page may even contain one of these words (the header's
    // theme button, "Switch to dark theme", is outside it)
    const worldsPage = page.getByTestId('worlds-page');
    for (const label of ['New world', 'Switch', 'Rename', 'Make primary', 'Reset', 'Delete']) {
      await expect(worldsPage.getByRole('button', { name: label }), label).toHaveCount(0);
    }
    await expect(worldsPage.getByRole('button')).toHaveCount(0);
    expect(changes).toEqual([]);
  });
});
