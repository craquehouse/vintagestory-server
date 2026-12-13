/**
 * The rows of the Players section (Story 30.3, Epic 30 ADR-5 decisions 1 to 3): the players
 * the game knows, joined by UID with what the manager recorded and with the private notes.
 */

import type {
  BanEntry,
  KnownPlayer,
  PlayerHistoryEntry,
  PlayerNote,
  WhitelistEntry,
} from '@/api/types';
import type { SortColumnLabels, SortDirection } from '@/components/ColumnSortControl';

export interface PlayerRow {
  key: string;
  /** Null for recorded sessions the game has not given a UID yet; never guessed */
  uid: string | null;
  name: string;
  online: boolean;
  /** The recorded sessions; undefined when nothing is recorded for this player */
  history?: PlayerHistoryEntry;
  /** The game's last join date as the game wrote it; undefined when the game lists none */
  lastJoined?: string;
  /** The player's place in the game's list, which is newest join first */
  joinedRank: number;
  whitelisted: boolean;
  banned: boolean;
  note?: PlayerNote;
}

interface PlayerSources {
  known?: KnownPlayer[];
  history?: PlayerHistoryEntry[];
  /** Read before its last, failed read: the game's list then knows better who is online */
  historyOutdated?: boolean;
  whitelist?: WhitelistEntry[];
  bans?: BanEntry[];
  /** Admin only */
  notes?: PlayerNote[];
}

function activeUids(entries: { uid: string; expired: boolean }[] = []): Set<string> {
  return new Set(entries.filter((e) => !e.expired).map((e) => e.uid));
}

/** One row per player in any of the lists of joined players, history and notes. */
export function buildPlayerRows({
  known = [],
  history = [],
  historyOutdated = false,
  whitelist,
  bans,
  notes = [],
}: PlayerSources): PlayerRow[] {
  // The game's list says it of the players in it; these say it of the others
  const whitelisted = activeUids(whitelist);
  const banned = activeUids(bans);
  const rows = new Map<string, PlayerRow>();

  known.forEach((player, index) => {
    rows.set(player.uid, {
      key: player.uid,
      uid: player.uid,
      name: player.name,
      online: player.online,
      lastJoined: player.lastJoined,
      joinedRank: index,
      whitelisted: player.whitelisted,
      banned: player.banned,
    });
  });

  const others = (uid: string, name: string): PlayerRow => ({
    key: uid,
    uid,
    name,
    online: false,
    joinedRank: Infinity,
    whitelisted: whitelisted.has(uid),
    banned: banned.has(uid),
  });

  for (const entry of history) {
    if (entry.uid === null) {
      const key = `name:${entry.name}`;
      rows.set(key, {
        ...others(key, entry.name),
        uid: null,
        online: entry.online,
        history: entry,
      });
      continue;
    }
    const row = rows.get(entry.uid);
    rows.set(entry.uid, {
      ...(row ?? others(entry.uid, entry.name)),
      online: row && historyOutdated ? row.online : entry.online,
      history: entry,
    });
  }

  // A player with a note is listed even when the game lists them nowhere, so no note is
  // ever out of reach
  for (const note of notes) {
    rows.set(note.uid, { ...(rows.get(note.uid) ?? others(note.uid, note.name)), note });
  }

  return [...rows.values()];
}

export type PlayerSortColumn = 'lastSeen' | 'timePlayed' | 'name';

export interface PlayerSort {
  column: PlayerSortColumn;
  direction: SortDirection;
}

export const PLAYER_SORT_COLUMNS: Record<PlayerSortColumn, SortColumnLabels> = {
  lastSeen: { label: 'Last seen', asc: 'Longest ago first', desc: 'Newest first' },
  timePlayed: { label: 'Time played', asc: 'Least first', desc: 'Most first' },
  name: { label: 'Name', asc: 'A to Z', desc: 'Z to A' },
};

/** The order a column starts with when it is chosen. */
export const PLAYER_SORT_START: Record<PlayerSortColumn, SortDirection> = {
  lastSeen: 'desc',
  timePlayed: 'desc',
  name: 'asc',
};

export const DEFAULT_PLAYER_SORT: PlayerSort = { column: 'lastSeen', direction: 'desc' };

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function byName(a: PlayerRow, b: PlayerRow): number {
  // Equal but for case: a fixed order, so the list never shuffles
  return collator.compare(a.name, b.name) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
}

/**
 * When a player was last here, as numbers to compare in order; null when not known.
 *
 * The game's date has no time zone, so it is never compared with a recorded time: whoever
 * has only that date was here before recording began, so before everyone recorded.
 */
function lastSeenRank(row: PlayerRow): [group: number, value: number] | null {
  if (row.online) return [2, 0];
  if (row.history) return [1, Date.parse(row.history.lastSeen)];
  if (row.joinedRank !== Infinity) return [0, -row.joinedRank];
  return null;
}

function timePlayedRank(row: PlayerRow): [group: number, value: number] | null {
  return row.history ? [0, row.history.totalSeconds] : null;
}

/** The rows in the chosen order; a new array. */
export function sortPlayerRows(rows: PlayerRow[], { column, direction }: PlayerSort): PlayerRow[] {
  const sign = direction === 'asc' ? 1 : -1;
  if (column === 'name') return [...rows].sort((a, b) => byName(a, b) * sign);
  const rank = column === 'lastSeen' ? lastSeenRank : timePlayedRank;
  return [...rows].sort((a, b) => {
    const [ra, rb] = [rank(a), rank(b)];
    // A player without the value goes after the others, in either direction
    if (ra === null || rb === null) {
      if (ra === rb) return byName(a, b);
      return ra === null ? 1 : -1;
    }
    return (ra[0] - rb[0] || ra[1] - rb[1]) * sign || byName(a, b);
  });
}
