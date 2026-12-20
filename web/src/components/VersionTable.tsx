/**
 * VersionTable - Table displaying VintageStory server versions with sorting.
 *
 * Features:
 * - Sortable columns (Version, Channel, Size)
 * - Responsive column hiding (Size hidden on mobile; below sm Channel and Status are hidden
 *   and shown under the version, Story 21.7)
 * - Status badges (Latest, Installed)
 * - Row highlighting for newer versions
 * - Loading skeleton and empty states
 *
 * VSS-lvp [UI-033]: Replace card view with table view
 *
 * Story 33.6: also Stratum's releases (`build="stratum"`): the third column is the base
 * game version instead of the size, the link goes to the GitHub release, and the order is
 * the API's (newest first by base game version, then publication date).
 */

import { useState, useMemo } from 'react';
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
import { Check, ExternalLink, ChevronUp, ChevronDown } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { compareVersions } from '@/lib/version-compare';
import { compareStratumVersions, stratumReleaseUrl } from '@/lib/server-build';
import { parseFilesize } from '@/lib/numeric-utils';
import { ariaSort } from '@/lib/table-aria-sort';
import { OPENS_IN_NEW_TAB } from '@/lib/new-tab';
import type { StratumVersionInfo, VersionInfo, VersionChannel } from '@/api/types';

interface CommonVersionTableProps {
  /** Whether the data is currently loading */
  isLoading?: boolean;
  /** Currently installed version string for highlighting */
  installedVersion?: string | null;
  /**
   * Click handler for version selection; omit for no Actions column (a read-only table).
   * Keep it stable (`useCallback`): the columns are built from it, and a new handler remounts
   * every cell.
   */
  onVersionSelect?: (version: string) => void;
}

/** Vintage Story's versions, or (Story 33.6) Stratum's releases in the API's order. */
type VersionTableProps = CommonVersionTableProps &
  (
    | { build?: 'vanilla'; versions: VersionInfo[] }
    | {
        build: 'stratum';
        versions: StratumVersionInfo[];
        /**
         * Every release's version in the API's order (newest first), when `versions` is
         * filtered to one channel: the "newer" highlight compares by it, as an indev build
         * can be published after its release. Defaults to the order of `versions`.
         */
        releaseOrder?: readonly string[];
      }
  );

type TableBuild = 'vanilla' | 'stratum';

/**
 * Number of skeleton rows to show during loading state.
 */
const SKELETON_COUNT = 8;

/**
 * Channel badge styles matching VersionCard.
 */
const channelStyles: Record<VersionChannel, { label: string; className: string }> = {
  stable: {
    label: 'Stable',
    className: 'text-success border-success/30 bg-success/10',
  },
  unstable: {
    label: 'Unstable',
    className: 'text-warning border-warning/30 bg-warning/10',
  },
};

/**
 * Compare two file sizes ("45.2 MB") by size; sizes that cannot be read come last, in
 * text order. Story 21.5.
 */
function compareFilesizes(a: string, b: string): number {
  const bytesA = parseFilesize(a);
  const bytesB = parseFilesize(b);
  if (bytesA !== null && bytesB !== null) return Math.sign(bytesA - bytesB);
  if (bytesA !== null) return -1;
  if (bytesB !== null) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * One row: a Vintage Story version or a Stratum release, with computed flags.
 */
interface VersionRowData {
  version: string;
  channel: VersionChannel;
  isLatest: boolean;
  /** The file size (Vintage Story) or the base game version (Stratum) */
  detail: string;
  /** Place in the API's list (newest first); Stratum's rows sort by it */
  order: number;
  isNewer: boolean;
  isInstalled: boolean;
}

/** The third column for each build: its header and test ID. */
const DETAIL_COLUMN: Record<TableBuild, { header: string; testId: string }> = {
  vanilla: { header: 'Size', testId: 'size' },
  stratum: { header: 'Base game', testId: 'base' },
};

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
});

const columnHelper = createColumnHelper<typeof features, VersionRowData>();

/** A channel badge; the Channel column and the inline row below sm both use it (Story 21.7). */
function ChannelBadge({ channel, testId }: { channel: VersionChannel; testId: string }) {
  const styles = channelStyles[channel];
  return (
    <Badge variant="outline" className={styles.className} data-testid={testId}>
      {styles.label}
    </Badge>
  );
}

/** The "Latest" mark, in the Status column and in the inline row below sm. */
function LatestMark({ testId }: { testId: string }) {
  return (
    <Badge variant="secondary" data-testid={testId}>
      Latest
    </Badge>
  );
}

/** The "Installed" mark, in the Status column and in the inline row below sm. */
function InstalledMark({ testId }: { testId: string }) {
  return (
    <div className="flex items-center gap-1 text-sm text-success" data-testid={testId}>
      <Check className="h-4 w-4" />
      <span>Installed</span>
    </div>
  );
}

/**
 * Sort indicator component for sortable column headers.
 */
