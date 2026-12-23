import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  test,
  expect,
  type APIRequestContext,
  type Download,
  type Locator,
  type Page,
} from '@playwright/test';
import { FIXTURE_GAME_VERSION, pretendServerInstalled, serveConfigKey } from './config-js';
import { zipOf } from './zip';

/**
 * E2E tests for exporting a RiftLauncher modpack from the Installed tab (Story 34.5, FR435 to
 * FR438, Epic 34 ADR-5 decisions 1, 2 and 5, ADR-2 decision 6).
 *
 * Each test makes a blank world of its own and fills it as a world with mod database mods
 * would be: two mod archives with their `mods.json` entries (source `moddb`) and cached
 * `modinfo.json` (one mod for both sides, one client-side only), a third archive added by
 * hand (picked up by a rescan, source `folder`) and `ModConfig` files; the container has
 * no game server, so the game version is recorded in `current_version`, which is where the
 * API reads the installed version. Then it switches to that world.
 *
 * - Admin: the bookmark is disabled while the public address is not set; its Settings link
 *   leads to "Public address", which refuses an address with a port and saves one without.
 *   Then two downloads: all enabled mods with nothing else, and the server-side mods with
 *   the bookmark and all config files but one, chosen by inverting (Story 35.5; the dialog
 *   warns about passwords or keys). Each file is parsed and checked against ADR-1's rules.
 * - Monitor: the same dialog, without the config file option; downloads the pack.
 *
 * The active world, a game version and the public address are read by every other spec, so
 * the tests are `@worlds`: they run alone, after the untagged tests, one at a time
 * (scripts/e2e-ci.sh). They change the container with `docker exec`, so they run only in
 * the throwaway container of `just test-e2e-ci` (E2E_CONTAINER) and skip on any other
 * stack. After each test, also after a failure, the primary world is active again, the
 * test's worlds are deleted and the game version file and the public address are as before.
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
const PUBLIC_HOST_URL = '/api/v1alpha1/config/api/settings/public_host';
const E2E_PREFIX = 'E2E export ';
// An address with a port, which the setting refuses (the bookmark's name and port are read
// from the new world's serverconfig.json: a blank world's ServerName gets the world's name)
const ADDRESS_WITH_PORT = 'play.e2e.example:42420';
const PUBLIC_HOST = 'play.e2e.example';
// VS_DATA_DIR=/data in scripts/e2e-ci.sh: a world's data is /data/worlds/<id>, its manager
// state /data/vsmanager/worlds/<id>, and the installed version /data/vsmanager/current_version
const VERSION_FILE = '/data/vsmanager/current_version';
const worldDataDir = (id: string) => `/data/worlds/${id}`;
const worldStateDir = (id: string) => `/data/vsmanager/worlds/${id}`;

const THROWAWAY_CONTAINER = 'vintagestory-manager-e2e'; // scripts/e2e-ci.sh CONTAINER, pinned by test-e2e-ci.sh
const NOT_THROWAWAY =
  'changes the active world, the game version and the public address with docker exec, so ' +
  `it runs only in the throwaway container of just test-e2e-ci (E2E_CONTAINER=${THROWAWAY_CONTAINER})`;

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

/** The world a test made, and the mod IDs and config files it put in. */
interface Seeded {
  id: string;
  name: string;
  both: string;
  clientOnly: string;
  handMade: string;
  /** The ModConfig files an export can include: their text by key */
  configs: Record<string, string>;
  /** A ModConfig file it cannot (not UTF-8 text) */
  skippedConfig: string;
  /** The new world's ServerName and Port, which its bookmark takes */
  serverName: string;
  port: number;
}

async function readWorlds(request: APIRequestContext): Promise<ApiWorlds> {
  const response = await request.get(WORLDS_URL, { headers: HEADERS });
  expect(response.ok()).toBe(true);
  return ((await response.json()) as { data: ApiWorlds }).data;
}

