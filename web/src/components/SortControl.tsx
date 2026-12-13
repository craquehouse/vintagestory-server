/**
 * Sort control for mod browsing.
 *
 * Provides a dropdown for selecting sort order:
 * - Newest (recent)
 * - Most Downloaded (downloads)
 * - Trending (trending)
 * - Name A-Z (name) - client-side only
 */

import { useId } from 'react';
import { ArrowUpDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import type { BrowseSortOption } from '@/api/types';

interface SortControlProps {
  value: BrowseSortOption;
  onChange: (value: BrowseSortOption) => void;
}

const SORT_OPTIONS: Array<{
  value: BrowseSortOption;
  label: string;
}> = [
  { value: 'recent', label: 'Newest' },
  { value: 'downloads', label: 'Most Downloaded' },
  { value: 'trending', label: 'Trending' },
  { value: 'name', label: 'Name (A-Z)' },
];

export function SortControl({ value, onChange }: SortControlProps) {
  const labelId = useId();
  const valueId = useId();
  const currentLabel = SORT_OPTIONS.find((opt) => opt.value === value)?.label || 'Newest';

  const handleSelect = (sortValue: string) => {
    // Validate before calling onChange
    if (
      sortValue === 'downloads' ||
      sortValue === 'trending' ||
      sortValue === 'recent' ||
      sortValue === 'name'
    ) {
      onChange(sortValue);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <span id={labelId} className="text-sm text-muted-foreground">
        Sort by:
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            size="sm"
            className="max-lg:min-h-11"
            aria-labelledby={`${labelId} ${valueId}`}
          >
            <ArrowUpDown className="mr-2 h-4 w-4" />
            <span id={valueId}>{currentLabel}</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>Sort Order</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup value={value} onValueChange={handleSelect}>
            {SORT_OPTIONS.map((option) => (
              <DropdownMenuRadioItem key={option.value} value={option.value}>
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
