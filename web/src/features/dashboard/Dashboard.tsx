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
 * The metrics are Admin-only in the API: another key sees a note in place of the chart.
 *
 * Layout (responsive breakpoints):
 * - Mobile (<sm): Single column, stacked (AC: 5)
 * - Tablet/small laptop (sm-lg): 2-column grid
 * - Desktop (lg+): 2-column grid (AC: 5)
 */

import { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConnectionLostBanner } from '@/components/ConnectionLostBanner';
import { DiskSpaceWarningBanner } from '@/components/DiskSpaceWarningBanner';
import { ModUpdatesNotice } from '@/components/ModUpdatesNotice';
import { EmptyServerState } from '@/components/EmptyServerState';
import { InstallErrorCard } from '@/components/InstallErrorCard';
import { StatCardErrorBoundary } from '@/components/StatCardErrorBoundary';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useServerStatus } from '@/hooks/use-server-status';
import { useMetricsHistory } from '@/hooks/use-metrics';
import { adminOnlyNote } from '@/lib/admin-only-note';
import { isServerInstalled } from '@/lib/server-utils';
import { ServerStatusCard } from './ServerStatusCard';
import { MemoryCard } from './MemoryCard';
import { DiskSpaceCard } from './DiskSpaceCard';
import { UptimeCard } from './UptimeCard';
import { PlayersCard } from './PlayersCard';
import { LazyMetricsChart } from './LazyMetricsChart';
import { TimeRangeSelector, DEFAULT_TIME_RANGE } from './TimeRangeSelector';

/**
 * Dashboard component displaying server metrics in a card grid.
 *
 * Shows:
 * - Empty state when server not installed
 * - Stat cards grid when server is installed
 * - Time-series chart for memory usage (Story 12.5)
 */
export function Dashboard() {
  const { data: statusResponse, isLoading, error, refetch } = useServerStatus();
  const serverStatus = statusResponse?.data;
  const state = serverStatus?.state ?? 'not_installed';
  const isInstalled = isServerInstalled(state);

  const role = useIsAdmin();
  const metricsNote = adminOnlyNote(role, 'see the memory history');

  // Time range state for metrics chart (Story 12.5: AC 3)
  const [timeRange, setTimeRange] = useState(DEFAULT_TIME_RANGE);
  const {
    data: historyData,
    isLoading: isHistoryLoading,
    error: historyError,
  } = useMetricsHistory(timeRange, { enabled: role.isAdmin && isInstalled });

  if (isLoading) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <div className="flex items-center justify-center py-12">
          <div className="text-muted-foreground">Loading server status...</div>
        </div>
      </div>
    );
  }

  // Only with nothing to show: a failed poll keeps the cards mounted
  if (error && !statusResponse) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">Dashboard</h1>
        <Card className="border-destructive">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-destructive">
              <AlertCircle className="size-5" aria-hidden="true" />
              Error Loading Status
            </CardTitle>
            <CardDescription>{error.message}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  const isInstalling = state === 'installing';
  const isRunning = state === 'running';

  // No server: not installed yet, installing, or the installation failed
  if (!isInstalled) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-bold">Dashboard</h1>
        {error && <ConnectionLostBanner error={error} onRetry={() => void refetch()} />}
        {state === 'error' ? (
          <InstallErrorCard />
        ) : (
          <EmptyServerState
            isInstalling={isInstalling}
            notInstalledMessage="Install a VintageStory server to get started."
            installingMessage="Visit the Installation page to view progress."
            testId="dashboard-empty"
          />
        )}
      </div>
    );
  }

  // Server is installed - show stat cards grid
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Dashboard</h1>

      {error && <ConnectionLostBanner error={error} onRetry={() => void refetch()} />}

      {/* Disk space warning banner - shown when space is low */}
      <DiskSpaceWarningBanner diskSpace={serverStatus?.diskSpace} />

      {/* Mod updates available (Story 14.5) */}
      <ModUpdatesNotice />

      {/* Stat cards grid: responsive layout (AC: 1, 5)
          - Mobile (<640px): 1 column
          - Tablet/sm laptop (640px+): 2 columns */}
      <div className="grid gap-4 sm:grid-cols-2" data-testid="dashboard-stats-grid">
        {/* Server Status with controls (AC: 3) */}
        <StatCardErrorBoundary title="Server Status" testId="server-status-card">
          <ServerStatusCard
            state={state}
            version={serverStatus?.version}
            lastExitCode={serverStatus?.lastExitCode}
          />
        </StatCardErrorBoundary>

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
            <CardTitle className="text-lg">Memory Usage Over Time</CardTitle>
            {!metricsNote && <TimeRangeSelector value={timeRange} onChange={setTimeRange} />}
          </div>
          {historyError && (
            <CardDescription className="text-destructive">Error loading chart data</CardDescription>
          )}
        </CardHeader>
        <CardContent>
          {metricsNote ? (
            <p
              role="note"
              className="text-sm text-muted-foreground"
              data-testid="metrics-chart-admin-only"
            >
              {metricsNote}
            </p>
          ) : !role.isAdmin || isHistoryLoading ? (
            <div
              className="flex h-[336px] items-center justify-center text-muted-foreground"
              data-testid="metrics-chart-loading"
            >
              Loading chart...
            </div>
          ) : (
            <LazyMetricsChart data={historyData?.data?.metrics ?? []} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