async function readPublicHost(request: APIRequestContext): Promise<string> {
  const response = await request.get('/api/v1alpha1/config/api', { headers: HEADERS });
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { data: { settings: { public_host?: string } } };
  return body.data.settings.public_host ?? '';
}

async function writePublicHost(request: APIRequestContext, value: string): Promise<void> {
  const response = await request.post(PUBLIC_HOST_URL, { headers: HEADERS, data: { value } });
  expect(response.ok(), `setting public_host to "${value}"`).toBe(true);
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

/** The game version file's content, or null when there is none. */
function readVersionFile(): string | null {
  const exists = inContainer('sh', '-c', '[ -f "$1" ] && echo yes || echo no', 'sh', VERSION_FILE);
  return exists.trim() === 'yes' ? inContainer('cat', VERSION_FILE) : null;
}

function restoreVersionFile(saved: string | null): void {
  if (saved === null) inContainer('rm', '-f', VERSION_FILE);
  else writeInContainer(VERSION_FILE, saved);
}

/**
 * Make a blank world, fill it (see the file's comment), record the game version, switch to
 * it and rescan, so the hand-added mod is picked up. The world's id goes into `created` as
 * soon as the API accepts it, so it is deleted afterwards even if it never gets ready.
 */
async function seedWorld(request: APIRequestContext): Promise<Seeded> {
  const hex = randomBytes(4).toString('hex');
  const name = `${E2E_PREFIX}${hex}`;
  const response = await request.post(WORLDS_URL, {
    headers: HEADERS,
    data: { name, start_from: 'blank' },
  });
  expect(response.status()).toBe(202);
  const id = ((await response.json()) as { data: { world_id: string } }).data.world_id;
  await expect
    .poll(async () => (await readWorlds(request)).worlds.find((w) => w.id === id)?.state, {
      timeout: 30_000,
    })
    .toBe('ready');

  const config = JSON.parse(inContainer('cat', `${worldDataDir(id)}/serverconfig.json`)) as {
    ServerName: string;
    Port: number;
  };
  const seeded: Seeded = {
    id,
    name,
    serverName: config.ServerName,
    port: config.Port,
    both: `e2eexport${hex}both`,
    clientOnly: `e2eexport${hex}client`,
    handMade: `e2eexport${hex}hand`,
    configs: {
      [`e2eexport${hex}/first.json`]: '{\n  "Enabled": true,\n  "Greeting": "héllo"\n}\n',
      [`e2eexport${hex}/second.json`]: '{ "Password": "e2e-not-to-be-sent" }\n',
      [`e2eexport${hex}/third.json`]: '{ "Count": 3 }\n',
    },
    skippedConfig: `e2eexport${hex}/latin1.json`,
  };
  const mods: Record<string, unknown> = {};
  const installedAt = new Date().toISOString();
  for (const [modid, side, assetId] of [
    [seeded.both, 'Universal', 101],
    [seeded.clientOnly, 'Client', 102],
  ] as const) {
    const modinfo = { modid, name: `E2E ${modid}`, version: '1.0.0', side, type: 'code' };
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
      asset_id: assetId,
      source: 'moddb',
      source_url: null,
    };
  }
  writeInContainer(`${worldStateDir(id)}/mods.json`, JSON.stringify(mods, null, 2));
  writeInContainer(
    `${worldDataDir(id)}/Mods/${seeded.handMade}.zip`,
    zipOf({
      'modinfo.json': JSON.stringify({
        modid: seeded.handMade,
        name: `E2E ${seeded.handMade}`,
        version: '2.0.0',
      }),
    })
  );
  for (const [key, text] of Object.entries(seeded.configs)) {
    writeInContainer(`${worldDataDir(id)}/ModConfig/${key}`, text);
  }
  writeInContainer(
    `${worldDataDir(id)}/ModConfig/${seeded.skippedConfig}`,
    Buffer.from('{ "Greeting": "h\u00e9llo" }', 'latin1')
  );
  writeInContainer(VERSION_FILE, FIXTURE_GAME_VERSION);

  const activate = await request.post(`${WORLDS_URL}/${id}/activate`, { headers: HEADERS });
  expect(activate.ok(), 'switching to the new world').toBe(true);
  const rescan = await request.post(`${MODS_URL}/rescan`, { headers: HEADERS });
  expect(rescan.ok(), 'rescanning the mods folder').toBe(true);
  return seeded;
}

