# Story 34.4: A New World From a Modpack

Status: done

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

- [x] Task 1: Epic follow-ups, each in its own commit (see "Epic follow-ups")
  - [x] 1.1 A single install or version change keeps its own download pinned in the cache until it is copied in (`CacheEvictionService.pinned()`, `CachePins`) + test
  - [x] 1.2 The export's `list_configs` skips `ModConfig/.modpack-backup-*` folders and `configs=` refuses keys inside them + tests
  - [x] 1.3 `safe_open` docstrings: `EEXIST` for a non-regular entry raced in under `O_CREAT | O_EXCL`; `OpenedFile` names both openers
  - [x] 1.4 `test_a_mod_config_folder_removed_as_it_is_listed_lists_nothing` matches `str(mod_config)` too
  - [x] 1.5 `WatchedBuffer` overrides `__iadd__` too
- [x] Task 2: A mod service bound to another world's folders, and settings checks for an empty world + tests (AC 1, 2)
  - [x] `ModService.for_folders(state_dir, mods_dir)`: a service on another world's `mods.json` and `Mods/`, sharing this service's download cache, its eviction (so pins and evictions see each other), its mod database client and game version; its own locks and restart state; never closed itself.
  - [x] `modpack_settings.check_settings(None, ...)`: the key rules, backup-folder keys and digests only, as `preview_settings(None)` previews against an empty world.
  - [x] Tests: installs through the bound service land in its folders only and share the cache pins; `check_settings(None)` refuses what it should and touches no disk.
