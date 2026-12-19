# Story 32.3: The API Resets a World

Status: in-progress

<!-- Implements Epic 32 ADR-3 (decisions 3 and 5 by the maintainer, 2026-12-18: the primary can be reset like any other world; a reset keeps player history). FR419, FR420. Branch story/32-3-the-api-resets-a-world, stacked on Story 32.2's branch (PR #308, not yet merged when this story started; 49c3d85d); rebase onto main once #308 merges. API only; Story 32.5 adds the web. Story 32.4 (mod list copy) is developed in parallel and owns the mod code: this story does not edit `services/mods.py`. -->

## Story

As an **administrator**,
I want **to reset a world**,
so that **I get fresh terrain without setting up its mods, config and whitelist again**.

## Acceptance Criteria

1. **Given** `POST /worlds/{id}/reset` for a stopped world, **then** its save and companions are in `BackupSaves/` under the ADR-3 decision 4 name, `Cache/` is empty, and mods, mod settings, config, `Playerdata/` and logs are unchanged (FR419, FR420).
2. **Given** `keep_old_save: false`, **then** the save is deleted instead.
3. **Given** a seed (absent, `null`, a string) and options, **then** the config has them, validated as Story 32.2, and config history records the change (ADR-3 decisions 2 and 5).
4. **Given** the active world while the game runs, starts, stops or installs, a creation from or into the world, or a mod operation on it, **then** 409 `WORLD_RESET_BLOCKED` with the reason and nothing changes; the primary is reset like any other world; a wrong `confirm` 422 `WORLD_CONFIRM_MISMATCH`; a save outside the world 409 `WORLD_SAVE_OUTSIDE` (ADR-3 decision 3).
5. **Given** a reset, **then** `entity_spawning.json` is gone, player history is kept, and the world has `reset_at` (ADR-3 decisions 5 and 6).
6. **Given** a Monitor key, **then** 403; without a key, 401.
7. **Given** the reset world started, **then** the game makes a new save (Docker check, recorded in the story).
8. `just check` green.

## Tasks / Subtasks

- [x] Task 1: The pieces a reset needs from other services + tests (AC 3, 5)
  - [x] `WorldEntry.reset_at: AwareDatetime | None = None`, left out of `worlds.json` while it is None (`Field(exclude_if=...)`), so a registry with no reset stays readable by the manager before this story; `WorldView` and `GET /worlds` answer `reset_at` (null or an ISO time with `Z`).
  - [x] `ConfigFilesService(settings, world=...)`: every use of `active_world(settings)` goes through one `_world()` that answers the given world or the active one, so a save of another world's `serverconfig.json` keeps its revision in that world's `config-history/`. Behaviour without `world` is unchanged.
  - [x] `EntitySpawningStore.forget()` (removes the file, forgets the record in memory) and `EntitySpawningWatcher.forget()`, for the active world's watcher.
  - [x] Tests: `reset_at` round trip and its absence from the file when None; `GET /worlds` shows it; a `ConfigFilesService` for a non-active world saves its file and records the revision in its own history and not the active world's; `forget` removes the file and the record (a missing file is fine).
