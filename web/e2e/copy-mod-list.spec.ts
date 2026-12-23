import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { APIRequestContext, Locator, Page } from '@playwright/test';
import { pretendServerInstalled, serveConfigKey } from './config-js';
import { expect, test } from './test';
import { zipOf } from './zip';

/**
 * E2E tests for copying a mod list from another world onto the active world (Story 32.6,
 * FR421, FR422, Epic 32 ADR-5 decisions 3 and 6).
 *
 * - Admin: a blank world gets a mod of its own (written into its Mods folder with
 *   `docker exec`, as a hand-made test world would have it); "Copy from world…" shows it
 *   as added, and copying only it puts it on the Installed tab. At 390px with a widened
 *   font the dialog does not scroll sideways.
 * - Monitor: the comparison, with no checkbox and no Copy button.
 *
 * Untagged: the tests never switch the active world, and other untagged specs already
 * install into it in parallel. So the Admin test copies only its own mod: the mods other
 * specs add or remove meanwhile are never copied or removed. Another spec's change between
 * the comparison and the copy answers MODS_CHANGED, which the dialog shows and compares
 * again; the test waits for that comparison, then chooses again (up to three attempts).
 *
 * One world can be created at a time, so the two run one after the other (serial). They
 * create worlds and plant files, so they run only in the throwaway container of
 * `just test-e2e-ci` (E2E_CONTAINER) and skip on any other stack. Afterwards, also after a
 * failure, they remove their mod from the active world and delete their worlds.
 *
 * Requirements:
 * - `just test-e2e-ci`: 1 GiB free for each new world's margin (a blank world copies only
 *   the config)
 * - VS_API_KEY_ADMIN, and VS_API_KEY_MONITOR for the Monitor test
 */

const ADMIN_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const MONITOR_KEY = process.env.VS_API_KEY_MONITOR || '';
const HEADERS = { 'X-API-Key': ADMIN_KEY };
const WORLDS_URL = '/api/v1alpha1/worlds';
const MODS_URL = '/api/v1alpha1/mods';
const E2E_PREFIX = 'E2E copy ';
const WORLDS_DATA = '/data/worlds'; // VS_DATA_DIR=/data in scripts/e2e-ci.sh; a world's data folder is worlds/<id>

const THROWAWAY_CONTAINER = 'vintagestory-manager-e2e'; // scripts/e2e-ci.sh CONTAINER
const NOT_THROWAWAY =
  'creates worlds and writes a mod into one with docker exec, so it runs only in the ' +
  `throwaway container of just test-e2e-ci (E2E_CONTAINER=${THROWAWAY_CONTAINER})`;

interface ApiWorld {
  id: string;
  name: string;
  state: 'creating' | 'ready' | 'failed';
}

async function readWorlds(request: APIRequestContext): Promise<ApiWorld[]> {
  const response = await request.get(WORLDS_URL, { headers: HEADERS });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { data: { worlds: ApiWorld[] } }).data.worlds;
}

const hex = () => randomBytes(4).toString('hex');

/**
 * Create a blank world through the API, wait until it is ready, and give its id. The id goes
 * into `created` as soon as the API accepts the creation, so a creation that never gets
 * ready is still deleted afterwards.
 */
async function createReadyWorld(
  request: APIRequestContext,
  created: string[]
): Promise<{ id: string; name: string }> {
  const name = `${E2E_PREFIX}${hex()}`;
  const response = await request.post(WORLDS_URL, {
    headers: HEADERS,
    data: { name, start_from: 'blank' },
  });
  expect(response.status()).toBe(202);
  const id = ((await response.json()) as { data: { world_id: string } }).data.world_id;
  created.push(id);
  await expect
    .poll(async () => (await readWorlds(request)).find((w) => w.id === id)?.state, {
      timeout: 30_000,
    })
    .toBe('ready');
  return { id, name };
}

