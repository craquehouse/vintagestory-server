# Story 34.3: The API Imports a Modpack Into the Active World

Status: done

<!-- Implements Epic 34 ADR-3 decisions 5 to 9. FR440, FR441, FR444. Branch story/34-3-the-api-imports-a-modpack-into-the-active-world, from adba4c76 (the head of story/34-2-the-api-reads-and-previews-a-modpack, in review): see Dev Notes. API only; Story 34.6 adds the web's import dialog, Story 34.4 a new world from a pack. -->

## Story

As an **administrator**,
I want **to apply the parts of a modpack I chose**,
so that **the world gets them safely**.

## Acceptance Criteria

1. **Given** `POST /mods/modpack/import` with the pack, the fingerprint and chosen mod IDs, **then** each chosen change is made in mod ID order from the mod database (install, change version, enable, delete), including an offered substitute release (FR440; ADR-3 decision 5). A choice the preview would not allow (a mod not on the mod database, a `same` mod, a blocked setting, an unknown mod ID or key) is refused before anything changes.
2. **Given** a fingerprint no longer current, **then** 409 `MODS_CHANGED` and nothing changes; **given** another mod operation or a world busy, **then** refused as copy-from is (`MODS_BUSY`, `WORLD_BUSY`) (FR440).
3. **Given** chosen settings, **then** each is written atomically inside `ModConfig` after its sha256 matches, an overwritten file is first copied under `ModConfig/.modpack-backup-<timestamp>/`, and a key that would leave `ModConfig` (422 `MODPACK_SETTING_PATH`) or a mismatching digest (422 `MODPACK_SETTING_MISMATCH`) refuses the import before anything changes, mods included (FR441; ADR-3 decision 6).
4. **Given** a failure part way, **then** the answer names what was done, what failed (with the reason) and what was not tried, and `mods.json` matches the folder; a restart is required only while the game runs (FR444).
5. **Given** a Monitor key, **then** 403.
6. **Given** a throwaway Docker stack, **then** a pack exported as RiftLauncher writes it imports into a world and the game starts with its mods (Docker check, recorded in the story).
7. `just check` green.

## Tasks / Subtasks

- [x] Task 1: The mod service holds every mod for an import, fetches releases, and applies a list of changes with settings + tests (AC 1, 2, 4)
  - [x] `ModService.hold_every_mod()`: while held, every other mod operation is refused (single-mod operations with `MOD_OPERATION_IN_PROGRESS`, rescan, unused-file delete and copy-from with `MODS_BUSY`), `mod_operation_running()` is true (so a world switch, reset or creation is refused), the update check fills no asset ID; refused itself while any mod's lock is held.
  - [x] `ModService.fetch_release(slug, release)`: a validated archive of that release (cache or download), as a version change acquires one; writes nothing in `Mods/`.
  - [x] `ModService.copy_from` becomes a thin wrapper over `apply_changes(steps, *, restart_reason, write_settings, ...)`, the same apply path (steps in order, stop at the first failure, settings only after every step succeeded, state synced and saved, restart only while the game runs); `ModCopyStep` describes a file from anywhere (another world, or a release fetched into the cache). Copy-from's behaviour and answers do not change.
  - [x] Tests: the hold refuses each kind of operation and is refused while busy; `fetch_release` validates and caches; `apply_changes` with a settings writer (runs after the steps, not after a failure, its error reported with its count); copy-from's tests still pass.
- [x] Task 2: Write chosen settings safely under a world's `ModConfig` + tests (AC 3)
  - [x] `services/modpack_settings.py`: `check_setting_paths(mod_config, keys)` refuses before anything changes a key that is not a safe relative path or whose path passes a symlink or a non-folder on the way, or whose place is a symlink or a folder (`MODPACK_SETTING_PATH`); a digest mismatch is `MODPACK_SETTING_MISMATCH`.
  - [x] `write_settings(mod_config, files, now)`: folders opened one segment at a time with `O_NOFOLLOW`/`O_DIRECTORY` relative to their parent's descriptor (`dir_fd`), created when missing; a file already holding the pack's bytes is left as it is (`unchanged`); an overwritten file is first copied (and checked) under `ModConfig/.modpack-backup-<UTC timestamp>/<key>`, made only when the first file is overwritten; each file written to a working file opened `O_CREAT|O_EXCL|O_NOFOLLOW` and renamed over the target within its folder's descriptor; nothing deleted. Takes any world's `ModConfig` path (Story 34.4 reuses it).
  - [x] Tests: new and overwritten files, folders created, identical files untouched, backups keep relative paths and the old bytes, two imports in one second get two backup folders, symlinked `ModConfig`/folder/file and a folder in the file's place refused, a swapped folder cannot redirect a write, a failure part way reports what was written.
