/**
 * The Players section of the Players page (Story 30.3, FR396, FR397, Epic 30 ADR-5
 * decisions 1 to 4).
 *
 * Everyone who has joined, with when they were last here, how long they played and whether
 * they are whitelisted or banned; a row opens to the recent sessions. An Admin also sees and
 * edits each player's private note, and finds every player with a note here, whatever the
 * game's lists say. Each source can fail on its own without hiding what the others gave.
 */

import { useId, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { PlayerHistoryEntry } from '@/api/types';
import { Badge } from '@/components/ui/badge';
import { ColumnSortControl } from '@/components/ColumnSortControl';
import { SettingGroup } from '@/components/SettingGroup';
import { useBans, useKnownPlayers, usePlayerHistory, useWhitelist } from '@/hooks/use-players';
import { formatDuration } from '@/lib/duration-utils';
import { relativeTime } from '@/lib/relative-time';
import { cn } from '@/lib/utils';
import { PlayerListFilter, activeFilter } from './PlayerListFilter';
import { PrivateNoteButton, PrivateNoteText } from './PrivateNoteParts';
import {
  DEFAULT_PLAYER_SORT,
  PLAYER_SORT_COLUMNS,
  PLAYER_SORT_START,
  buildPlayerRows,
  sortPlayerRows,
  type PlayerRow,
} from './player-rows';
import type { PrivateNotes } from './private-notes';

interface PlayersSectionProps {
  /** The private notes, for an Admin key once they are read */
  notes?: PrivateNotes;
  /** Why the notes could not be read, for an Admin key */
  notesError?: Error | null;
}

/** What is known about the recorded history, for rows without any. */
type HistoryState = 'read' | 'loading' | 'failed';

export function PlayersSection({ notes, notesError }: PlayersSectionProps) {
  const known = useKnownPlayers();
  const history = usePlayerHistory();
  const whitelist = useWhitelist();
  const bans = useBans();
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState(DEFAULT_PLAYER_SORT);
  const [openRows, setOpenRows] = useState<ReadonlySet<string>>(new Set());

  const recorded = history.data?.data;
  const historyState: HistoryState = recorded ? 'read' : history.isError ? 'failed' : 'loading';
  // The time of the last read, so that ages grow with each poll that changes nothing else
  const now = Math.max(known.dataUpdatedAt, history.dataUpdatedAt);

  const rows = buildPlayerRows({
    known: known.data?.data?.players,
    history: recorded?.players,
    historyOutdated: history.isError,
    whitelist: whitelist.data?.data?.entries,
    bans: bans.data?.data?.entries,
    notes: notes && [...notes.byUid.values()],
  });
  const filterText = activeFilter(filter, rows.length);
  const shown = sortPlayerRows(
    rows.filter((row) =>
      [row.name, row.note?.text ?? ''].some((text) => text.toLowerCase().includes(filterText))
    ),
    sort
  );
  const loading = known.isLoading || history.isLoading;

  const toggle = (key: string) =>
    setOpenRows((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  return (
    <SettingGroup
      title="Players"
      description="Everyone who has joined, when they were last here and how long they played"
    >
      {known.error && (
        // As the whitelist: a failed poll keeps the last list, and is not an alert
        <p className="text-sm text-destructive" data-testid="players-error">
          Could not read the players who have joined: {known.error.message}
          {known.data ? ' Showing the last list read.' : ''}
        </p>
      )}
      {history.error && (
        <p className="text-sm text-destructive" data-testid="players-history-error">
          Could not read the recorded sessions: {history.error.message}
          {history.data ? ' Showing the last ones read.' : ''}
        </p>
      )}
      {notesError && (
        <p className="text-sm text-destructive" data-testid="players-notes-error">
          Could not read the private notes: {notesError.message}
          {notes ? ' Showing the last ones read.' : ''}
        </p>
      )}

      {recorded && (
        <p className="text-sm text-muted-foreground" data-testid="players-recording-since">
          {recorded.recordingSince ? (
            <>
              Time played is recorded since <LocalTime iso={recorded.recordingSince} />; nothing
              earlier is counted.
            </>
          ) : (
            'No time played is recorded yet. It counts from the next time a player joins.'
          )}
        </p>
      )}

      {rows.length === 0 ? (
        loading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          !known.error && (
            <p className="text-sm text-muted-foreground" data-testid="players-empty">
              No player has joined yet.
            </p>
          )
        )
      ) : (
        <div className="space-y-2">
          <PlayerListFilter
            label={notes ? 'Filter players by name or note' : 'Filter players by name'}
            noun={['player', 'players']}
            total={rows.length}
            shown={shown.length}
            value={filter}
            onChange={setFilter}
            testId="players"
          />
          {rows.length > 1 && (
            <ColumnSortControl
              columns={PLAYER_SORT_COLUMNS}
              column={sort.column}
              direction={sort.direction}
              onColumnChange={(column) => setSort({ column, direction: PLAYER_SORT_START[column] })}
              onDirectionChange={(direction) => setSort({ ...sort, direction })}
              controlClassName="min-h-11"
              testId="players-sort"
            />
          )}
          {shown.length > 0 && (
            <ul className="divide-y rounded-md border" data-testid="player-entries">
              {shown.map((row) => (
                <PlayerItem
                  key={row.key}
                  row={row}
                  open={openRows.has(row.key)}
                  onToggle={() => toggle(row.key)}
                  historyState={historyState}
                  now={now}
                  notes={notes}
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </SettingGroup>
  );
}

/** A recorded time in the viewer's local time. */
function LocalTime({ iso }: { iso: string }) {
  return <time dateTime={iso}>{new Date(iso).toLocaleString()}</time>;
}

/** "3 days ago", with the local time on hover; the opened row shows it as text. */
function Age({ iso, now }: { iso: string; now: number }) {
  return (
    <time dateTime={iso} title={new Date(iso).toLocaleString()}>
      {/* This clock can be behind the manager's; nobody was last seen in the future */}
      {relativeTime(iso, Math.max(now, Date.parse(iso)))}
    </time>
  );
}

/** "3h 25m": whole minutes from one minute on. */
function playedLabel(seconds: number): string {
  return formatDuration(seconds < 60 ? seconds : Math.floor(seconds / 60) * 60);
}

/** The length of a session, so far when it is open. */
function sessionSeconds({ joinedAt, leftAt }: PlayerHistoryEntry['sessions'][number], now: number) {
  const end = leftAt === null ? now : Date.parse(leftAt);
  return Math.max(0, Math.floor((end - Date.parse(joinedAt)) / 1000));
}

interface PlayerItemProps {
  row: PlayerRow;
  open: boolean;
  onToggle: () => void;
  historyState: HistoryState;
  now: number;
  notes?: PrivateNotes;
}

function PlayerItem({ row, open, onToggle, historyState, now, notes }: PlayerItemProps) {
  const detailsId = useId();
  const { history } = row;
  return (
    <li className="space-y-2 px-3 py-2" data-testid="player-entry">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="flex min-h-11 min-w-0 grow basis-60 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={onToggle}
          data-testid="player-toggle"
        >
          <ChevronRight
            className={cn('h-4 w-4 shrink-0 transition-transform', open && 'rotate-90')}
            aria-hidden="true"
          />
          <span className="min-w-0 space-y-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium wrap-anywhere">{row.name}</span>
              {row.online && <Badge variant="secondary">Online</Badge>}
              {row.whitelisted && <Badge variant="outline">Whitelisted</Badge>}
              {row.banned && (
                <Badge variant="outline" className="border-destructive/50 text-destructive">
                  Banned
                </Badge>
              )}
            </span>
            <span className="block text-sm text-muted-foreground">
              <span data-testid="player-last-seen">
                <LastSeen row={row} now={now} />
              </span>
              {' · '}
              <span data-testid="player-time-played">
                {history ? (
                  <span title={formatDuration(history.totalSeconds, { verbose: true })}>
                    Played {playedLabel(history.totalSeconds)}
                  </span>
                ) : historyState === 'read' ? (
                  'Time played not recorded yet'
                ) : historyState === 'loading' ? (
                  'Time played is loading…'
                ) : (
                  'Time played not available'
                )}
              </span>
            </span>
          </span>
        </button>
        {notes && row.uid !== null && (
          <PrivateNoteButton notes={notes} player={{ uid: row.uid, name: row.name }} />
        )}
      </div>
      <PrivateNoteText note={row.note} className="ml-6" />
      {/* Always rendered, so aria-controls always names an element */}
      <div id={detailsId} hidden={!open} className="ml-6 text-sm" data-testid="player-details">
        {open && (
          <PlayerDetails
            row={row}
            historyState={historyState}
            now={now}
            canNote={notes !== undefined}
          />
        )}
      </div>
    </li>
  );
}

function LastSeen({ row, now }: { row: PlayerRow; now: number }) {
  const { online, history, lastJoined } = row;
  if (online) {
    return history?.onlineSince ? (
      <>
        Joined <Age iso={history.onlineSince} now={now} />
      </>
    ) : (
      'Online now'
    );
  }
  if (history) {
    return (
      <>
        Last seen <Age iso={history.lastSeen} now={now} />
      </>
    );
  }
  // The game's own date, as it wrote it: it has no time zone, so it is not converted
  if (lastJoined) return <>Last joined {lastJoined}, server time</>;
  return <>Last seen not known</>;
}

function PlayerDetails({
  row,
  historyState,
  now,
  canNote,
}: {
  row: PlayerRow;
  historyState: HistoryState;
  now: number;
  canNote: boolean;
}) {
  const { history, lastJoined } = row;
  return (
    <div className="space-y-3 pb-1">
      {history ? (
        <>
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]">
            <dt className="text-muted-foreground">First seen</dt>
            <dd>
              <LocalTime iso={history.firstSeen} />
            </dd>
            <dt className="text-muted-foreground">Last seen</dt>
            <dd>{row.online ? 'Online now' : <LocalTime iso={history.lastSeen} />}</dd>
            <dt className="text-muted-foreground">Time played</dt>
            <dd>
              {formatDuration(history.totalSeconds, { verbose: true })} in {history.sessionCount}{' '}
              {history.sessionCount === 1 ? 'session' : 'sessions'}
            </dd>
          </dl>
          <div className="space-y-1">
            <p className="font-medium">Recent sessions</p>
            {history.sessions.length > 0 && (
              <ul className="space-y-1" data-testid="player-sessions">
                {history.sessions.map((session) => (
                  <li key={session.joinedAt} data-testid="player-session">
                    <LocalTime iso={session.joinedAt} />
                    {' · '}
                    {formatDuration(sessionSeconds(session, now))}
                    {session.leftAt === null && ' so far'}
                  </li>
                ))}
              </ul>
            )}
            {history.sessions.length < history.sessionCount && (
              <p className="text-muted-foreground" data-testid="player-sessions-older">
                {history.sessions.length > 0
                  ? `The newest ${history.sessions.length} of ${history.sessionCount}. `
                  : ''}
                Single sessions are kept for one year, totals for good.
              </p>
            )}
          </div>
        </>
      ) : (
        <p className="text-muted-foreground" data-testid="player-no-sessions">
          {historyState === 'read'
            ? 'No session of this player is recorded yet.'
            : historyState === 'loading'
              ? 'The recorded sessions are loading…'
              : 'The recorded sessions could not be read.'}
        </p>
      )}
      {lastJoined && history && (
        <p className="text-muted-foreground" data-testid="player-game-date">
          The game&apos;s own last join date: {lastJoined}, server time.
        </p>
      )}
      {row.uid === null && (
        <p className="text-muted-foreground" data-testid="player-no-uid">
          The game has not listed this player yet, so their player ID is not known.
          {canNote && ' A private note can be added once it is.'}
        </p>
      )}
    </div>
  );
}
