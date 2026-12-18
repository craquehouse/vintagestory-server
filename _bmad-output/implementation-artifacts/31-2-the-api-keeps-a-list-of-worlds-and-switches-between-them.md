# Story 31.2: The API Keeps a List of Worlds and Switches Between Them

Status: review

<!-- Implements Epic 31 ADR-1, ADR-3, ADR-5 decisions 1 to 3 and ADR-6 (FR400 to FR403, FR408 to FR411). Builds on Story 31.1 (merged in PR #302, 1f1c2788). Bead: epic VSS-7t7o. Branch story/31-2-the-api-keeps-a-list-of-worlds-and-switches-between-them; the PR targets main. API only: the web comes in Story 31.4, creating and deleting worlds in Story 31.3. -->

## Story

As an **administrator**,
I want **to switch the server between worlds**,
so that **I can run a test world and go back to the main one**.

## Acceptance Criteria

1. **Given** the first start after an upgrade, **then** `worlds.json` lists `main`, active and primary, and main's per-world state is moved into `vsmanager/worlds/main` as ADR-1 decision 5 says, also after a start interrupted at any point; `players/notes.json` does not move (FR400, FR411).
2. **Given** `GET /worlds`, **then** it answers as ADR-6 decision 2 for Admin and Monitor (FR401).
3. **Given** `POST /worlds/{id}/activate` while the game runs, starts, stops or installs, a mod operation runs, or a world is being created, **then** 409 `WORLD_SWITCH_BLOCKED` with the reason, and nothing changes (FR402; ADR-3 decision 1).
4. **Given** a successful switch, **then** the game is still stopped, the pending-restart state is clear, the console has the switch line, and mods, game settings, config files, files, players and logs answer for the new world (FR402, FR403). Tested with two worlds made by hand in the test data folder.
5. **Given** a world whose `serverconfig.json` names another world's folder, **then** activating it is refused with 409 `WORLD_PATHS_SHARED` (FR408; ADR-3 decision 6).
6. **Given** `PATCH /worlds/{id}`, **then** a rename changes the name only, and `{"primary": true}` moves the primary; `{"primary": false}` answers 422 (FR409, FR410; ADR-5 decisions 1 and 3).
7. **Given** a restart of the manager, **then** the active and primary worlds are kept.
8. **Given** an unreadable or newer-version `worlds.json`, **then** it is not overwritten, `main` runs, and every world change and `GET /worlds` answer 502 `WORLDS_INVALID` (ADR-1 decision 6).
9. **Given** a Monitor key, **then** every change answers 403; without a key, 401.
10. `vintagestory_active_world_info` names the active world (ADR-6 decision 5).
11. **(Quality gates.)** `just check` green.

## Tasks / Subtasks

- [x] Task 1: The registry, `worlds.json` + tests (AC 1, 7, 8)
  - [x] New `services/world_registry.py`: the file's model (below), read, validate, write durably (temporary file, fsync, replace, fsync of the directory, mode 0600, as `services/config_history.py`'s `_write_atomically`; reuse it or move it to a shared helper, no third copy).
  - [x] A missing file is created with `main` only: active, primary, name `Main`, state `ready`, `created_at` now, source `{"start_from": "existing", "world_id": null}`, sizes `null`.
  - [x] An unreadable file (bad JSON, failed validation, a broken invariant below) or a `version` above 1 is **never written**. The registry is then "invalid": the active world is `main`, an error is logged once at start (`worlds_registry_invalid`, with the reason, no file contents), and every world route answers 502 `WORLDS_INVALID` (Task 5).
  - [x] Invariants checked on read: ids match `[a-z0-9][a-z0-9-]{0,31}` and are unique; names are 1 to 64 characters, no control characters, unique ignoring case; `active` and `primary` name listed worlds; the active world is `ready`; `main`, if listed, is the only world with `start_from: existing`.
  - [x] The registry lives in memory in the worlds module after start; `active_world(settings)` takes the active id **and name** from it. Writes go through one `asyncio.Lock` (switch, rename, primary, size updates).
  - [x] `World.name` comes from the registry; `world_for(settings, "main")` now gives `state_dir = vsmanager_dir / "worlds" / "main"` (ADR-1 decision 3; Story 31.1 kept `settings.state_dir` for main).
  - [x] Tests: created when missing; read back after a restart (active and primary kept, AC 7); each invariant broken, bad JSON, `version: 2`: not rewritten (bytes and mtime unchanged), main active; a failed write (patch `os.replace`) leaves the old file and the in-memory registry unchanged.
