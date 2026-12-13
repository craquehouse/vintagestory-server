/**
 * ExpandableNavItem - A navigation item that can expand to show nested sub-items.
 *
 * Used for hierarchical navigation in the sidebar, such as Game Server section
 * with sub-pages (Version, Settings, Mods, Console).
 *
 * Story: 11-1-sub-navigation-infrastructure
 */

import { useState, useEffect, useRef, type ReactElement, type ComponentProps } from 'react';
import { NavLink, useLocation } from 'react-router';
import { ChevronDown, ChevronRight, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/** Active styling for sidebar navigation links (readable in both light and dark tokens). */
export const ACTIVE_NAV_LINK_CLASS = 'bg-sidebar-border/40 text-sidebar-foreground font-medium';

export interface SidebarNavLinkProps extends Omit<ComponentProps<typeof NavLink>, 'className'> {
  className?: string;
  activeClassName?: string;
}

/**
 * NavLink wrapper whose own `className` prop is a string so Radix `Slot`
 * (e.g. `TooltipTrigger asChild`) can merge props without stringifying React Router's
 * `({ isActive }) => ...` callback.
 */
export function SidebarNavLink({ className, activeClassName, ...props }: SidebarNavLinkProps) {
  return (
    <NavLink {...props} className={({ isActive }) => cn(className, isActive && activeClassName)} />
  );
}

/** Sub-navigation item definition */
export interface SubNavItem {
  to: string;
  icon: LucideIcon;
  label: string;
  /** Count shown as a pill when greater than 0 (Story 14.5: mod updates) */
  badge?: number;
  /** Screen reader text for the badge, e.g. "2 mod updates available" */
  badgeLabel?: string;
}

function badgeText(item: SubNavItem): string {
  return item.badgeLabel ?? `${item.label}: ${item.badge}`;
}

/** Count pill; the number is visual, the label is read by screen readers. */
function CountBadge({ count, label, testId }: { count: number; label: string; testId: string }) {
  return (
    <span
      className="ml-auto rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold leading-none text-primary-foreground"
      data-testid={testId}
    >
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{`, ${label}`}</span>
    </span>
  );
}

/**
 * Dot for icons where a count pill does not fit. It is visual only: callers give the
 * count in a tooltip and the item's accessible name.
 */
function CountDot({ testId, className = 'right-1 top-1' }: { testId: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('absolute h-2 w-2 rounded-full bg-primary', className)}
      data-testid={testId}
    />
  );
}

interface ExpandableNavItemProps {
  /** Icon to display for the parent item */
  icon: LucideIcon;
  /** Label for the parent item */
  label: string;
  /** Nested navigation items */
  subItems: SubNavItem[];
  /** Whether the item is expanded */
  isExpanded: boolean;
  /** Callback when expanded state changes */
  onExpandedChange: (expanded: boolean) => void;
  /** Whether the sidebar is collapsed (icon-only mode) */
  isCollapsed?: boolean;
  /** Route prefix for auto-expansion (e.g., "/game-server") */
  routePrefix: string;
}

/**
 * ExpandableNavItem component that toggles open/closed to reveal sub-navigation items.
 * Supports both expanded sidebar (inline sub-items) and collapsed sidebar (flyout menu).
 */
