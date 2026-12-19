# Story 32.3: The API Resets a World

Status: review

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
- [x] Task 6: Validation (AC 8)
  - [x] `just check` green; record the counts; move the story to review.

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

**Docker check (Task 5, AC 7; 2026-12-18, about 9:00 to 9:10 PM ET).** Image `vss-323-check` built from this branch at Task 4's commit `e4202d84` before the rebase onto main; `88f54953` after it (`docker build -t vss-323-check .`, the amd64 base under emulation), container `vss-323-check` (`-p 127.0.0.1:9323:8080`, `VS_DEBUG=true`, its own Admin and Monitor keys) on a scratch data folder in the session scratchpad holding a copy of the installed game 1.22.7 (`data/server` and `vsmanager/current_version` copied read only from the root checkout). The maintainer's `data/` and dev stack were not touched. File checks ran inside the container (`docker exec`). Container, image and scratch folder were removed afterwards. Game log times below are the game's, in UTC (02:05 UTC is 9:05 PM ET).

- `POST /worlds` `{"name": "Reset check", "start_from": "blank", "seed": "3231"}`, activated and started: "Using world seed: 3231", "Create new save game data. Playstyle: surviveandbuild", "Dedicated Server now running"; `Saves/` held `default.vcdbs` with `-wal` and `-shm`, and `vsmanager/worlds/reset-check/entity_spawning.json` existed.
- While the game ran, `POST /worlds/reset-check/reset` `{"confirm": "reset-check", "seed": "3232"}`: 409 `WORLD_RESET_BLOCKED`, `reason` `game_running`, message "Stop the game server before resetting the world it runs". With the Monitor key: 403.
- Stopped (the game checkpointed the WAL: only `default.vcdbs`, 10 MB, remained). A marker file put into `Cache/`; MD5 sums of every file in `Mods/`, `Playerdata/` and `Logs/` taken. `POST /worlds/reset-check/reset` `{"confirm": "reset-check", "seed": "3232", "world_options": {"daysPerMonth": "6", "temporalStorms": "rare"}}`: 200, `old_save` `BackupSaves/default-before-reset-20261219T020546Z.vcdbs`, `reset_at` `2026-12-19T02:05:46.482513Z`. Inside the container: `Saves/` empty, the 10 MB save in `BackupSaves/` under that name, `Cache/` empty, every MD5 sum unchanged, `serverconfig.json` `Seed` `3232` and `WorldConfiguration` `{"daysPerMonth": "6", "temporalStorms": "rare"}`, a revision in `vsmanager/worlds/reset-check/config-history/serverconfig.json/`, and `entity_spawning.json` gone. The console showed `World "Reset check" was reset`.
- Started again: **"Using world seed: 3232"**, **"Create new save game data. Playstyle: surviveandbuild"**, "Dedicated Server now running"; a new `Saves/default.vcdbs` (4 KB with a 1.7 MB WAL). `/worldconfig daysPerMonth` answered "daysPerMonth currently has value: 6", `/worldconfig temporalStorms` "temporalStorms currently has value: rare".

