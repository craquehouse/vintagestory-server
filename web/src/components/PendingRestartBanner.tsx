/**
 * PendingRestartBanner - Banner shown when mod changes require a server restart.
 *
 * Features:
 * - Shows when pendingRestart is true from mods endpoint
 * - Displays restart indicator with "Restart Now" button
 * - Loading state during restart
 * - Story 21.4: a failed restart shows one error toast
 */

import { RefreshCw, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useRestartServer } from '@/hooks/use-server-status';
import { useModsPendingRestart } from '@/hooks/use-mods';

interface PendingRestartBannerProps {
  /** Callback when restart is initiated */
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
 * <PendingRestartBanner onRestart={() => toast.success('Restarting server...')} />
 */
export function PendingRestartBanner({ onRestart, className }: PendingRestartBannerProps) {
  const pendingRestart = useModsPendingRestart();
  const { mutate: restart, isPending: isRestarting } = useRestartServer();

  const handleRestart = () => {
    restart(undefined, {
      onSuccess: () => {
        onRestart?.();
      },
      // Story 21.4: useRestartServer leaves reporting errors to its callers
      onError: (error) => {
        toast.error('Failed to restart server', { description: error.message });
      },
    });
  };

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
      <Button
        variant="ghost"
        size="sm"
        onClick={handleRestart}
        disabled={isRestarting}
        className="h-11 px-3 text-xs max-md:ml-auto md:h-6 md:px-2 font-medium text-primary hover:bg-primary/20 hover:text-primary"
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
    </div>
  );
}