- [x] Task 2: `services/world_reset.py`: refusals, the old save, `Cache/`, state and record + tests (AC 1, 2, 4, 5)
  - [x] `ResetRequest` (frozen): `world_id`, `confirm`, `seed_given`, `seed`, `generation`, `keep_old_save`.
  - [x] `WorldResetBlockedError(reason)` with reasons `game_running`, `lifecycle_busy`, `install_running` (the active world; the same checks as a switch), `world_creating` (being created: "into"), `world_not_ready` (failed), `creation_source` (a world is being created from it, or the active world is being fully copied), `mod_operation` (the active world, `mods_busy()`), `reset_running` (another reset of this world), `config_unreadable` (its `serverconfig.json` exists but does not parse, so the save cannot be found); `WorldResetFailedError(step)` with step `save`, `cache`, `config`, `state` or `record`. `ErrorCode.WORLD_RESET_BLOCKED`, `ErrorCode.WORLD_RESET_FAILED`.
  - [x] The save: `SaveFileLocation` resolved as the game does (`Saves/default.vcdbs` in the world's data folder when null, else against the data directory); a save that is not inside this world's folder (`WorldFolders.owner`) is `WorldSaveOutsideError` (409 `WORLD_SAVE_OUTSIDE`). The save and each of `-wal`, `-shm`, `-journal` that exists moves by rename into `<world data>/BackupSaves/` as `<stem>-before-reset-<YYYYMMDDTHHMMSSZ>.vcdbs[-wal|-shm|-journal]` (`-2`, `-3`... if taken), or is deleted without `keep_old_save`. A world that has no save yet resets too (nothing to move).
  - [x] `Cache/` emptied (the folder kept); `entity_spawning.json` removed (the watcher's `forget()` for the active world); `players/history.json` untouched; `reset_at` written to the record; the console line `World "<name>" was reset` when it is the active world.
  - [x] Locks: the active world is reset inside `ServerService.world_switch()` (the lifecycle lock; a start waits and then starts the reset world); every reset marks the world as resetting (`world_service`), and `activate` refuses it (`WorldSwitchBlockedError("world_resetting")`), `delete_world` refuses it (`WorldBusyError`), and a creation that reads from it is refused (`WorldBusyError`). The checks run again once the lock is held; file work runs in a worker thread.
  - [x] Order and failure: save, `Cache/`, config (Task 3), state, record; each step atomic per file; a failure raises `WorldResetFailedError(step)` with what was done logged; a repeat of the reset finishes the job (companions left behind still move, an empty `Cache/` is fine).
  - [x] Tests: the save and companions moved with the right names, nothing else in the data folder changed (mods, `ModConfig/`, `serverconfig.json`, `Playerdata/`, `Logs/`, `Backups/`, an older `BackupSaves/` file); deleted without `keep_old_save`; no save; a name already taken; a custom `SaveFileLocation` inside the world; one outside (409, nothing changed); every refusal reason with nothing changed; the primary and a non-active world reset; `entity_spawning.json` gone and the active watcher's record forgotten; player history kept; `reset_at`; the console line for the active world only; a failed save move answers the step and a repeat finishes; activate, delete and a creation from the world are refused while it resets.
- [x] Task 3: The seed and world options go through the config write path + tests (AC 3)
  - [x] Seed absent keeps `WorldConfig.Seed`; `null` writes null; a string writes it. A `WorldGeneration` (from `resolve_world_generation`, Story 32.2's rules and errors) is applied with `apply_world_generation`. The config is changed only when a seed is given or a generation is not None, and is saved through `ConfigFilesService(settings, world=...).save_file`, so the replaced text becomes a revision in the world's config history (saved by the Admin role); for the active world, pending config edits the save changed are dropped, as a config save does.
  - [x] A world with no `serverconfig.json` that is given a seed or options gets the config its first start would write (`main`: the template with `VS_CFG_*`; another world: `build_new_config`), with the changes, written as a new file (nothing to keep in history).
  - [x] `config_unreadable` is checked before anything changes (the save's place is read from the config, so it is needed for every reset; a missing file means the default save).
  - [x] Tests: each seed form; options and play style written as Story 32.2 writes them; a revision listed in the world's config history holding the old text; no change and no revision with neither; a missing config with a seed; a failed config write answers step `config` after the save moved, and a repeat finishes.
- [x] Task 4: `POST /worlds/{id}/reset` + tests and README (AC 3, 4, 6)
  - [x] `WorldResetRequest` (`extra="forbid"`): `confirm` (a string; left out answers `WORLD_CONFIRM_MISMATCH`, as delete does), `seed` (`StrictStr | None`, absent told apart through `model_fields_set`), `play_style`, `world_options` (as `WorldCreateRequest`), `keep_old_save: StrictBool = True`. Admin (`RequireAdmin`). Order: 404 for an unknown world, 422 for options, the busy refusals (409 with `reason`), 422 `WORLD_CONFIRM_MISMATCH`, 409 `WORLD_SAVE_OUTSIDE`. Answers 200 with the list as `GET /worlds` gives it, `world_id` and `old_save` (the backup's path in the world's data folder, or null when deleted or there was none). `WORLD_RESET_FAILED` answers 500 with `step`.
  - [x] Route tests: a reset end to end; seed forms and options; 422s; 409s with `reason`; Monitor 403; no key 401; `world_id` that is not listed 404; the `seed` field absent versus null.
  - [x] README, Worlds section: a short paragraph on resetting a world.
- [x] Task 5: Docker check: a reset world starts and makes a new save (AC 7)
  - [x] Build this branch's image as `vss-323-*` and run it on a scratch data folder with a copy of the installed game 1.22.7 (read only from the root checkout's `data/server`); start the world so it has a save, stop, reset it with a new seed and an option, start again: the game logs a new save with the new seed and reports the option; the old save is in `BackupSaves/`. File operations inside the container or through the API. Record what was run and seen below. Remove only the containers, images and folders made for it.
- [ ] Task 6: Validation (AC 8)
  - [ ] `just check` green; record the counts; move the story to review.

## Dev Notes

### What the game does (Story 32.1's research)

The game reads `WorldConfiguration` (and `Seed`, `PlayStyle`) only when it creates a save. A reset removes the save, so the next start creates a new one from the config: that is why the save moves first and the config is written after (ADR-3 decision 6). Mods, `ModConfig/`, `Playerdata/` (whitelist, bans, roles), `serverconfig.json`'s other keys and logs are not touched. Player inventories and positions live in the save, so they start fresh with it.

### Where things are

- Validation: `resolve_world_generation`, `apply_world_generation`, `WorldOptionInvalidError`, `WorldOptionsUnavailableError` (`services/world_generation.py`).
- Delete flow to mirror: `delete_world`, `WorldProtectedError`, `WorldConfirmMismatchError`, `creation_running()`, `creation_sources()`, `WorldSaveOutsideError`, `build_new_config`, `read_config`, `write_config` (`services/world_create.py`).
- Busy checks: `ServerService.world_switch()`, `world_copy_running`, `WorldSwitchBlockedError` and its reasons (`services/server.py`); `mods_busy()`, `WorldFolders`, `config_paths`, `require_registry`, `save_registry`, `activate` (`services/world_service.py`).
- Save location rules: `services/server_config_paths.py` (`DEFAULT_SAVE_FILE`).
- Config history: `ConfigFilesService.save_file` (`services/config_files.py`), `ConfigHistory` (`services/config_history.py`); routes `PUT /config/files/...` hold `config_write()` and call `drop_pending_edits_changed_by_save`.
- Entity Spawning: `EntitySpawningStore`, `EntitySpawningWatcher` (`services/entity_spawning.py`); the server's watcher is `ServerService.entity_spawning`.
- `BackupSaves/` is never touched by disk cleanup (`services/disk_cleanup.py`).

### Guardrails

- Tests in the same commit as each task; no suppressions; no new dependency; `just` for every command.
- Nothing changes on a refusal: every refusal is decided before the first file operation, and again under the lock.
- `services/mods.py` and the mod code are Story 32.4's; this story only calls `mods_busy()`.
- Docker check on throwaway `vss-323-*` containers and images only; the maintainer's `data/` and dev stack are not touched.
- Commit types: `docs(story-32.3)` for the story; `refactor(story-32.3/task-1|2|3)` (no user reaches the service before the route); `feat(story-32.3/task-4)` (release note: "an admin can reset a world through the API"); `test(story-32.3/task-5)`; `chore(story-32.3/task-6)`.

### References

- `_bmad-output/planning-artifacts/architecture/epic-32-making-and-remaking-worlds.md` (ADR-3, facts "Saves and per-world state")
- `_bmad-output/planning-artifacts/epics.md` (Epic 32, Story 32.3)
- `_bmad-output/implementation-artifacts/32-1-the-api-reads-the-games-world-options.md`, `32-2-a-new-world-takes-a-play-style-and-world-options.md`
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**Docker check (Task 5, AC 7; 2026-12-18, about 9:00 to 9:10 PM ET).** Image `vss-323-check` built from this branch at Task 4's commit `e4202d84` (`docker build -t vss-323-check .`, the amd64 base under emulation), container `vss-323-check` (`-p 127.0.0.1:9323:8080`, `VS_DEBUG=true`, its own Admin and Monitor keys) on a scratch data folder in the session scratchpad holding a copy of the installed game 1.22.7 (`data/server` and `vsmanager/current_version` copied read only from the root checkout). The maintainer's `data/` and dev stack were not touched. File checks ran inside the container (`docker exec`). Container, image and scratch folder were removed afterwards. Game log times below are the game's, in UTC (02:05 UTC is 9:05 PM ET).

- `POST /worlds` `{"name": "Reset check", "start_from": "blank", "seed": "3231"}`, activated and started: "Using world seed: 3231", "Create new save game data. Playstyle: surviveandbuild", "Dedicated Server now running"; `Saves/` held `default.vcdbs` with `-wal` and `-shm`, and `vsmanager/worlds/reset-check/entity_spawning.json` existed.
- While the game ran, `POST /worlds/reset-check/reset` `{"confirm": "reset-check", "seed": "3232"}`: 409 `WORLD_RESET_BLOCKED`, `reason` `game_running`, message "Stop the game server before resetting the world it runs". With the Monitor key: 403.
- Stopped (the game checkpointed the WAL: only `default.vcdbs`, 10 MB, remained). A marker file put into `Cache/`; MD5 sums of every file in `Mods/`, `Playerdata/` and `Logs/` taken. `POST /worlds/reset-check/reset` `{"confirm": "reset-check", "seed": "3232", "world_options": {"daysPerMonth": "6", "temporalStorms": "rare"}}`: 200, `old_save` `BackupSaves/default-before-reset-20261219T020546Z.vcdbs`, `reset_at` `2026-12-19T02:05:46.482513Z`. Inside the container: `Saves/` empty, the 10 MB save in `BackupSaves/` under that name, `Cache/` empty, every MD5 sum unchanged, `serverconfig.json` `Seed` `3232` and `WorldConfiguration` `{"daysPerMonth": "6", "temporalStorms": "rare"}`, a revision in `vsmanager/worlds/reset-check/config-history/serverconfig.json/`, and `entity_spawning.json` gone. The console showed `World "Reset check" was reset`.
- Started again: **"Using world seed: 3232"**, **"Create new save game data. Playstyle: surviveandbuild"**, "Dedicated Server now running"; a new `Saves/default.vcdbs` (4 KB with a 1.7 MB WAL). `/worldconfig daysPerMonth` answered "daysPerMonth currently has value: 6", `/worldconfig temporalStorms` "temporalStorms currently has value: rare".

### Implementation decisions

### Completion Notes List

### File List
