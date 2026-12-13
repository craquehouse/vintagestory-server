/**
 * Filter controls for mod browsing.
 *
 * Provides dropdowns for filtering by Side, Tags, Game Version, and Mod Type.
 * Displays active filters as removable badges, with a button that clears them all.
 *
 * Story VSS-vth: Added game version filter with versions from API.
 * VSS-y7u: Tags now fetched from dedicated API endpoint for complete list.
 */

import { Filter, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import { hasActiveFilters } from '@/lib/browse-search';
import type { ModFilters, BrowseModSide, ModType } from '@/api/types';

interface FilterControlsProps {
  filters: ModFilters;
  onChange: (filters: ModFilters) => void;
  // VSS-y7u: Available tags from API (replaces extraction from current page)
  availableTags?: string[];
  tagsLoading?: boolean;
  tagsError?: boolean;
  gameVersions?: string[]; // VSS-vth: Available game versions from API
  gameVersionsLoading?: boolean; // VSS-vth: Loading state for versions
  gameVersionsError?: boolean; // VSS-vth: Error state for versions
  installedVersion?: string | null; // VSS-1u2: Installed server version (shown first)
}

// Side options derived from type system
const SIDE_OPTIONS: Array<{ value: BrowseModSide; label: string }> = [
  { value: 'both', label: 'Both' },
  { value: 'client', label: 'Client' },
  { value: 'server', label: 'Server' },
];

// Mod type options derived from type system
const MOD_TYPE_OPTIONS: Array<{ value: ModType; label: string }> = [
  { value: 'mod', label: 'Code Mod' },
  { value: 'externaltool', label: 'External Tool' },
  { value: 'other', label: 'Other' },
];

/** One active filter as a badge with a button that removes it. */
function FilterBadge({
  label,
  kind,
  name = label,
  onRemove,
}: {
  label: string;
  /** What the filter narrows, for the button's name: "Remove side filter: Both" */
  kind: string;
  /** The filter's value in the button's name, when it differs from the label */
  name?: string;
  onRemove: () => void;
}) {
  return (
    <Badge variant="secondary" className="gap-1 py-0 pr-0">
      {label}
      <button
        type="button"
        onClick={onRemove}
        className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-lg:min-h-11 max-lg:min-w-11"
        aria-label={`Remove ${kind} filter: ${name}`}
      >
        <X className="h-3 w-3" />
      </button>
    </Badge>
  );
}

export function FilterControls({
  filters,
  onChange,
  // VSS-y7u: Tags now come from API via useModTags
  availableTags = [],
  tagsLoading = false,
  tagsError = false,
  gameVersions = [],
  gameVersionsLoading = false,
  gameVersionsError = false,
  installedVersion,
}: FilterControlsProps) {
  // VSS-1u2: Reorder versions to show installed version first
  const orderedVersions = installedVersion
    ? [installedVersion, ...gameVersions.filter((v) => v !== installedVersion)]
    : gameVersions;
  const handleSideChange = (side: BrowseModSide) => {
    onChange({ ...filters, side });
  };

  const handleTagToggle = (tag: string) => {
    const currentTags = filters.tags || [];
    const newTags = currentTags.includes(tag)
      ? currentTags.filter((t) => t !== tag)
      : [...currentTags, tag];

    onChange({ ...filters, tags: newTags.length > 0 ? newTags : undefined });
  };

  const handleVersionChange = (version: string) => {
    onChange({ ...filters, gameVersion: version });
  };

  const handleTypeChange = (modType: ModType) => {
    onChange({ ...filters, modType });
  };

  const handleRemoveSide = () => {
    const { side, ...rest } = filters;
    onChange(rest);
  };

  const handleRemoveTag = (tag: string) => {
    const currentTags = filters.tags || [];
    const newTags = currentTags.filter((t) => t !== tag);
    onChange({ ...filters, tags: newTags.length > 0 ? newTags : undefined });
  };

  const handleRemoveVersion = () => {
    const { gameVersion, ...rest } = filters;
    onChange(rest);
  };

  const handleRemoveType = () => {
    const { modType, ...rest } = filters;
    onChange(rest);
  };

  const sideLabel = SIDE_OPTIONS.find((option) => option.value === filters.side)?.label;
  const typeLabel = MOD_TYPE_OPTIONS.find((option) => option.value === filters.modType)?.label;
  const tagCount = filters.tags?.length ?? 0;

  return (
    <div className="space-y-3">
      {/* Filter Dropdowns */}
      <div className="flex flex-wrap gap-2">
        {/* Side Filter */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="max-lg:min-h-11">
              <Filter className="mr-2 h-4 w-4" />
              {sideLabel ? `Side: ${sideLabel}` : 'Side'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Mod Side</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup value={filters.side ?? ''}>
              {SIDE_OPTIONS.map((option) => (
                <DropdownMenuRadioItem
                  key={option.value}
                  value={option.value}
                  onSelect={() => handleSideChange(option.value)}
                >
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Tags Filter (VSS-y7u: now uses full tag list from API) */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="max-lg:min-h-11"
              disabled={tagsLoading}
              data-testid="tags-filter-button"
            >
              <Filter className="mr-2 h-4 w-4" />
              {tagsLoading ? 'Loading...' : tagCount > 0 ? `Tags (${tagCount})` : 'Tags'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuLabel>Filter by Tags</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {tagsError ? (
              <div className="px-2 py-1.5 text-sm text-muted-foreground">Failed to load tags</div>
            ) : availableTags.length > 0 ? (
              <div className="max-h-[300px] overflow-y-auto">
                {availableTags.map((tag) => (
                  <DropdownMenuCheckboxItem
                    key={tag}
                    checked={filters.tags?.includes(tag) || false}
                    onCheckedChange={() => handleTagToggle(tag)}
                    // Keep the menu open, so several tags can be picked in one go
                    onSelect={(e) => e.preventDefault()}
                  >
                    {tag}
                  </DropdownMenuCheckboxItem>
                ))}
              </div>
            ) : (
              <div className="px-2 py-1.5 text-sm text-muted-foreground">No tags available</div>
            )}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Game Version Filter (VSS-vth) */}
        {(gameVersions.length > 0 || gameVersionsLoading || gameVersionsError) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                className="max-lg:min-h-11"
                data-testid="version-filter-button"
                aria-label={
                  filters.gameVersion
                    ? `Game version filter: ${filters.gameVersion}`
                    : 'Filter by game version'
                }
                disabled={gameVersionsLoading}
              >
                <Filter className="mr-2 h-4 w-4" />
                {gameVersionsLoading
                  ? 'Loading...'
                  : filters.gameVersion
                    ? `v${filters.gameVersion}`
                    : 'Version'}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-[300px] overflow-y-auto">
              <DropdownMenuLabel>Game Version</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {gameVersionsError ? (
                <div className="px-2 py-1.5 text-sm text-muted-foreground">
                  Failed to load versions
                </div>
              ) : (
                <DropdownMenuRadioGroup
                  value={filters.gameVersion ?? ''}
                  onValueChange={handleVersionChange}
                >
                  {orderedVersions.map((version) => (
                    <DropdownMenuRadioItem
                      key={version}
                      value={version}
                      data-testid={`version-option-${version}`}
                    >
                      {version}
                      {version === installedVersion && (
                        <span className="ml-2 text-muted-foreground">(Installed)</span>
                      )}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {/* Mod Type Filter */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="max-lg:min-h-11">
              <Filter className="mr-2 h-4 w-4" />
              {typeLabel ? `Type: ${typeLabel}` : 'Type'}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Mod Type</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup value={filters.modType ?? ''}>
              {MOD_TYPE_OPTIONS.map((option) => (
                <DropdownMenuRadioItem
                  key={option.value}
                  value={option.value}
                  onSelect={() => handleTypeChange(option.value)}
                >
                  {option.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Active Filter Badges */}
      {hasActiveFilters(filters) && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Active filters:</span>

          {sideLabel && <FilterBadge kind="side" label={sideLabel} onRemove={handleRemoveSide} />}

          {filters.tags?.map((tag) => (
            <FilterBadge key={tag} kind="tag" label={tag} onRemove={() => handleRemoveTag(tag)} />
          ))}

          {filters.gameVersion && (
            <FilterBadge
              kind="version"
              label={`v${filters.gameVersion}`}
              name={filters.gameVersion}
              onRemove={handleRemoveVersion}
            />
          )}

          {typeLabel && <FilterBadge kind="type" label={typeLabel} onRemove={handleRemoveType} />}

          <Button
            variant="link"
            size="sm"
            className="h-auto p-0 max-lg:min-h-11"
            onClick={() => onChange({})}
            data-testid="filters-clear-all"
          >
            Clear all filters
          </Button>
        </div>
      )}
    </div>
  );
}