/** A required string as RiftLauncher's `assertString` checks it (UTF-16 length). */
function expectString(value: unknown, field: string, max: number): void {
  expect(typeof value, `${field} is a string`).toBe('string');
  const text = value as string;
  expect(text.length, `${field} is not empty`).toBeGreaterThan(0);
  expect(text.length, `${field} has at most ${max} characters`).toBeLessThanOrEqual(max);
  expect(text.includes('\0'), `${field} holds no NUL`).toBe(false);
}

interface Expected {
  name: string;
  modids: string[];
  bookmark?: { name: string; host: string; port: number };
  settings?: Record<string, string>;
}

/**
 * Check a downloaded file against ADR-1's rules (RiftLauncher v1.7.0-beta.16's reader and
 * writer), then against what was chosen: optional fields absent unless chosen.
 */
async function checkModpack(download: Download, expected: Expected): Promise<void> {
  const bytes = await readFile(await download.path());
  expect(bytes.length, 'at most 8 MiB').toBeLessThanOrEqual(8 * 1024 * 1024);
  expect(bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), 'no byte order mark').toBe(
    false
  );
  const text = bytes.toString('utf8');
  const pack = JSON.parse(text) as Record<string, unknown>;
  // Written as RiftLauncher writes it: two-space JSON, no trailing newline, keys in its order
  expect(text).toBe(JSON.stringify(pack, undefined, 2));
  expect(Object.keys(pack)).toEqual(
    ['name', 'gameVersion', 'servers', 'mods', 'settings'].filter((key) => key in pack)
  );

  expectString(pack.name, 'name', 256);
  expectString(pack.gameVersion, 'gameVersion', 128);
  expect(pack.name).toBe(expected.name);
  expect(pack.gameVersion).toBe(FIXTURE_GAME_VERSION);

  expect(Array.isArray(pack.mods), 'mods is a list').toBe(true);
  const mods = pack.mods as Record<string, unknown>[];
  expect(mods.length).toBeLessThanOrEqual(2000);
  for (const mod of mods) {
    expect(typeof mod === 'object' && mod !== null && !Array.isArray(mod)).toBe(true);
    for (const key of Object.keys(mod)) expect(['modid', 'version', 'name']).toContain(key);
    expectString(mod.modid, 'modid', 256);
    expectString(mod.version, 'version', 128);
    if ('name' in mod) expectString(mod.name, 'mod name', 256);
  }
  expect(mods.map((mod) => mod.modid).sort()).toEqual([...expected.modids].sort());

  if (expected.bookmark) {
    const servers = pack.servers as Record<string, unknown>[];
    expect(servers).toHaveLength(1);
    const [row] = servers;
    expect(Object.keys(row).sort()).toEqual(['host', 'id', 'lastLaunched', 'name', 'port']);
    expectString(row.id, 'bookmark id', 128);
    expectString(row.name, 'bookmark name', 64);
    expect((row.name as string).trim()).toBe(row.name);
    expect(/[\u0000-\u001f\u007f-\u009f]/.test(row.name as string)).toBe(false);
    // RiftLauncher's HOST_NAME_PATTERN, or its IPV6_PATTERN with at least two colons
    const host = row.host as string;
    expect(
      /^(?![-.])(?!.*\.\.)[A-Za-z0-9.-]{1,253}(?<![-.])$/.test(host) ||
        (/^[0-9A-Fa-f:]{2,45}$/.test(host) && host.split(':').length > 2),
      `bookmark host ${host} is a host name or an address`
    ).toBe(true);
    expect(
      Number.isInteger(row.port) && (row.port as number) >= 1 && (row.port as number) <= 65535
    ).toBe(true);
    expect(row.lastLaunched).toBe(-1);
    expect({ name: row.name, host: row.host, port: row.port }).toEqual(expected.bookmark);
  } else {
    expect(pack, 'no servers unless the bookmark is chosen').not.toHaveProperty('servers');
  }

  if (expected.settings) {
    const settings = pack.settings as Record<string, Record<string, unknown>>;
    const keys = Object.keys(settings);
    expect(keys.length).toBeLessThanOrEqual(2000);
    // Two keys differing only in case are one file on Windows and macOS
    const folded = keys.map((key) => key.toLowerCase());
    expect(new Set(folded).size, 'no keys equal but for case').toBe(keys.length);
    for (const key of keys) {
      expect(key.length).toBeLessThanOrEqual(512);
      expect(key).toMatch(/\.json$/i);
      const segments = key.split('/');
      segments.forEach((segment, index) => {
        expect(segment).not.toMatch(/^(|\.|\.\.)$/);
        expect(segment.length).toBeLessThanOrEqual(255);
        expect(segment).not.toMatch(/[\\?*<>|":\u0000-\u001f\u007f]/);
        // RiftLauncher's HIDDEN_UNICODE_NAME_CHARACTER and WINDOWS_RESERVED_BASE_NAME
        expect(segment).not.toMatch(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/u);
        expect(segment).not.toMatch(
          /^(con|prn|aux|nul|clock\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\..*)?$/i
        );
        // Windows drops a trailing dot or space: of the file name, before `.json`
        const tail = index === segments.length - 1 ? segment.slice(0, -'.json'.length) : segment;
        expect(tail).not.toMatch(/[. ]$/);
      });
      const entry = settings[key];
      expect(Object.keys(entry).sort()).toEqual(['sha256', 'text']);
      expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(typeof entry.text).toBe('string');
      expect((entry.text as string).includes('\0')).toBe(false);
      expect((entry.text as string).length).toBeLessThanOrEqual(8 * 1024 * 1024);
      expect(entry.sha256).toBe(
        createHash('sha256')
          .update(entry.text as string, 'utf8')
          .digest('hex')
      );
    }
    expect(Object.fromEntries(keys.map((key) => [key, settings[key].text]))).toEqual(
      expected.settings
    );
  } else {
    expect(pack, 'no settings unless config files are chosen').not.toHaveProperty('settings');
  }

  const servers = (pack.servers ?? []) as unknown[];
  const settings = (pack.settings ?? {}) as Record<string, unknown>;
  const entries = mods.length + servers.length + Object.keys(settings).length;
  expect(entries, 'at most 2000 entries').toBeLessThanOrEqual(2000);
}

async function openExport(page: Page): Promise<Locator> {
  await page.goto('/game-server/mods/installed');
  await expect(page.getByTestId('installed-tab-content')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('mods-export-modpack').click();
  const dialog = page.getByTestId('export-modpack-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('export-modpack-mods')).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByTestId('export-modpack-loading')).toHaveCount(0, { timeout: 30_000 });
  return dialog;
}

async function downloadFrom(page: Page, dialog: Locator): Promise<Download> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    dialog.getByTestId('export-modpack-download').click(),
  ]);
  return download;
}

