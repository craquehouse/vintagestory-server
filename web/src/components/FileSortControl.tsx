/**
 * FileSortControl - the file manager's "Sort by" control (Story 29.1, Epic 29 ADR-2).
 *
 * A column picker (Name, Last modified) and a button that shows the direction in effect
 * and flips it, as the installed mods' control. Choosing a column keeps the direction.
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
import type { FileSort, FileSortColumn } from '@/lib/file-sort';

export const FILE_SORT_LABELS: Record<FileSortColumn, string> = {
  name: 'Name',
  modified: 'Last modified',
};

function isColumn(value: string): value is FileSortColumn {
  return value === 'name' || value === 'modified';
}

interface FileSortControlProps {
  value: FileSort;
  onChange: (sort: FileSort) => void;
}

export function FileSortControl({ value, onChange }: FileSortControlProps) {
  const labelId = useId();
  const ascending = value.direction === 'asc';
  // Say what each direction means for the column in effect
  const directionLabel =
    value.column === 'modified'
      ? ascending
        ? 'Oldest first'
        : 'Newest first'
      : ascending
        ? 'A to Z'
        : 'Z to A';

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="file-sort">
      <span id={labelId} className="text-xs text-muted-foreground">
        Sort by
      </span>
      <Select
        value={value.column}
        onValueChange={(column) => {
          if (isColumn(column)) onChange({ column, direction: value.direction });
        }}
      >
        <SelectTrigger
          aria-labelledby={labelId}
          size="sm"
          className="max-lg:min-h-11"
          data-testid="file-sort-column"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(FILE_SORT_LABELS) as FileSortColumn[]).map((column) => (
            <SelectItem key={column} value={column} data-testid={`file-sort-option-${column}`}>
              {FILE_SORT_LABELS[column]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="max-lg:min-h-11"
        onClick={() => onChange({ column: value.column, direction: ascending ? 'desc' : 'asc' })}
        aria-label={`Order: ${directionLabel}. Change the order`}
        data-testid="file-sort-direction"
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
