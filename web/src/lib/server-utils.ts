/**
 * Server utility functions.
 *
 * Shared utilities for server state checks and common operations.
 */

import type { ServerState } from '@/api/types';

/**
 * Determines if the server is in an "installed" state (has a version installed).
 *
 * A server is considered installed if it's NOT in one of these states:
 * - 'not_installed': No server version has been downloaded
 * - 'installing': Server installation is in progress
 * - 'error': A fresh installation failed, so there is no server (a failed upgrade
 *   keeps the earlier version and reports 'installed')
 *
 * All other states (installed, starting, running, stopping) indicate a
 * server version is present.
 */
export function isServerInstalled(state: ServerState): boolean {
  return state !== 'not_installed' && state !== 'installing' && state !== 'error';
}

/**
 * Determines if the game server is active: running, or on its way up or down.
 *
 * The API refuses to install, upgrade or remove the server in these states
 * (409 SERVER_RUNNING); it has to be stopped first.
 */
export function isServerActive(state: ServerState | undefined): boolean {
  return state === 'starting' || state === 'running' || state === 'stopping';
}
