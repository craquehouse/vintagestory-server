/**
 * The number of entries of a player list and, for more than one, a box that narrows it.
 */

import { Input } from '@/components/ui/input';

interface PlayerListFilterProps {
  /** Accessible name of the box, also its placeholder */
  label: string;
  /** What is counted, e.g. ['player', 'players'] */
  noun: [one: string, many: string];
  total: number;
  shown: number;
  value: string;
  onChange: (value: string) => void;
  /** Prefix of the test IDs */
  testId: string;
}

/**
 * The text to filter by, in lower case. Empty when the box is hidden, so a filter typed
 * earlier cannot hide the only entry left.
 */
export function activeFilter(value: string, total: number): string {
  return total > 1 ? value.trim().toLowerCase() : '';
}

export function PlayerListFilter({
  label,
  noun,
  total,
  shown,
  value,
  onChange,
  testId,
}: PlayerListFilterProps) {
  const unit = total === 1 ? noun[0] : noun[1];
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p role="status" className="text-sm text-muted-foreground" data-testid={`${testId}-count`}>
        {activeFilter(value, total) === '' ? `${total} ${unit}` : `${shown} of ${total} ${unit}`}
      </p>
      {total > 1 && (
        <Input
          type="search"
          autoComplete="off"
          className="min-h-11 sm:max-w-xs"
          aria-label={label}
          placeholder={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          data-testid={`${testId}-filter`}
        />
      )}
    </div>
  );
}