// @worlds: switches the active world and records a game version, which every other spec
// reads; runs alone, see above
test.describe('Export a modpack (Story 34.5)', { tag: '@worlds' }, () => {
  test.describe.configure({ mode: 'serial' });
  let savedPublicHost: string | null = null;
  let savedVersion: string | null | undefined;

  test.beforeEach(async ({ request }) => {
    if (process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER) return;
    savedPublicHost = await readPublicHost(request);
    savedVersion = readVersionFile();
  });

  test.afterEach(async ({ request }) => {
    if (process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER) return;
    // Every step runs even when an earlier one fails; the failures are reported together
    const problems: string[] = [];
    const collect = async (step: () => Promise<void> | void) => {
      try {
        await step();
      } catch (error) {
        problems.push(String(error));
      }
    };
    await collect(async () => {
      // A world being created cannot be deleted, and blocks a switch
      await expect
        .poll(
          async () =>
            (await readWorlds(request)).worlds.filter(
              (w) => w.name.startsWith(E2E_PREFIX) && w.state === 'creating'
            ).length,
          { timeout: 60_000 }
        )
        .toBe(0);
      const data = await readWorlds(request);
      if (data.active !== data.primary) {
        const response = await request.post(`${WORLDS_URL}/${data.primary}/activate`, {
          headers: HEADERS,
        });
        expect(response.ok()).toBe(true);
      }
      for (const world of (await readWorlds(request)).worlds) {
        if (!world.name.startsWith(E2E_PREFIX)) continue;
        const response = await request.delete(`${WORLDS_URL}/${world.id}`, {
          headers: HEADERS,
          params: { confirm: world.id },
        });
        expect(response.ok(), `deleting ${world.name}`).toBe(true);
      }
    });
    if (savedVersion !== undefined) {
      const saved = savedVersion;
      await collect(() => restoreVersionFile(saved));
    }
    if (savedPublicHost !== null) {
      const saved = savedPublicHost;
      await collect(() => writePublicHost(request, saved));
    }
    savedPublicHost = null;
    savedVersion = undefined;
    expect(problems).toEqual([]);
  });

  test('sets the public address, then downloads packs that follow the ADR-1 rules', async ({
    page,
    request,
  }) => {
    test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
    test.setTimeout(120_000);
    await writePublicHost(request, '');
    const world = await seedWorld(request);
    await serveConfigKey(page, ADMIN_KEY);
    await pretendServerInstalled(page);

    // AC2: no public address, so no bookmark; the hint leads to Settings
    let dialog = await openExport(page);
    await expect(dialog.getByTestId('export-modpack-bookmark')).toBeDisabled();
    await dialog.getByTestId('export-modpack-settings-link').click();
    await expect(page).toHaveURL(/\/config\?tab=api-settings$/);
    const address = page.getByLabel('Public address');
    await expect(address).toBeVisible({ timeout: 30_000 });
    await address.fill(ADDRESS_WITH_PORT);
    await address.press('Tab');
    await expect(page.getByRole('alert').filter({ hasText: 'without a port' })).toBeVisible();
    await address.fill(PUBLIC_HOST);
    await address.press('Tab');
    await expect.poll(() => readPublicHost(request)).toBe(PUBLIC_HOST);

    // AC1: all enabled mods; the mod added by hand is left out, with why
    dialog = await openExport(page);
    await expect(dialog.getByTestId('export-modpack-variant-all')).toBeChecked();
    const included = dialog.getByTestId('export-modpack-included');
    await expect(included).toContainText('Included (2)');
    await expect(included.getByTestId(`export-modpack-mod-${world.both}`)).toBeVisible();
    await expect(included.getByTestId(`export-modpack-mod-${world.clientOnly}`)).toBeVisible();
    await expect(
      dialog
        .getByTestId('export-modpack-left-out')
        .getByTestId(`export-modpack-left-out-${world.handMade}`)
    ).toContainText('added to the Mods folder by hand, not from the mod database');
    const plain = await downloadFrom(page, dialog);
    expect(plain.suggestedFilename()).toBe(`${world.name}.json`);
    await expect(dialog).toBeHidden();
    await checkModpack(plain, {
      name: world.name,
      modids: [world.both, world.clientOnly],
    });

    // Server-side mods only, with the bookmark and config files (AC1, AC3)
    dialog = await openExport(page);
    await dialog.getByTestId('export-modpack-variant-server').check();
    await expect(dialog.getByTestId('export-modpack-summary')).toContainText(
      `${world.name} (Server)`
    );
    await expect(dialog.getByTestId('export-modpack-loading')).toHaveCount(0, { timeout: 30_000 });
    await expect(
      dialog
        .getByTestId('export-modpack-client-only')
        .getByTestId(`export-modpack-left-out-${world.clientOnly}`)
    ).toContainText('marked client-side only');
    await expect(dialog.getByTestId('export-modpack-bookmark-hint')).toContainText(
      `Adds “${world.serverName}” at ${PUBLIC_HOST}:${world.port}`
    );
    await dialog.getByTestId('export-modpack-bookmark').check();
    await dialog.getByTestId('export-modpack-configs').check();
    await expect(dialog.getByTestId('export-modpack-config-warning')).toHaveCount(0);
    // Story 35.5: all but one, by ticking the one to leave out and inverting; the file that
    // cannot be included stays out
    const [first, second, third] = Object.keys(world.configs);
    const fileBox = (key: string) => dialog.getByRole('checkbox', { name: key, exact: true });
    const selectAll = dialog.getByRole('checkbox', { name: /^Select all/ });
    const warning = dialog.getByTestId('export-modpack-config-warning');
    await expect(selectAll).toHaveAccessibleName('Select all (0 of 3)');
    await expect(dialog.getByTestId('export-modpack-configs-skipped')).toContainText(
      world.skippedConfig
    );
    await selectAll.click();
    await expect(selectAll).toHaveAccessibleName('Select all (3 of 3)');
    await expect(warning).toContainText('these 3 files');
    await selectAll.click();
    await expect(warning).toHaveCount(0);
    await fileBox(second).check();
    await expect(selectAll).toBeChecked({ indeterminate: true });
    await dialog.getByRole('button', { name: 'Invert selection' }).click();
    await expect(selectAll).toHaveAccessibleName('Select all (2 of 3)');
    await expect(fileBox(first)).toBeChecked();
    await expect(fileBox(second)).not.toBeChecked();
    await expect(fileBox(third)).toBeChecked();
    await expect(warning).toContainText('Config files can hold passwords or keys');
    await expect(warning).toContainText('these 2 files');
    const server = await downloadFrom(page, dialog);
    expect(server.suggestedFilename()).toBe(`${world.name} (Server).json`);
    await checkModpack(server, {
      name: `${world.name} (Server)`,
      modids: [world.both],
      bookmark: { name: world.serverName, host: PUBLIC_HOST, port: world.port },
      settings: { [first]: world.configs[first], [third]: world.configs[third] },
    });
  });

  test('a Monitor exports without the config file option (ADR-5 decision 5)', async ({
    page,
    request,
  }) => {
    test.skip(process.env.E2E_CONTAINER !== THROWAWAY_CONTAINER, NOT_THROWAWAY);
    test.skip(!MONITOR_KEY, 'VS_API_KEY_MONITOR is not set');
    test.setTimeout(120_000);
    await writePublicHost(request, '');
    const world = await seedWorld(request);
    await serveConfigKey(page, MONITOR_KEY);
    await pretendServerInstalled(page);

    const dialog = await openExport(page);
    await expect(dialog.getByTestId('export-modpack-configs')).toBeDisabled();
    await expect(dialog.getByTestId('export-modpack-configs-hint')).toContainText(
      'Only an Admin can include mod config files'
    );
    await expect(dialog.getByTestId('export-modpack-bookmark')).toBeDisabled();
    await expect(dialog.getByTestId('export-modpack-bookmark-hint')).toContainText(
      "An Admin sets the server's public address in VSManager settings"
    );
    const download = await downloadFrom(page, dialog);
    expect(download.suggestedFilename()).toBe(`${world.name}.json`);
    await checkModpack(download, { name: world.name, modids: [world.both, world.clientOnly] });
  });
});
