/**
 * Every page opens without "Loading..." once `preloadPage` has loaded it (Story 36.1, FR456,
 * Epic 36 ADR-1).
 *
 * Each test imports a fresh copy of the app: a chunk stays loaded for the life of the module,
 * so a page one test loaded would hide a missing preload in the next.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { setTestUrl } from '../tests/location';

const INSTALLED = { status: 'ok', data: { state: 'installed', version: '1.22.7' } };

/** Whether the fallback was in the document at any time since this was called. */
function recordLoading(): () => boolean {
  let isShown = false;
  const look = () => {
    if (screen.queryByTestId('page-loading')) isShown = true;
  };
  const observer = new MutationObserver(look);
  observer.observe(document.body, { subtree: true, childList: true });
  return () => {
    look();
    observer.disconnect();
    return isShown;
  };
}

async function openApp(path: string, { preload }: { preload: boolean }) {
  const { default: App, preloadPage } = await import('./App');
  setTestUrl(`http://localhost:3000${path}`);
  if (preload) await preloadPage(path);
  const wasLoadingShown = recordLoading();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  );
  return wasLoadingShown;
}

describe('preloadPage (Story 36.1)', () => {
  beforeEach(() => {
    vi.resetModules();
    window.__VSM_CONFIG__ = { apiKey: 'k' };
    // The mods pages mount only once the server is known to be installed
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url.endsWith('/server/status')
          ? Promise.resolve(Response.json(INSTALLED))
          : new Promise<Response>(() => {})
      )
    );
    vi.stubGlobal('WebSocket', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete window.__VSM_CONFIG__;
  });

  const PAGES = [
    { path: '/', ready: 'dashboard-stats-grid' },
    { path: '/game-server', ready: 'version-page' },
    { path: '/game-server/version', ready: 'version-page' },
    { path: '/game-server/worlds', ready: 'worlds-page' },
    { path: '/game-server/settings', ready: 'settings-page' },
    { path: '/game-server/files', ready: 'files-page' },
    { path: '/game-server/players', ready: 'players-page' },
    { path: '/game-server/console', ready: 'console-page' },
    { path: '/game-server/mods', ready: 'mods-page' },
    { path: '/game-server/mods/installed', ready: 'mods-page' },
    { path: '/game-server/mods/browse', ready: 'mods-page' },
    { path: '/game-server/mods/browse/carryon', ready: 'mods-page' },
    { path: '/mods/browse', ready: 'mods-page' },
    { path: '/config', ready: 'settings-page' },
  ];

  it.each(PAGES)('$path opens without the loading text', async ({ path, ready }) => {
    const wasLoadingShown = await openApp(path, { preload: true });

    expect(await screen.findByTestId(ready)).toBeInTheDocument();
    expect(wasLoadingShown()).toBe(false);
  });

  // Shows that the tests above can fail. Not for the /game-server redirect: here it goes to
  // the page without the loading text either way, so only the E2E test covers its preload.
  const CONTROLS = PAGES.filter(({ path }) => path !== '/game-server');

  it.each(CONTROLS)('$path shows the loading text without a preload', async ({ path, ready }) => {
    const wasLoadingShown = await openApp(path, { preload: false });

    expect(await screen.findByTestId(ready)).toBeInTheDocument();
    expect(wasLoadingShown()).toBe(true);
  });

  it('loads nothing without an API key', async () => {
    window.__VSM_CONFIG__ = { apiKey: '' };
    vi.stubEnv('VITE_API_KEY', '');
    const loaded = vi.fn();
    vi.doMock('@/features/game-server/PlayersPage', () => {
      loaded();
      return { PlayersPage: () => null };
    });
    try {
      const { preloadPage } = await import('./App');
      await preloadPage('/game-server/players');
      expect(loaded).not.toHaveBeenCalled();

      window.__VSM_CONFIG__ = { apiKey: 'k' };
      await preloadPage('/game-server/players');
      expect(loaded).toHaveBeenCalledOnce();
    } finally {
      vi.doUnmock('@/features/game-server/PlayersPage');
      vi.unstubAllEnvs();
    }
  });
});
