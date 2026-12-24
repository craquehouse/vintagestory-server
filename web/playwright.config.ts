import { defineConfig, devices } from '@playwright/test';
import type { WideFontOptions } from './e2e/wide-font';

/** The number of workers in CI. Playwright never ends with one that is not a number. */
function ciWorkers(): number {
  const value = process.env.E2E_WORKERS || '4';
  if (!/^[1-9]\d?$/.test(value)) {
    throw new Error(`E2E_WORKERS must be a whole number from 1 to 99, not "${value}"`);
  }
  return Number(value);
}

/**
 * The files a run leaves out: CI's two E2E jobs each run a part of the untagged tests (Story
 * 37.5, Epic 37 ADR-5). `rest` is all that `layout` leaves out, so a new spec always runs.
 */
function specsLeftOut(): RegExp[] {
  const value = process.env.E2E_SPECS || '';
  switch (value) {
    case '':
      return [];
    case 'layout':
      return [/^(?!.*[\\/]layout-widths\.spec\.ts$)/];
    case 'rest':
      return [/[\\/]layout-widths\.spec\.ts$/];
    default:
      throw new Error(`E2E_SPECS must be layout or rest, not "${value}"`);
  }
}

/**
 * Playwright configuration for E2E tests.
 *
 * Tests run against a Docker stack that serves the full application (API and web UI).
 * The stack may have no game server installed.
 * - `just test-e2e-web`: every spec against the dev stack on port 9080 (DOCKER_PORT).
 * - `just test-e2e-ci`: the untagged specs against a throwaway container seeded with
 *   e2e/fixtures/serverconfig.json and no game server, then the `@moddb` specs on recorded
 *   mod database answers (e2e/fixtures/moddb/) against a second one (what CI runs; see
 *   e2e/README.md).
 *
 * Environment variables:
 * - E2E_BASE_URL: Override base URL (default: http://localhost:9080)
 * - E2E_WORKERS: Tests that run side by side in CI (default: 4)
 * - E2E_SPECS: `layout` for layout-widths.spec.ts only, `rest` for every other spec (default:
 *   all). `scripts/e2e-ci.sh` sets it from E2E_PART
 */
export default defineConfig<WideFontOptions>({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // CI's runners have 4 cores, shared with the API's container (Epic 36 ADR-2 decision 4).
  // The @worlds run always passes --workers=1, which wins (scripts/e2e-ci.sh)
  workers: process.env.CI ? ciWorkers() : undefined,
  // In CI the list reporter also names each failing test in the job log, and the github one
  // puts each failed or flaky test on the pull request: a retry can hide a race
  reporter: process.env.CI ? [['list'], ['github'], ['html']] : 'html',
  timeout: 30000,
  // A limit, not a wait: a passing run is no slower. CI's runners share 4 cores between the
  // API and the browsers (Epic 36 ADR-2 decision 3)
  expect: { timeout: process.env.CI ? 10_000 : 5_000 },

  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:9080',
    trace: 'on-first-retry',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: [/wide-font\.spec\.ts$/, ...specsLeftOut()],
    },
    {
      // Story 32.5 (VSS-wshu, Epic 32 ADR-5 decision 5): the width specs once more with a
      // wide font forced on every element (e2e/wide-font.ts)
      name: 'chromium-wide-font',
      use: { ...devices['Desktop Chrome'], wideFont: true },
      testMatch: /(layout-widths|version-sort-and-close-buttons|wide-font)\.spec\.ts$/,
      testIgnore: specsLeftOut(),
    },
  ],

  /* Docker stack is managed by `just test-e2e-web`, not by Playwright */
});
