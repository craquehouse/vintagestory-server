/**
 * How long the first render waits for the page's chunk (Story 36.1, Epic 36 ADR-1). React keeps
 * a fallback on screen for at least 300 ms, so waiting this long never shows the page later than
 * the fallback would. After it, the layout and "Loading..." show while the chunk is on its way.
 *
 * In a file of its own because the E2E tests import it to disable the limit.
 */
export const PRELOAD_WAIT_MS = 300;
