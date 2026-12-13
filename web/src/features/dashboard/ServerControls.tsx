import { useState } from 'react';
import { Play, Square, RotateCcw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { describePlayers, useConfirmedRestart } from '@/hooks/use-confirmed-restart';
import { useStartServer, useStopServer } from '@/hooks/use-server-status';
import { ConfirmDialog } from '@/features/settings/ConfirmDialog';
import type { ServerState } from '@/api/types';

interface ServerControlsProps {
  serverState: ServerState;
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
 * their number is not known (useConfirmedRestart). The mutation hooks report the results
 * with toasts.
 */
export function ServerControls({ serverState }: ServerControlsProps) {
  const { isAdmin, isKnown } = useIsAdmin();
  const startMutation = useStartServer();
  const stopMutation = useStopServer();
  // Ask about the running server only; if it stops meanwhile, the question is dropped
  const { requestRestart, isRestarting, playersOnline, dialogProps } = useConfirmedRestart({
    enabled: isAdmin && serverState === 'running',
    serverState,
  });

  const isTransitional =
    serverState === 'starting' || serverState === 'stopping' || serverState === 'installing';

  const canStart =
    isAdmin && serverState === 'installed' && !startMutation.isPending && !isTransitional;

  const canStop =
    isAdmin &&
    serverState === 'running' &&
    !stopMutation.isPending &&
    !isRestarting &&
    !isTransitional;

  const canRestart =
    isAdmin &&
    serverState === 'running' &&
    !isRestarting &&
    !stopMutation.isPending &&
    !isTransitional;

  const [isConfirmingStop, setIsConfirmingStop] = useState(false);
  if (isConfirmingStop && serverState !== 'running') {
    setIsConfirmingStop(false);
  }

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
        onClick={() => setIsConfirmingStop(true)}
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
        onClick={requestRestart}
        disabled={!canRestart}
        variant="secondary"
        size="sm"
        aria-label="Restart server"
      >
        {isRestarting ? <Loader2 className="animate-spin" /> : <RotateCcw />}
        Restart
      </Button>

      <ConfirmDialog
        open={isConfirmingStop}
        title="Stop the server?"
        description={`The server will shut down. ${describePlayers(playersOnline)}`}
        confirmLabel="Stop Server"
        cancelLabel="Cancel"
        onConfirm={() => {
          setIsConfirmingStop(false);
          stopMutation.mutate();
        }}
        onCancel={() => setIsConfirmingStop(false)}
        data-testid="stop-confirm-dialog"
      />
      <ConfirmDialog {...dialogProps} />
    </div>
  );
}
