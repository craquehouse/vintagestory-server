import type { Page } from '@playwright/test';
import { serveConfigKey } from './config-js';
import { expect, test } from './test';

/**
 * E2E tests for the file manager's sort (Story 29.1, FR383 to FR386, Epic 29 ADR-1, ADR-2)
 * and its place among the Game Server pages (Story 29.2, FR387, FR388).
 *
 * The listings carry each entry's modification time; the file manager sorts by name
 * (default, A to Z) or last modified, in either direction, remembers the choice in the
 * browser, and shows each file's time. Reads only: changes no file.
 *
 * Requirements:
 * - Docker stack on E2E_BASE_URL with a serverconfig.json (the CI stack's seeded data):
 *   `just test-e2e-ci`
 */

const API_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';

async function openFileManager(page: Page) {
  await serveConfigKey(page, API_KEY);
  await page.goto('/game-server/files');
  await expect(page.getByTestId('file-item-serverconfig.json')).toBeVisible({ timeout: 30000 });
}

test.beforeEach(async ({ page }) => {
  // Each test starts from the default sort; cleared on the first load only, so a reload
  // keeps what the page saved
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem('e2e-sort-cleared') === null) {
      window.localStorage.removeItem('vsm.fileManagerSort');
      window.sessionStorage.setItem('e2e-sort-cleared', '1');
    }
  });
});

test('the listing gives each file its modification time', async ({ request }) => {
  const response = await request.get('/api/v1alpha1/config/files', {
    headers: { 'X-API-Key': API_KEY },
  });
  expect(response.status()).toBe(200);
  const data = (
    (await response.json()) as {
      data: { files: string[]; modified: Record<string, string> };
    }
  ).data;
  expect(data.files).toContain('serverconfig.json');
  expect(Number.isNaN(Date.parse(data.modified['serverconfig.json']))).toBe(false);
});

test('sorts by name by default and by last modified on request, and remembers it', async ({
  page,
}) => {
  await openFileManager(page);
  const sortBy = page.getByRole('combobox', { name: 'Sort by' });
  await expect(sortBy).toHaveText('Name');
  await expect(page.getByTestId('file-sort-direction')).toHaveText('A to Z');
  await expect(page.getByTestId('file-modified-serverconfig.json')).toBeVisible();

  await sortBy.click();
  await page.getByRole('option', { name: 'Last modified' }).click();
  await page.getByTestId('file-sort-direction').click();
  await expect(page.getByTestId('file-sort-direction')).toHaveText('Newest first');

  // Remembered in this browser
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Sort by' })).toHaveText('Last modified', {
    timeout: 30000,
  });
});

test('folders stay above files in either direction', async ({ page }) => {
  await openFileManager(page);
  const items = page.getByTestId(/^file-item-/);

  const kinds = async () =>
    (await items.evaluateAll((elements) =>
      elements.map((element) =>
        (element.getAttribute('aria-label') ?? '').includes(' folder,') ? 'folder' : 'file'
      )
    )) as string[];
  const foldersFirst = (list: string[]) =>
    list.join(',') ===
    [...list].sort((a, b) => (a === 'folder' ? -1 : b === 'folder' ? 1 : 0)).join(',');

  expect(foldersFirst(await kinds())).toBe(true);
  await page.getByTestId('file-sort-direction').click();
  expect(foldersFirst(await kinds())).toBe(true);
});

test('Config Files is a Game Server page, not a VSManager tab (Story 29.2)', async ({ page }) => {
  await serveConfigKey(page, API_KEY);
  await page.goto('/config');
  await expect(page.getByTestId('ui-preferences-tab')).toBeVisible({ timeout: 30000 });
  await expect(page.getByTestId('file-manager-tab')).toHaveCount(0);

  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await navigation.getByRole('link', { name: 'Config Files', exact: true }).click();
  await expect(page).toHaveURL(/\/game-server\/files$/);
  await expect(page.getByRole('heading', { name: 'Config Files' })).toBeVisible();
  await expect(page.getByTestId('file-item-serverconfig.json')).toBeVisible({ timeout: 30000 });
});
