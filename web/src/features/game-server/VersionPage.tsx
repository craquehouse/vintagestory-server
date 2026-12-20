/**
 * Version/Installation Page Component
 *
 * Story 11.2: Dedicated page for server version management.
 * Story 13.3: Added browsable version list with channel filter.
 * Story 13.4: Added install/upgrade dialog with confirmation.
 * Story 13.5: Added version browser for not_installed state (replacing ServerInstallCard).
 * Story 13.7: Added server uninstall functionality with confirmation dialog.
 *
 * Displays different content based on server state:
 * - not_installed: Shows version browser with available versions
 * - installing: Shows ServerInstallCard with installation progress
 * - error: Shows why the installation failed, with a retry, and the version browser
 * - installed/running/etc: Shows current version with status + Available Versions list,
 *   and why the last update failed, if it did
 *
 * Installing, updating and removing the server is Admin-only: another key sees the versions
 * with a note in place of the controls.
 *
 * Story 33.6: the installed build shows ("Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)"),
 * and the update offer is the status's `updateVersion` (Epic 33 ADR-4 decision 3): with
 * Stratum installed, a newer Vintage Story is shown as information, not as an update.
 * The version list offers Vintage Story or Stratum, starting at the installed build, and
 * the install dialog starts at the build and version picked there.
 */

import { useCallback, useState, type ReactNode } from 'react';
import { AlertCircle, Loader2, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { InstallErrorCard, UpdateErrorCard } from '@/components/InstallErrorCard';
import { ConnectionLostBanner } from '@/components/ConnectionLostBanner';
import { ServerInstallCard } from '@/components/ServerInstallCard';
import { ServerStatusBadge } from '@/components/ServerStatusBadge';
import { ChannelFilter, type ChannelFilterValue } from '@/components/ChannelFilter';
import { VersionTable } from '@/components/VersionTable';
import { InstallVersionDialog } from '@/components/InstallVersionDialog';
import { UninstallConfirmDialog } from '@/components/UninstallConfirmDialog';
import { QuickInstallButton } from '@/components/QuickInstallButton';
import { ServerBuildChoice } from '@/components/ServerBuildChoice';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useServerStatus, useInstallStatus, useUninstallServer } from '@/hooks/use-server-status';
import { useStratumVersions, useVersions } from '@/hooks/use-versions';
import { adminOnlyNote } from '@/lib/admin-only-note';
import { isServerInstalled } from '@/lib/server-utils';
import { buildVersionLabel, installedBuildLabel } from '@/lib/server-build';
import type { ServerBuild, ServerState, StratumVersionInfo, VersionInfo } from '@/api/types';

const NO_VERSIONS: VersionInfo[] = [];
const NO_STRATUM_RELEASES: StratumVersionInfo[] = [];

/**
 * Version/Installation page for the Game Server section.
 *
 * Shows installation interface when no server is installed,
 * and version information when server is installed.
 */
