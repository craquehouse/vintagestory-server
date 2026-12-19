/**
 * CopyModsDialog - compare the active world's mods with another world's (Story 32.6).
 *
 * Epic 32 ADR-5 decision 3: pick another world; the differences show grouped (added,
 * removed, other version, enabled or disabled). Any role sees the comparison (ADR-5
 * decision 6).
 */

import { useId, useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { useModComparison } from '@/hooks/use-mods';
import { useWorlds } from '@/hooks/use-worlds';
import type { ModCopyChangeKind, ModCopySide, ModDifference, World } from '@/api/types';

interface CopyModsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The groups, in the order ADR-5 decision 3 names them. */
const GROUPS: { kind: ModCopyChangeKind; title: string }[] = [
  { kind: 'added', title: 'Added' },
  { kind: 'removed', title: 'Removed' },
  { kind: 'version', title: 'Other version' },
  { kind: 'enabled', title: 'Enabled or disabled' },
];

/** What a group means, with the other world's name. */
function groupHint(kind: ModCopyChangeKind, from: string): string {
  switch (kind) {
    case 'added':
      return `Only in ${from}`;
    case 'removed':
      return 'Only in the active world';
    case 'version':
      return `Another version in ${from}`;
    case 'enabled':
      return `The same version, enabled in one world and disabled in the other`;
  }
}

/** One side of a difference, as the row shows it. */
function sideText(kind: ModCopyChangeKind, side: ModCopySide | null): string {
  if (side === null) return 'not installed';
  if (kind === 'enabled') return side.enabled ? 'enabled' : 'disabled';
  return side.enabled ? side.version : `${side.version} (disabled)`;
}

/** Why a world cannot be compared, or null when it can. */
function unavailableReason(world: World): string | null {
  if (world.state === 'creating') return 'being created';
  if (world.state === 'failed') return 'failed';
  return null;
}

function DifferenceRow({ difference }: { difference: ModDifference }) {
  const { change, activeMod, fromMod } = difference;
  return (
    <div className="min-w-0 flex-1">
      <div className="min-w-0 break-words font-medium">
        {difference.name}{' '}
        <span className="break-all font-mono text-xs font-normal text-muted-foreground">
          {difference.slug}
        </span>
      </div>
      <div className="break-words text-muted-foreground" data-testid="mod-difference-sides">
        {sideText(change, activeMod)} → {sideText(change, fromMod)}
      </div>
    </div>
  );
}

function CopyModsContent() {
  const ids = { world: useId() };
  const { isAdmin } = useIsAdmin();
  const { data: worldsResponse } = useWorlds();
  const worlds = worldsResponse?.data;
  const active = worlds?.worlds.find((w) => w.id === worlds.active);
  const others = worlds?.worlds.filter((w) => w.id !== worlds.active) ?? [];

  const [from, setFrom] = useState<string | null>(null);
  const fromWorld = others.find((w) => w.id === from);
  const comparison = useModComparison(from);
  const differences = comparison.data?.data.differences ?? [];

  return (
    <>
      <DialogHeader>
        <DialogTitle className="px-6 leading-tight sm:pl-0">
          {isAdmin ? 'Copy mods from another world' : 'Compare mods with another world'}
        </DialogTitle>
        <DialogDescription>
          {isAdmin
            ? `Pick a world and the changes to make to the active world${active ? `, ${active.name}` : ''}, so its mods match.`
            : `How another world's mods differ from the active world's${active ? `, ${active.name}` : ''}.`}{' '}
          Mods are matched by mod ID.
        </DialogDescription>
      </DialogHeader>

      <div className="min-w-0 space-y-1">
        <label htmlFor={ids.world} className="text-sm font-medium">
          World
        </label>
        <Select value={from ?? ''} onValueChange={setFrom}>
          <SelectTrigger id={ids.world} className="min-h-11 w-full" data-testid="copy-mods-world">
            <SelectValue placeholder="Pick a world" />
          </SelectTrigger>
          <SelectContent>
            {others.map((world) => {
              const reason = unavailableReason(world);
              return (
                <SelectItem
                  key={world.id}
                  value={world.id}
                  disabled={reason !== null}
                  data-testid={`copy-mods-world-${world.id}`}
                >
                  {world.name}
                  {reason ? ` (${reason})` : ''}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </div>

      {from !== null && comparison.isLoading && (
        <p
          className="flex items-center text-sm text-muted-foreground"
          data-testid="copy-mods-loading"
        >
          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
          Comparing…
        </p>
      )}

      {comparison.isError && (
        <p
          role="alert"
          className="break-words text-sm text-destructive"
          data-testid="copy-mods-error"
        >
          {comparison.error.message}
        </p>
      )}

      {comparison.isSuccess && differences.length === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="copy-mods-none">
          No differences: both worlds have the same mods.
        </p>
      )}

      {comparison.isSuccess && differences.length > 0 && (
        <div
          className="max-h-[50vh] min-w-0 space-y-4 overflow-y-auto text-sm"
          data-testid="copy-mods-differences"
        >
          {GROUPS.map(({ kind, title }) => {
            const items = differences.filter((d) => d.change === kind);
            if (items.length === 0) return null;
            return (
              <section key={kind} className="min-w-0" data-testid={`copy-mods-group-${kind}`}>
                <h3 className="font-medium">
                  {title} ({items.length})
                </h3>
                <p className="break-words text-muted-foreground">
                  {groupHint(kind, fromWorld?.name ?? 'the other world')}
                </p>
                <ul className="mt-1 space-y-2">
                  {items.map((difference) => (
                    <li
                      key={difference.slug}
                      className="flex min-w-0 items-start gap-2"
                      data-testid={`mod-difference-${difference.slug}`}
                    >
                      <DifferenceRow difference={difference} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

export function CopyModsDialog({ open, onOpenChange }: CopyModsDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="min-w-0" data-testid="copy-mods-dialog">
        {/* Mounted only while open, so each opening starts with no world picked */}
        {open && <CopyModsContent />}
      </DialogContent>
    </Dialog>
  );
}
