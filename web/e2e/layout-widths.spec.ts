import { test, expect, type Locator, type Page } from './wide-font';
import {
  FIXTURE_GAME_VERSION,
  fetchOnNewConnection,
  pretendServerInstalled,
  serveConfigKey,
} from './config-js';
import { rawWorldsData, twoWorlds } from '../tests/worlds';

/**
 * E2E tests for page layouts at tablet and phone widths.
 *
 * Story 17.8 (FR191-FR193; VSS-dp1, VSS-uni, VSS-143):
 * - Installed mods: below `lg` (1024px) each mod is a card, so from 768 to 1023px, with the
 *   sidebar expanded or collapsed, nothing scrolls sideways and every control is inside the
 *   viewport; from 1024px the table is unchanged.
 * Story 18.4 (FR203-FR204; VSS-bgu, VSS-n2u):
 * - From 1024px the table fits its container with a long name, in both sidebar states: the
 *   Name column wraps (and the Update button may drop under the offered version), so the
 *   long-named mod's toggle and remove button are on screen. Where the table has room
 *   (AC 6), short names and Available cells stay on one line. Since Story 21.8 the table is
 *   never wider than 1280px, so the 63-character test name wraps at every width (it needs
 *   about 1327px) and its Update button drops under the offered version, as at 1440px with
 *   the sidebar expanded before; its controls stay on screen.
 * - Below `lg` the cards have a sort control that shares the `installedModsSort` preference
 *   with the table headers.
 * - Settings (`/config`): at 320-430px the four tabs wrap inside the content, so the page
 *   does not scroll sideways and every tab can be selected by click and by arrow keys.
 * - The Mods and Version page tab lists fit at 320 and 390px.
 * - Game Settings: from 1024px the title starts at the settings panel's left edge and the
 *   status badge ends at its right edge, inside the same centered 1280px width.
 * Story 21.8 (FR284; VSS-w85):
 * - With no `vs_ui_prefs` cookie the sidebar is collapsed (64px) at 768 and 900px and expanded
 *   (160px) from 1024px, follows resizes across 1024px, and the cookie says `auto`. The toggle
 *   stores the opposite of what is shown, which then holds at every width and after a reload;
 *   an old `sidebarCollapsed` cookie is migrated; UI Preferences sets Automatic, Expanded or
 *   Collapsed; the phone menu always shows the full sidebar with no toggle.
 * Story 21.8 (FR285; VSS-alx):
 * - At 1280, 1440, 1920 and 2560px in both sidebar states the page content is
 *   min(1280, width - sidebar - 48)px wide and centered right of the sidebar, on the
 *   Dashboard, Version, Game Settings, both Mods tabs and Settings; the header still spans
 *   from the sidebar to the window's right edge. The mod browser has four 308px columns at
 *   1920px; the Console keeps the full width; the mod detail page stays 896px, centered.
 * Story 21.7 (FR281, FR283; VSS-3ry, VSS-f9y):
 * - The Settings, Mods and Version tab buttons are at least 44px tall below 1024px, and as
 *   before from 1024px (list 36px). At 320-430px the Settings list's two rows sit inside the
 *   list and its panel starts below it.
 * - Scheduled Jobs: from 320 to 1023px, in both sidebar states, each job is a card with its
 *   four values labelled and nothing scrolls sideways; from 1024px the table is unchanged.
 * - Version: at 320-430px the table fits without scrolling; Channel and Status are hidden and
 *   the channel, "Latest" and "Installed" show under the version; "Select" is 44px tall below
 *   1024px and 32px from 1024px.
 * - Console: at 320-430px its controls wrap, so the page does not scroll sideways; its font
 *   size buttons are 44 by 44px below 1024px and 28px from 1024px (review).
 * Story 22.1 (FR288; VSS-bhw):
 * - Dashboard: at 320, 390, 768, 1024, 1440 and 2560px in both sidebar states, with the game
 *   shown as running and two players online (stubbed status and current metrics), the Players
 *   card shows 2, sits inside the viewport directly after the Uptime card, and nothing
 *   scrolls sideways.
 *
 * Story 32.5 (FR424; VSS-wshu, Epic 32 ADR-5 decision 5):
 * - The New world and Reset dialogs at 320 and 390px, with the World generation section open
 *   (the world options stubbed with long labels), have no sideways overflow, in the dialog
 *   or the document; since Story 33.3 with the World height, its warning, and two disagreeing
 *   worldgen recommendations (stubbed, with long names) in Mods from… and Reset. The
 *   `chromium-wide-font` project runs this spec and
 *   version-sort-and-close-buttons.spec.ts once more with a wide font forced (wide-font.ts).
 *
 * Story 37.2 (FR463; Epic 37 ADR-2): a page checked at several widths is loaded once and
 * resized (`atEachWidth`); each width is a step of the test. 390 and 1024px stay fresh loads.
 *
 * Reads only. The installed mods, their update status and the compatibility lookups are
 * stubbed with `page.route` (the three mods of installed-mods-phone.spec.ts), as are the
 * Version page's versions, its installed version and the Scheduled Jobs (Story 21.7), and the
 * running state and current metrics of the Players card (Story 22.1); every
 * write to the API is refused, so no mod or setting changes; the game server is neither
 * started nor stopped; no screenshot is taken. The sidebar state is the `vs_ui_prefs`
 * cookie of a fresh browser context: `{ sidebar: 'expanded' }` or `{ sidebar: 'collapsed' }`
 * (Story 21.8; with no choice the sidebar is collapsed below 1024px).
 *
 * Requirements:
 * - Docker stack on E2E_BASE_URL (default http://localhost:9080) with a serverconfig.json
 *   (for the Game Settings header), which the seeded stack and a stack with a game server
 *   both have (the pages are shown as installed by `pretendServerInstalled`), rebuilt
 *   from this branch: `just test-e2e-ci`, or `just docker restart`, then
 *   `cd web && bunx playwright test e2e/layout-widths.spec.ts` with VS_API_KEY_ADMIN
 *   exported (the Scheduled Jobs tab exists only for an Admin key).
 */

// API key from environment or default from docker-compose.dev.yaml
const API_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:9080';

const INSTALLED = '/game-server/mods/installed';
const HEIGHT = 900;

const LONG_NAME = 'An Extraordinarily Long Mod Name That Must Wrap Inside Its Card';

interface FakeMod {
  slug: string;
  name: string;
  version: string;
  enabled: boolean;
  /** Offered pre-release update, if any */
  offered?: string;
}

const OTHER_MODS: FakeMod[] = [
  { slug: 'oldmod', name: 'Old Mod', version: '2.3.4', enabled: true },
  { slug: 'offmod', name: 'Off Mod', version: '0.1.0', enabled: false },
];

const MODS: FakeMod[] = [
  {
    slug: 'longnamemod',
    name: LONG_NAME,
    version: '1.0.0-rc.12',
    enabled: true,
    offered: '1.0.0-rc.13',
  },
  ...OTHER_MODS,
];

// Story 18.4 review: the long name offering a longer version string than any of MODS
const LONG_VERSION_MODS: FakeMod[] = [
  {
    slug: 'longnamemod',
    name: LONG_NAME,
    version: '1.0.0-rc.12',
    enabled: true,
    offered: '10.10.10-rc.130',
  },
  ...OTHER_MODS,
];

// Story 18.4: short names only, one of them with an offered pre-release update
const SHORT_MODS: FakeMod[] = [
  { slug: 'shortmod', name: 'Short Mod', version: '1.4.0', enabled: true, offered: '1.5.0-rc.1' },
  ...OTHER_MODS,
];

const COMPATIBILITY: Record<string, { status: string; message: string; latest: string }> = {
  longnamemod: { status: 'compatible', message: 'Compatible with 1.22.7.', latest: '1.22.7' },
  oldmod: {
    status: 'incompatible',
    message: 'Last supported game version: 1.21.1.',
    latest: '1.21.1',
  },
  offmod: { status: 'compatible', message: 'Compatible with 1.22.7.', latest: '1.22.7' },
  shortmod: { status: 'compatible', message: 'Compatible with 1.22.7.', latest: '1.22.7' },
};

function updateStatus({ slug, name, version, offered }: FakeMod) {
  return {
    slug,
    name,
    installed_version: version,
    status: offered ? 'update_available' : 'up_to_date',
    offered_version: offered ?? null,
    offered_compatibility: offered ? 'compatible' : null,
    offered_prerelease: offered ? true : null,
    reason: null,
    checked_at: '2026-11-13T00:00:00Z',
    error: null,
  };
}

/** Admin key from /config.js, server shown as installed (19.7), every write refused. */
async function readOnly(page: Page) {
  await serveConfigKey(page, API_KEY);
  await pretendServerInstalled(page);
  await page.route('**/api/**', async (route) => {
    if (route.request().method() !== 'GET') {
      // Never let a write reach the server's data
      await route.fulfill({
        status: 500,
        json: { detail: { code: 'E2E_BLOCKED', message: 'read only' } },
      });
      return;
    }
    await route.fallback();
  });
}

