/**
 * ColumnSortControl - a "Sort by" control for a list without table headers (Stories 29.1
 * and 30.3): a column picker and a button that shows the direction in effect and flips it.
 */

import { useId } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export type SortDirection = 'asc' | 'desc';

export interface SortColumnLabels {
  label: string;
  /** What each direction means for this column */
  asc: string;
  desc: string;
}

interface ColumnSortControlProps<C extends string> {
  /** In the order the picker shows them */
  columns: Record<C, SortColumnLabels>;
  column: C;
  direction: SortDirection;
  onColumnChange: (column: C) => void;
  onDirectionChange: (direction: SortDirection) => void;
  /** Extra classes of both controls, for their height */
  controlClassName: string;
  /** Prefix of the test IDs */
  testId: string;
}

export function ColumnSortControl<C extends string>({
  columns,
  column,
  direction,
  onColumnChange,
  onDirectionChange,
  controlClassName,
  testId,
}: ColumnSortControlProps<C>) {
  const labelId = useId();
  const ascending = direction === 'asc';
  const directionLabel = columns[column][direction];
  const names = Object.keys(columns) as C[];

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={testId}>
      <span id={labelId} className="text-xs text-muted-foreground">
        Sort by
      </span>
      <Select
        value={column}
        onValueChange={(value) => {
          const chosen = names.find((name) => name === value);
          if (chosen) onColumnChange(chosen);
        }}
      >
        <SelectTrigger
          aria-labelledby={labelId}
          size="sm"
          className={controlClassName}
          data-testid={`${testId}-column`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {names.map((name) => (
            <SelectItem key={name} value={name} data-testid={`${testId}-option-${name}`}>
              {columns[name].label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={controlClassName}
        onClick={() => onDirectionChange(ascending ? 'desc' : 'asc')}
        aria-label={`Order: ${directionLabel}. Change the order`}
        data-testid={`${testId}-direction`}
      >
        {ascending ? (
          <ChevronUp className="h-4 w-4" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
        )}
        {directionLabel}
      </Button>
    </div>
  );
}
