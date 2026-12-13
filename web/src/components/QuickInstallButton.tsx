/**
 * QuickInstallButton - Quick action button for installing/updating server
 *
 * Story 13.5: Quick install button component for version page.
 *
 * Shows:
 * - "Install Latest Stable ({version})" when not installed
 * - "Update to {version}" when installed with update available
 * - Hidden when the installed version is the latest stable or newer (Story 21.5: by
 *   version precedence, so an installed 1.22.0-rc.2 is not offered 1.21.9), or no
 *   versions are available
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
import { compareVersions } from '@/lib/version-compare';
import type { VersionInfo, ServerState } from '@/api/types';

interface QuickInstallButtonProps {
  /** List of available versions */
  versions: VersionInfo[];
  /** Currently installed version (null if not installed) */
  installedVersion: string | null;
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
  isLoadingVersions,
  serverState,
  className,
}: QuickInstallButtonProps) {
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const installMutation = useInstallServer();

  const latestStable = versions.find((v) => v.channel === 'stable' && v.isLatest);

  // Don't render if loading, no versions, no latest stable, or the installed version is
  // the latest stable or newer
  if (
    isLoadingVersions ||
    !latestStable ||
    (installedVersion !== null && compareVersions(latestStable.version, installedVersion) <= 0)
  ) {
    return null;
  }

  const targetVersion = latestStable.version;
  const isActive = isServerActive(serverState);
  const isInstalling = serverState === 'installing';
  const buttonText = installedVersion
    ? `Update to ${targetVersion}`
    : `Install Latest Stable (${targetVersion})`;

  function performInstall(): void {
    installMutation.mutate(
      {
        version: targetVersion,
        force: !!installedVersion,
      },
      {
        onSuccess: () => {
          toast.success(`Installing version ${targetVersion}`, {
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
