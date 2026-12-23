import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import type { APIRequestContext, Page } from '@playwright/test';
import { pretendServerInstalled, serveConfigKey } from './config-js';
import { expect, test } from './test';
import { zipOf } from './zip';

/**
 * E2E tests for importing a RiftLauncher modpack into the active world (Story 34.6, FR439,
 * FR440, FR441, FR443, FR444, Epic 34 ADR-5 decisions 3 and 5).
 *
 * - Admin: a blank world of the test's own gets three mod database mods (archives with their
 *   `mods.json` entries, as 34.5's export spec fills one) and a ModConfig file, and becomes
 *   the active world; one mod is then disabled through the API. The pack lists the disabled
 *   mod (to enable), the same version of another (already as listed), a mod the world does
 *   not have and a ModConfig file that differs and one that is new; it leaves out the third
 *   mod (not in the pack) and has a bookmark RiftLauncher drops. The preview shows each group
 *   with its starting choice and the file's changes; the import, with the removal and both
 *   files ticked, enables, deletes and writes them, and copies the overwritten file to the
 *   backup folder first, which `docker exec` reads back.
 *
 *   The mod the world does not have needs the mod database, which this container cannot
 *   reach (scripts/e2e-ci.sh): its lookup fails, so the preview shows it as one that can't be
 *   chosen, as it shows any mod the mod database does not answer for. Downloading a pack's
 *   mod is covered on recorded answers by `modpack-new-world.spec.ts` (@moddb).
 * - Monitor: a file RiftLauncher would refuse says why; a good one is previewed with no
 *   checkbox and no Import button.
 *
 * A switch and an import change what every other spec reads, so the tests are `@worlds`:
 * they run alone, after the untagged tests, one at a time (scripts/e2e-ci.sh). They change the
 * container with `docker exec`, so they run only in the throwaway container of
 * `just test-e2e-ci` (E2E_CONTAINER) and skip on any other stack. After each test, also after
 * a failure, the primary world is active again and the test's worlds are deleted.
 *
 * Requirements:
 * - `just test-e2e-ci`: a container with no game server (a switch needs no stop) and 1 GiB
 *   free for a new world's margin
 * - docker on the PATH; VS_API_KEY_ADMIN, and VS_API_KEY_MONITOR for the Monitor test
 */

const ADMIN_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const MONITOR_KEY = process.env.VS_API_KEY_MONITOR || '';
const HEADERS = { 'X-API-Key': ADMIN_KEY };
const WORLDS_URL = '/api/v1alpha1/worlds';
const MODS_URL = '/api/v1alpha1/mods';
const E2E_PREFIX = 'E2E import ';
// VS_DATA_DIR=/data in scripts/e2e-ci.sh: a world's data is /data/worlds/<id>, its manager
// state /data/vsmanager/worlds/<id>
const worldDataDir = (id: string) => `/data/worlds/${id}`;
const worldStateDir = (id: string) => `/data/vsmanager/worlds/${id}`;

const THROWAWAY_CONTAINER = 'vintagestory-manager-e2e'; // scripts/e2e-ci.sh CONTAINER, pinned by test-e2e-ci.sh
const NOT_THROWAWAY =
  'changes the active world and writes its files with docker exec, so it runs only in the ' +
  `throwaway container of just test-e2e-ci (E2E_CONTAINER=${THROWAWAY_CONTAINER})`;

const OLD_SETTINGS = '{\n  "Enabled": false,\n  "Greeting": "hello"\n}\n';
const NEW_SETTINGS = '{\n  "Enabled": true,\n  "Greeting": "hello"\n}\n';
const ADDED_SETTINGS = '{ "Added": true }\n';

interface ApiWorld {
  id: string;
  name: string;
  state: 'creating' | 'ready' | 'failed';
}

interface ApiWorlds {
  active: string;
  primary: string;
  worlds: ApiWorld[];
}

/** The world a test made, and what it put in it and in the pack. */
interface Seeded {
  id: string;
  /** Disabled in the world; the pack lists it */
  off: string;
  /** Enabled, at the pack's version */
  kept: string;
  /** Enabled; the pack does not list it */
  gone: string;
  /** Only in the pack; the mod database cannot be asked about it here */
  unknown: string;
  /** ModConfig keys: one on disk that differs from the pack's, one only in the pack */
  changedKey: string;
  addedKey: string;
}

