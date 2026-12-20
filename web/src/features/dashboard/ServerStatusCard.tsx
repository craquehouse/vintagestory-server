/**
 * ServerStatusCard component for displaying server state and controls.
 *
 * Story 12.4: Dashboard Stats Cards
 *
 * Shows server status badge with Start/Stop/Restart controls (AC: 3).
 * Shows the exit code of a run that did not end cleanly.
 * Story 33.6: Stratum shows as "Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)".
 * Integrates with existing ServerControls component.
 */

import { memo } from 'react';
import { AlertTriangle, Server } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ServerStatusBadge } from '@/components/ServerStatusBadge';
import { installedBuildLabel } from '@/lib/server-build';
import { cn } from '@/lib/utils';
import { ServerControls } from './ServerControls';
import type { ServerBuild, ServerState } from '@/api/types';

export interface ServerStatusCardProps {
  /** Current server state */
  state: ServerState;
  /** Server version (if installed): the base game version */
  version?: string | null;
  /** The installed build and its own version (Story 33.6) */
  build?: ServerBuild | null;
  buildVersion?: string | null;
  /** Exit code of the last run; null when there is none */
  lastExitCode?: number | null;
  /** Whether the data is loading */
  isLoading?: boolean;
}

/** Exit codes of a process ended by SIGTERM, which is how the API stops the server. */
const SIGTERM_EXIT_CODES = [143, -15];

/**
 * The non-zero exit code of the last run, as a warning unless a stop signal caused it.
 */
function ExitCode({ code }: { code: number }) {
  const stoppedBySignal = SIGTERM_EXIT_CODES.includes(code);

  return (
    <div
      className={cn(
        'flex items-center gap-2 text-sm',
        stoppedBySignal ? 'text-muted-foreground' : 'text-destructive'
      )}
      data-testid="server-status-card-exit-code"
    >
      {!stoppedBySignal && <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />}
      {stoppedBySignal
        ? `Ended by a stop signal (exit code ${code})`
        : `The server exited unexpectedly (exit code ${code})`}
    </div>
  );
}

/**
 * ServerStatusCard displays server status and controls.
 *
 * Uses existing ServerStatusBadge and ServerControls components.
 * Provides Start/Stop/Restart buttons (AC: 3).
 * Memoized to prevent unnecessary re-renders when parent updates.
 */
export const ServerStatusCard = memo(function ServerStatusCard({
  state,
  version,
  build = null,
  buildVersion = null,
  lastExitCode,
  isLoading,
}: ServerStatusCardProps) {
  // Loading state
  if (isLoading) {
    return (
      <Card className="min-h-[140px]" data-testid="server-status-card">
        <CardHeader className="pb-2">
          <div className="flex items-center gap-3">
            <Server className="size-5 text-muted-foreground" aria-hidden="true" />
            <CardTitle className="text-base font-medium">Server Status</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          <div className="text-muted-foreground">Loading...</div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="min-h-[140px]" data-testid="server-status-card">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Server className="size-5 text-muted-foreground" aria-hidden="true" />
            <CardTitle className="text-base font-medium">Server Status</CardTitle>
          </div>
          <ServerStatusBadge state={state} />
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {version && (
          <div className="text-sm text-muted-foreground" data-testid="server-status-card-version">
            {build === 'stratum'
              ? installedBuildLabel({ build, buildVersion, version })
              : `Version ${version}`}
          </div>
        )}
        {state === 'installed' && lastExitCode != null && lastExitCode !== 0 && (
          <ExitCode code={lastExitCode} />
        )}
        <div data-testid="server-status-card-controls">
          <ServerControls serverState={state} />
        </div>
      </CardContent>
    </Card>
  );
});