/** Serve the installed mods, their update status and lookups (registered after readOnly, so it runs first). */
async function fakeInstalledMods(page: Page, mods: FakeMod[] = MODS) {
  await page.route(/\/api\/v1alpha1\/mods(\/[^?]*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace('/api/v1alpha1/mods', '');

    if (request.method() === 'GET' && path === '') {
      await route.fulfill({
        json: {
          status: 'ok',
          data: {
            mods: mods.map(({ slug, name, version, enabled }) => ({
              filename: `${slug}_${version}.zip`,
              slug,
              version,
              enabled,
              installed_at: '2026-11-13T00:00:00Z',
              asset_id: 0,
              name,
              authors: [],
              description: null,
              side: 'Both',
            })),
            pending_restart: false,
          },
        },
      });
      return;
    }

    if (request.method() === 'GET' && path === '/updates') {
      const updates = mods.map(updateStatus);
      await route.fulfill({
        json: {
          status: 'ok',
          data: {
            game_version: '1.22.7',
            checked_at: '2026-11-13T00:00:00Z',
            update_count: 1,
            mods: updates,
          },
        },
      });
      return;
    }

    const lookup = path.match(/^\/lookup\/([^/]+)$/);
    if (request.method() === 'GET' && lookup) {
      const slug = decodeURIComponent(lookup[1]);
      const mod = mods.find((item) => item.slug === slug);
      const compatibility = COMPATIBILITY[slug];
      if (!mod || !compatibility) {
        await route.fulfill({
          status: 404,
          json: { detail: { code: 'MOD_NOT_FOUND', message: slug } },
        });
        return;
      }
      await route.fulfill({
        json: {
          status: 'ok',
          data: {
            slug,
            urlalias: null,
            asset_id: 0,
            name: mod.name,
            author: 'Someone',
            description: null,
            latest_version: mod.version,
            downloads: 0,
            follows: 0,
            side: 'Both',
            compatibility: {
              status: compatibility.status,
              game_version: '1.22.7',
              mod_version: mod.version,
              message: compatibility.message,
              latest_supported_game_version: compatibility.latest,
            },
            logo_url: null,
            releases: [],
            tags: [],
            homepage_url: null,
            source_url: null,
            created: null,
            last_released: null,
          },
        },
      });
      return;
    }

    if (request.method() === 'PUT' && path.endsWith('/version')) {
      // Ask for confirmation, so the dialog opens and nothing is installed
      await route.fulfill({
        status: 409,
        json: {
          detail: {
            code: 'MOD_CONFIRMATION_REQUIRED',
            message: 'Confirmation required',
            details: { reasons: ['prerelease'] },
          },
        },
      });
      return;
    }

    await route.fallback();
  });
}

/** Elements inside the page content that scroll sideways, plus the document itself. */
async function horizontalOverflow(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const scrolling = [...document.querySelectorAll('main *')]
      .filter((element) => {
        const overflowX = getComputedStyle(element).overflowX;
        return (
          (overflowX === 'auto' || overflowX === 'scroll') &&
          element.scrollWidth > element.clientWidth
        );
      })
      .map((element) => element.getAttribute('data-testid') || element.tagName);
    return { document: root.scrollWidth - root.clientWidth, scrolling };
  });
}

async function documentOverflow(page: Page): Promise<number> {
  return (await horizontalOverflow(page)).document;
}

async function boxOf(locator: Locator, name: string) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`No box for ${name}`);
  return box;
}

/** The element's box lies inside [0, width] horizontally (a test ID or a locator). */
async function expectInsideViewport(page: Page, target: string | Locator, width: number) {
  const locator = typeof target === 'string' ? page.getByTestId(target) : target;
  const name = typeof target === 'string' ? target : String(target);
  const box = await boxOf(locator, name);
  expect(box.x, `${name} left at ${width}px`).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, `${name} right at ${width}px`).toBeLessThanOrEqual(width);
}

interface PageOptions {
  /** Stub the installed mods with `fixture` */
  mods?: boolean;
  fixture?: FakeMod[];
  /** Stub the Version page's versions (Story 21.7) */
  versions?: boolean;
  /** Stub the Scheduled Jobs (Story 21.7) */
  jobs?: boolean;
  /** Show this game version as installed (Story 21.7) */
  installed?: string;
  /** Stub the mod browser with eight mods (Story 21.8) */
  browse?: boolean;
  /** Show the game as running with two players online (Story 22.1) */
  players?: boolean;
}

/** A page in a fresh context with the sidebar chosen expanded or collapsed (vs_ui_prefs cookie). */
async function openPage(
  page: Page,
  width: number,
  collapsed: boolean,
  url: string,
  {
    mods = false,
    fixture = MODS,
    versions = false,
    jobs = false,
    installed,
    browse = false,
    players = false,
  }: PageOptions = {}
) {
  await page.context().addCookies([
    {
      name: 'vs_ui_prefs',
      value: encodeURIComponent(JSON.stringify({ sidebar: collapsed ? 'collapsed' : 'expanded' })),
      url: BASE_URL,
    },
  ]);
  await page.setViewportSize({ width, height: HEIGHT });
  await readOnly(page);
  if (mods) await fakeInstalledMods(page, fixture);
  if (versions) await fakeVersions(page);
  if (jobs) await fakeJobs(page);
  if (installed) await installedVersion(page, installed);
  if (browse) await fakeBrowse(page);
  if (players) await runningWithPlayers(page);
  await page.goto(url);
}

/**
 * Wait until the layout no longer moves: no transition runs (buttons, the header and the page's
 * margin animate their size when a breakpoint is crossed) and every element has kept its place
 * and size for three frames. A spinner never ends and is left out; offsets ignore its turning.
 * After 10 s it fails and names what still moves, instead of using up the test's time.
 */
async function layoutSettled(page: Page) {
  await page.evaluate(async () => {
    const name = (item: Element | null) =>
      item ? `<${item.tagName.toLowerCase()} class="${item.getAttribute('class') ?? ''}">` : '?';
    const animated = () =>
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.playState === 'running' &&
            animation.effect?.getComputedTiming().endTime !== Infinity
        )
        .map(({ effect }) => name(effect instanceof KeyframeEffect ? effect.target : null));
    const places = () =>
      new Map(
        [...document.querySelectorAll<HTMLElement>('body *')].map((item) => [
          item,
          [item.offsetLeft, item.offsetTop, item.offsetWidth, item.offsetHeight].join(),
        ])
      );
    const deadline = performance.now() + 10_000;
    let before = places();
    let unchanged = 0;
    while (unchanged < 3) {
      await new Promise(requestAnimationFrame);
      const now = places();
      const moved = [...now].filter(([item, place]) => before.get(item) !== place);
      const moving = [...animated(), ...moved.map(([item]) => name(item))];
      if (now.size < before.size) moving.push('an element that went away');
      if (moving.length > 0 && performance.now() > deadline) {
        throw new Error(`The layout still moves after 10 s: ${moving.slice(0, 5).join(', ')}`);
      }
      unchanged = moving.length === 0 ? unchanged + 1 : 0;
      before = now;
    }
  });
}

/** Change the width of a page that is open, scrolled back to its start as a fresh load is. */
async function resizeTo(page: Page, width: number) {
  await page.evaluate(() => {
    for (const element of document.querySelectorAll('*')) element.scrollTo(0, 0);
  });
  await page.setViewportSize({ width, height: page.viewportSize()?.height ?? HEIGHT });
  await layoutSettled(page);
}

interface WidthChecks {
  /** Load the page, at the first width only */
  open: (width: number) => Promise<void>;
  /** Everything checked, at every width */
  check: (width: number) => Promise<void>;
  /** Undo what `check` changed on the page, before the next width */
  restore?: () => Promise<void>;
}

/**
 * Load a page once and check it at each width (Story 37.2, Epic 37 ADR-2). Each width is a step,
 * so the report names the one that failed; the widths after it do not run.
 *
 * The first width is the fresh load, which covers the first render; the others are resizes. So
 * a list with 390 or 1024px starts with it, and a page with both has two lists.
 */
async function atEachWidth(
  page: Page,
  widths: readonly number[],
  { open, check, restore }: WidthChecks
) {
  for (const [index, width] of widths.entries()) {
    await test.step(`at ${width}px`, async () => {
      if (index === 0) {
        await open(width);
      } else {
        await restore?.();
        await resizeTo(page, width);
      }
      await check(width);
    });
  }
}

// Every page asks for the server's status again and again: drop requests still in flight when a
// test ends, or their stubs fail it
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

const SIDEBAR = [
  { collapsed: false, label: 'sidebar expanded' },
  { collapsed: true, label: 'sidebar collapsed' },
];

test.describe('Installed mods at every width (Story 17.8, AC 1-2)', () => {
  for (const { collapsed, label } of SIDEBAR) {
    test(`cards with every control inside the viewport below 1024px, ${label}`, async ({
      page,
    }) => {
      await atEachWidth(page, [390, 320, 430, 768, 900, 1023], {
        open: (width) => openPage(page, width, collapsed, INSTALLED, { mods: true }),
        check: async (width) => {
          await expect(page.getByTestId('installed-mod-cards')).toBeVisible({ timeout: 30_000 });
          await expect(page.getByTestId('mod-table')).toHaveCount(0);
          await expect(page.getByTestId('mod-update-button-longnamemod')).toBeVisible();

          expect(await horizontalOverflow(page)).toEqual({ document: 0, scrolling: [] });

          const card = page.getByTestId('installed-mod-card-longnamemod');
          await expectInsideViewport(page, card.getByText('v1.0.0-rc.12'), width);
          await expectInsideViewport(page, 'mod-update-button-longnamemod', width);
          await expectInsideViewport(
            page,
            page.getByTestId('installed-mod-card-offmod').locator('label'),
            width
          );
          await expectInsideViewport(page, 'mod-remove-longnamemod', width);
        },
      });
    });

    test(`the table from 1024px, ${label}`, async ({ page }) => {
      await atEachWidth(page, [1024, 1440, 1920], {
        open: (width) => openPage(page, width, collapsed, INSTALLED, { mods: true }),
        check: async () => {
          const table = page.getByTestId('mod-table');
          await expect(table).toBeVisible({ timeout: 30_000 });
          await expect(page.getByTestId('installed-mod-cards')).toHaveCount(0);
          for (const header of [
            'Name',
            'Version',
            'Available',
            'Side',
            'Compatibility',
            'Status',
          ]) {
            await expect(table.getByRole('columnheader', { name: header })).toBeVisible();
          }
          await expect(page.getByTestId(/^mod-row-/)).toHaveCount(3);

          // Story 18.4: no width scrolls, 1024px included
          expect(await horizontalOverflow(page)).toEqual({ document: 0, scrolling: [] });
        },
      });
    });
  }

  test('the Update action on a card opens the confirmation at 900px, sidebar expanded', async ({
    page,
  }) => {
    await openPage(page, 900, false, INSTALLED, { mods: true });

    await page.getByTestId('mod-update-button-longnamemod').click({ timeout: 30_000 });
    await expect(page.getByTestId('version-change-dialog')).toBeVisible();
    await page.getByTestId('version-change-cancel').click();
    await expect(page.getByTestId('version-change-dialog')).toHaveCount(0);
  });
});