- [x] Task 3: The registry and the creation carry a modpack world + tests (AC 1, 2, 3)
  - [x] `WorldSource.start_from` gains `modpack` and `name` (the pack's name; left out of the file when None); `WorldEntry` gains `error_message` (a sentence naming the mod) and `missing_dependencies` (both left out when None).
  - [x] `world_create`: kind `modpack`; `CreateRequest.contents` (the pack's name and an installer the creation awaits on the `.incoming-<id>` folders, after `_copy_all` and before the rename); the installer's `WorldContentsError(code, message)` fails the creation, the incoming folders are removed, the entry is `failed` with `code` and `error_message`.
  - [x] Tests: a modpack creation ready with its source and report; an installer failure leaves no folder and the entry failed with its message; no registry entry from before Story 34.4 changes on disk.
- [x] Task 4: `services/modpack_world.py` and `POST /worlds` with `start_from: "modpack"` + tests (AC 1, 2, 3)
  - [x] Before creation: the pack read as RiftLauncher reads it; the choices checked against an empty world as the import checks them (`compare_pack(manifest, [])`, `_check_choices`, the keys, `check_settings(None)`); each chosen mod looked up afresh and judged as the preview judges (`_look_up`): refused before creation starts.
  - [x] In the background: every chosen release downloaded into the cache first (pinned), then installed into the new world's `Mods/` through `apply_changes` on a service bound to the incoming folders (`mods.json` matching), then the chosen settings written into its `ModConfig` (`write_settings`), then the missing dependencies read from the archives. Any failure raises `WorldContentsError` naming the mod.
  - [x] `POST /worlds` reads its body as the import does (at most 10 MiB, counted while reading, JSON as JavaScript reads it); FastAPI's 422 for a bad body is kept; `modpack`, `mods`, `settings` only for `modpack`; `copy_players_from`, `copy_mod_config`, `source` refused for it; error codes as Dev Notes.
  - [x] `GET /worlds` gives `source.name`, `error_message`, `missing_dependencies`.
  - [x] Tests (mod database mocked by `respx`): created with mods, `mods.json` and settings; world generation as for blank; refusals before creation (unknown mod, `not-on-moddb`, substitute changed, bad key, digest, Monitor 403, wrong fields 422, body limit); a download failure fails naming the mod and leaves nothing; missing dependencies reported.
- [x] Task 5: The Worlds page shows the new kind + tests (AC 3)
  - [x] `WorldStartFrom` gains `modpack`; `source.name`, `errorMessage`, `missingDependencies` typed; `worldSourceText` reads "From modpack <name>"; the failure text for the new codes includes the message naming the mod.
  - [x] Tests in `world-display.test.ts` and `WorldsPage.test.tsx`; no act(...) warnings.
- [x] Task 6: Docker check, validation and documentation (AC 4, 5)
  - [x] Throwaway image and container `vss-34-4`: install the game, preview a pack with `?against=empty`, create a world from it, activate it, start the game, confirm from the logs that the mods load; record commands and evidence; remove the container, image and volumes.
  - [x] Merge `story/34-3-...` if it moved past `f8d97cc8`; `just check` and `just semgrep` green; the request and answer in Dev Notes; ADR-4 notes; Dev Agent Record and File List; story to review.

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

### The request and the answer (for Story 34.6)

`POST /worlds` (Admin only; Monitor 403, no key 401). Route: `routers/worlds.py` `post_world`; the pack's part: `services/modpack_world.py` `prepare_modpack_world`; the creation: `services/world_create.py` (`NewWorldContents`, `WorldContentsError`).

**Request:** one JSON object, at most 10 MiB (`WORLD_REQUEST_LIMIT`, the import's `MAX_IMPORT_BODY_BYTES`), refused by `Content-Length` first and counted while reading, read as JavaScript's `JSON.parse` reads JSON (`NaN` refused). Unknown fields refused (FastAPI's 422).

```jsonc
{
  "name": "Friends world",
  "start_from": "modpack",
  "modpack": { "name": "Friends", "gameVersion": "1.22.7", "mods": [...], "settings": {...} },
                                       // JSON.parse of the file the preview was sent
  "mods": [                            // the preview's chosen rows (against=empty), any order
    {"modid": "carryon"},
    {"modid": "betterruins", "version": "0.6.4"}   // required when the preview offered a
                                       // substitute: moddb.substitute.version
  ],
  "settings": ["carryon.json"],        // chosen keys (start unchosen in the preview)
  "seed": "42", "play_style": "...", "world_options": {...}, "map_size_y": 256   // as for blank
}
```

`modpack` is required for `modpack` and refused for the other kinds, as are `mods` and `settings`; `source`, `copy_players_from` and `copy_mod_config` are refused for `modpack` (FastAPI's 422, whose errors never repeat the pack). `mods` and `settings` may be left out (none chosen).

**Refusals before creation starts** (nothing added, no folder): 422 `MODPACK_INVALID` (`field`) / `MODPACK_TOO_LARGE` (the pack, or a body over 10 MiB); 400 `VALIDATION_ERROR` (a mod chosen twice or not in the pack, a mod the preview cannot offer now such as `not-on-moddb` or no compatible release, a key chosen twice or not in the pack); 422 `MODPACK_SETTING_MISMATCH` / `MODPACK_SETTING_PATH` (`field`; also a key in `.modpack-backup-*`); 409 `MODS_CHANGED` (the release the mod database offers is not the one chosen: preview again); 502 `EXTERNAL_API_ERROR`; then the creation's own (`WORLD_NAME_INVALID`, `WORLD_NAME_TAKEN`, `WORLD_BUSY`, `WORLD_OPTION_INVALID`, `WORLD_DISK_SPACE`, ...).

**Answer:** 202, the list as `GET /worlds` gives it with `world_id`, the world `creating`. It becomes `ready`, or `failed` with `error` `mod_download_failed` (a release could not be downloaded, or is not the mod and version listed), `mod_install_failed` (it could not be put into `Mods/`) or `mod_settings_failed` (a settings file could not be written), and `error_message` naming the mod or file and the reason, e.g. `"Could not download beta 2.0.0 from the mod database: <reason>"` or `"Could not write the settings file ModConfig/a.json: No space left on device"`. Nothing of a failed world is left but its entry.

**Each world in `GET /worlds`** (every answer of the worlds routes) now also has `source.name` (the pack's name for `modpack`, else null), `error_message` (null unless set as above) and `missing_dependencies`: null for other kinds; for a `modpack` world, the list Story 34.3's import answers (`[{modid, version, required_by, status: "missing"|"disabled"}]`, information only), read from the new world's installed archives once its mods are in. The web shows the source as "From modpack <name>" and the failure as its code's text followed by `error_message` (Task 5); showing `missing_dependencies` is Story 34.6's.

### Testing

- Mock the mod database and downloads with `respx` as `tests/test_modpack_import_router.py` does; real zip archives with a `modinfo.json`.
- World creation tests: follow `tests/test_world_create.py` (httpx `AsyncClient` on `ASGITransport`, so the background creation runs on the test's loop) and `wait_for_creation()`.

### References

- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (ADR-4)
- `_bmad-output/planning-artifacts/epics.md`, "Story 34.4"; `prd.md` FR442, FR414
- `_bmad-output/implementation-artifacts/34-3-the-api-imports-a-modpack-into-the-active-world.md` ("For Story 34.4")
- `project-context.md`

## Epic follow-ups

Small items found earlier in the epic, each in its own commit (`refactor`/`test`/`docs(story-34.4/epic)`):

1. **A single install or version change pins its own download** (`127ec99d`). Confirmed first: `tests/test_mod_install_cache_pins.py` failed on both tests without the fix (`cache_evicted file=big_2.0.0.zip reason=size_limit`, then `FileNotFoundError` reading the archive). `install_mod` pins the resolved release's cache path inside its lock (`with self._hold(...), self._cache_eviction.pinned() as pins`) until `_place_install` returns; `change_version` pins through `_prepare_version_change(..., pins=)` until `_apply_version_change` returns; `_acquire_release_archive(..., pins=)` pins before looking for or downloading the file, and `fetch_release` now delegates its pinning to it (same behaviour). Tests: an install and a version change of a 1.5 MB release with a 1 MB cache limit succeed, pins released, the cache back under its limit.
2. **The export skips the recovery backup folders** (`421800a6`, `556eca9f`). `list_configs` reports each `ModConfig/.modpack-backup-*` folder (any case, top level only, as the import compares) as skipped and never opens it, and also a top-level file named `.modpack-backup-*.json` (the import refuses that key too, `backup_key_reason`); `read_config` (so `configs=`) refuses keys whose first segment is one, with the same reasons. A folder of that name deeper down is an ordinary folder. New helper `modpack_settings.is_backup_folder`. Tests in `test_modpack_export.py` (`test_a_file_in_a_recovery_backup_folder` ×2, `test_a_folder_named_as_a_backup_deeper_down_is_included`, `test_recovery_backup_folders_are_reported_and_never_opened`).
3. **`safe_open` docstrings** (`50038b83`): `open_file_under` and `open_file_at` say that with `O_CREAT | O_EXCL` an entry raced in after the first check is never opened and answers `EEXIST` (a `SafeOpenError` "could not be opened: File exists" wrapping the `FileExistsError`), not its kind; `OpenedFile` names both openers.
4. **The listing race test matches the path too** (`cc54e099`): the monkeypatched `os.open` removes `ModConfig` when opened by name or by `str(mod_config)`.
5. **`WatchedBuffer` watches `+=`** (`3988eaf3`): `__iadd__` is overridden as `extend` is.

Two more `refactor(story-34.4/task-N)` changes to Story 34.3's code: the import's helpers the new world shares are public now (`check_choices`, `check_setting_keys`, `look_up_releases`, `copy_step`, `PlannedChange`, `ChosenRow`, `ChosenRelease`, `FETCH_FAILURES`; renames only, `b9a552be`), and `check_settings` takes `None` for an empty world (`89593c7b`).

## Review (2026-12-20, `57107dc3..4fc3ecc6`): PASS WITH NITS

The reviewer agreed that keeping a failed world's registry entry (marked `failed`, with `error_message`) while removing its folders matches FR414, Epic 31 and ADR-4 decision 3. Remaining, carried to the epic's join branch (`chore/epic-34-done`), which is reviewed:

- [x] (Low) `WorldCreateRequest.mods` and `settings` (`routers/worlds.py` ~166-175) have no length bounds, unlike `ModpackImportChoices`; a 10 MiB body of repeated entries builds a very large 400 message. Bound them as the import does. Epic 34 join: `mods` at most `MAX_MODPACK_ENTRIES` (2000: an empty world has only the pack's mods, where the import allows twice that for the world's own), `settings` at most 2000 keys of 1 to `MAX_SETTING_KEY_LENGTH` characters; past them FastAPI's 422 has one short error (`test_choices_past_the_imports_bounds_are_422`, 4 cases; they answered 400 before).
- [x] (Nit) An oversized non-modpack `POST /worlds` body answers `MODPACK_TOO_LARGE`. Epic 34 join: left as it is, and said in `post_world`'s docstring. The size is checked before the body is parsed, so its kind is not known yet; only a modpack makes a create request that large (the others are a few hundred bytes), so only a broken client reaches it; the message already names the request, not a pack ("The world request is larger than 10 MiB"); and a neutral code would add an `ErrorCode` and its handling for an answer no page of the web can cause.
- [ ] (Nit) Commit `127ec99d` (cache pins for single installs) fixes a bug users can notice but is typed `refactor`, so it will not appear in the release notes. History is not rewritten; the maintainer may mention it in the release.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**Base and merge.** Branch made from `f8d97cc8` (Story 34.3 in re-check review). Before review `story/34-3-the-api-imports-a-modpack-into-the-active-world` had moved to `57107dc3` ("mark story 34.3 done": its story file and `sprint-status.yaml` only); merged as `7d52ad78`. One conflict, `sprint-status.yaml` (34-3 `done` on its side, 34-4 `in-progress` on this one): resolved by taking 34.3's file and running `just sprint set 34-4-a-new-world-from-a-modpack in-progress`. `just check` run again after the merge (below). 34.3's second review lists five nits "carried to a later story of the epic"; they were not in this story's brief and are listed under Follow-ups in the hand-off.

**Checks (2026-12-20, about 6:10 PM ET, after the merge, at `eb35d5a8`):** `just check` exit 0: API 6892 passed (47 more than 34.3's 6845: 30 in `test_world_create_modpack.py`, 4 in `TestContents` of `test_world_create.py`, 2 in `test_mod_install_cache_pins.py`, 2 in `TestForFolders`, 5 in `TestCheckForAnEmptyWorld`, 4 in `test_modpack_export.py`, parametrized cases counted), web 5235 passed (6 more), every script test passed, ruff, Prettier and pyright clean (0 errors, 0 warnings). `just semgrep`: 0 findings (280 rules, 351 files); no `nosemgrep` added. Web tests run with `env -u AI_AGENT -u CLAUDECODE -u CLAUDE_CODE_ENTRYPOINT just test-web` on the changed files: no act(...) warning (the `SettingField` warnings in that folder come from `GameConfigPanel.test.tsx`, unchanged). `just install` was run first (the worktree had no dependencies).

**E2E not run.** `web/e2e/worlds.spec.ts` covers the Worlds page, but only a blank world's source text ("Blank") and its state, which this story does not change; `scripts/e2e-ci.sh` uses fixed container names that another worker may be using, so it was not run.

**Docker check (AC 4), 2026-12-20, about 6:05 to 6:07 PM ET**, on a throwaway stack built from this branch at `3aeeef56` (Tasks 1 to 5; later commits are the merge of documents, the export's backup-named file and documents):

```bash
docker build -t vss-34-4 .
docker volume create vss-34-4-data
docker run -d --name vss-34-4 -p 19084:8080 -p 42524:42420/tcp -p 42524:42420/udp \
  -v vss-34-4-data:/data -e VS_API_KEY_ADMIN=<admin> -e VS_API_KEY_MONITOR=<monitor> \
  -e VS_API_KEY=<monitor> -e VS_DATA_DIR=/data -e UV_LINK_MODE=copy vss-34-4
curl -X POST -H "X-API-Key: <admin>" -d '{"version":"1.22.7"}' localhost:19084/api/v1alpha1/server/install
# a scratch script (urllib) wrote each pack as RiftLauncher writes it (JSON.stringify(manifest,
# undefined, 2), no trailing newline), posted it to /mods/modpack/preview?against=empty, then
# POST /worlds {name, start_from: "modpack", modpack: JSON.parse(file), mods: the preview's
# chosen rows, settings, seed: "34004"} and read GET /worlds until the world left `creating`
curl -X POST -H "X-API-Key: <admin>" localhost:19084/api/v1alpha1/worlds/from-friends/activate
curl -X POST -H "X-API-Key: <admin>" localhost:19084/api/v1alpha1/server/start
```

1. **"Carry only"** (`carryon` 2.0.0-rc.2): preview `added`/`available`/chosen; 202, then `ready`, `source: {start_from: "modpack", world_id: null, name: "Carry only"}`, `missing_dependencies: [{modid: "carryonlib", version: "1.0.0-rc.2", required_by: "carryon", status: "missing"}]` (the dependency Story 34.3's Docker check found missing).
2. **"Friends 1.22"** (`carryon` 2.0.0-rc.2, `carryonlib` 1.0.0-rc.2, `egocaribautomapmarkers` 5.0.3, and `carryon.json`): preview three `added`/`available`/chosen, the setting `new`; world "From Friends" 202 then `ready`, `missing_dependencies: []`. In the container: `/data/worlds/from-friends/Mods` held exactly `Auto Map Markers 5.0.3 - Vintage Story 1.22.zip`, `CarryOn-1.22.0_v2.0.0-rc.2.zip`, `CarryOnLib-1.22.0_v1.0.0-rc.2.zip`; `/data/vsmanager/worlds/from-friends/mods.json` the same three (source `moddb`, asset IDs 797, 4405, 27960, enabled); `ModConfig/carryon.json` the pack's text; `serverconfig.json` `Seed` `34004`, `WorldName` `From Friends`; the active world's `Mods` (main) untouched and empty. A Monitor key's `POST /worlds`: 403.
3. **Activated and started:** `server-main.log` of `from-friends`: `Found 6 mods (0 disabled)`, `Mods, sorted by dependency: game, egocaribautomapmarkers, carryonlib, creative, survival, carryon`, `Instantiated 153 mod systems from 6 enabled mods`, `started 'CarryOn' mod`, `External Origins in load order: ..., mod@Auto Map Markers 5.0.3 - Vintage Story 1.22.zip, mod@CarryOn-1.22.0_v2.0.0-rc.2.zip`, `JsonPatch Loader: ... no errors`, `CarryOn: Watching worlds/from-friends/ModConfig/CarryOnConfig.json for config changes`, `Dedicated Server now running on Port 42420 and all ips!`; no dependency error; a new save `Saves/default.vcdbs`.

A download failure (AC 2) was not provoked against the live mod database (the lookup and the download are one service, so neither can fail alone from outside); it is covered by `TestDownloadFailure` with the mod database mocked.

Cleanup: game stopped; `docker rm -f vss-34-4`, `docker volume rm vss-34-4-data`, `docker rmi vss-34-4`; no `vss-34-4` container, image or volume left. The dev stack and other images (`vss-spike`) were not touched.

### Implementation decisions

Planner-level decisions are in Dev Notes "Decisions this story makes" and in ADR-4 (marked "Story 34.4"). In short:

- **"Leaves nothing behind" keeps the `failed` entry.** The brief read AC 2 as "no world folder, no registry entry, no half-installed mods". Every background creation reports its failure on its entry (Epic 31, FR414: "leaves nothing half made"; the web's "Nothing was left behind; delete this entry and try again"), and the entry is the only place the Admin can learn which mod failed. So no folder, no mod and no other world's change is left, and the entry stays `failed` with `error` and the new `error_message`. This changes no maintainer decision (ADR-4 decision 3 says "leaves nothing behind (FR414)").
- **Lookups before the 202.** As the import, the chosen mods are looked up afresh and judged by the preview's logic before anything is made, so a choice the preview would not allow is refused with nothing created (the brief's AC 1); only the downloads run in the background.
- **The new world's service** is `ModService.for_folders(state_in, data_in / "Mods")` on the incoming folders: own locks and restart state, shared cache eviction (so its pins and the active world's eviction passes see each other) and mod database client. The creation runs one at a time and the new world cannot be activated meanwhile, so nothing else touches those folders.
- **The pack in the request:** the whole JSON body read by the route (`read_body`, `load_json`), the pack replaced by `{}` for the model's validation (so a 422 never repeats it), then read by `parse_modpack`. Not multipart: the existing route is JSON, and the import already sends the pack inside a JSON object.
- **No update records** for the new world's mods (decision 6).
- **Registry compatibility:** `source.name`, `error_message` and `missing_dependencies` are left out of `worlds.json` while null (as `reset_at`), so other worlds' entries are written byte for byte as before (`test_other_kinds_write_the_registry_as_before`).

### ADR changes (planner decisions only)

ADR-4 decisions 1, 3 and 4 gained "Story 34.4" notes: the request shape and refusals (1), how the creation installs and fails and that the `failed` entry stays (3), `source.name`, `error_message`, `missing_dependencies` in `GET /worlds` and the registry (4). No maintainer decision changed.

### Completion Notes List

- **AC 1 (a blank world with the chosen mods and settings; world generation as blank; refusals before creation; 422 for `copy_players_from`, `copy_mod_config`):** `test_world_create_modpack.py::TestCreate` (`test_a_world_with_the_chosen_mods_and_settings`: `Mods/`, `mods.json` with source `moddb` and asset IDs, `ModConfig` files, seed and world name, the active world untouched, pins released; `test_an_offered_substitute_is_installed`; `test_nothing_chosen_makes_a_blank_world_named_after_the_pack`; `test_the_lookups_are_fresh`), `TestRefusals` (`test_a_choice_the_preview_does_not_offer` ×7, `test_the_mod_database_not_answering`, `test_a_pack_riftlauncher_refuses`, `test_fields_that_do_not_fit_are_422` ×6 including `copy_players_from`, `copy_mod_config`, `source`, `test_modpack_fields_on_another_kind_are_422` ×3, `test_a_refusal_never_repeats_the_pack`, `test_json_as_javascript_reads_it`, `test_a_body_over_10_mib_is_refused`, `test_monitor_gets_403_and_no_key_401`), each refusal checking that `worlds.json` is unchanged and no folder exists; `test_mod_hold_every_mod.py::TestForFolders`; `test_modpack_settings.py::TestCheckForAnEmptyWorld`; the Docker check.
- **AC 2 (a download failure fails naming the mod, nothing left):** `TestDownloadFailure` (`test_a_failed_download_fails_the_creation_naming_the_mod`: `mod_download_failed`, message naming `beta 2.0.0`, no world or incoming folder in either parent, nothing in main's `Mods/`, pins released, `GET /worlds` showing both; `test_an_archive_that_is_not_the_mod_fails_the_creation`; `test_a_settings_failure_fails_the_creation_naming_the_file`); `test_world_create.py::TestContents::test_a_failed_install_leaves_nothing_and_names_what_failed`, `test_an_unexpected_error_fails_the_creation_too`.
- **AC 3 (source):** `TestContents::test_the_contents_are_installed_before_the_world_is_ready` (registry file and `GET /worlds`), `TestCreate::test_a_world_with_the_chosen_mods_and_settings`; web: `world-display.test.ts` ("From modpack Friends", "From a modpack", the failure texts with their message), `WorldsPage.test.tsx` ("Story 34.4: shows a world made from a modpack and why one failed"), `worlds.test.ts` (camelCase of the new fields); the Docker check.
- **AC 4 (Docker):** above.
- **AC 5:** `just check` green (above).
- **Missing dependencies:** on the world's entry and in `GET /worlds` (`TestCreate::test_the_missing_dependencies_are_reported`, `TestContents`, the Docker check's "Carry only").

### File List

- `api/src/vintagestory_api/services/mods.py` (modified: Epic follow-up 1, pins for a single install and version change; Task 2, `ModService.for_folders`)
- `api/tests/test_mod_install_cache_pins.py` (new, Epic follow-up 1)
- `api/src/vintagestory_api/services/modpack_export.py` (modified, Epic follow-up 2)
- `api/src/vintagestory_api/services/modpack_settings.py` (modified: `is_backup_folder`, Epic follow-up 2; `check_settings(None)`, Task 2)
- `api/tests/test_modpack_export.py` (modified, Epic follow-ups 2 and 4)
- `api/src/vintagestory_api/services/safe_open.py` (modified, Epic follow-up 3)
- `api/tests/test_modpack_preview.py` (modified, Epic follow-up 5)
- `api/tests/test_mod_hold_every_mod.py` (modified, Task 2)
- `api/tests/test_modpack_settings.py` (modified, Task 2)
- `api/src/vintagestory_api/services/world_registry.py` (modified, Task 3: `modpack`, `source.name`, `error_message`, `missing_dependencies`)
- `api/src/vintagestory_api/services/world_service.py` (modified, Task 3: the view's new fields)
- `api/src/vintagestory_api/services/world_create.py` (modified, Task 3: kind `modpack`, `NewWorldContents`, `WorldContentsError`)
- `api/src/vintagestory_api/routers/worlds.py` (modified, Tasks 3 and 4: `GET /worlds` fields, the body read by the route, `start_from: "modpack"`)
- `api/tests/test_world_create.py` (modified, Task 3: `TestContents`; the source's `name`)
- `api/tests/test_worlds_router.py` (modified, Task 3: the list's new fields)
- `api/src/vintagestory_api/services/modpack_world.py` (new, Task 4)
- `api/src/vintagestory_api/services/modpack_import.py` (modified, Task 4: shared helpers made public, renames only)
- `api/tests/test_world_create_modpack.py` (new, Task 4)
- `web/src/api/types.ts` (modified, Task 5: `WorldStartFrom` `modpack`, `source.name`, `errorMessage`, `missingDependencies`, `WorldMissingDependency`)
- `web/src/features/game-server/world-display.ts`, `web/src/features/game-server/WorldsPage.tsx` (modified, Task 5)
- `web/src/features/game-server/world-display.test.ts`, `web/src/features/game-server/WorldsPage.test.tsx`, `web/src/api/worlds.test.ts`, `web/tests/worlds.ts` (modified, Task 5)
- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (modified, Task 6: ADR-4 notes)
- `_bmad-output/implementation-artifacts/34-4-a-new-world-from-a-modpack.md` (new)
