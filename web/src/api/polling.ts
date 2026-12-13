/**
 * Polling that stops when the API refuses the key.
 */

import { ForbiddenError, UnauthorizedError } from './errors';

/**
 * A `refetchInterval` that polls at `interval` and stops after a 401 or 403: asking again
 * with the same key gets the same answer. A later fetch that succeeds (on window focus,
 * on mount) resumes the polling.
 */
export function pollUnlessDenied(interval: number) {
  return (query: { state: { error: Error | null } }): number | false => {
    const { error } = query.state;
    return error instanceof ForbiddenError || error instanceof UnauthorizedError ? false : interval;
  };
}
