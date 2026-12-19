import { test, expect, WIDE_FONT_STACK } from './wide-font';
import { serveConfigKey } from './config-js';

/**
 * The forced wide font is really wider (Story 32.5, VSS-wshu, Epic 32 ADR-5 decision 5).
 *
 * Runs in the `chromium-wide-font` project only (playwright.config.ts). If the machine had
 * neither Verdana nor DejaVu Sans, the forced stack would fall back to the same sans-serif
 * font as the app's own stack, and the width specs' second run would test nothing; this
 * test fails instead. It also checks that the style is in the page and the page's text
 * takes it, and that monospace text keeps its own font. Reads only.
 */

const API_KEY = process.env.VS_API_KEY_ADMIN || 'changeme';
const SAMPLE = 'Scheduled Jobs · UI Preferences · 2 players online · Install version 1.22.7';

test('the forced font is at least 5% wider than the app font', async ({ page, wideFont }) => {
  test.skip(!wideFont, 'only in the chromium-wide-font project');
  await serveConfigKey(page, API_KEY);
  await page.goto('/');
  const widths = await page.evaluate(
    ({ sample, wide }) => {
      const context = document.createElement('canvas').getContext('2d')!;
      // The app's own stack, from the variable the page's font uses (styles/index.css)
      const appStack = getComputedStyle(document.documentElement)
        .getPropertyValue('--font-sans')
        .trim();
      const measure = (stack: string) => {
        context.font = `16px ${stack}`;
        return context.measureText(sample).width;
      };
      return { appStack, app: measure(appStack), wide: measure(wide) };
    },
    { sample: SAMPLE, wide: WIDE_FONT_STACK }
  );
  expect(widths.appStack).not.toBe('');
  expect(widths.wide, JSON.stringify(widths)).toBeGreaterThan(widths.app * 1.05);
});

test("the page's text takes the forced font, and monospace text keeps its own", async ({
  page,
  wideFont,
}) => {
  test.skip(!wideFont, 'only in the chromium-wide-font project');
  await serveConfigKey(page, API_KEY);
  await page.goto('/');
  // The init script's style is in the page, once
  await expect(page.locator('style[data-e2e-wide-font]')).toHaveCount(1);
  const fonts = await page.evaluate(() => {
    const probe = (html: string) => {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      document.body.appendChild(holder);
      const inner = holder.querySelector('[data-probe]') ?? holder.firstElementChild!;
      const family = getComputedStyle(inner).fontFamily;
      holder.remove();
      return family;
    };
    return {
      body: getComputedStyle(document.body).fontFamily,
      button: probe('<button data-probe>Install</button>'),
      before: getComputedStyle(document.body, '::before').fontFamily,
      code: probe('<code data-probe>1.22.7</code>'),
      inCode: probe('<code><span data-probe>1.22.7</span></code>'),
      fontMono: probe('<div class="font-mono" data-probe>job-1</div>'),
      monoVariable: getComputedStyle(document.documentElement).getPropertyValue('--font-mono'),
    };
  });
  expect(fonts.body).toBe(WIDE_FONT_STACK);
  expect(fonts.button).toBe(WIDE_FONT_STACK);
  expect(fonts.before).toBe(WIDE_FONT_STACK);
  // The app's own monospace stack (styles/index.css), not the forced one
  for (const mono of [fonts.code, fonts.inCode, fonts.fontMono]) {
    expect(mono).toContain('monospace');
    expect(mono).not.toContain('Verdana');
  }
  expect(fonts.monoVariable.trim()).not.toBe('');
});
