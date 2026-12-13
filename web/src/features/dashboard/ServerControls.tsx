import { useState } from 'react';
import { Play, Square, RotateCcw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useStartServer, useStopServer, useRestartServer } from '@/hooks/use-server-status';
import { useCurrentMetrics } from '@/hooks/use-metrics';
import { isValidNumeric } from '@/lib/numeric-utils';
import { ConfirmDialog } from '@/features/settings/ConfirmDialog';
import type { ServerState } from '@/api/types';

interface ServerControlsProps {
  serverState: ServerState;
}

/** What a stop or restart does to the players; `null` is an unknown count. */
function describePlayers(playersOnline: number | null): string {
  if (playersOnline === null) return 'Any connected players will be disconnected.';
  if (playersOnline === 0) return 'No players are online.';
  return playersOnline === 1
    ? '1 player is online and will be disconnected.'
    : `${playersOnline} players are online and will be disconnected.`;
}

/**
 * Server control buttons for Start, Stop, and Restart actions.
 *
 * Button enable/disable logic based on server state:
 * - Start: Enabled when server is installed (stopped)
 * - Stop: Enabled when server is running
 * - Restart: Enabled when server is running
 *
 * All buttons disabled during transitional states (starting, stopping, installing).
 *
 * Admin only: nothing is rendered for another key. While the role is loading the buttons
 * are disabled, so an Admin does not see them appear.
 *
 * Stop always asks for confirmation. Restart asks only when players are online, or when
 * their number is not known. The mutation hooks report the results with toasts.
 */
export function ServerControls({ serverState }: ServerControlsProps) {
  const { isAdmin, isKnown } = useIsAdmin();
  const startMutation = useStartServer();
  const stopMutation = useStopServer();
  const restartMutation = useRestartServer();

  const isTransitional =
    serverState === 'starting' || serverState === 'stopping' || serverState === 'installing';

  const canStart =
    isAdmin && serverState === 'installed' && !startMutation.isPending && !isTransitional;

  const canStop =
    isAdmin &&
    serverState === 'running' &&
    !stopMutation.isPending &&
    !restartMutation.isPending &&
    !isTransitional;

  const canRestart =
    isAdmin &&
    serverState === 'running' &&
    !restartMutation.isPending &&
    !stopMutation.isPending &&
    !isTransitional;

  // Ask about the running server only; if it stops meanwhile, forget the question
  const [confirming, setConfirming] = useState<'stop' | 'restart' | null>(null);
  if (confirming !== null && serverState !== 'running') {
    setConfirming(null);
  }

  // null: not known (metrics loading, failing, or not collected yet)
  const { data: metricsResponse, isError: isMetricsError } = useCurrentMetrics({
    enabled: isAdmin,
  });
  const reportedPlayers = metricsResponse?.data?.playersOnline;
  const playersOnline = !isMetricsError && isValidNumeric(reportedPlayers) ? reportedPlayers : null;

  const handleRestart = () => {
    if (playersOnline === 0) {
      restartMutation.mutate();
    } else {
      setConfirming('restart');
    }
  };

  if (isKnown && !isAdmin) {
    return null;
  }

  return (
    <div className="flex items-center gap-2">
      <Button
        onClick={() => startMutation.mutate()}
        disabled={!canStart}
        variant="default"
        size="sm"
        aria-label="Start server"
      >
        {startMutation.isPending ? <Loader2 className="animate-spin" /> : <Play />}
        Start
      </Button>

      <Button
        onClick={() => setConfirming('stop')}
        disabled={!canStop}
        variant="outline"
        size="sm"
        className="border-destructive text-destructive hover:bg-destructive/10"
        aria-label="Stop server"
      >
        {stopMutation.isPending ? <Loader2 className="animate-spin" /> : <Square />}
        Stop
      </Button>

      <Button
        onClick={handleRestart}
        disabled={!canRestart}
        variant="secondary"
        size="sm"
        aria-label="Restart server"
      >
        {restartMutation.isPending ? <Loader2 className="animate-spin" /> : <RotateCcw />}
        Restart
      </Button>

      <ConfirmDialog
        open={confirming === 'stop'}
        title="Stop the server?"
        description={`The server will shut down. ${describePlayers(playersOnline)}`}
        confirmLabel="Stop Server"
        cancelLabel="Cancel"
        onConfirm={() => {
          setConfirming(null);
          stopMutation.mutate();
        }}
        onCancel={() => setConfirming(null)}
        data-testid="stop-confirm-dialog"
      />
      <ConfirmDialog
        open={confirming === 'restart'}
        title="Restart the server?"
        description={`The server will shut down and start again. ${describePlayers(playersOnline)}`}
        confirmLabel="Restart Server"
        cancelLabel="Cancel"
        onConfirm={() => {
          setConfirming(null);
          restartMutation.mutate();
        }}
        onCancel={() => setConfirming(null)}
        data-testid="restart-confirm-dialog"
      />
    </div>
  );
}
