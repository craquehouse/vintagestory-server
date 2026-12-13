/**
 * Bans on the Players page (Story 27.7, FR381, Epic 27 ADR-9 decision 3).
 *
 * Lists each ban's player, until date or "Permanent", and reason. An Admin bans a player
 * from a dialog (name, picked from players who have joined or typed; a reason; days, empty
 * for a permanent ban), which is itself the confirmation, and unbans after confirming.
 * Both need the game server running; a Monitor key sees the list only.
 */

import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Ban, Loader2, ShieldOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { SettingGroup } from '@/components/SettingGroup';
import { ConfirmDialog } from '@/features/settings/ConfirmDialog';
import { useBanPlayer, useBans, useKnownPlayers, useUnbanPlayer } from '@/hooks/use-players';
import type { BanEntry } from '@/api/types';
import { NEEDS_RUNNING_NOTE } from './players-notes';

/** The same limits as the API (Story 27.4). */
export const BAN_REASON_MAX = 200;
export const BAN_DAYS_MAX = 3650;

interface BansSectionProps {
  canChange: boolean;
  /** Why nothing can be changed here; null for an Admin key and while the role loads */
  readOnlyNote?: string | null;
  running: boolean;
}

/** "Permanent", or the end in the viewer's locale. */
export function banUntilLabel(ban: Pick<BanEntry, 'until'>): string {
  if (ban.until === null) return 'Permanent';
  return `Until ${new Date(ban.until).toLocaleString()}`;
}