async function readWorlds(request: APIRequestContext): Promise<ApiWorlds> {
  const response = await request.get(WORLDS_URL, { headers: HEADERS });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { data: ApiWorlds }).data;
}

/** Run a command in the throwaway container, as its user (vsmanager); answers its output. */
function inContainer(...command: string[]): string {
  return execFileSync('docker', ['exec', THROWAWAY_CONTAINER, ...command], { encoding: 'utf8' });
}

/** Write a file in the container, making its folder; no shell interpolation of the path. */
function writeInContainer(path: string, content: string | Buffer): void {
  execFileSync(
    'docker',
    [
      'exec',
      '-i',
      THROWAWAY_CONTAINER,
      'sh',
      '-c',
      'mkdir -p "$(dirname "$1")" && cat > "$1"',
      'sh',
      path,
    ],
    { input: content }
  );
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * Make a blank world, fill it (see the file's comment), switch to it and disable one mod.
 * The world's id goes into `created` as soon as the API accepts it, so it is deleted
 * afterwards even if it never gets ready.
 */
async function seedWorld(request: APIRequestContext, created: string[]): Promise<Seeded> {
  const hex = randomBytes(4).toString('hex');
  const response = await request.post(WORLDS_URL, {
    headers: HEADERS,
    data: { name: `${E2E_PREFIX}${hex}`, start_from: 'blank' },
  });
  expect(response.status()).toBe(202);
  const id = ((await response.json()) as { data: { world_id: string } }).data.world_id;
  created.push(id);
  await expect
    .poll(async () => (await readWorlds(request)).worlds.find((w) => w.id === id)?.state, {
      timeout: 30_000,
    })
    .toBe('ready');

  const seeded: Seeded = {
    id,
    off: `e2eimport${hex}off`,
    kept: `e2eimport${hex}kept`,
    gone: `e2eimport${hex}gone`,
    unknown: `e2eimport${hex}new`,
    changedKey: `e2eimport${hex}/settings.json`,
    addedKey: `e2eimport${hex}/added.json`,
  };
  const mods: Record<string, unknown> = {};
  const installedAt = new Date().toISOString();
  for (const [index, modid] of [seeded.off, seeded.kept, seeded.gone].entries()) {
    const modinfo = { modid, name: `E2E ${modid}`, version: '1.0.0', side: 'Universal' };
    writeInContainer(
      `${worldDataDir(id)}/Mods/${modid}.zip`,
      zipOf({ 'modinfo.json': JSON.stringify(modinfo) })
    );
    writeInContainer(
      `${worldStateDir(id)}/mods/${modid}/1.0.0/modinfo.json`,
      JSON.stringify(modinfo)
    );
    mods[`${modid}.zip`] = {
      filename: `${modid}.zip`,
      slug: modid,
      version: '1.0.0',
      enabled: true,
      installed_at: installedAt,
      asset_id: 900 + index,
      source: 'moddb',
      source_url: null,
    };
  }
  writeInContainer(`${worldStateDir(id)}/mods.json`, JSON.stringify(mods, null, 2));
  writeInContainer(`${worldDataDir(id)}/ModConfig/${seeded.changedKey}`, OLD_SETTINGS);

  const activate = await request.post(`${WORLDS_URL}/${id}/activate`, { headers: HEADERS });
  expect(activate.ok(), 'switching to the new world').toBe(true);
  const disable = await request.post(`${MODS_URL}/${seeded.off}/disable`, { headers: HEADERS });
  expect(disable.ok(), `disabling ${seeded.off}`).toBe(true);
  return seeded;
}

/** The pack the Admin test imports (see the file's comment). */
function packFor(seeded: Seeded): Record<string, unknown> {
  return {
    name: 'E2E pack',
    gameVersion: '1.22.7',
    servers: [
      { id: 'home', name: 'E2E home', host: 'play.e2e.example', port: 42420, lastLaunched: -1 },
      // A port RiftLauncher refuses: the row is dropped and reported
      { id: 'bad', name: 'E2E bad', host: 'bad.e2e.example', port: 70000, lastLaunched: -1 },
    ],
    mods: [
      { modid: seeded.off, version: '1.0.0' },
      { modid: seeded.kept, version: '1.0.0' },
      { modid: seeded.unknown, version: '1.0.0' },
    ],
    settings: {
      [seeded.changedKey]: { sha256: sha256(NEW_SETTINGS), text: NEW_SETTINGS },
      [seeded.addedKey]: { sha256: sha256(ADDED_SETTINGS), text: ADDED_SETTINGS },
    },
  };
}

const packFile = (pack: unknown, name = 'e2e-pack.json') => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(pack, undefined, 2)),
});