/** Write a mod archive into a world's Mods folder, as a hand-made test world has it. */
function plantMod(worldId: string, modid: string): void {
  const archive = zipOf({
    'modinfo.json': JSON.stringify({ modid, name: `E2E ${modid}`, version: '1.0.0' }),
  });
  // An argument array, no shell interpolation: the paths are arguments of `sh -c`
  execFileSync(
    'docker',
    [
      'exec',
      '-i',
      THROWAWAY_CONTAINER,
      'sh',
      '-c',
      'mkdir -p "$1" && cat > "$1/$2"',
      'sh',
      `${WORLDS_DATA}/${worldId}/Mods`,
      `${modid}.zip`,
    ],
    { input: archive }
  );
}

/** Remove a mod from the active world; 404 when it was never copied. Waits out MODS_BUSY. */
async function removeMod(request: APIRequestContext, modid: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const response = await request.delete(`${MODS_URL}/${modid}`, { headers: HEADERS });
    if (response.status() === 409 && attempt < 10) {
      const body = (await response.json()) as { detail?: { code?: string } };
      if (body.detail?.code === 'MODS_BUSY') {
        // Another spec's mod operation is running
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        continue;
      }
    }
    expect([200, 404], `removing ${modid}`).toContain(response.status());
    return;
  }
}

/** Delete a world once it is no longer being created; 404 when it is already gone. */
async function deleteWorld(request: APIRequestContext, id: string): Promise<void> {
  await expect
    .poll(async () => (await readWorlds(request)).find((w) => w.id === id)?.state, {
      timeout: 60_000,
    })
    .not.toBe('creating');
  const response = await request.delete(`${WORLDS_URL}/${id}`, {
    headers: HEADERS,
    params: { confirm: id },
  });
  expect([200, 404], `deleting world ${id}`).toContain(response.status());
}