export function BansSection({ canChange, readOnlyNote, running }: BansSectionProps) {
  const bans = useBans();
  const known = useKnownPlayers();
  const unban = useUnbanPlayer();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [unbanning, setUnbanning] = useState<string | null>(null);
  const [unbanError, setUnbanError] = useState<string | null>(null);
  const noteId = useId();

  const entries = bans.data?.data?.entries ?? [];

  const confirmUnban = () => {
    const target = unbanning;
    setUnbanning(null);
    if (target === null) return;
    setUnbanError(null);
    unban.mutate(target, {
      onSuccess: (response) => {
        const { name, changed } = response.data;
        toast.success(changed ? `${name} unbanned` : `${name} was not banned`);
      },
      // Next to the list, as a failed whitelist remove (Story 27.6 review L5)
      onError: (failure) => setUnbanError(`Could not unban ${target}: ${failure.message}`),
    });
  };

  return (
    <SettingGroup title="Bans" description="Players who may not join, whatever the whitelist says">
      {readOnlyNote && (
        <p role="note" className="text-sm text-muted-foreground" data-testid="bans-read-only">
          {readOnlyNote}
        </p>
      )}
      {canChange && (
        <div className="space-y-2">
          <Button
            className="min-h-11"
            onClick={() => setDialogOpen(true)}
            disabled={!running}
            aria-describedby={running ? undefined : noteId}
            data-testid="ban-open"
          >
            <Ban className="mr-2 h-4 w-4" aria-hidden="true" />
            Ban a player
          </Button>
          {!running && (
            <p
              id={noteId}
              className="text-sm text-muted-foreground"
              data-testid="bans-needs-running"
            >
              {NEEDS_RUNNING_NOTE}
            </p>
          )}
        </div>
      )}

      {unbanError && (
        <p role="alert" className="text-sm text-destructive" data-testid="ban-unban-error">
          {unbanError}
        </p>
      )}

      {bans.error && (
        // A failed poll keeps the last list (as the whitelist, Story 27.6 review L1)
        <p className="text-sm text-destructive" data-testid="bans-error">
          Could not read the bans: {bans.error.message}
          {bans.data ? ' Showing the last list read.' : ''}
        </p>
      )}

      {bans.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !bans.data ? null : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="bans-empty">
          No players are banned.
        </p>
      ) : (
        <ul className="divide-y rounded-md border" data-testid="ban-entries">
          {entries.map((ban) => (
            <li
              key={ban.uid}
              className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-3 py-2"
              data-testid="ban-entry"
            >
              <span className="min-w-0 space-y-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{ban.name}</span>
                  <span className="text-sm text-muted-foreground" data-testid="ban-until">
                    {banUntilLabel(ban)}
                  </span>
                  {ban.expired && (
                    <Badge variant="outline" className="border-warning/50 text-warning">
                      Expired
                    </Badge>
                  )}
                </span>
                {ban.reason && (
                  <span
                    className="block break-words text-sm text-muted-foreground"
                    data-testid="ban-reason"
                  >
                    {ban.reason}
                  </span>
                )}
              </span>
              {canChange && (
                <Button
                  variant="outline"
                  size="sm"
                  className="min-h-11"
                  onClick={() => setUnbanning(ban.name)}
                  disabled={!running || unban.isPending}
                  aria-label={`Unban ${ban.name}`}
                  aria-describedby={running ? undefined : noteId}
                  data-testid="ban-unban"
                >
                  <ShieldOff className="mr-2 h-4 w-4" aria-hidden="true" />
                  Unban
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {canChange && (
        <BanDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          suggestions={(known.data?.data?.players ?? [])
            .filter((p) => !p.banned)
            .map((p) => ({ uid: p.uid, name: p.name }))}
        />
      )}

      <ConfirmDialog
        open={unbanning !== null}
        title="Unban this player?"
        description={`${unbanning ?? ''} can join again, if the whitelist lets them.`}
        confirmLabel="Unban"
        cancelLabel="Cancel"
        onConfirm={confirmUnban}
        onCancel={() => setUnbanning(null)}
        data-testid="ban-unban-confirm"
      />
    </SettingGroup>
  );
}

interface BanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  suggestions: { uid: string; name: string }[];
}

function BanDialog({ open, onOpenChange, suggestions }: BanDialogProps) {
  const ban = useBanPlayer();
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ids = {
    name: useId(),
    reason: useId(),
    days: useId(),
    daysInvalid: useId(),
    list: useId(),
    error: useId(),
  };

  const typed = name.trim();
  // A text field of digits (review M1): a number field hands back '' for anything it
  // cannot parse ("3o"), which would read as "permanent"
  const daysText = days.trim();
  const dayCount = daysText === '' ? undefined : /^\d+$/.test(daysText) ? Number(daysText) : NaN;
  const daysValid =
    dayCount === undefined ||
    (Number.isInteger(dayCount) && dayCount >= 1 && dayCount <= BAN_DAYS_MAX);
  const permanent = dayCount === undefined;
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value);
    // Any edit clears the last error (review L2)
    setError(null);
  };

  const close = (next: boolean) => {
    if (!next && ban.isPending) return;
    if (!next) {
      setName('');
      setReason('');
      setDays('');
      setError(null);
    }
    onOpenChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!typed || !daysValid || ban.isPending) return;
    setError(null);
    const text = reason.trim();
    ban.mutate(
      {
        name: typed,
        ...(text ? { reason: text } : {}),
        ...(dayCount !== undefined ? { days: dayCount } : {}),
      },
      {
        onSuccess: (response) => {
          toast.success(`${response.data.name} banned`);
          close(false);
        },
        onError: (failure) => setError(failure.message),
      }
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent data-testid="ban-dialog">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Ban a player</DialogTitle>
            <DialogDescription>
              The game server keeps them out until the ban ends. A banned player who is online is
              disconnected.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1">
            <label htmlFor={ids.name} className="text-sm font-medium">
              Player name
            </label>
            <Input
              id={ids.name}
              list={ids.list}
              autoComplete="off"
              maxLength={16}
              className="min-h-11"
              value={name}
              onChange={(event) => edit(setName)(event.target.value)}
              aria-invalid={error !== null}
              aria-describedby={error ? ids.error : undefined}
              data-testid="ban-name"
            />
            <datalist id={ids.list} data-testid="ban-suggestions">
              {suggestions.map((player) => (
                <option key={player.uid} value={player.name} />
              ))}
            </datalist>
          </div>

          <div className="space-y-1">
            <label htmlFor={ids.reason} className="text-sm font-medium">
              Reason <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <Input
              id={ids.reason}
              maxLength={BAN_REASON_MAX}
              className="min-h-11"
              value={reason}
              onChange={(event) => edit(setReason)(event.target.value)}
              data-testid="ban-reason-input"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor={ids.days} className="text-sm font-medium">
              Days <span className="font-normal text-muted-foreground">(empty for permanent)</span>
            </label>
            <Input
              id={ids.days}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              className="min-h-11 max-w-xs"
              value={days}
              onChange={(event) => edit(setDays)(event.target.value)}
              aria-invalid={!daysValid}
              aria-describedby={daysValid ? undefined : ids.daysInvalid}
              data-testid="ban-days"
            />
            {!daysValid && (
              <p
                id={ids.daysInvalid}
                className="text-sm text-destructive"
                data-testid="ban-days-invalid"
              >
                A ban lasts 1 to {BAN_DAYS_MAX} days, or is permanent.
              </p>
            )}
          </div>

          {error && (
            <p
              id={ids.error}
              role="alert"
              className="text-sm text-destructive"
              data-testid="ban-error"
            >
              {error}
            </p>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => close(false)}
              disabled={ban.isPending}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="destructive"
              className="min-h-11"
              disabled={!typed || !daysValid || ban.isPending}
              data-testid="ban-confirm"
            >
              {ban.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              )}
              {ban.isPending
                ? 'Banning…'
                : typed
                  ? `Ban ${typed}${permanent ? ' permanently' : daysValid ? ` for ${dayCount} ${dayCount === 1 ? 'day' : 'days'}` : ''}`
                  : 'Ban'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
