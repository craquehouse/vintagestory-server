# Story 27.2: The Whitelist Can Be Read and Changed Through the API

Status: in-progress

<!-- Implements FR367 to FR372 and FR379 (whitelist part), Epic 27 ADR-3, ADR-4, ADR-5. Bead: VSS-2n2 (API-021), which also covers Story 27.6 and closes after it. Branch story/27-2-the-whitelist-can-be-read-and-changed-through-the-api from main; the PR targets main. API only. -->

## Story

As an **administrator**,
I want **to list, add and remove whitelisted players through the API**,
so that **I can control who joins without the console**.

## Acceptance Criteria

1. **Given** any role, **when** `GET /players/whitelist`, **then** the entries of `playerswhitelisted.json` with `name`, `uid` and `expired`, whether or not the game runs; no file is an empty list; an invalid file is 502 `PLAYER_FILE_INVALID` *(FR367; ADR-3, ADR-5)*
2. **Given** an Admin and a running game, **when** `POST /players/whitelist` with a name, **then** `/whitelist add <name>` is sent and the answer follows the reply: 200 with the entry, 200 `changed: false` when already listed, 404 `PLAYER_NOT_FOUND`, or 502 `PLAYER_COMMAND_FAILED` on no reply *(FR368, FR372; ADR-4)*
3. **Given** `DELETE /players/whitelist/{name}`, **then** the same for `/whitelist remove` *(FR369)*
4. **Given** the game is not running (or not yet ready), **then** a change is 409 `PLAYER_COMMAND_NEEDS_RUNNING_SERVER` and no file is written *(FR370)*
5. **Given** a name not matching `^(\w|-){1,16}$`, **then** 422 `PLAYER_NAME_INVALID` and nothing is sent *(FR371)*
6. **Given** a Monitor key, **then** reading works and changes are 403.
7. **Given** a change, **then** a list read right after shows it (ADR-4 decision 3), and no INFO or higher log line holds the name or UID *(FR379)*
8. **(Quality gates.)** `just check` green; README documents the routes.

## Tasks / Subtasks

- [x] Task 1: Reading the whitelist (AC: 1, 6)
  - [x] 1.1: `PlayerListFile` reading `serverdata/Playerdata/<file>` into entries (`PlayerUID`, `PlayerName`, `UntilDate`; other fields ignored); missing file is empty; unreadable or invalid raises `PlayerFileInvalidError`
  - [x] 1.2: `routers/players.py`: `GET /players/whitelist` (any role) returning `entries` with `name`, `uid`, `expired`
  - [x] 1.3: Tests: entries, expired, missing file, invalid JSON and wrong shape, Monitor reads
  - [x] 1.4: Committed with Task 2 (one commit, `0ca4f160`: reading and changing share the file and service code)

- [x] Task 2: Adding and removing (AC: 2-5, 7)
  - [x] 2.1: Name rule; reply patterns from ADR-2 (done, already, unknown player, any other `Error in argument` line); readiness (running and ready, the Entity Spawning ready flag)
  - [x] 2.2: After a changing reply, wait up to 3 seconds for the file's modification time to change, then answer with the entry read from it, or the name alone
  - [x] 2.3: `POST /players/whitelist`, `DELETE /players/whitelist/{name}` (Admin); error codes in `ErrorCode`
  - [x] 2.4: Tests: each reply, not ready, invalid name (nothing sent), no reply, the file wait (changed and not changed), Monitor 403, no name in INFO logs
  - [x] 2.5: Commit `feat(story-27.2): list, add and remove whitelisted players through the API`

- [x] Task 3: README, validate, review (AC: 8)

## Dev Notes

- Reply patterns, the file timing (about one second after the reply) and the name case (kept as typed) are recorded in `architecture/epic-27-player-whitelist.md` ADR-2.
- `PlayerAccessService.run` (`api/src/vintagestory_api/services/player_access.py`) sends one command at a time and counts replies only after the command's echo (Story 27.1).
- The game is ready after `Dedicated Server now running` (`EntitySpawningWatcher.is_ready`, reset at each process start and end); a command sent while the game loads may not be answered.

### References

- `epics.md` "Story 27.2"; `architecture/epic-27-player-whitelist.md` ADR-2 to ADR-5

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-11-29, after the review fixes): exit 0; API 4488 passed, web 4001 passed; Pyright 0/0; lints green.

### Implementation decisions

- Readiness is `ServerService.game_ready`: a game process and Story 25.3's ready line since it started. A change while the game loads is refused (409) before anything is sent, since the game may not answer then; `not_sent` from the send is the same 409.
- The name rule is kept to ASCII (`[A-Za-z0-9_-]{1,16}`): Python's `\w` takes any Unicode letter, the game's .NET regex too, but the command line must hold nothing unexpected (ADR-4 decision 1).
- Replies: done and already/not-listed per ADR-2; `No player with name or uid` is 404; any other `Error in argument …` or `Argument … is missing` line is 502 with the game's text.
- The file wait polls the modification time every 0.1 seconds for up to 3 seconds; the entry is then found by name in any letter case (the game keeps the typed case).
- `PlayerListFile` reads with `utf-8-sig`, since a .NET writer may add a byte order mark.
- Logs carry the action and outcome only (`player_command_done`, `player_command_no_reply`, `player_command_refused`, `player_file_invalid`); a test checks neither the name nor the UID appears.

### Completion Notes List

- Throwaway container `vss-272-whitelist` (image built from this branch, the dev stack's 1.22.7 install copied into a fresh data dir, 2026-11-29; removed with its image afterwards): a change while stopped answered 409; once ready, add (entry after about 1.4 s, the file wait), add again (`changed: false`), Monitor read and 403 on change, unknown name 404, bad name 422, remove and remove again, and a remove and an add at once all answered as expected. After the access log fix the container log held no player name (`DELETE /api/v1alpha1/players/whitelist/<name>`).

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only worktree, 2026-11-29): **changes requested**. Findings and what was done:

- **H1** uvicorn's access log wrote `DELETE /players/whitelist/<name>` at INFO (FR379). Found on the throwaway container before the review came back and fixed in `dff3e635`: a filter on `uvicorn.access` writes the name segment of any `/players/<list>/<name>` path as `<name>` (it also covers 27.4's unban).
- **M1** The file's time was read before the lock, so a concurrent change's rewrite could end another's wait. Fixed: the lock is held from reading the time until the answer; a test runs two adds at once.
- **M2** A confirmed removal answered with the entry while the file lagged. Fixed: a removal the game confirmed has no entry.
- **L1** `$` accepted a name ending in a newline. Fixed with `fullmatch`; `abc\n` added to the tests.
- **L2** A file read mid-write gave 502 after a successful change. Fixed: read once more after 0.2 seconds.
- **L3** ASCII-only names. Kept (ADR-4 decision 1); recorded there that other names are managed from the console only.
- **L4** Test gaps. Added: invalid names in the DELETE path, `changed: false` through the route, concurrent changes.

### File List

- `api/src/vintagestory_api/services/player_lists.py` (new)
- `api/src/vintagestory_api/routers/players.py` (new)
- `api/src/vintagestory_api/services/player_access.py`
- `api/src/vintagestory_api/services/server.py`
- `api/src/vintagestory_api/models/errors.py`
- `api/src/vintagestory_api/main.py`
- `api/tests/test_players_whitelist.py` (new)
- `api/tests/test_player_access.py`
- `README.md`
- `api/src/vintagestory_api/access_log.py` (new)
- `api/tests/test_access_log.py` (new)
