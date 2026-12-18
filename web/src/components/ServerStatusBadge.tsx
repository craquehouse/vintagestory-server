import { Circle, Square, X, Loader2, WifiOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { ServerState } from '@/api/types';

export type { ServerState };

interface ServerStatusBadgeProps {
  state: ServerState;
  /**
   * The state is the last one known: the latest poll failed. The badge is dimmed and
   * marked with the lost connection icon, and says so in its title and accessible name;
   * from md up also in its text (Story 31.4, VSS-n2fn.1).
   */
  isStale?: boolean;
  className?: string;
}

/** What a stale badge adds to its title and accessible name. */
export const STALE_STATUS_TEXT = 'last known, connection lost';

/**
 * Visual indicator for server status with appropriate color and icon.
 *
 * States and their visual representation:
 * - Not Installed: Gray, empty circle
 * - Installing: Yellow, animated spinner
 * - Stopped (installed): Red, square icon
 * - Starting/Stopping: Yellow, animated spinner
 * - Running: Green, filled circle
 * - Error: Red, X icon
 */
export function ServerStatusBadge({ state, isStale = false, className }: ServerStatusBadgeProps) {
  const config = getStateConfig(state);
  const label = `Server status: ${config.label}`;

  return (
    <div
      className={cn(
        'inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-medium',
        config.bgClass,
        config.textClass,
        isStale && 'opacity-60',
        className
      )}
      role="status"
      aria-label={isStale ? `${label}, ${STALE_STATUS_TEXT}` : label}
      title={isStale ? `${label} (${STALE_STATUS_TEXT}, retrying)` : undefined}
      data-stale={isStale ? 'true' : undefined}
    >
      {isStale && (
        <WifiOff className="size-4" aria-hidden="true" data-testid="server-status-stale-icon" />
      )}
      <config.Icon
        className={cn('size-4', config.isAnimated && !isStale && 'animate-spin')}
        aria-hidden="true"
      />
      <span>{config.label}</span>
      {isStale && <span className="hidden md:inline">(last known)</span>}
    </div>
  );
}

interface StateConfig {
  label: string;
  Icon: typeof Circle;
  bgClass: string;
  textClass: string;
  isAnimated: boolean;
}

function getStateConfig(state: ServerState): StateConfig {
  switch (state) {
    case 'not_installed':
      return {
        label: 'Not Installed',
        Icon: Circle,
        bgClass: 'bg-muted/50',
        textClass: 'text-muted-foreground',
        isAnimated: false,
      };
    case 'installing':
      return {
        label: 'Installing',
        Icon: Loader2,
        bgClass: 'bg-warning/20',
        textClass: 'text-warning',
        isAnimated: true,
      };
    case 'installed':
      return {
        label: 'Stopped',
        Icon: Square,
        bgClass: 'bg-destructive/20',
        textClass: 'text-destructive',
        isAnimated: false,
      };
    case 'starting':
      return {
        label: 'Starting',
        Icon: Loader2,
        bgClass: 'bg-warning/20',
        textClass: 'text-warning',
        isAnimated: true,
      };
    case 'running':
      return {
        label: 'Running',
        Icon: Circle,
        bgClass: 'bg-success/20',
        textClass: 'text-success',
        isAnimated: false,
      };
    case 'stopping':
      return {
        label: 'Stopping',
        Icon: Loader2,
        bgClass: 'bg-warning/20',
        textClass: 'text-warning',
        isAnimated: true,
      };
    case 'error':
      return {
        label: 'Error',
        Icon: X,
        bgClass: 'bg-destructive/20',
        textClass: 'text-destructive',
        isAnimated: false,
      };
    default: {
      // TypeScript exhaustive check
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}
