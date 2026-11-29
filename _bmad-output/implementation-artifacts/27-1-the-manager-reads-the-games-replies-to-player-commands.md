# Story 27.1: The Manager Reads the Game's Replies to Player Commands

Status: ready-for-dev

<!-- Implements FR373, Epic 27 ADR-1 and ADR-2. Bead: VSS-msrt.1 (API-103), closes with this story after merge. Branch story/27-1-the-manager-reads-the-games-replies-to-player-commands from main; the PR targets main. API only. -->

## Story

As a **maintainer**,
I want **one way to send a game command and wait for its reply, recorded against the real game**,
so that **the whitelist and ban stories answer from what the game said**.

## Acceptance Criteria

1. **Given** a throwaway container on game 1.22.7
   **Then** the exact console lines for every command in ADR-2 decision 1 are recorded in the architecture file, with when each player file is written and the ban entry's field names
   *(ADR-2)*

2. **Given** `ConsoleReplyWatcher.expect(patterns, timeout)`
   **Then** a waiter registered before a command is sent resolves on the first matching line after it, times out to `None`, and ends when the process stops; a fault in it is logged by type and never stops console capture
   *(ADR-1)*

3. **Given** Entity Spawning
   **Then** it waits through the shared watcher and its tests pass unchanged (a `refactor`)

4. **Given** two player commands at once
   **Then** the second is sent only after the first's reply or timeout
   *(FR373)*

5. **(Quality gates.)** `just check` green; no suppression added.

## Tasks / Subtasks

- [x] Task 1: Record the game's replies (AC: 1). No code; findings only.
  - [x] 1.1: Throwaway container `vss-271-players` from the current image, game 1.22.7, with internet; a fresh data dir (never the dev stack's)
  - [x] 1.2: Run each command of ADR-2 decision 1 from the console (`POST` to the console route or the WebSocket) and copy the exact lines, with their tags. Use real player names you control for the "offline, has joined" and "never joined" cases; use a name that does not exist (e.g. a random 16-character one) for "unknown"
  - [x] 1.3: Block the auth server for the container (e.g. `--add-host auth3.vintagestory.at:127.0.0.1` on a second run) and record the add and ban replies
  - [x] 1.4: After each change, check when `playerswhitelisted.json` and `playersbanned.json` change on disk (at once, at the next autosave, or at `/stop`); record a ban entry's fields; check whether `/whitelist on|off` changes `WhitelistMode` in `serverconfig.json`
  - [x] 1.5: Record the accepted `/ban` duration syntax and whether a permanent ban needs `/hardban`
  - [x] 1.6: Write the findings into ADR-2 ("Recorded on 1.22.7 …") and, where they change a decision, the affected ADR (ADR-4 decision 3, ADR-7 decision 1). If a reply needed by 27.2 or 27.4 does not exist, stop and ask Matt
  - [x] 1.7: Remove the container and its image (docker-test-cleanup memory)
  - [x] 1.8: Commit `docs(story-27.1/task-1): record the game's replies to player commands`

- [x] Task 2: The shared watcher (AC: 2, 3)
  - [x] 2.1: `services/console_replies.py`: `ConsoleReplyWatcher` with `observe(line)`, `reset()` and `async expect(patterns, timeout, send)` that registers the waiter, calls `send`, and returns the matching pattern and `re.Match` or `None` (not sent, timed out, or the process ended)
  - [x] 2.2: Feed it from `_read_stream` (`services/server.py:1552`) in its own `try`, logging `console_reply_watcher_error` with the error type only; reset it where the tracker and Entity Spawning are reset (`:1239`, `:1362`, `:1405`)
  - [x] 2.3: Move `EntitySpawningWatcher._ask` onto `expect`. Keep `observe` recording every reply (a value typed in the console too, with `via` `console` when no request is waiting), the ready hook and the 5-second timeout. `test_entity_spawning.py` and `test_entity_spawning_settings.py` pass without changes to what they assert
  - [x] 2.4: Tests: resolves on a later matching line only; a line before registration does not count; several waiters resolve in order; timeout gives `None`; `reset` ends every wait; a send that returns False gives `None` at once; a raising pattern consumer is logged and capture continues
  - [x] 2.5: Commit `refactor(story-27.1/task-2): share one console reply watcher`

- [ ] Task 3: One player command at a time (AC: 4)
  - [ ] 3.1: `services/player_access.py`: `PlayerAccessService.run(command, patterns)` holding one `asyncio.Lock` around `expect`, with a 10-second timeout (ADR-1 decisions 3 and 4). No routes yet; 27.2 adds them
  - [ ] 3.2: Tests: a second call waits for the first's reply or timeout; a cancelled caller releases the lock
  - [ ] 3.3: Commit `refactor(story-27.1/task-3): send player commands one at a time`

- [ ] Task 4: Validate and move the story to review (AC: 5)

## Dev Notes

### The code today (verified at b36897c9)

- `EntitySpawningWatcher` (`api/src/vintagestory_api/services/entity_spawning.py:164`) holds its own waiters (`_waiters`, matched by reply kind to the oldest waiter, Story 25.3 review L2), the record (`EntitySpawningStore`), the ready flag and the ready hook (`_on_ready`). `_ask` (`:250`) registers, sends, and waits with `asyncio.wait_for`; a process end raises `_ProcessEndedError` into each waiter.
- It is built in `ServerService.__init__` (`services/server.py:254`) with `send_command` (`:1573`), which returns False when the game is not running.
- `_read_stream` (`:1523`) calls `self._player_tracker.observe(text)` (`:1552`) and `self._entity_spawning.observe(text)` (`:1559`), each guarded.
- Epic 25 ADR-4 decision 2 named a `ConsoleReplyWatcher`; it was never built under that name.

### Notes

- The entity spawning record needs to know whether a request was waiting for a reply (`via`). Keep that answer the same after the move: e.g. the shared watcher tells its consumer whether a waiter took the line, or Entity Spawning keeps a count of its own pending requests.
- Player-command replies do not name the player (ADR-1 decision 3), which is why the lock exists; do not try to match replies to names.
- Commit types: Task 1 is `docs`, Tasks 2 and 3 are `refactor` (no user-visible change); story bookkeeping is `docs`/`chore`.

### References

- `epics.md` "Story 27.1"; `architecture/epic-27-player-whitelist.md` ADR-1, ADR-2; `architecture/epic-25-server-config-read-correctly.md` ADR-4

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Implementation decisions

### Completion Notes List

### File List
