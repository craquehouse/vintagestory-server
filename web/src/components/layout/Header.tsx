import { Moon, Sun, Menu } from 'lucide-react';
import { useTheme } from '@/hooks/use-theme';
import { Button } from '@/components/ui/button';
import { useSidebar } from '@/contexts/SidebarContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { PendingRestartBanner } from '@/components/PendingRestartBanner';
import { ServerStatusBadge } from '@/components/ServerStatusBadge';
import { WorldBadge } from './WorldBadge';
import { useGameSetting } from '@/hooks/use-game-config';
import { MD_UP_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { useServerStatus } from '@/hooks/use-server-status';
import { useHeaderWorld } from '@/hooks/use-worlds';
import { serverNameWithoutWorld } from '@/features/game-server/world-display';

/** Default server name shown when game config is not available */
export const DEFAULT_SERVER_NAME = 'VintageStory Server';

export function Header() {
  const { resolvedTheme } = useTheme();
  const { setThemePreference } = usePreferences();
  const { setMobileOpen } = useSidebar();
  // Below md the banner has its own bar under the header (Layout)
  const mdUp = useMediaQuery(MD_UP_QUERY);
  // No badge until the status is known. A failed poll keeps the last state, marked as
  // stale, as the pages keep their last data under "Connection lost" (VSS-n2fn.1)
  const { data: statusResponse, error: statusError } = useServerStatus();
  const serverState = statusResponse?.data?.state;
  const serverNameSetting = useGameSetting('ServerName');
  const serverName =
    typeof serverNameSetting?.value === 'string' && serverNameSetting.value
      ? serverNameSetting.value
      : DEFAULT_SERVER_NAME;
  // The world badge names the world, so the name drops the " - <world>" a new world's
  // ServerName carries; the title keeps the whole ServerName players see
  const { active: activeWorld } = useHeaderWorld();
  const shownServerName = serverNameWithoutWorld(serverName, activeWorld?.name);

  return (
    <header className="fixed top-0 right-0 left-0 z-40 h-12 border-b border-border bg-background transition-all duration-300 md:left-[var(--sidebar-width)]">
      <div className="flex h-full items-center justify-between gap-2 px-2 md:gap-4 md:px-4">
        {/* Left: Mobile menu button + Server name + Active world + Server status */}
        <div className="flex min-w-0 items-center gap-2 md:gap-3">
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-11 md:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </Button>
          <span className="min-w-0 truncate font-semibold" title={serverName}>
            {shownServerName}
          </span>
          {/* Story 31.4: the active world, warning when it is not the primary */}
          <WorldBadge />
          {serverState && (
            <ServerStatusBadge
              state={serverState}
              isStale={statusError !== null}
              className="shrink-0 gap-1 px-2 py-0.5 text-xs whitespace-nowrap [&_svg]:size-3"
            />
          )}
        </div>

        {/* Center: Pending restart indicator */}
        {mdUp && (
          <div className="flex shrink-0 items-center">
            <PendingRestartBanner />
          </div>
        )}

        {/* Right: Theme toggle */}
        <div className="flex shrink-0 items-center">
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-11 md:size-8"
            onClick={() => setThemePreference(resolvedTheme === 'dark' ? 'light' : 'dark')}
            aria-label={`Switch to ${resolvedTheme === 'dark' ? 'light' : 'dark'} theme`}
          >
            <Sun
              className="h-5 w-5 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0"
              aria-hidden="true"
            />
            <Moon
              className="absolute h-5 w-5 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100"
              aria-hidden="true"
            />
          </Button>
        </div>
      </div>
    </header>
  );
}
