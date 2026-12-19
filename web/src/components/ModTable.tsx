/**
 * ModTable - Table displaying installed mods with management actions.
 *
 * Features:
 * - Displays mod name, version, compatibility status
 * - Enable/disable toggle with optimistic updates
 * - Remove button with confirmation dialog
 * - Available column with update action and confirmation (Story 14.3)
 * - Sortable columns with persistent sort preference (VSS-g54)
 * - Empty state when no mods installed
 * - Below the `lg` breakpoint (Story 16.5 below `md`, Story 17.8 up to `lg`), one card
 *   per mod instead of the table, rendered from the same sorted rows with the same
 *   handlers and dialogs
 * - Story 18.4: below `lg`, a sort control above the cards writes the same preference as
 *   the headers; the Name column wraps so the table fits its container from 1024px
 * - Story 21.4: the remove dialog stays open until the DELETE answers and cannot be
 *   dismissed while it runs; on an error it offers Remove again
 * - Story 24.7: `filters` narrow the rows before the table sorts them, so the table and
 *   the cards show the same mods; "Showing N of M mods" and a no-match state with Clear
 * - Changing mods is Admin-only: another key sees a note, disabled switches, and no
 *   Update or Remove
 * - A list that cannot be loaded is an error with Retry, never "No mods installed yet";
 *   when a later poll fails, the last list stays with a warning above it
 */

import { useState, useMemo, useCallback, useId } from 'react';
import { Link } from 'react-router';
import {
  hasFilters,
  matchesFilters,
  type InstalledModsFilters,
} from '@/lib/installed-mods-filters';
import { AlertCircle, Loader2, ChevronUp, ChevronDown } from 'lucide-react';
import {
  createColumnHelper,
  createSortedRowModel,
  flexRender,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type SortingState,
} from '@tanstack/react-table';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { ConnectionLostBanner } from '@/components/ConnectionLostBanner';
import { SideBadge } from '@/components/SideBadge';
import {
  ModCompatibility,
  ModEnableToggle,
  ModNameLink,
  isLocalMod,
  isManualMod,
  ModRemoveButton,
  type ModTableRow,
} from '@/components/InstalledModParts';
import { ModUpdateCell } from '@/components/ModUpdateCell';
import { InstalledModCard } from '@/components/InstalledModCard';
import {
  InstalledModsSortControl,
  SORT_COLUMN_LABELS,
} from '@/components/InstalledModsSortControl';
import { VersionChangeConfirmDialog } from '@/components/VersionChangeConfirmDialog';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useVersionChangeFlow } from '@/hooks/use-version-change-flow';
import { useMediaQuery, LG_UP_QUERY } from '@/hooks/use-media-query';
import {
  useMods,
  useEnableMod,
  useDisableMod,
  useRemoveMod,
  useModsCompatibility,
  useModUpdates,
} from '@/hooks/use-mods';
import { usePreferences, type InstalledModsSort } from '@/contexts/PreferencesContext';
import type { ModCompatibility as ModCompatibilityInfo, ModInfo } from '@/api/types';
import { adminOnlyNote } from '@/lib/admin-only-note';
import { compareVersions } from '@/lib/version-compare';
import { ariaSort } from '@/lib/table-aria-sort';
import { BROWSE_PATH } from '@/lib/browse-search';

interface ModTableProps {
  /** Callback when a mod is successfully removed */
  onRemoved?: (slug: string) => void;
  /** Callback when a mod's enabled state changes */
  onToggled?: (slug: string, enabled: boolean) => void;
  /** Story 24.7: show only the mods these match (both layouts); omit for every mod */
  filters?: InstalledModsFilters;
  /** Story 24.7: clears the filters (the "Showing N of M" line and the no-match state) */
  onClearFilters?: () => void;
  /** Opens the add-from-file-or-link dialog, offered while no mod is installed */
  onAddMod?: () => void;
}

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
});

const columnHelper = createColumnHelper<typeof features, ModTableRow>();

/**
 * Sortable column header component with chevron indicators.
 */
function SortableHeader({
  label,
  sorted,
  onClick,
}: {
  label: string;
  sorted: false | 'asc' | 'desc';
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="flex items-center gap-1 hover:text-foreground transition-colors"
      onClick={onClick}
    >
      {label}
      {sorted === 'asc' && <ChevronUp className="h-4 w-4" aria-hidden="true" />}
      {sorted === 'desc' && <ChevronDown className="h-4 w-4" aria-hidden="true" />}
      {!sorted && <span className="w-4" />}
    </button>
  );
}

