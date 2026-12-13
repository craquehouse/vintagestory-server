import { cn } from '@/lib/utils';
import type { ConnectionState } from '@/hooks/use-console-websocket';
import type { LogConnectionState } from '@/hooks/use-log-stream';
import type { ServerState } from '@/api/types';

export type DisplayConnectionState = ConnectionState | LogConnectionState;

export interface ConnectionStatusProps {
  /** Current WebSocket connection state */
  state: DisplayConnectionState;
  /** Current game server state (optional - for showing server not running) */
  serverState?: ServerState;
  /** Whether currently reconnecting */
  isReconnecting?: boolean;
  /** Current reconnection attempt number */
  retryCount?: number;
  /** Maximum reconnection attempts (default: 10) */
  maxRetries?: number;
  /** Additional CSS classes */
  className?: string;
}

interface StatusConfig {
  label: string;
  indicatorClass: string;
  textClass: string;
  pulse?: boolean;
}

/**
 * Get configuration for a connection state, considering server state and reconnection progress.
 */
function getStatusConfig(
  state: DisplayConnectionState,
  serverState?: ServerState,
  isReconnecting?: boolean,
  retryCount?: number,
  maxRetries: number = 10
): StatusConfig {
  if (isReconnecting) {
    const attempt = retryCount && retryCount > 0 ? retryCount : 1;
    return {
      label: `Reconnecting (${attempt}/${maxRetries})...`,
      indicatorClass: 'bg-warning',
      textClass: 'text-warning',
      pulse: true,
    };
  }

  switch (state) {
    case 'connecting':
      return {
        label: 'Connecting...',
        indicatorClass: 'bg-warning',
        textClass: 'text-warning',
        pulse: true,
      };
    case 'connected':
      // If connected but server not running, show yellow warning
      if (serverState && serverState !== 'running') {
        return {
          label: 'Server not running',
          indicatorClass: 'bg-warning',
          textClass: 'text-warning',
        };
      }
      return {
        label: 'Connected',
        indicatorClass: 'bg-success',
        textClass: 'text-success',
      };
    case 'disconnected':
      return {
        label: 'Disconnected',
        indicatorClass: 'bg-muted-foreground',
        textClass: 'text-muted-foreground',
      };
    case 'forbidden':
      return {
        label: 'Access Denied',
        indicatorClass: 'bg-destructive',
        textClass: 'text-destructive',
      };
    case 'token_error':
      return {
        label: 'Authentication Error',
        indicatorClass: 'bg-destructive',
        textClass: 'text-destructive',
      };
    case 'not_found':
      return {
        label: 'Log File Not Found',
        indicatorClass: 'bg-destructive',
        textClass: 'text-destructive',
      };
    case 'invalid':
      return {
        label: 'Invalid Log Request',
        indicatorClass: 'bg-destructive',
        textClass: 'text-destructive',
      };
    default: {
      // TypeScript exhaustive check
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}

/**
 * Connection status indicator with colored dot and label.
 *
 * Displays the current WebSocket connection state with appropriate
 * visual feedback:
 * - Green: Connected (WebSocket connected AND server running)
 * - Yellow: Connecting, or Server not running (WebSocket connected but server stopped)
 * - Gray: Disconnected
 * - Red: Access Denied (forbidden)
 *
 * Includes ARIA live region for screen reader announcements.
 *
 * @example
 * ```tsx
 * <ConnectionStatus state={connectionState} serverState={serverStatus?.state} />
 * ```
 */
export function ConnectionStatus({
  state,
  serverState,
  isReconnecting,
  retryCount,
  maxRetries = 10,
  className,
}: ConnectionStatusProps) {
  const config = getStatusConfig(state, serverState, isReconnecting, retryCount, maxRetries);

  return (
    <div
      className={cn('flex items-center gap-2', className)}
      role="status"
      aria-live="polite"
      aria-label={`Connection status: ${config.label}`}
    >
      <span
        className={cn(
          'inline-block h-2 w-2 rounded-full',
          config.indicatorClass,
          config.pulse && 'animate-pulse'
        )}
        aria-hidden="true"
      />
      <span className={cn('text-xs font-medium', config.textClass)}>{config.label}</span>
    </div>
  );
}
