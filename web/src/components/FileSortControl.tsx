/**
 * FileSortControl - the file manager's "Sort by" control (Story 29.1, Epic 29 ADR-2).
 *
 * A column picker (Name, Last modified) and a button that shows the direction in effect
 * and flips it, as the installed mods' control. Choosing a column keeps the direction.
 */

import { ColumnSortControl, type SortColumnLabels } from '@/components/ColumnSortControl';
import type { FileSort, FileSortColumn } from '@/lib/file-sort';

const FILE_SORT_COLUMNS: Record<FileSortColumn, SortColumnLabels> = {
  name: { label: 'Name', asc: 'A to Z', desc: 'Z to A' },
  modified: { label: 'Last modified', asc: 'Oldest first', desc: 'Newest first' },
};

interface FileSortControlProps {
  value: FileSort;
  onChange: (sort: FileSort) => void;
}

export function FileSortControl({ value, onChange }: FileSortControlProps) {
  return (
    <ColumnSortControl
      columns={FILE_SORT_COLUMNS}
      column={value.column}
      direction={value.direction}
      onColumnChange={(column) => onChange({ ...value, column })}
      onDirectionChange={(direction) => onChange({ ...value, direction })}
      controlClassName="max-lg:min-h-11"
      testId="file-sort"
    />
  );
}
