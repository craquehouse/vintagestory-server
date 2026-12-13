/**
 * The whitelist on the Players page (Story 27.6, FR380, ADR-9 decisions 2 to 6).
 *
 * Lists each whitelisted player with "Online" and "Expired" where they apply. An Admin
 * adds a player by name, picking from players who have joined and are not listed or typing
 * any name, and removes one after confirming. Both need the game server running. For an
 * Admin each player's private note shows too (Story 30.3).
 */

import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Loader2, UserMinus, UserPlus } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SettingGroup } from '@/components/SettingGroup';
import { ConfirmDialog } from '@/features/settings/ConfirmDialog';
import {
  useAddToWhitelist,
  useKnownPlayers,
  useRemoveFromWhitelist,
  useWhitelist,
} from '@/hooks/use-players';
import { PlayerListFilter, activeFilter } from './PlayerListFilter';
import { NeedsRunningNote } from './players-notes';
import { PrivateNoteButton, PrivateNoteText } from './PrivateNoteParts';
import type { PrivateNotes } from './private-notes';

interface WhitelistSectionProps {
  /** An Admin key: the add form and the remove buttons are shown */
  canChange: boolean;
  /** Why nothing can be changed here; null for an Admin key and while the role loads */
  readOnlyNote?: string | null;
  /** The game server runs: the controls are enabled */
  running: boolean;
  /** The private notes, for an Admin key once they are read */
  notes?: PrivateNotes;
}

