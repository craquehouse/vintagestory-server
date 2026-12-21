/**
 * InstalledTab - Tab content for managing installed mods.
 *
 * This component was extracted from ModList as part of Story 10.2.
 * It displays installed mods with management actions (enable/disable/remove).
 *
 * VSS-195: Removed ModLookupInput - mod discovery is now in BrowseTab.
 *
 * Story 10.2: Mods Tab Restructure - AC2
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { toast } from 'sonner';
import {
  Loader2,
  RefreshCw,
  ArrowUpCircle,
  FolderSearch,
  Upload,
  Copy,
  Download,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ModTable } from '@/components/ModTable';
import { UpdateAllDialog } from '@/components/UpdateAllDialog';
import { AddModDialog } from '@/components/AddModDialog';
import { CopyModsDialog } from '@/features/mods/CopyModsDialog';
import { ExportModpackDialog } from '@/features/mods/ExportModpackDialog';
import { ImportModpackButton } from '@/features/mods/ImportModpackButton';
import { UnusedFilesNotice } from '@/components/UnusedFilesNotice';
import { InstalledModsFilterBar } from '@/components/InstalledModsFilterBar';
import {
  EMPTY_FILTERS,
  filtersFromSearchParams,
  filtersToSearchParams,
  hasFilters,
  type InstalledModsFilters,
} from '@/lib/installed-mods-filters';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useDebounce } from '@/hooks/use-debounce';
import { useServerStatus } from '@/hooks/use-server-status';
import { useWorlds } from '@/hooks/use-worlds';
import { useCheckModUpdates, useModUpdates, useMods, useRescanMods } from '@/hooks/use-mods';

/**
 * Installed mods tab content.
 *
 * Provides an interface for managing installed VintageStory mods:
 * - Enable/disable installed mods
 * - Remove installed mods
 * - Check for and apply updates (Story 14.3), or all compatible updates (Story 14.4)
 * - Every change is Admin only: another key sees the list, its versions and its updates
 * - Rescan the mods folder and see files it does not use, Admin only (Story 24.6)
 * - Filter by name, compatibility and available update, kept in the URL (Story 24.7)
 * - Add a mod from a file or a link, Admin only (Story 28.4)
 * - Compare with another world, and for an Admin copy its mods, when there is more than one
 *   world (Story 32.6)
 * - Export the mods as a RiftLauncher modpack, any role (Story 34.5)
 * - Import a RiftLauncher modpack, or for a Monitor preview one (Story 34.6)
 *
 * For discovering and installing new mods, use the Browse tab.
 */
