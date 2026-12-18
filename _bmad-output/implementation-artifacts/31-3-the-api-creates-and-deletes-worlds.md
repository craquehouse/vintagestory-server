# Story 31.3: The API Creates and Deletes Worlds

Status: review

<!-- Implements Epic 31 ADR-4 and ADR-5 decisions 4 and 5, with ADR-6's remaining codes (FR404 to FR408, FR410, FR411, FR414). Builds on Story 31.2 (merged in PR #303, 93ef7a3c). Bead: epic VSS-7t7o. Branch story/31-3-the-api-creates-and-deletes-worlds; the PR targets main. API only: the web comes in Story 31.4. -->

## Story

As an **administrator**,
I want **to create a world blank, with another world's mods, or as a full copy**,
so that **I can test without touching the primary world**.

## Acceptance Criteria

1. **Given** `POST /worlds` with `blank`, **then** 202, and the world becomes `ready` with the config ADR-4 decision 5 describes: the primary's settings, its own name, seed or none, `WhitelistMode` on and `ServerName` marked (FR404, FR407).
2. **Given** `mods` from another world, also a running one, **then** the new world has its mod files and `mods.json`, so each mod keeps its enabled state, and its `ModConfig/` unless `copy_mod_config` is false (FR405; ADR-4 decision 7). A source in a mod operation answers 409 `WORLD_BUSY`.
3. **Given** `copy` of a stopped world, **then** everything ADR-4 decision 7 lists is copied and nothing else. The running world answers 409 `WORLD_SOURCE_RUNNING` (FR406).
4. **Given** the template's `"/data/serverdata/Mods"`, a relative `Mods`, an entry inside another world, a save inside the source and a save outside every world, **then** each is rewritten, kept, dropped or refused as ADR-4 decision 6 says, and no new world's config names another world's folder (FR408).
5. **Given** `copy_players_from`, **then** that world's whitelist, bans and roles are copied; without it the whitelist is on and empty (FR407).
6. **Given** too little free space, a second creation, a failure part way, or a manager killed during a creation, **then** ADR-4 decisions 3 and 4 hold and no other world changes (FR414).
7. **Given** `DELETE /worlds/{id}`, **then** the primary, the active world and a world being created answer 409 `WORLD_PROTECTED`, a wrong `confirm` answers 422, and otherwise the world's folders are removed as ADR-5 decisions 4 and 5 say (FR410).
8. **Given** a new world, **then** player notes show as in every other world and it has no player history (FR411; ADR-4 decision 8).
9. **(Quality gates.)** `just check` green.

## Tasks / Subtasks