/** Height of a test ID's box. */
async function heightOf(page: Page, testId: string): Promise<number> {
  return (await boxOf(page.getByTestId(testId), testId)).height;
}

/** Installed mods shows the table, with every update status rendered. */
async function expectTable(page: Page, fixture: FakeMod[]) {
  await expect(page.getByTestId('mod-table')).toBeVisible({ timeout: 30_000 });
  for (const mod of fixture) {
    await expect(page.getByTestId(`mod-update-${mod.slug}`)).toBeVisible({ timeout: 30_000 });
  }
}

/** Open Installed mods as the table. */
async function openTable(page: Page, width: number, collapsed: boolean, fixture: FakeMod[]) {
  await openPage(page, width, collapsed, INSTALLED, { mods: true, fixture });
  await expectTable(page, fixture);
}

/** Every name and Available cell on one line: names as tall as Off Mod's, Update beside its version. */
async function expectOneLine(page: Page, fixture: FakeMod[], where: string) {
  const oneLine = await heightOf(page, 'mod-detail-link-offmod');
  for (const mod of fixture) {
    expect(
      Math.abs((await heightOf(page, `mod-detail-link-${mod.slug}`)) - oneLine),
      `${mod.slug} name on one line, ${where}`
    ).toBeLessThanOrEqual(1);
    if (mod.offered) {
      const cell = await boxOf(
        page.getByTestId(`mod-update-${mod.slug}`),
        `mod-update-${mod.slug}`
      );
      const button = await boxOf(
        page.getByTestId(`mod-update-button-${mod.slug}`),
        `mod-update-button-${mod.slug}`
      );
      expect(
        Math.abs(button.y + button.height / 2 - (cell.y + cell.height / 2)),
        `${mod.slug} Update button beside its version, ${where}`
      ).toBeLessThanOrEqual(2);
    }
  }
}

test.describe('Installed mods table fits from 1024px (Story 18.4, AC 5-6)', () => {
  for (const { collapsed, label } of SIDEBAR) {
    test(`the long name wraps and its controls are on screen at 1024px, ${label}`, async ({
      page,
    }) => {
      await openTable(page, 1024, collapsed, MODS);

      expect(await horizontalOverflow(page)).toEqual({ document: 0, scrolling: [] });
      await expectInsideViewport(page, 'mod-toggle-longnamemod', 1024);
      await expectInsideViewport(page, 'mod-remove-longnamemod', 1024);
      expect(await heightOf(page, 'mod-detail-link-longnamemod')).toBeGreaterThan(
        await heightOf(page, 'mod-detail-link-offmod')
      );
    });

    test(`short names fit at 1024px, ${label}`, async ({ page }) => {
      await openTable(page, 1024, collapsed, SHORT_MODS);

      expect(await horizontalOverflow(page)).toEqual({ document: 0, scrolling: [] });
      await expectInsideViewport(page, 'mod-toggle-shortmod', 1024);
      await expectInsideViewport(page, 'mod-remove-shortmod', 1024);
    });

    // Story 18.4 review: the 1024px fit keeps a margin for a longer offered version
    test(`a long name with a long offered version fits at 1024px, ${label}`, async ({ page }) => {
      await openTable(page, 1024, collapsed, LONG_VERSION_MODS);

      await expect(page.getByTestId('mod-update-longnamemod')).toContainText('v10.10.10-rc.130');
      expect(await horizontalOverflow(page)).toEqual({ document: 0, scrolling: [] });
      await expectInsideViewport(page, 'mod-toggle-longnamemod', 1024);
      await expectInsideViewport(page, 'mod-remove-longnamemod', 1024);
    });

    test(`short names and the Available cell on one line from 1280px, ${label}`, async ({
      page,
    }) => {
      await atEachWidth(page, [1280, 1440, 1920], {
        open: (width) => openTable(page, width, collapsed, SHORT_MODS),
        check: async (width) => {
          await expectTable(page, SHORT_MODS);

          expect(await horizontalOverflow(page)).toEqual({ document: 0, scrolling: [] });
          await expectOneLine(page, SHORT_MODS, `${width}px, ${label}`);
        },
      });
    });
  }

  // AC 6, narrowed by Story 21.8: the table is at most 1280px wide, so the long name wraps
  // where it used to fit on one line (1440px collapsed, 1920px) and, as at 1440px expanded
  // (1232px) before the cap, its Update button drops under the offered version; its
  // controls stay on screen
  for (const { widths, collapsed, label } of [
    { widths: [1440, 1920], collapsed: true, label: 'sidebar collapsed' },
    { widths: [1920], collapsed: false, label: 'sidebar expanded' },
  ]) {
    test(`the long name wraps inside the 1280px table at ${widths.join(' and ')}px, ${label}`, async ({
      page,
    }) => {
      await atEachWidth(page, widths, {
        open: (width) => openTable(page, width, collapsed, MODS),
        check: async (width) => {
          await expectTable(page, MODS);

          expect(await horizontalOverflow(page)).toEqual({ document: 0, scrolling: [] });
          await expectInsideViewport(page, 'mod-toggle-longnamemod', width);
          await expectInsideViewport(page, 'mod-remove-longnamemod', width);
          expect(await heightOf(page, 'mod-detail-link-longnamemod')).toBeGreaterThan(
            await heightOf(page, 'mod-detail-link-offmod')
          );
          await expectInsideViewport(page, 'mod-update-button-longnamemod', width);
        },
      });
    });
  }
});

/** Card slugs in display order. */
async function cardOrder(page: Page): Promise<string[]> {
  const ids = await page
    .getByTestId(/^installed-mod-card-/)
    .evaluateAll((cards) => cards.map((card) => card.getAttribute('data-testid') ?? ''));
  return ids.map((id) => id.replace('installed-mod-card-', ''));
}

/** Table row slugs in display order. */
async function rowOrder(page: Page): Promise<string[]> {
  const ids = await page
    .getByTestId(/^mod-row-/)
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-testid') ?? ''));
  return ids.map((id) => id.replace('mod-row-', ''));
}

async function expectSortControl(page: Page, column: string, direction: string) {
  await expect(page.getByTestId('installed-mods-sort-column')).toHaveText(column);
  await expect(page.getByTestId('installed-mods-sort-direction')).toHaveText(direction);
}

const BY_NAME = ['longnamemod', 'offmod', 'oldmod'];
const BY_VERSION = ['offmod', 'longnamemod', 'oldmod'];

test.describe('Sort control above the installed mod cards (Story 18.4, AC 1-4)', () => {
  for (const { width, collapsed, label } of [
    { width: 900, collapsed: false, label: 'sidebar expanded' },
    { width: 390, collapsed: false, label: 'phone' },
  ]) {
    test(`sorts the cards and shares the sort with the table at ${width}px, ${label}`, async ({
      page,
    }) => {
      await openPage(page, width, collapsed, INSTALLED, { mods: true });
      await expect(page.getByTestId('installed-mod-cards')).toBeVisible({ timeout: 30_000 });

      const control = page.getByTestId('installed-mods-sort');
      await expect(control).toBeVisible();
      await expectInsideViewport(page, 'installed-mods-sort-column', width);
      await expectInsideViewport(page, 'installed-mods-sort-direction', width);
      await expect(page.getByRole('combobox', { name: 'Sort by' })).toBeVisible();
      await expectSortControl(page, 'Name', 'Ascending');
      expect(await cardOrder(page)).toEqual(BY_NAME);

      await page.getByTestId('installed-mods-sort-column').click();
      const options = page.getByRole('option');
      await expect(options).toHaveText(['Name', 'Version', 'Status']);
      await page.getByTestId('installed-mods-sort-option-version').click();
      await expectSortControl(page, 'Version', 'Ascending');
      expect(await cardOrder(page)).toEqual(BY_VERSION);

      await page.getByTestId('installed-mods-sort-direction').click();
      await expectSortControl(page, 'Version', 'Descending');
      expect(await cardOrder(page)).toEqual([...BY_VERSION].reverse());

      await page.reload();
      await expect(page.getByTestId('installed-mod-cards')).toBeVisible({ timeout: 30_000 });
      await expectSortControl(page, 'Version', 'Descending');
      expect(await cardOrder(page)).toEqual([...BY_VERSION].reverse());

      await page.setViewportSize({ width: 1024, height: HEIGHT });
      const table = page.getByTestId('mod-table');
      await expect(table).toBeVisible();
      await expect(control).toHaveCount(0);
      expect(await rowOrder(page)).toEqual([...BY_VERSION].reverse());
      await expect(
        table.getByRole('columnheader', { name: 'Version' }).locator('.lucide-chevron-down')
      ).toHaveCount(1);

      await table
        .getByRole('columnheader', { name: 'Name' })
        .getByRole('button', { name: 'Name' })
        .click();
      expect(await rowOrder(page)).toEqual(BY_NAME);
      await page.setViewportSize({ width, height: HEIGHT });
      await expect(control).toBeVisible();
      await expectSortControl(page, 'Name', 'Ascending');
      expect(await cardOrder(page)).toEqual(BY_NAME);
    });
  }
});

// Story 29.2: the File Manager tab is now the Game Server page Config Files
const CONFIG_TABS = ['ui-preferences', 'api-settings', 'scheduled-jobs'];

/** Back to the tab a fresh load of Settings shows, with nothing focused. */
async function showFirstSettingsTab(page: Page) {
  const trigger = page.getByTestId('ui-preferences-tab');
  await trigger.click();
  await expect(page.getByTestId('ui-preferences-panel')).toBeVisible();
  await trigger.blur();
}

