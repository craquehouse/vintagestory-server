# Story 34.4: A New World From a Modpack

Status: in-progress

<!-- Implements Epic 34 ADR-4. FR442. Branch story/34-4-a-new-world-from-a-modpack, from f8d97cc8 (the head of story/34-3-the-api-imports-a-modpack-into-the-active-world, in re-check review): see Dev Notes. API, plus the Worlds page's source text and failure text for the new kind; Story 34.6 adds the New world dialog's "From a modpack…". -->

## Story

As an **administrator**,
I want **to create a world straight from a modpack**,
so that **I can try a pack without touching my worlds**.

## Acceptance Criteria

1. **Given** `POST /worlds` with `start_from: "modpack"`, the pack, chosen mods and settings, **then** a blank world is made with those mods installed from the mod database and those settings written, with seed, play style, options and height as for `blank`; `copy_players_from` and `copy_mod_config` answer 422 (FR442; ADR-4 decisions 1 and 3). The choices are checked against an empty world with the preview's logic, and a choice the preview (`?against=empty`) would not allow is refused before creation starts.
2. **Given** a download failure during creation, **then** creation fails naming the mod and nothing is left behind: no world folder, no mods installed anywhere, no other world changed; the world's entry is marked `failed` with the reason, as every failed creation is (FR414, FR442).
3. **Given** the new world, **then** it records `source: {start_from: "modpack", name: <pack name>}` and the Worlds page reads "From modpack <name>" (ADR-4 decision 4).
4. **Given** a throwaway Docker stack, **then** a world created from a RiftLauncher pack starts with its mods (Docker check, recorded in the story).
5. `just check` green.

## Tasks / Subtasks

- [ ] Task 1: Epic follow-ups, each in its own commit (see "Epic follow-ups")
  - [ ] 1.1 A single install or version change keeps its own download pinned in the cache until it is copied in (`CacheEvictionService.pinned()`, `CachePins`) + test
  - [ ] 1.2 The export's `list_configs` skips `ModConfig/.modpack-backup-*` folders and `configs=` refuses keys inside them + tests
  - [ ] 1.3 `safe_open` docstrings: `EEXIST` for a non-regular entry raced in under `O_CREAT | O_EXCL`; `OpenedFile` names both openers
  - [ ] 1.4 `test_a_mod_config_folder_removed_as_it_is_listed_lists_nothing` matches `str(mod_config)` too
  - [ ] 1.5 `WatchedBuffer` overrides `__iadd__` too
- [ ] Task 2: A mod service bound to another world's folders, and settings checks for an empty world + tests (AC 1, 2)
  - [ ] `ModService.for_folders(state_dir, mods_dir)`: a service on another world's `mods.json` and `Mods/`, sharing this service's download cache, its eviction (so pins and evictions see each other), its mod database client and game version; its own locks and restart state; never closed itself.
  - [ ] `modpack_settings.check_settings(None, ...)`: the key rules, backup-folder keys and digests only, as `preview_settings(None)` previews against an empty world.
  - [ ] Tests: installs through the bound service land in its folders only and share the cache pins; `check_settings(None)` refuses what it should and touches no disk.