- [x] Task 1: Ids, the new config and its paths + tests (AC 1, 4, 5)
  - [x] `new_world_id(name, registry, settings)` in `services/world_registry.py` or a new `services/world_create.py`: lower-case, every run of characters outside `[a-z0-9]` becomes `-`, `-` stripped at both ends, cut to 32 characters (and stripped again), `world` when nothing is left. Unique: not an id in the registry, not in `retired_ids`, and no folder `data_dir/worlds/<id>` or `vsmanager_dir/worlds/<id>` on disk (a hand-made folder); otherwise `-2`, `-3`... with the base cut so the whole stays 32 characters. `main` is never given to a new world.
  - [x] `build_new_config(...)` (ADR-4 decision 5), for `blank` and `mods`: start from the primary's `serverconfig.json` (lenient parse, `parse_config_text`); when it has none or it does not parse, from the template with its `VS_CFG_*` overrides (add a public `ConfigInitService.build_config() -> dict` that returns what `initialize_config` would write, and make `initialize_config` use it; no copy of the override code). Then set `WorldConfig.WorldName` = the world's name, `WorldConfig.Seed` = the seed given or `null`, `WorldConfig.SaveFileLocation` = `null`, `WhitelistMode` = `2` (on; `game_config.WHITELIST_MODE_CHOICES`), `ServerName` = the primary's (or template's) `ServerName` + ` - <name>`. Create `WorldConfig` if it is missing.
  - [x] For `copy`: the source's own file, changing only `ServerName` (` - <name>` added to the source's), `WhitelistMode` (2) and the paths below.
  - [x] `rewrite_paths(config, settings, source_data_dir, new_data_dir, registry)` (ADR-4 decision 6), resolving as `find_shared_path` does (`ModPaths` against `settings.server_dir`, `SaveFileLocation` against `settings.data_dir`, `os.path.realpath`):
    - a `ModPaths` entry inside the source's data folder (for `blank` and `mods`, the primary's, since the config came from it) becomes the same relative place in the new world, written absolute (`/data/serverdata/Mods` → `/data/worlds/<id>/Mods`);
    - an entry inside any other world's data folder (listed, or any folder under `data_dir/worlds/`, or `serverdata` when that is not the source) is dropped;
    - any other entry (`Mods`, the game's own folder; a custom absolute path) is kept, shared;
    - `SaveFileLocation` inside the source becomes the same path relative to the new world (written as `worlds/<id>/<rest>`, relative to `/data` as the game reads it); inside another world: dropped to `null` for `blank`/`mods` (already `null`) and refused for `copy` like outside; outside every world (a custom path): `copy` is refused with 409 `WORLD_SAVE_OUTSIDE` before any copying.
    - Then `find_shared_path` on the result, with the new world in the registry, must find nothing (ADR-4 decision 6's re-check), or the creation fails with error `paths_shared`.
  - [x] Write the config durably (`durable_files.write_atomically`), as JSON with 2-space indent (the game reads and rewrites it; comments in the primary's file are lost, which is accepted: say so in the docstring).
  - [x] Tests: ids (spaces, accents, symbols, all-symbol names, 40-character names, a taken id, a retired id, a hand-made folder, `main`); the blank config from a primary config, from the template with a `VS_CFG_*` override when the primary has none, and from an unparseable primary; seed given and not; `WhitelistMode` 2 also when the primary's is 1; every path case of AC 4, for `blank` and `copy`, including a `..` and a symbolic link.
- [x] Task 2: Creating a world in the background + tests (AC 1, 2, 3, 5, 6, 8)
  - [x] `POST /worlds` body (`extra="forbid"`): `name` (required; `check_name`, unique ignoring case: 409 `WORLD_NAME_TAKEN`), `start_from` (`blank | mods | copy`), `source` (required for `mods` and `copy`, forbidden for `blank`; a listed `ready` world, else 404 `WORLD_NOT_FOUND` or 409 `WORLD_BUSY`), `seed` (string or null, `blank` and `mods` only), `copy_mod_config` (bool, `mods` only, default true), `copy_players_from` (a listed `ready` world, `blank` and `mods` only, default none). A field given for the wrong kind answers 422 `VALIDATION_ERROR`.
  - [x] Refusals before anything is written, in this order: invalid registry 502 `WORLDS_INVALID`; another creation running 409 `WORLD_BUSY` (one at a time, ADR-4 decision 1); `copy` of the active world while a game process lives or it starts or stops 409 `WORLD_SOURCE_RUNNING`; `mods` or `copy` of the active world while a mod operation runs (`mod_operation_running()` / `mod_update_running()`) 409 `WORLD_BUSY`; `copy` with a save outside every world 409 `WORLD_SAVE_OUTSIDE`; free space (`shutil.disk_usage(settings.data_dir).free`) below the bytes to copy + 1 GiB 409 `WORLD_DISK_SPACE` (ADR-4 decision 3; the bytes are measured over exactly what will be copied, in a thread).
  - [x] Then, without an `await` between the last check and the write: add the world to the registry in state `creating` (`created_at` now, `source` `{start_from, world_id}`, sizes null) and answer 202 with the `GET /worlds` data plus `"world_id": "<new id>"`. The work runs in a background task (keep a handle so tests can await it, as `wait_for_size_measurements`).
  - [x] The work (ADR-4 decisions 4 and 7), in a thread, into `data_dir/worlds/.incoming-<id>/` and `vsmanager_dir/worlds/.incoming-<id>/`:
    - `blank`: the config; with `copy_players_from`, that world's `Playerdata/playerswhitelisted.json`, `playersbanned.json` and `playerdata.json` (each only if present).
    - `mods`: as blank, plus every file in the source's `Mods/` whose name `ModStateManager.is_archive_name` accepts (`.zip`, `.zip.disabled`; not folders, not `.cs`), the source's state `mods.json` and `mods/` (the modinfo cache), and with `copy_mod_config` its `ModConfig/`. Not `mod-updates.json`. Files come from the source world's folders, never the download cache.
    - `copy`: the source's data folder except `Logs/`, `Cache/`, `Backups/`, `BackupSaves/`, then the new config over its `serverconfig.json`; its state folder except `players/history.json`, `config-history/` and `pending-config-edits.json`. `shutil.copytree(..., symlinks=True)` so links are copied as links, never followed.
    - Then the path re-check (Task 1), then rename both `.incoming-<id>` folders to `<id>`, then the registry entry becomes `ready`. Then measure its size in the background (31.2's `_measure_in_background`).
  - [x] A source that changes under a `mods` or `copy` (beyond ADR-4 decision 2): for `mods` of the active world, compare the source's `mods.json` bytes before and after the copy and check no mod operation ran; if either changed, the creation fails with error `source_changed`. For `copy` of the active world, a start is refused while the copy runs (next item).
  - [x] `ServerService.start_server` (and restart, and the auto-start path through it) refuses while a full copy of the active world runs, as it does during an install: a new `ServerService.world_copy_running` flag set by the creation, and `RuntimeError(ErrorCode.WORLD_BUSY)` mapped by the server router to 409 like `INSTALLATION_IN_PROGRESS`. Check how the router maps `INSTALLATION_IN_PROGRESS` and do the same.
  - [x] On any failure in the work: remove both `.incoming-<id>` folders, set the entry to `failed` with `error` a short code (`copy_failed`, `paths_shared`, `source_changed`, `no_space`, `config_failed`), log `world_create_failed` with the code and the exception type (no paths, no contents). No other world's folder or registry entry changes (FR414).
  - [x] Tests (AC 1, 2, 3, 5, 8): each kind end to end through the route with worlds made in `tmp_path`, awaiting the task: the new world's folders and config; mods with an enabled and a disabled mod keep both states (`mods.json` and the `.zip.disabled` name); `ModConfig/` copied and not with `copy_mod_config: false`; `mod-updates.json` not copied; a `.cs` file and a folder in `Mods/` not copied; `copy` copies the save and `Playerdata` and leaves out each excluded folder and state item; `copy_players_from` copies the three files, and without it no player file exists and `WhitelistMode` is 2; the new world has no `players/history.json` and `PUT/GET /players/notes` work the same with it active (AC 8); `mods` from the running active world (a fake live process) succeeds.
  - [x] Tests (AC 6): too little space (patch `shutil.disk_usage`) 409 with nothing written; a second `POST` while the first's task is held (an `asyncio.Event` in a patched copy step) 409 `WORLD_BUSY`; a failure part way (patch the copy to raise after writing some files) leaves no `.incoming-*`, the entry `failed` with its code, and every other world's files unchanged (compare file lists and bytes); `copy` of the running active world 409 `WORLD_SOURCE_RUNNING`; a mod operation on the source 409 `WORLD_BUSY`; a start during a full copy of the active world is refused.
- [x] Task 3: Deleting a world + tests (AC 7)
  - [x] `DELETE /worlds/{id}?confirm=<id>` (Admin). 404 `WORLD_NOT_FOUND`; 409 `WORLD_PROTECTED` for the primary, the active world, a world in state `creating`, and a world that is the source of a running creation; 422 `WORLD_CONFIRM_MISMATCH` when `confirm` is missing or is not the id. A `failed` world can be deleted.
  - [x] Order (ADR-5 decision 5): rename `data_dir/worlds/<id>` (for `main`: `data_dir/serverdata`) to `data_dir/worlds/.deleting-<id>` and `vsmanager_dir/worlds/<id>` to `vsmanager_dir/worlds/.deleting-<id>` (missing folders are skipped); then write the registry without the entry (for `main`, also add `main` to `retired_ids`, ADR-5 decision 4); then remove both `.deleting-<id>` folders in a background thread. If a rename fails, undo the one that succeeded and answer 500 `WORLDS_WRITE_FAILED`; if the registry write fails, rename the folders back and answer 500. Answers 200 with the `GET /worlds` data.
  - [x] Tests: each refusal with nothing changed; a wrong and a missing `confirm`; a delete removes both folders and the entry and leaves every other world's files unchanged; deleting `main` once it is neither primary nor active retires its id (a new world named "Main" gets `main-2`); a failed world can be deleted; a registry write failure puts the folders back.
- [x] Task 4: Recovery at start + tests (AC 6, 7)
  - [x] In `prepare_worlds`, after the registry is read and valid: remove every `data_dir/worlds/.incoming-*` and `vsmanager_dir/worlds/.incoming-*` folder; set every world still `creating` to `failed` with error `interrupted` and write the registry once; for every `.deleting-<id>` folder, remove the entry `<id>` from the registry if it is still listed (a crash between the rename and the registry write) and then remove the folder. Log each (`world_incoming_removed`, `world_create_interrupted`, `world_delete_finished`). With an invalid registry, nothing is removed (the registry cannot say which world a folder belongs to).
  - [x] Tests: each leftover kind is cleaned; a `creating` world becomes `failed` with `interrupted`; a `.deleting-x` whose entry is still listed is removed from the list; nothing is touched with an invalid registry; a hand-made folder `data_dir/worlds/other` that is not a leftover is never touched.
- [x] Task 5: The README (AC 9)
  - [x] README "Worlds": creating (the three kinds, what each copies, whitelist on, `ServerName` marked, the seed, free space), deleting (the confirm, what cannot be deleted, main's id retired), what happens if the manager stops part way, and the new error codes.
- [x] Task 6: Validation (AC 9)
  - [x] `just check` green; record the counts in the Debug Log.
  - [x] Mutation checks, **restoring each file from a copy, never `git checkout`** (31.2's lesson): drop the path rewrite of `/data/serverdata/Mods`; drop the disk space check; skip removing `.incoming-*` on failure; skip the `creating` → `failed` recovery; allow deleting the active world. A test fails each time.
  - [x] Docker check (record in the Debug Log, times in ET): rebuild the dev stack from the branch; create a `blank` world, a `mods` world from main while main runs, and a `copy` of main after stopping it; for each, read its `serverconfig.json` (`ModPaths`, `WhitelistMode` 2, `ServerName`, `WorldName`), switch to it, start the game (`--dataPath worlds/<id>`, the mods it should have are loaded, the copy loads main's world), stop. Delete each, then switch back to main and start it. The dev data already has the hand-made world `test` from Story 31.2; delete it through the API as part of the check.

## Dev Notes

### What this story is and is not

It adds `POST /worlds` and `DELETE /worlds/{id}`, the copy work behind them, recovery at start, and the codes `WORLD_BUSY`, `WORLD_SOURCE_RUNNING`, `WORLD_SAVE_OUTSIDE`, `WORLD_DISK_SPACE`, `WORLD_PROTECTED`, `WORLD_CONFIRM_MISMATCH`. No web UI (Story 31.4). Promoting a mod list onto an existing world stays deferred (maintainer, 2026-12-17).

Commit types: `feat(story-31.3/task-N)` for creating (Tasks 1 and 2 may be one commit if Task 1 has nothing a user can reach alone: then `refactor` for Task 1's helpers with their tests, `feat` for Task 2) and deleting (Task 3); `refactor` or `feat` for recovery (Task 4: it is what a user notices after a crash, so `feat`); `docs` for the README; `chore` for validation. Tests in the same commit as the code.

### Decisions made here (review them)

- **A full copy of the active world blocks starting the game** until it finishes (`WORLD_BUSY` on start). ADR-4 decision 2 needs a stopped source but says nothing about a start during the copy; without this, a start could change the save mid-copy.
- **A `mods` copy from the active world fails with `source_changed`** if its `mods.json` changed or a mod operation ran during the copy, rather than holding every mod's lock for the length of the copy.
- **Only `main`'s id is retired on delete** (ADR-5 decision 4 says so for main). Other ids can be used again once their world is deleted.
- **Making a world primary that is not `ready`** answers 409 `WORLD_BUSY` (Story 31.2 allowed it; a creating or failed world cannot be the primary new worlds take their config from). Add this to `update_world` with a test.
- **`WORLD_CONFIRM_MISMATCH`** (422) names ADR-5 decision 4's refusal, which has no code in ADR-6.
- **The new config is written as plain JSON**, so comments in the primary's file are not carried over.

### Where things live

- Story 31.2 built: `services/world_registry.py` (file, rules, `check_name`, `new_registry`, `move_main_state`, `retired_ids`), `services/worlds.py` (`world_for`, `prepare_worlds`, `set_registry`, `current_registry`), `services/world_service.py` (`list_worlds`, `activate`, `update_world`, `find_shared_path`, `_save`, `_measure_in_background`, `wait_for_size_measurements`), `routers/worlds.py` (`_translate`, `_REFUSALS`, `_data`), `services/durable_files.py`, `ServerService.world_switch()`, `mods.mod_operation_running()`, `mod_updates.mod_update_running()`.
- New code: put creation and deletion in a new `services/world_create.py` (and `world_delete` there or in `world_service.py`) so `world_service.py` stays readable. Import cycles stay lazy as before (`services/mods.py` and `server.py` import `worlds`).
- The registry rule "the active world is `ready`" (31.2) already stops a switch to a `creating` world; `activate` refuses `world_creating` while any creation runs.
- `ConfigInitService` (`services/config_init_service.py`): `_load_template`, `_collect_env_overrides`, `_apply_overrides` are private; Task 1 adds the public `build_config()`.
- The template (`templates/serverconfig-template.json`) has `"ModPaths": ["Mods", "/data/serverdata/Mods"]`, `WorldConfig.Seed`/`SaveFileLocation` null, `WorldName` "A new world", `WhitelistMode` 0.
- Server router: find where `INSTALLATION_IN_PROGRESS` from `start_server` becomes a 409 and map `WORLD_BUSY` the same way.

### Concurrency

- Creation and the registry: every registry change still happens without an `await` between read and write (31.2's rule). The background task changes the entry only at the end (`ready` or `failed`), synchronously.
- Creation vs switch: `activate` already refuses `world_creating`. Creation vs delete: a creating world and a creation's source are protected. Creation vs rename: allowed; the new name is used for the entry, but the config keeps the name it was created with (rename never touches the config, ADR-5 decision 3).
- Copy work runs in `asyncio.to_thread`; the event loop must stay free (no blocking copy on it).

### Guardrails

- No suppressions. Tests use public functions; for state that is private, `monkeypatch.setattr(obj, "name", ...)` as earlier tests do.
- No log line holds a path inside a world or file content; world ids and names may be logged (ADR-1 decision 7).
- Never follow a symbolic link out of a world while copying (`symlinks=True`).
- Never delete a folder that is not a `.incoming-*` or `.deleting-*` leftover or the named world's own folder.

### Testing

- `just test-api -k world` while working; `just check` before review.
- Races: to test an operation queued behind a held lock or a held task, start it with `asyncio.create_task(..., eager_start=True)` so it runs its checks before the woken waiter (31.2 review).
- Mutation checks: copy the file first and copy it back (Story 31.2 lost uncommitted fixes to `git checkout`).

### Previous story (31.2) learnings

- The reviewer found a real race in the lock handling (`asyncio.Lock.locked()` is False while a woken waiter has not run). Anything that checks and then waits must check again after the wait.
- Start-up order matters: `prepare_worlds` runs before `ensure_data_directories`; recovery (Task 4) goes inside `prepare_worlds`.
- A test that looks for "test" in output can match the `tmp_path` (`pytest-of-.../test_...`); look for specific markers.
- `ApiResponse` drops only the top-level `error`; nested nulls stay.

### References

- `_bmad-output/planning-artifacts/architecture/epic-31-world-profiles.md` (ADR-4, ADR-5 decisions 4 and 5, ADR-6 decision 3; ADR-1 decision 2 for names)
- `_bmad-output/planning-artifacts/prd.md` FR404 to FR408, FR410, FR411, FR414
- `_bmad-output/implementation-artifacts/31-2-the-api-keeps-a-list-of-worlds-and-switches-between-them.md` (Dev Agent Record and Review)
- `project-context.md` (tests in the same commit; commit format; no suppressions; error shape)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-12-18, at `537beb9c`): exit 0; API 5168 passed (5083 before the story), web 4612 passed, every script test passed, lint and typecheck clean. With Task 6's race test, API 5169.
- Mutation checks (2026-12-18), each file restored from a copy: a `ModPaths` entry inside the source kept instead of rewritten (17 tests fail); no disk space check (1); `.incoming-*` not removed on failure (1); no `creating` → `failed` at start (1); the active world deletable (1). Dropping the second round of checks after the size measurement first failed no test; `test_two_creations_racing_through_the_size_check_make_one_world` (Task 6) now fails without it.
- Docker check (2026-12-18, 8:36 to 8:40 AM ET, dev stack rebuilt from this branch at `be341c8f`, game 1.22.7). With main running: `mods` "Mods Test" became `ready` with main's 7 mod archives, `mods.json`, the modinfo cache and `ModConfig`, no save; `blank` "Blank Test" with `copy_players_from: main` and a seed became `ready` with only its config and the three player files; `copy` of main answered 409 `WORLD_SOURCE_RUNNING`. Their configs: `ServerName` "<main's> - <name>", `WhitelistMode` 2, `ModPaths` `["Mods", "/data/worlds/<id>/Mods"]`, `WorldName` the name, the seed given or null, port 42420. Main stopped: `copy` "Copy Test" was created; a start during it answered 409 `WORLD_BUSY`; it became `ready` with the save, `Mods`, `ModConfig`, `Playerdata`, `Macros`, `WorldEdit` and no `Logs`/`Cache`/`Backups`/`BackupSaves`; config as main's with only `ServerName`, `WhitelistMode` and the mods path changed. Each was switched to and started: `--dataPath worlds/<id>`, "now running"; "Found 10 mods" for the mods world and the copy (7 of main's plus the game's 3), 3 for the blank world, which made a new save. Deleting the active world and main (primary) answered 409 `WORLD_PROTECTED`, a wrong confirm 422 `WORLD_CONFIRM_MISMATCH`; the three new worlds and Story 31.2's hand-made `test` were deleted, leaving `data/worlds` empty and `vsmanager/worlds` with only `main`. Main was switched back to and started (`--dataPath serverdata`, 10 mods), then stopped.

### Implementation decisions

- **Task 1** (`refactor`: nothing reaches it until Task 2's route). `services/world_create.py` holds `new_world_id`, `build_new_config`, `build_copy_config`, `rewrite_paths`, `check_new_config` and `write_config`. The path logic is shared with the switch check: `world_service.py`'s `find_shared_path` is split into `WorldFolders` (whose data folder a path is in), `config_paths` and `shared_path_in`, and `_realpath` became the public `resolve_path`; the 31.2 switch tests pass unchanged. `ConfigInitService.build_config()` returns the template with its `VS_CFG_*` overrides, and `initialize_config` uses the same code.
- When the primary (or a copy's source) has no `serverconfig.json` that parses, the template is the starting point and **main** counts as its source for the path rewrite, since the template names `/data/serverdata/Mods`.
- A `SaveFileLocation` for `blank` and `mods` is always `null`; for `copy`, one inside the source moves with it (written relative to `/data`), and anything else (another world's folder, a custom path, or a path under `/data` outside every world) refuses the copy with `WORLD_SAVE_OUTSIDE`.

- **Task 2:** `create_world` checks, measures the bytes to copy in a thread, then **checks again** (another creation, the source running, a mod operation, the name, the id) before it adds the entry, since anything may start during that await (31.2's lesson). Options that do not fit the kind are FastAPI's 422 (the body's model validator), as unknown fields are; the story's "422 `VALIDATION_ERROR`" would need a handler the app does not have. A refused start during a full copy answers 409 `WORLD_BUSY` from `start_server` and `restart_server`, mapped in the server router beside `INSTALLATION_IN_PROGRESS`.
- A full copy leaves out `players/history.json` and also `players/history.unreadable-*` (damaged history kept beside it), as both are player history.
- `world_service.py`: `_registry`, `_save`, `_folder_size`, `_measure_in_background` and `_mod_operation_running` became public (`require_registry`, `save_registry`, `folder_size`, `measure_in_background`, `mods_busy`) for `world_create.py`; `folder_size` also counts a single file. `wait_for_size_measurements` (31.2) and `wait_for_creation` now wait only for unfinished tasks of the running loop: a task finished on another test's closed loop could stay in the set and made the old `while _size_tasks:` loop spin forever.

- **Task 3:** `delete_world` has no `await` before its background removal, so its checks and the registry write cannot interleave with a switch or a creation. A leftover `.deleting-<id>` of an earlier delete of the same id answers 409 `WORLD_BUSY` rather than being removed in the request. The protection is checked before `confirm`, so a protected world says why even without a confirm.

- **Task 4:** `recover_leftovers` lives in `world_registry.py` (with the `.incoming-` and `.deleting-` prefixes, which `world_create.py` now imports), so `worlds.py` keeps its light imports. It never removes the active or primary world's entry even if a `.deleting-` folder names it, and retires `main` if a delete of main is finished at start. The registry is written only when recovery changed it.

### Completion Notes List

- Every acceptance criterion has its tests: AC 1, 5, 8 (`test_world_create.py` `TestBlank`, `test_world_create_config.py`), AC 2 (`TestMods`), AC 3 (`TestCopy`), AC 4 (`test_world_create_config.py` `TestRewritePaths`, `TestBuildNewConfig`), AC 6 (`TestRefusalsAndFailures`, the racing test, `test_world_registry.py` `TestRecoveryAtStart`), AC 7 (`test_world_delete.py`, recovery), AC 9 (`just check`).
- The dev data no longer has Story 31.2's hand-made world `test`: the Docker check deleted it through the API.

### Review

Delegated review (Antigravity `gemini-4-neon`, thought level medium, read-only, 2026-12-18): **changes requested**. All six findings were fixed in `refactor(story-31.3/review)` (not `fix`: never released); `just check` green afterwards (API 5177, web 4612). Each fix was mutation-checked (file restored from a copy): without it, its new test fails.

- **High, fixed:** a world deleted and created again under the same id while its `.deleting-<id>` folder was still being removed would have been dropped from the list by recovery at the next start. `new_world_id` now treats `.deleting-<id>` and `.incoming-<id>` (and dangling links) as taken, and `recover_leftovers` drops an entry only when that world's live folders are gone.
- **High, fixed:** `create_world` built its plan (the active world it watches, the primary's config) before measuring sizes and did not check the sources again after that await, so a switch or a delete of the source meanwhile went unnoticed. After the measurement it now refuses with `WORLD_BUSY` if the active or primary world changed, and checks again that every source exists and is `ready` (`WORLD_NOT_FOUND` if deleted). Tests hold the measurement and switch or delete meanwhile.
- **Medium, fixed:** only the `source` was protected from deletion during a creation, not `copy_players_from`. The creation now records every world it reads (`creation_sources()`); a test holds a real creation and tries to delete both (replacing a test that stubbed the protection).
- **Medium, fixed:** recovery removed `.deleting-*` folders before the registry was written, so a failed write could leave an entry with no folders. `recover_leftovers` now returns the folders, and `prepare_worlds` removes them after the write, keeping those of worlds still listed when the write fails.
- **Low, fixed:** `Path.exists()` misses dangling links; `new_world_id` and `delete_world` use `os.path.lexists`.
- **Low, fixed:** `folder_size` guards the `stat()` of a single file that disappears after it was listed (a mod removed during the measurement would have answered 500).

### File List

- Review: `api/src/vintagestory_api/services/world_create.py`, `services/world_registry.py`, `services/worlds.py`, `services/world_service.py`; `api/tests/test_world_create_config.py`, `test_world_delete.py`, `test_world_registry.py`

- Task 6: `api/tests/test_world_create.py`
- Task 5: `README.md`
- Task 4: `api/src/vintagestory_api/services/world_registry.py`, `services/worlds.py`, `services/world_create.py`; `api/tests/test_world_registry.py`
- Task 3: `api/src/vintagestory_api/services/world_create.py`, `routers/worlds.py` (`DELETE /worlds/{id}`); `api/tests/test_world_delete.py` (new)
- Task 2: `api/src/vintagestory_api/services/world_create.py`, `services/world_service.py`, `services/server.py` (`world_copy_running`), `routers/worlds.py` (`POST /worlds`), `routers/server.py`, `models/errors.py`; `api/tests/test_world_create.py` (new)
- Task 1: `api/src/vintagestory_api/services/world_create.py` (new), `services/world_service.py`, `services/config_init_service.py`; `api/tests/test_world_create_config.py` (new)
