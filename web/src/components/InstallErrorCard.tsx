/**
 * Shown when a fresh installation failed (server state 'error'): the reason, and a way to
 * try again. A failed upgrade does not get here; the earlier version stays installed.
 */

import { Link } from 'react-router';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useInstallServer, useInstallStatus } from '@/hooks/use-server-status';
import { cn } from '@/lib/utils';

interface InstallErrorCardProps {
  /** On the Installation page: retry the same version (Admin only) instead of linking to the page */
  showRetry?: boolean;
  className?: string;
}

export function InstallErrorCard({ showRetry = false, className }: InstallErrorCardProps) {
  const { isAdmin } = useIsAdmin();
  const { data } = useInstallStatus(true, { poll: false });
  const { mutate: install, isPending } = useInstallServer();
  // The cache can still hold the last progress until the fetch answers
  const status = data?.data?.state === 'error' ? data.data : undefined;
  const version = status?.version;

  const handleRetry = (failedVersion: string) => {
    install(
      { version: failedVersion },
      {
        onError: (error) => {
          toast.error('Installation failed', { description: error.message });
        },
      }
    );
  };

  return (
    <Card
      className={cn('border-destructive', className)}
      role="alert"
      data-testid="install-error-card"
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-destructive">
          <AlertCircle className="size-5" aria-hidden="true" />
          {version ? `Installation of ${version} failed` : 'Installation failed'}
        </CardTitle>
        <CardDescription>
          {status?.error ?? status?.message ?? 'The server could not be installed.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!showRetry ? (
          <Button asChild>
            <Link to="/game-server/version">Go to Installation</Link>
          </Button>
        ) : !isAdmin ? null : version ? (
          <Button
            variant="outline"
            onClick={() => handleRetry(version)}
            disabled={isPending}
            data-testid="install-retry-button"
          >
            {isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Retry {version}
          </Button>
        ) : (
          <p className="text-sm text-muted-foreground">Choose a version below to try again.</p>
        )}
      </CardContent>
    </Card>
  );
}
