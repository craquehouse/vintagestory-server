/**
 * The dialog that renames a world (Story 31.4, Epic 31 ADR-5 decision 1).
 *
 * Only the name the manager shows changes; the world's folders and its serverconfig.json
 * stay as they are. Another letter case of the same name is a rename too.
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
import { useUpdateWorld } from '@/hooks/use-worlds';
import { worldNameProblem } from './world-display';

interface RenameWorldDialogProps {
  world: World;
  worlds: World[];
  onClose: () => void;
}

export function RenameWorldDialog({ world, worlds, onClose }: RenameWorldDialogProps) {
  const update = useUpdateWorld();
  const [name, setName] = useState(world.name);
  const [error, setError] = useState<string | null>(null);
  const nameId = useId();
  const problemId = useId();

  const trimmed = name.trim();
  const unchanged = trimmed === world.name;
  const problem = unchanged ? null : worldNameProblem(name, worlds, world.id);
  const busy = update.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (unchanged || problem !== null || busy) return;
    setError(null);
    update.mutate(
      { id: world.id, change: { name: trimmed } },
      {
        onSuccess: () => {
          onClose();
          toast.success(`World renamed to "${trimmed}"`);
        },
        onError: (failure) => setError(failure.message),
      }
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent data-testid="rename-world-dialog">
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <DialogHeader>
            <DialogTitle className="px-6 leading-tight wrap-anywhere sm:pl-0">
              Rename {world.name}
            </DialogTitle>
            <DialogDescription>
              Only the name shown here changes; the world&apos;s folders and its serverconfig.json
              (WorldName, ServerName) stay as they are.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1">
            <label htmlFor={nameId} className="text-sm font-medium">
              Name
            </label>
            <Input
              id={nameId}
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="min-h-11"
              required
              autoComplete="off"
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? problemId : undefined}
              data-testid="rename-world-name"
            />
            {problem && (
              <p id={problemId} className="text-sm text-destructive">
                {problem}
              </p>
            )}
          </div>

          {error && (
            <p
              role="alert"
              className="text-sm wrap-anywhere text-destructive"
              data-testid="rename-world-error"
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
              className="min-h-11 aria-disabled:opacity-50"
              disabled={unchanged || problem !== null}
              aria-disabled={busy}
              data-testid="rename-world-save"
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {busy ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
