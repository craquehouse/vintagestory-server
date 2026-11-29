# Story 27.5: The API Lists the Players Who Have Joined

Status: review

<!-- Implements FR378, FR379 (this route), Epic 27 ADR-8. Bead: VSS-msrt.4 (API-106), closes with this story after merge. Branch story/27-5-the-api-lists-the-players-who-have-joined from story/27-4; the PR targets main after 27.4 merges. API only. -->

## Story

As an **administrator**,
I want **a list of the players who have joined**,
so that **I can pick one instead of typing a name**.

## Acceptance Criteria

1. **Given** any role, **when** `GET /players`, **then** each player in `playerdata.json` who has joined (a player only whitelisted or banned has no join date and is left out) with `name`, `uid`, `last_joined`, `online`, `whitelisted` and `banned`; no file is an empty list *(FR378; ADR-8)*
2. **Given** a player online, **then** `online` is true, matched case-insensitively against the player tracker; the tracker still returns no set of names.
3. **Given** the metrics, the dashboard and every log line, **then** they still carry counts only *(FR379)*
4. **(Quality gates.)** `just check` green.

## Tasks / Subtasks

- [x] Task 1: `PlayerDataEntry` and `PlayerListFile.players()`; `PlayerTracker.is_online`; `PlayerAccessService.known_players` (joined only, newest first, whitelisted and banned by UID while in force); `GET /players`
- [x] Task 2: Tests, README

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just test-api` and `just typecheck` (2026-11-29): green.

### Implementation decisions

- `online` is false whenever no game process runs, as the player count is (the tracker is reset at each start and end anyway).
- Sorted by the game's `MM/dd/yyyy HH:mm`, newest first; a date in another form sorts last, kept as written.
- `whitelisted` and `banned` count only entries that have not expired, matched by UID (the whitelist keeps the name as typed, so names could differ).
- An invalid whitelist or ban file makes the route 502 `PLAYER_FILE_INVALID`, as those routes do; the list cannot say whitelisted or banned without them.
- No container run: the route only reads files; the tests use the format recorded from 1.22.7 (`playerdata.json` in ADR-2's facts and findings).

### Completion Notes List

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only worktree, 2026-11-29): **approve**, low findings only. What was done:

- **L1** A joined player without a name is left out. Kept: not seen on 1.22.7, and a player without a name cannot be picked.
- **L2** A join date in another form sorts last, so a format change would put the newest last. Fixed for the likeliest change: a date with seconds sorts too.
- **L3** The running-game branch of the `online` wiring was untested. Added a server test with a running game and a tracked player.
- **I1 to I3** Blocking file reads, `online` as stale as the player count, expiry semantics: noted, no change (the same as the other player routes and Epic 22's count).

### File List

- `api/src/vintagestory_api/services/player_access.py`
- `api/src/vintagestory_api/services/player_lists.py`
- `api/src/vintagestory_api/services/players.py`
- `api/src/vintagestory_api/services/server.py`
- `api/src/vintagestory_api/routers/players.py`
- `api/tests/test_players_known.py` (new)
- `README.md`