test.describe('Settings tabs on phones (Story 17.8, AC 3)', () => {
  // Below md the sidebar is a sheet, so its state does not matter
  test('every tab fits and can be selected by click', async ({ page }) => {
    await atEachWidth(page, [390, 320, 430], {
      open: (width) => openPage(page, width, false, '/config'),
      check: async (width) => {
        await expect(page.getByTestId('ui-preferences-panel')).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId('scheduled-jobs-tab')).toBeVisible();

        expect(await documentOverflow(page)).toBe(0);
        for (const tab of CONFIG_TABS) {
          await expectInsideViewport(page, `${tab}-tab`, width);
        }

        for (const tab of CONFIG_TABS) {
          const trigger = page.getByTestId(`${tab}-tab`);
          await trigger.click();
          await expect(trigger).toHaveAttribute('aria-selected', 'true');
          await expect(page.getByTestId(`${tab}-panel`)).toBeVisible({ timeout: 30_000 });
          await expectInsideViewport(page, `${tab}-tab`, width);
          expect(await documentOverflow(page), `document overflow on ${tab}`).toBe(0);
        }
      },
      restore: () => showFirstSettingsTab(page),
    });
  });

  test('the arrow keys select each tab', async ({ page }) => {
    await atEachWidth(page, [390, 320, 430], {
      open: (width) => openPage(page, width, false, '/config'),
      check: async (width) => {
        await expect(page.getByTestId('ui-preferences-panel')).toBeVisible({ timeout: 30_000 });
        await expect(page.getByTestId('scheduled-jobs-tab')).toBeVisible();

        await page.getByTestId('ui-preferences-tab').focus();
        for (const tab of CONFIG_TABS.slice(1)) {
          await page.keyboard.press('ArrowRight');
          const trigger = page.getByTestId(`${tab}-tab`);
          await expect(trigger).toBeFocused();
          await expect(trigger).toHaveAttribute('aria-selected', 'true');
          await expectInsideViewport(page, `${tab}-tab`, width);
        }
        expect(await documentOverflow(page)).toBe(0);
      },
      restore: () => showFirstSettingsTab(page),
    });
  });
});

test.describe('Other tab lists on phones (Story 17.8, AC 4)', () => {
  test('the Mods tabs fit', async ({ page }) => {
    await atEachWidth(page, [390, 320], {
      open: (width) => openPage(page, width, false, INSTALLED, { mods: true }),
      check: async (width) => {
        await expect(page.getByTestId('installed-mod-cards')).toBeVisible({ timeout: 30_000 });

        expect(await documentOverflow(page)).toBe(0);
        await expectInsideViewport(
          page,
          page.locator('[data-testid="mods-page"] [data-slot="tabs-list"]'),
          width
        );
      },
    });
  });

  test('the Version page channel tabs fit', async ({ page }) => {
    await atEachWidth(page, [390, 320], {
      open: (width) => openPage(page, width, false, '/game-server/version'),
      check: async (width) => {
        await expect(page.getByTestId('channel-filter-tabs')).toBeVisible({ timeout: 30_000 });

        expect(await documentOverflow(page)).toBe(0);
        await expectInsideViewport(page, 'channel-filter-tabs', width);
      },
    });
  });
});

/** The Version page's four versions (Story 21.7); the vendor's list is empty in CI's first pass. */
const VERSIONS = [
  { version: '1.22.7', channel: 'stable', isLatest: true },
  { version: '1.22.7-rc.12', channel: 'unstable', isLatest: false },
  { version: '1.22.6', channel: 'stable', isLatest: false },
  { version: '1.21.6-pre.1', channel: 'unstable', isLatest: false },
];

/** Serve the version list, filtered by `?channel=` (registered after readOnly, so it runs first). */
async function fakeVersions(page: Page) {
  await page.route(/\/api\/v1alpha1\/versions(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    const channel = new URL(route.request().url()).searchParams.get('channel');
    const versions = VERSIONS.filter((item) => !channel || item.channel === channel).map(
      ({ version, channel: itemChannel, isLatest }) => ({
        version,
        filename: `vs_server_linux-x64_${version}.tar.gz`,
        filesize: '40.2 MB',
        md5: '0'.repeat(32),
        cdn_url: `https://cdn.example.com/${itemChannel}/${version}`,
        local_url: `/downloads/${itemChannel}/${version}`,
        is_latest: isLatest,
        channel: itemChannel,
      })
    );
    await route.fulfill({
      json: {
        status: 'ok',
        data: { versions, total: versions.length, cached: true, cached_at: null },
      },
    });
  });
}

/** Three Scheduled Jobs (Story 21.7): a long job ID and a cron schedule must wrap in a card. */
const JOBS = [
  {
    id: 'mod_cache_refresh',
    next_run_time: '2026-11-17T12:00:00Z',
    trigger_type: 'interval',
    trigger_details: 'every 3600 seconds',
  },
  {
    id: 'server_versions_check',
    next_run_time: null,
    trigger_type: 'cron',
    trigger_details: "cron[hour='*/6', minute='0']",
  },
  {
    id: 'mod_update_check',
    next_run_time: '2026-11-17T18:00:00Z',
    trigger_type: 'interval',
    trigger_details: 'every 21600 seconds',
  },
];

/** Serve the Scheduled Jobs (registered after readOnly, so it runs first). */
async function fakeJobs(page: Page) {
  await page.route(/\/api\/v1alpha1\/jobs(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({ json: { status: 'ok', data: { jobs: JOBS } } });
  });
}

/**
 * Show `version` as the installed game version on every stack, so the latest row is also the
 * installed row (registered after pretendServerInstalled, so it runs first).
 */
async function installedVersion(page: Page, version: string) {
  await page.route('**/api/v1alpha1/server/status', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    const response = await fetchOnNewConnection(route);
    const body: { data?: Record<string, unknown> } = await response.json();
    body.data = { ...body.data, state: 'installed', version };
    await route.fulfill({ response, json: body });
  });
}

/**
 * Show the game as running with two players online (Story 22.1): the page's server status
 * says running, and the current metrics carry `playersOnline: 2` (registered after
 * pretendServerInstalled, so it runs first). Nothing is started; writes stay refused.
 */
async function runningWithPlayers(page: Page) {
  await page.route('**/api/v1alpha1/server/status', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    const response = await fetchOnNewConnection(route);
    const body: { data?: Record<string, unknown> } = await response.json();
    body.data = {
      ...body.data,
      state: 'running',
      version: FIXTURE_GAME_VERSION,
      uptimeSeconds: 3600,
    };
    await route.fulfill({ response, json: body });
  });
  await page.route('**/api/v1alpha1/metrics/current', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      json: {
        status: 'ok',
        data: {
          timestamp: new Date().toISOString(),
          apiMemoryMb: 100,
          apiCpuPercent: 1,
          gameMemoryMb: 500,
          gameCpuPercent: 5,
          playersOnline: 2,
        },
      },
    });
  });
}

/** Tab heights at every width below lg (Story 21.7, AC 1). */
const TAB_WIDTHS = [
  { widths: [390, 320, 430, 768, 1023], collapsed: false, label: 'sidebar expanded' },
  { widths: [768, 1023], collapsed: true, label: 'sidebar collapsed' },
];

interface TabList {
  name: string;
  url: string;
  /** Selector of the tab list */
  list: string;
  /** Test ID that shows the page is ready */
  ready: string;
  triggers: string[];
  options: PageOptions;
}

/** The three tab lists: where each is, what to wait for, and its triggers. */
const TAB_LISTS: TabList[] = [
  {
    name: 'Settings',
    url: '/config',
    list: '[data-testid="settings-page"] [data-slot="tabs-list"]',
    ready: 'scheduled-jobs-tab',
    triggers: CONFIG_TABS.map((tab) => `${tab}-tab`),
    options: {},
  },
  {
    name: 'Mods',
    url: INSTALLED,
    list: '[data-testid="mods-page"] [data-slot="tabs-list"]',
    ready: 'installed-tab',
    triggers: ['installed-tab', 'browse-tab'],
    options: { mods: true },
  },
  {
    name: 'Version channel filter',
    url: '/game-server/version',
    list: '[data-testid="channel-filter-tabs"]',
    ready: 'version-table',
    triggers: ['channel-filter-all', 'channel-filter-stable', 'channel-filter-unstable'],
    options: { versions: true },
  },
];

/** The page with the tab list is ready. */
async function expectTabList(page: Page, tabList: TabList) {
  await expect(page.getByTestId(tabList.ready)).toBeVisible({ timeout: 30_000 });
}

/** Open a page with one of the three tab lists, its data stubbed. */
async function openTabList(page: Page, width: number, collapsed: boolean, tabList: TabList) {
  await openPage(page, width, collapsed, tabList.url, tabList.options);
  await expectTabList(page, tabList);
}

