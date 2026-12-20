# Story 34.3: The API Imports a Modpack Into the Active World

Status: ready-for-dev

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

- [ ] Task 1: The mod service holds every mod for an import, fetches releases, and applies a list of changes with settings + tests (AC 1, 2, 4)
  - [ ] `ModService.hold_every_mod()`: while held, every other mod operation is refused (single-mod operations with `MOD_OPERATION_IN_PROGRESS`, rescan, unused-file delete and copy-from with `MODS_BUSY`), `mod_operation_running()` is true (so a world switch, reset or creation is refused), the update check fills no asset ID; refused itself while any mod's lock is held.
  - [ ] `ModService.fetch_release(slug, release)`: a validated archive of that release (cache or download), as a version change acquires one; writes nothing in `Mods/`.
  - [ ] `ModService.copy_from` becomes a thin wrapper over `apply_changes(steps, *, restart_reason, write_settings, ...)`, the same apply path (steps in order, stop at the first failure, settings only after every step succeeded, state synced and saved, restart only while the game runs); `ModCopyStep` describes a file from anywhere (another world, or a release fetched into the cache). Copy-from's behaviour and answers do not change.
  - [ ] Tests: the hold refuses each kind of operation and is refused while busy; `fetch_release` validates and caches; `apply_changes` with a settings writer (runs after the steps, not after a failure, its error reported with its count); copy-from's tests still pass.
- [ ] Task 2: Write chosen settings safely under a world's `ModConfig` + tests (AC 3)
  - [ ] `services/modpack_settings.py`: `check_setting_paths(mod_config, keys)` refuses before anything changes a key that is not a safe relative path or whose path passes a symlink or a non-folder on the way, or whose place is a symlink or a folder (`MODPACK_SETTING_PATH`); a digest mismatch is `MODPACK_SETTING_MISMATCH`.
  - [ ] `write_settings(mod_config, files, now)`: folders opened one segment at a time with `O_NOFOLLOW`/`O_DIRECTORY` relative to their parent's descriptor (`dir_fd`), created when missing; a file already holding the pack's bytes is left as it is (`unchanged`); an overwritten file is first copied (and checked) under `ModConfig/.modpack-backup-<UTC timestamp>/<key>`, made only when the first file is overwritten; each file written to a working file opened `O_CREAT|O_EXCL|O_NOFOLLOW` and renamed over the target within its folder's descriptor; nothing deleted. Takes any world's `ModConfig` path (Story 34.4 reuses it).
  - [ ] Tests: new and overwritten files, folders created, identical files untouched, backups keep relative paths and the old bytes, two imports in one second get two backup folders, symlinked `ModConfig`/folder/file and a folder in the file's place refused, a swapped folder cannot redirect a write, a failure part way reports what was written.
