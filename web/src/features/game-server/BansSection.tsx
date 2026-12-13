/**
 * Bans on the Players page (Story 27.7, FR381, Epic 27 ADR-9 decision 3).
 *
 * Lists each ban's player, until date or "Permanent", reason and, for an Admin, private
 * note (Story 30.3). An Admin bans a player from a dialog (`BanDialog`), which is itself the
 * confirmation, and unbans after confirming. Both need the game server running; a Monitor
 * key sees the list only.
 */

import { useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Ban, Loader2, ShieldOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SettingGroup } from '@/components/SettingGroup';
import { ConfirmDialog } from '@/features/settings/ConfirmDialog';
import { useBans, useKnownPlayers, useUnbanPlayer } from '@/hooks/use-players';
import type { BanEntry } from '@/api/types';
import { BanDialog } from './BanDialog';
import { PlayerListFilter, activeFilter } from './PlayerListFilter';
import { NeedsRunningNote } from './players-notes';
import { PrivateNoteButton, PrivateNoteText } from './PrivateNoteParts';
import type { PrivateNotes } from './private-notes';

interface BansSectionProps {
  canChange: boolean;
  /** Why nothing can be changed here; null for an Admin key and while the role loads */
  readOnlyNote?: string | null;
  running: boolean;
  /** The private notes, for an Admin key once they are read */
  notes?: PrivateNotes;
}

/** "Permanent", or the end in the viewer's locale. */
export function banUntilLabel(ban: Pick<BanEntry, 'until'>): string {
  if (ban.until === null) return 'Permanent';
  return `Until ${new Date(ban.until).toLocaleString()}`;
}

export function BansSection({ canChange, readOnlyNote, running, notes }: BansSectionProps) {
  const bans = useBans();
  const known = useKnownPlayers();
  const unban = useUnbanPlayer();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [unbanning, setUnbanning] = useState<string | null>(null);
  const [unbanError, setUnbanError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const noteId = useId();
  const openButton = useRef<HTMLButtonElement>(null);

  const entries = bans.data?.data?.entries ?? [];
  const filterText = activeFilter(filter, entries.length);
  const shownEntries = entries.filter((ban) =>
    [ban.name, ban.reason ?? '', notes?.byUid.get(ban.uid)?.text ?? ''].some((text) =>
      text.toLowerCase().includes(filterText)
    )
  );
  // The player being unbanned, until the list is read again
  const pendingName = unban.isPending ? unban.variables : undefined;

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
            ref={openButton}
            className="min-h-11"
            onClick={() => setDialogOpen(true)}
            disabled={!running}
            aria-describedby={running ? undefined : noteId}
            data-testid="ban-open"
          >
            <Ban className="mr-2 h-4 w-4" aria-hidden="true" />
            Ban a player
          </Button>
          {!running && <NeedsRunningNote id={noteId} testId="bans-needs-running" />}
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
        <div className="space-y-2">
          <PlayerListFilter
            label={
              notes ? 'Filter bans by player, reason or note' : 'Filter bans by player or reason'
            }
            noun={['ban', 'bans']}
            total={entries.length}
            shown={shownEntries.length}
            value={filter}
            onChange={setFilter}
            testId="bans"
          />
          {shownEntries.length > 0 && (
            <ul className="divide-y rounded-md border" data-testid="ban-entries">
              {shownEntries.map((ban) => (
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
                    <span className="flex flex-wrap gap-2">
                      {notes && <PrivateNoteButton notes={notes} player={ban} />}
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-11"
                        onClick={() => setUnbanning(ban.name)}
                        disabled={!running || unban.isPending}
                        aria-label={
                          pendingName === ban.name ? `Unbanning ${ban.name}…` : `Unban ${ban.name}`
                        }
                        aria-describedby={running ? undefined : noteId}
                        data-testid="ban-unban"
                      >
                        {pendingName === ban.name ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <ShieldOff className="mr-2 h-4 w-4" aria-hidden="true" />
                        )}
                        {pendingName === ban.name ? 'Unbanning…' : 'Unban'}
                      </Button>
                    </span>
                  )}
                  <PrivateNoteText note={notes?.byUid.get(ban.uid)} className="basis-full" />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {canChange && (
        <BanDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          known={known.data?.data?.players ?? []}
          bans={entries}
          readBans={async () => (await bans.refetch()).data?.data?.entries ?? []}
          notes={notes?.byUid}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            openButton.current?.focus();
          }}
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