export function InstalledTab() {
  const { data: statusData } = useServerStatus();
  const isServerRunning = statusData?.data?.state === 'running';
  const { data: updatesData } = useModUpdates();
  const { mutate: checkUpdates, isPending: isChecking } = useCheckModUpdates();
  const { mutate: rescan, isPending: isRescanning } = useRescanMods();
  const { isAdmin } = useIsAdmin();
  const { data: modsData } = useMods();
  const installedCount = modsData?.data?.mods.length ?? 0;

  // Story 24.7 (Epic 24 ADR-6): the filters live in the URL. Typing replaces the history
  // entry; the select and the switch push one, so Back restores the previous filter.
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => filtersFromSearchParams(searchParams), [searchParams]);
  // The change is applied to the URL as it is when the update runs, not to this render's
  // `filters`, so two changes in one batch both survive (Story 24.7 review)
  const setFilters = useCallback(
    (change: Partial<InstalledModsFilters>, replace: boolean) => {
      setSearchParams(
        (current) =>
          filtersToSearchParams({ ...filtersFromSearchParams(current), ...change }, current),
        { replace }
      );
    },
    [setSearchParams]
  );

  // The search box keeps its own text; the URL, and with it the list, gets it once typing
  // pauses. Like the Browse tab (Story 16.1), except that clearing applies at once.
  const [queryInput, setQueryInput] = useState(filters.query);
  // The text last sent to the URL, until the URL shows it
  const [sentQuery, setSentQuery] = useState<string | null>(null);
  const [syncedQuery, setSyncedQuery] = useState(filters.query);
  if (filters.query !== syncedQuery) {
    setSyncedQuery(filters.query);
    setSentQuery(null);
    // A change from outside (browser back/forward) is shown in the box; the echo of our own
    // write is not, since more may have been typed meanwhile
    if (filters.query.trim() !== sentQuery?.trim()) {
      setQueryInput(filters.query);
    }
  }

  const applyQuery = useCallback(
    (query: string) => {
      setSentQuery(query);
      setFilters({ query }, true);
    },
    [setFilters]
  );

  const debouncedQuery = useDebounce(queryInput, 300);
  // Write only when the debounced text itself changes, so Back is not undone by older text
  const lastDebouncedRef = useRef(debouncedQuery);
  useEffect(() => {
    if (lastDebouncedRef.current === debouncedQuery) return;
    lastDebouncedRef.current = debouncedQuery;
    if (debouncedQuery.trim() === filters.query.trim()) return;
    applyQuery(debouncedQuery);
  }, [debouncedQuery, filters.query, applyQuery]);

  const handleQueryChange = useCallback(
    (query: string) => {
      setQueryInput(query);
      if (query === '') applyQuery('');
    },
    [applyQuery]
  );

  const handleClearFilters = useCallback(() => {
    setQueryInput('');
    setSentQuery('');
    setFilters(EMPTY_FILTERS, false);
  }, [setFilters]);

  const lastChecked = updatesData?.data?.checkedAt;
  const [updateAllOpen, setUpdateAllOpen] = useState(false);
  // Story 28.4: install a mod from a file or a link
  const [addOpen, setAddOpen] = useState(false);
  // Story 32.6 (Epic 32 ADR-5 decisions 3 and 6): with more than one world, an Admin copies
  // mods from another world and a Monitor compares with one
  const { data: worldsData } = useWorlds();
  const hasOtherWorlds = (worldsData?.data?.worlds?.length ?? 0) > 1;
  const [copyOpen, setCopyOpen] = useState(false);
  // Story 34.5 (Epic 34 ADR-5 decisions 1 and 5): every role exports a modpack
  const [exportOpen, setExportOpen] = useState(false);
  const offeredUpdates = (updatesData?.data?.mods ?? []).filter(
    (item) => item.status === 'update_available'
  );
  const compatibleCount = offeredUpdates.filter(
    (item) => item.offeredCompatibility === 'compatible'
  ).length;

  const handleCheck = () => {
    checkUpdates(undefined, {
      onSuccess: (response) => {
        const { check, updateCount } = response.data;
        const available =
          updateCount === 0
            ? 'All mods are up to date.'
            : `${updateCount} update${updateCount === 1 ? '' : 's'} available.`;
        if (check.failed > 0) {
          toast.warning(`Checked ${check.checked} mods; ${check.failed} could not be checked`, {
            description: `${check.failedSlugs.join(', ')}. ${available}`,
          });
        } else {
          toast.success(`Checked ${check.checked} mods`, { description: available });
        }
      },
      onError: (error) => {
        toast.error('Update check failed', { description: error.message });
      },
    });
  };

  const handleRescan = () => {
    rescan(undefined, {
      onSuccess: (response) => {
        const { added, removed, skipped, pendingRestart } = response.data;
        const summary = `${added} added, ${removed} removed, ${skipped} skipped.`;
        toast.success('Rescanned the mods folder', {
          description: pendingRestart
            ? `${summary} A server restart is required for the changes to take effect.`
            : summary,
        });
      },
      onError: (error) => {
        toast.error('Rescan failed', { description: error.message });
      },
    });
  };

  const handleToggled = useCallback(
    (slug: string, enabled: boolean) => {
      toast.success(`${slug} ${enabled ? 'enabled' : 'disabled'}`, {
        description: isServerRunning
          ? 'A server restart is required for changes to take effect.'
          : undefined,
      });
    },
    [isServerRunning]
  );

  const handleRemoved = useCallback(
    (slug: string) => {
      toast.success(`Removed ${slug}`, {
        description: isServerRunning
          ? 'A server restart may be required for changes to take effect.'
          : undefined,
      });
    },
    [isServerRunning]
  );

  return (
    <div className="space-y-4" data-testid="installed-tab-content">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">Installed Mods</h2>
        {/* Story 16.5: wraps on phones instead of widening the page */}
        {/* Story 17.8: the buttons are 44px tall up to lg, like the cards */}
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm text-muted-foreground" data-testid="mod-updates-last-checked">
            {lastChecked
              ? `Last checked ${new Date(lastChecked).toLocaleString()}`
              : 'Not checked yet'}
          </span>
          {isAdmin && compatibleCount > 0 && (
            <Button
              size="sm"
              className="max-lg:h-11"
              onClick={() => setUpdateAllOpen(true)}
              data-testid="mod-updates-update-all"
            >
              <ArrowUpCircle className="mr-2 h-4 w-4" />
              Update all ({compatibleCount})
            </Button>
          )}
          {isAdmin && (
            <Button
              variant="outline"
              size="sm"
              className="max-lg:h-11"
              onClick={handleCheck}
              disabled={isChecking}
              data-testid="mod-updates-check"
            >
              {isChecking ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              Check for updates
            </Button>
          )}
          {isAdmin && (
            <Button
              variant="outline"
              size="sm"
              className="max-lg:h-11"
              onClick={() => setAddOpen(true)}
              data-testid="mods-add-from-file-or-link"
            >
              <Upload className="mr-2 h-4 w-4" />
              Add from file or link
            </Button>
          )}
          {hasOtherWorlds && (
            <Button
              variant="outline"
              size="sm"
              className="max-lg:h-11"
              onClick={() => setCopyOpen(true)}
              data-testid="mods-copy-from-world"
            >
              <Copy className="mr-2 h-4 w-4" />
              {isAdmin ? 'Copy from world…' : 'Compare with world…'}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            className="max-lg:h-11"
            onClick={() => setExportOpen(true)}
            data-testid="mods-export-modpack"
          >
            <Download className="mr-2 h-4 w-4" />
            Export modpack…
          </Button>
          <ImportModpackButton />
          {isAdmin && (
            <Button
              variant="outline"
              size="sm"
              className="max-lg:h-11"
              onClick={handleRescan}
              disabled={isRescanning}
              title="Pick up mods copied into the mods folder by hand"
              data-testid="mods-rescan"
            >
              {isRescanning ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <FolderSearch className="mr-2 h-4 w-4" />
              )}
              Rescan
            </Button>
          )}
        </div>
      </div>
      <UnusedFilesNotice />
      {(installedCount > 0 || hasFilters(filters)) && (
        <InstalledModsFilterBar
          value={{ ...filters, query: queryInput }}
          onQueryChange={handleQueryChange}
          onCompatChange={(compat) => setFilters({ compat }, false)}
          onUpdatesChange={(updates) => setFilters({ updates }, false)}
        />
      )}
      <ModTable
        onToggled={handleToggled}
        onRemoved={handleRemoved}
        filters={filters}
        onClearFilters={handleClearFilters}
        onAddMod={isAdmin ? () => setAddOpen(true) : undefined}
      />
      {isAdmin && <AddModDialog open={addOpen} onOpenChange={setAddOpen} />}
      {hasOtherWorlds && <CopyModsDialog open={copyOpen} onOpenChange={setCopyOpen} />}
      <ExportModpackDialog open={exportOpen} onOpenChange={setExportOpen} />
      {isAdmin && (
        <UpdateAllDialog
          open={updateAllOpen}
          onOpenChange={setUpdateAllOpen}
          updates={offeredUpdates}
          gameVersion={updatesData?.data?.gameVersion ?? null}
        />
      )}
    </div>
  );
}
