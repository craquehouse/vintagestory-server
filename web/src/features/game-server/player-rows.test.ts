import { describe, it, expect } from 'vitest';
import type { KnownPlayer, PlayerHistoryEntry, PlayerNote } from '@/api/types';
import { buildPlayerRows, sortPlayerRows, type PlayerSortColumn } from './player-rows';

// Story 30.3: the players joined with history and notes by UID, and their order

const known = (uid: string, name: string, more: Partial<KnownPlayer> = {}): KnownPlayer => ({
  uid,
  name,
  lastJoined: '11/19/2026 17:32',
  online: false,
  whitelisted: false,
  banned: false,
  ...more,
});

const recorded = (
  uid: string | null,
  name: string,
  more: Partial<PlayerHistoryEntry> = {}
): PlayerHistoryEntry => ({
  uid,
  name,
  online: false,
  onlineSince: null,
  firstSeen: '2026-12-01T10:00:00Z',
  lastSeen: '2026-12-01T11:00:00Z',
  sessionCount: 1,
  totalSeconds: 3600,
  sessions: [],
  ...more,
});

const note = (uid: string, name: string): PlayerNote => ({
  uid,
  name,
  text: 'a note',
  updatedAt: '2026-12-01T10:00:00Z',
});

describe('buildPlayerRows', () => {
  it('joins by UID and shows the name the game has now', () => {
    const rows = buildPlayerRows({
      known: [known('u1', 'NewName', { whitelisted: true })],
      history: [recorded('u1', 'OldName')],
      notes: [note('u1', 'OlderName')],
    });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ uid: 'u1', name: 'NewName', whitelisted: true });
    expect(rows[0].history?.totalSeconds).toBe(3600);
    expect(rows[0].note?.text).toBe('a note');
  });

  it('lists a player only a note knows, with the marks of the other lists', () => {
    const [gone, banned] = buildPlayerRows({
      notes: [note('u1', 'Gone'), note('u2', 'Outlaw')],
      whitelist: [{ uid: 'u1', name: 'Gone', expired: true }],
      bans: [{ uid: 'u2', name: 'Outlaw', until: null, reason: null, expired: false }],
    });

    expect(gone).toMatchObject({ name: 'Gone', whitelisted: false, banned: false });
    expect(banned).toMatchObject({ name: 'Outlaw', banned: true });
  });

  it('keeps a session without a UID apart from a player of that name', () => {
    const rows = buildPlayerRows({
      known: [known('u1', 'Ann')],
      history: [recorded(null, 'Ann', { online: true }), recorded(null, 'Ben')],
    });

    expect(rows.map((r) => [r.uid, r.name, r.online])).toEqual([
      ['u1', 'Ann', false],
      [null, 'Ann', true],
      [null, 'Ben', false],
    ]);
    expect(new Set(rows.map((r) => r.key)).size).toBe(3);
  });

  it('asks the game who is online when the history is an old read', () => {
    const sources = {
      known: [known('u1', 'Ann', { online: false })],
      history: [recorded('u1', 'Ann', { online: true })],
    };

    expect(buildPlayerRows(sources)[0].online).toBe(true);
    expect(buildPlayerRows({ ...sources, historyOutdated: true })[0].online).toBe(false);
  });
});

describe('sortPlayerRows', () => {
  const rows = buildPlayerRows({
    // As the API: newest join first
    known: [
      known('on', 'Online', { online: true }),
      known('g1', 'GameNew', { lastJoined: '11/19/2026 17:32' }),
      known('g2', 'GameOld', { lastJoined: '01/02/2025 08:00' }),
    ],
    history: [
      recorded('r1', 'Recent', { lastSeen: '2026-12-10T10:00:00Z', totalSeconds: 60 }),
      recorded('r2', 'earlier', { lastSeen: '2026-12-02T10:00:00Z', totalSeconds: 7200 }),
      recorded('on', 'Online', { online: true, totalSeconds: 600 }),
    ],
    notes: [note('n', 'Noted')],
  });
  const names = (column: PlayerSortColumn, direction: 'asc' | 'desc') =>
    sortPlayerRows(rows, { column, direction }).map((r) => r.name);

  it('sorts by last seen: online, recorded, then the game’s own dates', () => {
    expect(names('lastSeen', 'desc')).toEqual([
      'Online',
      'Recent',
      'earlier',
      'GameNew',
      'GameOld',
      'Noted',
    ]);
  });

  it('puts who stayed away longest first in the other direction, the unknown still last', () => {
    expect(names('lastSeen', 'asc')).toEqual([
      'GameOld',
      'GameNew',
      'earlier',
      'Recent',
      'Online',
      'Noted',
    ]);
  });

  it('sorts by time played, those without any last', () => {
    expect(names('timePlayed', 'desc')).toEqual([
      'earlier',
      'Online',
      'Recent',
      'GameNew',
      'GameOld',
      'Noted',
    ]);
    expect(names('timePlayed', 'asc').slice(0, 3)).toEqual(['Recent', 'Online', 'earlier']);
  });

  it('sorts by name in any letter case', () => {
    expect(names('name', 'asc')).toEqual([
      'earlier',
      'GameNew',
      'GameOld',
      'Noted',
      'Online',
      'Recent',
    ]);
    expect(names('name', 'desc')[0]).toBe('Recent');
  });
});