test.describe('Tab heights (Story 21.7, AC 1-2)', () => {
  for (const tabList of TAB_LISTS) {
    for (const { widths, collapsed, label } of TAB_WIDTHS) {
      test(`${tabList.name} tabs are at least 44px tall below 1024px, ${label}`, async ({
        page,
      }) => {
        await atEachWidth(page, widths, {
          open: (width) => openTabList(page, width, collapsed, tabList),
          check: async (width) => {
            await expectTabList(page, tabList);

            for (const trigger of tabList.triggers) {
              const box = await boxOf(page.getByTestId(trigger), trigger);
              expect(box.height, `${trigger} height at ${width}px`).toBeGreaterThanOrEqual(44);
              await expectInsideViewport(page, trigger, width);
            }
            expect(await documentOverflow(page)).toBe(0);
          },
        });
      });
    }

    test(`${tabList.name} tabs are as before at 1024px`, async ({ page }) => {
      await openTabList(page, 1024, false, tabList);

      const list = await boxOf(page.locator(tabList.list), `${tabList.name} tab list`);
      expect(list.height).toBe(36);
      for (const trigger of tabList.triggers) {
        const box = await boxOf(page.getByTestId(trigger), trigger);
        expect(box.height, `${trigger} height at 1024px`).toBeLessThan(36);
      }
    });
  }

  // Below md the sidebar is a sheet, so its state does not matter
  test('the Settings tabs wrap inside their list on phones', async ({ page }) => {
    await atEachWidth(page, [390, 320, 430], {
      open: (width) => openTabList(page, width, false, TAB_LISTS[0]),
      check: async () => {
        await expectTabList(page, TAB_LISTS[0]);
        const listLocator = page.locator(TAB_LISTS[0].list);
        const activePanel = page.locator(
          '[data-testid="settings-page"] [data-slot="tabs-content"][data-state="active"]'
        );

        const list = await boxOf(listLocator, 'Settings tab list');
        // Story 29.2: with three tabs the list may fit one row at 430px; whatever the rows,
        // every tab stays inside it
        for (const trigger of TAB_LISTS[0].triggers) {
          const box = await boxOf(page.getByTestId(trigger), trigger);
          expect(box.x, `${trigger} left`).toBeGreaterThanOrEqual(list.x);
          expect(box.x + box.width, `${trigger} right`).toBeLessThanOrEqual(list.x + list.width);
          expect(box.y, `${trigger} top`).toBeGreaterThanOrEqual(list.y);
          expect(box.y + box.height, `${trigger} bottom`).toBeLessThanOrEqual(list.y + list.height);
        }
        const panel = await boxOf(activePanel, 'active panel');
        expect(panel.y, 'panel below the list').toBeGreaterThanOrEqual(list.y + list.height);

        await page.getByTestId('scheduled-jobs-tab').click();
        await expect(page.getByTestId('scheduled-jobs-tab')).toHaveAttribute(
          'aria-selected',
          'true'
        );
        const lastPanel = await boxOf(activePanel, 'active panel after the last tab');
        const listAfter = await boxOf(listLocator, 'Settings tab list');
        expect(lastPanel.y, 'panel below the list').toBeGreaterThanOrEqual(
          listAfter.y + listAfter.height
        );
        expect(await documentOverflow(page)).toBe(0);
      },
      restore: () => showFirstSettingsTab(page),
    });
  });
});

/** Every width below lg in both sidebar states (Story 21.7, AC 6). */
const BELOW_LG = [390, 320, 430, 768, 1023];

test.describe('Scheduled Jobs below lg (Story 21.7, AC 6)', () => {
  for (const { collapsed, label } of SIDEBAR) {
    test(`each job is a card below 1024px, ${label}`, async ({ page }) => {
      await atEachWidth(page, BELOW_LG, {
        open: (width) => openPage(page, width, collapsed, '/config', { jobs: true }),
        check: async () => {
          await page.getByTestId('scheduled-jobs-tab').click({ timeout: 30_000 });

          await expect(page.getByTestId('job-cards')).toBeVisible({ timeout: 30_000 });
          await expect(page.getByTestId('jobs-table')).toHaveCount(0);
          const cards = page.getByTestId(/^job-card-/);
          await expect(cards).toHaveCount(JOBS.length);
          for (const job of JOBS) {
            const card = page.getByTestId(`job-card-${job.id}`);
            for (const label of ['Job Name', 'Schedule', 'Next Run', 'Trigger']) {
              await expect(card.getByText(label, { exact: true })).toBeVisible();
            }
            const cardBox = await boxOf(card, `job-card-${job.id}`);
            for (const prefix of ['job-name', 'job-schedule', 'job-next-run', 'job-trigger']) {
              const value = await boxOf(card.getByTestId(`${prefix}-${job.id}`), prefix);
              expect(value.x, `${prefix}-${job.id} left`).toBeGreaterThanOrEqual(cardBox.x);
              expect(value.x + value.width, `${prefix}-${job.id} right`).toBeLessThanOrEqual(
                cardBox.x + cardBox.width
              );
            }
          }
          await expect(page.getByTestId('job-next-run-server_versions_check')).toHaveText('Never');
          expect(await horizontalOverflow(page)).toEqual({ document: 0, scrolling: [] });
        },
        restore: () => showFirstSettingsTab(page),
      });
    });

    test(`the table at 1024px, ${label}`, async ({ page }) => {
      await openPage(page, 1024, collapsed, '/config', { jobs: true });
      await page.getByTestId('scheduled-jobs-tab').click({ timeout: 30_000 });

      const table = page.getByTestId('jobs-table');
      await expect(table).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('job-cards')).toHaveCount(0);
      for (const header of ['Job Name', 'Schedule', 'Next Run', 'Trigger']) {
        await expect(table.getByRole('columnheader', { name: header })).toBeVisible();
      }
    });
  }
});

/** The Version page shows the four versions, 1.22.7 installed. */
async function expectVersions(page: Page) {
  await expect(page.getByTestId('version-table')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('version-table-installed-1.22.7')).toHaveCount(1);
}

/** Open the Version page with the four versions, 1.22.7 installed. */
async function openVersions(page: Page, width: number, collapsed: boolean) {
  await openPage(page, width, collapsed, '/game-server/version', {
    versions: true,
    installed: '1.22.7',
  });
  await expectVersions(page);
}

test.describe('Version table on phones (Story 21.7, AC 7)', () => {
  // Below md the sidebar is a sheet, so its state does not matter
  test("the table fits and shows each row's channel", async ({ page }) => {
    await atEachWidth(page, [390, 320, 430], {
      open: (width) => openVersions(page, width, false),
      check: async (width) => {
        await expectVersions(page);

        expect(await horizontalOverflow(page)).toEqual({ document: 0, scrolling: [] });
        await expect(page.getByTestId('version-table-header-channel')).toBeHidden();
        await expect(page.getByTestId('version-table-header-status')).toBeHidden();
        for (const { version, channel } of VERSIONS) {
          await expect(page.getByTestId(`version-table-inline-channel-${version}`)).toHaveText(
            channel === 'stable' ? 'Stable' : 'Unstable'
          );
          const select = page.getByTestId(`version-table-select-${version}`);
          expect((await boxOf(select, version)).height).toBeGreaterThanOrEqual(44);
          await expectInsideViewport(page, select, width);
        }
        await expect(page.getByTestId('version-table-inline-latest-1.22.7')).toBeVisible();
        await expect(page.getByTestId('version-table-inline-installed-1.22.7')).toBeVisible();
      },
    });
  });

  for (const { collapsed, label } of SIDEBAR) {
    test(`the Channel column is back at 768px, ${label}`, async ({ page }) => {
      await openVersions(page, 768, collapsed);

      await expect(page.getByTestId('version-table-header-channel')).toBeVisible();
      await expect(page.getByTestId('version-table-inline-channel-1.22.7')).toBeHidden();
      expect(await horizontalOverflow(page)).toEqual({ document: 0, scrolling: [] });
      const select = page.getByTestId('version-table-select-1.22.7');
      expect((await boxOf(select, 'Select')).height).toBeGreaterThanOrEqual(44);
    });
  }

  test('the Select button is 32px tall at 1024px', async ({ page }) => {
    await openVersions(page, 1024, false);

    const select = page.getByTestId('version-table-select-1.22.7');
    expect((await boxOf(select, 'Select')).height).toBe(32);
  });
});

test.describe('Console header on phones (Story 21.7, AC 8)', () => {
  // Measured before the fix: the document scrolled 170, 100 and 60px sideways
  test("the console's controls wrap inside the page", async ({ page }) => {
    await atEachWidth(page, [390, 320, 430], {
      open: (width) => openPage(page, width, false, '/game-server/console'),
      check: async (width) => {
        await expect(page.getByTestId('console-panel')).toBeVisible({ timeout: 30_000 });

        expect(await documentOverflow(page)).toBe(0);
        await expectInsideViewport(page, 'source-selector', width);
        await expectInsideViewport(page, 'console-font-increase', width);
        // Story 21.7 review: the font size buttons are 44 by 44px below lg
        for (const button of ['console-font-decrease', 'console-font-increase']) {
          await expectInsideViewport(page, button, width);
          const box = await boxOf(page.getByTestId(button), button);
          expect(box.height, `${button} height at ${width}px`).toBeGreaterThanOrEqual(44);
          expect(box.width, `${button} width at ${width}px`).toBeGreaterThanOrEqual(44);
        }
        await expectInsideViewport(
          page,
          page.getByTestId('console-page').getByRole('button', { name: /restart/i }),
          width
        );
      },
    });
  });
});

test('the console font size buttons are 28px from 1024px (Story 21.7 review)', async ({ page }) => {
  await openPage(page, 1024, false, '/game-server/console');
  await expect(page.getByTestId('console-panel')).toBeVisible({ timeout: 30_000 });

  for (const button of ['console-font-decrease', 'console-font-increase']) {
    const box = await boxOf(page.getByTestId(button), button);
    expect(box.height, `${button} height`).toBe(28);
    expect(box.width, `${button} width`).toBe(28);
  }
  expect(await documentOverflow(page)).toBe(0);
});

test.describe('Game Settings title row on wide screens (Story 17.8, AC 5)', () => {
  for (const { collapsed, label } of SIDEBAR) {
    test(`title and badge line up with the panel from 1024px, ${label}`, async ({ page }) => {
      await atEachWidth(page, [1024, 1440, 1600, 1920], {
        open: (width) => openPage(page, width, collapsed, '/game-server/settings'),
        check: async () => {
          const header = page.getByTestId('settings-page-header');
          await expect(header).toBeVisible({ timeout: 30_000 });
          const layout = page.getByTestId('game-config-layout');
          await expect(layout).toBeVisible({ timeout: 30_000 });

          const title = await boxOf(header.locator('h1'), 'title');
          const badge = await boxOf(header.locator(':scope > :last-child'), 'status badge');
          const panel = await boxOf(layout, 'game-config-layout');

          expect(Math.abs(title.x - panel.x), 'title left vs panel left').toBeLessThanOrEqual(1);
          expect(
            Math.abs(badge.x + badge.width - (panel.x + panel.width)),
            'badge right vs panel right'
          ).toBeLessThanOrEqual(1);
          expect(panel.width).toBeLessThanOrEqual(1280);
          expect(await documentOverflow(page)).toBe(0);
        },
      });
    });
  }
});

