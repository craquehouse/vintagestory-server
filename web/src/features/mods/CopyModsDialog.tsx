/**
 * CopyModsDialog - compare the active world's mods with another world's (Story 32.6).
 *
 * Epic 32 ADR-5 decision 3: pick another world; the differences show grouped (added,
 * removed, other version, enabled or disabled), each with a checkbox, all checked; "Also
 * copy mod settings" unchecked. The checked ones are copied onto the active world.
 * MODS_CHANGED (either list changed since the comparison) says so and compares again. A
 * copy that stops part way shows what it made and where it stopped (ADR-4 decision 5).
 * Any role sees the comparison; only an Admin chooses and copies (ADR-5 decision 6).
 */

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useIsMutating } from '@tanstack/react-query';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Button } from '@/components/ui/button';
import { ApiError } from '@/api/errors';
import { useIsAdmin } from '@/api/hooks/use-auth-me';
import { COPY_MODS_MUTATION_KEY, useCopyModsFrom, useModComparison } from '@/hooks/use-mods';
import { useWorlds } from '@/hooks/use-worlds';
import type {
  ModCopyChangeKind,
  ModCopyResultData,
  ModCopySide,
  ModDifference,
  World,
} from '@/api/types';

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

/** A copied change, as the result lists it. */
const COPIED_TEXT: Record<ModCopyChangeKind, string> = {
  added: 'added',
  removed: 'removed',
  version: 'version changed',
  enabled: 'enabled or disabled',
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A group's checkbox: checks or clears the group, mixed when partly checked. */
function GroupCheckbox({
  id,
  label,
  checkedCount,
  total,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  checkedCount: number;
  total: number;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const isMixed = checkedCount > 0 && checkedCount < total;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = isMixed;
  }, [isMixed]);
  return (
    <input
      ref={ref}
      id={id}
      type="checkbox"
      className="mt-0.5 h-4 w-4 shrink-0"
      aria-label={label}
      checked={checkedCount === total}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
  );
}

/** What a copy did: all of it, or the change it stopped at (Epic 32 ADR-4 decision 5). */
function CopyResult({ result }: { result: ModCopyResultData }) {
  const { copied, failed, modConfigFiles, pendingRestart } = result;
  const madeList = copied.length > 0 && (
    <ul className="mt-1 space-y-1" data-testid="copy-mods-copied">
      {copied.map((change) => (
        <li key={`${change.slug}-${change.change}`} className="break-words">
          <span className="break-all font-mono text-xs">{change.slug}</span>{' '}
          {COPIED_TEXT[change.change]}
        </li>
      ))}
    </ul>
  );
  const restart = pendingRestart && (
    <p data-testid="copy-mods-restart">A server restart is required for changes to take effect.</p>
  );

  if (failed === null) {
    return (
      <div className="min-w-0 space-y-1 text-sm" role="status" data-testid="copy-mods-result">
        <p className="font-medium">
          {copied.length === 0
            ? 'Nothing was changed.'
            : `Copied ${plural(copied.length, 'change')}.`}
          {modConfigFiles > 0 && ` Copied ${plural(modConfigFiles, 'mod settings file')}.`}
        </p>
        {madeList}
        {restart}
      </div>
    );
  }
  return (
    <div
      className="min-w-0 space-y-1 rounded-md border border-destructive/50 p-3 text-sm"
      role="alert"
      data-testid="copy-mods-failed"
    >
      <p className="break-words font-medium text-destructive">
        {failed.slug === null
          ? `The mods were copied, but copying the mod settings failed: ${failed.message}`
          : `The copy stopped at ${failed.slug}: ${failed.message}`}
      </p>
      {failed.slug !== null && (
        <p>
          {copied.length === 0
            ? 'Nothing was changed before it, and nothing after it was done.'
            : `Made before it (${copied.length}); nothing after it was done:`}
        </p>
      )}
      {madeList}
      {restart}
    </div>
  );
}

/** What the MODS_CHANGED notice says, by what comparing again gave. */
function modsChangedText(comparison: { isFetching: boolean; isError: boolean }, none: boolean) {
  const changed = 'The mod lists changed since the comparison, so nothing was copied.';
  if (comparison.isFetching) return `${changed} Comparing again…`;
  if (comparison.isError) return `${changed} Comparing again failed.`;
  if (none) return `${changed} Compared again, the worlds no longer differ.`;
  return `${changed} They were compared again: check the changes and copy again.`;
}