export function VersionPage() {
  const { data: statusResponse, isLoading, error, refetch } = useServerStatus();
  const role = useIsAdmin();
  const { isAdmin } = role;
  const readOnlyNote = adminOnlyNote(role, 'install, update or remove the server');
  const serverStatus = statusResponse?.data;
  const serverState = serverStatus?.state ?? 'not_installed';

  const isInstalling = serverState === 'installing';
  const isInstalled = isServerInstalled(serverState);
  const installedVersion = serverStatus?.version ?? null;
  const installedBuild = serverStatus?.build ?? null;
  const installedLabel = serverStatus
    ? installedBuildLabel({
        build: installedBuild,
        buildVersion: serverStatus.buildVersion ?? null,
        version: installedVersion,
      })
    : null;

  // Channel filter state for version list
  const [channel, setChannel] = useState<ChannelFilterValue>(undefined);
  // Story 33.6: the build the list shows; until one is chosen, the installed build
  const [chosenBuild, setChosenBuild] = useState<ServerBuild | null>(null);
  const listBuild: ServerBuild = chosenBuild ?? installedBuild ?? 'vanilla';

  // Fetch versions for both installed AND not_installed states
  // Only disable when actively installing to avoid UI flickering
  const vanillaVersions = useVersions({
    channel,
    enabled: !isInstalling && listBuild === 'vanilla',
  });
  const stratumVersions = useStratumVersions({
    channel,
    enabled: !isInstalling && listBuild === 'stratum',
  });
  // Every Stratum release, whatever the channel filter: the list's "newer" highlight compares
  // by their order. With no filter it is the same query as the list.
  const allStratumVersions = useStratumVersions({
    enabled: !isInstalling && listBuild === 'stratum',
  });
  const listQuery = listBuild === 'stratum' ? stratumVersions : vanillaVersions;
  const {
    data: versionsResponse,
    isLoading: isLoadingVersions,
    isFetching: isFetchingVersions,
    error: versionsError,
    refetch: refetchVersions,
  } = listQuery;
  // The shared empty lists keep these stable while nothing has loaded, as the Select handler
  // below depends on them
  const versions = vanillaVersions.data?.data?.versions ?? NO_VERSIONS;
  const stratumReleases = stratumVersions.data?.data?.versions ?? NO_STRATUM_RELEASES;
  const stratumOrder = allStratumVersions.data?.data?.versions.map((release) => release.version);
  // "Installed" and "newer" only in the installed build's list, by that build's own version
  const listInstalledVersion =
    serverStatus && (installedBuild ?? 'vanilla') === listBuild
      ? listBuild === 'stratum'
        ? (serverStatus.buildVersion ?? null)
        : installedVersion
      : null;

  // The install button offers the latest stable version whatever the list shows; an update
  // is the status's own `updateVersion`, so the list is needed only once the status says
  // nothing is installed
  const stableVersions = useVersions({
    channel: 'stable',
    enabled: isAdmin && !isInstalling && serverStatus !== undefined && installedVersion === null,
  });

  // Dialog state for install/upgrade confirmation
  const [selectedVersion, setSelectedVersion] = useState<VersionInfo | StratumVersionInfo | null>(
    null
  );
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  // The progress view replaces the dialog; left open, it would come back after the
  // installation and offer to reinstall the new version
  if (isInstalling && isDialogOpen) {
    setIsDialogOpen(false);
  }

  // Story 13.7: Uninstall dialog state and mutation
  const [isUninstallDialogOpen, setIsUninstallDialogOpen] = useState(false);
  const uninstallMutation = useUninstallServer();

  function handleUninstall(): void {
    uninstallMutation.mutate(undefined, {
      onSuccess: () => {
        setIsUninstallDialogOpen(false);
        toast.success('Server removed', {
          description: 'The server installation has been removed.',
        });
      },
      onError: (error) => {
        toast.error('Failed to remove server', {
          description: error.message,
        });
      },
    });
  }

  function handleVersionsRetry(): void {
    void refetchVersions();
    if (stableVersions.isError) void stableVersions.refetch();
  }

  // Stable while the list is unchanged: the table builds its columns from it, and a new
  // handler on each render (a status poll) would remount every cell, Select buttons included
  const handleVersionClick = useCallback(
    (version: string): void => {
      const versionInfo =
        listBuild === 'stratum'
          ? stratumReleases.find((v) => v.version === version)
          : versions.find((v) => v.version === version);
      if (versionInfo) {
        setSelectedVersion(versionInfo);
        setIsDialogOpen(true);
      }
    },
    [listBuild, stratumReleases, versions]
  );

  const pageTitle = isInstalled ? 'Server Version' : 'Server Installation';

  if (isLoading) {
    return (
      <div data-testid="version-page-loading">
        <h1 className="text-2xl font-bold mb-4">{pageTitle}</h1>
        <p className="text-muted-foreground">Loading server status...</p>
      </div>
    );
  }

  // Only with nothing to show: a failed poll keeps the page (and an open dialog) mounted
  if (error && !statusResponse) {
    return (
      <div data-testid="version-page-error">
        <h1 className="text-2xl font-bold mb-4">{pageTitle}</h1>
        <p className="text-destructive">Error: {error.message}</p>
      </div>
    );
  }

  const connectionLost = error && (
    <ConnectionLostBanner error={error} onRetry={() => void refetch()} className="mb-4" />
  );

  // Installing state: Show progress card only
  if (isInstalling) {
    return (
      <div data-testid="version-page">
        <h1 className="text-2xl font-bold mb-4" data-testid="version-page-title">
          {pageTitle}
        </h1>
        {connectionLost}
        <InstallProgressCard />
      </div>
    );
  }

  const quickInstallButton = isAdmin && (
    <QuickInstallButton
      versions={stableVersions.data?.data?.versions ?? []}
      installedVersion={installedVersion}
      updateVersion={serverStatus?.updateVersion ?? null}
      installedBuild={installedBuild}
      isLoadingVersions={stableVersions.isLoading}
      serverState={serverState}
      className={isInstalled ? 'mb-0' : undefined}
    />
  );

  return (
    <div data-testid="version-page">
      <h1 className="text-2xl font-bold mb-4" data-testid="version-page-title">
        {pageTitle}
      </h1>
      {connectionLost}

      {/* A fresh installation failed: say why, and offer to try again */}
      {serverState === 'error' && <InstallErrorCard showRetry className="mb-6" />}

      {/* A failed update leaves the earlier version installed, so only the install status tells */}
      {isInstalled && (
        <UpdateErrorCard
          key={installedLabel}
          installedVersion={installedLabel}
          installedBuild={installedBuild}
          serverState={serverState}
          className="mb-6"
        />
      )}

      {readOnlyNote && (
        <p
          role="note"
          className="mb-4 text-sm text-muted-foreground"
          data-testid="version-read-only-note"
        >
          {readOnlyNote}
        </p>
      )}

      {/* Installed state: Show current version info */}
      {isInstalled ? (
        <InstalledVersionCard
          version={installedLabel ?? 'Unknown'}
          state={serverState}
          build={installedBuild ?? 'vanilla'}
          updateVersion={serverStatus?.updateVersion ?? null}
          newerGameVersion={serverStatus?.newerGameVersion ?? null}
          canRemove={isAdmin}
          onRemoveClick={() => setIsUninstallDialogOpen(true)}
          isRemovePending={uninstallMutation.isPending}
          updateButton={quickInstallButton}
        />
      ) : (
        quickInstallButton
      )}

      {/* Available Versions Section */}
      <div className={isInstalled ? 'mt-8' : undefined} data-testid="available-versions-section">
        <h2 className="text-xl font-semibold mb-4">Available Versions</h2>
        <div className="mb-4 flex flex-wrap items-start gap-x-6 gap-y-3">
          <ServerBuildChoice
            value={listBuild}
            onChange={setChosenBuild}
            testIdPrefix="version-list-build"
            className="max-w-xl"
          />
          <ChannelFilter value={channel} onChange={setChannel} />
        </div>
        {versionsError && !versionsResponse ? (
          <VersionsError
            message={versionsError.message}
            isRetrying={isFetchingVersions}
            onRetry={handleVersionsRetry}
          />
        ) : (
          <VersionTable
            key={listBuild}
            {...(listBuild === 'stratum'
              ? { build: 'stratum' as const, versions: stratumReleases, releaseOrder: stratumOrder }
              : { build: 'vanilla' as const, versions })}
            isLoading={isLoadingVersions}
            installedVersion={listInstalledVersion}
            onVersionSelect={isAdmin ? handleVersionClick : undefined}
          />
        )}
      </div>

      {/* Install/Upgrade Dialog */}
      {selectedVersion && (
        <InstallVersionDialog
          key={`${'baseVersion' in selectedVersion ? 'stratum' : 'vanilla'}:${selectedVersion.version}`}
          version={selectedVersion}
          installedVersion={installedVersion}
          installedBuild={installedBuild}
          installedBuildVersion={serverStatus?.buildVersion ?? null}
          serverState={serverState}
          open={isDialogOpen}
          onOpenChange={setIsDialogOpen}
        />
      )}

      {/* Story 13.7: Uninstall Confirmation Dialog */}
      <UninstallConfirmDialog
        serverState={serverState}
        open={isUninstallDialogOpen}
        onOpenChange={setIsUninstallDialogOpen}
        onConfirm={handleUninstall}
        isPending={uninstallMutation.isPending}
      />
    </div>
  );
}