test.describe('Game Settings uses the page width (after Story 21.8)', () => {
  // The page used to pad itself inside Layout's padding, so its panel was 24px narrower on
  // each side than every other page from 1024px (16px below), and 1232px under the cap.
  for (const { widths, collapsed, label } of [
    { widths: [390], collapsed: false, label: 'at 390px, phone' },
    ...SIDEBAR.map(({ collapsed, label }) => ({
      widths: [1024, 1440, 1920, 2560],
      collapsed,
      label: `from 1024px, ${label}`,
    })),
  ]) {
    test(`the panel spans the page content ${label}`, async ({ page }) => {
      await atEachWidth(page, widths, {
        open: (width) => openPage(page, width, collapsed, '/game-server/settings'),
        check: async () => {
          const layout = page.getByTestId('game-config-layout');
          await expect(layout).toBeVisible({ timeout: 30_000 });

          const content = await boxOf(page.getByTestId('page-content'), 'page-content');
          const panel = await boxOf(layout, 'game-config-layout');
          expect(Math.abs(panel.x - content.x), 'panel left vs content left').toBeLessThanOrEqual(
            1
          );
          expect(
            Math.abs(panel.x + panel.width - (content.x + content.width)),
            'panel right vs content right'
          ).toBeLessThanOrEqual(1);
          expect(await documentOverflow(page)).toBe(0);
        },
      });
    });
  }
});

/** The fixed sidebar's width now. */
async function sidebarWidth(page: Page): Promise<number> {
  return (await boxOf(page.getByTestId('desktop-sidebar'), 'desktop-sidebar')).width;
}

/** Wait for the fixed sidebar's 300ms width animation to end at `width`. */
async function expectSidebarWidth(page: Page, width: number) {
  await expect.poll(() => sidebarWidth(page)).toBe(width);
}

/** The context's vs_ui_prefs cookie, parsed. */
async function prefsCookie(page: Page): Promise<unknown> {
  const cookie = (await page.context().cookies(BASE_URL)).find(
    (item) => item.name === 'vs_ui_prefs'
  );
  if (!cookie) throw new Error('No vs_ui_prefs cookie');
  return JSON.parse(decodeURIComponent(cookie.value));
}

/** The raw vs_ui_prefs cookie, or undefined: it is written only when a preference changes. */
async function rawPrefsCookie(page: Page): Promise<string | undefined> {
  const cookies = await page.context().cookies(BASE_URL);
  return cookies.find((item) => item.name === 'vs_ui_prefs')?.value;
}

/** The cookie says `sidebar` and has no `sidebarCollapsed` key. */
async function expectStoredSidebar(page: Page, sidebar: string) {
  await expect.poll(() => prefsCookie(page)).toMatchObject({ sidebar });
  expect(await prefsCookie(page)).not.toHaveProperty('sidebarCollapsed');
}

/** Add a vs_ui_prefs cookie to the fresh context. */
async function addPrefsCookie(page: Page, prefs: Record<string, unknown>) {
  await page
    .context()
    .addCookies([
      { name: 'vs_ui_prefs', value: encodeURIComponent(JSON.stringify(prefs)), url: BASE_URL },
    ]);
}

/** Open the Dashboard at `width` with whatever cookie the context has (none unless added). */
async function openFresh(page: Page, width: number, url = '/') {
  await page.setViewportSize({ width, height: HEIGHT });
  await readOnly(page);
  await page.goto(url);
  await expect(page.getByTestId('desktop-sidebar')).toBeVisible({ timeout: 30_000 });
}

test.describe('Sidebar default and choice (Story 21.8)', () => {
  // S1: no animation on the first load, so the width is read as soon as the sidebar shows
  for (const { width, expected } of [
    { width: 768, expected: 64 },
    { width: 900, expected: 64 },
    { width: 1024, expected: 160 },
    { width: 1440, expected: 160 },
  ]) {
    test(`a fresh browser shows the sidebar ${expected}px wide at ${width}px (AC 1)`, async ({
      page,
    }) => {
      await openFresh(page, width);

      expect(await sidebarWidth(page)).toBe(expected);
      expect(await rawPrefsCookie(page)).toBeUndefined();
    });
  }

  test('with no choice the sidebar follows the width across 1024px (AC 2)', async ({ page }) => {
    await openFresh(page, 900);
    expect(await sidebarWidth(page)).toBe(64);

    await page.setViewportSize({ width: 1100, height: HEIGHT });
    await expectSidebarWidth(page, 160);
    await page.setViewportSize({ width: 900, height: HEIGHT });
    await expectSidebarWidth(page, 64);

    expect(await rawPrefsCookie(page)).toBeUndefined();
  });

  test('a choice made with the toggle holds at every width and after a reload (AC 3)', async ({
    page,
  }) => {
    await openFresh(page, 900);
    expect(await sidebarWidth(page)).toBe(64);

    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await expectSidebarWidth(page, 160);
    await expectStoredSidebar(page, 'expanded');
    await page.reload();
    await expect(page.getByTestId('desktop-sidebar')).toBeVisible({ timeout: 30_000 });
    expect(await sidebarWidth(page)).toBe(160);

    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expectSidebarWidth(page, 64);
    await expectStoredSidebar(page, 'collapsed');
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
    expect(await sidebarWidth(page)).toBe(64);
    await page.reload();
    await expect(page.getByTestId('desktop-sidebar')).toBeVisible({ timeout: 30_000 });
    expect(await sidebarWidth(page)).toBe(64);
  });

  test('an old cookie with sidebarCollapsed: true stays collapsed (AC 4)', async ({ page }) => {
    await addPrefsCookie(page, { sidebarCollapsed: true });
    await openFresh(page, 1440);

    expect(await sidebarWidth(page)).toBe(64);
    // The next change writes the new key in place of the old one
    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await expectStoredSidebar(page, 'expanded');
  });

  test('an old cookie with sidebarCollapsed: false follows the width (AC 5)', async ({ page }) => {
    await addPrefsCookie(page, { sidebarCollapsed: false });
    await openFresh(page, 900);

    expect(await sidebarWidth(page)).toBe(64);
    await page.setViewportSize({ width: 1440, height: HEIGHT });
    await expectSidebarWidth(page, 160);
    // The next change writes the new key in place of the old one
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await expectStoredSidebar(page, 'collapsed');
  });

  test('UI Preferences sets Automatic, Expanded or Collapsed (AC 7)', async ({ page }) => {
    await addPrefsCookie(page, { sidebar: 'collapsed' });
    await openFresh(page, 1440, '/config');
    await expect(page.getByTestId('ui-preferences-panel')).toBeVisible({ timeout: 30_000 });

    await expect(page.getByTestId('sidebar-collapsed')).toHaveAttribute('aria-pressed', 'true');
    expect(await sidebarWidth(page)).toBe(64);

    await page.getByTestId('sidebar-auto').click();
    await expectSidebarWidth(page, 160);
    await expectStoredSidebar(page, 'auto');
    await expect(page.getByTestId('sidebar-auto')).toHaveAttribute('aria-pressed', 'true');

    await page.setViewportSize({ width: 900, height: HEIGHT });
    await expectSidebarWidth(page, 64);

    await page.getByTestId('sidebar-expanded').click();
    await expectSidebarWidth(page, 160);
    await expectStoredSidebar(page, 'expanded');
  });

  for (const { cookie, label } of [
    { cookie: { sidebar: 'collapsed' }, label: 'stored collapsed' },
    { cookie: null, label: 'no cookie' },
  ]) {
    test(`the phone menu shows the full sidebar with no toggle, ${label} (AC 8)`, async ({
      page,
    }) => {
      if (cookie) await addPrefsCookie(page, cookie);
      await page.setViewportSize({ width: 390, height: HEIGHT });
      await readOnly(page);
      await page.goto('/');

      await page.getByRole('button', { name: 'Open menu' }).click({ timeout: 30_000 });
      const sheet = page.getByRole('dialog', { name: 'Navigation menu' });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByRole('link', { name: 'Dashboard' })).toContainText('Dashboard');
      await expect(sheet.getByRole('link', { name: 'VSManager' })).toContainText('VSManager');
      // The sheet is 256px wide; the sidebar fills it but for the sheet's 1px border
      await expect.poll(async () => (await boxOf(sheet, 'sheet')).width).toBe(256);
      await expect(sheet.locator('aside')).toHaveCount(0);
      // Polled: while the sheet slides in, rounding can make it 254.99999
      const sidebar = sheet.getByTestId('sidebar-root');
      await expect
        .poll(async () => (await boxOf(sidebar, 'sheet sidebar')).width)
        .toBeGreaterThanOrEqual(255);
      await expect(sheet.getByTestId('sidebar-toggle')).toHaveCount(0);
    });
  }
});

/** Eight made-up mods for the browser (Story 21.8): no logo, so no image is requested. */
const BROWSE_MODS = Array.from({ length: 8 }, (_, index) => ({
  slug: `widthmod${index + 1}`,
  mod_ids: [`widthmod${index + 1}`],
  urlalias: `widthmod${index + 1}`,
  asset_id: 0,
  name: `Width Mod ${index + 1}`,
  author: 'E2E',
  summary: 'A stubbed browse item',
  downloads: 1,
  follows: 1,
  trending_points: 1,
  side: 'both',
  mod_type: 'mod',
  logo_url: null,
  tags: [],
  last_released: '2026-11-01 00:00:00',
  has_release_for_game_version: true,
}));