export function WhitelistSection({
  canChange,
  readOnlyNote,
  running,
  notes,
}: WhitelistSectionProps) {
  const whitelist = useWhitelist();
  const known = useKnownPlayers();
  const add = useAddToWhitelist();
  const remove = useRemoveFromWhitelist();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const ids = { input: useId(), suggestions: useId(), note: useId(), error: useId() };

  const entries = whitelist.data?.data?.entries ?? [];
  const filterText = activeFilter(filter, entries.length);
  const shownEntries = entries.filter((e) =>
    [e.name, notes?.byUid.get(e.uid)?.text ?? ''].some((text) =>
      text.toLowerCase().includes(filterText)
    )
  );
  const players = known.data?.data?.players ?? [];
  const onlineUids = new Set(players.filter((p) => p.online).map((p) => p.uid));
  const listedUids = new Set(entries.map((e) => e.uid));
  const suggestions = players.filter((p) => !listedUids.has(p.uid) && !p.whitelisted);
  const disabled = !running || add.isPending;
  const typed = name.trim();
  // The player being removed, until the list is read again
  const pendingName = remove.isPending ? remove.variables : undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!typed || disabled) return;
    setError(null);
    add.mutate(typed, {
      onSuccess: (response) => {
        const { name: added, changed } = response.data;
        toast.success(changed ? `${added} whitelisted` : `${added} was already whitelisted`);
        setName('');
      },
      onError: (failure) => setError(failure.message),
    });
  };

  const confirmRemove = () => {
    const target = removing;
    setRemoving(null);
    if (target === null) return;
    setRemoveError(null);
    remove.mutate(target, {
      onSuccess: (response) => {
        const { name: removed, changed } = response.data;
        toast.success(
          changed ? `${removed} removed from the whitelist` : `${removed} was not whitelisted`
        );
      },
      // Next to the list, where it stays until the next attempt (review L5)
      onError: (failure) => setRemoveError(`Could not remove ${target}: ${failure.message}`),
    });
  };

  return (
    <SettingGroup title="Whitelist" description="Players who may join while the whitelist applies">
      {readOnlyNote && (
        <p role="note" className="text-sm text-muted-foreground" data-testid="whitelist-read-only">
          {readOnlyNote}
        </p>
      )}
      {canChange && (
        <form
          className="space-y-2"
          onSubmit={submit}
          aria-describedby={running ? undefined : ids.note}
          data-testid="whitelist-add-form"
        >
          <label htmlFor={ids.input} className="text-sm font-medium">
            Player name
          </label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id={ids.input}
              list={ids.suggestions}
              autoComplete="off"
              maxLength={16}
              className="min-h-11 sm:max-w-xs"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
              disabled={disabled}
              aria-describedby={error ? ids.error : running ? undefined : ids.note}
              aria-invalid={error !== null}
              data-testid="whitelist-add-input"
            />
            <datalist id={ids.suggestions} data-testid="whitelist-suggestions">
              {suggestions.map((player) => (
                <option key={player.uid} value={player.name} />
              ))}
            </datalist>
            <Button
              type="submit"
              className="min-h-11"
              disabled={disabled || typed === ''}
              data-testid="whitelist-add"
            >
              {add.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {add.isPending ? 'Adding…' : 'Add'}
            </Button>
          </div>
          {error && (
            <p
              id={ids.error}
              role="alert"
              className="text-sm text-destructive"
              data-testid="whitelist-add-error"
            >
              {error}
            </p>
          )}
          {!running && <NeedsRunningNote id={ids.note} testId="whitelist-needs-running" />}
        </form>
      )}

      {removeError && (
        <p role="alert" className="text-sm text-destructive" data-testid="whitelist-remove-error">
          {removeError}
        </p>
      )}

      {whitelist.error && (
        // Review L1: a failed poll keeps the last list and says so once (not an alert, so
        // it is not announced again at every failed poll)
        <p className="text-sm text-destructive" data-testid="whitelist-error">
          Could not read the whitelist: {whitelist.error.message}
          {whitelist.data ? ' Showing the last list read.' : ''}
        </p>
      )}

      {whitelist.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !whitelist.data ? null : entries.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="whitelist-empty">
          No players are whitelisted.
        </p>
      ) : (
        <div className="space-y-2">
          <PlayerListFilter
            label={notes ? 'Filter whitelist by name or note' : 'Filter whitelisted players'}
            noun={['player', 'players']}
            total={entries.length}
            shown={shownEntries.length}
            value={filter}
            onChange={setFilter}
            testId="whitelist"
          />
          {shownEntries.length > 0 && (
            <ul className="divide-y rounded-md border" data-testid="whitelist-entries">
              {shownEntries.map((entry) => (
                <li
                  key={entry.uid}
                  className="flex min-h-11 flex-wrap items-center justify-between gap-2 px-3 py-2"
                  data-testid="whitelist-entry"
                >
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{entry.name}</span>
                    {onlineUids.has(entry.uid) && <Badge variant="secondary">Online</Badge>}
                    {entry.expired && (
                      <Badge variant="outline" className="border-warning/50 text-warning">
                        Expired
                      </Badge>
                    )}
                  </span>
                  {canChange && (
                    <span className="flex flex-wrap gap-2">
                      {notes && <PrivateNoteButton notes={notes} player={entry} />}
                      <Button
                        variant="outline"
                        size="sm"
                        className="min-h-11"
                        onClick={() => setRemoving(entry.name)}
                        disabled={!running || remove.isPending}
                        aria-label={
                          pendingName === entry.name
                            ? `Removing ${entry.name}…`
                            : `Remove ${entry.name} from the whitelist`
                        }
                        aria-describedby={running ? undefined : ids.note}
                        data-testid="whitelist-remove"
                      >
                        {pendingName === entry.name ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <UserMinus className="mr-2 h-4 w-4" aria-hidden="true" />
                        )}
                        {pendingName === entry.name ? 'Removing…' : 'Remove'}
                      </Button>
                    </span>
                  )}
                  <PrivateNoteText note={notes?.byUid.get(entry.uid)} className="basis-full" />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <ConfirmDialog
        open={removing !== null}
        title="Remove from the whitelist?"
        description={`${removing ?? ''} can no longer join while the whitelist applies.`}
        confirmLabel="Remove"
        cancelLabel="Cancel"
        onConfirm={confirmRemove}
        onCancel={() => setRemoving(null)}
        data-testid="whitelist-remove-confirm"
      />
    </SettingGroup>
  );
}