- [ ] Task 3: The import: checks, choices, downloads, steps and the answer + tests (AC 1 to 4)
  - [ ] `models/modpack_import.py`: the request's choices and the answer (shape in Dev Notes).
  - [ ] `services/modpack_import.py` `import_modpack`: busy checks as copy-from (a creation from the active world, another mod operation, an update check or update all); the fingerprint recomputed from the pack and the world's list (`MODS_CHANGED`); each chosen mod and key checked against the preview's own logic (`compare_pack`, `preview_settings`); settings paths and digests checked; all before anything changes and before the first await.
  - [ ] Under `hold_every_mod`: the chosen additions and version changes looked up afresh and judged as the preview judges (`judge_lookup`, `preview_mod`): not choosable now → refused; the release to install (the pack's, or the substitute) not the one chosen → `MODS_CHANGED`; the mod database not answering → 502 `EXTERNAL_API_ERROR`; nothing changed. Then each release fetched in mod ID order; a failed download stops there (nothing changed yet, reported as the failed step).
  - [ ] The fingerprint checked again, then the steps applied through `apply_changes` in mod ID order (`added` install, `version` replace, `enabled` enable, `removed` delete), then the settings; update records stored for installed and changed mods.
  - [ ] Tests (service, with the mod database mocked by `respx`): each change kind, substitutes, order, refusals before anything changes, stop at the first failure with done / failed / not tried, settings not tried after a mod failure, restart only while the game runs, `mods.json` matching the folder.
- [ ] Task 4: `POST /mods/modpack/import` + tests (AC 1 to 5)
  - [ ] The body is a JSON object `{pack, fingerprint, mods, settings}` read as `POST /mods/modpack/preview` reads its body (size counted while reading; JSON read as JavaScript reads it); Admin only; error codes as Dev Notes.
  - [ ] Tests: Monitor 403, no key 401, body limits, refusals, a preview then an import of the RiftLauncher v1.7.0-beta.16 export through both routes.
- [ ] Task 5: Docker check (AC 6)
  - [ ] Throwaway image and container `vss-34-3`: install the game server through the API, preview and import a pack written as RiftLauncher writes it, start the game, confirm from the logs that the mods load; record commands and evidence; remove the container, image and volumes.
- [ ] Task 6: Validation and documentation (AC 7)
  - [ ] Merge `story/34-2-...` if it moved past `adba4c76`; `just check` and `just semgrep` green; the import's request and answer in Dev Notes; ADR changes recorded; Dev Agent Record and File List; story to review.

## Dev Notes

### Base and scope

- **Based on Story 34.2 at `adba4c76`**, which is in review; if its branch moves, it is merged (never rebased) before this story goes to review, and the Dev Agent Record names the head merged. Story 34.1 part B (the export routes) is on its own branch and not merged here.
- Reuses 34.2's preview logic (`services/modpack_preview.py`: `compare_pack`, `preview_fingerprint`, `judge_lookup`, `preview_mod`, `preview_settings`, `read_body`) and part A's reader (`parse_modpack`), Epic 32's apply path (`ModService.copy_from`, `services/mod_copy.py`) and its busy checks.
- Not here: a new world from a pack (34.4; the settings writer and the fetch-and-apply steps take a world's folders so it can reuse them), the web (34.6), dependencies (ADR-3 decision 9: none resolved).

### Decisions this story makes (planner level; ADR-3 notes marked "Story 34.3")

1. **Fetch first, then apply on the copy-from path.** `install_mod` and `change_version` each look up, download and place in one call, holding one mod's lock. The import instead looks up and downloads every chosen release first (in mod ID order, into the shared cache, nothing in `Mods/`), then makes every change synchronously through the same apply path as copy-from (`apply_changes`): an `added` step copies the fetched archive in with source `moddb` and its asset ID, as an install places it; a `version` step swaps it in, as a version change does, with rollback. So a download failure changes nothing, and nothing can interleave with the changes. The checks are the single operations' own (`_refuse_if_installed`, `_refuse_taken_names`, the archive's mod ID and version).
2. **The whole import holds every mod** (`hold_every_mod`), from the first await to the last change, as copy-from holds them by being synchronous (Epic 32 ADR-4 decision 4).
3. **A version change installs the release enabled.** The pack lists the mod as enabled (RiftLauncher exports enabled mods, and its import reinstalls a disabled copy enabled), so the world then matches the pack. `change_version` alone keeps the enabled state.
4. **Settings are written after every chosen mod step succeeded**, as copy-from copies `ModConfig` only then; after a mod failure they are not tried and are listed as such. A file already holding the pack's bytes is left alone and listed `unchanged` (as RiftLauncher skips it). A settings failure part way keeps the files written before it.
5. **Refusals:** a choice that is not one the preview offers answers 400 `VALIDATION_ERROR` (as copy-from answers a slug that is not a difference); a key whose path is not safe 422 `MODPACK_SETTING_PATH`; a digest mismatch 422 `MODPACK_SETTING_MISMATCH`; the release offered for a mod changed since the preview (the mod database's answer is not in the fingerprint) 409 `MODS_CHANGED`, so the web previews again.

### The import's request and answer (for Stories 34.4 and 34.6)

Filled in by Task 3 and 4 (see Dev Agent Record).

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
- `_bmad-output/implementation-artifacts/32-4-*.md` and `services/mod_copy.py` (copy-from)
- RiftLauncher `0938cdb7`: `src/domain/mods/importModpack.ts`, `src/ipc/handlers/modConfigs.ts` (skips identical files, makes the recovery folder on the first overwrite, checks the copy)
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

### Completion Notes List

### File List
