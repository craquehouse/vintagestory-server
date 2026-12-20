/**
 * Why the last installation failed, and a way to try again.
 *
 * - `InstallErrorCard`: a fresh installation failed (server state 'error').
 * - `UpdateErrorCard`: an installation over an installed server failed. The server state says
 *   nothing about it, because the earlier version stays installed.
 */

import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ServerActiveNotice } from '@/components/ServerActiveNotice';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useInstallServer, useInstallStatus } from '@/hooks/use-server-status';
import { buildOfVersion } from '@/lib/server-build';
import { isServerActive } from '@/lib/server-utils';
import { cn } from '@/lib/utils';
import type { InstallStatus, ServerBuild, ServerState } from '@/api/types';

interface InstallErrorCardProps {
  /** On the Installation page: retry the same version (Admin only) instead of linking to the page */
  showRetry?: boolean;
  className?: string;
}

export function InstallErrorCard({ showRetry = false, className }: InstallErrorCardProps) {
  const { isAdmin } = useIsAdmin();
  const { data } = useInstallStatus(true, { poll: false });
  // The cache can still hold the last progress until the fetch answers
  const status = data?.data?.state === 'error' ? data.data : undefined;

  return (
    <ErrorCard status={status} className={className}>
      {!showRetry ? (
        <CardContent>
          <Button asChild>
            <Link to="/game-server/version">Go to Installation</Link>
          </Button>
        </CardContent>
      ) : isAdmin ? (
        <CardContent>
          <RetryButton version={status?.version} force={false} />
        </CardContent>
      ) : null}
    </ErrorCard>
  );
}

interface UpdateErrorCardProps {
  /** The installed server as shown: the version, or for Stratum its label (Story 33.6) */
  installedVersion: string | null;
  installedBuild?: ServerBuild | null;
  serverState: ServerState;
  className?: string;
}

/**
 * Renders nothing unless the last installation failed. Mount it again (a new `key`) when the
 * installed version changes, so it asks again.
 */
export function UpdateErrorCard({
  installedVersion,
  installedBuild = null,
  serverState,
  className,
}: UpdateErrorCardProps) {
  const { isAdmin } = useIsAdmin();
  const { data, isFetchedAfterMount } = useInstallStatus(true, { poll: false });
  // The cache can still hold the failure that a later installation has made good
  if (!isFetchedAfterMount || data?.data?.state !== 'error') return null;

  return (
    <ErrorCard status={data.data} className={className}>
      <CardContent className="space-y-4">
        <p className="text-sm" data-testid="update-error-still-installed">
          {!installedVersion
            ? 'The earlier version is still installed.'
            : installedBuild === 'stratum'
              ? `${installedVersion} is still installed.`
              : `Version ${installedVersion} is still installed.`}
        </p>
        {isAdmin && (
          <RetryButton version={data.data.version} force disabled={isServerActive(serverState)} />
        )}
        {isAdmin && <ServerActiveNotice serverState={serverState} purpose="try again" />}
      </CardContent>
    </ErrorCard>
  );
}

interface ErrorCardProps {
  status: InstallStatus | undefined;
  className?: string;
  children: ReactNode;
}

function ErrorCard({ status, className, children }: ErrorCardProps) {
  return (
    <Card
      className={cn('border-destructive', className)}
      role="alert"
      data-testid="install-error-card"
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-destructive">
          <AlertCircle className="size-5" aria-hidden="true" />
          {status?.version ? `Installation of ${status.version} failed` : 'Installation failed'}
        </CardTitle>
        <CardDescription>
          {status?.error || status?.message || 'The server could not be installed.'}
        </CardDescription>
      </CardHeader>
      {children}
    </Card>
  );
}

interface RetryButtonProps {
  version: string | null | undefined;
  /** Whether to install over the installed server */
  force: boolean;
  disabled?: boolean;
}

/** Installs the version that failed again. Admin only: the caller checks the role. */
function RetryButton({ version, force, disabled = false }: RetryButtonProps) {
  const { mutate: install, isPending } = useInstallServer();

  if (!version) {
    return <p className="text-sm text-muted-foreground">Choose a version below to try again.</p>;
  }

  const handleRetry = () => {
    install(
      { version, force, build: buildOfVersion(version) },
      {
        onError: (error) => {
          toast.error('Installation failed', { description: error.message });
        },
      }
    );
  };

  return (
    <Button
      variant="outline"
      onClick={handleRetry}
      disabled={isPending || disabled}
      data-testid="install-retry-button"
    >
      {isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
      Retry {version}
    </Button>
  );
}
