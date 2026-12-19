import { test, expect, WIDE_FONT_STACK } from './wide-font';
import { serveConfigKey } from './config-js';

/**
 * The forced wide font is really wider (Story 32.5, VSS-wshu, Epic 32 ADR-5 decision 5).
 *
 * Runs in the `chromium-wide-font` project only (playwright.config.ts). If the machine had
 * neither Verdana nor DejaVu Sans, the forced stack would fall back to the same sans-serif
 * font as the app's own stack, and the width specs' second run would test nothing; this
 * test fails instead. Reads only.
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
