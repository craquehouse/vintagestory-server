import { createHash, randomBytes } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { pretendServerInstalled, serveConfigKey, serveModImagePlaceholders } from './config-js';
import { expect, test } from './test';

/**
 * E2E test for a new world from a RiftLauncher modpack (Story 34.6, FR442, Epic 34 ADR-5
 * decision 4, on Story 34.4's API).
 *
 * New world → "From a modpack…": the pack lists Carry On 1.14.3 and a ModConfig file. The
 * preview against an empty world offers the mod to add (checked) and the file as new
 * (unchecked); with the file ticked, a seed and a height, Create makes the world in the
 * background. Once it is ready, the Worlds page says "From modpack <name>", and comparing
 * the active world with it (`GET /mods/compare`) shows Carry On 1.14.3 installed there and
 * a ModConfig folder, so the download, the install and the file all happened.
 *
 * `@moddb`: the preview looks Carry On up and the creation downloads release 113014. In CI
 * both are answered by the second pass's replay (web/e2e/fixtures/moddb): the lookup is the
 * recorded `/api/mod/carryon`, the download a small archive made for the tests (trim `made`
 * in the manifest), not the real mod. It creates a world, so it runs only in that replay run
 * (E2E_MODDB_REPLAY=1) and skips on a developer's stack. Afterwards, also after a failure,
 * it deletes its world; it never switches the active world, so it runs with the other
 * `@moddb` tests.
 *
 * Requirements:
 * - `just test-e2e-ci` (the second pass): 1 GiB free for the new world's margin
 * - VS_API_KEY_ADMIN
 */

const ADMIN_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const HEADERS = { 'X-API-Key': ADMIN_KEY };
const WORLDS_URL = '/api/v1alpha1/worlds';
const COMPARE_URL = '/api/v1alpha1/mods/compare';
const NOT_REPLAY =
  'creates a world, so it runs only in the replay run of just test-e2e-ci (E2E_MODDB_REPLAY=1)';
const SETTINGS_KEY = 'e2epack/settings.json';
const SETTINGS_TEXT = '{ "FromThePack": true }\n';

interface ApiWorld {
  id: string;
  name: string;
  state: 'creating' | 'ready' | 'failed';
  error: string | null;
  error_message: string | null;
  missing_dependencies: unknown[] | null;
}

async function findWorld(request: APIRequestContext, name: string): Promise<ApiWorld | undefined> {
  const response = await request.get(WORLDS_URL, { headers: HEADERS });
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { data: { worlds: ApiWorld[] } };
  return body.data.worlds.find((w) => w.name === name);
}

// @moddb: looks Carry On up and downloads its release (recorded and made answers in CI)
test.describe('A new world from a RiftLauncher modpack (Story 34.6)', { tag: '@moddb' }, () => {
  const names: string[] = [];

  test.afterEach(async ({ request }) => {
    if (process.env.E2E_MODDB_REPLAY !== '1') return;
    for (const name of names.splice(0)) {
      await expect
        .poll(async () => (await findWorld(request, name))?.state, { timeout: 60_000 })
        .not.toBe('creating');
      const world = await findWorld(request, name);
      if (!world) continue;
      const response = await request.delete(`${WORLDS_URL}/${world.id}`, {
        headers: HEADERS,
        params: { confirm: world.id },
      });
      expect([200, 404], `deleting world ${world.id}`).toContain(response.status());
    }
  });

  test('creates a world with the chosen mods and settings file of a pack', async ({
    page,
    request,
  }) => {
    test.skip(process.env.E2E_MODDB_REPLAY !== '1', NOT_REPLAY);
    test.setTimeout(120_000);
    const hex = randomBytes(4).toString('hex');
    const worldName = `E2E modpack ${hex}`;
    const packName = `E2E pack ${hex}`;
    const pack = {
      name: packName,
      gameVersion: '1.22.7',
      mods: [{ modid: 'carryon', version: '1.14.3' }],
      settings: {
        [SETTINGS_KEY]: {
          sha256: createHash('sha256').update(SETTINGS_TEXT, 'utf8').digest('hex'),
          text: SETTINGS_TEXT,
        },
      },
    };

    await serveConfigKey(page, ADMIN_KEY);
    await pretendServerInstalled(page);
    await serveModImagePlaceholders(page);
    await page.goto('/game-server/worlds');
    await page.getByTestId('world-new').click();
    const dialog = page.getByTestId('new-world-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Name').fill(worldName);
    await dialog.getByRole('radio', { name: 'From a modpack…' }).check();
    await dialog.getByLabel('Modpack file').setInputFiles({
      name: 'e2e-pack.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(pack)),
    });

    const preview = dialog.getByTestId('modpack-preview');
    await expect(preview).toBeVisible({ timeout: 60_000 });
    const carryOn = dialog.getByRole('checkbox', { name: /\(carryon\)$/ });
    await expect(preview.getByTestId('modpack-group-added')).toContainText('Install 1.14.3');
    await expect(carryOn).toBeChecked();
    const settings = dialog.getByRole('checkbox', { name: SETTINGS_KEY });
    await expect(settings).not.toBeChecked();
    await settings.check();
    await dialog.getByLabel('Seed').fill('42');
    // No game here: World generation offers the height only
    await dialog.getByRole('button', { name: 'World generation' }).click();
    const height = dialog.getByRole('spinbutton', { name: 'World height' });
    await height.fill('384');

    const created = page.waitForResponse(
      (response) => response.url().endsWith(WORLDS_URL) && response.request().method() === 'POST'
    );
    await dialog.getByTestId('new-world-create').click();
    expect((await created).status()).toBe(202);
    names.push(worldName);
    await expect(dialog).toBeHidden();

    await expect
      .poll(async () => (await findWorld(request, worldName))?.state, { timeout: 60_000 })
      .toBe('ready');
    const world = await findWorld(request, worldName);
    expect(world?.error).toBeNull();
    // Read from the installed archive: Carry On declares nothing the world lacks
    expect(world?.missing_dependencies).toEqual([]);
    const row = page.getByTestId(`world-row-${world?.id}`);
    await expect(row.getByTestId('world-source')).toHaveText(`From modpack ${packName}`);

    // Compared with the active world, the new one adds Carry On 1.14.3; it has a ModConfig folder
    const compare = await request.get(COMPARE_URL, {
      headers: HEADERS,
      params: { from: world?.id ?? '' },
    });
    expect(compare.ok()).toBe(true);
    const comparison = (await compare.json()) as {
      data: {
        differences: { slug: string; change: string; from_mod: { version: string } | null }[];
        has_mod_config: boolean;
      };
    };
    const difference = comparison.data.differences.find((d) => d.slug === 'carryon');
    expect(difference?.change).toBe('added');
    expect(difference?.from_mod?.version).toBe('1.14.3');
    expect(comparison.data.has_mod_config).toBe(true);
  });
});
