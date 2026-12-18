/**
 * The active world in the header (Story 31.4, FR412, Epic 31 ADR-7 decision 1).
 *
 * Neutral for the primary world; in the warning colour and marked "Not primary" for any
 * other, so the test world is never mistaken for the main one. It links to the Worlds
 * page. Nothing is shown while the list is loading or cannot be read: an old world would
 * mislead (as the status badge).
 */

import { Link } from 'react-router';
import { TriangleAlert } from 'lucide-react';
import { useWorlds } from '@/hooks/use-worlds';
import { findWorld } from '@/features/game-server/world-display';
import { cn } from '@/lib/utils';

export function WorldBadge() {
  const { data, error } = useWorlds();
  const active = error ? undefined : findWorld(data, data?.data?.active);
  if (!active) return null;

  const notPrimary = !active.primary;
  return (
    <Link
      to="/game-server/worlds"
      title={active.name}
      aria-label={`Active world: ${active.name}${notPrimary ? ', not primary' : ''}`}
      className={cn(
        'inline-flex min-h-11 min-w-0 shrink items-center gap-1 rounded-full border px-2 text-xs font-medium md:min-h-8',
        'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
        notPrimary
          ? 'border-warning/50 text-warning hover:bg-warning/10'
          : 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
      )}
      data-testid="world-badge"
      data-not-primary={notPrimary ? 'true' : undefined}
    >
      {notPrimary && <TriangleAlert className="size-3 shrink-0" aria-hidden="true" />}
      <span
        className="max-w-[10rem] min-w-0 truncate md:max-w-[16rem]"
        data-testid="world-badge-name"
      >
        {active.name}
      </span>
      {notPrimary && <span className="shrink-0 whitespace-nowrap">Not primary</span>}
    </Link>
  );
}
