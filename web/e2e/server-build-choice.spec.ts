import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { fetchOnNewConnection, serveConfigKey } from './config-js';
import { expect, test } from './test';

/**
 * E2E test for the server build choice in the install dialog (Story 33.6, AC 1 and 3;
 * Epic 33 ADR-5 decision 4).
 *
 * The Version page's install dialog offers Vintage Story or Stratum, with a line about
 * Stratum and a link to its site, and its version list follows the choice. A switch says
 * that worlds, mods and configs are kept, with no move-back warning, and the request sends
 * the exact version with `build: "stratum"`.
 *
 * Both version lists come from fixtures (`fixtures/versions/`), served with `page.route`:
 * the CI containers cannot reach the vintagestory hosts, and Stratum's list comes from
 * GitHub through the API's cache, which a test must not depend on. No production setting
 * exists for this; the browser's requests are answered before they reach the API. The page
 * sees an installed Vintage Story 1.22.7 (the status is rewritten), and every write is
 * refused at the route, the install request included, after its body is recorded, so
 * nothing changes on the stack. Untagged: it needs no mod database and no game server.
 *
 * Requirements:
 * - Docker stack on E2E_BASE_URL (default http://localhost:9080), rebuilt from this
 *   branch: `just test-e2e-ci`, or `just docker restart`, then
 *   `cd web && bunx playwright test e2e/server-build-choice.spec.ts` with
 *   VS_API_KEY_ADMIN exported.
 */

// API key from environment or default from docker-compose.dev.yaml
const API_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';

const VERSION_PAGE = '/game-server/version';

function fixture(name: string): { status: string; data: { versions: { channel: string }[] } } {
  return JSON.parse(
    readFileSync(new URL(`./fixtures/versions/${name}.json`, import.meta.url), 'utf8')
  );
}

const VANILLA = fixture('vanilla');
const STRATUM = fixture('stratum');

/** A fixture list, filtered by `?channel=` as the API filters it. */
function listFor(list: typeof VANILLA, channel: string | null) {
  const versions = list.data.versions.filter((item) => !channel || item.channel === channel);
  return { ...list, data: { ...list.data, versions, total: versions.length } };
}

/**
 * The page sees Vintage Story 1.22.7 installed and stopped, both version lists from the
 * fixtures, and every write refused; install request bodies are recorded.
 */
async function prepare(page: Page): Promise<unknown[]> {
  const installBodies: unknown[] = [];
  await serveConfigKey(page, API_KEY);
  await page.route('**/api/**', async (route) => {
    if (route.request().method() !== 'GET') {
      if (route.request().url().endsWith('/api/v1alpha1/server/install')) {
        installBodies.push(route.request().postDataJSON());
      }
      // Never let a write reach the server's data
      await route.fulfill({
        status: 500,
        json: { detail: { code: 'E2E_BLOCKED', message: 'read only' } },
      });
      return;
    }
    await route.fallback();
  });
  await page.route('**/api/v1alpha1/server/status', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await fetchOnNewConnection(route);
    const body = await response.json();
    if (response.ok() && body.data) {
      body.data = {
        ...body.data,
        state: 'installed',
        version: '1.22.7',
        build: 'vanilla',
        build_version: '1.22.7',
        update_version: null,
        newer_game_version: null,
      };
    }
    await route.fulfill({ response, json: body });
  });
  await page.route(/\/api\/v1alpha1\/versions(\?.*)?$/, (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    const params = new URL(route.request().url()).searchParams;
    const list = params.get('build') === 'stratum' ? STRATUM : VANILLA;
    return route.fulfill({ json: listFor(list, params.get('channel')) });
  });
  return installBodies;
}

/** The text of every option in the dialog's version list, then closes the list. */
async function versionOptions(page: Page): Promise<string[]> {
  await page.getByTestId('install-version-select').click();
  const listbox = page.getByRole('listbox');
  await expect(listbox).toBeVisible();
  const texts = await listbox.getByRole('option').allTextContents();
  await page.keyboard.press('Escape');
  await expect(listbox).toBeHidden();
  return texts;
}