async function openImport(page: Page, apiKey: string) {
  await serveConfigKey(page, apiKey);
  await pretendServerInstalled(page);
  await page.goto('/game-server/mods/installed');
  await expect(page.getByTestId('installed-tab-content')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('mods-import-modpack').click();
  const dialog = page.getByTestId('modpack-import-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

// @worlds: switches the active world and imports into it, which every other spec reads
test.describe('Import a RiftLauncher modpack (Story 34.6)', { tag: '@worlds' }, () => {
  const worldIds: string[] = [];

  test.afterEach(async ({ request }) => {
    if (process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER) return;
    // Every step runs even when an earlier one fails; the failures are reported together
    const problems: string[] = [];
    const collect = async (step: () => Promise<void>) => {
      try {
        await step();
      } catch (error) {
        problems.push(String(error));
      }
    };
    await collect(async () => {
      const { primary, active } = await readWorlds(request);
      if (active === primary) return;
      const response = await request.post(`${WORLDS_URL}/${primary}/activate`, {
        headers: HEADERS,
      });
      expect(response.ok(), 'making the primary active again').toBe(true);
    });
    for (const id of worldIds.splice(0)) {
      await collect(async () => {
        await expect
          .poll(async () => (await readWorlds(request)).worlds.find((w) => w.id === id)?.state, {
            timeout: 60_000,
          })
          .not.toBe('creating');
        const response = await request.delete(`${WORLDS_URL}/${id}`, {
          headers: HEADERS,
          params: { confirm: id },
        });
        expect([200, 404], `deleting world ${id}`).toContain(response.status());
      });
    }
    expect(problems).toEqual([]);
  });

  test('previews a pack, imports the chosen changes and backs up the file it overwrites', async ({
    page,
    request,
  }) => {
    test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
    test.setTimeout(120_000);
    const seeded = await seedWorld(request, worldIds);

    const dialog = await openImport(page, ADMIN_KEY);
    await expect(dialog.getByRole('heading', { name: 'Import a modpack' })).toBeVisible();
    await dialog.getByLabel('Modpack file').setInputFiles(packFile(packFor(seeded)));
    await expect(dialog.getByTestId('modpack-preview')).toBeVisible({ timeout: 60_000 });

    // The groups and their starting choice (Epic 34 ADR-3 decision 3)
    const toEnable = dialog.getByRole('checkbox', { name: `E2E ${seeded.off} (${seeded.off})` });
    const toRemove = dialog.getByRole('checkbox', { name: `E2E ${seeded.gone} (${seeded.gone})` });
    await expect(dialog.getByTestId('modpack-group-enabled')).toContainText(seeded.off);
    await expect(toEnable).toBeChecked();
    await expect(dialog.getByTestId('modpack-group-removed')).toContainText(seeded.gone);
    await expect(toRemove).not.toBeChecked();
    await expect(dialog.getByTestId('modpack-same')).toContainText(seeded.kept);
    // The mod database cannot be reached from this container: the unknown mod can't be chosen
    const blocked = dialog.getByTestId('modpack-group-blocked');
    await expect(blocked).toContainText(seeded.unknown);
    await expect(blocked.getByRole('checkbox')).toHaveCount(0);
    await expect(dialog.getByTestId('modpack-dropped')).toContainText(
      '1 bookmark dropped, as RiftLauncher drops them'
    );
    await expect(dialog.getByTestId('modpack-group-servers')).toContainText(
      'E2E home play.e2e.example:42420'
    );

    // The settings files start unchosen; the one on disk shows its changes
    const changed = dialog.getByTestId(`modpack-setting-${seeded.changedKey}`);
    const added = dialog.getByTestId(`modpack-setting-${seeded.addedKey}`);
    await expect(changed.getByTestId('modpack-setting-status')).toContainText(
      'Differs from the file on disk'
    );
    await expect(added.getByTestId('modpack-setting-status')).toContainText('New file');
    await expect(dialog.getByRole('checkbox', { name: seeded.changedKey })).not.toBeChecked();
    await changed.getByRole('button', { name: 'Show changes' }).click();
    const diff = changed.getByTestId('modpack-setting-diff');
    await expect(diff).toContainText('Removed: "Enabled": false,');
    await expect(diff).toContainText('Added: "Enabled": true,');

    await toRemove.check();
    await dialog.getByRole('checkbox', { name: seeded.changedKey }).check();
    await dialog.getByRole('checkbox', { name: seeded.addedKey }).check();
    const submit = dialog.getByTestId('modpack-import-submit');
    await expect(submit).toHaveText('Import 4 changes');
    await submit.click();

    const result = dialog.getByTestId('modpack-import-result');
    await expect(result).toBeVisible({ timeout: 60_000 });
    const done = result.getByTestId('modpack-import-done');
    await expect(done).toContainText(`${seeded.off} enabled`);
    await expect(done).toContainText(`${seeded.gone} deleted`);
    await expect(result.getByTestId('modpack-import-settings')).toContainText(
      'Wrote 2 settings files'
    );
    const backup = result.getByTestId('modpack-import-backup');
    await expect(backup).toContainText('ModConfig/.modpack-backup-');
    // No game server in this container: no restart
    await expect(result.getByTestId('modpack-import-restart')).toHaveCount(0);
    // Previewed again after the import: nothing is left to enable
    await expect(dialog.getByTestId('modpack-group-enabled')).toHaveCount(0, { timeout: 30_000 });

    // The files: written, and the overwritten one copied to the backup folder first
    const backupFolder = /ModConfig\/(\.modpack-backup-\S+)\./.exec(
      (await backup.textContent()) ?? ''
    )?.[1];
    expect(backupFolder, 'the backup folder is named').toBeTruthy();
    const modConfig = `${worldDataDir(seeded.id)}/ModConfig`;
    expect(inContainer('cat', `${modConfig}/${seeded.changedKey}`)).toBe(NEW_SETTINGS);
    expect(inContainer('cat', `${modConfig}/${seeded.addedKey}`)).toBe(ADDED_SETTINGS);
    expect(inContainer('cat', `${modConfig}/${backupFolder}/${seeded.changedKey}`)).toBe(
      OLD_SETTINGS
    );

    // The mods: enabled and deleted as chosen, the others as they were
    const list = (await (await request.get(MODS_URL, { headers: HEADERS })).json()) as {
      data: { mods: { slug: string; enabled: boolean }[] };
    };
    const bySlug = new Map(list.data.mods.map((mod) => [mod.slug, mod.enabled]));
    expect(bySlug.get(seeded.off)).toBe(true);
    expect(bySlug.get(seeded.kept)).toBe(true);
    expect(bySlug.has(seeded.gone)).toBe(false);
    expect(bySlug.has(seeded.unknown)).toBe(false);
  });

  test('a Monitor key sees why a file is refused, and previews a pack without importing', async ({
    page,
  }) => {
    test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
    test.skip(!MONITOR_KEY, 'VS_API_KEY_MONITOR is not set');
    test.setTimeout(60_000);
    const dialog = await openImport(page, MONITOR_KEY);
    await expect(dialog.getByRole('heading', { name: 'Preview a modpack' })).toBeVisible();

    // A pack without its game version: RiftLauncher refuses the file
    await dialog
      .getByLabel('Modpack file')
      .setInputFiles(packFile({ name: 'Broken', mods: [] }, 'broken.json'));
    await expect(dialog.getByTestId('modpack-preview-error')).toContainText(
      'RiftLauncher would refuse this file',
      { timeout: 30_000 }
    );

    const modid = `e2eimport${randomBytes(4).toString('hex')}only`;
    await dialog.getByLabel('Modpack file').setInputFiles(
      packFile({
        name: 'E2E monitor pack',
        gameVersion: '1.22.7',
        mods: [{ modid, version: '1.0.0' }],
        settings: { 'e2e-monitor.json': { sha256: sha256('{}'), text: '{}' } },
      })
    );
    await expect(dialog.getByTestId('modpack-preview')).toBeVisible({ timeout: 60_000 });
    await expect(dialog.getByTestId('modpack-preview-error')).toHaveCount(0);
    await expect(dialog.getByTestId('modpack-group-blocked')).toContainText(modid);
    await expect(dialog.getByTestId('modpack-group-settings')).toContainText('e2e-monitor.json');
    await expect(dialog.getByRole('checkbox')).toHaveCount(0);
    await expect(dialog.getByTestId('modpack-import-submit')).toHaveCount(0);
    await expect(dialog.getByTestId('modpack-import-monitor-note')).toHaveText(
      'Only an Admin can import a modpack.'
    );
  });
});
