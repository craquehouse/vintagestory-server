/**
 * QuickInstallButton - Quick action button for installing/updating server
 *
 * Story 13.5: Quick install button component for version page.
 *
 * Shows:
 * - "Install Latest Stable ({version})" when not installed: the latest stable Vintage Story
 * - "Update to {version}" when installed and the status names an update (`updateVersion`,
 *   Story 33.6): the installed build's newer release, "Update to Stratum
 *   1.22.7-stratum.4" for Stratum. The API decides it (Story 33.5, Epic 33 ADR-4 decision
 *   3, and Story 21.5's precedence rule for Vintage Story); the button installs that exact
 *   version with the installed build, never an alias.
 * - Nothing when installed without an update, or before a fresh install has a version
 *
 * While the server is active the API refuses an install, so a click opens a dialog that
 * asks to stop it first; its confirm button works once the server has stopped.
 */

import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { ServerActiveNotice } from '@/components/ServerActiveNotice';
import { useInstallServer } from '@/hooks/use-server-status';
import { isServerActive } from '@/lib/server-utils';
import { buildVersionLabel } from '@/lib/server-build';
import type { ServerBuild, VersionInfo, ServerState } from '@/api/types';

interface QuickInstallButtonProps {
  /** Vintage Story's versions: a fresh install offers the latest stable of them */
  versions: VersionInfo[];
  /** Currently installed version (null if not installed) */
  installedVersion: string | null;
  /** The installed build's newer release, from the server status (null: up to date) */
  updateVersion?: string | null;
  /** The installed build, which an update installs again (Vintage Story when unknown) */
  installedBuild?: ServerBuild | null;
  /** Whether versions are still loading */
  isLoadingVersions: boolean;
  /** Current server state (an active server has to be stopped first) */
  serverState?: ServerState;
  /** Additional CSS classes */
  className?: string;
}

/**
 * Quick install button for latest stable version.
 *
 * @example
 * <QuickInstallButton
 *   versions={versions}
 *   installedVersion={serverStatus?.version ?? null}
 *   isLoadingVersions={isLoadingVersions}
 *   serverState={serverState}
 * />
 */
export function QuickInstallButton({
  versions,
  installedVersion,
  updateVersion = null,
  installedBuild = null,
  isLoadingVersions,
  serverState,
  className,
}: QuickInstallButtonProps) {
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const installMutation = useInstallServer();

  const isInstalled = installedVersion !== null;
  const latestStable = versions.find((v) => v.channel === 'stable' && v.isLatest);
  const build: ServerBuild = isInstalled ? (installedBuild ?? 'vanilla') : 'vanilla';
  const targetVersion = isInstalled ? updateVersion : (latestStable?.version ?? null);

  // Installed: only the update the status names. Not installed: the latest stable, once loaded
  if (targetVersion === null || (!isInstalled && isLoadingVersions)) {
    return null;
  }

  const version: string = targetVersion;
  const isActive = isServerActive(serverState);
  const isInstalling = serverState === 'installing';
  const targetLabel = buildVersionLabel(build, version);
  const buttonText = isInstalled
    ? `Update to ${targetLabel}`
    : `Install Latest Stable (${version})`;

  function performInstall(): void {
    installMutation.mutate(
      {
        version,
        force: isInstalled,
        build,
      },
      {
        onSuccess: () => {
          toast.success(`Installing version ${targetLabel}`, {
            description: 'Server installation started.',
          });
        },
        onError: (error) => {
          toast.error('Installation failed', {
            description: error.message,
          });
        },
      }
    );
  }

  function handleClick(): void {
    if (isActive) {
      setShowConfirmDialog(true);
    } else {
      performInstall();
    }
  }

  function handleConfirm(): void {
    setShowConfirmDialog(false);
    performInstall();
  }

  return (
    <>
      <Button
        size="lg"
        onClick={handleClick}
        disabled={installMutation.isPending || isInstalling || showConfirmDialog}
        data-testid="quick-install-button"
        className={cn('mb-6', className)}
      >
        {installMutation.isPending ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            Installing...
          </>
        ) : (
          <>
            <Download className="mr-2 h-4 w-4" />
            {buttonText}
          </>
        )}
      </Button>

      {/* Opened while the server is active */}
      <AlertDialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
        <AlertDialogContent data-testid="quick-install-confirm-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{buttonText}</AlertDialogTitle>
            <AlertDialogDescription>
              {isActive
                ? 'The version can only be changed while the server is stopped.'
                : 'The server is stopped and the version can be changed.'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {serverState && (
            <ServerActiveNotice serverState={serverState} purpose="change the version" />
          )}
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="confirm-dialog-cancel">Cancel</AlertDialogCancel>
            <Button
              onClick={handleConfirm}
              disabled={isActive || isInstalling}
              data-testid="confirm-dialog-proceed"
            >
              {buttonText}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