/** Serve the mod browser, its game versions and tags (registered after readOnly, so it runs first). */
async function fakeBrowse(page: Page) {
  await page.route(/\/api\/v1alpha1\/mods\/(browse|gameversions|tags)(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/gameversions')) {
      await route.fulfill({ json: { status: 'ok', data: { versions: ['1.22.7'] } } });
      return;
    }
    if (path.endsWith('/tags')) {
      await route.fulfill({ json: { status: 'ok', data: { tags: [] } } });
      return;
    }
    await route.fulfill({
      json: {
        status: 'ok',
        data: {
          mods: BROWSE_MODS,
          pagination: {
            page: 1,
            page_size: 20,
            total_items: BROWSE_MODS.length,
            total_pages: 1,
            has_next: false,
            has_prev: false,
          },
          game_version: '1.22.7',
        },
      },
    });
  });
}

/** The capped content's width: at most 1280px, else the area right of the sidebar less 48px. */
function cappedWidth(width: number, sidebar: number): number {
  return Math.min(1280, width - sidebar - 48);
}

/** page-content is `expected` wide and centered between the sidebar and the window's edge. */
async function expectCentered(page: Page, width: number, sidebar: number, expected: number) {
  const box = await boxOf(page.getByTestId('page-content'), 'page-content');
  expect(Math.abs(box.width - expected), `page-content width ${box.width}`).toBeLessThanOrEqual(1);
  const left = box.x - sidebar;
  const right = width - (box.x + box.width);
  expect(Math.abs(left - right), `space left ${left}, right ${right}`).toBeLessThanOrEqual(1);
  expect(await documentOverflow(page)).toBe(0);
}

/** The capped pages and the element that shows each is ready. */
const CAPPED_PAGES = [
  { url: '/', ready: 'dashboard-stats-grid' },
  { url: '/game-server/version', ready: 'version-page' },
  { url: '/game-server/settings', ready: 'game-config-layout' },
  { url: INSTALLED, ready: 'mod-table' },
  { url: '/game-server/mods/browse', ready: 'mod-browse-grid' },
  { url: '/config', ready: 'ui-preferences-panel' },
];

test.describe('Content width on wide screens (Story 21.8)', () => {
  for (const { collapsed, label } of SIDEBAR) {
    const sidebar = collapsed ? 64 : 160;

    for (const { url, ready } of CAPPED_PAGES) {
      test(`${url} is at most 1280px wide and centered, ${label} (AC 9, 13)`, async ({ page }) => {
        await atEachWidth(page, [1280, 1440, 1920, 2560], {
          open: (width) => openPage(page, width, collapsed, url, { mods: true, browse: true }),
          check: async (width) => {
            await expect(page.getByTestId(ready)).toBeVisible({ timeout: 30_000 });
            expect(await sidebarWidth(page)).toBe(sidebar);

            await expectCentered(page, width, sidebar, cappedWidth(width, sidebar));
            const header = await boxOf(page.locator('header'), 'header');
            expect(
              Math.abs(header.x - sidebar),
              'header starts at the sidebar'
            ).toBeLessThanOrEqual(1);
            expect(
              Math.abs(header.x + header.width - width),
              'header ends at the window edge'
            ).toBeLessThanOrEqual(1);
          },
        });
      });
    }

    test(`the mod browser has four 308px columns at 1920px, ${label} (AC 10)`, async ({ page }) => {
      await openPage(page, 1920, collapsed, '/game-server/mods/browse', { browse: true });
      await expect(page.getByTestId('mod-card-widthmod5')).toBeVisible({ timeout: 30_000 });

      const grid = await boxOf(page.getByTestId('mod-browse-grid'), 'mod-browse-grid');
      expect(Math.abs(grid.width - 1280), `grid width ${grid.width}`).toBeLessThanOrEqual(1);
      const cards = [];
      for (let n = 1; n <= 5; n++) {
        cards.push(await boxOf(page.getByTestId(`mod-card-widthmod${n}`), `card ${n}`));
      }
      for (const [index, card] of cards.entries()) {
        expect(
          Math.abs(card.width - 308),
          `card ${index + 1} width ${card.width}`
        ).toBeLessThanOrEqual(1);
      }
      for (const card of cards.slice(1, 4)) {
        expect(Math.abs(card.y - cards[0].y), 'first four cards in one row').toBeLessThanOrEqual(1);
      }
      expect(cards[4].y, 'fifth card on the next row').toBeGreaterThan(cards[0].y);
    });

    test(`the console uses the full width at 1920px, ${label} (AC 11)`, async ({ page }) => {
      await openPage(page, 1920, collapsed, '/game-server/console');
      const panel = page.getByTestId('console-panel');
      await expect(panel).toBeVisible({ timeout: 30_000 });

      const expected = 1920 - sidebar - 48;
      const panelBox = await boxOf(panel, 'console-panel');
      const content = await boxOf(page.getByTestId('page-content'), 'page-content');
      expect(
        Math.abs(panelBox.width - expected),
        `console width ${panelBox.width}`
      ).toBeLessThanOrEqual(1);
      expect(
        Math.abs(content.width - expected),
        `content width ${content.width}`
      ).toBeLessThanOrEqual(1);
      expect(await documentOverflow(page)).toBe(0);
    });
  }

  test('the mod detail page stays 896px wide and centered at 1920px (AC 13)', async ({ page }) => {
    await openPage(page, 1920, false, '/game-server/mods/browse/longnamemod', { mods: true });
    const detail = page.getByTestId('mod-detail-page');
    await expect(page.getByTestId('mod-detail-header')).toBeVisible({ timeout: 30_000 });

    const box = await boxOf(detail, 'mod-detail-page');
    const content = await boxOf(page.getByTestId('page-content'), 'page-content');
    expect(Math.abs(box.width - 896), `detail width ${box.width}`).toBeLessThanOrEqual(1);
    const left = box.x - content.x;
    const right = content.x + content.width - (box.x + box.width);
    expect(Math.abs(left - right), `space left ${left}, right ${right}`).toBeLessThanOrEqual(1);
    expect(await documentOverflow(page)).toBe(0);
  });
});

test.describe('Players card at every width (Story 22.1, AC 8)', () => {
  for (const { collapsed, label } of SIDEBAR) {
    for (const { widths, range } of [
      { widths: [390, 320, 768], range: 'below 1024px' },
      { widths: [1024, 1440, 2560], range: 'from 1024px' },
    ]) {
      test(`Players card shows the count after Uptime ${range}, ${label}`, async ({ page }) => {
        await atEachWidth(page, widths, {
          open: (width) => openPage(page, width, collapsed, '/', { players: true }),
          check: async (width) => {
            const card = page.getByTestId('players-card');
            await expect(card).toBeVisible({ timeout: 30_000 });
            await expect(page.getByTestId('players-card-value')).toHaveText('2');
            await expectInsideViewport(page, 'players-card', width);
            expect(await documentOverflow(page)).toBe(0);

            const order = await page
              .getByTestId('dashboard-stats-grid')
              .evaluate((grid) =>
                Array.from(grid.children).map((child) => child.getAttribute('data-testid'))
              );
            expect(order.indexOf('players-card')).toBe(order.indexOf('uptime-card') + 1);
          },
        });
      });
    }
  }
});

test.describe('Phone header, restart bar and file manager', () => {
  const SERVER_NAME = 'A Very Long Server Name That Cannot Fit In The Header Of A Phone';

  async function openOnPhone(page: Page, width: number, url: string) {
    await page.setViewportSize({ width, height: 667 });
    await readOnly(page);
    await page.route(/\/api\/v1alpha1\/mods$/, (route) =>
      route.fulfill({ json: { status: 'ok', data: { mods: [], pending_restart: true } } })
    );
    await page.route('**/api/v1alpha1/config/game', async (route) => {
      const response = await fetchOnNewConnection(route);
      const body: { data?: { settings?: { key: string; value: unknown }[] } } =
        await response.json();
      for (const setting of body.data?.settings ?? []) {
        if (setting.key === 'ServerName') setting.value = SERVER_NAME;
      }
      await route.fulfill({ response, json: body });
    });
    await page.goto(url);
    await expectLongName(page);
  }

  async function expectLongName(page: Page) {
    await expect(page.locator('header').getByText(SERVER_NAME)).toBeVisible({ timeout: 30_000 });
  }

  test('a long name, the status and the restart bar fit', async ({ page }) => {
    await atEachWidth(page, [320, 375], {
      open: (width) => openOnPhone(page, width, '/game-server/console'),
      check: async (width) => {
        await expectLongName(page);
        const header = page.locator('header');

        const menu = await boxOf(header.getByRole('button', { name: 'Open menu' }), 'menu');
        const name = await boxOf(header.getByText(SERVER_NAME), 'name');
        const badge = await boxOf(header.getByRole('status'), 'badge');
        const theme = await boxOf(header.getByRole('button', { name: /theme/ }), 'theme');
        expect(menu.x).toBeGreaterThanOrEqual(0);
        expect(name.x).toBeGreaterThanOrEqual(menu.x + menu.width);
        expect(name.width).toBeGreaterThan(60);
        expect(badge.x).toBeGreaterThanOrEqual(name.x + name.width);
        expect(theme.x).toBeGreaterThanOrEqual(badge.x + badge.width);
        expect(theme.x + theme.width).toBeLessThanOrEqual(width);
        for (const button of [menu, theme]) {
          expect(button.width).toBeGreaterThanOrEqual(44);
          expect(button.height).toBeGreaterThanOrEqual(44);
        }

        const bar = await boxOf(page.getByTestId('pending-restart-bar'), 'restart bar');
        expect(bar).toMatchObject({ x: 0, y: 48, width, height: 48 });
        const restart = await boxOf(page.getByTestId('restart-button'), 'restart button');
        expect(restart.height).toBeGreaterThanOrEqual(44);

        // The console ends above the bottom padding, with the bar taken into account
        const panel = await boxOf(page.getByTestId('console-panel'), 'console panel');
        expect(panel.y + panel.height).toBeLessThanOrEqual(667 - 16);
        const overflow = await page.evaluate(() => {
          const root = document.documentElement;
          return [root.scrollWidth - root.clientWidth, root.scrollHeight - root.clientHeight];
        });
        expect(overflow).toEqual([0, 0]);
      },
    });
  });

  test('the file list and the file each use the full width at 375px', async ({ page }) => {
    await openOnPhone(page, 375, '/game-server/files');
    const panel = await boxOf(page.getByTestId('file-manager-panel'), 'panel');
    const list = page.getByTestId('file-manager-list-pane');
    const viewer = page.getByTestId('file-manager-viewer-pane');
    expect((await boxOf(list, 'list')).width).toBeGreaterThanOrEqual(panel.width - 2);
    await expect(viewer).toBeHidden();

    await page.getByTestId('file-item-serverconfig.json').click();
    await expect(page.getByTestId('file-viewer')).toBeVisible();
    await expect(list).toBeHidden();
    expect((await boxOf(viewer, 'viewer')).width).toBeGreaterThanOrEqual(panel.width - 2);
    expect(await documentOverflow(page)).toBe(0);

    await page.getByRole('button', { name: 'All files' }).click();
    await expect(list).toBeVisible();
  });

  test('the skip link shows on focus and moves focus to the page', async ({ page }) => {
    await openOnPhone(page, 375, '/');
    await page.keyboard.press('Tab');
    const link = page.getByRole('link', { name: 'Skip to main content' });
    await expect(link).toBeFocused();
    const box = await boxOf(link, 'skip link');
    expect(box.height).toBeGreaterThan(30);
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
    await expect(link).toHaveCSS('position', 'absolute');
  });
});

