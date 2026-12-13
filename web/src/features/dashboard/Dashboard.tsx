/**
 * Dashboard page showing server status and metrics.
 *
 * Story 12.4: Dashboard Stats Cards
 * Story 12.5: Dashboard Time-Series Charts
 *
 * Displays stat cards in a responsive grid layout:
 * - Server Status with controls (AC: 3)
 * - Memory Usage with API/Game breakdown (AC: 2, 4)
 * - Disk Space
 * - Uptime
 * - Players online (Story 22.1)
 *
 * Also displays time-series chart (Story 12.5):
 * - Memory usage over time with selectable time ranges
 *
 * Layout (responsive breakpoints):
 * - Mobile (<sm): Single column, stacked (AC: 5)
 * - Tablet/small laptop (sm-lg): 2 columns, Server Status across both
 * - Desktop (lg+): 3 columns, Server Status across two (AC: 5)
 */

import { useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DiskSpaceWarningBanner } from '@/components/DiskSpaceWarningBanner';
import { ModUpdatesNotice } from '@/components/ModUpdatesNotice';
import { EmptyServerState } from '@/components/EmptyServerState';
import { StatCardSkeleton } from '@/components/StatCardSkeleton';
import { StatCardErrorBoundary } from '@/components/StatCardErrorBoundary';
import { useServerStatus, useServerStateToasts } from '@/hooks/use-server-status';
import { useApiSettings } from '@/hooks/use-api-settings';
import { getMetricsRetentionMinutes, useMetricsHistory } from '@/hooks/use-metrics';
import { isServerInstalled } from '@/lib/server-utils';
import { ServerStatusCard } from './ServerStatusCard';
import { MemoryCard } from './MemoryCard';
import { DiskSpaceCard } from './DiskSpaceCard';
import { UptimeCard } from './UptimeCard';
import { PlayersCard } from './PlayersCard';
import { MetricsChart } from './MetricsChart';
import { TimeRangeSelector, DEFAULT_TIME_RANGE, clampTimeRange } from './TimeRangeSelector';
import type { MetricsSnapshot } from '@/api/types';

/** Five cards fill two rows at lg (2+1, 1+1+1) and three at sm (2, 1+1, 1+1) */
const STATS_GRID = 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3';
const WIDE_CARD = 'grid grid-cols-1 sm:col-span-2';

/** One empty array, so MetricsChart's memo holds while there is no data */
const NO_METRICS: MetricsSnapshot[] = [];

/**
 * Dashboard component displaying server metrics in a card grid.
 *
 * Shows:
 * - Empty state when server not installed
 * - Stat cards grid when server is installed
 * - Time-series chart for memory usage (Story 12.5)
 */
