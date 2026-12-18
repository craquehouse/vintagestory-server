/**
 * The dialog that switches to another world (Story 31.4, Epic 31 ADR-7 decision 3).
 *
 * It names both worlds and says the game server stays stopped. While the game runs, its
 * button is "Stop and switch", with the players online: it stops the game, and only once
 * that worked, switches. The switch can still be refused after the stop (something else
 * started meanwhile); the dialog then says why, and that the game is stopped, unless the
 * refusal says the game runs or is starting again. Refusals stay in the dialog, whose
 * button can be pressed again.
 */

import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { ApiError } from '@/api/errors';
import type { World, WorldSwitchReason } from '@/api/types';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { describePlayers, usePlayersOnline } from '@/hooks/use-confirmed-restart';
import { useServerStatus, useStopServer } from '@/hooks/use-server-status';
import { useActivateWorld } from '@/hooks/use-worlds';

/** Refusals that say the game runs, or is starting, again: started after this dialog's stop. */
const GAME_NOT_STOPPED: readonly WorldSwitchReason[] = ['game_running', 'lifecycle_busy'];

function saysGameNotStopped(failure: Error): boolean {
  if (!(failure instanceof ApiError) || failure.code !== 'WORLD_SWITCH_BLOCKED') return false;
  return GAME_NOT_STOPPED.some((reason) => reason === failure.details?.reason);
}

/** The API's messages have no final stop; another sentence follows this one. */
function asSentence(text: string): string {
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

interface SwitchWorldDialogProps {
  /** The world to switch to */
  target: World;
  /** The world active now; undefined if it is not listed */
  active: World | undefined;
  onClose: () => void;
}

export function SwitchWorldDialog({ target, active, onClose }: SwitchWorldDialogProps) {
  const { isAdmin } = useIsAdmin();
  const serverState = useServerStatus().data?.data?.state;
  const stop = useStopServer();
  const activate = useActivateWorld();
  const [error, setError] = useState<string | null>(null);
  const noteId = useId();

  const busy = stop.isPending ? 'stopping' : activate.isPending ? 'switching' : null;
  // While its own stop runs, the state shown is 'stopping': that is this dialog's work
  const mustStop = serverState === 'running';
  const transitional =
    busy === null &&
    (serverState === 'starting' || serverState === 'stopping' || serverState === 'installing');
  const playersOnline = usePlayersOnline({ enabled: isAdmin, serverState });
  const activeName = active?.name ?? 'the active world';

  const switchWorld = (afterStop: boolean) => {
    activate.mutate(target.id, {
      onSuccess: () => {
        onClose();
        toast.success(`Switched to world "${target.name}"`);
      },
      onError: (failure) =>
        setError(
          afterStop && !saysGameNotStopped(failure)
            ? `${asSentence(failure.message)} The game server is stopped.`
            : failure.message
        ),
    });
  };

  const confirm = () => {
    if (busy !== null || transitional) return;
    setError(null);
    if (!mustStop) {
      switchWorld(false);
      return;
    }
    stop.mutate(undefined, {
      onSuccess: () => switchWorld(true),
      // useStopServer shows its own toast with the reason
      onError: () => setError('The game server did not stop, so the world was not switched.'),
    });
  };

  const label =
    busy === 'stopping'
      ? 'Stopping…'
      : busy === 'switching'
        ? 'Switching…'
        : mustStop
          ? 'Stop and switch'
          : 'Switch';

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        // Not while it works: the switch must follow the stop
        if (!next && busy === null) onClose();
      }}
    >
      <DialogContent data-testid="switch-world-dialog">
        <DialogHeader>
          <DialogTitle className="px-6 leading-tight wrap-anywhere sm:pl-0">
            Switch to {target.name}?
          </DialogTitle>
          <DialogDescription className="wrap-anywhere">
            From {activeName} to {target.name}. The game server stays stopped after the switch;
            start it when you are ready.
          </DialogDescription>
        </DialogHeader>

        {!target.primary && (
          <p className="text-sm wrap-anywhere text-warning" data-testid="switch-world-not-primary">
            {target.name} is not the primary world; the header will show it in the warning colour.
          </p>
        )}

        {mustStop && busy !== 'switching' && (
          <p className="text-sm" data-testid="switch-world-players">
            {describePlayers(playersOnline)}
          </p>
        )}

        {transitional && (
          <p id={noteId} className="text-sm text-muted-foreground" data-testid="switch-world-wait">
            The game server is starting or stopping (or installing); switch when it is stopped.
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="text-sm wrap-anywhere text-destructive"
            data-testid="switch-world-error"
          >
            {error}
          </p>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={onClose}
            disabled={busy !== null}
          >
            Cancel
          </Button>
          <Button
            type="button"
            className="min-h-11 aria-disabled:opacity-50"
            onClick={confirm}
            disabled={transitional}
            aria-describedby={transitional ? noteId : undefined}
            // Not `disabled` while it works, which would lose the keyboard focus
            aria-disabled={busy !== null}
            data-testid="switch-world-confirm"
          >
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
            {label}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