// Story 32.5: long labels, as a game or a mod may give them
const WORLD_OPTIONS = {
  available: true,
  reason: null,
  game_version: FIXTURE_GAME_VERSION,
  play_styles: [
    {
      code: 'surviveandbuild',
      label: 'Survive and Build with realistic climate and seasons',
      description:
        'The default experience: gather resources, survive the nights and build a home in a world with realistic climate.',
      lang_code: 'preset-surviveandbuild',
      world_type: 'standard',
      play_list_code: null,
      mods: [],
      list_order: 1,
      world_config: { temporalStorms: 'sometimes' },
    },
    {
      code: 'wildernesssurvival',
      label: 'Wilderness Survival',
      description: null,
      lang_code: 'preset-wildernesssurvival',
      world_type: 'standard',
      play_list_code: null,
      mods: [],
      list_order: 2,
      world_config: {},
    },
  ],
  categories: [
    {
      code: 'worldgen',
      label: 'World generation and terrain',
      options: [
        {
          code: 'worldClimate',
          label: 'Climate distribution across the whole world map',
          description:
            'Realistic places the hot regions near the equator and the cold ones near the poles.',
          category: 'worldgen',
          data_type: 'dropdown',
          default: 'realistic',
          values: [
            { value: 'realistic', label: 'Realistic (by latitude, with an equator and two poles)' },
            { value: 'patchy', label: 'Patchy' },
          ],
          only_during_world_create: true,
        },
        {
          code: 'allowFallingBlocks',
          label: 'Gravity for sand, gravel and other loose blocks that can fall',
          description: null,
          category: 'worldgen',
          data_type: 'bool',
          default: 'true',
          values: null,
          only_during_world_create: false,
        },
      ],
    },
    {
      code: 'temporalstability',
      label: 'Temporal stability',
      options: [
        {
          code: 'temporalStorms',
          label: 'Temporal storms',
          description: null,
          category: 'temporalstability',
          data_type: 'dropdown',
          default: 'sometimes',
          values: [
            { value: 'off', label: 'Off' },
            { value: 'sometimes', label: 'Every few days, growing stronger over time' },
          ],
          only_during_world_create: false,
        },
      ],
    },
  ],
  primary: {
    world_id: 'main',
    play_style: 'surviveandbuild',
    play_style_lang_code: 'preset-surviveandbuild',
    world_type: 'standard',
    world_configuration: null,
  },
};

/**
 * Story 33.3: two worldgen mods with long names that disagree on the height, with ignored
 * options, as GET /worldgen-recommendations?world= answers them (any world).
 */
const LONG_SOURCE = 'https://example.com/a/very/long/path/to/the/mod/page/of/a/worldgen/mod';
const WORLDGEN_RECOMMENDATIONS = {
  game_version: '1.22.7',
  override_error: null,
  recommendations: [
    {
      modid: 'terraprety',
      name: 'Terra Prety With An Unusually Long Display Name',
      source_url: 'https://mods.vintagestory.at/terraprety',
      checked_version: '7.11.2-pre.1',
      map_size_y: 448,
      world_options: {},
      note: 'The game warns that this height is not optimized; the mod says to ignore it.',
      origin: 'shipped',
      installed_version: '7.11.2-pre.1',
      enabled: true,
      ignored: [
        {
          code: 'landformScaleWithAVeryLongOptionCodeThatDoesNotBreak',
          reason: 'The installed game does not list this option, so it is left out',
        },
      ],
    },
    {
      modid: 'otherworldgen',
      name: 'Other Worldgen',
      source_url: LONG_SOURCE,
      checked_version: '1.0.0',
      map_size_y: 384,
      world_options: {},
      note: null,
      origin: 'operator',
      installed_version: '1.0.0',
      enabled: false,
      ignored: [],
    },
  ],
  conflicts: [
    {
      code: 'map_size_y',
      values: [
        {
          modid: 'terraprety',
          name: 'Terra Prety With An Unusually Long Display Name',
          value: 448,
        },
        { modid: 'otherworldgen', name: 'Other Worldgen', value: 384 },
      ],
    },
  ],
};

test.describe('World dialogs on phones (Story 32.5, AC 5)', () => {
  /** The dialog and the document do not scroll sideways, and the dialog is inside the viewport. */
  async function expectNoOverflow(page: Page, width: number, what: string) {
    const dialog = page.getByRole('dialog');
    const sideways = await dialog.evaluate((element) => element.scrollWidth - element.clientWidth);
    expect(sideways, `${what}: the dialog scrolls sideways`).toBeLessThanOrEqual(0);
    expect(await documentOverflow(page), `${what}: the document scrolls sideways`).toBe(0);
    await expectInsideViewport(page, dialog, width);
  }

  test("the Worlds page's recommendations and the New world and Reset dialogs fit", async ({
    page,
  }) => {
    // Worlds of its own: copy-mod-list.spec.ts creates and deletes real ones meanwhile
    await page.route(/\/api\/v1alpha1\/worlds(\?|$)/, (route) =>
      route.request().method() === 'GET'
        ? route.fulfill({ json: { status: 'ok', data: rawWorldsData(twoWorlds()) } })
        : route.fallback()
    );
    // Before openPage: its read-only route passes a GET on to this one. With or without
    // `?world=` (the Reset dialog asks for the world it resets)
    await page.route(/\/api\/v1alpha1\/world-options(\?|$)/, (route) => {
      const world = new URL(route.request().url()).searchParams.get('world');
      const values = world === null ? null : { ...WORLD_OPTIONS.primary, world_id: world };
      return route.fulfill({ json: { status: 'ok', data: { ...WORLD_OPTIONS, world: values } } });
    });
    // Story 33.3: every world has the two disagreeing recommendations
    await page.route(/\/api\/v1alpha1\/worldgen-recommendations(\?|$)/, (route) => {
      const world = new URL(route.request().url()).searchParams.get('world');
      return route.fulfill({
        json: { status: 'ok', data: { ...WORLDGEN_RECOMMENDATIONS, world } },
      });
    });
    const worldsPage = page.getByTestId('worlds-page');
    await atEachWidth(page, [390, 320], {
      open: (width) => openPage(page, width, false, '/game-server/worlds'),
      check: async (width) => {
        await expect(
          worldsPage.getByRole('button', { name: 'New world', exact: true })
        ).toBeEnabled({
          timeout: 30_000,
        });
        // Story 33.3 review: each ready world's row shows its recommendations, read-only
        const rowRecommendations = worldsPage.locator('[data-testid^="world-recommendations-"]');
        await expect(rowRecommendations.first()).toBeVisible();
        expect(await documentOverflow(page), 'Worlds page: the document scrolls sideways').toBe(0);
        for (const row of await rowRecommendations.all()) {
          await expectInsideViewport(page, row, width);
        }

        await worldsPage.getByRole('button', { name: 'New world', exact: true }).click();
        await page.getByRole('dialog').getByLabel('Name').fill('A Rather Long New World Name');
        // Story 33.3: Mods from… shows the source world's recommendations
        await page.getByRole('dialog').getByRole('radio', { name: 'Mods from…' }).check();
        await page.getByRole('button', { name: 'World generation' }).click();
        await expect(page.getByRole('combobox', { name: 'Play style' })).toBeVisible();
        await expect(
          page.getByRole('dialog').getByTestId('recommendation-conflicts')
        ).toBeVisible();
        await page.getByRole('button', { name: /^Apply Terra Prety/ }).click();
        await expect(page.getByTestId('world-height-warning')).toBeVisible();
        await expectNoOverflow(page, width, 'New world');
        await page.getByRole('button', { name: 'Cancel' }).click();
        await expect(page.getByRole('dialog')).toBeHidden();

        const reset = worldsPage.getByRole('button', { name: /^Reset / }).first();
        await reset.click();
        await page.getByRole('radio', { name: 'This seed:' }).check();
        await page.getByRole('button', { name: 'World generation' }).click();
        await expect(page.getByRole('combobox', { name: 'Play style' })).toBeVisible();
        await expect(
          page.getByRole('dialog').getByTestId('recommendation-conflicts')
        ).toBeVisible();
        await expectNoOverflow(page, width, 'Reset');
      },
      restore: async () => {
        await page.getByRole('button', { name: 'Cancel' }).click();
        await expect(page.getByRole('dialog')).toBeHidden();
      },
    });
  });
});
