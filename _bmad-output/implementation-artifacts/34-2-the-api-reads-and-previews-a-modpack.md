# Story 34.2: The API Reads and Previews a Modpack

Status: in-progress

<!-- Implements Epic 34 ADR-1 decision 2, ADR-3 decisions 1 to 4 and ADR-4 decision 2. FR439, FR443. Closes VSS-g4uy (AC 6). Branch story/34-2-the-api-reads-and-previews-a-modpack, from b9ee1f70 (Story 34.1 part A), not from plan/epic-34: see Dev Notes. API only; Story 34.6 adds the web's import dialog. -->

## Story

As an **administrator**,
I want **to see what a modpack would change before anything does**,
so that **I import only what I mean to**.

## Acceptance Criteria

1. **Given** a pack RiftLauncher would refuse, **then** 422 `MODPACK_INVALID` naming the field (or `MODPACK_TOO_LARGE` past 8 MiB or 2000 mods); **given** bad server rows or a bad settings block, **then** they are dropped and reported and the mods are still previewed (FR443; ADR-1 decision 2).
2. **Given** `POST /mods/modpack/preview` with a valid pack, **then** it answers each mod as `added`, `version` (upgrade or downgrade), `enabled` or `same`; each active mod the pack does not list as `removed`; settings as `new` or `differs`; servers; the game version comparison; and a fingerprint, for Admin and Monitor (FR439; ADR-3 decisions 2 and 4).
3. **Given** an entry whose version the mod database does not publish, **then** it is `unavailable` with the newest compatible release offered; **given** one not on the mod database, **then** `not-on-moddb` (FR439). The answer says which entries start chosen (ADR-3 decision 3).
4. **Given** `?against=empty`, **then** every mod is previewed as an addition and every setting as new (ADR-4 decision 2).
5. **Given** packs from RiftLauncher's own tests and one exported by RiftLauncher v1.7.0-beta.16, **then** each is read as RiftLauncher reads it; the story records the RiftLauncher commit checked (ADR-1 decision 3).
6. **Given** repeated lookups of one mod, **then** `ModApiClient.get_mod` answers from a cache for up to 5 minutes, as the browse list does; "Check for updates" and installs still fetch fresh data (closes `VSS-g4uy`).
7. `just check` green.

## Tasks / Subtasks

- [x] Task 1: Cache mod lookups for 5 minutes, fresh for update checks and installs + tests (AC 6)
  - [x] `ModApiClient.get_mod(slug, *, fresh=False)`: answers from an in-memory cache for `BROWSE_CACHE_TTL` (5 minutes), a "not found" answer included; failures are not cached; the cache is bounded. `fresh=True` asks the mod database and stores the answer.
  - [x] Fresh callers: `resolve_install` (install), `ModService._prepare_version_change` (version change, update, update all), `ModUpdateService._check_one` (manual and scheduled "Check for updates"). Cached callers: `GET /mods/lookup/{slug}` and the modpack preview.
  - [x] Tests: a second lookup within 5 minutes sends no request; after 5 minutes it does; `fresh=True` sends one and refreshes the cache; a failure is not cached; install, version change and an update check each send a request although the mod is cached.
- [x] Task 2: Compare a pack's mods with a world's, and the fingerprint + tests (AC 2, 4)
  - [x] `models/modpack_preview.py`: the preview answer's models (shape in Dev Notes).
  - [x] `services/modpack_preview.py`: each pack mod against the active world's list by mod ID ignoring case (`added`, `version`, `enabled`, `same`), each active mod the pack does not list `removed`, sorted by mod key; a mod ID the pack lists twice keeps its first entry and the others are reported; against an empty list everything is `added`. Reuses `mod_copy` (`mod_key`, `index_active`, `active_mods`, the side model and the entry fields of its fingerprint).
  - [x] Fingerprint over the pack's canonical JSON, the comparison target (`active` with the world id, or `empty`) and the active world's list, as `mod_copy.fingerprint` covers it.
  - [x] The game version comparison (pack vs installed base version, `compare_game_versions`), servers and the read report.
  - [x] Tests: each change kind, case-insensitive matching, duplicates, sorting, fingerprint stability and what changes it.
