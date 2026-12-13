import {
  FolderOpen,
  HardDrive,
  LayoutDashboard,
  Package,
  PanelLeft,
  PanelLeftClose,
  Server,
  Settings,
  Settings2,
  Terminal,
  Users,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { APP_VERSION } from '@/lib/version';
import { Button, buttonVariants } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useSidebar } from '@/contexts/SidebarContext';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useServerStatus } from '@/hooks/use-server-status';
import { useModUpdates } from '@/hooks/use-mods';
import { NewTabLink } from '@/components/NewTabLink';
import {
  ACTIVE_NAV_LINK_CLASS,
  ExpandableNavItem,
  SidebarNavLink,
  type SubNavItem,
} from './ExpandableNavItem';

/** Top-level navigation items (non-expandable) */
const topNavItems = [{ to: '/', icon: LayoutDashboard, label: 'Dashboard' }];

/** Bottom navigation items (non-expandable) */
// Story 11.4: Removed top-level Mods - now under Game Server > Mods
const bottomNavItems = [{ to: '/config', icon: Settings, label: 'VSManager' }];

/** GitHub mark, inlined because lucide-react no longer ships brand icons */
function GithubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

interface SidebarProps {
  className?: string;
  /**
   * Story 21.8: rendered in the phone sheet. The sheet always shows the full sidebar, whatever
   * the stored preference, and has no collapse toggle.
   */
  inSheet?: boolean;
}

export function Sidebar({ className, inSheet = false }: SidebarProps) {
  const { isCollapsed: collapsed, toggleCollapse } = useSidebar();
  const isCollapsed = !inSheet && collapsed;
  const { preferences, setGameServerNavExpanded } = usePreferences();
  const { data: statusResponse } = useServerStatus();
  // Story 14.5: count of mods with an update available, shown on the Mods item
  const { data: updatesResponse } = useModUpdates();
  const updateCount = updatesResponse?.data?.updateCount ?? 0;

  // The console is Admin-only in the API; the link stays while the role is loading
  const { isAdmin, isKnown } = useIsAdmin();
  const showConsole = isAdmin || !isKnown;

  // Derive dynamic label for Version/Installation based on server state
  const serverState = statusResponse?.data?.state;
  const versionLabel = serverState === 'not_installed' ? 'Installation' : 'Version';

  // Build game server sub-items with dynamic label
  const gameServerSubItems: SubNavItem[] = [
    { to: '/game-server/version', icon: HardDrive, label: versionLabel },
    { to: '/game-server/settings', icon: Settings2, label: 'Settings' },
    // Story 29.2: the file manager (Epic 29 ADR-3)
    { to: '/game-server/files', icon: FolderOpen, label: 'Config Files' },
    {
      to: '/game-server/mods',
      icon: Package,
      label: 'Mods',
      badge: updateCount,
      badgeLabel: `${updateCount} mod ${updateCount === 1 ? 'update' : 'updates'} available`,
    },
    // Story 27.6: the whitelist and its mode (Epic 27 ADR-9 decision 1)
    { to: '/game-server/players', icon: Users, label: 'Players' },
    ...(showConsole ? [{ to: '/game-server/console', icon: Terminal, label: 'Console' }] : []),
  ];

  // Render a standard nav item (non-expandable)
  const renderNavItem = (item: { to: string; icon: typeof LayoutDashboard; label: string }) => {
    const navLink = (
      <SidebarNavLink
        key={item.to}
        to={item.to}
        end={item.to === '/'}
        aria-label={isCollapsed ? item.label : undefined}
        className={cn(
          buttonVariants({ variant: 'ghost', size: isCollapsed ? 'icon-sm' : 'sm' }),
          'w-full text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
          isCollapsed ? 'flex mx-auto justify-center max-lg:size-11' : 'justify-start'
        )}
        activeClassName={ACTIVE_NAV_LINK_CLASS}
      >
        <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
        {!isCollapsed && <span>{item.label}</span>}
      </SidebarNavLink>
    );

    if (isCollapsed) {
      return (
        <Tooltip key={item.to}>
          <TooltipTrigger asChild>{navLink}</TooltipTrigger>
          <TooltipContent side="right">{item.label}</TooltipContent>
        </Tooltip>
      );
    }

    return navLink;
  };

  const Wrapper = inSheet ? 'div' : 'aside';

  return (
    <TooltipProvider delayDuration={0}>
      <Wrapper
        data-testid="sidebar-root"
        className={cn('flex h-full flex-col border-r border-sidebar-border bg-sidebar', className)}
      >
        {/* Logo/Title */}
        <div
          className={cn(
            'flex h-12 items-center border-b border-sidebar-border',
            isCollapsed ? 'justify-center px-2' : 'px-3'
          )}
        >
          {isCollapsed ? (
            <img
              src="/vintagestory-icon.webp"
              srcSet="/vintagestory-icon.webp 1x, /vintagestory-icon@2x.webp 2x"
              alt="VS"
              className="h-6 w-6"
            />
          ) : (
            <img
              src="/vintagestory-logo.webp"
              srcSet="/vintagestory-logo.webp 1x, /vintagestory-logo@2x.webp 2x"
              alt="Vintage Story"
              className="h-6 w-auto"
            />
          )}
        </div>

        {/* Navigation */}
        <nav aria-label="Main navigation" className="flex-1 space-y-1 overflow-y-auto p-2">
          {/* Dashboard */}
          {topNavItems.map(renderNavItem)}

          {/* Game Server (expandable) */}
          <ExpandableNavItem
            icon={Server}
            label="Game Server"
            subItems={gameServerSubItems}
            isExpanded={preferences.gameServerNavExpanded}
            onExpandedChange={setGameServerNavExpanded}
            isCollapsed={isCollapsed}
            routePrefix="/game-server"
          />

          {/* Other nav items */}
          {bottomNavItems.map(renderNavItem)}
        </nav>

        <Separator className="bg-sidebar-border" />

        {/* Footer */}
        <div className="p-2">
          {/* Collapse toggle (not in the phone sheet; Story 21.8: named in both states) */}
          {!inSheet && (
            <Button
              variant="ghost"
              size={isCollapsed ? 'icon-sm' : 'sm'}
              onClick={toggleCollapse}
              aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              data-testid="sidebar-toggle"
              className={cn(
                'w-full text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                isCollapsed ? 'flex mx-auto justify-center max-lg:size-11' : 'justify-start'
              )}
            >
              {isCollapsed ? (
                <PanelLeft className="h-5 w-5" aria-hidden="true" />
              ) : (
                <>
                  <PanelLeftClose className="h-5 w-5" aria-hidden="true" />
                  <span className="ml-2">Collapse</span>
                </>
              )}
            </Button>
          )}

          {/* GitHub link + version */}
          <div
            className={cn(
              'mt-2 flex items-center text-xs text-muted-foreground',
              isCollapsed ? 'justify-center' : 'justify-between px-3'
            )}
          >
            {/* Story 21.6: named by hidden text, so the new-tab note is read too */}
            <NewTabLink
              href="https://github.com/craquehouse/vintagestory-server"
              className="hover:text-sidebar-foreground"
            >
              <GithubIcon className="h-4 w-4" />
              <span className="sr-only">GitHub</span>
            </NewTabLink>
            {!isCollapsed && <span>v{APP_VERSION}</span>}
          </div>
        </div>
      </Wrapper>
    </TooltipProvider>
  );
}
