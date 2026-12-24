import type { Page } from '@playwright/test';
import { serveConfigKey } from './config-js';
import { expect, test } from './test';

/**
 * E2E tests for the theme before the first paint.
 *
 * Story 35.6 (FR454, VSS-08c5; Epic 35 ADR-8):
 * - With the app's scripts held back, the page is painted in the chosen theme: the class and
 *   `color-scheme` are on `<html>` and the body has the theme's background, also when the
 *   system's setting is the opposite (AC 2).
 * - Once the app runs, no other theme class is put on `<html>` at any time, also when the
 *   `next-themes` copy in `localStorage` names the other theme or the cookie is damaged (AC 3).
 * - Nothing violates the Content-Security-Policy (AC 4).
 * - `/theme.js` is served as a script that the browser revalidates.
 *
 * Reads only: writes nothing to the API, never starts or stops the game server, takes no
 * screenshots. Needs only the stack (no mod database, no game server).
 */

// API key from environment or default from docker-compose.dev.yaml
const API_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const BASE_URL = process.env.E2E_BASE_URL || 'http://localhost:9080';

type Theme = 'light' | 'dark';

/** The theme's `--background` in src/styles/index.css, as the browser reports it. */
const BACKGROUND: Record<Theme, string> = {
  light: 'rgb(239, 241, 245)',
  dark: 'rgb(24, 24, 37)',
};

declare global {
  interface Window {
    __themeClasses: string[];
    __themeViolations: string[];
  }
}

/** Record every class `<html>` has had since the script ran, and every policy violation. */
async function recordTheme(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__themeClasses = [];
    window.__themeViolations = [];
    new MutationObserver(() => {
      const classes = document.documentElement?.className ?? '';
      if (classes !== '' && classes !== window.__themeClasses.at(-1)) {
        window.__themeClasses.push(classes);
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__themeViolations.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
}

/** Hold back every script of the app until the returned function is called. */
async function holdAppScripts(page: Page): Promise<() => void> {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/assets\/[^?]*\.js(\?.*)?$/, async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

/** The preferences cookie as the app sets it, with the given raw value. */
function preferencesCookie(value: string) {
  return {
    name: 'vs_ui_prefs',
    value,
    domain: new URL(BASE_URL).hostname,
    path: '/',
    expires: -1,
    httpOnly: false,
    secure: false,
    sameSite: 'Lax' as const,
  };
}

const stored = (theme: string) => encodeURIComponent(JSON.stringify({ theme }));

const CASES: Array<{
  name: string;
  cookie: string | null;
  copy: string | null;
  system: Theme;
  theme: Theme;
}> = [
  {
    name: 'dark on a light system',
    cookie: stored('dark'),
    copy: null,
    system: 'light',
    theme: 'dark',
  },
  {
    name: 'light on a dark system',
    cookie: stored('light'),
    copy: null,
    system: 'dark',
    theme: 'light',
  },
  {
    name: 'system on a dark system',
    cookie: stored('system'),
    copy: null,
    system: 'dark',
    theme: 'dark',
  },
  {
    name: 'system on a light system',
    cookie: stored('system'),
    copy: null,
    system: 'light',
    theme: 'light',
  },
  { name: 'no cookie on a dark system', cookie: null, copy: null, system: 'dark', theme: 'dark' },
  {
    name: 'dark with a light next-themes copy',
    cookie: stored('dark'),
    copy: 'light',
    system: 'light',
    theme: 'dark',
  },
  {
    name: 'light with a dark next-themes copy',
    cookie: stored('light'),
    copy: 'dark',
    system: 'dark',
    theme: 'light',
  },
  {
    name: 'a damaged cookie on a dark system',
    cookie: '%7B%22theme%22%3A%',
    copy: 'light',
    system: 'dark',
    theme: 'dark',
  },
];

test.describe('The theme before the first paint (Story 35.6)', () => {
  for (const { name, cookie, copy, system, theme } of CASES) {
    test.describe(name, () => {
      // What a returning visitor's browser holds: the preferences cookie and next-themes' copy
      test.use({
        colorScheme: system,
        storageState: {
          cookies: cookie === null ? [] : [preferencesCookie(cookie)],
          origins:
            copy === null
              ? []
              : [
                  {
                    origin: new URL(BASE_URL).origin,
                    localStorage: [{ name: 'theme', value: copy }],
                  },
                ],
        },
      });

      test(`opens ${theme} and stays ${theme}`, async ({ page }) => {
        await serveConfigKey(page, API_KEY);
        await recordTheme(page);
        const release = await holdAppScripts(page);

        const checkPainted = async () => {
          try {
            // The browser has painted, and the app has not started
            await page.waitForFunction(
              () => performance.getEntriesByName('first-paint').length > 0
            );
            const painted = await page.evaluate(() => ({
              className: document.documentElement.className,
              colorScheme: document.documentElement.style.colorScheme,
              background: getComputedStyle(document.body).backgroundColor,
              rootChildren: document.getElementById('root')?.childElementCount,
            }));
            expect(painted).toEqual({
              className: theme,
              colorScheme: theme,
              background: BACKGROUND[theme],
              rootChildren: 0,
            });
          } finally {
            release();
          }
        };
        // Together, so that a page that cannot load fails the test at once
        await Promise.all([page.goto('/'), checkPainted()]);
        await expect(page.getByRole('main')).toBeVisible();
        await expect(page.getByRole('navigation').first()).toBeVisible();
        expect(await page.evaluate(() => window.__themeClasses)).toEqual([theme]);
        expect(await page.evaluate(() => window.__themeViolations)).toEqual([]);
      });
    });
  }

  test('the theme script is served as a script the browser revalidates', async ({ request }) => {
    const response = await request.get('/theme.js');

    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toMatch(/^(text|application)\/javascript\b/);
    expect(response.headers()['cache-control']).toBe('no-cache');
    expect(await response.text()).toContain('vs_ui_prefs');
  });
});
