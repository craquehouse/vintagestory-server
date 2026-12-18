/**
 * The dialog that deletes a world (Story 31.4, Epic 31 ADR-7 decision 5, ADR-5 decisions 4
 * and 5).
 *
 * It lists what is removed, and Delete is enabled only once the world's name is typed
 * exactly, letter case included. The request sends the world's id as `confirm`.
 */

import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import type { World } from '@/api/types';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useDeleteWorld } from '@/hooks/use-worlds';

interface DeleteWorldDialogProps {
  world: World;
  onClose: () => void;
}

export function DeleteWorldDialog({ world, onClose }: DeleteWorldDialogProps) {
  const remove = useDeleteWorld();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const fieldId = useId();

  const confirmed = typed === world.name;
  const busy = remove.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!confirmed || busy) return;
    setError(null);
    remove.mutate(world.id, {
      onSuccess: () => {
        onClose();
        toast.success(`World "${world.name}" deleted`);
      },
      onError: (failure) => setError(failure.message),
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent data-testid="delete-world-dialog">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle className="px-6 leading-tight wrap-anywhere sm:pl-0">
              Delete {world.name}?
            </DialogTitle>
            <DialogDescription>This removes:</DialogDescription>
          </DialogHeader>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>
              its game data: the save, mods, mod settings, serverconfig.json, whitelist, bans and
              roles, logs and backups
            </li>
            <li>
              its manager state: the mod list, config history, pending game settings and player
              history
            </li>
          </ul>
          <p className="text-sm">
            Player notes stay: they are shared by every world. This cannot be undone.
          </p>

          <div className="space-y-1">
            <label htmlFor={fieldId} className="text-sm font-medium wrap-anywhere">
              Type {world.name} to confirm
            </label>
            <Input
              id={fieldId}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              className="min-h-11"
              autoComplete="off"
              spellCheck={false}
              data-testid="delete-world-confirm-name"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="text-sm wrap-anywhere text-destructive"
              data-testid="delete-world-error"
            >
              {error}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="destructive"
              className="min-h-11 aria-disabled:opacity-50"
              disabled={!confirmed}
              aria-disabled={busy}
              data-testid="delete-world-submit"
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {busy ? 'Deleting…' : 'Delete'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