- [ ] Task 3: The registry and the creation carry a modpack world + tests (AC 1, 2, 3)
  - [ ] `WorldSource.start_from` gains `modpack` and `name` (the pack's name; left out of the file when None); `WorldEntry` gains `error_message` (a sentence naming the mod) and `missing_dependencies` (both left out when None).
  - [ ] `world_create`: kind `modpack`; `CreateRequest.contents` (the pack's name and an installer the creation awaits on the `.incoming-<id>` folders, after `_copy_all` and before the rename); the installer's `WorldContentsError(code, message)` fails the creation, the incoming folders are removed, the entry is `failed` with `code` and `error_message`.
  - [ ] Tests: a modpack creation ready with its source and report; an installer failure leaves no folder and the entry failed with its message; no registry entry from before Story 34.4 changes on disk.
- [ ] Task 4: `services/modpack_world.py` and `POST /worlds` with `start_from: "modpack"` + tests (AC 1, 2, 3)
  - [ ] Before creation: the pack read as RiftLauncher reads it; the choices checked against an empty world as the import checks them (`compare_pack(manifest, [])`, `_check_choices`, the keys, `check_settings(None)`); each chosen mod looked up afresh and judged as the preview judges (`_look_up`): refused before creation starts.
  - [ ] In the background: every chosen release downloaded into the cache first (pinned), then installed into the new world's `Mods/` through `apply_changes` on a service bound to the incoming folders (`mods.json` matching), then the chosen settings written into its `ModConfig` (`write_settings`), then the missing dependencies read from the archives. Any failure raises `WorldContentsError` naming the mod.
  - [ ] `POST /worlds` reads its body as the import does (at most 10 MiB, counted while reading, JSON as JavaScript reads it); FastAPI's 422 for a bad body is kept; `modpack`, `mods`, `settings` only for `modpack`; `copy_players_from`, `copy_mod_config`, `source` refused for it; error codes as Dev Notes.
  - [ ] `GET /worlds` gives `source.name`, `error_message`, `missing_dependencies`.
  - [ ] Tests (mod database mocked by `respx`): created with mods, `mods.json` and settings; world generation as for blank; refusals before creation (unknown mod, `not-on-moddb`, substitute changed, bad key, digest, Monitor 403, wrong fields 422, body limit); a download failure fails naming the mod and leaves nothing; missing dependencies reported.
- [ ] Task 5: The Worlds page shows the new kind + tests (AC 3)
  - [ ] `WorldStartFrom` gains `modpack`; `source.name`, `errorMessage`, `missingDependencies` typed; `worldSourceText` reads "From modpack <name>"; the failure text for the new codes includes the message naming the mod.
  - [ ] Tests in `world-display.test.ts` and `WorldsPage.test.tsx`; no act(...) warnings.
- [ ] Task 6: Docker check, validation and documentation (AC 4, 5)
  - [ ] Throwaway image and container `vss-34-4`: install the game, preview a pack with `?against=empty`, create a world from it, activate it, start the game, confirm from the logs that the mods load; record commands and evidence; remove the container, image and volumes.
  - [ ] Merge `story/34-3-...` if it moved past `f8d97cc8`; `just check` and `just semgrep` green; the request and answer in Dev Notes; ADR-4 notes; Dev Agent Record and File List; story to review.

## Dev Notes

### Base and scope

- **Based on Story 34.3 at `f8d97cc8`**, which is in a re-check review; if its branch moves, it is merged (never rebased) before this story goes to review, and the Dev Agent Record names the head merged.
- Reuses 34.2's preview (`compare_pack`, `judge_lookup`, `preview_mod`, `?against=empty`), 34.3's import pieces (`_check_choices`, `_check_setting_keys`, `_look_up`, `_copy_step`, `missing_dependencies`, `ModService.fetch_release(..., pins=)`, `ModService.apply_changes`, `modpack_settings.write_settings`) and Epic 31's creation (`services/world_create.py`: background `_run`, `.incoming-<id>` folders renamed into place, `failed` with a code, recovery at start).
- Not here: the New world dialog's "From a modpack…" (Story 34.6), resolving dependencies (ADR-3 decision 9), update records for the new world's mods (see decision 6).

### Decisions this story makes (planner level; ADR-4 notes marked "Story 34.4")

1. **The request is JSON, read as the import reads its body.** `POST /worlds` stays one JSON object; for `modpack` it carries `modpack` (the file's JSON object, `JSON.parse` of the file), `mods` and `settings`, as 34.3's import carries `pack`. The route reads the body itself (at most 10 MiB, `MAX_IMPORT_BODY_BYTES`, counted while reading) and parses it with `load_json` (JavaScript's rules), so the pack is read as RiftLauncher reads the file. A body that does not fit the model still answers FastAPI's own 422.
2. **No fingerprint.** A preview against an empty world compares with nothing on the server; the fingerprint would only cover the pack itself, which the request sends again and the server checks again. The choices are re-checked against the pack sent.
3. **Lookups before creation starts.** The chosen mods are looked up afresh and judged by the preview's logic before the world is added, so a choice the preview would not allow, or a substitute that changed, is refused with nothing made (400 / 409 / 502, as the import). The downloads run in the background creation.
4. **Download first, then install, inside the incoming folders.** The creation puts the blank world together in `.incoming-<id>` as Epic 31 does, then downloads every chosen release into the shared cache (pinned until installed), then installs them through `apply_changes` on a `ModService` bound to the incoming `Mods/` and `mods.json`, then writes the settings into the incoming `ModConfig`, and only then renames the folders into place. Any failure removes the incoming folders, so nothing is left behind and no other world is touched.
5. **A failed creation keeps its entry, marked `failed`.** Every background creation reports its failure on its entry (Epic 31: "Nothing was left behind; delete this entry and try again"); this one too, with a code (`mod_download_failed`, `mod_install_failed`, `mod_settings_failed`) and a new `error_message` naming the mod and the reason. The entry is how the Admin learns which mod failed; it holds no folder.
6. **No update records for the new world.** An install stores its releases as the mod's update record in the active world's `mod-updates.json`; the new world's mods show `not_checked` until its first update check after activation. Writing another world's update store would need an update service bound to it, which no other path has.
7. **Missing dependencies on the world's entry.** `missing_dependencies` (34.3's report, the same shape) is kept on the new world's registry entry and given by `GET /worlds`, since the creation runs in the background and its entry is its answer.

### Testing

- Mock the mod database and downloads with `respx` as `tests/test_modpack_import_router.py` does; real zip archives with a `modinfo.json`.
- World creation tests: follow `tests/test_worlds_create_router.py` (or the file that tests `POST /worlds`) and `wait_for_creation()`.

### References

- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (ADR-4)
- `_bmad-output/planning-artifacts/epics.md`, "Story 34.4"; `prd.md` FR442, FR414
- `_bmad-output/implementation-artifacts/34-3-the-api-imports-a-modpack-into-the-active-world.md` ("For Story 34.4")
- `project-context.md`

## Epic follow-ups

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List
