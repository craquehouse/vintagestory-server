import { test, expect, type Page } from '@playwright/test';
import { pretendServerInstalled, serveConfigKey } from './config-js';
import { PRELOAD_WAIT_MS } from '../src/lib/preload-wait';

/**
 * E2E tests for opening a page by its address.
 *
 * Story 36.1 (FR456; Epic 36 ADR-1):
 * - The page's own chunk is loaded before the first render, so "Loading..." never shows. React
 *   keeps that text on screen for at least 300 ms once it has shown it.
 * - The first render does not depend on the 300 ms limit: a page opens although it never passes.
 * - A slow chunk shows the layout and "Loading..." in the meantime, then the page.
 * - A slow chunk is requested once, although the preload and then the page ask for it.
 * - A chunk that fails to load reloads the page once, then ends in the error page.
 *
 * Reads only. Needs only the stack (no mod database, no game server).
 */

// API key from environment or default from docker-compose.dev.yaml
const API_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';

/** The players page's chunk; the slow and the failing cases use this page. */
const PLAYERS_CHUNK = /\/assets\/PlayersPage-[^/]*\.js$/;

declare global {
  interface Window {
    __loadingShown: boolean;
  }
}

/** Record whether the "Loading..." text was ever in the page. */
async function recordLoading(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__loadingShown = false;
    new MutationObserver(() => {
      if (document.querySelector('[data-testid="page-loading"]')) window.__loadingShown = true;
    }).observe(document, { subtree: true, childList: true });
  });
}

test.describe('Pages open without a wait (Story 36.1)', () => {
  test.beforeEach(async ({ page }) => {
    await serveConfigKey(page, API_KEY);
    await pretendServerInstalled(page);
    await recordLoading(page);
  });

  // Drop status requests still in flight when a test ends
  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  for (const { url, ready } of [
    { url: '/', ready: 'dashboard-stats-grid' },
    { url: '/game-server', ready: 'version-page' },
    { url: '/game-server/version', ready: 'version-page' },
    { url: '/game-server/worlds', ready: 'worlds-page' },
    { url: '/game-server/settings', ready: 'settings-page-header' },
    { url: '/game-server/files', ready: 'files-page' },
    { url: '/game-server/players', ready: 'players-page' },
    { url: '/game-server/console', ready: 'console-panel' },
    { url: '/game-server/mods/installed', ready: 'installed-tab-content' },
    { url: '/game-server/mods/browse', ready: 'browse-tab-content' },
    { url: '/mods/browse', ready: 'browse-tab-content' },
    { url: '/config', ready: 'ui-preferences-panel' },
  ]) {
    test(`${url} opens with no loading text, although the limit never passes`, async ({ page }) => {
      // Without the limit, a first render that waits for it never comes
      await page.addInitScript((limit) => {
        const original = window.setTimeout.bind(window);
        const withoutLimit = (handler: TimerHandler, delay?: number, ...args: unknown[]) =>
          delay === limit ? 0 : original(handler, delay, ...args);
        window.setTimeout = withoutLimit as typeof window.setTimeout;
      }, PRELOAD_WAIT_MS);
      await page.goto(url);

      await expect(page.getByTestId(ready)).toBeVisible();
      expect(await page.evaluate(() => window.__loadingShown)).toBe(false);
    });
  }

  test('a slow page shows the layout and the loading text, then the page', async ({ page }) => {
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requests = 0;
    await page.route(PLAYERS_CHUNK, async (route) => {
      requests++;
      await released;
      await route.continue();
    });
    await page.goto('/game-server/players', { waitUntil: 'commit' });

    await expect(page.getByTestId('page-loading')).toBeVisible();
    await expect(page.locator('header')).toBeVisible();
    release();
    await expect(page.getByTestId('page-loading')).toBeHidden();
    await expect(page.getByTestId('players-page')).toBeVisible();
    expect(requests).toBe(1);
  });

  test('a page that cannot be loaded reloads once, then ends in the error page', async ({
    page,
  }) => {
    let documents = 0;
    page.on('request', (request) => {
      if (request.resourceType() === 'document') documents++;
    });
    await page.route(PLAYERS_CHUNK, (route) => route.abort());
    await page.goto('/game-server/players');

    // The error page can show for a moment before the reload, so the count comes first
    await expect.poll(() => documents).toBe(2);
    await expect(page.getByTestId('page-error')).toBeVisible();
    await expect(page.locator('header')).toBeVisible();
    expect(documents).toBe(2);
  });
});