- [x] Task 3: The import: checks, choices, downloads, steps and the answer + tests (AC 1 to 4)
  - [x] `models/modpack_import.py`: the request's choices and the answer (shape in Dev Notes).
  - [x] `services/modpack_import.py` `import_modpack`: busy checks as copy-from (a creation from the active world, another mod operation, an update check or update all); the fingerprint recomputed from the pack and the world's list (`MODS_CHANGED`); each chosen mod and key checked against the preview's own logic (`compare_pack`, `preview_settings`); settings paths and digests checked; all before anything changes and before the first await.
  - [x] Under `hold_every_mod`: the chosen additions and version changes looked up afresh and judged as the preview judges (`judge_lookup`, `preview_mod`): not choosable now → refused; the release to install (the pack's, or the substitute) not the one chosen → `MODS_CHANGED`; the mod database not answering → 502 `EXTERNAL_API_ERROR`; nothing changed. Then each release fetched in mod ID order; a failed download stops there (nothing changed yet, reported as the failed step).
  - [x] The fingerprint checked again, then the steps applied through `apply_changes` in mod ID order (`added` install, `version` replace, `enabled` enable, `removed` delete), then the settings; update records stored for installed and changed mods.
  - [x] Tests (service, with the mod database mocked by `respx`): each change kind, substitutes, order, refusals before anything changes, stop at the first failure with done / failed / not tried, settings not tried after a mod failure, restart only while the game runs, `mods.json` matching the folder.
- [x] Task 4: `POST /mods/modpack/import` + tests (AC 1 to 5)
  - [x] The body is a JSON object `{pack, fingerprint, mods, settings}` read as `POST /mods/modpack/preview` reads its body (size counted while reading; JSON read as JavaScript reads it); Admin only; error codes as Dev Notes.
  - [x] Tests: Monitor 403, no key 401, body limits, refusals, a preview then an import of the RiftLauncher v1.7.0-beta.16 export through both routes.
- [x] Task 5: Docker check (AC 6)
  - [x] Throwaway image and container `vss-34-3`: install the game server through the API, preview and import a pack written as RiftLauncher writes it, start the game, confirm from the logs that the mods load; record commands and evidence; remove the container, image and volumes.
- [x] Task 6: Validation and documentation (AC 7)
  - [x] Merge `story/34-2-...` if it moved past `adba4c76`; `just check` and `just semgrep` green; the import's request and answer in Dev Notes; ADR changes recorded; Dev Agent Record and File List; story to review.

## Dev Notes

### Base and scope

- **Based on Story 34.2 at `adba4c76`**, which is in review; if its branch moves, it is merged (never rebased) before this story goes to review, and the Dev Agent Record names the head merged. Story 34.1 part B (the export routes) was first kept out; since the review its join with Story 34.2 is merged here too (34.2's PR sits on 34.1's, and this story's on 34.2's): see Review Follow-ups.
- Reuses 34.2's preview logic (`services/modpack_preview.py`: `compare_pack`, `preview_fingerprint`, `judge_lookup`, `preview_mod`, `preview_settings`, `read_body`) and part A's reader (`parse_modpack`), Epic 32's apply path (`ModService.copy_from`, `services/mod_copy.py`) and its busy checks.
- Not here: a new world from a pack (34.4; the settings writer and the fetch-and-apply steps take a world's folders so it can reuse them), the web (34.6), resolving dependencies (ADR-3 decision 9: none resolved; since the review the answer reports the missing ones, `missing_dependencies`).

### Decisions this story makes (planner level; ADR-3 notes marked "Story 34.3")

1. **Fetch first, then apply on the copy-from path.** `install_mod` and `change_version` each look up, download and place in one call, holding one mod's lock. The import instead looks up and downloads every chosen release first (in mod ID order, into the shared cache, nothing in `Mods/`), then makes every change synchronously through the same apply path as copy-from (`apply_changes`): an `added` step copies the fetched archive in with source `moddb` and its asset ID, as an install places it; a `version` step swaps it in, as a version change does, with rollback. So a download failure changes nothing, and nothing can interleave with the changes. The checks are the single operations' own (`_refuse_if_installed`, `_refuse_taken_names`, the archive's mod ID and version).
2. **The whole import holds every mod** (`hold_every_mod`), from the first await to the last change, as copy-from holds them by being synchronous (Epic 32 ADR-4 decision 4).
3. **A version change installs the release enabled.** The pack lists the mod as enabled (RiftLauncher exports enabled mods, and its import reinstalls a disabled copy enabled), so the world then matches the pack. `change_version` alone keeps the enabled state.
4. **Settings are written after every chosen mod step succeeded**, as copy-from copies `ModConfig` only then; after a mod failure they are not tried and are listed as such. A file already holding the pack's bytes is left alone and listed `unchanged` (as RiftLauncher skips it). A settings failure part way keeps the files written before it.
5. **Refusals:** a choice that is not one the preview offers answers 400 `VALIDATION_ERROR` (as copy-from answers a slug that is not a difference); a key whose path is not safe 422 `MODPACK_SETTING_PATH`; a digest mismatch 422 `MODPACK_SETTING_MISMATCH`; the release offered for a mod changed since the preview (the mod database's answer is not in the fingerprint) 409 `MODS_CHANGED`, so the web previews again.

### The import's request and answer (for Stories 34.4 and 34.6)

`POST /mods/modpack/import` (Admin only; Monitor 403, no key 401). Models: `models/modpack_import.py`; built by `services/modpack_import.py` `import_modpack`; the route is in `routers/mods.py`.

**Request:** one JSON object, at most 10 MiB (`MAX_IMPORT_BODY_BYTES`: the 8 MiB pack plus 2 MiB of choices), refused by `Content-Length` first and counted while reading, as the preview takes its body. It is read as JavaScript's `JSON.parse` reads JSON (`NaN` refused). Unknown fields are refused.

```jsonc
{
  "pack": { "name": "Friends", "gameVersion": "1.22.7", "mods": [...], "settings": {...} },
                                      // the modpack file's JSON object (JSON.parse of the file the
                                      // preview was sent), read as RiftLauncher reads the file
  "fingerprint": "<64 hex>",          // the preview's (against=active)
  "mods": [                           // the chosen mods, any order; the others are left alone
    {"modid": "carryon"},             // added / version with the pack's release, enabled, removed
    {"modid": "betterruins", "version": "0.6.4"}  // required when the preview offered a substitute:
                                      // moddb.substitute.version; else omitted or the pack's version
  ],
  "settings": ["carryon.json", "ConfigureEverything/Client/RoomSize.json"]  // chosen keys
}
```

The web (Story 34.6) sends `JSON.parse(fileText)` as `pack`, the preview's `fingerprint`, and the preview rows it has checked (`chosen` by default; a `removed` row when the Admin ticks it). The fingerprint covers the pack's canonical JSON, so a pack that is not the previewed one answers `MODS_CHANGED`.

**Success** (`{"status": "ok", "data": <ModpackImportResult>}`), once changes start; the mods state matches the mods folder either way:

```jsonc
{
  "done": [                           // made, in mod ID order (ignoring case)
    {"modid": "betterruins", "change": "removed", "version": null},
    {"modid": "carryon", "change": "version", "version": "2.0.0-rc.2"},   // version: the release installed
    {"modid": "carryonlib", "change": "added", "version": "1.0.0-rc.2"}
  ],
  "failed": null,                     // or the change it stopped at:
                                      // {"modid", "change", "version", "code", "message"}; code as the single
                                      // operation answers: DOWNLOAD_FAILED, MOD_VALIDATION_FAILED,
                                      // MOD_RELEASE_NOT_DOWNLOADABLE, MOD_FILE_CONFLICT, MOD_FILE_MISSING,
                                      // MOD_ALREADY_INSTALLED, MOD_NOT_INSTALLED, MOD_VERSION_CHANGE_FAILED,
                                      // MOD_FILE_INVALID, MOD_FILE_WRITE_FAILED
  "not_tried": [],                    // chosen mod changes not made because of `failed`, in mod ID order
                                      // (after a failed download: every other chosen change, none was made)
  "settings": {
    "written": ["carryon.json"],      // created or overwritten, in key order
    "unchanged": [],                  // already held the pack's bytes; left alone
    "failed": null,                   // or {"key", "message"}: files before it stay written
    "not_tried": [],                  // after a settings failure, or every chosen key after a mod failure
    "backup_folder": "ModConfig/.modpack-backup-20261220T220230Z"  // null when nothing was overwritten
  },
  "pending_restart": true,            // only while the game runs and something changed
  "missing_dependencies": [           // information only (ADR-3 decision 9; Story 34.3 review)
    {"modid": "carryonlib", "version": "1.0.0-rc.2", "required_by": "carryon", "status": "missing"},
    {"modid": "helper", "version": "*", "required_by": "carryon", "status": "disabled"}
  ]
}
```

**`missing_dependencies`** (for Story 34.6): what the releases this import installed or changed (the `done` steps `added` and `version`) declare in their `modinfo.json` `dependencies` that is neither an enabled mod of the world after the import nor the base game (`game`, `creative`, `survival`). `modid` and `version` are as the archive declares them (`version` `""` or `"*"`: any version; versions are not compared), `required_by` is the step's `modid` (so the web can attach it to a row), `status` is `missing` (not installed) or `disabled` (installed but disabled). Mod IDs compare ignoring case; one entry per dependency and mod that needs it, sorted by mod ID then `required_by` (ignoring case). Empty when nothing was installed or changed (a failed download, only enables and removals). It never blocks or changes the import: the web shows it as a warning after the import (e.g. "carryon needs carryonlib 1.0.0-rc.2, which is not installed"). The mod database API publishes no dependencies, so the preview cannot show them beforehand.

**Refusals** (`{"detail": {"code", "message"}}`; nothing changed):

| Status | Code | When |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Not a UTF-8 JSON object with `pack`; bad choices fields; a mod chosen twice, not a row of the preview, `same`, given a version it takes none for (`enabled`, `removed`), a version change of an uploaded or linked mod, or not choosable now (e.g. `not-on-moddb`, no compatible substitute); a settings key chosen twice or not in the pack (or in a dropped settings block) |
| 422 | `MODPACK_INVALID`, `MODPACK_TOO_LARGE` | The pack as the preview refuses it (`field` names the field); a body over 10 MiB |
| 422 | `MODPACK_SETTING_MISMATCH` | A chosen file's sha256 is not its text's (`field`: `settings["<key>"]`) |
| 422 | `MODPACK_SETTING_PATH` | A chosen file cannot be written safely inside `ModConfig`: a symlink or non-folder on the way, a symlink, folder or non-file in its place, or a key inside a recovery backup folder (first segment `.modpack-backup-*`, any case; the preview marks it `blocked`) (`field`) |
| 409 | `MODS_CHANGED` | The fingerprint is not current (the world's mods changed, or another pack); or the release the mod database offers is not the one chosen (a substitute replaced, a version withdrawn): preview again |
| 409 | `MODS_BUSY` | Another mod operation, import, update check or update all runs |
| 409 | `WORLD_BUSY` | A world is being created from the active world |
| 502 | `EXTERNAL_API_ERROR` | The mod database did not answer a lookup |
| 502 | `WORLDS_INVALID` | `worlds.json` cannot be used |

**For Story 34.4:** `services/modpack_settings.py` (`check_settings`, `write_settings`) takes any world's `ModConfig` path. Fetch releases with `ModService.fetch_release(..., pins=pins)` inside `service.cache_eviction.pinned()` and apply inside the same block, so the cache's size limit cannot evict an archive before it is copied in. `ModService.fetch_release` and `ModService.apply_changes` work on whichever world the service is bound to (ADR-4 decision 3 binds one to the new world); `_look_up`, `_copy_step` and `_result` in `services/modpack_import.py` are the pieces a new-world import would share (they take the service and the comparison rows, not the active world).

### Security

- Admin only (`RequireAdmin`). Settings keys already pass RiftLauncher's key rules (no `..`, no empty segment, no backslash, no NUL); the path is still built from the segments only, checked, and written through directory descriptors with `O_NOFOLLOW`, so a folder swapped for a symlink after the checks cannot redirect a write or a backup.
- Settings texts can hold secrets: they are never logged; logs name keys and counts.

### Testing

- Mock the mod database and downloads with `respx` as `tests/test_modpack_preview_router.py` and `tests/test_mod_service.py` do; real zip archives with a `modinfo.json` (`tests/test_mod_copy_router.py` `zip_bytes`).
- Follow `tests/test_mod_copy_router.py` for the busy and restart cases.

### References

- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (ADR-3)
- `_bmad-output/planning-artifacts/epics.md`, "Story 34.3"
- `_bmad-output/planning-artifacts/prd.md`, FR440, FR441, FR444
- `_bmad-output/implementation-artifacts/34-2-the-api-reads-and-previews-a-modpack.md` ("The preview's answer")
- `_bmad-output/implementation-artifacts/32-4-the-api-copies-a-mod-list-onto-the-active-world.md` and `services/mod_copy.py` (copy-from)
- RiftLauncher `0938cdb7`: `src/domain/mods/importModpack.ts`, `src/ipc/handlers/modConfigs.ts` (skips identical files, makes the recovery folder on the first overwrite, checks the copy)
- `project-context.md`

## Review Follow-ups

The review (verdict CHANGES REQUIRED) gave 12 findings. Each was checked against the code before changing it; all but one (9, kept on purpose) were confirmed and fixed. The commits are on this branch, `refactor`/`test(story-34.3/review)`.

**Merge first.** `story/34-2-the-api-reads-and-previews-a-modpack` at `404c599e` (its join with Story 34.1: the export routes, `services/modpack_export.py`, `public_host`, `safe_open.open_folder_at`/`open_file_at`, the shared `_modpack_refusal`) merged as `eccbf652`. Conflicts: `services/safe_open.py` (this branch's `open_file_at(folder_fd, name, shown, ...)` from `30524158` and 34.2's `open_file_at(folder_fd, segments, ...)`: 34.2's kept, which also refuses an existing non-file before opening it, and the settings writer adapted to it), `models/errors.py` (both sides' codes kept). `routers/mods.py` merged cleanly: the import's 422s already go through the shared `_modpack_refusal`. `sprint-status.yaml` merged cleanly (34-1 and 34-2 done, 34-3 review, 34-5 backlog as on 34.2's branch). `just check` green before the merge was committed. The 34.2 head was checked again before handing back: still `404c599e`.

1. **High, cache eviction during the downloads (fixed).** Confirmed: every `download_release_file` runs `evict_if_needed`, which knows nothing of the import. Worse than reported: with equal access times the file just downloaded can be the one evicted, before its own check (the regression test without the fix failed on `beta` with `MOD_FILE_WRITE_FAILED`, a `FileNotFoundError` reading the archive). `CacheEvictionService.pinned()` yields `CachePins`; `fetch_release(..., pins=)` pins the cache path before acquiring it, `evict_if_needed` counts pinned files but never evicts them, and when the block ends they are released and the cache brought back under its limit. The import pins from the first download until `apply_changes` returns (and the dependency report has read the archives). Copy steps from a download say so: `ModCopyStep.from_download` makes `ModCopySourceMissingError` "Cannot install 'x': its downloaded file F is no longer in the download cache." and the invalid-file message "the downloaded file F is not that mod"; copy-from's messages are unchanged. Tests: `test_cache_eviction.py::TestPinned` (5), `test_modpack_import_router.py::TestCacheLimit` (three 600 KB releases, 1 MB limit), `test_mod_hold_every_mod.py::TestApplyChanges` (2 messages). `services/cache_eviction.py`, `services/mods.py`, `services/modpack_import.py`.
2. **Medium, the rename did not re-check its target (fixed).** `_check_unchanged` stats the target (`follow_symlinks=False`) right before `os.replace`: a symlink, folder or other non-file refuses; with a backed-up file, `(st_dev, st_ino)` must still be its own ("was replaced/removed while it was being written"); with none, it must still be absent ("was created while it was being written"). The moment between that stat and `renameat` remains; no portable call closes it (`renameat2(RENAME_NOREPLACE)` is Linux-only and not in `os`). Tests: `test_modpack_settings.py::TestReviewFollowUps` (symlink, file swapped in, file created, backed-up file removed).
3. **Medium, keys inside `.modpack-backup-*` (fixed).** `backup_key_reason` (first segment starts with `.modpack-backup-`, ignoring case for case-insensitive file systems): `check_settings` refuses with 422 `MODPACK_SETTING_PATH` before anything changes, and 34.2's `preview_setting` marks the file `blocked` against any world, empty included (`services/modpack_preview.py`, `models/modpack_preview.py` docs; 34.2's code, changed here as the brief allows). A folder of that name deeper down is an ordinary folder. Tests: `TestCheck::test_a_key_in_a_recovery_backup_folder_is_refused` (3 keys), `test_a_folder_deeper_down_named_as_a_backup_is_fine`, `test_modpack_preview.py::test_a_file_in_a_recovery_backup_folder_is_blocked` (2), `TestSettings::test_a_key_in_a_recovery_backup_folder_refuses_before_any_mod_changes`.
4. **Low, `_look_up` skipped `validate_slug` (fixed).** Worse than reported: for a link such as `https://mods.vintagestory.at/carryon` the import looked up the last segment and installed `carryon`, a choice the preview showed as `not-on-moddb`. Now judged without a request, as `lookup_rows` does, so it is refused with 400. Test: `TestRefusals::test_a_mod_id_that_is_not_a_slug_is_never_looked_up` (no lookup sent).
5. **Low, version-step update records keyed by the release's `modidstr` (fixed).** `_record_key`: the installed entry's slug for a `version` step (kept by `_apply_version_change`, as `change_version` records it), the release's `modidstr` for `added`. Test: `TestImport::test_a_version_changes_update_record_keeps_the_installed_spelling` (`CarryOn` installed, `carryon` on the mod database).
6. **Low, mod database case sensitivity (checked live, fixed).** On 2026-12-20 at about 5:24 PM ET, `GET https://mods.vintagestory.at/api/mod/carryon`, `/CarryOn` and `/CARRYON` each answered `"200"` with the same entry (`assetid` 4405, `urlalias` and `modidstr` `carryon`). Recorded in `agentdocs/vintagestory-modapi.md`. So `ModApiClient.get_mod` caches (and shares running fetches) under the lower-cased slug, still sending the spelling given. The import's test stand-in already matched ignoring case, which is the real behaviour; its comment now says so. Tests: `test_mod_lookup_cache.py::test_one_answer_is_kept_per_mod_id_whatever_its_spelling`, `TestImport::test_a_mod_id_spelled_otherwise_than_the_mod_database_installs`.
7. **Low, the working-file cleanup (fixed).** The cleanup runs only when this write created the working file, and unlinks it only while it is still that file (`(st_dev, st_ino)`). Test: `TestReviewFollowUps::test_a_working_file_that_was_not_this_writes_is_left`.
8. **Low, backups re-walked from the world folder (fixed).** `write_settings` opens `ModConfig` once (`open_folder_under(world, ["ModConfig"], create=True)`); `_Writer` opens every folder, the backup folder and each file below that descriptor (`open_folder_at`, `open_file_at`). Test: `TestReviewFollowUps::test_a_mod_config_swapped_part_way_keeps_backup_and_file_together` (`ModConfig` renamed away and a new one made while the first file is written: the backup, both files and nothing else land in the original folder).
9. **Nit, an update check started meanwhile refuses the changes (kept).** An import, like copy-from, never makes changes while an update check or update all runs; it asks before anything starts and again just before the changes, so a check started during its lookups and downloads makes it answer 409 `MODS_BUSY` with nothing changed. Kept because: copy-from refuses the same way (consistency the brief asks for); nothing has changed and the downloads stay in the cache, so trying again is quick; and the alternative, refusing update checks and update all while an import holds every mod, would add a refusal to two other routes and to the scheduled cache refresh job for a short window. Update all started meanwhile cannot change anything anyway: each of its version changes is refused while every mod is held. `test_an_update_started_meanwhile_refuses_the_changes` still pins it.
10. **Nit, no folder fsync (fixed).** The repo does fsync folders (`services/durable_files.sync_directory`, `config_files`, `player_history`), so `_sync_folder` fsyncs `ModConfig` after the backup folder is made, the backup copy's folder after the copy, and the target's folder after the rename; a failure is logged, not raised, as `sync_directory` does. Folders made on the way by `open_folder_at(create=True)` are not fsynced in their parents (as `copy_mod_config` does not). Test: `TestReviewFollowUps::test_each_folder_that_gains_an_entry_is_synced`.
11. **Nit, `open_folder_under`'s `finally` (confirmed fixed by the merge).** 34.2's `7ae6ba4a` closes every descriptor through `_close_all`, also after one fails; this branch now uses that code.
12. **Nit, tests (added).** `TestTheRequest::test_a_chunked_body_past_10_mib_is_refused_while_it_is_read` (no `Content-Length`; the test client sends the whole body first, so how early the read stops stays `read_body`'s test in `test_modpack_preview.py`) and `TestSettings::test_a_settings_failure_part_way_keeps_the_mods_and_the_files_before_it` (route level: the mod stays installed, `written`, `failed` with its message, `not_tried`, restart while the game runs, `mods.json` matching the folder).

**Dependency report (ADR-3 decision 9).** `ModMetadata.dependencies` reads `modinfo.json`'s `dependencies` (top-level key in any case, as the rest of modinfo; anything but an object declares nothing; a non-string version means any). `modpack_import.missing_dependencies` reads the archives of the `added` and `version` steps that were made, while they are still pinned, and compares with the world's mods after the apply; the answer's `missing_dependencies` is documented above. Base game IDs (`BASE_GAME_MOD_IDS`: `game`, `creative`, `survival`) come from the Docker check's log, since the repo had no list. Tests: `test_modpack_import_router.py::TestMissingDependencies` (3), `test_mod_state.py` (dependencies read, 4 malformed shapes). ADR-3 decisions 5, 6 and 9 updated (marked "Story 34.3 review").

**Not changed, for follow-up (outside this story's scope):** (a) a single install or version change has the same eviction exposure as finding 1 (its own download's eviction pass can delete the archive it just downloaded when access times tie or the archive alone is over the limit); `fetch_release`'s pins could serve `_acquire_release_archive` too. (b) Story 34.1's export lists files under `ModConfig/.modpack-backup-*` as config files it can include; such files now show as `blocked` when the pack is imported, so the export might skip those folders.

### Second review (2026-12-20, `ce6c32cf..f8d97cc8`): PASS WITH NITS

All eleven fixed findings confirmed; keeping finding 9 agreed; the merge of Story 34.2 at `eccbf652` confirmed clean. Remaining nits, none blocking, carried to a later story of the epic:

- [x] `CacheEvictionService.evict_all()` ignores pins (no caller in `api/src/` today): skip pinned files or say so in its docstring. Epic 34 join: it skips pinned files and counts them as remaining, as its docstring now says (`test_evict_all_keeps_a_pinned_file`).
- [x] `pinned()` runs `evict_if_needed()` on exit even when nothing was pinned. Epic 34 join: `CachePins.release()` says whether it held pins, and `pinned()` evicts on exit only then (`test_an_empty_block_does_not_evict_when_it_ends`, `test_a_block_that_held_pins_evicts_once_when_it_ends`).
- [x] No test for `_remove_own`'s branch where this write's working file was swapped for another before cleanup. Epic 34 join: `test_a_working_file_swapped_after_this_write_made_it_is_left` (`api/tests/test_modpack_settings.py`); it fails when the identity check is removed.
- [x] `backup_key_reason` also refuses a top-level file named `.modpack-backup-*.json`, with a message that calls it a folder. Epic 34 join: still refused (an import never writes a name the backups use), now as a file "named as a recovery backup folder" (`test_the_backup_reason_calls_a_file_a_file`).
- [x] `ModApiClient` logs `slug` with the caller's spelling on a cache hit and the lower-cased key on `mod_cache_kept_newer`. Epic 34 join: both log `slug` (the caller's spelling) and `key` (the cached entry); `_keep_mod` takes the slug (`test_the_cache_logs_name_the_spelling_and_the_key`).

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**Base and merge.** Branch made from `adba4c76` (Story 34.2 in review). Before review, `story/34-2-the-api-reads-and-previews-a-modpack` had moved: its own review commits ended at `2ef1e8dc` ("mark story 34.2 done"), and while this story was being finished a merge of `story/34-1-the-api-exports-a-modpack` into it was committed on top (`4466c9ec`). This story merged `2ef1e8dc` (merge commit `c842c195`), not `4466c9ec`, because the brief says not to merge Story 34.1 part B into this branch; merging the 34.2 head would have brought it in. Conflicts: `modpack_preview.read_body` (34.2's review made the `Content-Length` check ASCII-only and the count exact; this story had added `limit` and `what`; both kept) and `sprint-status.yaml` (34.2's side taken, then `just sprint set ... in-progress`). 34.2's review added `services/safe_open.py` "for Story 34.3"; the settings writer was then moved onto it (`30524158`), with a small public `open_file_at` split out of `open_file_under` so the old copy and the working file are opened in the folder already opened.

**RiftLauncher checked:** `0938cdb7` (`v1.7.0-beta.16`), cloned read-only into the session scratchpad: `src/domain/mods/importModpack.ts` and `src/ipc/handlers/modConfigs.ts` (its apply skips a file already holding the pack's bytes, makes the recovery folder on the first displaced file and checks each copy's digest; this story does the same).

**Checks (2026-12-20, about 5:10 PM ET, at `30524158` plus the Task 6 documents):** `just check` exit 0: API 6636 passed (82 added by this story: 13 in `test_mod_hold_every_mod.py`, 23 in `test_modpack_settings.py`, 43 in `test_modpack_import_router.py`, 3 in `test_modpack_import.py`, parametrized cases counted), web 5229 passed, every script test passed, ruff, Prettier and pyright clean (0 errors). `just semgrep`: 0 findings (280 rules, 349 files); no `nosemgrep` added. (`just install` was run first: the worktree had no web dependencies, so `lint-web` could not find Prettier.)

**Docker check (AC 6), 2026-12-20, about 5:00 to 5:04 PM ET**, on a throwaway stack built from this branch at `63ca56f5` (the import as committed; later commits change the settings writer's internals and documents only):

```bash
docker build -t vss-34-3 .
docker volume create vss-34-3-data
docker run -d --name vss-34-3 -p 19083:8080 -p 42523:42420/tcp -p 42523:42420/udp \
  -v vss-34-3-data:/data -e VS_API_KEY_ADMIN=<admin> -e VS_API_KEY_MONITOR=<monitor> \
  -e VS_API_KEY=<monitor> -e VS_DATA_DIR=/data -e UV_LINK_MODE=copy vss-34-3
curl -X POST -H "X-API-Key: <admin>" -d '{"version":"1.22.7"}' localhost:19083/api/v1alpha1/server/install
# a scratch script (urllib) posted the pack to /mods/modpack/preview, then to /mods/modpack/import
# {pack: JSON.parse(file), fingerprint, mods: the preview's chosen rows (substitute versions), settings: every choosable key}
curl -X POST -H "X-API-Key: <admin>" localhost:19083/api/v1alpha1/server/start
```

1. **The pack RiftLauncher v1.7.0-beta.16's export code wrote** (`api/tests/fixtures/riftlauncher/export/export-all.json`, against the live mod database). Preview: `betterruins` 0.4.11, `carryon` 2.0.0-rc.1 and `egocaribautomapmarkers` 4.0.3 `added`/`available`/chosen; `cafe` and `longname` `not-on-moddb`; `instruments` 2.0.0 `unavailable` with no compatible substitute (its entry now publishes `vsinstrumentsbase` for 1.21); three settings `new`. Import: 200, `done` the three mods in mod ID order, `settings.written` the three keys, `pending_restart: false` (game stopped). Game start, `server-main.log`: `Found 6 mods (0 disabled)`, `Mods, sorted by dependency: game, egocaribautomapmarkers, betterruins, carryon, creative, survival`, `Instantiated 150 mod systems from 5 enabled mods`, `External Origins in load order: ..., mod@Auto Map Markers 4.0.3 - Vintagestory 1.21-rc.zip, mod@BetterRuinsv0.4.11.zip`, `Dedicated Server now running on Port 42420 and all ips!`. `carryon` did not load: `[carryon] Could not resolve some dependencies: carryonlib@1.0.0-rc.1 - Missing` (dependencies are not resolved, ADR-3 decision 9; the pack lists none), and the two 1.21-era mods logged patch errors against 1.22.7 game assets. The fixture's versions are the export's inputs, not a pack made for 1.22.7.
2. **A pack written as RiftLauncher writes it** (`JSON.stringify(manifest, undefined, 2)`, no trailing newline) with 1.22 releases: `carryon` 2.0.0-rc.2, `carryonlib` 1.0.0-rc.2, `egocaribautomapmarkers` 5.0.3 and a changed `carryon.json`, imported **while the game ran**, with the `removed` row (`betterruins`) also chosen. Preview: `betterruins` removed (unchosen), `carryon` and `egocaribautomapmarkers` `version`, `carryonlib` `added`, `carryon.json` `differs`. Import: 200, `done` = removed `betterruins`, version `carryon` 2.0.0-rc.2, added `carryonlib` 1.0.0-rc.2, version `egocaribautomapmarkers` 5.0.3; `settings.written: ["carryon.json"]`, `backup_folder: "ModConfig/.modpack-backup-20261220T220230Z"` holding the old `carryon.json`; `pending_restart: true`. `Mods/` held exactly the three new archives and `mods.json` the same three entries (source `moddb`, asset IDs 797, 4405, 27960, enabled). A Monitor key's import: 403. After `POST /server/restart`: `Found 6 mods (0 disabled)`, `Mods, sorted by dependency: game, egocaribautomapmarkers, carryonlib, creative, survival, carryon`, `Instantiated 153 mod systems from 6 enabled mods`, `Dedicated Server now running on Port 42420 and all ips!`, no dependency error; `ModConfig/carryon.json` held the pack's text.

Cleanup: `docker rm -f vss-34-3`, `docker volume rm vss-34-3-data`, `docker rmi vss-34-3`; no `vss-34-3` container, image or volume left. The dev stack and other images (`vss-spike`, not this story's) were not touched.

**Review follow-ups (2026-12-20, about 5:10 to 5:40 PM ET).** Merged `story/34-2-the-api-reads-and-previews-a-modpack` at `404c599e` (merge `eccbf652`; see Review Follow-ups), then the fixes in `23d13dff`..`9935dfb4`. No Docker check: the fixes are covered by tests, and the import's behaviour against a real game is unchanged apart from the new answer field. `just check` exit 0 at `9935dfb4`: API 6845 passed (36 more than after the merge), web 5229 passed, every script test passed, ruff, Prettier and pyright clean (0 errors). `just semgrep`: 0 findings (280 rules, 350 files); no `nosemgrep` added.

### Implementation decisions

The planner-level decisions are in Dev Notes "Decisions this story makes" and in ADR-3 decisions 5 to 7 (marked "Story 34.3"). In short:

- **Fetch first, then apply on copy-from's path.** Under `hold_every_mod`, the chosen additions and version changes are looked up afresh (`get_mod(fresh=True)`, as installs do since VSS-g4uy) and judged by the preview's own `judge_lookup` and `preview_mod`, then each release is fetched into the download cache (`fetch_release`, which validates the archive's mod ID and version as a version change does). Only then are the changes made, synchronously, by `ModService.apply_changes`, which `copy_from` now wraps (same steps, stop at the first failure, sync and save, restart only while the game runs). An addition is placed as an install places it (`_copy_and_record` with source `moddb` and the entry's asset ID); a version change through `_apply_version_change` with rollback. So `install_mod` and `change_version` are not called: their own lock and download per call would leave the list half changed by a later download failure and let other operations interleave.
- **`hold_every_mod`** sets one flag that `_refuse_if_busy` (every single-mod operation), `_refuse_while_mods_busy` (rescan, unused-file delete, copy-from, `apply_changes`), `fill_asset_id` and `operation_running` (so `mod_operation_running()`, the world switch, reset and creation check) all see. `operation_running` reads `busy_mod_ids`, so the world-creation test that stubs `busy_mod_ids` still holds. The fingerprint is checked again after the hold, before the changes, with no await in between.
- **A version change installs the release enabled** (the pack lists it enabled; RiftLauncher reinstalls a disabled copy enabled).
- **Settings after the mods**, not tried after a mod failure; `unchanged` when the file already holds the pack's bytes; the new file keeps the old file's mode; backup copies verified.
- **Refusal codes:** 400 `VALIDATION_ERROR` for a choice the preview does not offer (copy-from's code for a slug that is not a difference; no new code); 409 `MODS_CHANGED` for a release the mod database no longer offers as previewed; 502 `EXTERNAL_API_ERROR` when a lookup is not answered; `MODPACK_SETTING_PATH` added to `ErrorCode` and `ModpackSettingPathError` to `modpack_format`.
- **Request shape:** a JSON object with the pack as an object, not the pack as the body with choices in the query (2000 mod IDs and 2000 keys would not fit a request line) nor multipart (its file part is not bounded while reading). The body is read with `modpack_format.load_json` (JavaScript's JSON rules) and the pack with `parse_modpack`; the fingerprint makes any re-serialization difference a `MODS_CHANGED`, never a different import.
- **Update records:** each added or changed mod's releases are stored from the import's own lookup (`ModUpdateService.record_install`), as an install does.
- **Dependencies** (ADR-3 decision 9, "Story 34.3 may report them"): first not reported; since the review the answer's `missing_dependencies` reports them from the downloaded archives (Review Follow-ups). The Docker check shows why it helps (`carryon` without `carryonlib`).

### ADR changes (planner decisions only)

In `architecture/epic-34-riftlauncher-modpacks.md`, each marked "Story 34.3" (or "Story 34.3 review"); no maintainer decision changed. Review: decision 5 (cache pins; the dependency report replaces "the import reads no archive's dependencies"), decision 6 (`ModConfig` opened once, the rename re-check, own working file only, folder fsyncs, backup-folder keys refused), decision 9 (where the dependency report lives and why). Before the review: ADR-3 decision 5 (how the import runs: request shape, fetch first, copy-from's apply path, enabled after a version change, settings only after every mod change, the refusal codes), decision 6 (how settings are written: checks before anything, safe opens, `unchanged`, the backup folder's name and checks, reusable for Story 34.4), decision 7 (`MODPACK_SETTING_PATH` also for a path that cannot be written safely).

### Completion Notes List

- **AC 1 (each chosen change, in mod ID order, substitutes, refused choices):** `test_modpack_import_router.py::TestImport` (`test_makes_each_chosen_change_in_mod_id_order`, `test_the_starting_choice_is_additive`, `test_a_version_change_of_a_disabled_mod_installs_it_enabled`, `test_installs_an_offered_substitute`, `test_a_substitute_must_be_the_one_offered_now`, `test_a_substitute_the_mod_database_replaced_is_refused`, `test_installs_ask_the_mod_database_afresh`, `test_nothing_chosen_changes_nothing`, `test_stores_the_update_records_of_installed_mods`), `TestRefusals::test_a_choice_the_preview_does_not_offer` (unknown, `same`, version on a removal, `not-on-moddb`, uploaded mod), `test_a_mod_chosen_twice_is_refused`; `TestRiftLauncherExport` (the v1.7.0-beta.16 export previewed and imported through both routes, settings bytes kept); `test_mod_hold_every_mod.py::TestFetchRelease`.
- **AC 2 (`MODS_CHANGED`, busy):** `TestRefusals::test_a_changed_list_is_refused_and_nothing_changes`, `test_another_pack_than_the_previewed_one_is_refused`, `test_refused_while_another_mod_operation_runs` (a mod's lock, another import), `test_refused_while_an_update_runs`, `test_refused_while_a_world_is_created_from_the_active_world`, `test_the_mod_database_not_answering_changes_nothing`; `test_modpack_import.py` (every mod held across lookups and downloads; an update started meanwhile and a list changed meanwhile refuse the changes); `test_mod_hold_every_mod.py::TestHoldEveryMod`.
- **AC 3 (settings):** `test_modpack_settings.py` (`TestCheck`: mismatch, keys outside, symlinked `ModConfig`/folder/file, a file on the way, a folder in place, missing folders; `TestWrite`: new files and folders, `ModConfig` made, backup with relative path and mode kept, identical file untouched, digested bytes written, two backups in one second, leftover working file; `TestSwappedPaths`: folder, file and `ModConfig` swapped for symlinks after the checks are not written through, a failure part way keeps the files before it); `test_modpack_import_router.py::TestSettings` (written with backup, unchosen not written, mismatch and path refuse before any mod changes, unknown key); `test_mod_hold_every_mod.py::TestApplyChanges`.
- **AC 4 (a failure part way):** `TestFailures::test_a_failed_download_stops_before_anything_changes`, `test_a_failure_part_way_names_what_was_done` (done, failed with code, not tried, settings not tried, `mods.json` matches the folder); `TestImport::test_a_running_game_needs_a_restart`, `test_nothing_chosen_changes_nothing` (no restart); `TestApplyChanges`.
- **AC 5 (Monitor 403):** `TestTheRequest::test_monitor_gets_403`, `test_needs_a_key`; and in the Docker check.
- **AC 6 (Docker):** above.
- **AC 7:** `just check` green (above).

### File List

- `api/src/vintagestory_api/services/mods.py` (modified, Tasks 1 and 3: `hold_every_mod`, `operation_running`, `fetch_release`, `apply_changes` with `copy_from` wrapping it, `ModCopyStep` described for any file)
- `api/src/vintagestory_api/services/mod_copy.py` (modified, Task 1: the busy check reads `operation_running`)
- `api/src/vintagestory_api/services/mod_config_copy.py` (modified, Task 1: `ModSettingsWriteError`, the base of `ModConfigCopyError`)
- `api/tests/test_mod_hold_every_mod.py` (new, Task 1)
- `api/src/vintagestory_api/services/modpack_settings.py` (new, Task 2)
- `api/src/vintagestory_api/services/safe_open.py` (Task 2 added an `open_file_at`; since the review's merge the file is Story 34.2's, whose `open_file_at` the writer uses, so this story no longer changes it)
- `api/src/vintagestory_api/services/modpack_format.py` (modified, Tasks 2 and 3: `ModpackSettingPathError`, `load_json`)
- `api/src/vintagestory_api/models/errors.py` (modified, Task 2: `MODPACK_SETTING_PATH`)
- `api/tests/test_modpack_settings.py` (new, Task 2)
- `api/src/vintagestory_api/models/modpack_import.py` (new, Task 3)
- `api/src/vintagestory_api/services/modpack_import.py` (new, Task 3)
- `api/src/vintagestory_api/services/modpack_preview.py` (modified, Task 3: `read_body` takes a limit and a name)
- `api/tests/test_modpack_import.py` (new, Task 3)
- `api/src/vintagestory_api/routers/mods.py` (modified, Task 4: `POST /mods/modpack/import`)
- `api/tests/test_modpack_import_router.py` (new, Task 4)
- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (modified, Task 6 and review: ADR changes above)
- Review follow-ups (files beyond those above that this story changed; the merge also brought Stories 34.1 and 34.2's own files, listed in their stories):
  - `api/src/vintagestory_api/services/cache_eviction.py` (modified: `pinned`, `CachePins`)
  - `api/src/vintagestory_api/services/mod_api.py` (modified: lookups cached under the lower-cased slug)
  - `api/src/vintagestory_api/models/mods.py` (modified: `ModMetadata.dependencies`)
  - `api/src/vintagestory_api/models/modpack_import.py` (modified: `ModpackMissingDependency`, `missing_dependencies`)
  - `api/src/vintagestory_api/services/modpack_preview.py`, `api/src/vintagestory_api/models/modpack_preview.py` (modified: a backup-folder key is `blocked`)
  - `api/src/vintagestory_api/services/mods.py`, `services/modpack_import.py`, `services/modpack_settings.py`, `routers/mods.py` (docstring) (modified)
  - `api/tests/test_cache_eviction.py`, `api/tests/test_mod_lookup_cache.py`, `api/tests/test_mod_state.py`, `api/tests/test_modpack_preview.py` (modified)
  - `api/tests/test_modpack_settings.py`, `api/tests/test_modpack_import_router.py`, `api/tests/test_modpack_import.py`, `api/tests/test_mod_hold_every_mod.py` (modified)
  - `agentdocs/vintagestory-modapi.md` (modified: the slug is matched ignoring case, checked live)
- `_bmad-output/implementation-artifacts/34-3-the-api-imports-a-modpack-into-the-active-world.md` (new)
