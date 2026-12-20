# Story 34.2: The API Reads and Previews a Modpack

Status: review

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
- [x] Task 6: Validation and documentation (AC 7)
  - [x] `just check` and `just semgrep` green; the preview response shape and fingerprint in Dev Notes; ADR changes recorded; Dev Agent Record and File List; story to review.

## Dev Notes

### Base and scope

- **34.2 is based on 34.1 part A, commit b9ee1f70, to share the ADR-1 model.** The plan based it on `plan/epic-34`; the coordinator had ADR-1's model written once, as Story 34.1 part A, and this story uses it (`models/modpack.py`, `services/modpack_format.py`; public API in `34-1-the-api-exports-a-modpack.md`, "Part A's public API"). No second model.
- Story 34.1's export routes (`GET /mods/modpack`, `GET /mods/modpack/preview-export`, `public_host`) are built in parallel on `story/34-1-...`; this story adds only `POST /mods/modpack/preview` to the mods router, self-contained, so the branches merge cleanly.
- Not here: the import (Story 34.3), a new world from a pack (34.4), any web change (34.6).

### What to reuse

- Reading: `read_modpack(raw)` → `ModpackReadResult(manifest, report)`; errors `ModpackInvalidError` / `ModpackTooLargeError` with `.code`, `.message`, `.field`, `.detail()`.
- Comparing: `services/mod_copy.py` (`mod_key`, `index_active`, `active_mods`, `ModCopySide`, `_entry_fields` for the fingerprint; made public as `copy_side` and `entry_fields`). `compare()` itself takes another world's `SourceMod`s (files with sizes), so the pack's comparison is its own function on the same helpers.
- Release choice: `select_install_release` (`services/mod_release_selection.py`), `check_compatibility` (`services/mod_api.py`), `is_newer` (`services/mod_releases.py`), `compare_game_versions` (`services/mod_compatibility.py`).
- Body: `POST /mods/upload` (`routers/mods.py`) refuses by `Content-Length`, then counts while reading `request.stream()`.
- `ModConfig` safety: `mod_config_copy._symlinked_folder` and its rule that nothing is read or written through a symlink.

### The preview's answer (for Stories 34.3, 34.4 and 34.6)

`POST /mods/modpack/preview?against=active|empty` (Admin or Monitor). Body: the pack file's bytes, at most 8 MiB, any content type. Models: `models/modpack_preview.py`; built by `services/modpack_preview.py` `preview_modpack`. Success is `{"status": "ok", "data": <ModpackPreview>}`, snake_case:

