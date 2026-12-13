/**
 * Empty Server State Component
 *
 * Shared empty state shown when the server is not installed or installing.
 * Used across Console, Settings, and Mods pages to provide consistent UX.
 */

import { Link } from 'react-router';
import { ServerOff, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface EmptyServerStateProps {
  /** Whether the server is currently installing */
  isInstalling: boolean;
  /** Context-specific message for not installed state */
  notInstalledMessage: string;
  /** Context-specific message for installing state */
  installingMessage: string;
  /** Optional data-testid for the container */
  testId?: string;
}

/**
 * Empty state component for pages that require an installed server.
 *
 * Shows either:
 * - Installation in progress with spinner and link to view progress
 * - Server not installed with link to installation page
 */
export function EmptyServerState({
  isInstalling,
  notInstalledMessage,
  installingMessage,
  testId,
}: EmptyServerStateProps): React.ReactElement {
  if (isInstalling) {
    return (
      <div
        className="flex flex-col items-center justify-center min-h-64 px-4 py-8 text-center"
        data-testid={testId}
      >
        <Loader2 className="h-12 w-12 text-muted-foreground mb-4 animate-spin" aria-hidden="true" />
        <p className="text-lg font-medium">Installation in Progress</p>
        <p className="text-muted-foreground mb-4">{installingMessage}</p>
        <Button asChild variant="outline">
          <Link to="/game-server/version">View Installation Progress</Link>
        </Button>
      </div>
    );
  }

  return (
    <div
      className="flex flex-col items-center justify-center min-h-64 px-4 py-8 text-center"
      data-testid={testId}
    >
      <ServerOff className="h-12 w-12 text-muted-foreground mb-4" aria-hidden="true" />
      <p className="text-lg font-medium">Server Not Installed</p>
      <p className="text-muted-foreground mb-4">{notInstalledMessage}</p>
      <Button asChild variant="default">
        <Link to="/game-server/version">Go to Installation</Link>
      </Button>
    </div>
  );
}
