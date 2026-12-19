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
 */

import { useState, useEffect, useRef } from 'react';
import { AlertTriangle, ArrowRight, Download, Loader2 } from 'lucide-react';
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
import { InstallProgress } from '@/components/InstallProgress';
import { ServerActiveNotice } from '@/components/ServerActiveNotice';
import { useInstallServer, useInstallStatus } from '@/hooks/use-server-status';
import type { VersionInfo, ServerState } from '@/api/types';
import { isServerActive } from '@/lib/server-utils';
import { compareVersionPrecedence } from '@/lib/version-compare';

/**
 * Props for the InstallVersionDialog component.
 */
export interface InstallVersionDialogProps {
  /** Version to install */
  version: VersionInfo;
  /** Currently installed version (null if not installed) */
  installedVersion: string | null;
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
 * Action type for version installation.
 */
export type ActionType = 'install' | 'upgrade' | 'reinstall' | 'downgrade';

/**
 * Determines the action type based on target and installed versions, by Semantic
 * Versioning precedence (`compareVersionPrecedence`, Story 21.5): 1.21.10 is newer than
 * 1.21.9, 1.21.6 is newer than 1.21.6-pre.1, and v1.21.9 or 1.21.9+build over 1.21.9 is
 * a reinstall.
 *
 * @param targetVersion - Version to install
 * @param installedVersion - Currently installed version (null if not installed)
 * @returns The action type
 */
export function getActionType(targetVersion: string, installedVersion: string | null): ActionType {
  if (!installedVersion) return 'install';
  // The same version spelled differently (v1.0.0, 1.0.0+build) is a reinstall too
  const precedence = compareVersionPrecedence(targetVersion, installedVersion);
  if (precedence === 0) return 'reinstall';
  return precedence > 0 ? 'upgrade' : 'downgrade';
}

/**
 * Returns display info for each action type.
 */
function getActionDisplay(actionType: ActionType): {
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
  }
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
  serverState,
  open,
  onOpenChange,
  onSuccess,
}: InstallVersionDialogProps) {
  const [downgradeConfirmed, setDowngradeConfirmed] = useState(false);

  const installMutation = useInstallServer();
  const isInstalling = serverState === 'installing';
  const { data: installStatusResponse } = useInstallStatus(isInstalling);
  const installStatus = installStatusResponse?.data;

  const actionType = getActionType(version.version, installedVersion);
  const { title, buttonText, startedText, buttonVariant } = getActionDisplay(actionType);

  const isActive = isServerActive(serverState);
  const isDowngrade = actionType === 'downgrade';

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
  const isInstallDisabled =
    installMutation.isPending || isInstalling || isActive || (isDowngrade && !downgradeConfirmed);

  const handleInstall = () => {
    const needsForce = actionType !== 'install';
    installMutation.mutate(
      { version: version.version, force: needsForce },
      {
        onSuccess: () => {
          toast.success(`${startedText} ${version.version}`, {
            description: 'Server installation started.',
          });
          // Don't close dialog immediately - show progress
          // Dialog will be closed when user dismisses or installation completes
          onSuccess?.();
        },
        onError: (error) => {
          toast.error('Installation failed', {
            description: error.message,
          });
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
            {/* Version Comparison Section */}
            <div className="py-4 space-y-3" data-testid="version-comparison-section">
              {installedVersion ? (
                <div className="flex items-center gap-2" data-testid="version-comparison">
                  <div className="text-center">
                    <p className="text-xs text-muted-foreground">Current</p>
                    <p className="text-lg font-semibold" data-testid="current-version">
                      {installedVersion}
                    </p>
                  </div>
                  <ArrowRight className="h-5 w-5 text-muted-foreground" />
                  <div className="text-center">
                    <p className="text-xs text-muted-foreground">New</p>
                    <p className="text-lg font-semibold" data-testid="new-version">
                      {version.version}
                    </p>
                  </div>
                </div>
              ) : (
                <div data-testid="single-version">
                  <p className="text-sm text-muted-foreground">Version</p>
                  <p className="text-2xl font-bold" data-testid="target-version">
                    {version.version}
                  </p>
                </div>
              )}

              {/* Version Details */}
              <div
                className="text-sm text-muted-foreground space-y-1"
                data-testid="version-details"
              >
                <p>
                  <span className="font-medium">Channel:</span>{' '}
                  <span className="capitalize">{version.channel}</span>
                </p>
                <p>
                  <span className="font-medium">File Size:</span> {version.filesize}
                </p>
              </div>
            </div>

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
                      Warning: Downgrading Server Version
                    </p>
                    <p className="text-sm text-destructive">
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