```jsonc
{
  "against": "active",                 // or "empty" (ADR-4 decision 2)
  "world": "main",                     // the active world's id; null against "empty"
  "pack": {"name": "Friends", "game_version": "1.21.6", "mod_count": 7, "server_count": 1, "setting_count": 2},
  "game_version": {"pack": "1.21.6", "installed": "1.22.7", "comparison": "older"},  // same|older|newer|unknown
  "mods": [                            // pack mods and removals, sorted by mod ID ignoring case (the import's order)
    {
      "modid": "carryon",              // the pack's spelling; the world's for "removed"
      "name": "Carry On",              // mod database name > installed modinfo name > pack name > mod ID
      "change": "version",             // added | version | enabled | same | removed
      "pack_version": "1.8.0",         // null for "removed"
      "installed": {"filename": "carryon_1.9.0.zip", "version": "1.9.0", "enabled": true,
                    "source": "moddb", "source_url": null, "asset_id": 12},   // null for "added"
      "direction": "downgrade",        // "version" only: upgrade | downgrade | null (cannot be ordered)
      "moddb": {                       // "added" and "version" only, else null
        "status": "unavailable",       // available | unavailable | not-on-moddb | lookup-failed
        "name": "Carry On", "asset_id": 12, "mod_id": "carryon",
        "compatibility": null,         // the pack's release vs the installed game version, when available
        "substitute": {"version": "1.9.2", "compatibility": "compatible", "direction": "upgrade"},
        "message": "The mod database does not publish version 1.8.0 of 'carryon'"
      },
      "choosable": true,               // the import can make this change
      "chosen": true,                  // starting choice (ADR-3 decision 3)
      "blocked_reason": null           // why not choosable
    }
  ],
  "duplicate_mods": [{"index": 4, "modid": "CarryOn", "version": "2.0.0"}],  // later entries of a mod ID listed twice
  "settings": [                        // sorted by key; all start unchosen
    {
      "key": "carryon/config.json",
      "status": "differs",             // new | differs | same | blocked
      "sha256": "<the pack's digest>",
      "digest_matches": true,          // false: the import refuses it (MODPACK_SETTING_MISMATCH)
      "size": 120,                     // the pack text's UTF-8 bytes
      "disk": {"sha256": "...", "size": 98, "text": "{...}", "text_omitted": null},  // null for new/blocked/empty
      "choosable": true, "chosen": false, "blocked_reason": null
    }
  ],
  "servers": [{"id": "s1", "name": "Home", "host": "play.example.org", "port": 42420, "last_launched": -1}],
  "dropped": {"servers_ignored": false, "dropped_servers": [{"index": 1, "id": "bad", "reason": "invalid-port", "message": "..."}],
              "dropped_server_count": 1, "servers_past_limit": 0,
              "settings_refused": null},  // or {"reason": "bad-key"|"bad-value"|"too-many", "key": "...", "message": "..."}
  "fingerprint": "<64 hex>"
}
```

**Starting choice and `choosable`:** `added` and `version` are choosable (and chosen) when `moddb.status` is `available`, or `unavailable` with a `substitute` (the import then installs `substitute.version`); `not-on-moddb`, `lookup-failed`, `unavailable` without a substitute, and a `version` change of a mod installed from an upload or a link are not choosable. `enabled` is choosable and chosen (no lookup). `removed` is choosable and unchosen. `same` is neither. Settings are choosable unless `blocked` or `digest_matches` is false, and never start chosen.

**`disk.text`:** only for an Admin key, a UTF-8 file of at most 2 MiB (`CONFIG_FILE_MAX_BYTES`), all texts of one preview together at most 8 MiB; otherwise null with `text_omitted` `monitor`, `too-large` or `not-utf8`. The pack's side of a diff is the pack's own text, which the web already holds.

