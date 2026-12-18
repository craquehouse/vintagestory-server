import { useEffect, type ReactNode } from 'react';
import { matchPath, useLocation } from 'react-router';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { useSidebar } from '@/contexts/SidebarContext';
import { Sheet, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { PendingRestartBanner } from '@/components/PendingRestartBanner';
import { useDocumentTitle } from '@/hooks/use-document-title';
import { MD_UP_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { useModsPendingRestart } from '@/hooks/use-mods';
import {
  useRefreshModDataOnGameVersionChange,
  useServerStateToasts,
  useServerStatus,
} from '@/hooks/use-server-status';
import { useRefreshOnWorldChange } from '@/hooks/use-worlds';
import { FULL_WIDTH_ROUTES, PAGE_CONTENT_WIDTH } from './content-width';

interface LayoutProps {
  children: ReactNode;
}

export function Layout({ children }: LayoutProps) {
  const { isCollapsed, isMobileOpen, setMobileOpen } = useSidebar();
  // Story 21.4: mod data follows the installed game version
  useRefreshModDataOnGameVersionChange();
  // Story 31.4 (Epic 31 ADR-7): after a world switch every page shows the new world's data
  useRefreshOnWorldChange();
  // Installations and changes made elsewhere are reported on every page
  useServerStateToasts(useServerStatus().data?.data?.state);
  // Story 21.8 (ADR-15): every page but the console is at most 1280px wide, centered
  const { pathname } = useLocation();
  const fullWidth = FULL_WIDTH_ROUTES.some((path) => matchPath(path, pathname) !== null);
  useDocumentTitle(pathname);
  // Below md the header has no room for the restart banner, so it gets a bar of its own
  const mdUp = useMediaQuery(MD_UP_QUERY);
  const pendingRestart = useModsPendingRestart();
  const showRestartBar = pendingRestart && !mdUp;

  useEffect(() => {
    setMobileOpen(false);
  }, [pathname, setMobileOpen]);

  return (
    <div
      className="min-h-screen bg-background"
      style={
        {
          '--sidebar-width': isCollapsed ? '64px' : '160px',
          // Subtracted by pages that fill the viewport (ConsolePage)
          '--restart-bar-height': showRestartBar ? '48px' : '0px',
        } as React.CSSProperties
      }
    >
      {/* First in the tab order: lets keyboard users jump over the navigation */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:ring-2 focus:ring-ring focus:outline-none"
      >
        Skip to main content
      </a>

      {/* Mobile sidebar sheet */}
      <Sheet open={isMobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-64 p-0">
          <SheetTitle className="sr-only">Navigation menu</SheetTitle>
          <SheetDescription className="sr-only">
            Main navigation links for the application
          </SheetDescription>
          <Sidebar inSheet />
        </SheetContent>
      </Sheet>

      {/* Desktop sidebar */}
      <div
        className="fixed inset-y-0 left-0 z-30 hidden transition-all duration-300 md:block"
        data-testid="desktop-sidebar"
        style={{ width: 'var(--sidebar-width)' }}
      >
        <Sidebar />
      </div>

      {/* Header */}
      <Header />

      {/* Main content */}
      <main
        id="main-content"
        tabIndex={-1}
        className="pt-12 transition-all duration-300 outline-none md:ml-[var(--sidebar-width)]"
      >
        {showRestartBar && (
          <div
            className="sticky top-12 z-30 h-[var(--restart-bar-height)] border-b border-border bg-background"
            data-testid="pending-restart-bar"
          >
            <PendingRestartBanner className="h-full rounded-none py-0" />
          </div>
        )}
        <div className="p-4 md:p-6">
          <div className={fullWidth ? undefined : PAGE_CONTENT_WIDTH} data-testid="page-content">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
