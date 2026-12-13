/**
 * PendingRestartBanner - Banner shown when mod changes require a server restart.
 *
 * Features:
 * - Shows when pendingRestart is true from mods endpoint
 * - Displays restart indicator with "Restart Now" button (the button for Admin keys only)
 * - Asks first when players are online or their number is not known (useConfirmedRestart)
 * - Loading state during restart
 * - The result is reported by a toast from useRestartServer
 */

import { RefreshCw, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { ConfirmDialog } from '@/features/settings/ConfirmDialog';
import { useConfirmedRestart } from '@/hooks/use-confirmed-restart';
import { useModsPendingRestart } from '@/hooks/use-mods';
import { useServerStatus } from '@/hooks/use-server-status';

interface PendingRestartBannerProps {
  /** Callback after a successful restart */
  onRestart?: () => void;
  /** Additional CSS class names */
  className?: string;
}

/**
 * Banner indicating that mod changes require a server restart.
 *
 * The banner reads the pending restart state from the mods query and provides
 * a button to trigger a server restart.
 *
 * @example
 * <PendingRestartBanner onRestart={handleRestarted} />
 */
export function PendingRestartBanner({ onRestart, className }: PendingRestartBannerProps) {
  const pendingRestart = useModsPendingRestart();
  const { isAdmin } = useIsAdmin();
  // Shares the query the layout polls on every page
  const { data: statusResponse, isError: isStatusError } = useServerStatus();
  // The banner is mounted on every page: read the player count only while it is shown
  const { requestRestart, isRestarting, dialogProps } = useConfirmedRestart({
    enabled: isAdmin && pendingRestart,
    serverState: isStatusError ? undefined : statusResponse?.data?.state,
    onSuccess: onRestart,
  });

  if (!pendingRestart) {
    return null;
  }

  return (
    <div
      className={cn(
        'flex items-center gap-2 rounded-md bg-primary/20 px-3 py-1.5 text-sm',
        className
      )}
      role="status"
      data-testid="pending-restart-banner"
    >
      <RefreshCw
        className="h-4 w-4 shrink-0 text-primary"
        aria-hidden="true"
        data-testid="restart-icon"
      />
      <span className="text-primary">Restart required</span>
      {isAdmin && (
        <Button
          variant="ghost"
          size="sm"
          onClick={requestRestart}
          disabled={isRestarting}
          className="h-11 px-3 text-xs max-md:ml-auto md:h-6 md:px-2 font-medium text-primary hover:bg-background/60 hover:text-primary"
          data-testid="restart-button"
        >
          {isRestarting ? (
            <>
              <Loader2 className="mr-1 h-3 w-3 animate-spin" aria-hidden="true" />
              Restarting...
            </>
          ) : (
            'Restart Now'
          )}
        </Button>
      )}
      <ConfirmDialog {...dialogProps} />
    </div>
  );
}
