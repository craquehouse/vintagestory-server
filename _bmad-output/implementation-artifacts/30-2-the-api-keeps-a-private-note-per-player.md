# Story 30.2: The API Keeps a Private Note per Player

Status: done

<!-- Implements FR393 to FR395 (the notes' part), Epic 30 ADR-1 and ADR-4. Bead: VSS-l8q6 (API-111), API part; the bead closes with Story 30.3. Branch t3/player-private-notes-api from docs/epic-30-player-records; the PR targets main and holds the plan's commits until that PR merges. API only. -->

## Story

As an **administrator**,
I want **to write down who a player is or why they were banned**,
so that **I remember later**.

## Acceptance Criteria

1. **Given** an Admin key, **then** `GET` and `PUT /players/notes` read, write and remove notes as in ADR-4, with the game running or not *(FR393)*
2. **Given** a Monitor key, **then** both answer 403; without a key, 401.
3. **Given** a player is unbanned or removed from the whitelist, **then** the note is unchanged *(FR394)*
4. **Given** a text over 2000 characters or with other control characters, **then** 422 `PLAYER_NOTE_INVALID`, without the text in the answer or a log.
5. **Given** an unreadable notes file, **then** 502 `PLAYER_RECORDS_INVALID` and the file is not touched *(ADR-1)*
6. **Given** two writes at once for different players, **then** both are kept.
7. No name, UID or note is logged at any level, and no UID is in a URL *(FR395)*
8. **(Quality gates.)** `just check` green.

## Tasks / Subtasks

- [x] Task 1: `PlayerNotes` in `services/player_notes.py`: `state_dir/players/notes.json` (version 1, by UID, `0700`/`0600`), atomic and durable writes, one change at a time, limits and line endings, an unreadable file never overwritten; unit tests (AC 1, 4, 5, 6)
- [x] Task 2: `GET` and `PUT /players/notes` in `routers/player_notes.py`, Admin only, with a body check that repeats nothing; error codes; route, privacy and log tests (AC 1 to 7)
- [x] Task 3: README "Private player notes"; `just check` (AC 8)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-12-13): exit 0; API 4761 passed, web 4522 passed, all script tests passed.
- With the write lock taken out, `test_concurrent_changes_are_all_kept` and `test_a_cancelled_request_still_holds_the_next_one_back` fail; with it they pass.
- E2E not run here (left to CI).

### Implementation decisions

- **The `PUT` body is validated by the route's own dependency, not by FastAPI.** The app has no handler for validation errors, and FastAPI's default 422 answer holds `input`, the submitted value. FastAPI also parses the body before it checks the key, so a Monitor key with broken JSON would get 422 instead of 403. `read_note_request` depends on `RequireAdmin`, so the body is read only for an Admin, and every wrong body answers the same 422 `PLAYER_NOTE_INVALID`. `openapi_extra` keeps the body in `/docs`.
- **No validation error is chained or logged.** Pydantic's messages repeat their input, for the notes file as for the body. Logs hold the error's type and number only.
- **The lock is a module-level thread lock** held over read, change and write in a worker thread. An asyncio lock would be released when a request is cancelled while its thread still runs.
- **Control characters** are Unicode's category Cc. A lone `\r` is one of them and is refused: the ADR turns only `\r\n` into `\n`. Half of a surrogate pair is refused too, as it cannot be stored. Format characters (joiners in emoji and in Persian) are allowed. Python counts some control characters as white space, so the check runs before the one for a blank text.
- **Characters are code points.** JavaScript's `length` counts an emoji as two, so Story 30.3 has to count with `[...text].length` after turning `\r\n` into `\n`, or its counter disagrees with the API.
- **`updated_at`** does not change when the same text is saved again, also when the name is new. It has whole seconds.
- **An unknown field in the notes file makes it unreadable**, since rewriting the file would lose the field. A later version that adds one raises `version`.
- **The temporary file has a fixed name.** There is one writer, and what a crash leaves behind holds private text; the next write removes it.
- Both routes answer with `Cache-Control: no-store`, errors from the routes included, like the config file routes.
- The write helpers repeat the pattern of `config_history.py` instead of sharing it, because Story 30.1 writes its file in parallel. One shared helper for the three is a possible later cleanup.

### Additions to the plan

Nothing in ADR-1 or ADR-4 was changed or left out. Not in the plan, so added:

- **`PLAYER_RECORDS_WRITE_FAILED` (500)** when the note cannot be saved (full or read-only disk). The ADRs name no code for it; 500 is what `CONFIG_FILE_WRITE_FAILED` uses.
- **Limits for `uid` and `name`:** 1 to 100 printable characters, a UID without spaces, a name not blank; otherwise 422 `PLAYER_NOTE_INVALID`. The game's own have 24 and at most 16. Whether the player is known is not checked (ADR-4 decision 5).
- `name` is needed to remove a note too, since the ADR has one body for both.

### Completion Notes List

- Notes are stored unencrypted; the README says so and says who can read them when the web UI uses the Admin key.

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only, 2026-12-13): **approved**.

- **L-1** The whitelist half of AC 3 had no test. Added.
- **L-2** The README did not name the 500 for a failed write. Added.
- **Info** Bidirectional control characters are accepted, as ADR-4 refuses control characters only. Left: only an Admin writes notes.

### File List

- `api/src/vintagestory_api/services/player_notes.py` (new)
- `api/src/vintagestory_api/routers/player_notes.py` (new)
- `api/src/vintagestory_api/main.py`, `api/src/vintagestory_api/models/errors.py`
- `api/tests/test_player_notes.py` (new)
- `README.md`
