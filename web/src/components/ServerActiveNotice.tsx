/**
 * Says that the game server has to be stopped first, with a link to the server controls.
 *
 * The API refuses to install, upgrade or remove the server while it is running, starting
 * or stopping (409 SERVER_RUNNING). It does not stop the server itself. Renders nothing
 * when the server is not active.
 */

import { Link } from 'react-router';
import { AlertTriangle } from 'lucide-react';
import { isServerActive } from '@/lib/server-utils';
import type { ServerState } from '@/api/types';

interface ServerActiveNoticeProps {
  serverState: ServerState;
  /** What needs a stopped server, e.g. "change the version" */
  purpose: string;
}

export function ServerActiveNotice({ serverState, purpose }: ServerActiveNoticeProps) {
  if (!isServerActive(serverState)) return null;

  return (
    <div
      className="flex items-start gap-2 rounded-md bg-warning/10 border border-warning/20 p-3"
      data-testid="server-running-warning"
    >
      <AlertTriangle className="h-5 w-5 text-warning flex-shrink-0 mt-0.5" aria-hidden="true" />
      <p className="text-sm text-warning">
        {serverState === 'stopping'
          ? `The server is stopping. Wait until it has stopped to ${purpose}.`
          : `The server is ${serverState}. Stop it first to ${purpose}.`}{' '}
        <Link to="/" className="underline underline-offset-2 hover:text-foreground">
          Go to the server controls
        </Link>
      </p>
    </div>
  );
}
