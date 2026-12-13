/**
 * DiskSpaceCard component for displaying disk usage.
 *
 * Story 12.4: Dashboard Stats Cards
 *
 * Shows disk space metrics using data from useServerStatus hook.
 * Displays free/total disk space with usage percentage.
 */

import { memo } from 'react';
import { HardDrive, TriangleAlert } from 'lucide-react';
import { StatCard } from '@/components/StatCard';
import { StatCardSkeleton } from '@/components/StatCardSkeleton';
import { isValidNumeric } from '@/lib/numeric-utils';
import type { DiskSpaceData } from '@/api/types';

export interface DiskSpaceCardProps {
  /** Disk space data from server status */
  diskSpace: DiskSpaceData | null | undefined;
  /** Whether the data is loading */
  isLoading?: boolean;
}

/** Describe the total and the usage, leaving out whichever is not a valid number. */
function describeUsage({ totalGb, usagePercent }: DiskSpaceData): string {
  const total = isValidNumeric(totalGb) ? `Free of ${totalGb.toFixed(1)} GB` : 'Free';
  return isValidNumeric(usagePercent) ? `${total} (${usagePercent.toFixed(0)}% used)` : total;
}

/**
 * DiskSpaceCard displays server disk usage.
 *
 * Marked with a warning border and note when the API reports low disk space.
 * Uses existing disk space data from useServerStatus hook.
 * Memoized to prevent unnecessary re-renders when parent updates.
 */
export const DiskSpaceCard = memo(function DiskSpaceCard({
  diskSpace,
  isLoading,
}: DiskSpaceCardProps) {
  // Loading state
  if (isLoading) {
    return <StatCardSkeleton testId="disk-card" />;
  }

  // No data available, or no valid free space in it
  if (!diskSpace || !isValidNumeric(diskSpace.availableGb)) {
    return (
      <StatCard
        icon={HardDrive}
        title="Disk Space"
        value="N/A"
        subtitle="Disk data unavailable"
        testId="disk-card"
      />
    );
  }

  return (
    <StatCard
      icon={HardDrive}
      title="Disk Space"
      value={`${diskSpace.availableGb.toFixed(1)} GB`}
      subtitle={describeUsage(diskSpace)}
      className={diskSpace.warning ? 'border-warning' : undefined}
      testId="disk-card"
    >
      {diskSpace.warning && (
        <div
          className="mt-2 flex items-center gap-1.5 text-sm text-warning"
          data-testid="disk-card-warning"
        >
          <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
          Low disk space
        </div>
      )}
    </StatCard>
  );
});
