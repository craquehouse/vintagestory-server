import { test as base } from '@playwright/test';

/**
 * A wide font forced on every page (Story 32.5, VSS-wshu, Epic 32 ADR-5 decision 5).
 *
 * A browser whose default sans-serif font is wider than the stack's first choices (CI saw
 * it on Linux when `system-ui` came first) made narrow layouts overflow. The width specs
 * import `test` from here; the `chromium-wide-font` project (playwright.config.ts) sets
 * `wideFont` and runs them once more with this font on every element. Verdana is the wide
 * font on macOS and Windows, DejaVu Sans on Linux. Monospace text is left alone (see `MONO`).
 * `wide-font.spec.ts` checks that the style is in the page, that the page's text uses it,
 * and that one of the fonts is found and is wider than the app's own stack, so the run
 * proves something.
 */

/** The forced stack. */
export const WIDE_FONT_STACK = 'Verdana, "DejaVu Sans", sans-serif';

/**
 * Monospace text, and everything inside it, keeps its own font: `code`, `kbd`, `samp`, `pre`
 * (the browser's monospace), Tailwind's `font-mono`, and the console's terminal (`.xterm`).
 * The bead is about a wide default sans-serif; forcing Verdana on IDs, file names and the
 * console would test a layout no browser gives them.
 */
const MONO = 'code, kbd, samp, pre, .font-mono, .xterm';
const NOT_MONO = `:not(${MONO}, :is(${MONO}) *)`;

const WIDE_FONT_CSS = `${NOT_MONO}, ${NOT_MONO}::before, ${NOT_MONO}::after { font-family: ${WIDE_FONT_STACK} !important; }`;

export interface WideFontOptions {
  /** Force WIDE_FONT_STACK on every element of every page */
  wideFont: boolean;
}

export const test = base.extend<WideFontOptions>({
  wideFont: [false, { option: true }],
  page: async ({ page, wideFont }, use) => {
    if (wideFont) {
      // An init script runs before the page's own scripts in every document; the style goes
      // in as soon as there is an element to hold it (the page's CSP allows inline styles)
      await page.addInitScript((css: string) => {
        const add = () => {
          const style = document.createElement('style');
          style.dataset.e2eWideFont = '';
          style.textContent = css;
          (document.head ?? document.documentElement).appendChild(style);
        };
        if (document.documentElement) add();
        else document.addEventListener('readystatechange', add, { once: true });
      }, WIDE_FONT_CSS);
    }
    await use(page);
  },
});

export { expect } from '@playwright/test';
export type { Locator, Page } from '@playwright/test';