/**
 * Table displaying installed mods with enable/disable toggles and remove actions.
 * Supports sortable columns with persistent preferences.
 *
 * @example
 * <ModTable
 *   onRemoved={(slug) => toast.success(`Removed ${slug}`)}
 *   onToggled={(slug, enabled) => toast.success(`${slug} ${enabled ? 'enabled' : 'disabled'}`)}
 * />
 */
/** Story 28.1: an uploaded or linked mod's compatibility is never looked up. */
function manualModCompatibility(mod: ModInfo): ModCompatibilityInfo {
  return {
    status: 'not_verified',
    gameVersion: null,
    modVersion: mod.version,
    message: 'Not from the mod database',
    latestSupportedGameVersion: null,
  };
}

export function ModTable({
  onRemoved,
  onToggled,
  filters,
  onClearFilters,
  onAddMod,
}: ModTableProps) {
  const [modToRemove, setModToRemove] = useState<ModInfo | null>(null);

  const role = useIsAdmin();
  const { isAdmin } = role;
  const readOnlyNote = adminOnlyNote(role, 'change, update or remove mods');
  const noteId = useId();
  const readOnlyNoteId = readOnlyNote ? noteId : undefined;

  const { data: modsData, isLoading, error, refetch } = useMods();
  // mutateAsync, not mutate: TanStack runs per-call mutate callbacks only for the latest
  // call and reports only its variables, so toggling a second mod before the first answers
  // would drop the first one's toast and pending state.
  const { mutateAsync: enableMod } = useEnableMod();
  const { mutateAsync: disableMod } = useDisableMod();
  const [togglingSlugs, setTogglingSlugs] = useState<ReadonlySet<string>>(new Set());
  const {
    mutate: removeModMutation,
    isPending: isRemovePending,
    variables: removingSlug,
  } = useRemoveMod();
  const { preferences, setInstalledModsSort } = usePreferences();
  const versionChange = useVersionChangeFlow();
  // Story 16.5, Story 17.8: the table at lg and up, cards below; only one layout is mounted
  const isTableLayout = useMediaQuery(LG_UP_QUERY);
  const { start: startVersionChange, isPending: isChangingVersion } = versionChange;

  const mods = useMemo(() => modsData?.data?.mods ?? [], [modsData]);

  // VSS-j3c: Fetch compatibility status for all installed mods
  // VSS-qal: Also fetch side info for SideBadge display
  // Story 16.3: for the installed release, not the newest one
  // Story 28.1 (Epic 28 ADR-2): uploaded and linked mods are never looked up, since
  // their mod ID may name another mod in the database
  const lookedUpMods = useMemo(() => mods.filter((mod) => !isManualMod(mod)), [mods]);
  const { compatibilityMap, compatibilityDetails, sideMap } = useModsCompatibility(lookedUpMods);

  // Story 14.3: update status for the Available column
  const { data: updatesData } = useModUpdates();
  const gameVersion = updatesData?.data?.gameVersion ?? null;
  const updateMap = useMemo(
    () => new Map((updatesData?.data?.mods ?? []).map((item) => [item.slug, item])),
    [updatesData]
  );

  // VSS-g54: Convert preferences to TanStack Table sorting state
  const sorting: SortingState = useMemo(() => {
    const { column, direction } = preferences.installedModsSort;
    return [{ id: column, desc: direction === 'desc' }];
  }, [preferences.installedModsSort]);

  // VSS-g54: Update preferences when sorting changes
  const onSortingChange = useCallback(
    (updaterOrValue: SortingState | ((old: SortingState) => SortingState)) => {
      const newSorting =
        typeof updaterOrValue === 'function' ? updaterOrValue(sorting) : updaterOrValue;

      if (newSorting.length > 0) {
        const { id, desc } = newSorting[0];
        // Only update if the column is one we support sorting on
        if (id === 'name' || id === 'version' || id === 'enabled') {
          const newSort: InstalledModsSort = {
            column: id,
            direction: desc ? 'desc' : 'asc',
          };
          setInstalledModsSort(newSort);
        }
      }
    },
    [sorting, setInstalledModsSort]
  );

  // Merge mod data with compatibility info for table rendering
  // VSS-jco: side now comes from API response, use sideMap as fallback for legacy data
  const tableData: ModTableRow[] = useMemo(() => {
    return mods.map((mod) => ({
      ...mod,
      compatibilityStatus: compatibilityMap.get(mod.slug) ?? 'not_verified',
      compatibilityKnown: isManualMod(mod) || compatibilityMap.has(mod.slug),
      compatibility: isManualMod(mod)
        ? manualModCompatibility(mod)
        : compatibilityDetails.get(mod.slug),
      // Use API side if available, fall back to sideMap for legacy data
      side: mod.side ?? sideMap.get(mod.slug) ?? null,
      updateStatus: updateMap.get(mod.slug),
    }));
  }, [mods, compatibilityMap, compatibilityDetails, sideMap, updateMap]);

  // Story 24.7 (Epic 24 ADR-6): filtered before the table, so both layouts agree
  const isFiltered = filters !== undefined && hasFilters(filters);
  const visibleData = useMemo(
    () =>
      filters !== undefined && isFiltered
        ? tableData.filter((row) => matchesFilters(row, filters))
        : tableData,
    [tableData, filters, isFiltered]
  );

  const handleToggle = useCallback(
    async ({ slug, enabled }: ModInfo) => {
      setTogglingSlugs((current) => new Set(current).add(slug));
      try {
        await (enabled ? disableMod(slug) : enableMod(slug));
        onToggled?.(slug, !enabled);
      } catch {
        // The hook restored the row and reported the error
      } finally {
        setTogglingSlugs((current) => {
          const next = new Set(current);
          next.delete(slug);
          return next;
        });
      }
    },
    [disableMod, enableMod, onToggled]
  );

  // Story 14.3: apply the offered update through the confirmation flow
  const handleUpdate = useCallback(
    (mod: ModTableRow) => {
      const offered = mod.updateStatus?.offeredVersion;
      if (!offered) return;
      startVersionChange({
        slug: mod.slug,
        name: mod.name || mod.slug,
        version: offered,
        installedVersion: mod.version,
        kind: 'update',
      });
    },
    [startVersionChange]
  );

  const handleRemoveClick = useCallback((mod: ModInfo) => {
    setModToRemove(mod);
  }, []);

  // Story 21.4: "Removing..." belongs to the dialog of the mod whose DELETE runs
  const isRemoving = isRemovePending && modToRemove !== null && removingSlug === modToRemove.slug;

  // Story 21.4: the dialog stays open until the DELETE answers. On success it closes; on
  // an error the hook restores the row and shows the toast, and the dialog offers Remove
  // again.
  const handleRemoveConfirm = () => {
    if (!modToRemove || isRemoving) return;

    const slug = modToRemove.slug;
    removeModMutation(slug, {
      onSuccess: () => {
        onRemoved?.(slug);
        // Close only this mod's dialog, never one opened for another mod meanwhile
        setModToRemove((current) => (current?.slug === slug ? null : current));
      },
    });
  };

  // Cancel, Escape and onOpenChange all come here; nothing closes the dialog while the
  // DELETE runs
  const handleRemoveCancel = () => {
    if (isRemoving) return;
    setModToRemove(null);
  };

  const isTogglingMod = useCallback((slug: string) => togglingSlugs.has(slug), [togglingSlugs]);

  // Define columns with TanStack Table
  const columns = useMemo(
    () =>
      columnHelper.columns([
        columnHelper.accessor('name', {
          header: ({ column }) => (
            <SortableHeader
              label={SORT_COLUMN_LABELS.name}
              sorted={column.getIsSorted()}
              onClick={() => column.toggleSorting()}
            />
          ),
          cell: ({ row }) => <ModNameLink mod={row.original} local={isLocalMod(row.original)} />,
          // Story 18.4: long names (and slugs without spaces) wrap so the table fits at 1024px
          meta: { className: 'min-w-32 whitespace-normal wrap-anywhere' },
          sortFn: (rowA, rowB) => {
            const a = (rowA.original.name || rowA.original.slug).toLowerCase();
            const b = (rowB.original.name || rowB.original.slug).toLowerCase();
            return a.localeCompare(b);
          },
        }),
        columnHelper.accessor('version', {
          header: ({ column }) => (
            <SortableHeader
              label={SORT_COLUMN_LABELS.version}
              sorted={column.getIsSorted()}
              onClick={() => column.toggleSorting()}
            />
          ),
          cell: ({ getValue }) => <span className="text-muted-foreground">v{getValue()}</span>,
          sortFn: (rowA, rowB) => compareVersions(rowA.original.version, rowB.original.version),
        }),
        columnHelper.display({
          id: 'available',
          header: 'Available',
          cell: ({ row }) => (
            <ModUpdateCell
              status={row.original.updateStatus}
              source={row.original.source}
              sourceUrl={row.original.sourceUrl}
              gameVersion={gameVersion}
              onUpdate={isAdmin ? () => handleUpdate(row.original) : undefined}
              isUpdating={isChangingVersion(row.original.slug)}
            />
          ),
        }),
        columnHelper.accessor('side', {
          header: 'Side',
          // Story 32.5 (VSS-wshu): Client and Server stack when the table is short of room,
          // as at 1024px with the sidebar expanded and a wide font
          cell: ({ getValue }) => <SideBadge side={getValue()} className="flex-wrap" />,
          meta: { className: 'whitespace-normal' },
          enableSorting: false,
        }),
        columnHelper.accessor('compatibilityStatus', {
          header: 'Compatibility',
          cell: ({ row, getValue }) => (
            <ModCompatibility
              slug={row.original.slug}
              status={getValue()}
              compatibility={row.original.compatibility}
            />
          ),
          enableSorting: false,
        }),
        columnHelper.accessor('enabled', {
          header: ({ column }) => (
            <SortableHeader
              label={SORT_COLUMN_LABELS.enabled}
              sorted={column.getIsSorted()}
              onClick={() => column.toggleSorting()}
            />
          ),
          cell: ({ row }) => (
            <ModEnableToggle
              mod={row.original}
              isToggling={isTogglingMod(row.original.slug)}
              onToggle={() => void handleToggle(row.original)}
              canChange={isAdmin}
              readOnlyNoteId={readOnlyNoteId}
            />
          ),
          // Sort enabled mods first when ascending, which the first click on the header picks
          // (the table's default for a boolean column is descending first)
          sortDescFirst: false,
          sortFn: (rowA, rowB) => {
            const a = rowA.original.enabled ? 0 : 1;
            const b = rowB.original.enabled ? 0 : 1;
            return a - b;
          },
        }),
        ...(isAdmin
          ? [
              columnHelper.display({
                id: 'actions',
                header: () => <span className="sr-only">Actions</span>,
                cell: ({ row }) => (
                  <ModRemoveButton
                    mod={row.original}
                    onRemove={() => handleRemoveClick(row.original)}
                  />
                ),
                meta: { className: 'w-[80px]' },
              }),
            ]
          : []),
      ]),
    [
      handleToggle,
      handleRemoveClick,
      isTogglingMod,
      gameVersion,
      handleUpdate,
      isChangingVersion,
      isAdmin,
      readOnlyNoteId,
    ]
  );

  const table = useTable({
    features,
    data: visibleData,
    columns,
    // Rows keep their identity when sorting or filtering moves them
    getRowId: (row) => row.slug,
    state: { sorting },
    onSortingChange,
    // The sort preference always names a column, so toggling must never clear it
    enableSortingRemoval: false,
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8" data-testid="mod-table-loading">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error && !modsData) {
    return (
      <div
        className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/50 bg-destructive/10 p-4"
        role="alert"
        data-testid="mod-table-error"
      >
        <AlertCircle className="h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="font-medium text-destructive">Failed to load installed mods</p>
          <p className="text-sm text-muted-foreground">{error.message}</p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="max-lg:h-11"
          onClick={() => void refetch()}
          data-testid="mod-table-retry"
        >
          Retry
        </Button>
      </div>
    );
  }

  const connectionLost = error && (
    <ConnectionLostBanner error={error} onRetry={() => void refetch()} className="mb-4" />
  );

  // Story 21.4: rendered beside the empty state too, so removing the last mod (which
  // empties the list at once) does not unmount the dialog while its DELETE runs
  const removeDialog = (
    <AlertDialog open={!!modToRemove} onOpenChange={(open) => !open && handleRemoveCancel()}>
      <AlertDialogContent data-testid="remove-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {modToRemove?.name || modToRemove?.slug}?</AlertDialogTitle>
          <AlertDialogDescription>
            This will remove the mod from your server. This action cannot be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {/* Radix's AlertDialogCancel, so the dialog focuses it when it opens */}
          <AlertDialogCancel
            onClick={handleRemoveCancel}
            disabled={isRemoving}
            data-testid="remove-dialog-cancel"
          >
            Cancel
          </AlertDialogCancel>
          {/* A plain button, not AlertDialogAction, which would close the dialog on click */}
          <Button
            variant="destructive"
            onClick={handleRemoveConfirm}
            disabled={isRemoving}
            data-testid="remove-dialog-confirm"
          >
            {isRemoving ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Removing...
              </>
            ) : (
              'Remove'
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  if (mods.length === 0) {
    return (
      <>
        {connectionLost}
        <div className="text-center py-8 text-muted-foreground" data-testid="mod-table-empty">
          <p>No mods installed yet</p>
          <div className="mt-4 flex flex-wrap justify-center gap-3">
            <Button asChild size="sm" className="max-lg:min-h-11">
              <Link to={BROWSE_PATH} data-testid="mod-table-empty-browse">
                Browse mods
              </Link>
            </Button>
            {onAddMod && (
              <Button
                variant="outline"
                size="sm"
                className="max-lg:min-h-11"
                onClick={onAddMod}
                data-testid="mod-table-empty-add"
              >
                Add a mod file or link
              </Button>
            )}
          </div>
        </div>
        {removeDialog}
      </>
    );
  }

  const filterStatus = isFiltered && (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground"
      role="status"
      data-testid="mod-filter-status"
    >
      <span>
        Showing {visibleData.length} of {mods.length} {mods.length === 1 ? 'mod' : 'mods'}
      </span>
      {onClearFilters && (
        <Button
          variant="link"
          size="sm"
          className="h-auto p-0 max-lg:min-h-11"
          onClick={onClearFilters}
          data-testid="mod-filter-clear"
        >
          Clear filters
        </Button>
      )}
    </div>
  );

  if (isFiltered && visibleData.length === 0) {
    return (
      <>
        {connectionLost}
        {filterStatus}
        <div className="text-center py-8 text-muted-foreground" data-testid="mod-filter-empty">
          No installed mods match these filters.
        </div>
        {removeDialog}
      </>
    );
  }

  return (
    <>
      {connectionLost}
      {readOnlyNote && (
        <p
          id={noteId}
          role="note"
          className="text-sm text-muted-foreground"
          data-testid="mods-read-only-note"
        >
          {readOnlyNote}
        </p>
      )}
      {filterStatus}
      {isTableLayout ? (
        <Table data-testid="mod-table">
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <TableHead
                    key={header.id}
                    className={header.column.columnDef.meta?.className}
                    aria-sort={ariaSort(header.column.getCanSort(), header.column.getIsSorted())}
                  >
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow key={row.id} data-testid={`mod-row-${row.original.slug}`}>
                {row.getAllCells().map((cell) => (
                  <TableCell key={cell.id} className={cell.column.columnDef.meta?.className}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : (
        <div className="space-y-3">
          <InstalledModsSortControl
            value={preferences.installedModsSort}
            onChange={setInstalledModsSort}
          />
          <ul className="space-y-3" aria-label="Installed mods" data-testid="installed-mod-cards">
            {table.getRowModel().rows.map((row) => {
              const mod = row.original;
              return (
                <InstalledModCard
                  key={row.id}
                  mod={mod}
                  gameVersion={gameVersion}
                  isToggling={isTogglingMod(mod.slug)}
                  isUpdating={isChangingVersion(mod.slug)}
                  canChange={isAdmin}
                  readOnlyNoteId={readOnlyNoteId}
                  onToggle={() => void handleToggle(mod)}
                  onUpdate={() => handleUpdate(mod)}
                  onRemove={() => handleRemoveClick(mod)}
                />
              );
            })}
          </ul>
        </div>
      )}

      <VersionChangeConfirmDialog
        confirmation={versionChange.confirmation}
        gameVersion={gameVersion}
        onConfirm={versionChange.confirm}
        onCancel={versionChange.cancel}
      />

      {/* Remove confirmation dialog */}
      {removeDialog}
    </>
  );
}
