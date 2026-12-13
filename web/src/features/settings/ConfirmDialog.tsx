/**
 * A small confirmation dialog (Story 23.5): discard unsaved changes, or reload a file.
 */

import { useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** Where the focus goes once closed; Radix knows no trigger here, so by default nowhere */
  onCloseAutoFocus?: (event: Event) => void;
  'data-testid'?: string;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  onCloseAutoFocus,
  ...rest
}: ConfirmDialogProps) {
  // Radix closes the dialog (onOpenChange(false)) after the action too, so each callback
  // runs exactly once (Story 23.5 review L-5)
  const confirming = useRef(false);
  // The caller often clears what the text names as it closes the dialog; the closing
  // animation keeps the text the dialog was open with
  const [shown, setShown] = useState({ title, description });
  if (open && (shown.title !== title || shown.description !== description)) {
    setShown({ title, description });
  }
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (next) return;
        if (confirming.current) confirming.current = false;
        else onCancel();
      }}
    >
      <AlertDialogContent data-testid={rest['data-testid']} onCloseAutoFocus={onCloseAutoFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{shown.title}</AlertDialogTitle>
          <AlertDialogDescription>{shown.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          {/* A 44px touch target (Story 27.6 review L2) */}
          <AlertDialogCancel className="min-h-11">{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            className="min-h-11"
            onClick={() => {
              confirming.current = true;
              onConfirm();
            }}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
