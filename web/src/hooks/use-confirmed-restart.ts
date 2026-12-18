/**
 * The one rule for restarting the server from the UI, shared by every restart button:
 * ask first when players are online, or when their number is not known.
 */

import { useState } from 'react';
import type { ServerState } from '@/api/types';
import type { ConfirmDialogProps } from '@/features/settings/ConfirmDialog';
import { useCurrentMetrics } from '@/hooks/use-metrics';
import { useRestartServer } from '@/hooks/use-server-status';
import { isValidNumeric } from '@/lib/numeric-utils';
import { isServerActive } from '@/lib/server-utils';

/** What a stop or restart does to the players; `null` is an unknown count. */
export function describePlayers(playersOnline: number | null): string {
  if (playersOnline === null) return 'Any connected players will be disconnected.';
  if (playersOnline === 0) return 'No players are online.';
  return playersOnline === 1
    ? '1 player is online and will be disconnected.'
    : `${playersOnline} players are online and will be disconnected.`;
}

/**
 * The number of players online, for a question before a stop, restart or switch; `null`
 * when it is not known.
 *
 * @param enabled - False for a key that is not Admin: the API refuses it the metrics
 * @param serverState - The server's state; `undefined` when it is not known
 */
export function usePlayersOnline({
  enabled,
  serverState,
}: {
  enabled: boolean;
  serverState: ServerState | undefined;
}): number | null {
  // Unknown while loading or failing, before the first collection, and when stale: where
  // nothing else polls the metrics, the cached count can be minutes old
  const { data, isError, isStale } = useCurrentMetrics({ enabled });
  const reportedPlayers = data?.data?.playersOnline;
  if (serverState !== undefined && !isServerActive(serverState)) {
    // No game process, so nobody is online; the API reports no count then
    return 0;
  }
  if (!isError && !isStale && isValidNumeric(reportedPlayers)) {
    return reportedPlayers;
  }
  return null;
}

interface ConfirmedRestartOptions {
  /**
   * Whether the restart is offered now. Pass false for a key that is not Admin: the API
   * refuses it the player count. While false nothing is requested, and an open question
   * is dropped.
   */
  enabled: boolean;
  /** The server's state; `undefined` when it is not known */
  serverState: ServerState | undefined;
  /** Called after a successful restart */
  onSuccess?: () => void;
}

/**
 * Restart the server, with a confirmation when that could disconnect players.
 *
 * Call `requestRestart` on a click and render `<ConfirmDialog {...dialogProps} />`.
 * `useRestartServer` reports the result with a toast.
 *
 * @example
 * const { requestRestart, isRestarting, dialogProps } = useConfirmedRestart({
 *   enabled: isAdmin,
 *   serverState,
 * });
 */
export function useConfirmedRestart({ enabled, serverState, onSuccess }: ConfirmedRestartOptions) {
  const { mutate, isPending: isRestarting } = useRestartServer();
  const [isConfirming, setIsConfirming] = useState(false);
  if (isConfirming && !enabled) {
    setIsConfirming(false);
  }

  const playersOnline = usePlayersOnline({ enabled, serverState });

  const restart = () => mutate(undefined, { onSuccess: () => onSuccess?.() });

  const dialogProps: ConfirmDialogProps = {
    open: isConfirming,
    title: 'Restart the server?',
    description: `The server will shut down and start again. ${describePlayers(playersOnline)}`,
    confirmLabel: 'Restart Server',
    cancelLabel: 'Cancel',
    onConfirm: () => {
      setIsConfirming(false);
      restart();
    },
    onCancel: () => setIsConfirming(false),
    'data-testid': 'restart-confirm-dialog',
  };

  return {
    /** Restart at once when nobody is online, else open the dialog */
    requestRestart: () => (playersOnline === 0 ? restart() : setIsConfirming(true)),
    isRestarting,
    /** `null` when not known */
    playersOnline,
    dialogProps,
  };
}
