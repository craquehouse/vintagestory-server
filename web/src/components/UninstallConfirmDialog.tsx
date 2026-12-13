/**
 * UninstallConfirmDialog - Confirmation dialog for server uninstallation.
 *
 * Story 13.7: Provides a confirmation step before uninstalling the
 * VintageStory server, with appropriate warnings about running server
 * and reassurance about data preservation.
 *
 * Features:
 * - Shows preservation message (config, mods, worlds preserved)
 * - Asks to stop the server first, and cannot be confirmed, while the server is active
 * - Destructive action styling for Remove button
 * - Story 21.4: cannot be dismissed while the uninstall request runs; Cancel has the
 *   focus when it opens
 */

import { Info, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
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
import { isServerActive } from '@/lib/server-utils';
import type { ServerState } from '@/api/types';

/**
 * Props for the UninstallConfirmDialog component.
 */
export interface UninstallConfirmDialogProps {
  /** Current server state */
  serverState: ServerState;
  /** Dialog open state */
  open: boolean;
  /** Callback when dialog open state changes */
  onOpenChange: (open: boolean) => void;
  /** Callback when user confirms uninstall */
  onConfirm: () => void;
  /** Whether the uninstall operation is in progress */
  isPending?: boolean;
}

/**
 * Confirmation dialog for server uninstallation.
 *
 * Shows preservation message and server-running warning when applicable.
 *
 * @example
 * <UninstallConfirmDialog
 *   serverState={serverState}
 *   open={isOpen}
 *   onOpenChange={setIsOpen}
 *   onConfirm={handleUninstall}
 *   isPending={mutation.isPending}
 * />
 */
export function UninstallConfirmDialog({
  serverState,
  open,
  onOpenChange,
  onConfirm,
  isPending = false,
}: UninstallConfirmDialogProps) {
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // Story 21.4: Escape does not close the dialog while the uninstall runs
        if (!next && isPending) return;
        onOpenChange(next);
      }}
    >
      <AlertDialogContent data-testid="uninstall-confirm-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle data-testid="dialog-title">Remove Server Installation</AlertDialogTitle>
          <AlertDialogDescription>
            This will remove the VintageStory server binaries from the system.
          </AlertDialogDescription>
        </AlertDialogHeader>

        {/* Preservation note - always shown */}
        <div
          className="flex items-start gap-2 rounded-md bg-muted/50 border border-muted p-3"
          data-testid="preservation-message"
        >
          <Info className="h-5 w-5 text-muted-foreground flex-shrink-0 mt-0.5" />
          <p className="text-sm text-muted-foreground">
            Your configuration files, mods, and world saves will be preserved.
          </p>
        </div>

        <ServerActiveNotice serverState={serverState} purpose="remove it" />

        <AlertDialogFooter>
          {/* Radix's AlertDialogCancel, so the dialog focuses it when it opens; its click
              asks for a close through onOpenChange */}
          <AlertDialogCancel disabled={isPending} data-testid="cancel-button">
            Cancel
          </AlertDialogCancel>
          <Button
            variant="destructive"
            onClick={onConfirm}
            disabled={isPending || isServerActive(serverState)}
            className="gap-2"
            data-testid="confirm-button"
          >
            {isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
            {isPending ? 'Removing...' : 'Remove Server'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