/**
 * The progress of the running installation. It reads the install status itself: read by the
 * page, an answer to UpdateErrorCard would render the version table again during a click.
 */
function InstallProgressCard() {
  const { data } = useInstallStatus(true);
  return <ServerInstallCard isInstalling installStatus={data?.data} />;
}

interface VersionsErrorProps {
  message: string;
  isRetrying: boolean;
  onRetry: () => void;
}

/**
 * Shown in place of the version list when it could not be loaded.
 */
function VersionsError({ message, isRetrying, onRetry }: VersionsErrorProps) {
  return (
    <div
      className="flex flex-wrap items-center gap-4 rounded-lg border border-destructive/20 bg-destructive/10 p-4"
      role="alert"
      data-testid="versions-error"
    >
      <AlertCircle className="size-5 shrink-0 text-destructive" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-destructive">Could not load the versions</p>
        <p className="text-sm text-muted-foreground">{message}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        onClick={onRetry}
        disabled={isRetrying}
        data-testid="versions-retry-button"
      >
        {isRetrying ? <Loader2 className="animate-spin" /> : <RefreshCw />}
        Retry
      </Button>
    </div>
  );
}

interface InstalledVersionCardProps {
  /** The installed server as shown: the build and its version (Story 33.6) */
  version: string;
  state: ServerState;
  build: ServerBuild;
  /** The installed build's newer release (the status's `updateVersion`) */
  updateVersion: string | null;
  /** With Stratum, a newer stable Vintage Story Stratum has not caught up with */
  newerGameVersion: string | null;
  /** Whether the key may remove the server (Admin); hides the button otherwise */
  canRemove: boolean;
  /** Story 13.7: Callback when Remove Server button clicked */
  onRemoveClick: () => void;
  /** Story 13.7: Whether uninstall is in progress */
  isRemovePending?: boolean;
  /** The update button, placed before Remove Server; renders nothing when up to date */
  updateButton: ReactNode;
}