async function openCompare(page: Page, worldId: string): Promise<Locator> {
  await page.goto('/game-server/mods/installed');
  await expect(page.getByTestId('installed-tab-content')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('mods-copy-from-world').click();
  const dialog = page.getByTestId('copy-mods-dialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('combobox', { name: 'World' }).click();
  await page.getByTestId(`copy-mods-world-${worldId}`).click();
  return dialog;
}

test.describe('Copy a mod list from another world (Story 32.6)', () => {
  // One world is created at a time (409 while another creation runs), so one test at a time
  test.describe.configure({ mode: 'serial' });
  const worldIds: string[] = [];
  const modids: string[] = [];

  test.afterEach(async ({ request }) => {
    if (process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER) return;
    // Every step runs even when an earlier one fails; the failures are reported together
    const problems: string[] = [];
    const collect = async (step: Promise<void>) => {
      try {
        await step;
      } catch (error) {
        problems.push(String(error));
      }
    };
    for (const modid of modids.splice(0)) await collect(removeMod(request, modid));
    for (const id of worldIds.splice(0)) await collect(deleteWorld(request, id));
    expect(problems).toEqual([]);
  });

  test('copies a chosen mod onto the active world, and fits a phone with a wide font', async ({
    page,
    request,
  }) => {
    test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
    test.setTimeout(120_000);
    const world = await createReadyWorld(request, worldIds);
    const modid = `e2ecopy${hex()}`;
    modids.push(modid);
    plantMod(world.id, modid);

    // A phone, and wider text than the default font (VSS-wshu's concern)
    await page.setViewportSize({ width: 390, height: 844 });
    await serveConfigKey(page, ADMIN_KEY);
    await pretendServerInstalled(page);
    const dialog = await openCompare(page, world.id);
    await page.addStyleTag({ content: 'body { letter-spacing: 0.12em; }' });

    const ours = dialog.getByRole('checkbox', { name: `E2E ${modid} (${modid})` });
    const submit = dialog.getByTestId('copy-mods-submit');
    for (let attempt = 1; ; attempt++) {
      // A comparison that has arrived: none loading, so the checkboxes are the latest answer's
      await expect(dialog.getByTestId('copy-mods-loading')).toHaveCount(0, { timeout: 30_000 });
      await expect(dialog.getByTestId(`mod-difference-${modid}`)).toBeVisible({
        timeout: 30_000,
      });
      await expect(dialog.getByTestId('copy-mods-group-added')).toContainText(
        `Only in ${world.name}`
      );
      await expect(ours).toBeChecked();
      await expect(dialog.getByTestId('copy-mods-config')).not.toBeChecked();

      // No sideways scrolling in the dialog or the page
      const overflow = await dialog.evaluate((element) => ({
        dialog: element.scrollWidth - element.clientWidth,
        page: document.documentElement.scrollWidth - window.innerWidth,
      }));
      expect(overflow.dialog).toBeLessThanOrEqual(0);
      expect(overflow.page).toBeLessThanOrEqual(0);

      // Only our mod: the differences other specs cause are left alone
      for (const box of await dialog.getByRole('checkbox').all()) {
        if (await box.isEnabled()) await box.uncheck();
      }
      await ours.check();
      // The dialog compares again once the copy settles, whatever its answer; wait for that
      // answer before choosing again, or a late answer would check every difference again
      const comparedAgain = page.waitForResponse(
        (response) =>
          response.url().includes(`${MODS_URL}/compare`) && response.request().method() === 'GET',
        { timeout: 60_000 }
      );
      // Right before the click: only our mod is sent
      await expect(submit).toHaveText('Copy 1 change');
      await expect(submit).toBeEnabled();
      await submit.click();

      const outcome = dialog
        .getByTestId('copy-mods-result')
        .or(dialog.getByTestId('copy-mods-changed'))
        .or(dialog.getByTestId('copy-mods-failed'))
        .or(dialog.getByTestId('copy-mods-copy-error'));
      await expect(outcome).toBeVisible({ timeout: 30_000 });
      await comparedAgain;
      await expect(dialog.getByTestId('copy-mods-loading')).toHaveCount(0, { timeout: 30_000 });
      if (await dialog.getByTestId('copy-mods-changed').isVisible()) {
        // Another spec changed the active world's mods meanwhile; it compared again. The one
        // that does, add-mod-from-file-or-link.spec.ts, changes them three times
        expect(attempt, 'MODS_CHANGED on every attempt').toBeLessThan(5);
        continue;
      }
      break;
    }

    const result = dialog.getByTestId('copy-mods-result');
    await expect(result).toContainText('Copied 1 change.');
    await expect(result.getByTestId('copy-mods-copied')).toHaveText(`${modid} added`);
    // No game server in this container: no restart
    await expect(result.getByTestId('copy-mods-restart')).toHaveCount(0);
    // Compared again after the copy: the mod no longer differs
    await expect(dialog.getByTestId(`mod-difference-${modid}`)).toHaveCount(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId('installed-tab-content')).toContainText(`E2E ${modid}`);
    // The API lists it on the active world, enabled as in the other world
    const mods = (await (await request.get(MODS_URL, { headers: HEADERS })).json()) as {
      data: { mods: { slug: string; enabled: boolean }[] };
    };
    expect(mods.data.mods.find((m) => m.slug === modid)).toMatchObject({ enabled: true });
  });

  test('a Monitor sees the comparison and cannot copy', async ({ page, request }) => {
    test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
    test.skip(!MONITOR_KEY, 'VS_API_KEY_MONITOR is not set');
    test.setTimeout(90_000);
    const world = await createReadyWorld(request, worldIds);
    const modid = `e2ecopy${hex()}`;
    plantMod(world.id, modid);

    await serveConfigKey(page, MONITOR_KEY);
    await pretendServerInstalled(page);
    await page.goto('/game-server/mods/installed');
    await expect(page.getByTestId('mods-copy-from-world')).toHaveText('Compare with world…', {
      timeout: 30_000,
    });
    const copies: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('/mods/copy-from')) copies.push(r.url());
    });
    const dialog = await openCompare(page, world.id);

    await expect(
      dialog.getByRole('heading', { name: 'Compare mods with another world' })
    ).toBeVisible();
    await expect(dialog.getByTestId(`mod-difference-${modid}`)).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByRole('checkbox')).toHaveCount(0);
    await expect(dialog.getByTestId('copy-mods-submit')).toHaveCount(0);
    await expect(dialog.getByTestId('copy-mods-monitor-note')).toHaveText(
      'Only an Admin can copy mods.'
    );
    expect(copies).toEqual([]);
  });
});