function SortIndicator({ direction }: { direction: 'asc' | 'desc' | false }) {
  if (!direction) return null;
  return direction === 'asc' ? (
    <ChevronUp className="h-4 w-4 ml-1" aria-hidden="true" />
  ) : (
    <ChevronDown className="h-4 w-4 ml-1" aria-hidden="true" />
  );
}

/**
 * Create columns with access to onVersionSelect callback.
 */
function createColumns(build: TableBuild, onVersionSelect?: (version: string) => void) {
  const detail = DETAIL_COLUMN[build];
  return columnHelper.columns([
    columnHelper.accessor('version', {
      header: 'Version',
      cell: (info) => {
        const version = info.getValue();
        const { channel, isLatest, isInstalled } = info.row.original;
        return (
          <div className="flex flex-col items-start gap-1">
            <span
              className="inline-flex items-center gap-1.5 font-medium"
              data-testid={`version-table-version-${version}`}
            >
              {version}
              <a
                href={
                  build === 'stratum'
                    ? stratumReleaseUrl(version)
                    : `https://wiki.vintagestory.at/${version}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="text-muted-foreground hover:text-foreground focus:outline-none focus:ring-1 focus:ring-ring rounded"
                onClick={(e) => e.stopPropagation()}
                data-testid={`version-table-changelog-${version}`}
                title={build === 'stratum' ? 'View release notes' : 'View changelog'}
                aria-label={
                  build === 'stratum'
                    ? `View release notes for Stratum ${version} ${OPENS_IN_NEW_TAB}`
                    : `View changelog for version ${version} ${OPENS_IN_NEW_TAB}`
                }
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </span>
            {/* Story 21.7: below sm the Channel and Status columns are hidden; shown here instead */}
            <div className="flex flex-wrap items-center gap-1 sm:hidden">
              <ChannelBadge channel={channel} testId={`version-table-inline-channel-${version}`} />
              {isLatest && <LatestMark testId={`version-table-inline-latest-${version}`} />}
              {isInstalled && (
                <InstalledMark testId={`version-table-inline-installed-${version}`} />
              )}
            </div>
          </div>
        );
      },
      // Stratum: the API's order, since neither the date nor the tag alone says which is newer
      sortFn: (rowA, rowB) =>
        build === 'stratum'
          ? Math.sign(rowB.original.order - rowA.original.order)
          : compareVersions(rowA.original.version, rowB.original.version),
    }),
    columnHelper.accessor('channel', {
      header: 'Channel',
      cell: (info) => (
        <ChannelBadge
          channel={info.getValue()}
          testId={`version-table-channel-${info.row.original.version}`}
        />
      ),
      sortFn: 'alphanumeric',
      // Story 21.7: below sm the channel is shown under the version
      meta: {
        className: 'hidden sm:table-cell',
      },
    }),
    columnHelper.accessor('detail', {
      id: build === 'stratum' ? 'baseVersion' : 'filesize',
      header: detail.header,
      cell: (info) => (
        <span
          className="text-muted-foreground"
          data-testid={`version-table-${detail.testId}-${info.row.original.version}`}
        >
          {build === 'stratum' ? `Vintage Story ${info.getValue()}` : info.getValue()}
        </span>
      ),
      sortFn: (rowA, rowB) =>
        build === 'stratum'
          ? compareVersions(rowA.original.detail, rowB.original.detail)
          : compareFilesizes(rowA.original.detail, rowB.original.detail),
      meta: {
        className: 'hidden sm:table-cell',
      },
    }),
    columnHelper.display({
      id: 'status',
      header: 'Status',
      cell: (info) => {
        const { isLatest } = info.row.original;
        const { isInstalled } = info.row.original;
        const version = info.row.original.version;

        return (
          <div className="flex flex-wrap gap-2">
            {isLatest && <LatestMark testId={`version-table-latest-${version}`} />}
            {isInstalled && <InstalledMark testId={`version-table-installed-${version}`} />}
            {!isLatest && !isInstalled && <span className="text-muted-foreground">-</span>}
          </div>
        );
      },
      // Story 21.7: below sm "Latest" and "Installed" are shown under the version
      meta: {
        className: 'hidden sm:table-cell',
      },
    }),
    ...(onVersionSelect
      ? [
          columnHelper.display({
            id: 'actions',
            header: 'Actions',
            cell: (info) => {
              const version = info.row.original.version;
              return (
                <Button
                  variant="outline"
                  size="sm"
                  className="max-lg:h-11"
                  onClick={() => onVersionSelect(version)}
                  data-testid={`version-table-select-${version}`}
                >
                  Select
                </Button>
              );
            },
          }),
        ]
      : []),
  ]);
}

/**
 * Skeleton row component for loading state.
 */
function VersionTableSkeleton({ hasActions, build }: { hasActions: boolean; build: TableBuild }) {
  return (
    <Table data-testid="version-table-loading">
      <TableHeader>
        <TableRow>
          <TableHead>Version</TableHead>
          <TableHead className="hidden sm:table-cell">Channel</TableHead>
          <TableHead className="hidden sm:table-cell">{DETAIL_COLUMN[build].header}</TableHead>
          <TableHead className="hidden sm:table-cell">Status</TableHead>
          {hasActions && <TableHead>Actions</TableHead>}
        </TableRow>
      </TableHeader>
      <TableBody>
        {Array.from({ length: SKELETON_COUNT }).map((_, index) => (
          <TableRow key={index} data-testid="version-table-skeleton-row">
            <TableCell>
              <Skeleton className="h-5 w-20" />
            </TableCell>
            <TableCell className="hidden sm:table-cell">
              <Skeleton className="h-5 w-16" />
            </TableCell>
            <TableCell className="hidden sm:table-cell">
              <Skeleton className="h-5 w-16" />
            </TableCell>
            <TableCell className="hidden sm:table-cell">
              <Skeleton className="h-5 w-16" />
            </TableCell>
            {hasActions && (
              <TableCell>
                <Skeleton className="h-8 w-16" />
              </TableCell>
            )}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/**
 * Table displaying VintageStory server versions with sorting support.
 *
 * @example
 * <VersionTable
 *   versions={versionData}
 *   isLoading={isLoading}
 *   installedVersion={serverStatus?.version}
 *   onVersionSelect={handleVersionSelect}
 * />
 */
export function VersionTable(props: VersionTableProps) {
  const { isLoading = false, installedVersion, onVersionSelect } = props;
  const build: TableBuild = props.build ?? 'vanilla';
  // Default sort: version descending (newest first)
  const [sorting, setSorting] = useState<SortingState>([{ id: 'version', desc: true }]);

  // Built once per build and handler: new column definitions are new cell components, which
  // React remounts
  const columns = useMemo(() => createColumns(build, onVersionSelect), [build, onVersionSelect]);

  const releaseOrder = props.build === 'stratum' ? props.releaseOrder : undefined;

  // Compute isNewer and isInstalled for each row with proper version comparison
  const rowData = useMemo<VersionRowData[]>(() => {
    if (props.build === 'stratum') {
      const order = releaseOrder ?? props.versions.map((release) => release.version);
      return props.versions.map((release, index) => ({
        version: release.version,
        channel: release.channel,
        isLatest: release.isLatest,
        detail: release.baseVersion,
        order: index,
        isNewer: installedVersion
          ? compareStratumVersions(release.version, installedVersion, order) > 0
          : false,
        isInstalled: installedVersion === release.version,
      }));
    }
    return props.versions.map((version, index) => ({
      version: version.version,
      channel: version.channel,
      isLatest: version.isLatest,
      detail: version.filesize,
      order: index,
      isNewer: installedVersion ? compareVersions(version.version, installedVersion) > 0 : false,
      isInstalled: installedVersion === version.version,
    }));
  }, [props.build, props.versions, releaseOrder, installedVersion]);

  const table = useTable({
    features,
    data: rowData,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
  });

  if (isLoading) {
    return <VersionTableSkeleton hasActions={onVersionSelect !== undefined} build={build} />;
  }

  if (rowData.length === 0) {
    return (
      <div className="text-center py-8 text-muted-foreground" data-testid="version-table-empty">
        No versions found for this channel.
      </div>
    );
  }

  return (
    <Table data-testid="version-table">
      <TableHeader>
        {table.getHeaderGroups().map((headerGroup) => (
          <TableRow key={headerGroup.id}>
            {headerGroup.headers.map((header) => {
              const canSort = header.column.getCanSort();
              const sortDirection = header.column.getIsSorted();
              const meta = header.column.columnDef.meta;

              const handleKeyDown = canSort
                ? (e: React.KeyboardEvent) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      header.column.getToggleSortingHandler()?.(e);
                    }
                  }
                : undefined;

              return (
                <TableHead
                  key={header.id}
                  className={cn(canSort && 'cursor-pointer select-none', meta?.className)}
                  onClick={canSort ? header.column.getToggleSortingHandler() : undefined}
                  onKeyDown={handleKeyDown}
                  tabIndex={canSort ? 0 : undefined}
                  role={canSort ? 'columnheader' : undefined}
                  aria-sort={ariaSort(canSort, sortDirection)}
                  data-testid={`version-table-header-${header.id}`}
                >
                  <span className="inline-flex items-center">
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                    {canSort && <SortIndicator direction={sortDirection} />}
                  </span>
                </TableHead>
              );
            })}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => {
          const { isNewer } = row.original;

          return (
            <TableRow
              key={row.id}
              className={cn(isNewer && 'bg-primary/5')}
              data-testid={`version-table-row-${row.original.version}`}
            >
              {row.getAllCells().map((cell) => {
                const cellMeta = cell.column.columnDef.meta;
                return (
                  <TableCell key={cell.id} className={cellMeta?.className}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                );
              })}
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
