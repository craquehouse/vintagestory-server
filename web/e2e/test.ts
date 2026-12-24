import { test as base } from '@playwright/test';

/**
 * Playwright's `test`, for every spec (Epic 37). The page asks for the server's status again
 * and again, so a stub that passes a request on to the API is often still at work when a test
 * ends. Playwright then disposes of the API's answer under it, and the stub's error failed a
 * test that had already passed ("Response has been disposed", once in CI on 2026-12-23). So
 * the stubs are dropped before the page closes. An error while the test or its hooks still
 * run fails the test as before.
 */
export const test = base.extend({
  page: async ({ page }, use) => {
    await use(page);
    const context = page.context();
    for (const open of context.pages()) await open.unrouteAll({ behavior: 'ignoreErrors' });
    await context.unrouteAll({ behavior: 'ignoreErrors' });
  },
});

export { expect } from '@playwright/test';
