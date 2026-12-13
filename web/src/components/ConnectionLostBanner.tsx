/**
 * ConnectionLostBanner - Warning above a view whose last poll failed.
 *
 * For a view that still has data from an earlier answer: the view stays mounted with that
 * data (the console keeps its scrollback, a settings field its typed text), and this says
 * the data may be out of date. Polling goes on; Retry asks again at once.
 */

import { WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface ConnectionLostBannerProps {
  /** The failed request's error; its message is shown as the detail */
  error: Error;
  /** Ask again now */
  onRetry: () => void;
  /** Additional CSS class names */
  className?: string;
}

/**
 * @example
 * const { data, error, refetch } = useServerStatus();
 * {error && data && <ConnectionLostBanner error={error} onRetry={() => void refetch()} />}
 */
export function ConnectionLostBanner({ error, onRetry, className }: ConnectionLostBannerProps) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm',
        className
      )}
      role="alert"
      data-testid="connection-lost-banner"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">Connection lost — retrying...</p>
        <p className="text-muted-foreground wrap-anywhere">
          Showing the last data received. {error.message}
        </p>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="max-lg:h-11"
        onClick={onRetry}
        data-testid="connection-lost-retry"
      >
        Retry
      </Button>
    </div>
  );
}
