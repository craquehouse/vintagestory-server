/**
 * Time Range Selector component for chart time filtering.
 *
 * Story 12.5: Dashboard Time-Series Charts
 * Task 3: Create TimeRangeSelector component + tests (AC: 3)
 *
 * Provides button group to select time range for metrics charts.
 * Options: 15m, 1h (default), 6h, 24h, limited to what the backend keeps
 */

import { memo } from 'react';
import { cn } from '@/lib/utils';

/** Time range option configuration */
interface TimeRangeOption {
  label: string;
  minutes: number;
}

/** Available time range options */
const TIME_RANGES: readonly TimeRangeOption[] = [
  { label: '15m', minutes: 15 },
  { label: '1h', minutes: 60 },
  { label: '6h', minutes: 360 },
  { label: '24h', minutes: 1440 },
] as const;

/** Format minutes as a short duration, like the range labels: 42m, 3h, 1.5h. */
function formatDuration(minutes: number): string {
  return minutes < 60 ? `${Math.floor(minutes)}m` : `${Number((minutes / 60).toFixed(1))}h`;
}

/**
 * Whether a range shows more than the next shorter one, given how long metrics are kept.
 * The shortest range always does.
 */
function isRangeAvailable(index: number, retentionMinutes: number): boolean {
  return index === 0 || TIME_RANGES[index - 1].minutes < retentionMinutes;
}

/**
 * The range to show for a selected one: itself, or the longest available range when
 * metrics are not kept long enough for it.
 */
export function clampTimeRange(minutes: number, retentionMinutes: number): number {
  const available = TIME_RANGES.filter((_, index) => isRangeAvailable(index, retentionMinutes));
  return Math.min(minutes, available[available.length - 1].minutes);
}

export interface TimeRangeSelectorProps {
  /** Currently selected time range in minutes */
  value: number;
  /** Callback when time range is changed */
  onChange: (minutes: number) => void;
  /**
   * How many minutes of metrics are kept (default: no limit). Ranges that would show
   * nothing more than a shorter one are disabled.
   */
  retentionMinutes?: number;
  /** Optional className for the container */
  className?: string;
}

/**
 * Time Range Selector component.
 *
 * Renders a button group for selecting chart time ranges.
 * Highlights the currently selected option. A range longer than the metrics are kept is
 * labeled with the time they are kept, so it does not promise more than it shows.
 *
 * @example
 * ```tsx
 * function Dashboard() {
 *   const [timeRange, setTimeRange] = useState(60);
 *   return (
 *     <TimeRangeSelector
 *       value={timeRange}
 *       onChange={setTimeRange}
 *     />
 *   );
 * }
 * ```
 */
export const TimeRangeSelector = memo(function TimeRangeSelector({
  value,
  onChange,
  retentionMinutes = Infinity,
  className,
}: TimeRangeSelectorProps) {
  return (
    <div
      className={cn('flex gap-1', className)}
      role="group"
      aria-label="Time range selector"
      data-testid="time-range-selector"
    >
      {TIME_RANGES.map((range, index) => {
        const isAvailable = isRangeAvailable(index, retentionMinutes);
        const isPartial = isAvailable && range.minutes > retentionMinutes;
        const retention = formatDuration(retentionMinutes);

        return (
          <button
            key={range.minutes}
            type="button"
            onClick={() => onChange(range.minutes)}
            disabled={!isAvailable}
            title={
              isAvailable
                ? `Show the last ${isPartial ? retention : range.label}`
                : `Not available: only the last ${retention} of metrics is kept`
            }
            className={cn(
              'rounded px-3 py-1 text-sm font-medium transition-colors max-lg:min-h-11 max-lg:min-w-11',
              'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
              'disabled:cursor-not-allowed disabled:opacity-50',
              value === range.minutes
                ? 'bg-primary text-primary-foreground'
                : 'bg-muted text-muted-foreground enabled:hover:bg-muted/80'
            )}
            aria-pressed={value === range.minutes}
            data-testid={`time-range-${range.minutes}`}
          >
            {isPartial ? retention : range.label}
          </button>
        );
      })}
    </div>
  );
});

/** Default time range in minutes (1 hour) */
export const DEFAULT_TIME_RANGE = 60;

/** Export TIME_RANGES for use in tests */
export { TIME_RANGES };
