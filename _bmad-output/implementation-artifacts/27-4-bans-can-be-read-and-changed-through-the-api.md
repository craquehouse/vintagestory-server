# Story 27.4: Bans Can Be Read and Changed Through the API

Status: review

<!-- Implements FR375 to FR377, Epic 27 ADR-3, ADR-4, ADR-7. Bead: VSS-msrt.3 (API-105), closes with this story after merge. Branch story/27-4-bans-can-be-read-and-changed-through-the-api from story/27-3; the PR targets main after 27.3 merges. API only. -->

## Story

As an **administrator**,
I want **to list, ban and unban players through the API**,
so that **I can keep a disruptive player out**.

## Acceptance Criteria

1. **Given** any role, **when** `GET /players/bans`, **then** the entries of `playersbanned.json` with `name`, `uid`, `until` (null when permanent) and `reason` *(FR375; ADR-5)*
2. **Given** an Admin and a running game, **when** `POST /players/bans` with `name`, optional `reason` (one line, up to 200 characters) and optional `days` (1 to 3650), **then** the game's ban command is sent (`No reason given` when no reason, since the game requires one) and the answer follows the reply as in 27.2; without `days` the ban is permanent; banning a banned player replaces its until date and reason *(FR376; ADR-7)*
3. **Given** `DELETE /players/bans/{name}`, **then** `/unban <name>`, with `changed: false` when not banned *(FR377)*
4. **Given** a reason with a control character or over 200 characters, or `days` out of range, **then** 422 and nothing is sent.
5. **Given** the game is stopped, a bad name or a Monitor key, **then** as in 27.2 *(FR370, FR371)*
6. **(Quality gates.)** `just check` green; README documents the routes.

## Tasks / Subtasks

- [x] Task 1: Bans in the service: `bans` file, `ban` (reason and days checked, `/ban <name> <days> day <reason>` or `1000 year`), `unban`; replies from ADR-2, plus the game's "superior or equal group level" refusal
- [x] Task 2: Routes `GET`/`POST /players/bans`, `DELETE /players/bans/{name}`; `PLAYER_BAN_INVALID`; strict body types
- [x] Task 3: Tests, README, container check, review

## Dev Notes

- Builds on Story 27.2's `PlayerAccessService._change` (one lock through the file wait, removal answers no entry) and the access log filter (which already covers `/players/bans/<name>`).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just test-api` (2026-11-29): 4556 passed; Pyright 0/0; ruff green.

### Implementation decisions

- `until` is null for a permanent ban: no end, or one more than about 100 years ahead (`PlayerListEntry.permanent`); bans also carry `expired`.
- The reason is stripped; empty or missing sends `No reason given`; a character in any Unicode "C" category (control, format such as zero-width, unassigned) is refused, so nothing can end the command line early.
- `days` and `reason` are strict in the body (`StrictInt`, `StrictStr`): `"3"`, `true` and `1.5` are 422 from FastAPI's validation, before the service.
- Banning always answers `changed: true`: the game gives the same reply for a new ban and an updated one.
- The game's "Can't kick or ban a player with a superior or equal group level" is a 502 with its text (it is not an `Error in argument` line, so without the pattern the ban would have timed out).

### Completion Notes List

- Throwaway container `vss-274-bans` (image from this branch, the dev stack's 1.22.7 install copied into a fresh data dir, 2026-11-29; removed with its image): a 2-day ban with a reason, Monitor reading it, a permanent ban without a reason (`/ban craquehead 1000 year No reason given` gave `banned until 11/29/3026`, shown as `until: null`), unknown name 404, `days: 0` 422, unban and unban again all answered as expected; the container log held no player name or reason.
- Not run: a player online being disconnected (no game client).

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only worktree, 2026-11-29): **changes requested**. Findings and what was done:

- **M1** A ban date without an offset made the list a 500 (comparing naive and aware times). Fixed: such a date is read as UTC; a test reads one.
- **M2** The "superior or equal group level" reply was in the code only. Recorded in ADR-2's findings as read from the game's strings (no account with a higher role was available to run it).
- **L1** Line and paragraph separators (`U+2028`, `U+2029`) passed the reason check. Fixed: refused, with tests.
- **L2** The longest command was not run on the game. Run in Story 27.6's container check (the stack holds this code).
- **L3** Test gaps. Added: 401 for the list, the 100-year line, unban in another letter case through the route.
- **L4** Names and reasons are seen in the Console page and the game's logs. Recorded in ADR-7 decision 5 and the README.

### File List

- `api/src/vintagestory_api/services/player_access.py`
- `api/src/vintagestory_api/services/player_lists.py`
- `api/src/vintagestory_api/routers/players.py`
- `api/src/vintagestory_api/models/errors.py`
- `api/tests/test_players_bans.py` (new)
- `README.md`
- `_bmad-output/planning-artifacts/architecture/epic-27-player-whitelist.md` (ADR-7 confirmed)