test.describe('Server build choice in the install dialog (Story 33.6)', () => {
  test('offers Vintage Story or Stratum, follows the choice and sends the build', async ({
    page,
  }) => {
    const installBodies = await prepare(page);
    await page.goto(VERSION_PAGE);
    await expect(page.getByTestId('installed-version')).toHaveText('1.22.7', { timeout: 30_000 });

    await page.getByTestId('version-table-select-1.22.6').click();
    const dialog = page.getByTestId('install-version-dialog');
    await expect(dialog).toBeVisible();

    // AC 1: the choice, a line about Stratum and a link to its site
    await expect(dialog.getByTestId('install-build-vanilla')).toBeChecked();
    await expect(dialog.getByTestId('install-build-stratum')).not.toBeChecked();
    await expect(dialog.getByTestId('install-build-stratum-description')).toContainText(
      'A server-side fork of Vintage Story'
    );
    await expect(dialog.getByTestId('install-build-stratum-link')).toHaveAttribute(
      'href',
      'https://stratumvs.dev'
    );
    await expect(dialog.getByTestId('dialog-title')).toHaveText('Downgrade Server Version');
    expect(await versionOptions(page)).toEqual([
      '1.22.8-rc.1 (unstable, latest)',
      '1.22.7 (stable, latest)',
      '1.22.6 (stable)',
    ]);

    // The version list follows the choice
    await dialog.getByTestId('install-build-stratum').check();
    await expect(dialog.getByTestId('new-version')).toHaveText('Stratum 1.22.7-stratum.3');
    expect(await versionOptions(page)).toEqual([
      '1.22.7-stratum.4-indev.1 (Vintage Story 1.22.7, unstable, latest)',
      '1.22.7-stratum.3 (Vintage Story 1.22.7, stable, latest)',
      '1.22.6-stratum.2 (Vintage Story 1.22.6, stable)',
    ]);
    await expect(dialog.getByTestId('version-details')).toContainText(
      'Base game: Vintage Story 1.22.7'
    );

    // AC 3: a switch keeps worlds, mods and configs; no move-back warning
    await expect(dialog.getByTestId('dialog-title')).toHaveText('Switch to Stratum');
    await expect(dialog.getByTestId('switch-notice')).toContainText(
      'Worlds, mods and configs are kept.'
    );
    await expect(dialog.getByTestId('switch-notice')).toContainText(
      'Saves move between Vintage Story and Stratum both ways.'
    );
    await expect(dialog.getByTestId('downgrade-warning')).toHaveCount(0);
    await expect(dialog.getByText(/move back/i)).toHaveCount(0);

    // The exact version and the build go to the API (refused at the route)
    await dialog.getByTestId('confirm-button').click();
    await expect
      .poll(() => installBodies)
      .toEqual([{ version: '1.22.7-stratum.3', force: true, build: 'stratum' }]);

    // Back to Vintage Story: its list and the picked version again
    await dialog.getByTestId('install-build-vanilla').check();
    await expect(dialog.getByTestId('new-version')).toHaveText('1.22.6');
    expect(await versionOptions(page)).toContain('1.22.7 (stable, latest)');
    await expect(dialog.getByTestId('switch-notice')).toHaveCount(0);
  });

  test("the version list on the page shows Stratum's releases from the fixture", async ({
    page,
  }) => {
    await prepare(page);
    await page.goto(VERSION_PAGE);
    await expect(page.getByTestId('version-table-row-1.22.7')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('version-table-installed-1.22.7')).toBeVisible();

    await page.getByTestId('version-list-build-stratum').check();

    await expect(page.getByTestId('version-table-row-1.22.7-stratum.3')).toBeVisible();
    await expect(page.getByTestId('version-table-base-1.22.7-stratum.3')).toHaveText(
      'Vintage Story 1.22.7'
    );
    await expect(page.getByTestId('version-table-row-1.22.7')).toHaveCount(0);

    await page.getByTestId('version-table-select-1.22.7-stratum.3').click();
    const dialog = page.getByTestId('install-version-dialog');
    await expect(dialog.getByTestId('install-build-stratum')).toBeChecked();
    await expect(dialog.getByTestId('dialog-title')).toHaveText('Switch to Stratum');
  });
});
