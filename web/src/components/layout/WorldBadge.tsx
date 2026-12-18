/**
 * The active world in the header (Story 31.4, FR412, Epic 31 ADR-7 decision 1).
 *
 * Neutral for the primary world; in the warning colour and marked "Not primary" for any
 * other, so the test world is never mistaken for the main one. It links to the Worlds
 * page. Below md, where the header is narrow, "Not primary" is the warning icon only (the
 * text stays in the title and the accessible name), so the world name keeps its room.
 *
 * Nothing is shown before the first answer. When a later poll fails, the last world stays,
 * dimmed and marked as last known, as the status badge and the pages' "Connection lost"
 * (VSS-n2fn.1); from md up also with the lost connection icon. `WORLDS_INVALID` is not a lost connection: the API answered that the list
 * cannot be read, and the manager then runs `main` whatever the list said, so the last
 * world could be wrong, not just old. The badge is hidden then; the Worlds page says why.
 */

import { Link } from 'react-router';
import { TriangleAlert, WifiOff } from 'lucide-react';
import { ApiError } from '@/api/errors';
import { useWorlds } from '@/hooks/use-worlds';
import { MD_UP_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { findWorld } from '@/features/game-server/world-display';
import { cn } from '@/lib/utils';

/** What a stale badge adds to its title and accessible name. */
const STALE_TEXT = 'last known, connection lost';

export function WorldBadge() {
  const { data, error } = useWorlds();
  const mdUp = useMediaQuery(MD_UP_QUERY);
  const isInvalid = error instanceof ApiError && error.code === 'WORLDS_INVALID';
  const active = isInvalid ? undefined : findWorld(data, data?.data?.active);
  if (!active) return null;

  const notPrimary = !active.primary;
  const isStale = error !== null;
  const details = [notPrimary && 'not primary', isStale && STALE_TEXT].filter(Boolean);
  const title = [active.name, notPrimary && '(Not primary)', isStale && `(${STALE_TEXT}, retrying)`]
    .filter(Boolean)
    .join(' ');
  return (
    <Link
      to="/game-server/worlds"
      title={title}
      aria-label={[`Active world: ${active.name}`, ...details].join(', ')}
      className={cn(
        'inline-flex min-h-11 min-w-0 shrink items-center gap-1 rounded-full border px-2 text-xs font-medium md:min-h-8',
        'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        // Below md the icon takes room the name needs: a floor keeps a few letters of it
        // at 320px; from md up the header has room
        notPrimary &&
          'min-w-[4.5rem] justify-center border-warning/50 text-warning hover:bg-warning/10 md:min-w-0',
        !notPrimary && 'text-muted-foreground hover:bg-accent hover:text-accent-foreground',
        isStale && 'opacity-60'
      )}
      data-testid="world-badge"
      data-not-primary={notPrimary ? 'true' : undefined}
      data-stale={isStale ? 'true' : undefined}
    >
      {/* Below md the dimming says it, and the status badge's icon beside it: one more
          icon here would leave no room for the name at 320px */}
      {isStale && mdUp && (
        <WifiOff
          className="size-3 shrink-0"
          aria-hidden="true"
          data-testid="world-badge-stale-icon"
        />
      )}
      {notPrimary && (
        <TriangleAlert
          className="size-3 shrink-0"
          aria-hidden="true"
          data-testid="world-badge-warning-icon"
        />
      )}
      <span
        className="max-w-[10rem] min-w-0 truncate md:max-w-[16rem]"
        data-testid="world-badge-name"
      >
        {active.name}
      </span>
      {notPrimary && mdUp && <span className="shrink-0 whitespace-nowrap">Not primary</span>}
    </Link>
  );
}