- [x] Task 2: Move main's per-world state, once + tests (AC 1)
  - [x] New `move_main_state(settings, registry)` (in `world_registry.py` or its own module): for each of `mods.json`, `mods/`, `mod-updates.json`, `config-history/`, `pending-config-edits.json`, `entity_spawning.json`, `players/history.json`, rename `state_dir/<item>` to `vsmanager/worlds/main/<item>` (create parents). A missing source is skipped. A destination that exists already: when the source is gone it was moved; when both exist neither is touched and `worlds_state_move_conflict` is logged as an error with the item name. `api-settings.json` and `players/notes.json` stay.
  - [x] Order, so an interruption anywhere is safe: write the registry (when missing) → move each item → record `main_state_moved_at` in the registry. A registry that has `main_state_moved_at` skips the move. An invalid registry: the move still runs (each rename is safe on its own) and nothing is recorded.
  - [x] Only the listed items move. `players/history.unreadable-*.json` (Story 30.1 keeps damaged history beside it) and temporary files stay where they are; say so in the module docstring.
  - [x] Tests: a fresh upgrade (every item present) moves all and keeps notes and api settings; each item missing; both present (nothing moved, error logged); interrupted after k of n renames (simulate by moving some by hand, no `main_state_moved_at`) then run again → all moved once; a second start moves nothing; the move uses rename, not copy (same inode).
- [x] Task 3: Start-up + tests (AC 1, 7, 8)
  - [x] `prepare_worlds(settings)` in the lifespan (`main.py`) right after `settings.ensure_data_directories()` and **before** anything builds a per-world service: before `recover_interrupted_install`, `prepare_mod_files()`, `reapply_pending_config_edits_at_api_start()` and the auto-start. It loads or creates the registry, runs the move, sets the active world and creates the active world's data folder (ADR-2 decision 5). Any failure is logged and start continues with `main` (the API always starts).
  - [x] Check that nothing builds `ServerService`, `ModService` or `ModUpdateService` before `prepare_worlds` (module imports, `create_app`, the debug setup). If something does, it captured main's old paths: call `reset_world_services()` at the end of `prepare_worlds` only if a service was built, or move the build.
  - [x] Tests: through `lifespan_for(settings)` with a temporary data folder: first start creates the registry and moves the state; a registry with another world active starts with that world (`active_world(settings).id`, and `get_mod_service()` reads its folders); an invalid registry starts with `main`.
