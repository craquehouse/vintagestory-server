# Story 32.4: The API Copies a Mod List Onto the Active World

Status: review

<!-- Implements Epic 32 ADR-4 (decision 1 confirmed by the maintainer, 2026-12-18). FR421, FR422. Branch story/32-4-the-api-copies-a-mod-list-onto-the-active-world; the PR targets main. API only; Story 32.6 builds the web on it. Stories 32.2 and 32.3 change world creation and reset in parallel: this story stays in the mod code and does not touch world_create.py or the worlds router. -->

## Story

As an **administrator**,
I want **to copy the mods I tested in another world onto the active world**,
so that **the primary world gets exactly the tested set**.

## Acceptance Criteria

1. **Given** `GET /mods/compare?from=<id>`, **then** it lists each difference as ADR-4 decision 2 says, with a fingerprint, for Admin and Monitor (FR421).
2. **Given** `POST /mods/copy-from` with the fingerprint and chosen slugs, **then** each chosen change is made from the source's files, keeping `source`, `source_url` and `asset_id`, and unchosen ones are not (FR422; ADR-4 decision 3).
3. **Given** `copy_mod_config`, **then** the source's `ModConfig/` files overwrite the active world's and none is deleted.
4. **Given** a changed list since the compare, **then** 409 `MODS_CHANGED` and nothing changes.
5. **Given** another mod operation, **then** refused as other mod changes are; **given** the game running, **then** the copy works and a restart is required; stopped, no restart is required (ADR-4 decision 4).
6. **Given** a failure part way, **then** the answer names the changes made and `mods.json` matches the folder (ADR-4 decision 5).
7. `just check` green.

## Tasks / Subtasks

- [x] Task 1: Read another world's mod list and compare it with the active world's + tests (AC 1)
  - [x] New module `services/mod_copy.py`. `read_world_mods(world)` reads the source world's `mods.json` and `Mods/` **without writing anything**, giving the list a rescan of that world would give: an entry whose file is not in `Mods/` is left out; an archive in `Mods/` without an entry is read (`modinfo.json`) and listed as source `folder`, unless unreadable or its mod ID is already listed. A missing `mods.json` is an empty list; an unreadable or invalid one raises `SourceModsUnreadableError` (never read as "no mods", which would make every mod a removal).
  - [x] Path safety: an entry's file name must be a plain archive name (no `/`, `\`, `..`, NUL, not `.`; `Path(name).name == name`; `.zip` or `.zip.disabled`), and the file a regular file, not a symlink. Anything else is left out and logged (`mod_copy_source_entry_skipped`).
  - [x] `compare(active_entries, source_entries)`: matched by mod ID ignoring case (as the mod lock does); `added` (only in the source), `removed` (only in the active world), `version` (both, other version), `enabled` (same version, other enabled state). Each difference carries the slug, a display name, and both sides (`file`, `version`, `enabled`, `source`, `source_url`, `asset_id`; null for the missing side). Sorted by slug.
  - [x] `fingerprint(...)`: SHA-256 over a canonical JSON of the active world id, the source world id, both lists (file, slug, version, enabled, source, source_url, asset_id; not `installed_at`) and each source file's size and modification time.
  - [x] Tests: each kind; case-insensitive match; missing entry file; unlisted archive; duplicate mod ID; unsafe names (`../x.zip`, `a/b.zip`, symlink, folder); missing and corrupt `mods.json`; fingerprint stable, and changed by any list change or a source file change.
- [x] Task 2: `GET /mods/compare?from=<world id>` + tests (AC 1)
  - [x] In `routers/mods.py`, any role. Validates `from`: `WORLDS_INVALID` (502) when `worlds.json` cannot be used; `WORLD_NOT_FOUND` (404) for an unknown world; `MODS_COPY_SAME_WORLD` (400, new) for the active world itself; `WORLD_BUSY` (409) for a world not `ready`; `MODS_SOURCE_UNREADABLE` (409, new) for an unreadable source `mods.json`.
  - [x] Answer: `from`, `active`, `differences`, `fingerprint`, `has_mod_config` (the source has a `ModConfig/` folder).
  - [x] Tests: Admin and Monitor 200, no key 401; each refusal; differences as the service gives them.