export function ExpandableNavItem({
  icon: Icon,
  label,
  subItems,
  isExpanded,
  onExpandedChange,
  isCollapsed = false,
  routePrefix,
}: ExpandableNavItemProps) {
  const location = useLocation();
  const [isOpen, setIsOpen] = useState(isExpanded);
  const isOpenRef = useRef(isOpen);
  const onExpandedChangeRef = useRef(onExpandedChange);
  const prevPathnameRef = useRef<string | null>(null);

  // Sync internal state with prop
  useEffect(() => {
    setIsOpen(isExpanded);
    isOpenRef.current = isExpanded;
  }, [isExpanded]);

  useEffect(() => {
    isOpenRef.current = isOpen;
  }, [isOpen]);

  useEffect(() => {
    onExpandedChangeRef.current = onExpandedChange;
  }, [onExpandedChange]);

  // Auto-expand only when entering a matching route (not when manually collapsed on one)
  useEffect(() => {
    const matchesPrefix = (pathname: string) =>
      routePrefix.endsWith('/')
        ? pathname.startsWith(routePrefix)
        : pathname === routePrefix || pathname.startsWith(`${routePrefix}/`);

    const prevPathname = prevPathnameRef.current;
    const wasOnSubRoute = prevPathname !== null && matchesPrefix(prevPathname);
    const isOnSubRoute = matchesPrefix(location.pathname);
    prevPathnameRef.current = location.pathname;

    if (isOnSubRoute && !wasOnSubRoute && !isOpenRef.current) {
      isOpenRef.current = true;
      setIsOpen(true);
      onExpandedChangeRef.current(true);
    }
  }, [location.pathname, routePrefix]);

  const handleToggle = () => {
    const newState = !isOpen;
    isOpenRef.current = newState;
    setIsOpen(newState);
    onExpandedChange(newState);
  };

  // Story 14.5: badges on sub-items; the parent shows their total while closed
  const badgedItems = subItems.filter((item) => (item.badge ?? 0) > 0);
  const badgeTotal = badgedItems.reduce((sum, item) => sum + (item.badge ?? 0), 0);
  const parentBadgeLabel = badgedItems.map(badgeText).join(', ');
  const showParentBadge = !isOpen && badgeTotal > 0;

  // The dot alone does not say what it counts; explain it on hover, as the collapsed
  // sidebar's tooltip does
  const withBadgeTooltip = (trigger: ReactElement) =>
    showParentBadge ? (
      <Tooltip>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent side="right">{`${label} (${badgeTotal})`}</TooltipContent>
      </Tooltip>
    ) : (
      trigger
    );

  // Check if any sub-item is currently active
  const isAnySubItemActive = subItems.some(
    (item) => location.pathname === item.to || location.pathname.startsWith(item.to + '/')
  );

  // Collapsed sidebar mode - render icon-only with expandable sub-items below
  if (isCollapsed) {
    return (
      <div className="space-y-1">
        {/* Parent item with tooltip for label */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className={cn(
                'relative flex mx-auto w-full justify-center max-lg:size-11',
                'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
                isAnySubItemActive && 'bg-sidebar-accent/50'
              )}
              onClick={handleToggle}
              aria-expanded={isOpen}
              aria-label={!isOpen && badgeTotal > 0 ? `${label}, ${parentBadgeLabel}` : label}
              data-testid="collapsed-nav-trigger"
            >
              <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              {!isOpen && badgeTotal > 0 && <CountDot testId="nav-parent-badge" />}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="right">
            {!isOpen && badgeTotal > 0 ? `${label} (${badgeTotal})` : label}
          </TooltipContent>
        </Tooltip>

        {/* Sub-items expanded below (icons only with tooltips) */}
        {/* The open height is the items' own: a grid row from 0fr to 1fr animates without a
            fixed maximum, which cut off a fifth item (Story 27.6 added Players) */}
        <div
          className={cn(
            'grid transition-all duration-200 ease-in-out',
            isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
          )}
          inert={!isOpen}
          data-testid="collapsed-sub-items-container"
        >
          <div className="min-h-0 space-y-1 overflow-hidden">
            {subItems.map((item) => (
              <Tooltip key={item.to}>
                <TooltipTrigger asChild>
                  <SidebarNavLink
                    to={item.to}
                    aria-label={
                      (item.badge ?? 0) > 0 ? `${item.label}, ${badgeText(item)}` : item.label
                    }
                    className={cn(
                      buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
                      'relative flex mx-auto w-full justify-center max-lg:size-11 text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
                    )}
                    activeClassName={ACTIVE_NAV_LINK_CLASS}
                  >
                    <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {(item.badge ?? 0) > 0 && <CountDot testId={`nav-badge-${item.label}`} />}
                  </SidebarNavLink>
                </TooltipTrigger>
                <TooltipContent side="right">
                  {(item.badge ?? 0) > 0 ? `${item.label} (${item.badge})` : item.label}
                </TooltipContent>
              </Tooltip>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // Expanded sidebar mode - render expandable section
  return (
    <div className="space-y-1">
      {/* Parent item with expand/collapse toggle */}
      {withBadgeTooltip(
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            'w-full justify-start',
            'text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
            isAnySubItemActive && 'bg-sidebar-accent/50'
          )}
          onClick={handleToggle}
          aria-expanded={isOpen}
          data-testid="expandable-nav-toggle"
        >
          {/* A count pill does not fit beside the label and chevron; use a dot on the icon */}
          <span className="relative shrink-0">
            <Icon className="h-5 w-5" aria-hidden="true" />
            {showParentBadge && (
              <CountDot testId="nav-parent-badge" className="-right-0.5 -top-0.5" />
            )}
          </span>
          <span className="flex-1 text-left">
            {label}
            {showParentBadge && <span className="sr-only">{`, ${parentBadgeLabel}`}</span>}
          </span>
          {isOpen ? (
            <ChevronDown
              className="h-4 w-4 shrink-0"
              aria-hidden="true"
              data-testid="chevron-down"
            />
          ) : (
            <ChevronRight
              className="h-4 w-4 shrink-0"
              aria-hidden="true"
              data-testid="chevron-right"
            />
          )}
        </Button>
      )}

      {/* Sub-items with smooth animation */}
      <div
        className={cn(
          'grid transition-all duration-200 ease-in-out',
          isOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        )}
        inert={!isOpen}
        data-testid="sub-items-container"
      >
        <div className="ml-4 min-h-0 space-y-1 overflow-hidden border-l border-sidebar-border pl-2">
          {subItems.map((item) => (
            <SidebarNavLink
              key={item.to}
              to={item.to}
              className={cn(
                buttonVariants({ variant: 'ghost', size: 'sm' }),
                'w-full justify-start text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground'
              )}
              activeClassName={ACTIVE_NAV_LINK_CLASS}
            >
              <item.icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
              {(item.badge ?? 0) > 0 && (
                <CountBadge
                  count={item.badge ?? 0}
                  label={badgeText(item)}
                  testId={`nav-badge-${item.label}`}
                />
              )}
            </SidebarNavLink>
          ))}
        </div>
      </div>
    </div>
  );
}
