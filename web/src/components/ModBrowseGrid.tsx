/**
 * ModBrowseGrid - Grid layout component for displaying browsable mods.
 *
 * Features:
 * - Responsive grid layout (1-4 columns based on viewport)
 * - Loading skeleton state
 * - Empty state when no mods match filters
 * - Story 10.8: Install buttons on cards with confirmation dialog
 * - Story 18.3: Cards say whether a mod has a release for the installed game version
 */

import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ModCard } from '@/components/ModCard';
import { cn } from '@/lib/utils';
import type { ModBrowseItem } from '@/api/types';

interface ModBrowseGridProps {
  /** Array of mods to display */
  mods: ModBrowseItem[];
  /** Whether the data is currently loading */
  isLoading?: boolean;
  /** Whether `mods` are the previous results, shown while the requested ones load */
  isUpdating?: boolean;
  /** Called when a card's link opens the mod in this tab (passed to each ModCard) */
  onModClick?: (slug: string) => void;
  /** Navigation state of the cards' links */
  linkState?: unknown;
  /** Clears the filters; set it while any is active to offer it when nothing matches */
  onClearFilters?: () => void;
  /**
   * Installed mods for showing install state (Story 10.8); their `slug` is the mod ID.
   * Omit to hide the cards' install footer (Story 17.4: a card matches any of its mod IDs).
   */
  installedMods?: readonly { slug: string }[];
  /** The game version the cards' flags refer to; from the browse response (Story 18.3) */
  gameVersion?: string | null;
}

/**
 * Number of skeleton cards to show during loading state.
 */
const SKELETON_COUNT = 8;

/**
 * Responsive grid layout classes.
 */
const GRID_CLASSES = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4';

/**
 * Skeleton card for the loading state, with ModCard's parts so the grid keeps its height.
 */
function ModCardSkeleton() {
  return (
    <Card className="h-full" data-testid="mod-card-skeleton">
      <Skeleton className="aspect-video w-full rounded-b-none" />
      <div className="flex flex-col gap-2 px-6 pb-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-5 w-1/2" />
      </div>
      <CardContent className="flex flex-1 flex-col">
        <div className="mb-3 space-y-1">
          <Skeleton className="h-[1.125rem] w-full" />
          <Skeleton className="h-[1.125rem] w-2/3" />
        </div>
        <div className="flex items-center gap-4">
          <Skeleton className="h-5 w-12" />
          <Skeleton className="h-5 w-12" />
          <Skeleton className="h-5 w-12" />
        </div>
        <Skeleton className="mt-2 h-5 w-16 rounded-full" />
        <div className="mt-auto border-t pt-3">
          <Skeleton className="h-8 w-full" />
        </div>
      </CardContent>
    </Card>
  );
}

/**
 * Grid component for displaying mod cards or loading skeleton.
 *
 * @example
 * <ModBrowseGrid mods={filteredMods} isLoading={isLoading} />
 */
export function ModBrowseGrid({
  mods,
  isLoading = false,
  isUpdating = false,
  onModClick,
  linkState,
  onClearFilters,
  installedMods,
  gameVersion,
}: ModBrowseGridProps) {
  if (isLoading) {
    return (
      <div className={GRID_CLASSES} data-testid="mod-browse-grid-loading">
        {Array.from({ length: SKELETON_COUNT }).map((_, index) => (
          <ModCardSkeleton key={index} />
        ))}
      </div>
    );
  }

  if (mods.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground" data-testid="mod-browse-grid-empty">
        <p>No mods found matching your criteria</p>
        {onClearFilters && (
          <Button
            variant="link"
            size="sm"
            className="mt-2 max-lg:min-h-11"
            onClick={onClearFilters}
            data-testid="mod-browse-grid-clear-filters"
          >
            Clear all filters
          </Button>
        )}
      </div>
    );
  }

  return (
    <div
      className={cn(GRID_CLASSES, isUpdating && 'opacity-60 transition-opacity')}
      aria-busy={isUpdating}
      data-testid="mod-browse-grid"
    >
      {mods.map((mod) => (
        <ModCard
          key={mod.slug}
          mod={mod}
          onOpen={onModClick}
          linkState={linkState}
          installedMods={installedMods}
          gameVersion={gameVersion}
        />
      ))}
    </div>
  );
}