- [x] Task 3: Apply chosen changes onto the active world in `ModService.copy_from` + tests (AC 2, 5, 6)
  - [x] `ModService.copy_from(source_mods_dir, changes, *, other_operation_running, ...)`: refuses with `ModsBusyError` while any mod's lock is held or an update check or update all runs. Synchronous after the busy check, like `rescan`: no other mod operation can start or interleave, which is how it holds the mod lock (ADR-4 decision 4).
  - [x] `added`: the source file is copied in through a working file and a rename (`_copy_and_record`, now taking `enabled`), under the source's file name (with `.disabled` when the source entry is disabled), keeping the source entry's `source`, `source_url` and `asset_id`; refused if the name is taken (ADR-8) or the archive is not that mod.
  - [x] `version`: the active mod's file is swapped for the source's through `_apply_version_change` (atomic, rolled back on failure), with the source's provenance, the source's file name and the source's enabled state.
  - [x] `enabled`: `enable_mod` / `disable_mod` (rename). `removed`: `remove_mod`.
  - [x] Stops at the first failure; answers the changes made and the failed change (slug, change, code, message). Always rescans the active world's folder afterwards (`sync_state_with_disk`), so `mods.json` matches the folder. A restart is required only while the game runs and something changed.
  - [x] Tests: each kind keeps provenance; unchosen changes untouched; a stopped game needs no restart, a running one does; a failure part way (a taken file name, a source file gone) stops there, names the changes made, and the state matches the folder; busy refusal.
- [x] Task 4: `copy_mod_config` + tests (AC 3)
  - [x] Copies every regular file under the source's `ModConfig/` into the active world's `ModConfig/`, same relative path, each through a temporary file in the target folder and a rename; deletes none; skips symlinks; runs after the mod changes, only when they all succeeded.
  - [x] Tests: files overwritten and added, nested folders, an active-only file kept, a symlink skipped, nothing copied when a mod change failed.
- [x] Task 5: `POST /mods/copy-from` + tests + README (AC 2 to 6)
  - [x] Admin only; body `from`, `fingerprint`, `slugs`, `copy_mod_config` (default false), extra fields refused. Validates `from` as the compare does; refuses with `WORLD_BUSY` (409) while a creation reads from the active world (`creation_sources()`), `MODS_BUSY` (409) while another mod operation runs; recomputes the comparison and answers 409 `MODS_CHANGED` (new) when the fingerprint differs, changing nothing; a slug that is not a difference is 400 `VALIDATION_ERROR`.
  - [x] Once the copy starts the answer is 200 with `copied` (each made change), `failed` (null, or the change that failed with its code and message), `mod_config_files` (files copied) and `pending_restart`: an error response always means nothing changed.
  - [x] Tests: Monitor 403; success with a stopped and a running game; `MODS_CHANGED`; busy; creation from the active world; unknown slug; failure part way through the route.
  - [x] README Worlds section: a short paragraph on comparing and copying a mod list.
- [x] Task 6: Validation (AC 7)
  - [x] `just check` green; move the story to review.

## Dev Notes

### What the code gives (checked at `1629619e`)

- `ModService` (`services/mods.py`) is the active world's singleton; `get_mod_service()` builds it from `active_world(settings)`. Its state is `mods.json` keyed by file name (`ModStateManager`, `services/mod_state.py`).
- The mod lock is the `_busy` set of lower-cased mod IDs; `mod_operation_running()` reports it, and a world switch refuses meanwhile. `rescan` and `delete_unused_file` are "synchronous after the busy check" (`_refuse_while_mods_busy`), which this story follows: no `await` from the check to the end, so nothing interleaves.
- `enable_mod`, `disable_mod`, `remove_mod` each require a restart only while `_server_running`. `_copy_and_record` and `_apply_version_change` do not; `copy_from` requires one at the end when something changed and the game runs.
- `_apply_version_change` takes a `_Replacement` (source, link, asset ID) from Story 28.4; its new file name is the archive's name, so it gains optional `name` and `enabled` overrides for a disabled source file.
- `world_create.py`: a `mods` world copies `Mods/*.zip(.disabled)`, `mods.json`, `mods/` and `ModConfig/`. `creation_sources()` names the worlds a running creation reads; a creation from the active world fails with `source_changed` if its mods change, so the copy refuses while one runs (ADR-4 decision 4).
- `worlds.world_for(settings, id)` gives a world's `data_dir` and `state_dir`; `world_service.require_registry()` raises `WorldsInvalidError`.

### Decisions in this story

