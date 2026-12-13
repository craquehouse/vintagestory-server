# Story 30.1: The API Records Player Sessions

Status: done

<!-- Implements FR389 to FR392 and FR395 (sessions), Epic 30 ADR-1 to ADR-3. Bead: VSS-5ood (API-107), which stays open until Story 30.3. Branch story/30-1-the-api-records-player-sessions, rebased onto main after the plan's PR #281 merged; the PR targets main. API only. -->

## Story

As an **administrator**,
I want **the manager to record when players join and leave**,
so that **I can see who plays and for how long**.

## Acceptance Criteria

1. **Given** a join line and later a leave line, **then** a session with both times is stored under the player's UID and survives a restart of the manager *(FR389; ADR-1, ADR-2)*
2. **Given** players online, **when** the game stops, exits, crashes or starts again, **then** their sessions are closed at that time.
3. **Given** the manager is killed with sessions open, **when** it starts again, **then** they end at the last saved "alive" time *(FR390)*
4. **Given** "joined again", a repeated join, a player not in `playerdata.json` yet, or two entries with one name, **then** ADR-2 holds.
5. **Given** `GET /players/history`, **then** it answers as ADR-3 decision 2 for Admin and Monitor *(FR391)*
6. **Given** sessions older than 365 days, **then** they are dropped and the totals do not change *(FR392)*
7. **Given** an unreadable history file or a failing disk, **then** console capture, the player count and the game are unaffected, and the bad file is kept *(ADR-1)*
8. No address is stored anywhere; no name, UID or address is logged at any level *(FR395)*
9. **(Quality gates.)** `just check` green.

## Tasks / Subtasks

- [x] Task 1: `PlayerHistoryStore`: the file, sessions, UIDs, totals, retention, recovery after a kill; tests (AC 1, 3, 4, 6, 7)
- [x] Task 2: `PlayerHistory`: the recorder, its worker thread, the heartbeat and the close; `PlayerTracker` reports to it; tests (AC 1 to 4, 7, 8)
- [x] Task 3: `ServerService` wires it and closes it at the API's shutdown; lifecycle tests with a fake game (AC 2, 7, 8)
- [x] Task 4: `GET /players/history`, README; tests (AC 5)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-12-13): exit 0; API 4721 passed, web 4536 passed, script tests passed. Run after the rebase onto `main` at `b5a5de60`.
- Mutation checks by hand: removing the running-game guard, the close at shutdown, the last "alive" time or the zero-length rule each fails at least one test.
- A year of 50 players with two sessions a day each is a 2.5 MB file; saving it took 25 ms on the worker thread (measured on a Mac).

### Implementation decisions

- **One worker thread owns the data and both files.** The event loop only stamps a report and queues it. Writes, reads of `playerdata.json` and `GET /players/history` run on that thread in order, so a read sees every earlier report and the shutdown's last write comes after all others. Reports that queue up behind a slow disk are saved in one write.
- **Lines read after the exit.** When the game exits by itself, its reader goes on until the pipe is empty, and a `joins.` line read then comes after the reset. Nothing would close that session before the next start. The recorder therefore ignores a join while no game process runs. The tracker keeps its rule (its count is None then).
- **Shutdown.** `stop_for_api_shutdown` closes the recorder after the stop, whatever its outcome, so a game that cannot be stopped leaves no session open. It waits at most 1 second for the write; with the game's 8 seconds that stays inside Docker's 10. If it takes longer, the last "alive" time applies at the next start.
- **An open session is stored by name only** and gets its UID when it closes or is read. A UID looked up at the join could belong to an earlier owner of the name, since the new player's entry may not be in the file yet.
- **Whole seconds.** Times are cut to seconds when stamped, so `total_seconds` is the sum of the sessions.
- `session_count` includes the open session, and `last_seen` of a player online is now. The list is ordered online first, then last seen. ADR-3 leaves these open.
- A failed save is logged once, not every minute, and tried again at the next report, read or close. The data stays in memory meanwhile.
- A bad file is renamed `history.unreadable-<UTC time>.json`. If it cannot be renamed, nothing is written until it can.
- `ServerService.close()` also closes the recorder, so a test's temporary directory is not removed during a write; one existing test now calls it.
- `_join_order` in `player_access.py` became `join_order`, used here to compare join dates.
- The write pattern of `config_history.py` is repeated, not shared, to keep Story 30.2's merge easy. With notes it exists three times; one helper could follow.

### Against the plan

No ADR was changed. Limits that follow from the plan:

- **A name taken over.** If a new player takes a name that another player had here, and the game has not written the new entry by the time the session closes or the history is read, a closed session goes to the earlier owner. ADR-2 decision 4 looks up by name, and the file's dates have no zone to check against. The usual case, where the entry is there by the time the player leaves, is tested.
- **Retention needs activity.** Old sessions are pruned when something is recorded or read, not by a timer. A file nobody touches keeps them.
- **The machine sleeping.** Times come from the UTC clock (ADR-2 decision 1). If the whole machine is suspended with a player online, the time asleep counts.
- **An overlong console line.** A line over asyncio's 64 KiB limit ends console capture until the next start (as before this story). Leaves are not seen then, so sessions run until the game ends.

Not checked against a real game: the tests use the line forms of the maintainer's 1.22.7 sample (Story 22.1) and a fake process. How soon the game writes a new player to `playerdata.json` was not measured.

### Completion Notes List

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only, 2026-12-13): **approved**. All nine acceptance criteria verified; two low findings, both judged unreachable in production (a read after the recorder is closed; two open sessions resolving to one UID). Left as they are.

### File List

- `api/src/vintagestory_api/services/player_history.py` (new)
- `api/src/vintagestory_api/services/players.py`, `server.py`, `player_access.py`
- `api/src/vintagestory_api/routers/players.py`
- `api/tests/test_player_history.py` (new), `api/tests/server/test_player_history_lifecycle.py` (new)
- `api/tests/server/test_internal_methods.py`
- `README.md`