**Fingerprint** (`preview_fingerprint`): sha256 (hex) of `json.dumps({"against", "world", "pack", "active_mods"}, sort_keys=True, separators=(",", ":"))` where `pack` is `canonical_pack_json(manifest)` (the manifest as read, with RiftLauncher's normalization and drops, `model_dump(mode="json", by_alias=True)`, sorted keys, compact, ASCII), `world` the active world's id, and `active_mods` the sorted `mod_copy.entry_fields` of every active mod entry (file, mod ID, version, enabled, source, source URL, asset ID; not `installed_at`), as Epic 32's fingerprint covers the active world. `against=empty` has `world: null` and no mods. Story 34.3 recomputes it from the pack it is sent and the world's list then, and answers 409 `MODS_CHANGED` when it differs. It does not cover the `ModConfig` files or the mod database's answers.

**Errors:** 422 `{"detail": {"code": "MODPACK_INVALID", "message": "...", "field": "mods[0].version"}}` (`field` when one caused it), 422 `MODPACK_TOO_LARGE` (over 8 MiB by `Content-Length` or as read, or more than 2000 mods; `field: "mods"` for the latter), 502 `WORLDS_INVALID` (`against=active` only), 401 without a key.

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

**RiftLauncher commit checked:** `0938cdb701ac14b9630621cd29e04dc5ebe2f0b0` (`0938cdb7`, the `v1.7.0-beta.16` tag), as Story 34.1 part A recorded; its `src/domain/mods/importModpack.ts` was read again here (cloned into the session scratchpad, nothing installed or run) for how RiftLauncher's import plans skip, install, reinstall-enabled and downgrade, and its substitute rule (`pickRelease`: exact version, else the newest release tagged for the installed series, else the newest).

**Checks (2026-12-20, about 4:35 PM ET, at the Task 5 commit plus the Task 6 documents):** `just check` exit 0: API 6493 passed (161 added by this story: 13 in `test_mod_lookup_cache.py`, 77 in `test_modpack_preview.py`, 71 in `test_modpack_preview_router.py`, parametrized cases counted), web 5229 passed, every script test passed, ruff, Prettier and pyright clean (0 errors). `just semgrep`: 0 findings (280 rules, 345 files); no `nosemgrep` added. No Docker or E2E check: the ACs ask for none, and `project-context.md` asks for no API-level E2E; Story 34.6 plans the import E2E.

**Mutation checks:** with any one of the three `fresh=True` call sites reverted to a cached lookup, `test_mod_lookup_cache.py` fails.

### Implementation decisions

- **34.2 is based on 34.1 part A, commit b9ee1f70, to share the ADR-1 model.** No change to part A's modules (`models/modpack.py`, `services/modpack_format.py`).
- **Cache (AC 6, VSS-g4uy).** `ModApiClient.get_mod(slug, *, fresh=False)` keeps each answer, a "not found" included, for `BROWSE_CACHE_TTL` (5 minutes), at most `MOD_CACHE_MAX_ENTRIES` (1000, oldest evicted); failures are not kept; each caller gets a deep copy. Fresh callers: `resolve_install` (every install, the modpack import's to come included), `ModService._prepare_version_change` (version change, update, update all) and `ModUpdateService._check_one` (the manual "Check for updates" and the scheduled check, which share it). Their fresh answer refreshes the cache. Cached: `lookup_mod` (`GET /mods/lookup/{slug}`, the Installed tab) and the preview.
- **Reuse of Epic 32.** The pack comparison is its own function (`compare_pack`): `mod_copy.compare` takes another world's files (`SourceMod` with sizes and times). It reuses `mod_key`, `index_active`, `active_mods`, `ModCopySide` and the fingerprint's entry fields; `_side` and `_entry_fields` were made public (`copy_side`, `entry_fields`) for it, with no behaviour change.
- **Upgrade or downgrade.** The mod database's release order when it lists both versions (as `change_version`'s "older" reason and `evaluate_update` order releases), else `is_newer` (the repo's version comparison), else null. RiftLauncher compares version numbers; list order is the manager's rule (Epic 14 ADR-1).
- **Substitute.** The newest release of the mod ID with a file whose compatibility is `compatible`, else `not_verified` (same major.minor, untagged, or no server installed), as the update check prefers; none when every release is incompatible. RiftLauncher falls back further to the newest release whatever its tags; the manager does not offer an incompatible release silently, and the entry is then not choosable with the reason.
- **Lookups** run at most 8 at once, through the cache, only for `added` and `version` (RiftLauncher also looks up nothing for a copy it would skip). A failed lookup is `lookup-failed` for that mod (RiftLauncher's `lookup-failed`), never a failed preview.
- **Everything local is read before the first await** (world list, `ModConfig`, fingerprint), so the fingerprint describes what the preview shows.
- **Body.** Read into memory (at most 8 MiB, refused by `Content-Length` first, then counted), not into a working file as uploads are: the preview keeps nothing. 422 for too large, as the ADR says, where uploads answer 413.
- **`field` in the 422 detail** besides `code` and `message`, as other mods routes add keys (`MOD_ALREADY_INSTALLED`).
- **Dependencies (ADR-3 decision 9): not in the preview.** The mod database API publishes no dependencies (they are only in each release's `modinfo.json` inside the archive; `models/moddb.py` normalizes no such field), so listing them would mean downloading every archive.

### ADR changes (Stop-and-report rule: planner decisions only)

In `architecture/epic-34-riftlauncher-modpacks.md`, each marked "Story 34.2"; none touches a maintainer decision (the starting choice of decision 3 is as the maintainer decided):

1. **ADR-3 decision 2, details it left open:** `lookup-failed`; `not-on-moddb` also for an entry whose releases are another mod ID; the substitute rule; a mod ID listed twice keeps its first entry and the rest are reported; a version change of an uploaded or linked mod cannot be chosen (`change_version` refuses it); settings also `same` and `blocked`, and a digest mismatch cannot be chosen (decision 6 refuses it); the disk text goes to Admin keys only, because the config files API redacts `ModConfig` secrets for Monitor.
2. **ADR-3 decision 9:** the preview does not list dependencies, for the reason above; Story 34.3 may report them from the archives it downloads.

### Completion Notes List

- **AC 1 (refused and dropped, FR443):** `test_modpack_preview_router.py::TestRefusals` (not JSON, a bad field named in `field`, more than 2000 mods, a body over 8 MiB, a declared length over 8 MiB refused before reading, exactly 8 MiB read, `WORLDS_INVALID`) and `TestDrops` (bad server rows dropped with index and reason, a bad settings block dropped with its key, the mods still previewed).
- **AC 2 (the preview, FR439):** `TestThePreview::test_previews_each_change_against_the_active_world` (every change kind, directions, lookups, choices, game version, fingerprint, servers, dropped), `test_answers_any_role`, `test_needs_a_key`, `test_the_fingerprint_is_stable_and_follows_the_world`, `test_keeps_nothing`, `test_servers_are_shown`, `test_a_mod_listed_twice_is_reported`; `TestSettings` (route) and `test_modpack_preview.py::TestCompare`, `TestFingerprint`, `TestGameVersion`, `TestSettings` (each status, symlinked file, folder and `ModConfig`, a folder or file in the wrong place, non-UTF-8, size limits, Monitor gets no text).
- **AC 3 (mod database and starting choice):** `test_modpack_preview.py::TestJudgeLookup` (available, unavailable with the newest compatible substitute, same major.minor, no file, nothing compatible, no game version, substitute direction, not on the mod database, another mod's entry, mod ID case), `TestVersionDirection`, `TestLookupRows` (only additions and version changes asked, one failure fails one mod, an unlookupable mod ID, the cache), `TestPreviewMod` (every choice rule); through the route in `test_previews_each_change_against_the_active_world` and `test_an_unreachable_mod_database_fails_only_the_lookups`.
- **AC 4 (`against=empty`):** `TestAgainstEmpty` (every mod added and every setting new with an installed world around it, no world, a different fingerprint, `against` validated, works without the worlds registry).
- **AC 5 (RiftLauncher's packs):** `TestRiftLauncherPacks::test_each_pack_from_riftlaunchers_tests` (all 45 fixtures from RiftLauncher's tests and generated edges: accepted ones with the same mods, servers, settings and settings refusal as RiftLauncher's recorded reading; refused ones with its code) and `test_each_pack_riftlaunchers_export_wrote` (the two packs v1.7.0-beta.16's export code wrote); `test_the_fixtures_cover_accepted_refused_and_dropped_packs`. Commit checked: `0938cdb7`.
- **AC 6 (cache, VSS-g4uy):** `test_mod_lookup_cache.py::TestTheCache` (a second lookup sends no request, 5 minutes as the browse list, expiry, `fresh` refreshes, "not found" cached, failures not, copies, eviction, clearing) and `TestWhoAsksAfresh` (the lookup route cached; an install, a version change and "Check for updates" each see a release published after the cached lookup).
- **AC 7:** `just check` green (above).
- Four existing tests replace `get_mod` with a stand-in; their stand-ins now accept `fresh` (`test_mod_operation_lock.py`, `test_mod_operation_lock_router.py`, `test_mod_updates.py`, `test_mod_upload.py`).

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
- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (modified, Task 6: ADR changes above)
- `_bmad-output/implementation-artifacts/34-2-the-api-reads-and-previews-a-modpack.md` (new)