function CopyModsContent({ isRestarted = false }: { isRestarted?: boolean }) {
  const ids = { world: useId(), modConfig: useId(), group: useId() };
  const { isAdmin } = useIsAdmin();
  const { data: worldsResponse } = useWorlds();
  const worlds = worldsResponse?.data;
  const active = worlds?.worlds?.find((w) => w.id === worlds.active);
  const others = worlds?.worlds?.filter((w) => w.id !== worlds.active) ?? [];

  const [from, setFrom] = useState<string | null>(null);
  const fromWorld = others.find((w) => w.id === from);
  const comparison = useModComparison(from);
  const differences = useMemo(() => comparison.data?.data.differences ?? [], [comparison.data]);
  const copy = useCopyModsFrom();

  // Every new answer checks every difference (ADR-5 decision 3), also after comparing again
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [checkedFor, setCheckedFor] = useState<unknown>(undefined);
  if (comparison.data !== checkedFor) {
    setCheckedFor(comparison.data);
    setChecked(new Set(differences.map((d) => d.slug)));
  }
  const [copyModConfig, setCopyModConfig] = useState(false);
  const [modsChanged, setModsChanged] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const pickWorld = (id: string) => {
    setFrom(id);
    setCopyModConfig(false);
    setModsChanged(false);
    setCopyError(null);
    copy.reset();
  };

  const setSlugs = (slugs: string[], isChecked: boolean) => {
    setChecked((current) => {
      const next = new Set(current);
      for (const slug of slugs) {
        if (isChecked) next.add(slug);
        else next.delete(slug);
      }
      return next;
    });
  };

  const chosen = differences.filter((d) => checked.has(d.slug)).map((d) => d.slug);
  // Nothing is chosen while a copy runs or a comparison is (re)loading: a new answer checks
  // every difference again, so a choice made meanwhile would be overwritten
  const canChoose = !copy.isPending && !comparison.isFetching;
  const hasModConfig = comparison.data?.data.hasModConfig ?? false;

  const submit = () => {
    const data = comparison.data?.data;
    if (!data || chosen.length === 0) return;
    setModsChanged(false);
    setCopyError(null);
    copy.mutate(
      {
        from: data.from,
        fingerprint: data.fingerprint,
        slugs: chosen,
        copyModConfig: copyModConfig && hasModConfig,
      },
      {
        onError: (error) => {
          if (error instanceof ApiError && error.code === 'MODS_CHANGED') {
            // The hook compares again as it settles; the new answer checks everything again
            setModsChanged(true);
          } else {
            setCopyError(error.message);
          }
        },
      }
    );
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="px-6 leading-tight sm:pl-0">
          {isAdmin ? 'Copy mods from another world' : 'Compare mods with another world'}
        </DialogTitle>
        <DialogDescription className="min-w-0 break-words">
          {isAdmin
            ? `Pick a world and the changes to make to the active world${active ? `, ${active.name}` : ''}, so its mods match.`
            : `How another world's mods differ from the active world's${active ? `, ${active.name}` : ''}.`}{' '}
          Mods are matched by mod ID.
        </DialogDescription>
      </DialogHeader>
      {isRestarted && (
        <p role="status" className="min-w-0 break-words text-sm" data-testid="copy-mods-restarted">
          Another world became active, so this started again. Any copy that was running has
          finished; the Installed tab shows the active world&apos;s mods.
        </p>
      )}

      <div className="min-w-0 space-y-1">
        <label htmlFor={ids.world} className="text-sm font-medium">
          World
        </label>
        <Select value={from ?? ''} onValueChange={pickWorld} disabled={copy.isPending}>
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

      {modsChanged && (
        <p role="alert" className="min-w-0 break-words text-sm" data-testid="copy-mods-changed">
          {modsChangedText(comparison, comparison.isSuccess && differences.length === 0)}
        </p>
      )}
      {copyError && (
        <p
          role="alert"
          className="min-w-0 break-words text-sm text-destructive"
          data-testid="copy-mods-copy-error"
        >
          {copyError}
        </p>
      )}
      {copy.data && <CopyResult result={copy.data.data} />}

      {from !== null && comparison.isFetching && (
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
          className="min-w-0 break-words text-sm text-destructive"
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
            const slugs = items.map((d) => d.slug);
            return (
              <section key={kind} className="min-w-0" data-testid={`copy-mods-group-${kind}`}>
                <div className="flex min-w-0 items-start gap-2">
                  {isAdmin && (
                    <GroupCheckbox
                      id={`${ids.group}-${kind}`}
                      disabled={!canChoose}
                      label={`All ${title.toLowerCase()}`}
                      checkedCount={slugs.filter((slug) => checked.has(slug)).length}
                      total={slugs.length}
                      onChange={(isChecked) => setSlugs(slugs, isChecked)}
                    />
                  )}
                  <div className="min-w-0">
                    <h3 className="font-medium">
                      {isAdmin ? (
                        // The title checks or clears the group too: a larger target
                        <label htmlFor={`${ids.group}-${kind}`} className="cursor-pointer">
                          {title} ({items.length})
                        </label>
                      ) : (
                        `${title} (${items.length})`
                      )}
                    </h3>
                    <p className="break-words text-muted-foreground">
                      {groupHint(kind, fromWorld?.name ?? 'the other world')}
                    </p>
                  </div>
                </div>
                <ul className={isAdmin ? 'mt-1 space-y-2 pl-6' : 'mt-1 space-y-2'}>
                  {items.map((difference) => (
                    <li key={difference.slug} data-testid={`mod-difference-${difference.slug}`}>
                      {isAdmin ? (
                        <label className="flex min-w-0 cursor-pointer items-start gap-2">
                          <input
                            type="checkbox"
                            className="mt-0.5 h-4 w-4 shrink-0"
                            aria-label={`${difference.name} (${difference.slug})`}
                            checked={checked.has(difference.slug)}
                            disabled={!canChoose}
                            onChange={(e) => setSlugs([difference.slug], e.target.checked)}
                          />
                          <DifferenceRow difference={difference} />
                        </label>
                      ) : (
                        <div className="flex min-w-0 items-start gap-2">
                          <DifferenceRow difference={difference} />
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {comparison.isSuccess && differences.length > 0 && !isAdmin && (
        <p className="text-sm text-muted-foreground" data-testid="copy-mods-monitor-note">
          Only an Admin can copy mods.
        </p>
      )}

      {comparison.isSuccess && differences.length > 0 && isAdmin && (
        <>
          <div className="min-w-0 space-y-1 text-sm">
            <label htmlFor={ids.modConfig} className="flex min-w-0 items-start gap-2">
              <input
                id={ids.modConfig}
                type="checkbox"
                className="mt-0.5 h-4 w-4 shrink-0"
                checked={copyModConfig && hasModConfig}
                disabled={!hasModConfig || !canChoose}
                onChange={(e) => setCopyModConfig(e.target.checked)}
                data-testid="copy-mods-config"
              />
              <span className="min-w-0 break-words">Also copy mod settings (ModConfig)</span>
            </label>
            <p className="break-words pl-6 text-muted-foreground">
              {hasModConfig
                ? "Overwrites the active world's settings files of the same name; deletes none."
                : `${fromWorld?.name ?? 'The other world'} has no mod settings.`}
            </p>
          </div>
          <DialogFooter>
            <Button
              onClick={submit}
              disabled={chosen.length === 0 || !canChoose}
              data-testid="copy-mods-submit"
            >
              {copy.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              Copy {plural(chosen.length, 'change')}
            </Button>
          </DialogFooter>
        </>
      )}
    </>
  );
}

export function CopyModsDialog({ open, onOpenChange }: CopyModsDialogProps) {
  // A comparison and a copy's result are about the active world: when another world becomes
  // active while the dialog is open, it starts again with no world picked and no result.
  // The first answer of the worlds list (unknown to known) is not a change. A copy that is
  // running is let finish first, so its answer is not dropped unseen; the dialog then says
  // why it started again.
  const { data: worldsResponse } = useWorlds();
  const activeId = worldsResponse?.data?.active ?? '';
  const isCopying = useIsMutating({ mutationKey: COPY_MODS_MUTATION_KEY }) > 0;
  const [shownFor, setShownFor] = useState(activeId);
  const [generation, setGeneration] = useState(0);
  // Each opening starts without the notice
  if (!open && generation !== 0) setGeneration(0);
  if (activeId !== shownFor && !isCopying) {
    setShownFor(activeId);
    if (shownFor !== '') setGeneration((g) => g + 1);
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="min-w-0" data-testid="copy-mods-dialog">
        {/* Mounted only while open, so each opening starts with no world picked */}
        {open && <CopyModsContent key={generation} isRestarted={generation > 0} />}
      </DialogContent>
    </Dialog>
  );
}
