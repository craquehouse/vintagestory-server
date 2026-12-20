/**
 * InstallVersionDialog - Confirmation dialog for server version installation.
 *
 * Story 13.4: Provides a confirmation step before installing, upgrading,
 * reinstalling, or downgrading the VintageStory server version.
 *
 * Features:
 * - Shows version info and action type (install/upgrade/reinstall/downgrade)
 * - Displays version comparison (current → new) when server is installed
 * - Asks to stop the server first, and cannot be confirmed, while the server is active
 * - Shows downgrade warning with confirmation checkbox
 * - Displays installation progress when installing
 *
 * Story 33.6 (Epic 33 ADR-5 decision 4): it offers Vintage Story or Stratum, with a line
 * about Stratum and a link to its site, and a version list that follows the choice. It
 * starts at the build and version picked in the page's list. A change of build is a
 * switch: the dialog says that worlds, mods and configs are kept (saves move both ways, so
 * there is no move-back warning), and the request sends the exact version with its build.
 */

import { useState, useEffect, useId, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, Download, Info, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { InstallProgress } from '@/components/InstallProgress';
import { ServerActiveNotice } from '@/components/ServerActiveNotice';
import { ServerBuildChoice } from '@/components/ServerBuildChoice';
import { useInstallServer, useInstallStatus } from '@/hooks/use-server-status';
import { useStratumVersions, useVersions } from '@/hooks/use-versions';
import { ApiError } from '@/api/errors';
import { queryKeys } from '@/api/query-keys';
import type {
  ServerBuild,
  ServerState,
  StratumVersionInfo,
  VersionChannel,
  VersionInfo,
} from '@/api/types';
import {
  BUILD_NAMES,
  buildVersionLabel,
  compareStratumVersions,
  installedBuildLabel,
} from '@/lib/server-build';
import { isServerActive } from '@/lib/server-utils';
import { compareVersionPrecedence } from '@/lib/version-compare';

/**
 * Props for the InstallVersionDialog component.
 */
export interface InstallVersionDialogProps {
  /**
   * The version picked in the list, where the dialog starts: a Vintage Story version, or a
   * Stratum release (Story 33.6), which starts the dialog at Stratum
   */
  version: VersionInfo | StratumVersionInfo;
  /** Currently installed version, the base game version (null if not installed) */
  installedVersion: string | null;
  /** The installed build (Vintage Story when not given) */
  installedBuild?: ServerBuild | null;
  /** The installed build's own version (Stratum's `1.22.7-stratum.3`; the game's if not given) */
  installedBuildVersion?: string | null;
  /** Current server state */
  serverState: ServerState;
  /** Dialog open state */
  open: boolean;
  /** Callback when dialog open state changes */
  onOpenChange: (open: boolean) => void;
  /** Callback when install succeeds */
  onSuccess?: () => void;
}

/**
 * Action type for version installation. `switch` changes the build (Story 33.6).
 */
export type ActionType = 'install' | 'upgrade' | 'reinstall' | 'downgrade' | 'switch';

/** The builds and the Stratum order an action type is decided with (Story 33.6). */
export interface ActionBuilds {
  targetBuild: ServerBuild;
  installedBuild: ServerBuild;
  /** The installed build's own version: Stratum's version for Stratum */
  installedBuildVersion: string;
  /** Stratum's releases, newest first, as the API lists them */
  stratumOrder?: readonly string[];
}

/**
 * Determines the action type based on target and installed versions, by Semantic
 * Versioning precedence (`compareVersionPrecedence`, Story 21.5): 1.21.10 is newer than
 * 1.21.9, 1.21.6 is newer than 1.21.6-pre.1, and v1.21.9 or 1.21.9+build over 1.21.9 is
 * a reinstall. Story 33.6: another build is a `switch`; two Stratum versions compare by
 * the API's list (`compareStratumVersions`).
 *
 * @param targetVersion - Version to install
 * @param installedVersion - Currently installed version (null if not installed)
 * @param builds - The builds; left out, both are Vintage Story
 * @returns The action type
 */
export function getActionType(
  targetVersion: string,
  installedVersion: string | null,
  builds?: ActionBuilds
): ActionType {
  if (!installedVersion) return 'install';
  if (builds && builds.targetBuild !== builds.installedBuild) return 'switch';
  if (builds?.targetBuild === 'stratum') {
    const order = compareStratumVersions(
      targetVersion,
      builds.installedBuildVersion,
      builds.stratumOrder
    );
    if (order === 0) return 'reinstall';
    return order > 0 ? 'upgrade' : 'downgrade';
  }
  // The same version spelled differently (v1.0.0, 1.0.0+build) is a reinstall too
  const precedence = compareVersionPrecedence(targetVersion, installedVersion);
  if (precedence === 0) return 'reinstall';
  return precedence > 0 ? 'upgrade' : 'downgrade';
}

/**
 * Returns display info for each action type; `build` names the target of a switch.
 */
function getActionDisplay(
  actionType: ActionType,
  build: ServerBuild
): {
  title: string;
  buttonText: string;
  /** Start of the toast shown when the installation starts; the version follows */
  startedText: string;
  buttonVariant: 'default' | 'outline' | 'destructive';
} {
  switch (actionType) {
    case 'install':
      return {
        title: 'Install Server Version',
        buttonText: 'Install',
        startedText: 'Installing version',
        buttonVariant: 'default',
      };
    case 'upgrade':
      return {
        title: 'Upgrade Server Version',
        buttonText: 'Upgrade',
        startedText: 'Upgrading to version',
        buttonVariant: 'default',
      };
    case 'reinstall':
      return {
        title: 'Reinstall Server Version',
        buttonText: 'Reinstall',
        startedText: 'Reinstalling version',
        buttonVariant: 'outline',
      };
    case 'downgrade':
      return {
        title: 'Downgrade Server Version',
        buttonText: 'Downgrade',
        startedText: 'Downgrading to version',
        buttonVariant: 'destructive',
      };
    case 'switch':
      return {
        title: `Switch to ${BUILD_NAMES[build]}`,
        buttonText: 'Switch',
        startedText: 'Switching to',
        buttonVariant: 'default',
      };
  }
}

/** A version the dialog offers, of either build. */
interface DialogVersion {
  version: string;
  channel: VersionChannel;
  isLatest: boolean;
  /** The Vintage Story version it runs: itself for Vintage Story */
  baseVersion: string;
  /** Vintage Story only */
  filesize: string | null;
  /** Stratum only */
  publishedAt: string | null;
}

function isStratumRelease(
  version: VersionInfo | StratumVersionInfo
): version is StratumVersionInfo {
  return 'baseVersion' in version;
}

function toDialogVersion(version: VersionInfo | StratumVersionInfo): DialogVersion {
  return isStratumRelease(version)
    ? {
        version: version.version,
        channel: version.channel,
        isLatest: version.isLatest,
        baseVersion: version.baseVersion,
        filesize: null,
        publishedAt: version.publishedAt,
      }
    : {
        version: version.version,
        channel: version.channel,
        isLatest: version.isLatest,
        baseVersion: version.version,
        filesize: version.filesize,
        publishedAt: null,
      };
}

/** What a build change offers first: its latest stable version, else its newest. */
function defaultVersion(versions: DialogVersion[]): string | null {
  const latestStable = versions.find((v) => v.channel === 'stable' && v.isLatest);
  return latestStable?.version ?? versions[0]?.version ?? null;
}

/** An option's text: "1.22.7-stratum.3 (Vintage Story 1.22.7, stable, latest)". */
function optionLabel(build: ServerBuild, version: DialogVersion): string {
  const notes = [
    ...(build === 'stratum' ? [`Vintage Story ${version.baseVersion}`] : []),
    version.channel,
    ...(version.isLatest ? ['latest'] : []),
  ];
  return `${version.version} (${notes.join(', ')})`;
}

/** The message of a refused install: a stale page gets words to act on (Story 33.6). */
function installErrorMessage(error: Error): string {
  if (error instanceof ApiError && error.code === 'SERVER_ALREADY_INSTALLED') {
    // Only a stale page sends no force over an installed server; the API's message names
    // the base game version, which with Stratum installed is not what the page shows
    return 'A server is already installed. Refresh the page to see it, then choose again.';
  }
  return error.message;
}

/**
 * Confirmation dialog for version installation.
 *
 * Shows version info, warnings, and handles the install via useInstallServer hook.
 *
 * @example
 * <InstallVersionDialog
 *   version={selectedVersion}
 *   installedVersion={serverStatus?.version ?? null}
 *   serverState={serverState}
 *   open={isOpen}
 *   onOpenChange={setIsOpen}
 *   onSuccess={() => console.log('Installed!')}
 * />
 */
export function InstallVersionDialog({
  version,
  installedVersion,
  installedBuild = null,
  installedBuildVersion = null,
  serverState,
  open,
  onOpenChange,
  onSuccess,
}: InstallVersionDialogProps) {
  const [downgradeConfirmed, setDowngradeConfirmed] = useState(false);
  const selectId = useId();

  const startBuild: ServerBuild = isStratumRelease(version) ? 'stratum' : 'vanilla';
  const [build, setBuild] = useState<ServerBuild>(startBuild);
  // The version chosen in this dialog; null after a build change, until one is chosen
  const [chosenVersion, setChosenVersion] = useState<string | null>(version.version);

  const queryClient = useQueryClient();
  const installMutation = useInstallServer();
  const isInstalling = serverState === 'installing';
  const { data: installStatusResponse } = useInstallStatus(isInstalling);
  const installStatus = installStatusResponse?.data;

  // The version list follows the choice (ADR-5 decision 4)
  const vanillaVersions = useVersions({ enabled: open && build === 'vanilla' });
  const stratumVersions = useStratumVersions({ enabled: open && build === 'stratum' });
  const versionsQuery = build === 'stratum' ? stratumVersions : vanillaVersions;
  const listed: DialogVersion[] = (versionsQuery.data?.data.versions ?? []).map(toDialogVersion);
  // The version picked in the page's list is always offered, also before the list loads
  const picked = toDialogVersion(version);
  const versions =
    build === startBuild && !listed.some((v) => v.version === picked.version)
      ? [picked, ...listed]
      : listed;
  const targetVersion = chosenVersion ?? defaultVersion(listed);
  const target = versions.find((v) => v.version === targetVersion) ?? null;

  const currentBuild: ServerBuild = installedBuild ?? 'vanilla';
  const currentBuildVersion = installedBuildVersion ?? installedVersion;
  const actionType = target
    ? getActionType(target.version, installedVersion, {
        targetBuild: build,
        installedBuild: currentBuild,
        installedBuildVersion: currentBuildVersion ?? '',
        stratumOrder: build === 'stratum' ? listed.map((v) => v.version) : undefined,
      })
    : installedVersion
      ? build === currentBuild
        ? 'reinstall'
        : 'switch'
      : 'install';
  const display = getActionDisplay(actionType, build);
  const { buttonText, startedText, buttonVariant } = display;
  // Until the chosen build's list gives a version (loading, failed or empty), the dialog
  // does not yet know what it will do: no "Reinstall" title and no switch notice
  const title = target === null && installedVersion ? 'Change Server Version' : display.title;

  const isActive = isServerActive(serverState);
  const isSwitch = actionType === 'switch' && target !== null;
  // A switch to an older game version goes down in the game version too
  const isBaseDowngrade =
    isSwitch &&
    target !== null &&
    installedVersion !== null &&
    compareVersionPrecedence(target.baseVersion, installedVersion) < 0;
  const isDowngrade = actionType === 'downgrade' || isBaseDowngrade;

  const handleBuildChange = (newBuild: ServerBuild) => {
    setBuild(newBuild);
    setChosenVersion(newBuild === startBuild ? version.version : null);
    setDowngradeConfirmed(false);
  };

  const handleVersionChange = (newVersion: string) => {
    setChosenVersion(newVersion);
    setDowngradeConfirmed(false);
  };

  // Track previous server state to detect installation completion
  const prevServerStateRef = useRef<ServerState | undefined>(undefined);

  // Auto-close dialog when the installation ends, also when it failed
  useEffect(() => {
    const prevState = prevServerStateRef.current;
    if (prevState === 'installing' && serverState !== 'installing' && open) {
      onOpenChange(false);
    }
    prevServerStateRef.current = serverState;
  }, [serverState, open, onOpenChange]);

  // Button disabled if:
  // - Mutation is pending
  // - Installation is in progress
  // - The server is active: the API refuses with 409 SERVER_RUNNING
  // - Downgrade not confirmed
  // - No version chosen yet (the list of the chosen build has not loaded)
  const isInstallDisabled =
    target === null ||
    installMutation.isPending ||
    isInstalling ||
    isActive ||
    (isDowngrade && !downgradeConfirmed);

  const handleInstall = () => {
    if (!target) return;
    const needsForce = actionType !== 'install';
    const label = buildVersionLabel(build, target.version);
    installMutation.mutate(
      { version: target.version, force: needsForce, build },
      {
        onSuccess: () => {
          toast.success(`${startedText} ${actionType === 'switch' ? label : target.version}`, {
            description: 'Server installation started.',
          });
          // Don't close dialog immediately - show progress
          // Dialog will be closed when user dismisses or installation completes
          onSuccess?.();
        },
        onError: (error) => {
          toast.error('Installation failed', {
            description: installErrorMessage(error),
          });
          if (error instanceof ApiError && error.code === 'SERVER_ALREADY_INSTALLED') {
            void queryClient.invalidateQueries({ queryKey: queryKeys.server.status });
          }
        },
      }
    );
  };

  // Reset downgrade confirmation when dialog closes
  const handleOpenChange = (newOpen: boolean) => {
    // Story 21.4: Escape, an outside click and the close button do nothing while the
    // install request runs (once it is accepted, the dialog shows progress and can close)
    if (!newOpen && installMutation.isPending) return;
    if (!newOpen) {
      setDowngradeConfirmed(false);
      setBuild(startBuild);
      setChosenVersion(version.version);
    }
    onOpenChange(newOpen);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent data-testid="install-version-dialog">
        <DialogHeader>
          {/* Story 32.5 (VSS-wshu): clear of the close button, as the other dialogs' titles */}
          <DialogTitle data-testid="dialog-title" className="px-6 leading-tight sm:pl-0">
            {title}
          </DialogTitle>
          <DialogDescription>
            {isInstalling ? 'Installation in progress...' : 'Confirm the server version change.'}
          </DialogDescription>
        </DialogHeader>

        {isInstalling ? (
          <InstallProgress status={installStatus} />
        ) : (
          <>
            {/* Story 33.6: the build, and a version list that follows it */}
            <div className="space-y-3">
              <ServerBuildChoice
                value={build}
                onChange={handleBuildChange}
                testIdPrefix="install-build"
                disabled={installMutation.isPending}
              />
              <div className="space-y-1">
                <label htmlFor={selectId} className="text-sm font-medium">
                  Version
                </label>
                <Select
                  value={targetVersion ?? ''}
                  onValueChange={handleVersionChange}
                  disabled={installMutation.isPending || versions.length === 0}
                >
                  <SelectTrigger
                    id={selectId}
                    className="min-h-11 w-full"
                    data-testid="install-version-select"
                  >
                    <SelectValue
                      placeholder={
                        versionsQuery.isLoading ? 'Loading versions...' : 'No versions to choose'
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {versions.map((v) => (
                      <SelectItem
                        key={v.version}
                        value={v.version}
                        data-testid={`install-version-option-${v.version}`}
                      >
                        {optionLabel(build, v)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {versionsQuery.error && (
                  <p className="text-sm text-destructive" data-testid="install-versions-error">
                    Could not load the {BUILD_NAMES[build]} versions: {versionsQuery.error.message}
                  </p>
                )}
              </div>
            </div>

            {/* Version Comparison Section */}
            <div className="py-4 space-y-3" data-testid="version-comparison-section">
              {!target ? null : installedVersion ? (
                <div className="flex items-center gap-2" data-testid="version-comparison">
                  <div className="text-center">
                    <p className="text-xs text-muted-foreground">Current</p>
                    <p className="text-lg font-semibold" data-testid="current-version">
                      {installedBuildLabel({
                        build: currentBuild,
                        buildVersion: currentBuildVersion,
                        version: installedVersion,
                      })}
                    </p>
                  </div>
                  <ArrowRight className="h-5 w-5 text-muted-foreground" />
                  <div className="text-center">
                    <p className="text-xs text-muted-foreground">New</p>
                    <p className="text-lg font-semibold" data-testid="new-version">
                      {buildVersionLabel(build, target.version)}
                    </p>
                  </div>
                </div>
              ) : (
                <div data-testid="single-version">
                  <p className="text-sm text-muted-foreground">Version</p>
                  <p className="text-2xl font-bold" data-testid="target-version">
                    {buildVersionLabel(build, target.version)}
                  </p>
                </div>
              )}

              {/* Version Details */}
              {target && (
                <div
                  className="text-sm text-muted-foreground space-y-1"
                  data-testid="version-details"
                >
                  <p>
                    <span className="font-medium">Channel:</span>{' '}
                    <span className="capitalize">{target.channel}</span>
                  </p>
                  {build === 'stratum' ? (
                    <>
                      <p>
                        <span className="font-medium">Base game:</span> Vintage Story{' '}
                        {target.baseVersion}
                      </p>
                      {target.publishedAt && (
                        <p>
                          <span className="font-medium">Released:</span>{' '}
                          {target.publishedAt.slice(0, 10)}
                        </p>
                      )}
                    </>
                  ) : (
                    <p>
                      <span className="font-medium">File Size:</span> {target.filesize}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* FR434, Story 33.0: saves move both ways, so no move-back warning */}
            {isSwitch && (
              <div
                className="flex items-start gap-2 rounded-md border border-primary/20 bg-primary/10 p-3"
                data-testid="switch-notice"
              >
                <Info className="mt-0.5 h-5 w-5 flex-shrink-0 text-primary" aria-hidden="true" />
                <div className="space-y-1 text-sm">
                  <p>
                    Worlds, mods and configs are kept. Saves move between Vintage Story and Stratum
                    both ways.
                  </p>
                  {build === 'stratum' && (
                    <p data-testid="switch-notice-roles">
                      Each world&apos;s <code>serverroles.json</code> is set aside as{' '}
                      <code>serverroles.json.bak</code>, so Stratum takes the roles from{' '}
                      <code>serverconfig.json</code>.
                    </p>
                  )}
                </div>
              </div>
            )}

            <ServerActiveNotice serverState={serverState} purpose="change the version" />

            {/* Downgrade Warning */}
            {isDowngrade && (
              <div
                className="space-y-3 rounded-md bg-destructive/10 border border-destructive/20 p-3"
                data-testid="downgrade-warning"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-5 w-5 text-destructive flex-shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-destructive">
                      {isBaseDowngrade
                        ? 'Warning: Older Game Version'
                        : 'Warning: Downgrading Server Version'}
                    </p>
                    <p className="text-sm text-destructive">
                      {isBaseDowngrade &&
                        target &&
                        `${buildVersionLabel(build, target.version)} runs Vintage Story ${target.baseVersion}, older than the installed ${installedVersion}. `}
                      Downgrading may cause world corruption or data loss. Make sure you have
                      backups before proceeding.
                    </p>
                  </div>
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={downgradeConfirmed}
                    onChange={(e) => setDowngradeConfirmed(e.target.checked)}
                    className="h-4 w-4 rounded border-destructive/50 text-destructive focus:ring-destructive"
                    data-testid="downgrade-checkbox"
                  />
                  <span className="text-sm text-destructive">
                    I understand the risks of downgrading
                  </span>
                </label>
              </div>
            )}
          </>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={installMutation.isPending}
            data-testid="cancel-button"
          >
            {isInstalling ? 'Close' : 'Cancel'}
          </Button>
          {!isInstalling && (
            <Button
              variant={buttonVariant}
              onClick={handleInstall}
              disabled={isInstallDisabled}
              className="gap-2"
              data-testid="confirm-button"
            >
              {installMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              {installMutation.isPending ? 'Starting...' : buttonText}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