- [x] Task 4: The switch + tests (AC 3, 4, 5)
  - [x] `ServerService.world_switch()`: an async context manager like `config_write()` that refuses **without waiting** and holds the lifecycle lock for the switch. Refusal raises `WorldSwitchBlockedError(reason)`, checked in this order: `install_running` (`is_installing`), `lifecycle_busy` (a lifecycle lock held, or state `starting` / `stopping`), `game_running` (a game process lives or state `running`). Inside the lock, the worlds service adds `mod_operation` (the mod service exists and has a busy mod, or the mod update service exists and `busy`; do not build either to ask: add small `mod_operation_running()` helpers in `mods.py` / `mod_updates.py` that look at the module singletons) and `world_creating` (a registry world in state `creating`; none exist until Story 31.3, tests set one).
  - [x] Activate (`WorldsService.activate(id)`): unknown id 404 `WORLD_NOT_FOUND`; the active world 200, nothing changes, no console line; a target not `ready` 409 `WORLD_SWITCH_BLOCKED` reason `world_not_ready`. Then under `world_switch()`: the `WORLD_PATHS_SHARED` check → write the registry with the new active id (a failure answers 500 `WORLDS_WRITE_FAILED` and changes nothing) → `set_active_world_id` → `reset_world_services()` → console line `Switched to world "<name>"` (`console_buffer.append`) → log `world_switched` with both ids. The game is never started (ADR-3 decision 3).
  - [x] `WORLD_PATHS_SHARED` (ADR-3 decision 6): read the target's `serverconfig.json` with `parse_config_text` (lenient). Resolve each `ModPaths` entry (relative against `settings.server_dir`, the game install, as game 1.22.7 does) and `SaveFileLocation` (relative against the target's data folder; `null` is the world's own save). Refuse when any resolves (`Path.resolve()`, so `..` and links count) inside another world's data folder: any registered world other than the target, and also anything under `data_dir/worlds/` that is not the target's folder, and `data_dir/serverdata` when the target is not `main`. A missing or unparseable file is not refused (the game reports it). The error names the setting and the world it points into.
  - [x] After the switch, the old world's size is measured in the background (`asyncio.to_thread`, its data folder plus its state folder) and stored as `size_bytes` / `size_at` under the registry lock (ADR-6 decision 2); a failure is logged and leaves the old values. Keep the task so tests can await it.
  - [x] Tests (AC 4), with two worlds made by hand in `tmp_path` (`serverdata/` and `worlds/test/`, each with its own `serverconfig.json`, `Mods/` with one zip, `Playerdata/playerswhitelisted.json`, `Logs/server-main.log`, and its own `mods.json` in its state folder): after `POST /worlds/test/activate` 200, `GET /mods`, `GET /config/game` (game settings), `GET /config/files` and a file read, `GET /config/directories`, `GET /players/whitelist`, `GET /players/history` and `GET /console/logs` all answer with `test`'s data; the server status is still stopped; `pending_restart` is false after being true; the console buffer's last line is the switch line. Switch back to `main` and the same routes answer with main's data again.
  - [x] Tests (AC 3): each reason, with the service state set as the existing lifecycle tests do (a fake live process, a held lifecycle lock, a held install lock, a busy mod id, a busy update check, a `creating` world): 409 with `detail.reason`, and the registry bytes, the active id and the mod service object are unchanged.
  - [x] Tests (AC 5): `ModPaths` with `/data/serverdata/Mods` (as the template), with `../serverdata/Mods` relative to the server folder, with another world's absolute path, `SaveFileLocation` inside another world: each refused; `["Mods"]`, an entry inside the target and an unrelated absolute path: allowed.
