# Story 31.1: The API Reads Every World Path From the Active World

Status: review

<!-- Implements Epic 31 ADR-2 (with ADR-1 decision 3's folder layout). No FR of its own: it is the refactor FR399 to FR414 need. No behaviour change. Bead: epic VSS-7t7o. Branch story/31-1-the-api-reads-every-world-path-from-the-active-world; the PR targets main. API only. -->

## Story

As a **maintainer**,
I want **every per-world path to come from one place**,
so that **the manager can switch worlds without any service writing into the wrong one**.

## Acceptance Criteria

1. **Given** the code, **then** every per-world use of the data folder and of per-world manager state goes through the active `World` (ADR-2 decision 1), `Settings.serverdata_dir` no longer exists, and global state still uses `Settings`.
2. **Given** a server with only `main`, **then** every path, file and API response is unchanged, and the existing tests pass with only setup changes (ADR-2 decision 3).
3. **Given** `reset_world_services()` and a test world with other folders, **then** each per-world service, including `ServerService.player_access` and `.player_history`, uses the new folders afterwards (ADR-2 decision 2).
4. **Given** the file manager, the config file editor and the log listing, **then** none of them reaches outside the active world's data folder (ADR-2 decision 4).
5. **(Quality gates.)** `just check` green.

## Tasks / Subtasks

- [x] Task 1: `services/worlds.py`: `World`, the folder layout, the active world; remove `Settings.serverdata_dir`; tests (AC 1, 2)
  - [x] `World` (frozen dataclass): `id`, `name`, `data_dir`, `state_dir`.
  - [x] `world_for(settings, world_id)`: `main` gives `settings.data_dir / "serverdata"` and, **in this story only**, `settings.state_dir` (main's state moves in Story 31.2). Any other id gives `data_dir / "worlds" / <id>` and `vsmanager_dir / "worlds" / <id>` (ADR-1 decision 3).
  - [x] `active_world(settings) -> World`: the world whose id is active, `main` until Story 31.2 adds the registry. The active **id** is module state, set by `_set_active_world_id` (private; Story 31.2's switch and this story's tests call it); the **paths** always come from the `settings` passed in. See "Why the paths come from `settings`" below.
  - [x] Remove `Settings.serverdata_dir`. `ensure_data_directories` stops creating it, and app start creates `active_world(settings).data_dir` instead, so `/data/serverdata` is still created at start (ADR-2 decision 5).
  - [x] Tests: the layout of both kinds of id; `active_world` is `main` by default and follows the id; paths follow the `settings` given.
- [x] Task 2: The data folder's users read the active world; tests (AC 1, 2, 4)
  - [x] `services/server.py`: `--dataPath` (line ~1483, still relative to `data_dir`: `serverdata` for main, `worlds/<id>` for others), the `serverconfig.json` path (~515), the folder created before start (~1057), and the start log fields.
  - [x] `services/config_init_service.py:64`, `services/game_config.py:701`, `services/server_config_paths.py:48,134` (`check_paths` and `_save_file` take the world, or its data folder, besides `settings`).
  - [x] `services/config_files.py` (all `serverdata_dir` uses: `_safe_path` base, listings, reads, saves, the `serverconfig.json` check at ~607).
  - [x] `routers/console.py:133,511` (log listing and log stream) and `jobs/disk_cleanup.py:39`.
  - [x] Tests (AC 4): with a second world active, the config file listing, read and save, the file manager listing and the log listing and stream see only that world's folder; a `..` or absolute path that would reach `/data/serverdata`, `/data/worlds` or another world is refused as today.
- [x] Task 3: Per-world manager state reads the active world; tests (AC 1, 2)
  - [x] `services/mods.py:112-113` (`get_mod_service`: `mods.json`, `mods/`, the `Mods` folder). The download cache stays `settings.cache_dir` (global, ADR-1 decision 4).
  - [x] `services/mod_updates.py:733` (`ModUpdateStore`).
  - [x] `services/server.py:289-315`: `PlayerAccessService` (`Playerdata`), `PlayerHistoryStore` (`players/`), `EntitySpawningWatcher`, `PendingConfigEdits`.
  - [x] `services/config_files.py:268` (`config-history`).
  - [x] **Stay global, unchanged:** `services/api_settings.py:304` (`api-settings.json`), `routers/player_notes.py:57` (`players/notes.json`, ADR-1 decision 4), `Settings.cache_dir`, `server_dir`, `vsmanager_dir`, `logs_dir`.
- [x] Task 4: `reset_world_services()`; tests (AC 3)
  - [x] `async def reset_world_services(settings)`. It awaits `close_mod_service()` (closes the mod service's HTTP clients and drops it), drops `services.mod_updates._mod_update_service` (both are built again on next use), clears the pending-restart state (`PendingRestartState.clear_restart`, keeping the one object that `GameConfigService` and `/healthz` hold), and asks `ServerService` to rebind.
  - [x] `async ServerService.rebind_world()`: awaits the old `PlayerHistory.close()` (its worker thread), then builds `PlayerAccessService`, `PlayerHistory`, `PlayerTracker`, `EntitySpawningWatcher` and `PendingConfigEdits` for the active world. It raises if a game process lives; Story 31.2's switch checks that first, under the lifecycle lock (ADR-3 decision 2).
  - [x] Tests: set a second world active with `_set_active_world_id`, call `reset_world_services()`, then check each service's files land in the second world's folders (a mod install's `mods.json` and zip, a mod-update record, a player session, a pending config edit, a config history entry, entity spawning). Check main's folders are untouched. A rebind while a (fake) game process lives raises and changes nothing.
- [x] Task 5: Validation (AC 5)
  - [x] `grep -rn serverdata_dir api/src` finds only `World`-based names, and every remaining `state_dir` use in `api/src` is in the global list of Task 3.
  - [x] `just check` green; record the counts in the Debug Log.

## Dev Notes

### What this story is and is not

A refactor with **no behaviour change** (ADR-2 decision 3). There is no registry, no API route, no move of main's state and no UI: those are Story 31.2. With `main` active, every path is what it is today, including main's per-world state in `/data/vsmanager/state` (it moves to `vsmanager/worlds/main` in Story 31.2). The only new behaviour, `reset_world_services()` and a non-main active id, is reached by tests alone.

Commit types: `refactor(story-31.1/task-N)` for Tasks 1 to 4 (no user sees them), `chore(story-31.1/task-5)` for the validation. None is a release note.

### Why the paths come from `settings`

`Settings()` is built in several places (`get_mod_service`, `get_mod_update_service`, `ApiSettingsService`), and tests inject their own `Settings` with a temporary `data_dir` into `ServerService(settings=...)`. A module-level `World` holding absolute paths would disagree with a test's `Settings`. So the module keeps only the active **id**, and `active_world(settings)` turns it into paths each time. Tests that change the id must restore it (an autouse fixture in `tests/conftest.py` that resets it to `main` after each test).

### Inventory (checked at `ed35816a`)

Per-world **data folder** (`Settings.serverdata_dir`, 30 uses in 10 files besides `config.py`): `services/server.py` (289, 515, 1057-1058, 1483, 1496), `services/config_files.py` (268 history, 277, 326, 348-359, 527-530, 607, 631), `services/config_init_service.py:64`, `services/game_config.py:701`, `services/server_config_paths.py:48,134`, `services/mods.py:113`, `routers/console.py:133,511`, `jobs/disk_cleanup.py:39`.

Per-world **manager state** (via `Settings.state_dir`): `services/mods.py:112` (written `settings.vsmanager_dir / "state"`, not `state_dir`: easy to miss), `services/mod_updates.py:733` (`Settings().state_dir`), `services/server.py:301,310,315`, `services/config_files.py:268`.

**Global** state, unchanged: `services/api_settings.py:304`, `routers/player_notes.py:57`.

Tests: 172 uses of `serverdata_dir` in 31 test files and 305 of `state_dir`. Most build fixture files; a fixture or helper in `tests/conftest.py` (e.g. `main_data_dir(settings)` returning `active_world(settings).data_dir`) keeps the change to setup only (AC 2). Change no assertion about behaviour: if one has to change, the refactor changed behaviour.

### Services that capture paths when built

- `get_mod_service()` (module singleton) builds `ModStateManager(state_dir, mods_dir)` and runs `load()` and `repair_fallback_entries()` on first use. Dropping it and letting the next call rebuild it gives the new world's state with the same start-up repair. `close_mod_service()` (`services/mods.py:185`, used at shutdown by `main.py:263`) closes its HTTP clients and sets `_mod_service = None`; reuse it, which makes `reset_world_services()` async.
- `get_mod_update_service()` holds `get_mod_service()`'s instance as `mod_source`, so it must be dropped with it.
- `ServerService.__init__` builds `PlayerAccessService`, `PlayerHistory` (with a worker thread: `await PlayerHistory.close()` (`services/player_history.py:491`), as `ServerService.close()` at ~559 does, or a test's temporary folder can be deleted during a write; see Story 30.1's notes), `PlayerTracker(self._player_history)`, `EntitySpawningWatcher` (fed console lines at ~1853, reset at ~1508, 1632, 1677, 1778) and `PendingConfigEdits`. `rebind_world()` rebuilds exactly these and nothing else: the console buffer, reply watcher, process state and lifecycle lock stay.
- `ConfigFilesService` and `GameConfigService` are built per request (`routers/config.py:162,519`, `services/prometheus_metrics.py:115`), so they pick up the active world once they read it instead of `settings.serverdata_dir`. `ConfigFilesService` builds `ConfigHistory` lazily per instance, so the same holds.
- `PendingRestartState` is one object shared by `ModService`, `GameConfigService` and `/healthz`: clear it, don't replace it.

### Guardrails

- No suppressions (`# pyright: ignore`, `# type: ignore`, `# noqa`). Existing ones in tests that poke `mods_module._mod_service` are not yours to change; new tests call `reset_world_services()` instead of setting private globals.
- Removing `Settings.serverdata_dir` is what turns a missed use into a pyright error (ADR-2 decision 1). Do not keep it as an alias.
- `--dataPath` stays relative to `data_dir`, as today (the game runs with `cwd=data_dir`).
- Logs may name world ids and paths (ADR-1 decision 7), but keep the existing log event names (`serverdata_dir_ready`, `starting_server` fields) unless a test or dashboard needs otherwise; renaming a field is a behaviour change for anyone parsing logs. Add a `world` field where useful.
- Import cycles: `services/server.py` imports `mods` lazily, and `mod_updates` imports `server` lazily. `reset_world_services()` lives in `services/worlds.py` and imports `mods`, `mod_updates` and `server` inside the function. `worlds.py` itself imports only `config`.

### Testing

- `just test-api -k world` for the new tests while working, `just check` before review.
- AC 3's test is the guard for ADR-2: it must fail if any one of the per-world services in Task 3 still writes into main's folders. Check it by hand once by reverting one service to `settings.state_dir` (mutation check, as Story 30.1 did) and note it in the Debug Log.
- No E2E and no manual browser check: nothing a user sees changes. A Docker start of the dev stack (`just docker restart`, start the game, stop it) confirms `--dataPath` and the folders are unchanged; record it in the Debug Log.

### References

- `_bmad-output/planning-artifacts/architecture/epic-31-world-profiles.md` (ADR-1 decisions 3 and 4, ADR-2, and "Facts Checked in the Code")
- `_bmad-output/planning-artifacts/sprint-change-proposal-2026-12-17-epic-31.md` (risks: "A missed path in 31.1")
- `project-context.md` (tests in the same commit as the code; commit format; no suppressions)
- Story 30.1 (`30-1-the-api-records-player-sessions.md`): `PlayerHistory`'s worker thread and closing it

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-12-17, at Task 4's commit, now `75f1b5d6`): exit 0; API 4949 passed, web 4612 passed, script tests passed, lint and typecheck clean.
- `grep -rn serverdata_dir api/src`: only local variable names and the kept log fields (`serverdata_dir_ready`, `starting_server`'s `serverdata_dir`), all fed from `active_world(...)`. `settings.state_dir` remains only in `api_settings.py` and `routers/player_notes.py` (global) and in `worlds.py` (main's state until Story 31.2).
- Docker check (2026-12-17, 10:22 to 10:24 PM ET, dev stack rebuilt from this branch at `4c0917d8`, game 1.22.7): the API started with `mod_service_initialized world=main mods_dir=/data/serverdata/Mods state_dir=/data/vsmanager/state`; the game started from the dashboard as `dotnet /data/server/VintagestoryServer.dll --dataPath serverdata` (`starting_server ... world=main`) and reached "Dedicated Server now running on Port 42420"; config directories, config files and log listings read `/data/serverdata`; Stop (with its confirmation) gave `server_stopped_gracefully returncode=0`. No `data/worlds` or `vsmanager/worlds` folder was created; `vsmanager/state` holds the same files as before.
- Mutation checks for AC 3 (2026-12-17): pointing `PendingConfigEdits` at `settings.state_dir`, or `ModUpdateStore` at `Settings().state_dir`, each fails `test_every_per_world_service_writes_into_the_active_world`.
### Implementation decisions

- **`set_active_world_id` is public**, not `_set_active_world_id` as Task 1 planned: pyright's private-usage check covers the tests, and suppressions are not allowed. Its docstring says only the id changes and services keep their paths until `reset_world_services()`.
- **`Settings.serverdata_dir` stays until the end of Task 3**, so every task's commit has the tests green; it goes once its last use (`mods.py`, `server.py`'s `Playerdata`) has moved.
- `ensure_data_directories` creates `active_world(self).data_dir` (it imports `worlds` lazily, since `worlds` imports `config`), so main's `serverdata/` is still created at start and another world's folder only while it is active (ADR-2 decision 5).
- `check_paths` and `_save_file` keep their `settings` parameter and read `active_world(settings).data_dir`, which is the same thing with less change.
- The start log keeps its field names (`serverdata_dir`, `serverdata_relative`) and gains `world`.
- Task 3 adds no test of its own: Task 4's test (AC 3) is the one that shows each per-world service writes into the active world's folders, and the existing tests show main's paths are unchanged.
- `get_mod_service` read `settings.vsmanager_dir / "state"`; it now reads the world's `state_dir` (the same folder for main). Its three tests set `state_dir` and `data_dir` on the mocked `Settings` instead of `vsmanager_dir` and `serverdata_dir`.
- `reset_world_services()` takes no arguments (Task 4 sketched `settings`): each service reads the active world from its own settings. It checks for a game process first, so a refusal changes nothing, then closes the mod service, drops the mod update service, clears the pending-restart state and awaits `ServerService.rebind_world()`.
- `ServerService.__init__` builds the per-world services in `_build_world_services()`; `rebind_world()` closes the old `PlayerHistory` (its worker writes what is left) and calls it again. It also clears `_last_start_reapply_failed_keys`, which belonged to the old world's last start. `ensure_no_game_process()` is the shared check.
- `mod_updates.drop_mod_update_service()` is new, beside `get_mod_update_service()`.
- Tests with a mocked `Settings` set `data_dir` (its parent) instead of `serverdata_dir`; one that used a folder named `other-serverdata` now uses `other/serverdata`.

### Completion Notes List

- Task 1 was first committed outside the dev agent, under the maintainer's identity during the task's test run, as `feat(api): resolve data paths from the active world`. Its content was Task 1's. At the maintainer's request it was reworded to `refactor(story-31.1/task-1): add the World module and resolve data paths from the active world` (`91e25f1c`), so it is not a release note; the later commits were replayed on it with the same trees.

### Review

Delegated review (Antigravity `gemini-4-neon`, thought level medium, read-only, 2026-12-17): **changes requested**, for two test gaps; the production code was judged to meet every acceptance criterion.

- **Medium, fixed:** AC 3's guard never built the mod update service before the switch, so removing `drop_mod_update_service()` from the reset passed every test. The test now builds it for main first, and the refusal test checks the mod update service and the pending restart are unchanged.
- **Low, fixed:** the player session was recorded on `PlayerHistory` directly, bypassing `PlayerTracker`, so a tracker left reporting to main's closed history would pass. The test now feeds join and leave lines through `ServerService.player_tracker` (a new read-only property, beside `player_access` and `player_history`), as the console reader does.
- Each fix checked by mutation: without `drop_mod_update_service()`, or with the tracker not rebuilt, the test fails.

### File List

- `api/src/vintagestory_api/services/worlds.py` (new)
- `api/src/vintagestory_api/config.py`
- `api/src/vintagestory_api/services/server.py`, `config_files.py`, `config_init_service.py`, `game_config.py`, `server_config_paths.py`, `disk_cleanup.py`
- `api/src/vintagestory_api/routers/console.py`, `api/src/vintagestory_api/jobs/disk_cleanup.py`
- `api/tests/conftest.py`, `api/tests/test_config.py`, `api/tests/test_worlds.py` (new), `api/tests/test_world_paths.py` (new), `api/tests/console/test_logs_world.py` (new)
- `api/tests/test_config_files.py`, `test_config_files_save.py`, `test_config_file_times.py`, `api/tests/server/test_lifecycle.py`
- `api/src/vintagestory_api/services/mods.py`, `services/mod_updates.py`
- `api/tests/test_world_reset.py` (new)
- Tests that read `settings.serverdata_dir` now read `active_world(settings).data_dir` (setup only): `api/tests/console/conftest.py`, `test_logs_endpoint.py`, `test_logs_streaming.py`, `test_coverage_additions.py`, `test_service_integration.py`; `api/tests/server/conftest.py`, `test_uninstall.py`, `test_endpoints.py`, `test_install_recovery.py`, `test_install_safety.py`, `test_player_history_lifecycle.py`, `test_pending_config_edits_lifecycle.py`, `test_api_shutdown_stop.py`; `api/tests/jobs/test_disk_cleanup_job.py`; `api/tests/test_server_config_paths.py`, `test_routers_config_save.py`, `test_routers_config.py`, `test_routers_config_history.py`, `test_game_config.py`, `test_config_init_service.py`, `test_whitelist_mode_setting.py`, `test_shared_pending_restart.py`, `test_prometheus_metrics.py`, `test_mod_service.py`, `test_entity_spawning_settings.py`, `test_server_config_read.py`