**`just check` (Task 6, 2026-12-18, about 9:15 PM ET, at `f9b15f86` before the rebase onto main; `2b5b9c9f` after it):** exit 0. API 5372 passed (5301 at Story 32.2's last commit; 71 added: 9 for Task 1, 40 for Tasks 2 and 3, 17 route, plus the parametrized cases), web 4833 passed, script tests passed, ruff, Prettier and pyright clean.

### Implementation decisions

- **A module of its own, `services/world_reset.py`.** It imports `world_create` (confirm and save errors, `build_new_config`, `creation_sources`) and `world_service`; the "being reset" mark lives in `world_service` (`resetting()`, `reset_running()`), so `activate`, `delete_world` and creation can check it without a circular import.
- **Locks.** The active world is reset inside `ServerService.world_switch()` (the lifecycle lock, refused at once while the game runs, starts, stops or installs; the reasons keep the switch's names). A start asked for during the reset waits for the lock and then starts the reset world. Another world is reset without the lifecycle lock, so a game running a different world is not held up; while it resets, a switch to it answers `WORLD_SWITCH_BLOCKED` `world_resetting` (a new switch reason), its delete and a creation from it `WORLD_BUSY`, and a second reset `WORLD_RESET_BLOCKED` `reset_running`. Every check runs again right before the world is marked, with no `await` between; the file work runs in a worker thread.
- **Reasons.** Besides ADR-3's cases: `world_not_ready` (a failed world has nothing to reset), `creation_source` covers both a creation reading the world and a full copy of the active world, and `config_unreadable` (the config exists but does not parse, so the save's place is unknown). Mod operations are checked only for the active world, the only one they run on.
- **Order of refusals:** unknown world (404, before the options are read), options (422), busy (409), `confirm` (422), save outside (409). A left-out `confirm` answers `WORLD_CONFIRM_MISMATCH`, as delete does, not a validation error.
- **The old save** is found as the game finds it (`Saves/default.vcdbs` when `SaveFileLocation` is null, else against the data directory) and must be inside the world's own folder (`WorldFolders.owner`), else `WORLD_SAVE_OUTSIDE`. The backup name uses the save's own stem and suffix with the UTC time to the second, `-2`, `-3`... when the name or any companion name is taken. Each file moves by one rename. `old_save` in the answer is the save's new path in the world's data folder.
- **Config.** Written only when a seed is given (`model_fields_set` tells a left-out `seed` from `null`) or a play style/options are; through `ConfigFilesService(settings, world=...).save_file`, so the revision goes into that world's own `config-history/` and the file keeps its mode, owner and byte order mark. `ConfigFilesService` gained an optional `world` for this. For the active world, pending config edits the save changed are dropped, as a config save does. A world with no config given a seed or options gets the config its first start would write, as a new file.
- **`reset_at`** is left out of `worlds.json` while None (`Field(exclude_if=...)`), so a manager from before this story still reads a registry with no reset; one with a reset would be refused by it as "does not parse" (the registry model forbids unknown fields), which is a downgrade only.
- **Entity Spawning:** the active world's watcher forgets its record in memory too (`EntitySpawningWatcher.forget()`), so Game Settings does not show the old save's value.
- **Failure and repeat.** A failed step answers 500 `WORLD_RESET_FAILED` with `step` (`save`, `cache`, `config`, `state`, `record`), logged without paths. A repeat finishes: companions left without their save still move, an empty `Cache/` is fine, the config is written from the then current file.

### Completion Notes List

- AC 1: Task 2 (`_take_save`, `_empty_cache`); service tests check every other file in the data folder is unchanged; Docker check (MD5 sums of `Mods/`, `Playerdata/`, `Logs/` unchanged).
- AC 2: `keep_old_save: false` deletes the save and companions (service and route tests).
- AC 3: Task 3; each seed form in service and route tests, options validated by Story 32.2's `resolve_world_generation` (422s tested), the revision in the world's config history; Docker check.
- AC 4: every reason tested with nothing changed; the primary reset; `WORLD_CONFIRM_MISMATCH`; `WORLD_SAVE_OUTSIDE` for three outside places; Docker check (409 `game_running`).
- AC 5: `entity_spawning.json` removed (and forgotten in memory for the active world), `players/history.json` kept, `reset_at` in the record and `GET /worlds`.
- AC 6: route test; Docker check (Monitor 403).
- AC 7: Task 5, the Docker check above: the reset world started with the new seed and options and made a new save.
- AC 8: `just check` green.
- Open, not in this story: a reset that stops after the save moved but before its companions moved, then repeated, puts the companions under a later time stamp than the save, so SQLite would not pair them if the backup were restored by hand (the game checkpoints the WAL at a clean stop, so the companions are normally gone already, as the Docker check saw). Restoring a backup is not a feature of this story.

### Code Review (2026-12-18)

Reviewer: Gemini Helium (thought level high), read only; verdict "approve with fixes". Each finding was checked against the code first; all held. The rule applied (ADR-3 decision 6): every check that can refuse a reset runs in `_plan`, before the save moves, so a refusal changes nothing. Each fix has a test that failed before it.

1. **(Medium) A `SaveFileLocation` naming a folder in the world** (`worlds/test/Saves`, or the world's folder): `WorldFolders.owner` accepted it, so a kept save moved all of `Saves/` into `BackupSaves/`, and a deleted one hit `IsADirectoryError` (500). **Fixed:** `_check_save_files` refuses when the save or a companion that exists is not a regular file (by `lstat`), with 409 `WORLD_RESET_BLOCKED` reason `save_not_a_file`. Not `WORLD_SAVE_OUTSIDE`: the save is inside the world, and that message ("is outside its folder") would mislead; `WORLD_RESET_BLOCKED` carries a reason and its own message. Tests: `test_a_save_that_is_a_folder` (both places, kept and deleted), `test_a_companion_that_is_a_folder`.
2. **(Medium) A `serverconfig.json` the config write path refuses** (a link outside the world, or a new text over `CONFIG_FILE_MAX_BYTES`) passed the plan, then the save moved and `Cache/` was emptied before `save_file` refused it: 500 at step `config`, and every repeat failed there. **Fixed:** when the reset replaces the file, `_check_config_savable` runs the save's own path rules (`target_for_history`), checks it is a regular file and checks the new text (`check_text`, which applies the size limit) in `_plan`; a refusal is 409 `WORLD_RESET_BLOCKED` reason `config_not_savable`. The text checked is the text written (`_ConfigChange.text`). Tests: `test_a_config_that_links_outside_the_world`, `test_a_config_too_large_to_save`, and `test_a_config_that_links_outside_is_fine_when_it_is_not_written` (no seed or options: the file is not written, so it is not checked).
3. **(Low) `world_options: {}` with no play style or seed rewrote `serverconfig.json`** and added a revision. **Fixed:** `resolve_world_generation` is unchanged (unavailable options still answer 422), and `_config_change` returns None when the changed config's text is the same as before, so nothing is written and history gains nothing; this also covers a seed equal to the current one. Tests: `test_changes_that_change_nothing_leave_the_config_alone` (empty generation; the same seed), route `test_empty_options_change_nothing` (options available).
4. **(Low) A new `serverconfig.json` for a world with no data folder** failed with `FileNotFoundError` (500 at `config`). **Fixed:** `_write_config` makes the parent first, as world creation and the first start do. Test: `test_a_world_with_no_data_folder_gets_its_config`.
5. **(Low) `BackupSaves` as a link outside the world** let the rename carry the save out of the world; a save that is a link moved or deleted only the link. **Fixed:** a save or companion that is a link is `save_not_a_file` (finding 1's check); when the save is kept and there are files to move, a `BackupSaves` that exists and is not a real folder (a link, or a file, which would also have failed `mkdir` part way) is refused with reason `backup_saves_not_a_folder`. A reset without `keep_old_save` does not use `BackupSaves`, so it is not refused for it. Tests: `test_a_save_that_is_a_link` (kept and deleted), `test_backup_saves_that_links_outside_the_world`, `test_backup_saves_that_is_a_file`, `test_backup_saves_does_not_matter_when_the_save_is_deleted`.
6. **(Low, tests)** Added `test_the_primary_with_no_config_gets_the_template` (`main` with no config, a seed and a play style: the template, no revision), `test_a_failed_state_step_names_the_step` (`WORLD_RESET_FAILED` step `state`, after the save moved, no `reset_at`), and finding 3's tests. The first two cover code that was already right, so they passed before.
7. **(Nit)** The Debug Log's `e4202d84` and `f9b15f86` were from before the rebase onto main; it now names `88f54953` and `2b5b9c9f` beside them.

Considered and not changed:

- **Async mod operations do not check a running reset.** A reset never touches `Mods/`, `ModConfig/` or `mods.json`, and the busy check at the reset's start already refuses while a mod operation runs on the active world; `services/mods.py` is Story 32.4's.
- **The web's `WorldSwitchReason` type** lacks `world_resetting`; Story 32.5 adds the web for resets.
- **Companions after a repeated reset** get a later time stamp than their save: disclosed in the Completion Notes, unchanged.

`just check` after the review (2026-12-18, about 9:18 PM ET): exit 0. API 5391 passed (19 added), web 4833 passed, script tests passed, ruff, Prettier and pyright clean.

**Re-check (2026-12-18, Gemini Helium, thought level high): approve with fixes.** All seven findings resolved. Fixed after it, each with a test that failed first:

- The config pre-check also refuses a `serverconfig.json` whose resolved name does not end in `.json` (a link to `serverconfig.bak`), as a save does, so the save never moves for a config that cannot then be written.
- A `serverconfig.json` that is a link to nothing is refused as `config_unreadable`, not read as "no config" and replaced.
- "No change" is decided with sorted keys, so the play style's own values in another key order rewrite nothing.

Not changed: re-checking the save files just before they move. Between the plan and the move, the world is marked as being reset (and the active world holds the lifecycle lock with the game stopped), so only something changing the folder outside the manager could race it.

### File List

- `README.md` (modified: Worlds section, resetting a world)
- `api/src/vintagestory_api/models/errors.py` (modified: `WORLD_RESET_BLOCKED`, `WORLD_RESET_FAILED`)
- `api/src/vintagestory_api/routers/worlds.py` (modified: `POST /worlds/{id}/reset`, `reset_at`)
- `api/src/vintagestory_api/services/config_files.py` (modified: optional `world`)
- `api/src/vintagestory_api/services/entity_spawning.py` (modified: `forget()`)
- `api/src/vintagestory_api/services/server.py` (modified: switch reason `world_resetting`)
- `api/src/vintagestory_api/services/world_create.py` (modified: messages for reset, refusals while a world resets)
- `api/src/vintagestory_api/services/world_registry.py` (modified: `reset_at`)
- `api/src/vintagestory_api/services/world_reset.py` (new; review: save, `BackupSaves` and config checks in the plan, no-op config changes, data folder made)
- `api/src/vintagestory_api/services/world_service.py` (modified: `reset_at` in the view, the resetting mark, `activate` refusal)
- `api/tests/test_world_reset_pieces.py` (new)
- `api/tests/test_world_resetting.py` (new; review tests added)
- `api/tests/test_worlds_reset_router.py` (new; review test added)
- `api/tests/test_worlds_router.py` (modified: `reset_at` in the expected answer)
- `_bmad-output/implementation-artifacts/32-3-the-api-resets-a-world.md` (new)
