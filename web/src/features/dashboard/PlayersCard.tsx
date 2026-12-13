/**
 * PlayersCard component for displaying the players online.
 *
 * Story 22.1: Players Online Are Counted
 *
 * Shows the count from the current metrics (the query MemoryCard already polls),
 * or "Stopped" when the game server is not running.
 * The metrics are Admin-only in the API: another key sees "Admin only" while it runs.
 */

import { memo } from 'react';
import { Users } from 'lucide-react';
import { StatCard } from '@/components/StatCard';
import { StatCardSkeleton } from '@/components/StatCardSkeleton';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useCurrentMetrics } from '@/hooks/use-metrics';
import { adminOnlyNote } from '@/lib/admin-only-note';
import { isValidNumeric } from '@/lib/numeric-utils';

export interface PlayersCardProps {
  /** Whether the game server is running (from the server status) */
  isRunning: boolean;
}

function describePlayers(count: number): string {
  if (count === 0) {
    return 'No players online';
  }
  return count === 1 ? '1 player online' : `${count} players online`;
}

/**
 * PlayersCard displays the number of players online.
 *
 * A stopped game always reads Stopped, even while the metrics load
 * or their snapshot still lags the server status by up to one poll.
 * Memoized to prevent unnecessary re-renders when parent updates.
 */
export const PlayersCard = memo(function PlayersCard({ isRunning }: PlayersCardProps) {
  const role = useIsAdmin();
  const { data: metricsResponse, isLoading, error } = useCurrentMetrics({ enabled: role.isAdmin });
  const note = adminOnlyNote(role, 'see the number of players online');
  const playersOnline = metricsResponse?.data?.playersOnline;

  // Server not running: checked first, as this needs no metrics
  if (!isRunning) {
    return (
      <StatCard
        icon={Users}
        title="Players"
        value="Stopped"
        subtitle="No players can join"
        testId="players-card"
      />
    );
  }

  if (note) {
    return (
      <StatCard
        icon={Users}
        title="Players"
        value="Admin only"
        subtitle={note}
        testId="players-card"
      />
    );
  }

  // Loading state (the metrics, or the role that decides whether they are fetched)
  if (isLoading || !role.isAdmin) {
    return <StatCardSkeleton testId="players-card" />;
  }

  // Error state
  if (error) {
    return (
      <StatCard
        icon={Users}
        title="Players"
        value="Error"
        subtitle={error.message}
        testId="players-card"
      />
    );
  }

  // No snapshot yet, or no valid count in it
  if (!isValidNumeric(playersOnline)) {
    return (
      <StatCard
        icon={Users}
        title="Players"
        value="N/A"
        subtitle="Waiting for metrics..."
        testId="players-card"
      />
    );
  }

  return (
    <StatCard
      icon={Users}
      title="Players"
      value={playersOnline}
      subtitle={describePlayers(playersOnline)}
      testId="players-card"
    />
  );
});