- [x] Task 5: The Worlds API + tests (AC 2, 3, 5, 6, 8, 9)
  - [x] New `routers/worlds.py`, `prefix="/worlds"`, included in `api_v1` in `main.py`. `GET /worlds` any role (`get_current_user`), the changes `RequireAdmin`.
  - [x] `GET /worlds` → `ApiResponse` `data` exactly as ADR-6 decision 2 (`active`, `primary`, `worlds[]` with `id`, `name`, `active`, `primary`, `state`, `error`, `created_at`, `source`, `size_bytes`, `size_at`). It measures nothing.
  - [x] `POST /worlds/{id}/activate` → 200 with the same `data` as `GET /worlds` after the switch.
  - [x] `PATCH /worlds/{id}` body `{"name"?: str, "primary"?: true}`, at least one field (422 otherwise). The name is stripped of leading and trailing spaces, then 1 to 64 characters with no control characters (422 `WORLD_NAME_INVALID`) and unique ignoring case among the other worlds (409 `WORLD_NAME_TAKEN`). `{"primary": false}` answers 422 `WORLD_PRIMARY_INVALID` ("the primary is moved by making another world primary"). `primary: true` moves the primary whatever is running (ADR-5 decision 1). A rename changes nothing but `name` (id, folders, `serverconfig.json` untouched; ADR-5 decision 3). Answers 200 with the `GET /worlds` data. Unknown id 404 `WORLD_NOT_FOUND`.
  - [x] Error codes in `models/errors.py`: `WORLD_NOT_FOUND`, `WORLD_NAME_INVALID`, `WORLD_NAME_TAKEN`, `WORLD_SWITCH_BLOCKED`, `WORLD_PATHS_SHARED`, `WORLDS_INVALID`, `WORLD_PRIMARY_INVALID`, `WORLDS_WRITE_FAILED`. (The others of ADR-6 decision 3 come with Story 31.3.) `WORLD_SWITCH_BLOCKED`'s detail is `{"code", "message", "reason"}`.
  - [x] An invalid registry (Task 1): every route here answers 502 `WORLDS_INVALID`, the file untouched.
  - [x] Tests: the shape for Admin and Monitor; 401 without a key and 403 for Monitor on every change (AC 9, see `routers/test_rbac.py` and existing RBAC tests); rename (and its 422 and 409 cases, including a name differing only in case from another world's, and renaming a world to its own name in other case is allowed); primary move and `false`; 502 on each route with an invalid registry.
- [x] Task 6: Metric + tests (AC 10)
  - [x] `GameServerCollector` in `services/prometheus_metrics.py` gains `_active_world`: `vintagestory_active_world_info{world="<id>"} 1` through `_guarded`, like the other sources. No other series gets a world label (ADR-6 decision 5).
  - [x] Tests: `main` by default; the other id after a switch; `main` with an invalid registry.
- [x] Task 7: Tests' setup and the README (AC 1, 11)
  - [x] Tests that put per-world state at `settings.state_dir / ...` (mods.json, config-history, pending config edits, entity spawning, player history; about 34 files use `state_dir`) now use `active_world(settings).state_dir`: setup only, as in Story 31.1. Global files (api-settings, player notes) keep `settings.state_dir`. Change no assertion about behaviour.
  - [x] The `restore_active_world` fixture in `tests/conftest.py` also resets the in-memory registry.
  - [x] README: `vsmanager/state/entity_spawning.json`, `pending-config-edits.json`, `config-history/` and `players/history.json` (lines ~101, 103, 171, 219) become `vsmanager/worlds/<world>/...`, with one sentence where worlds are first introduced (main's are in `vsmanager/worlds/main`, moved there once at the first start of this version). `players/notes.json` (line ~231) stays. A short "Worlds" section: the list, switching (only while stopped, the game stays stopped), primary, rename, `WORLDS_INVALID`; that creating worlds comes later is not said (31.3 adds it before release).
- [x] Task 8: Validation (AC 11)
  - [x] `just check` green; record the counts in the Debug Log.
  - [x] Mutation checks: drop the `mod_operation` check, or the `WORLD_PATHS_SHARED` check of `SaveFileLocation`, or the "both exist" guard of the move: a test fails each time. Record them.
  - [x] Docker check (record in the Debug Log): rebuild the dev stack from the branch (`just docker restart`). After start, `data/vsmanager/state/` holds only `api-settings.json`, `worlds.json` and `players/notes.json` (if any), and `data/vsmanager/worlds/main/` holds the rest. Make a second world by hand: stop the stack, copy `data/serverdata/serverconfig.json` to `data/worlds/test/serverconfig.json` with `ModPaths` `["Mods", "/data/worlds/test/Mods"]` and its own `WorldName`, add `test` to `worlds.json`, start. `GET /worlds` lists both; activate `test` (curl with the Admin key); start the game: `--dataPath worlds/test`, a new save in `data/worlds/test/Saves`; stop; activate `main`; start: main's world loads as before; stop. Also: activate while running answers 409 `game_running`.

## Dev Notes

### What this story is and is not

It adds the registry, the one-time move of main's state, switching, rename, moving the primary, the API for those and the metric. It does **not** create or delete worlds (Story 31.3: `POST /worlds`, `DELETE /worlds/{id}`, `WORLD_BUSY`, `WORLD_SOURCE_RUNNING`, `WORLD_SAVE_OUTSIDE`, `WORLD_DISK_SPACE`, `WORLD_PROTECTED`, `.incoming-*` and `.deleting-*` recovery) and has no web UI (Story 31.4). Worlds other than `main` exist only when made by hand, as the tests and the Docker check do.

Commit types: `feat(story-31.2/task-N)` for what an admin can notice: the Worlds API (Task 5), the switch (Task 4), the metric (Task 6), and the move of main's state, since the folder changes (Task 2: write the subject for users, e.g. "keep the main world's manager state in vsmanager/worlds/main"). `refactor` or `test` for the rest, `docs` for the README, `chore` for validation. Tests in the same commit as the code.

### The registry file (ADR-1 decisions 1, 2, 6; ADR-6 decision 2)

```json
{
  "version": 1,
  "active": "main",
  "primary": "main",
  "main_state_moved_at": "2026-12-18T15:00:00Z",
  "retired_ids": [],
  "worlds": [
    {
      "id": "main", "name": "Main",
      "state": "ready", "error": null,
      "created_at": "2026-12-18T15:00:00Z",
      "source": { "start_from": "existing", "world_id": null },
      "size_bytes": null, "size_at": null
    }
  ]
}
```

- `retired_ids` is in version 1 now so Story 31.3's delete ("its id is never used again", ADR-5 decision 4) needs no version change. Nothing writes to it in this story.
- Pydantic models with `extra="forbid"`; `state` is `creating | ready | failed`, `start_from` is `existing | blank | mods | copy`, `error` a string code or null. Times in UTC, ISO 8601 with `Z`, as the other state files.
- `active` and `primary` in each world of the API answer are computed from the top-level fields, not stored per world.
- The name of `main` is `Main` at first (rename it in the UI later). `World.name` for a world not in the registry (an invalid registry) is its id.

### Switch sequence (ADR-3 decisions 1 to 4)

```
activate(id):
  404 / 200 no-op / 409 world_not_ready      (no lock needed: reads only)
  async with server.world_switch():          # refuses at once: install_running, lifecycle_busy, game_running
      refuse mod_operation, world_creating   # inside the lock, before any await
      refuse WORLD_PATHS_SHARED
      async with registry lock:
          write registry(active=id)          # failure: 500 WORLDS_WRITE_FAILED, nothing changed
          set_active_world_id(id)
      await reset_world_services()           # closes the mod service, drops the update service,
                                             # clears pending restart, rebinds ServerService
      console line, log
  start background size of the old world
```

- `reset_world_services()` can only raise for a game process, which `world_switch()` already excluded under the lock. Anything else it raises after the registry is written is logged (`world_switch_reset_failed`) and the switch stands: the services build again on next use from the active world.
- A mod request that got the old `ModService` before the switch and is still awaiting the mod database (installs mark the mod busy only after the lookup) keeps main's paths: it can only write into the old world, never the new one. Accepted; note it in the module docstring. Do not add a flag to `ModService` for it.
- The pending-restart state is per world (ADR-1 decision 4) and lives in memory: the reset clears it.

### Locks and the refusal order

- `config_write()` (`services/server.py` ~455) is the pattern: check `_lifecycle_lock.locked() or _install_lock.locked()` without awaiting, then `async with self._lifecycle_lock` (a free asyncio lock is taken without yielding). Lock order invariant: `_install_lock` before `_lifecycle_lock`; the switch takes only the lifecycle lock.
- `is_installing`, `lifecycle_busy`, `is_server_active`, `game_server_pid` and `_get_runtime_state()` already exist (~430 to 490). `install_running` is checked first because an install holds the install lock, which `lifecycle_busy` also reports.
- Mod operations: `ModService._busy` (`busy_mod_ids`), and `ModUpdateService.busy` (check and apply locks, `services/mod_updates.py` ~395). Neither singleton may be built just to ask.

### Where things live

- `services/worlds.py` (Story 31.1): `World`, `world_for`, `active_world`, `active_world_id`, `set_active_world_id`, `reset_world_services`. Keep it importing only `config` at module level; it gains the in-memory registry and the names.
- New: `services/world_registry.py` (model, read, validate, write, move), a `WorldsService` (list, activate, rename, set primary; in `services/worlds.py` or `services/world_switch.py`, your call, but keep import cycles lazy as 31.1 did), `routers/worlds.py`.
- `ServerService.world_switch()` and `WorldSwitchBlockedError` in `services/server.py` beside `config_write()` and `GameServerNotStoppedError`.
- The error response shape: `{"detail": {"code": ..., "message": ...}}` (`routers/player_notes.py` `_refused` is a compact example; `routers/config.py` ~807 maps `GameServerNotStoppedError` reasons to codes).

### Out of scope, and a hole to know about

A world made by hand **without** a `serverconfig.json` gets one from the template at its first start (`ConfigInitService`), and the template's `ModPaths` holds `/data/serverdata/Mods`, so that world would load main's mods. `WORLD_PATHS_SHARED` is checked at activation, when the file does not exist yet. Story 31.3 rewrites these paths when it creates a world (ADR-4 decision 6), which is the only supported way to make one. In this story the Docker check and the tests write each world's `serverconfig.json` by hand. Recorded as a question for the maintainer below.

### Guardrails

- No suppressions (`# pyright: ignore`, `# type: ignore`, `# noqa`); tests call public functions (`set_active_world_id`, the registry's loader) rather than private globals.
- The registry is never overwritten when invalid: every write path checks the in-memory "invalid" state first.
- No route other than `/worlds` takes a world id (ADR-6 decision 4).
- World ids and names may be logged (ADR-1 decision 7). No file contents in logs.
- `GET /worlds` does no disk work beyond the in-memory registry (sizes are stored, ADR-6 decision 2).

### Testing

- `just test-api -k world` while working; `just check` before review.
- The two-world test of AC 4 is the guard for FR403: it must fail if any route still answers with main's data after the switch.
- Story 31.1's `tests/test_world_reset.py` already checks `reset_world_services()` per service; this story's tests go through the route.
- Docker check in Task 8. No E2E (no UI) and no manual browser check.

### Previous story (31.1) learnings

- Mocked `Settings` objects must set `data_dir` and `state_dir` (and now `vsmanager_dir`, which main's state uses); about 150 tests failed in 31.1 until they did.
- Pyright's private-usage check covers tests: make test hooks public with a docstring instead.
- The review found test gaps, not code bugs: build each service before the switch in a test, so dropping it is noticed, and feed console lines through `ServerService.player_tracker` with the `[Server Event]` prefix.
- Mutation checks were worth doing and are expected in the Debug Log.

### References

- `_bmad-output/planning-artifacts/architecture/epic-31-world-profiles.md` (ADR-1, ADR-3, ADR-5 decisions 1 to 3, ADR-6; "Facts Checked in the Code")
- `_bmad-output/planning-artifacts/prd.md` FR399 to FR414
- `_bmad-output/implementation-artifacts/31-1-the-api-reads-every-world-path-from-the-active-world.md` (Dev Agent Record)
- `project-context.md` (tests in the same commit; commit format; no suppressions; error shape)
- `services/server.py` `config_write()`; `services/config_history.py` durable write; `services/player_notes.py` invalid-file handling (502 and not overwritten), the pattern for `WORLDS_INVALID`

### Questions for the maintainer (answered 2026-12-18)

Answers: 1, main's first name is the game's `WorldName` (done in `feat(story-31.2/user)`); 2, leave the template hole to Story 31.3; 3, the three codes are accepted and are in ADR-6 decision 3 (and `world_not_ready` in ADR-3 decision 1).

The questions as asked:

1. Main's first name is `Main`. Would you rather it start as the game's `WorldConfig.WorldName` from `serverconfig.json`?
2. A world made by hand without `serverconfig.json` would get the template's `/data/serverdata/Mods` (see "Out of scope"). Fine to leave to Story 31.3, or should this story also refuse to start a non-main world whose config names another world's folder?
3. Three additions to ADR-6 decision 3: reason `world_not_ready` (switching to a world that is `creating` or `failed`), `WORLD_PRIMARY_INVALID` (422, `{"primary": false}`) and `WORLDS_WRITE_FAILED` (500, the registry could not be written). OK?

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-12-18, at `3f4474e5`): exit 0; API 5066 passed (4949 before the story), web 4612 passed, every script test passed, lint and typecheck clean.
- Mutation checks (2026-12-18), each failing its tests: the switch without the `mod_operation` check (`test_world_switch.py`); `find_shared_path` without the `SaveFileLocation` refusal (`test_world_switch.py`, `test_worlds_router.py`); `move_main_state` without the "both exist" guard (`test_world_registry.py`); `activate` without `reset_world_services()` (`test_worlds_router.py`, the AC 4 check).
- Docker check (2026-12-18, 7:21 to 7:25 AM ET, dev stack rebuilt from this branch at `3f4474e5`, game 1.22.7). `data/vsmanager/state` was copied first to the session scratchpad, since an older build would not find main's state after the move. First start: `worlds_registry_created`, `worlds_state_moved` for `mods.json`, `mods`, `mod-updates.json`, `entity_spawning.json` (the others did not exist), `worlds_main_state_moved`, `mod_service_initialized state_dir=/data/vsmanager/worlds/main`; `vsmanager/state` then held only `api-settings.json` and `worlds.json`; `GET /mods` listed main's 7 mods. A world `test` made by hand (`data/worlds/test/serverconfig.json` copied from main's with `ModPaths` `["Mods", "/data/worlds/test/Mods"]`, and an entry added to `worlds.json`), then a container restart: `GET /worlds` listed both. `POST /worlds/test/activate` 200; start: `--dataPath worlds/test`, "Dedicated Server now running on Port 42420", a new `data/worlds/test/Saves/default.vcdbs`; the console had `Switched to world "Test world"`. `POST /worlds/main/activate` while running: 409 `WORLD_SWITCH_BLOCKED` `game_running`. Stop, activate `main`, start: `--dataPath serverdata`, main's world loaded and ran; stop. Sizes measured after each switch (`main` 280378627, `test` 11554907 bytes); `/metrics` had `vintagestory_active_world_info{world="main"} 1.0`.

### Implementation decisions

- **Tasks 1 to 3 are one commit.** Main's state folder changes in Task 1 (`world_for`), and only Task 2's move and Task 3's start-up carry the old files there: a commit with the path change alone would start an upgraded manager without main's mods state. The test setup this needs (Task 7's first item) is in the same commit, so every commit is green.
- `services/durable_files.py` holds the durable write that `config_history.py` had (`create_file`, `sync_directory`, `write_atomically`, each sync failure logged under the caller's event name, so `config_history_directory_not_synced` is unchanged). `player_notes.py` keeps its own fixed-name temporary file, which is deliberate there.
- The registry in use lives in `services/worlds.py` (`set_registry`, `current_registry`, `registry_invalid_reason`); `world_registry.py` only reads, checks and writes the file and moves main's state.
- A registry with `version` 0 or another unknown lower version is invalid too (`unknown version`); above 1 is `newer version N`, also when its shape no longer parses.
- A move with a conflict (both copies exist) is not recorded, so the next start tries again and logs the conflict again until someone resolves it.
- If the new registry cannot be written at the first start, `main` runs from the in-memory registry and the next start writes it.
- **Task 4:** the service is `services/world_service.py` (module functions: `list_worlds`, `activate`, `update_world`, `find_shared_path`). **No registry lock**, unlike the story's sketch: every change reads the registry in use, writes the new one and uses it without an `await` in between, so changes cannot interleave on the event loop; the size measurement does its disk walk in a thread and its read-modify-write afterwards, also without an await.
- **A relative `SaveFileLocation` resolves against the data directory** (`/data`, the game's working directory), not the target's data folder as the story's Task 4 said: that is what game 1.22.7 does and what `server_config_paths.py` already checks (Epic 25 ADR-2). Paths are compared after `os.path.realpath`, so `..` and symbolic links count; a folder under `/data/worlds/` that the registry does not list counts as another world's.
- `WorldSwitchBlockedError` carries six reasons: ADR-3's five and `world_not_ready` (question 3 in Dev Notes). Its messages are on the class, for the route.
- The switch's AC 4 check through every route is Task 5's (`tests/test_worlds_router.py`), since the routes come there; Task 4's tests drive the service.
- **Task 5:** every change answers with the `GET /worlds` data. A PATCH with neither field answers 422 `VALIDATION_ERROR`; an unknown field is FastAPI's 422. `WORLD_PATHS_SHARED`'s detail adds `setting` and `world_id` (the world it points into), so the web can say which. Its AC 4 test drives `GET /mods`, `/config/game`, `/config/files` (also of `ModConfig`), a file read, `/players/whitelist` and `/console/logs` across a switch and back, with two worlds made in `tmp_path`.
- **Task 6:** `test_labels_and_body_hold_no_personal_data` now allows the `world` label besides `version` and `state`: a world id is not personal data (ADR-1 decision 7), and ADR-6 decision 5 adds the label. That is the one assertion changed on purpose.
- **Task 7:** the test setup was done with Task 1 (only 17 tests needed it, fewer than the 34 files the story counted: most build their own state folders). This commit is the README ("Worlds" section before "Logs and disk use"; the four per-world paths; the metric's row) and the docstrings that named `vsmanager/state` for per-world files. The README says nothing of creating, deleting or the web page, which come with Stories 31.3 and 31.4.
- Tests stub the lifespan's `prepare_worlds` (autouse `prepare_worlds_recorder`, as the other start-up steps), so an app start in a test never reads the data volume.

### Completion Notes List

- Every acceptance criterion has its tests: AC 1 and 7 (`test_world_registry.py`, `test_worlds_startup.py`), AC 2, 4, 6, 8, 9 (`test_worlds_router.py`), AC 3 and 5 (`test_world_switch.py`, `test_worlds_router.py`), AC 10 (`test_prometheus_metrics.py`), AC 11 (`just check`).
- The dev stack's data volume now has the moved state and a hand-made world `test` (`data/worlds/test`, and its entry in `worlds.json`). The pre-move state is kept in the session scratchpad (`dev-state-backup-before-31.2`) in case an older build must run on this data.
- The three questions in Dev Notes were first built with their defaults. The maintainer answered (2026-12-18): main's first name is `WorldConfig.WorldName`, else `Main` (`main_world_name` in `services/worlds.py`, read only when the registry is first made; an existing registry keeps its names, so the dev stack's world stays "Main"); the template hole stays for Story 31.3; the three codes are accepted and written into the ADR.

### Review

Delegated review (Antigravity `gemini-4-neon`, thought level medium, read-only, 2026-12-18): **changes requested**. All six findings were fixed in `refactor(story-31.2/review)` (not `fix`: none of these bugs was ever released); `just check` green afterwards (API 5070, web 4612).

- **High, fixed:** a switch could pass its checks while the lifecycle lock had just been released to a queued waiter (`asyncio.Lock.locked()` reads False until the waiter runs), queue behind a start, and then switch with the game running (the reset's refusal was caught and logged, so it answered 200). `world_switch()` now runs its checks again once it holds the lock, and `activate()` reads the registry again inside it, so a second queued switch to the same world changes nothing. Two tests hold the real lock with a woken waiter: a queued start refuses the switch with `game_running`, and two queued switches (started with `eager_start` so both check before the waiter runs) give one switch line. Each fails without its fix.
- **Medium, fixed:** `ensure_data_directories()` ran before `prepare_worlds()` and so always made `serverdata/`, also with another world active (ADR-2 decision 5). The worlds step now runs first; the start-up test checks `serverdata/` is not made and that the mod service built afterwards reads the active world's folders (Task 3's missing check). Fails with the old order.
- **Low, fixed:** `WORLD_ID` used `match` with `$`, which lets a trailing newline through; it is matched with `fullmatch` now, with a `"test\n"` case (fails with the old pattern).
- **Low, fixed:** `find_shared_path` catches `ValueError` (a NUL byte) besides `OSError` around `realpath`. On Python 3.14 `os.path.realpath` does not raise for a NUL byte, so the new `ModPaths` case passes with or without the catch; the catch is kept for the documented behaviour of older versions.
- **Low, fixed:** the AC 4 check now also drives `GET /config/directories` and `GET /players/history` (each world has its own player history and a folder only it has).
- **Low, fixed:** `worlds_registry_created` and `worlds_main_state_moved` are logged only when the registry was written; the write-failure test checks it.
- My own mistake during the fix, for the record: the first round of mutation checks restored files with `git checkout`, which also dropped the uncommitted fixes in four files; they were applied again and the checks redone with copies.

### File List

- Maintainer's answers: `api/src/vintagestory_api/services/worlds.py`, `services/world_registry.py`; `api/tests/test_world_registry.py`; `_bmad-output/planning-artifacts/architecture/epic-31-world-profiles.md`

- Review: `api/src/vintagestory_api/main.py`, `services/server.py`, `services/world_service.py`, `services/world_registry.py`, `services/worlds.py`; `api/tests/test_world_switch.py`, `test_worlds_startup.py`, `test_world_registry.py`, `test_worlds_router.py`

- Task 7: `README.md`; docstrings in `api/src/vintagestory_api/config.py`, `services/mod_state.py`, `services/config_history.py`, `services/pending_config_edits.py`
- Task 6: `api/src/vintagestory_api/services/prometheus_metrics.py`; `api/tests/test_prometheus_metrics.py`
- Task 5: `api/src/vintagestory_api/routers/worlds.py` (new), `models/errors.py`, `main.py`; `api/tests/test_worlds_router.py` (new)
- Task 4: `api/src/vintagestory_api/services/world_service.py` (new), `services/server.py` (`world_switch()`, `WorldSwitchBlockedError`), `services/mods.py` (`mod_operation_running`), `services/mod_updates.py` (`mod_update_running`); `api/tests/test_world_switch.py` (new)

- `api/src/vintagestory_api/services/durable_files.py` (new), `services/world_registry.py` (new)
- `api/src/vintagestory_api/services/worlds.py`, `services/config_history.py`, `main.py`
- `api/tests/test_world_registry.py` (new), `api/tests/test_worlds_startup.py` (new)
- `api/tests/conftest.py`, `test_worlds.py`, `test_main.py`, `test_mod_service.py`, `test_pending_config_edits.py`, `test_routers_config_history.py`, `test_shared_pending_restart.py`, `server/test_pending_config_edits_lifecycle.py`, `server/test_player_history_lifecycle.py` (setup only: main's state is `active_world(settings).state_dir`)
