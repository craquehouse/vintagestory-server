import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet, Link, useLocation } from 'react-router';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { PreferencesProvider } from '@/contexts/PreferencesContext';
import { SidebarProvider } from '@/contexts/SidebarContext';
import { Layout } from '@/components/layout/Layout';
import { Button } from '@/components/ui/button';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { EmptyServerState } from '@/components/EmptyServerState';
import { PageErrorBoundary } from '@/components/PageErrorBoundary';
import { useServerStatus } from '@/hooks/use-server-status';
import { isServerInstalled } from '@/lib/server-utils';
import { getApiKey } from '@/api/client';
import { NoApiKeyScreen } from '@/components/NoApiKeyScreen';

// Each page loads on demand, so a first visit doesn't download every page's dependencies.
// The mods views share one chunk so switching between their tabs doesn't show a fallback.
const loadMods = () => import('@/features/mods');
const ModsPage = lazy(() => loadMods().then((m) => ({ default: m.ModsPage })));
const InstalledTab = lazy(() => loadMods().then((m) => ({ default: m.InstalledTab })));
const BrowseTab = lazy(() => loadMods().then((m) => ({ default: m.BrowseTab })));
const ModDetailPage = lazy(() => loadMods().then((m) => ({ default: m.ModDetailPage })));
const Dashboard = lazy(() =>
  import('@/features/dashboard/Dashboard').then((m) => ({ default: m.Dashboard }))
);
const VersionPage = lazy(() =>
  import('@/features/game-server/VersionPage').then((m) => ({ default: m.VersionPage }))
);
const GameServerSettingsPage = lazy(() =>
  import('@/features/game-server/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const ConsolePage = lazy(() =>
  import('@/features/game-server/ConsolePage').then((m) => ({ default: m.ConsolePage }))
);
const FilesPage = lazy(() =>
  import('@/features/game-server/FilesPage').then((m) => ({ default: m.FilesPage }))
);
const WorldsPage = lazy(() =>
  import('@/features/game-server/WorldsPage').then((m) => ({ default: m.WorldsPage }))
);
const PlayersPage = lazy(() =>
  import('@/features/game-server/PlayersPage').then((m) => ({ default: m.PlayersPage }))
);
const SettingsPage = lazy(() =>
  import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);

export function PageLoading() {
  return (
    <p className="text-muted-foreground" role="status" data-testid="page-loading">
      Loading...
    </p>
  );
}

/**
 * Placeholder component for Game Server sub-pages.
 * Will be replaced with actual implementations in future stories.
 */
function GameServerLayout() {
  return (
    <div className="h-full" data-testid="game-server-layout">
      <Outlet />
    </div>
  );
}

/**
 * Redirect component for legacy /mods routes.
 * Story 11.4: Redirects old /mods/* paths to /game-server/mods/*
 * Preserves the path portion after /mods (e.g., /mods/browse/slug → /game-server/mods/browse/slug)
 */
export function ModsRedirect() {
  const location = useLocation();
  const newPath = location.pathname.replace(/^\/mods/, '/game-server/mods');
  return (
    <Navigate to={{ pathname: newPath, search: location.search, hash: location.hash }} replace />
  );
}

/**
 * Fallback 404 page for unmatched routes.
 */
export function NotFoundPage() {
  return (
    <div
      className="flex flex-col items-center justify-center min-h-64 px-4 py-8 text-center"
      data-testid="not-found-page"
    >
      <h1 className="text-2xl font-bold mb-2">Page Not Found</h1>
      <p className="text-muted-foreground mb-6">The page you are looking for does not exist.</p>
      <Button asChild>
        <Link to="/">Back to Dashboard</Link>
      </Button>
    </div>
  );
}

/**
 * Wrapper for Mods page that shows empty state when server is not installed.
 * Story 11.4: AC4 - Show message when server not installed, disable compatibility checking.
 */
export function GameServerModsPage() {
  const { data: statusResponse, isLoading } = useServerStatus();
  const serverStatus = statusResponse?.data;
  const serverState = serverStatus?.state ?? 'not_installed';
  const isInstalled = isServerInstalled(serverState);
  const isInstalling = serverState === 'installing';

  if (isLoading) {
    return (
      <div data-testid="mods-page-loading">
        <h1 className="text-2xl font-bold">Mods</h1>
        <p className="text-muted-foreground mt-4">Loading server status...</p>
      </div>
    );
  }

  if (!isInstalled) {
    return (
      <div data-testid="mods-page-empty">
        <h1 className="text-2xl font-bold mb-6">Mods</h1>
        <EmptyServerState
          isInstalling={isInstalling}
          notInstalledMessage="Install a VintageStory server to manage mods. Compatibility checking requires a server version to compare against."
          installingMessage="Mod management will be available once installation completes."
        />
      </div>
    );
  }

  return <ModsPage />;
}

function App() {
  // No key: show what to set instead of an app whose every request would fail (Epic 19 ADR-5)
  if (!getApiKey()) {
    return (
      <ThemeProvider>
        <NoApiKeyScreen />
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider>
      <PreferencesProvider>
        <SidebarProvider>
          <BrowserRouter>
            <TooltipProvider delayDuration={300}>
              <Layout>
                <PageErrorBoundary>
                  <Suspense fallback={<PageLoading />}>
                    <Routes>
                      <Route path="/" element={<Dashboard />} />
                      {/* Game Server nested routes - Story 11.6: Default to /version (Installation page) */}
                      <Route path="/game-server" element={<GameServerLayout />}>
                        <Route index element={<Navigate to="version" replace />} />
                        <Route path="version" element={<VersionPage />} />
                        <Route path="worlds" element={<WorldsPage />} />
                        <Route path="settings" element={<GameServerSettingsPage />} />
                        {/* Story 29.2: the file manager, out of the VSManager tabs (Epic 29 ADR-3) */}
                        <Route path="files" element={<FilesPage />} />
                        {/* Mods routes - moved from top-level /mods (Story 11.4) */}
                        {/* GameServerModsPage checks server status and shows empty state if not installed */}
                        <Route path="mods" element={<GameServerModsPage />}>
                          <Route index element={<Navigate to="installed" replace />} />
                          <Route path="installed" element={<InstalledTab />} />
                          <Route path="browse" element={<BrowseTab />} />
                          <Route path="browse/:slug" element={<ModDetailPage />} />
                        </Route>
                        {/* Story 27.6: the whitelist and its mode (Epic 27 ADR-9) */}
                        <Route path="players" element={<PlayersPage />} />
                        <Route path="console" element={<ConsolePage />} />
                      </Route>
                      <Route path="/config" element={<SettingsPage />} />
                      {/* Story 11.4: Redirect legacy /mods/* routes to /game-server/mods/* */}
                      <Route path="/mods/*" element={<ModsRedirect />} />
                      <Route path="*" element={<NotFoundPage />} />
                    </Routes>
                  </Suspense>
                </PageErrorBoundary>
              </Layout>
            </TooltipProvider>
          </BrowserRouter>
          <Toaster />
        </SidebarProvider>
      </PreferencesProvider>
    </ThemeProvider>
  );
}

export default App;