- **The source list is what a rescan of the source would give**, read without writing to the source. A hand-made test world or one whose `mods.json` lags its folder still compares as the game would load it.
- **An error response means nothing changed.** Once changes start, the answer is 200 and says what was copied and what failed (ADR-4 decision 5).
- **Synchronous copy.** As `install_archive` already copies on the event loop, the copy runs synchronously so the busy check covers it whole and the source world cannot be switched or deleted mid-copy. Mod archives are small; the cost is a blocked loop for the copy's duration.
- **The fingerprint covers the world ids**, so a world switch between compare and apply answers `MODS_CHANGED`.
- **The fingerprint does not cover `ModConfig/` contents or changes to the active folder not yet rescanned** (ADR-4 decision 3 asks only that the two mod lists be unchanged); a hand change to either between compare and apply is copied over or rescanned as it is.

### Testing

Service tests build `ModService` on `tmp_path`, as `test_mod_unused_files.py` does; router tests set a registry with `set_registry` and override `get_settings`, `get_mod_service` and `get_mod_update_service`, as `test_world_delete.py` and `test_mod_unused_files.py` do.

### References

- `_bmad-output/planning-artifacts/epics.md` "Story 32.4"
- `_bmad-output/planning-artifacts/architecture/epic-32-making-and-remaking-worlds.md` "Facts Checked in the Code" (Mods) and ADR-4
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5)

### Debug Log References

- `just check` (2026-12-18): API 5311 passed, web 4833 passed, lint, typecheck and script tests green. `just semgrep`: 0 findings.
- After the code review (2026-12-18): `just check` API 5392 passed, web 4833 passed; `just semgrep` 0 findings.

### Completion Notes List

- `GET /mods/compare?from=<id>` (any role) and `POST /mods/copy-from` (Admin) in `routers/mods.py`; validation and orchestration in `services/mod_copy.py`; the file work in `ModService.copy_from` (`services/mods.py`), reusing `_copy_and_record` (now with `enabled`) and `_apply_version_change` (now with `name` and `enabled` overrides), `enable_mod`, `disable_mod` and `remove_mod`; mod settings in `services/mod_config_copy.py`.
- The other world's list is read as a rescan would read it, without writing anything to that world: an entry whose file is gone is left out, and an unlisted archive is listed as `folder`. An entry whose file name is not one plain `.zip`/`.zip.disabled` name, or whose file is a symlink or not a regular file, is left out and logged. A corrupt `mods.json` is refused (`409 MODS_SOURCE_UNREADABLE`) rather than read as "no mods".
- New error codes: `MODS_CHANGED` (409), `MODS_COPY_SAME_WORLD` (400), `MODS_SOURCE_UNREADABLE` (409). A slug that is not a difference is `400 VALIDATION_ERROR`; a creation from the active world is `409 WORLD_BUSY`; another mod operation is `409 MODS_BUSY`.
- An error response always means nothing changed. Once the copy starts, the answer is 200 with `copied`, `failed` (slug, change, code, message; slug and change are null for a mod settings failure), `mod_config_files` and `pending_restart`. The state is rescanned at the end in every case.
- The copy is synchronous after its busy check, as `rescan` is: nothing can interleave with it, which is how it holds the mod lock, and the other world cannot be switched or deleted mid-copy. The cost is that the event loop is blocked while the files are copied (as `install_archive` already does).
- The mod settings are copied only when every mod change succeeded. A restart is required if anything changed (mods or settings) while the game runs.
- Out of scope, noted: the active world's mod update records (`ModUpdateStore`) are not changed by a copy; the next update check refreshes them, as after a rescan.

### Code Review (2026-12-18)

Reviewer: Gemini Helium (thought level high). Verdict: changes required. Each finding was checked against the code before it was fixed; each fix has a test that failed before it.

