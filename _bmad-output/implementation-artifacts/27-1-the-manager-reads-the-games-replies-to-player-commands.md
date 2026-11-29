# Story 27.1: The Manager Reads the Game's Replies to Player Commands

Status: done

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

- [x] Task 3: One player command at a time (AC: 4)
  - [x] 3.1: `services/player_access.py`: `PlayerAccessService.run(command, patterns)` holding one `asyncio.Lock` around `expect`, with a 10-second timeout (ADR-1 decisions 3 and 4). No routes yet; 27.2 adds them
  - [x] 3.2: Tests: a second call waits for the first's reply or timeout; a cancelled caller releases the lock
  - [x] 3.3: Commit `refactor(story-27.1/task-3): send player commands one at a time`

- [x] Task 4: Validate and move the story to review (AC: 5)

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

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- Task 1 (2026-11-29): throwaway container `vss-271-players` from the dev image with the dev stack's 1.22.7 install copied into a fresh data dir; a second run with `--add-host auth3.vintagestory.at:127.0.0.1`. Commands sent through `POST /console/command`, lines read from `/console/history`. Container and data removed afterwards; the image is the dev stack's and was kept.
- `just check` (2026-11-29): exit 0; API 4429 passed, web 4001 passed; Pyright 0/0; lints green.

### Implementation decisions

- `expect` returns a `Reply` or a `NoReply` literal (`not_sent`, `timed_out`, `process_ended`) instead of raising, so a reset never leaves an exception unretrieved (the Story 25.3 review L1 case cannot arise).
- Entity Spawning tells a console-typed value from a requested one by a count of its own pending requests per reply kind, instead of looking at waiters; a waiting request resumes only after `observe` returns, so the count is still set when the reply is recorded.
- Entity Spawning built without a shared watcher (its unit tests) makes and feeds its own; the server passes its shared one and feeds and resets that itself, so each line is matched once.
- The shared watcher is fed in its own `try` in `_read_stream`, before Entity Spawning, with the existing `console_reply_watcher_error` event.
- Found in Task 1 and folded into the plan: replies came about a second before each file was written, so ADR-4 decision 3 waits up to 3 seconds for the file instead of keeping an overlay; the game requires a ban reason and singular units (ADR-7); whitelisting or banning a player who never joined adds them to `playerdata.json` without join dates (ADR-8); `whitelistmode` takes words only (ADR-6, agentdocs corrected).
- Found while validating: `test_mod_upload.py` compared two builds of the same zip, which differ when built in different seconds; fixed with a fixed entry time (`239dff23`, a `test` commit; Epic 28's test, no bead).

### Completion Notes List

- Every reply the later stories need exists; nothing had to be asked.
- Not run: cases with a player online (no game client was available).

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only worktree, 2026-11-29): **approve**; it fuzzed 500 concurrent waits with resets and cancellations (no errors, no leaked waiters). Findings and what was done:

- **M1** A late reply to a timed-out player command could be credited to the next command. Fixed: `expect(..., after=echo_of(command))` counts only lines after the game's echo of the command, and `PlayerAccessService` always passes it; ADR-1 decision 3 records the rule and the residual risk. Tests: a late reply before the echo is not taken; another command's echo does not arm the wait.
- **M2** Nothing pinned Entity Spawning to the server's shared watcher. Fixed: a server test runs a query through the shared watcher and the stream reader (it fails with the wiring removed).
- **L1** The `NoReply` values are truthy strings. Noted on `NoReply`: test with `isinstance(result, Reply)`.
- **L2** Online-player cases not run. Already recorded in ADR-2's findings; 27.4 confirms the ban behaviour on a container.
- **L3** The shared watcher is public. Noted on the class: player commands go through `PlayerAccessService`.
- **L4** A shared watcher is reset by its owner. Noted on `EntitySpawningWatcher`.
- **L5** The zip-time fix is right. No change.

### File List

- `_bmad-output/planning-artifacts/architecture/epic-27-player-whitelist.md` (ADR-2 recorded replies; ADR-4, 6, 7, 8 revised)
- `_bmad-output/planning-artifacts/epics.md` (Stories 27.4, 27.5 criteria)
- `agentdocs/server-commands.md`
- `api/src/vintagestory_api/services/console_replies.py` (new)
- `api/src/vintagestory_api/services/player_access.py` (new)
- `api/src/vintagestory_api/services/entity_spawning.py`
- `api/src/vintagestory_api/services/server.py`
- `api/tests/test_console_replies.py` (new)
- `api/tests/test_player_access.py` (new)
- `api/tests/server/test_internal_methods.py`
- `api/tests/test_mod_upload.py`