/**
 * Card displaying the installed server version and status.
 *
 * Shows:
 * - Current installed version prominently
 * - Server state badge (running/stopped)
 * - Update available indicator when the status names an update (Story 33.6: the API
 *   decides it for both builds), and, with Stratum, a newer Vintage Story as information
 * - The update button, then Story 13.7's Remove Server button
 */
function InstalledVersionCard({
  version,
  state,
  build,
  updateVersion,
  newerGameVersion,
  canRemove,
  onRemoveClick,
  isRemovePending = false,
  updateButton,
}: InstalledVersionCardProps) {
  // Story 13.7: Disable remove button during transitional states
  const isTransitional = ['starting', 'stopping', 'installing'].includes(state);

  return (
    <div className="space-y-4" data-testid="installed-version-card">
      {/* Update Available Banner */}
      {updateVersion && <UpdateAvailableBanner build={build} newVersion={updateVersion} />}

      {/* ADR-4 decision 3: information, not an update; Stratum installs Stratum's releases */}
      {build === 'stratum' && newerGameVersion && (
        <p role="status" className="text-sm text-muted-foreground" data-testid="newer-game-version">
          Vintage Story {newerGameVersion} is out; Stratum has not caught up yet.
        </p>
      )}

      {/* Version and Status */}
      <div className="flex items-center gap-4">
        <div>
          <p className="text-sm text-muted-foreground">Installed Version</p>
          <p className="text-3xl font-bold" data-testid="installed-version">
            {version}
          </p>
        </div>
        <ServerStatusBadge state={state} />
      </div>

      {/* The main action first; Story 13.7: Remove Server is the secondary one */}
      <div className="flex flex-wrap items-center gap-4">
        {updateButton}
        {canRemove && (
          <Button
            variant="outline"
            size="sm"
            className="border-destructive text-destructive hover:bg-destructive/10"
            disabled={isTransitional || isRemovePending}
            onClick={onRemoveClick}
            data-testid="remove-server-button"
          >
            <Trash2 className="h-4 w-4 mr-2" />
            Remove Server
          </Button>
        )}
      </div>
    </div>
  );
}

interface UpdateAvailableBannerProps {
  build: ServerBuild;
  newVersion: string;
}

/**
 * Banner indicating a newer version is available.
 */
function UpdateAvailableBanner({ build, newVersion }: UpdateAvailableBannerProps) {
  return (
    <div
      className="rounded-lg border border-primary/20 bg-primary/10 p-4"
      role="alert"
      data-testid="update-available-banner"
    >
      <p className="text-sm font-medium text-primary">
        Update Available: {buildVersionLabel(build, newVersion)}
      </p>
      <p className="text-xs text-muted-foreground mt-1">
        {build === 'stratum'
          ? 'A newer version of Stratum is available.'
          : 'A newer version of VintageStory server is available.'}
      </p>
    </div>
  );
}