1. **(Medium) The settings copy's cleanup could hide its error.** Confirmed: when `into.mkdir()` fails because a file is in the folder's place, `working.unlink(missing_ok=True)` raises `NotADirectoryError`, which escaped as a 500. Fixed: the working file is removed by `_remove_working`, which logs and never raises, so the copy answers `MOD_FILE_WRITE_FAILED` in the 200 answer. Tests: `test_mod_config_copy.py::test_a_file_in_place_of_a_target_folder_is_the_error_reported`, `TestThroughTheCopy::test_a_file_in_place_of_a_target_folder_is_a_failure_not_an_error`.
2. **(Medium) A failed save inside a step left `mods.json` stale and no restart.** Confirmed: `enable_mod`, `disable_mod` and `remove_mod` change the state in memory before `save()`, so the final sync saw no difference. Fixed: `copy_from` saves the state after the sync whenever a step ran (a failure there is logged), and compares a snapshot of the mods directory (name, inode, size, mtime) from before and after: if it changed, or cannot be read, a restart is required while the game runs, even when the step failed. Tests: `test_mod_copy_service.py::TestAfterAFailedSave` (2), `TestRestart::test_a_failed_step_that_changed_no_file_needs_no_restart`.
3. **(Medium) An archive that zipfile cannot read raised.** Confirmed with a real broken deflate stream (`zlib.error`). Fixed: `ModStateManager.read_modinfo_or_none` catches and logs any exception, as `_read_new_archive` does; the comparison skips and logs such an archive, and the copy fails that step with `MOD_FILE_INVALID` and stops. Tests: `test_mod_copy.py::TestReadWorldMods::test_an_unreadable_unlisted_archive_is_left_out`, `test_mod_copy_service.py::TestFailurePartWay::test_an_unreadable_source_archive_fails_the_step_and_stops`.
4. **(Low) A symlinked source `Mods/`, and an unguarded `stat()`.** Confirmed. Fixed: a symlinked `Mods/` lists nothing (logged); an `OSError` from `stat()` skips the file (logged). Tests: `TestReadWorldMods::test_a_symlinked_mods_folder_is_not_read`, `test_a_file_gone_while_it_is_read_is_left_out`.
5. **(Low) A gone entry hid a present file differing only in case.** Confirmed: `listed` came from every entry's name, casefolded. Fixed: only entries whose own name is in the listing, compared exactly, as the sync does. Test: `TestReadWorldMods::test_an_entry_whose_file_is_gone_hides_no_other_file`.
6. **(Low) The settings copy followed symlinks on the target side.** Confirmed. Fixed: a file whose target folder (the active `ModConfig/` itself or any folder below it) is a symlink is skipped and logged; the working file is removed first and opened with `x` (O_EXCL), so it is never written through a symlink. Tests: `test_mod_config_copy.py::test_never_writes_through_a_symlinked_target_folder`, `test_never_writes_through_a_symlinked_target`, `test_never_writes_through_a_left_over_working_file`.
7. **(Low) The busy checks came after reading the other world.** Confirmed. Fixed: `copy_onto_active` refuses a creation from the active world and a running mod operation before `compare_with`; the fingerprint check stays after. Test: `test_mod_copy_router.py::TestCopy::test_a_busy_world_is_refused_without_reading_the_other_world`.
8. **(Low) With a mod ID listed twice, the copy could change another file than the comparison showed.** Confirmed: `_active_entry` and `index_active` take the first file by name, but `remove_mod`/`enable_mod`/`disable_mod` looked the mod up again by mod ID in insertion order. Fixed: their work after the look-up moved to `_remove_entry`, `_enable_entry` and `_disable_entry`, which take the entry; the copy passes the entry `_active_entry` resolved. The public methods and routes are unchanged. Tests: `test_mod_copy_service.py::TestDuplicateModIds` (2).

Considered and not changed: the fingerprint does not cover `ModConfig/` contents or active-folder changes not yet rescanned (ADR-4 does not require it; noted in Dev Notes); the copy stays synchronous (deliberate, as `rescan` and `install_archive`); `enabled` in `mods.json` is trusted as `sync_state_with_disk` trusts it; the `refactor` commit types stay.

**Re-check (2026-12-18, Gemini Helium, thought level high): approve.** All eight findings resolved. One optional point taken: a source `Mods/` folder that is a symlink, or cannot be listed, is now refused with `409 MODS_SOURCE_UNREADABLE` instead of being read as empty, which would have shown every active mod as a removal. Left as they are: the saves and folder snapshots that run even when a first step failed before changing anything (harmless), `remove_cached_modinfo` with a mod ID listed twice (from before this story), and small logging and test notes.

### File List

- `api/src/vintagestory_api/services/mod_copy.py` (new)
- `api/src/vintagestory_api/models/mods.py`
- `api/tests/test_mod_copy.py` (new)
- `api/src/vintagestory_api/routers/mods.py`
- `api/src/vintagestory_api/models/errors.py`
- `api/tests/test_mod_copy_router.py` (new)
- `api/src/vintagestory_api/services/mods.py`
- `api/tests/test_mod_copy_service.py` (new)
- `api/src/vintagestory_api/services/mod_config_copy.py` (new)
- `api/tests/test_mod_config_copy.py` (new)
- `README.md`
- `api/src/vintagestory_api/services/mod_state.py`