export function Dashboard() {
  const { data: statusResponse, isLoading, error } = useServerStatus();
  const serverStatus = statusResponse?.data;

  // Time range state for metrics chart (Story 12.5: AC 3)
  const [timeRange, setTimeRange] = useState(DEFAULT_TIME_RANGE);
  const { data: apiSettings } = useApiSettings();
  const collectionInterval = apiSettings?.data?.settings?.metricsCollectionInterval;
  const retentionMinutes = getMetricsRetentionMinutes(collectionInterval);
  const shownTimeRange = clampTimeRange(timeRange, retentionMinutes);
  const {
    data: historyData,
    isLoading: isHistoryLoading,
    isFetching: isHistoryFetching,
    isPlaceholderData: isPreviousRange,
    error: historyError,
    refetch: refetchHistory,
  } = useMetricsHistory(shownTimeRange);
  const metrics = historyData?.data?.metrics ?? NO_METRICS;
  // Not on every poll, only while another time range loads
  const isRangeLoading = isHistoryFetching && isPreviousRange;

  // Show toasts when server state transitions complete
  useServerStateToasts(serverStatus?.state);

  if (isLoading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <div className="sr-only" role="status">
          Loading server status...
        </div>
        <div className={STATS_GRID} data-testid="dashboard-loading">
          <div className={WIDE_CARD}>
            <StatCardSkeleton testId="server-status-card" />
          </div>
          <StatCardSkeleton testId="memory-card" />
          <DiskSpaceCard diskSpace={null} isLoading />
          <UptimeCard uptimeSeconds={null} isRunning={false} isLoading />
          <StatCardSkeleton testId="players-card" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <Card className="border-destructive">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertCircle className="size-5" />
            Error Loading Status
          </CardTitle>
          <CardDescription>{error.message}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const state = serverStatus?.state ?? 'not_installed';
  const isInstalled = isServerInstalled(state);
  const isInstalling = state === 'installing';
  const isRunning = state === 'running';

  // Show empty state for not_installed and installing states
  if (!isInstalled) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <EmptyServerState
          isInstalling={isInstalling}
          notInstalledMessage="Install a VintageStory server to get started."
          installingMessage="Visit the Installation page to view progress."
          testId="dashboard-empty"
        />
      </div>
    );
  }

  // Server is installed - show stat cards grid
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Dashboard</h1>

      {/* Disk space warning banner - shown when space is low */}
      <DiskSpaceWarningBanner diskSpace={serverStatus?.diskSpace} />

      {/* Mod updates available (Story 14.5) */}
      <ModUpdatesNotice />

      {/* Stat cards grid: responsive layout (AC: 1, 5)
          - Mobile (<640px): 1 column
          - Tablet/sm laptop (640px+): 2 columns
          - Desktop (1024px+): 3 columns */}
      <div className={STATS_GRID} data-testid="dashboard-stats-grid">
        {/* Server Status with controls (AC: 3) */}
        <div className={WIDE_CARD}>
          <StatCardErrorBoundary title="Server Status" testId="server-status-card">
            <ServerStatusCard state={state} version={serverStatus?.version} />
          </StatCardErrorBoundary>
        </div>

        {/* Memory Usage with API/Game breakdown (AC: 2, 4) */}
        <StatCardErrorBoundary title="Memory Usage" testId="memory-card">
          <MemoryCard />
        </StatCardErrorBoundary>

        {/* Disk Space */}
        <StatCardErrorBoundary title="Disk Space" testId="disk-card">
          <DiskSpaceCard diskSpace={serverStatus?.diskSpace} />
        </StatCardErrorBoundary>

        {/* Uptime */}
        <StatCardErrorBoundary title="Uptime" testId="uptime-card">
          <UptimeCard uptimeSeconds={serverStatus?.uptimeSeconds} isRunning={isRunning} />
        </StatCardErrorBoundary>

        {/* Players online (Story 22.1) */}
        <StatCardErrorBoundary title="Players" testId="players-card">
          <PlayersCard isRunning={isRunning} />
        </StatCardErrorBoundary>
      </div>

      {/* Memory Usage Chart (Story 12.5: AC 1, 2, 3) */}
      <Card data-testid="metrics-chart-card">
        <CardHeader className="pb-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2">
              <CardTitle className="text-lg">Memory Usage Over Time</CardTitle>
              {isRangeLoading && (
                <Loader2
                  className="size-4 animate-spin text-muted-foreground"
                  aria-label="Updating chart"
                  data-testid="metrics-chart-updating"
                />
              )}
            </div>
            <TimeRangeSelector
              value={shownTimeRange}
              onChange={setTimeRange}
              retentionMinutes={retentionMinutes}
            />
          </div>
          {collectionInterval === 0 && (
            <CardDescription data-testid="metrics-collection-disabled">
              Metrics collection is turned off, so this chart gets no new data.
            </CardDescription>
          )}
          {historyError && metrics.length > 0 && (
            <CardDescription className="text-destructive">
              Could not update the chart: {historyError.message}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent aria-busy={isRangeLoading}>
          {isHistoryLoading ? (
            <div
              className="flex h-[300px] items-center justify-center text-muted-foreground"
              data-testid="metrics-chart-loading"
            >
              Loading chart...
            </div>
          ) : historyError && metrics.length === 0 ? (
            <div
              className="flex h-[300px] flex-col items-center justify-center gap-3 text-center"
              role="alert"
              data-testid="metrics-chart-error"
            >
              <p className="font-medium text-destructive">Error loading chart data</p>
              <p className="text-sm text-muted-foreground">{historyError.message}</p>
              <Button
                variant="outline"
                size="sm"
                className="max-lg:min-h-11"
                onClick={() => void refetchHistory()}
              >
                Retry
              </Button>
            </div>
          ) : (
            <MetricsChart data={metrics} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