- [x] Task 3: Mod database lookups, substitutes and the starting choice + tests (AC 3)
  - [x] Each `added` or `version` entry looked up (cached, concurrently, bounded): `available` (the pack's release has a file), `unavailable` (no such release, or no file) with the newest compatible release with a file offered (compatible first, then not verified), `not-on-moddb` (no entry, or an entry whose releases are another mod ID), `lookup-failed` (the mod database did not answer).
  - [x] Upgrade or downgrade: the mod database's release order when both versions are listed (as version changes and update checks order them), else `is_newer`; also for the substitute.
  - [x] `choosable` and `chosen` per ADR-3 decision 3: `added`, `version` and `enabled` chosen when choosable; `removed` choosable and unchosen; `same` neither; `not-on-moddb`, `lookup-failed`, an unavailable entry with no substitute, and a version change of an uploaded or linked mod not choosable.
  - [x] Tests: each status, the substitute rules, directions, choices, one failed lookup not failing the others.
- [x] Task 4: The pack's settings against the active world's `ModConfig` + tests (AC 2, 4)
  - [x] Each settings key as `new`, `differs`, `same` or `blocked`, read safely: the path built from the key's segments under `ModConfig`, no symlinked folder on the way (as `mod_config_copy` checks), only a regular file read, never through a symlink.
  - [x] For the diff (Story 34.6): the disk file's sha256 and size, and its text for an Admin key when UTF-8 and within the size limits; never for a Monitor key (the config files API redacts secrets for Monitor). The pack digest's agreement with its text (`digest_matches`). All settings start unchosen.
  - [x] Tests: each status, symlinks (file and folder), a folder in the file's place, non-UTF-8, size limits, Monitor gets no text, `against=empty`.
- [x] Task 5: `POST /mods/modpack/preview` + tests (AC 1, 2, 4, 5)
  - [x] The body is the pack, at most 8 MiB (refused by `Content-Length` first, then counted while reading), as `POST /mods/upload` takes its body; `?against=active|empty`; Admin and Monitor; stateless.
  - [x] 422 `MODPACK_INVALID` / `MODPACK_TOO_LARGE` with the field named; 502 `WORLDS_INVALID` as `GET /mods/compare`.
  - [x] Tests: roles, refusals, drops reported with mods still previewed, `against=empty`, and every RiftLauncher fixture (packs and the v1.7.0-beta.16 exports) through the route, read as RiftLauncher reads it.
- [ ] Task 6: Validation and documentation (AC 7)
  - [ ] `just check` and `just semgrep` green; the preview response shape and fingerprint in Dev Notes; ADR changes recorded; Dev Agent Record and File List; story to review.

## Dev Notes

### Base and scope

- **34.2 is based on 34.1 part A, commit b9ee1f70, to share the ADR-1 model.** The plan based it on `plan/epic-34`; the coordinator had ADR-1's model written once, as Story 34.1 part A, and this story uses it (`models/modpack.py`, `services/modpack_format.py`; public API in `34-1-the-api-exports-a-modpack.md`, "Part A's public API"). No second model.
- Story 34.1's export routes (`GET /mods/modpack`, `GET /mods/modpack/preview-export`, `public_host`) are built in parallel on `story/34-1-...`; this story adds only `POST /mods/modpack/preview` to the mods router, self-contained, so the branches merge cleanly.
- Not here: the import (Story 34.3), a new world from a pack (34.4), any web change (34.6).

### What to reuse

- Reading: `read_modpack(raw)` → `ModpackReadResult(manifest, report)`; errors `ModpackInvalidError` / `ModpackTooLargeError` with `.code`, `.message`, `.field`, `.detail()`.
- Comparing: `services/mod_copy.py` (`mod_key`, `index_active`, `active_mods`, `ModCopySide`, `_entry_fields` for the fingerprint). `compare()` itself takes another world's `SourceMod`s (files with sizes), so the pack's comparison is its own function on the same helpers.
- Release choice: `select_install_release` (`services/mod_release_selection.py`), `check_compatibility` (`services/mod_api.py`), `is_newer` (`services/mod_releases.py`), `compare_game_versions` (`services/mod_compatibility.py`).
- Body: `POST /mods/upload` (`routers/mods.py`) refuses by `Content-Length`, then counts while reading `request.stream()`.
- `ModConfig` safety: `mod_config_copy._symlinked_folder` and its rule that nothing is read or written through a symlink.

### Security

- Monitor may preview (ADR-3 decision 2). The config files API redacts secrets in `ModConfig` files for Monitor (`services/config_files.py` `read_file`), so the preview gives a Monitor key no disk text, only status, digest and size.
- Settings keys already pass RiftLauncher's rules (no `..`, no empty segment, no backslash); the path is still built from the segments and checked for symlinked folders.

### Testing

- Mock the mod database with `respx`, as `tests/test_mod_api.py` and `tests/test_mod_service.py` do; the router tests follow `tests/test_mod_copy_router.py` (worlds, `ModService` on the main world, dependency overrides).

### References

- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (ADR-1, ADR-3, ADR-4)
- `_bmad-output/planning-artifacts/epics.md`, "Story 34.2"
- `_bmad-output/planning-artifacts/prd.md`, FR439, FR443
- `_bmad-output/implementation-artifacts/34-1-the-api-exports-a-modpack.md`
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

### Completion Notes List

### File List

- `api/src/vintagestory_api/services/mod_api.py` (modified, Task 1)
- `api/src/vintagestory_api/services/mods.py` (modified, Task 1)
- `api/src/vintagestory_api/services/mod_updates.py` (modified, Task 1)
- `api/tests/test_mod_lookup_cache.py` (new, Task 1)
- `api/tests/test_mod_operation_lock.py`, `api/tests/test_mod_operation_lock_router.py`, `api/tests/test_mod_updates.py`, `api/tests/test_mod_upload.py` (modified, Task 1: their `get_mod` stand-ins accept `fresh`)
- `api/src/vintagestory_api/models/modpack_preview.py` (new, Task 2)
- `api/src/vintagestory_api/services/modpack_preview.py` (new, Tasks 2 to 5)
- `api/src/vintagestory_api/services/mod_copy.py` (modified, Task 2: `_side` and `_entry_fields` made public as `copy_side` and `entry_fields`, for the preview)
- `api/tests/test_modpack_preview.py` (new, Tasks 2 to 4)
- `api/src/vintagestory_api/routers/mods.py` (modified, Task 5: `POST /mods/modpack/preview`)
- `api/tests/test_modpack_preview_router.py` (new, Task 5)
