# Story 34.2: The API Reads and Previews a Modpack

Status: done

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

**`disk.text`:** only for an Admin key, a UTF-8 file of at most 2 MiB (`CONFIG_FILE_MAX_BYTES`), all texts of one preview together at most 8 MiB; otherwise null with `text_omitted` `monitor`, `same` (the file's bytes are the pack's text: no text given and none of the 8 MiB spent, since the web diffs only `differs`; review finding 6), `too-large` or `not-utf8`. `monitor` wins over the others. The pack's side of a diff is the pack's own text, which the web already holds.

**Fingerprint** (`preview_fingerprint`): sha256 (hex) of `json.dumps({"against", "world", "pack", "active_mods"}, sort_keys=True, separators=(",", ":"))` where `pack` is `canonical_pack_json(manifest)` (the manifest as read, with RiftLauncher's normalization and drops, `model_dump(mode="json", by_alias=True)`, sorted keys, compact, ASCII), `world` the active world's id, and `active_mods` the sorted `mod_copy.entry_fields` of every active mod entry (file, mod ID, version, enabled, source, source URL, asset ID; not `installed_at`), as Epic 32's fingerprint covers the active world. `against=empty` has `world: null` and no mods. Story 34.3 recomputes it from the pack it is sent and the world's list then, and answers 409 `MODS_CHANGED` when it differs. It does not cover the `ModConfig` files or the mod database's answers.

**Errors:** 422 `{"detail": {"code": "MODPACK_INVALID", "message": "...", "field": "mods[0].version"}}` (`field` when one caused it), 422 `MODPACK_TOO_LARGE` (over 8 MiB by `Content-Length` or as read, or more than 2000 mods; `field: "mods"` for the latter), 502 `WORLDS_INVALID` (`against=active` only), 401 without a key.

### Security

- Monitor may preview (ADR-3 decision 2). The config files API redacts secrets in `ModConfig` files for Monitor (`services/config_files.py` `read_file`), so the preview gives a Monitor key no disk text, only status, digest and size.
- Settings keys already pass RiftLauncher's rules (no `..`, no empty segment, no backslash); the path is still built from the segments and checked for symlinked folders.

### Safe opens under `ModConfig` (review, for Story 34.3)

`services/safe_open.py` opens a path under a trusted root folder one segment at a time, each segment relative to the folder opened before it (`dir_fd`) with `O_NOFOLLOW`, so a folder swapped for a symlink between a check and an open cannot lead outside the root. The preview reads settings files with it; Story 34.3 can write them with it.

```python
@contextmanager
def open_folder_under(root: Path, segments: Sequence[str], *, create: bool = False) -> Generator[int | None]
@contextmanager
def open_file_under(root: Path, segments: Sequence[str], flags: int = os.O_RDONLY, *,
                    mode: int = 0o644, create_folders: bool = False) -> Generator[OpenedFile | None]
class OpenedFile: fd: int; info: os.stat_result          # fd closed by the with block
class SafeOpenError(Exception): path: str; reason: str; error: OSError | None
# Added in the join with Story 34.1: the same, below a folder the caller holds open
@contextmanager
def open_folder_at(folder_fd: int, segments: Sequence[str], *, create: bool = False) -> Generator[int | None]
@contextmanager
def open_file_at(folder_fd: int, segments: Sequence[str], flags: int = os.O_RDONLY, *,
                 mode: int = 0o644, create_folders: bool = False) -> Generator[OpenedFile | None]
```

- `open_folder_at` / `open_file_at` never close `folder_fd` (with no segments, `open_folder_at` yields it as is); paths in their errors are relative to it (`sub/a.json`). Story 34.1's export opens `ModConfig` with `open_folder_under` and reads each file, also those `os.fwalk` lists, with `open_file_at`.

- `root` (a world's data folder) is trusted and opened by its path; every segment below it (`["ModConfig", "carryon", "config.json"]`) is opened with `O_NOFOLLOW` (folders also `O_DIRECTORY`). Segments must be single names (`ValueError` otherwise).
- An entry already there that is not a regular file (a symlink, a folder, a FIFO, a device) is refused from its `lstat` relative to the open folder, without being opened (since the join: Story 34.1 never opened a FIFO or device). Otherwise the file is opened with `flags | O_NOFOLLOW | O_NONBLOCK` and refused unless `fstat` says it is a regular file, so one put there after the check is still refused and a FIFO never blocks (for writing with no reader, `ENXIO`). With `O_CREAT | O_EXCL`, an existing symlink or FIFO is therefore refused as such, not as `File exists`.
- Missing root, folder or file: yields None, unless `create` / `create_folders` (folders, mode 0o755) or `O_CREAT` (the file) makes it.
- Refusals raise `SafeOpenError` with `path` as the admin knows it (`ModConfig/sub`) and `reason` one of `IS_SYMLINK`, `IS_NOT_A_FOLDER`, `IS_A_FOLDER`, `IS_NOT_A_REGULAR_FILE` or `could not be opened: <OS reason>` (then `error` holds the `OSError`). Kinds come from the errno (`ELOOP`, `EISDIR`, `ENXIO`); Linux answers a symlink opened with `O_DIRECTORY | O_NOFOLLOW` with `ENOTDIR`, as for a file, so those are told apart by `os.stat(name, dir_fd=parent, follow_symlinks=False)`, never by a path.
- Every descriptor is closed when the `with` block ends, also on an error, and also when one of them fails to close (the first such failure is raised after the rest are closed). Do not close the yielded one; wrap it only with `os.fdopen(fd, ..., closefd=False)`. For an atomic write, open the folder with `open_folder_under(..., create=True)` and create the temporary file and `os.replace(..., src_dir_fd=fd, dst_dir_fd=fd)` relative to it.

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

**Checks after the review follow-ups (2026-12-20, about 4:54 PM ET, at `7518b531`):** `just check` exit 0: API 6554 passed (61 added: 30 in `test_safe_open.py`, 7 in `test_mod_lookup_cache.py`, 24 in `test_modpack_preview.py`, parametrized cases counted), web 5229 passed, every script test passed, ruff, Prettier and pyright clean (0 errors). `just semgrep`: 0 findings (280 rules, 346 files); no `nosemgrep` added. Review mutation checks: without `O_NONBLOCK` both FIFO tests fail (by the 5-second alarm, not a hang); without the fetch-number check `test_a_slow_answer_does_not_replace_a_fresher_one` fails; without the shared fetch four `TestConcurrentLookups` tests fail.

**Mutation checks:** with any one of the three `fresh=True` call sites reverted to a cached lookup, `test_mod_lookup_cache.py` fails.

### Implementation decisions

- **34.2 is based on 34.1 part A, commit b9ee1f70, to share the ADR-1 model.** No change to part A's modules (`models/modpack.py`, `services/modpack_format.py`).
- **Cache (AC 6, VSS-g4uy).** `ModApiClient.get_mod(slug, *, fresh=False)` keeps each answer, a "not found" included, for `BROWSE_CACHE_TTL` (5 minutes), at most `MOD_CACHE_MAX_ENTRIES` (1000, oldest evicted); failures are not kept; each caller gets a deep copy. Since the review, concurrent misses for a slug share one request, and an answer never replaces one from a fetch that started later (Review Follow-ups 3). Fresh callers: `resolve_install` (every install, the modpack import's to come included), `ModService._prepare_version_change` (version change, update, update all) and `ModUpdateService._check_one` (the manual "Check for updates" and the scheduled check, which share it). Their fresh answer refreshes the cache. Cached: `lookup_mod` (`GET /mods/lookup/{slug}`, the Installed tab) and the preview.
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

### Review Follow-ups (2026-12-20)

The reviewer passed the story with nits; each finding was checked against the code before it was changed, and all nine held. Commits `e7ae8e8f`, `60433f98`, `9deaa69f`, `7518b531`; no API contract change except the new `text_omitted` value `same`.

1. **[Medium] A FIFO under `ModConfig` blocked the event loop.** The settings file is now opened with `O_NONBLOCK` (in `safe_open.open_file_under`), so a FIFO opens at once and `fstat` blocks it as `ModConfig/<key> is not a regular file`. Tests: `test_modpack_preview.py::TestSettings::test_a_fifo_is_blocked_without_waiting`, `test_safe_open.py::TestRefusals::test_a_fifo_is_refused_without_waiting` (reading and writing; both run under a 5-second `SIGALRM`, so a regression fails instead of hanging; both fail with `O_NONBLOCK` removed).
2. **[Medium] Folders checked by path, then the file opened by path (TOCTOU).** New reusable `services/safe_open.py` (see "Safe opens under `ModConfig`" in Dev Notes): from the world folder, `ModConfig` and each segment are opened with `O_RDONLY | O_DIRECTORY | O_NOFOLLOW` relative to the folder before them, the file with `dir_fd`, every fd closed in `finally`. `_check_folders` and `_shown` are gone; `_read_disk_file` reads through it. Same statuses and reasons. Tests: `test_safe_open.py` (30: reading, every refusal, a folder swapped for a symlink in the middle of the walk is refused, a folder swapped after it was opened changes nothing, descriptors counted in `/dev/fd` before and after, creating folders and files, bad segments) and `TestSettings::test_a_folder_swapped_for_a_symlink_while_it_is_read_is_blocked` (the swap happens between opening `ModConfig` and opening `sub`, where the old path check would already have passed).
3. **[Medium] `get_mod`'s cache neither shared concurrent misses nor kept the newest answer.** Non-fresh misses for a slug share one request through `SharedFetches` (`_mod_fetches`, awaited through `asyncio.shield`, cancelled by `close()`), as the listings do; `fresh=True` always asks the mod database, even while a cached lookup is running. Each fetch takes a number from a counter as it starts (`_mod_fetch_numbers`), kept with the cache entry, and `_keep_mod` keeps an answer only if no later-started fetch has cached one. Tests: `test_mod_lookup_cache.py::TestConcurrentLookups` (7: one request for concurrent misses with a copy each, a failure reaches every waiter and is not kept, one cancelled waiter does not cancel the rest, fresh asks while a cached lookup runs, a slow answer does not replace a fresher one, a later answer replaces an earlier one, `close` cancels). With the number check removed, or the sharing removed, these fail.
4. **[Low] `read_body`'s `isdigit()`.** A declared length counts only as ASCII digits (`isascii() and isdigit()`); leading zeros are dropped and the digit count compared before `int()`, so `"9" * 5000` is too large rather than a `ValueError`. Anything else (`²`, `٣`, `-1`, spaces) declares nothing and the read still counts, as before for non-digits. A chunk is checked (`len(body) + len(chunk)`) before it is kept. Tests: `test_modpack_preview.py::TestReadBody` (14 cases).
5. **[Low] Unmapped `OSError`.** Any `OSError` from opening a folder or the file, `fstat` or reading is a `blocked` setting (`<path> could not be read: <reason>`), the fd closed. Tests use monkeypatching rather than `chmod 000`, so they hold also when the tests run as root: `TestSettings::test_an_unreadable_folder_is_blocked`, `test_an_unreadable_mod_config_blocks_every_file`, `test_a_read_that_fails_is_blocked`, and `test_safe_open.py` `test_an_unreadable_folder_names_the_os_error`, `test_a_failed_fstat_closes_the_file`, `test_an_unreadable_root`.
6. **[Low] `same` files spent the 8 MiB disk-text budget.** A file whose sha256 is the pack text's gets no text, `text_omitted: "same"` (new `DiskTextOmitted` value; Monitor keys still get `monitor`), and spends none of the budget. Tests: `TestSettings::test_a_same_file_gives_no_text_and_spends_none_of_the_budget`, `test_a_monitor_key_is_told_monitor_for_a_same_file`.
7. **[Low] A URL-shaped mod ID was looked up.** `lookup_rows` answers `not-on-moddb` without a request when `validate_slug` refuses the pack's mod ID (a link, or a name with spaces, which `extract_slug` would strip). Test: `TestLookupRows::test_a_mod_id_that_is_not_a_slug_sends_no_request` (3 cases, no request made).
8. **[Nit] Two `deepcopy`s per cache miss.** The cache keeps the fetched value; `get_mod` copies once on the way out, for a hit or a miss, so no caller holds the cached object (`test_changing_an_answer_does_not_change_the_cache` and the concurrent-copies test still pass).
9. **[Nit] Re-stat after a failed open.** Fell out of 2: the kind comes from the errno (`ELOOP`, `EISDIR`, `ENXIO`). On Linux a symlink opened with `O_DIRECTORY | O_NOFOLLOW` answers `ENOTDIR`, the same as a file, so that one case is told apart by an `lstat` relative to the open parent fd (`os.stat(name, dir_fd=..., follow_symlinks=False)`), which cannot be redirected by a swapped folder above it; it only chooses the message, the open is refused either way.

### Second review (2026-12-20, `adba4c76..062563ae`): PASS WITH NITS

All nine findings confirmed fixed, and `safe_open.py` confirmed fit for Story 34.3's writes. Remaining, none blocking:

- [x] (Low) `test_a_chunk_past_the_limit_is_refused_before_it_is_kept` does not observe `read_body`'s buffer, so it would also pass on the old code; the code itself checks before extending. **Done in `588ccee6`:** the test replaces the module's `bytearray` with a subclass that records the buffer's peak length and asserts it never exceeds `MAX_MODPACK_BYTES`; with `read_body` changed back to extend-then-check it fails (peak 8 MiB + 1).
- [x] (Nit) `within_seconds` in `test_safe_open.py` resets `ITIMER_REAL` on exit, cancelling `pytest-timeout`'s signal timer for the rest of the test; restore the previous timer. **Done in `d3d515ca`:** it keeps what `setitimer` returned and, on exit, puts back the previous handler and re-arms the previous timer with the time it had left (at once if already past). Test: `TestWithinSeconds::test_puts_back_the_timer_and_handler_it_replaced`.
- [x] (Nit) `open_folder_under`'s `finally` stops closing descriptors if one `os.close` raises. **Done in `7ae6ba4a`:** `_close_all` closes each descriptor in its own `try` and raises the first failure once all were tried; the root is closed in its own `finally` since `90a4bfb8`. Test: `TestClosing::test_a_failed_close_does_not_leave_the_others_open` (fails on the old loop).
- Notes for Story 34.3, handed to its review: `O_CREAT | O_EXCL` on a symlink answers `EEXIST`, not `ELOOP`; `os.replace` with `dir_fd` replaces a symlink at the destination instead of failing, so check the destination with `os.stat(name, dir_fd=fd, follow_symlinks=False)` first.

These are carried to the epic's consolidation of the safe `ModConfig` helpers (with Story 34.1's export helper) when the tracks join: done there, see "Join with Story 34.1" below.

### Join with Story 34.1 (2026-12-20)

Story 34.2 was built on `b9ee1f70` (Story 34.1 part A) while part B (the export) went on in parallel; its PR targets `story/34-1-the-api-exports-a-modpack`, so the two were joined on this branch, by merge, never by rebase.

- **Merge `4466c9ec`** of `story/34-1-the-api-exports-a-modpack` at `cef8c51f`. Two conflicts:
  - `sprint-status.yaml`: both stories `done` (each side had the other's old status); the rest agreed. `just sprint get` confirms both.
  - `routers/mods.py`: both stories' imports and routes kept. Both defined `_modpack_refusal`; there is now one, used by all three modpack routes: 409 `SERVER_NOT_INSTALLED` for `GameNotInstalledError` (the export's), otherwise 422 with the error's `code` and `message` plus `field` when one field caused it (the preview's). So the export's 422 now names its field too (for example `configs['missing.json']` for `MODPACK_CONFIG_INVALID`), a harmless addition, consistent between the routes. Tests: `test_modpack_export_router.py::TestConfigs::test_the_refusal_names_the_field`, and `TestExport::test_no_game_server_installed` checks the 409 has no `field`. The literal `/modpack`, `/modpack/preview-export` and `/modpack/preview` routes stay before every `/{slug}` route.
  - `just check` passed on the merged tree before the merge commit (API 6714, web 5229).
- **One safe-open implementation (`90a4bfb8`).** The export read `ModConfig` files through its own descriptor walk; it now uses `safe_open.py`:
  - Added to `safe_open.py`: `open_folder_at` and `open_file_at` (the walk below a folder the caller holds open; `open_folder_under` and `open_file_under` now open the root and delegate, with unchanged signatures and behavior), and the `lstat` check before a file is opened, so a FIFO or device is never opened, as the export promised.
  - `modpack_export.py`: `read_config` opens `ModConfig` with `open_folder_under` (`_open_mod_config`) and the file with `open_file_at` (`_config_bytes`), mapping `SafeOpenError` to the export's own reasons; `list_configs` opens `ModConfig` the same way and walks with `os.fwalk(".", dir_fd=...)`, reading each file with `open_file_at`. Removed: `_open_folder`, `_config_bytes_at`, `_setting_at`, `_FOLDER_FLAGS`, `_FILE_FLAGS`, `_NOT_FOUND`. Kept: every message naming the key, the symlink and non-regular-file refusals, the 8 MiB limit (by `fstat` and on the read), no digest in the listing, the symlinked-`ModConfig` skipped entry, the truncation rules. All 34.1 tests pass unchanged.
  - Tests added to `test_safe_open.py`: `TestFromAnOpenFolder` (4), `test_a_fifo_is_refused_without_being_opened`, and three tests that an entry put there after the `lstat` check is still refused by the open and `fstat` (a FIFO without waiting, a folder, a symlink).
- **Review nits of both stories**, each ticked above and in Story 34.1 with its commit: `7ae6ba4a`, `d3d515ca`, `588ccee6` (34.2); `127a5f32`, `da6cd55b`, `058908b8` (34.1).
- **Checks (2026-12-20, about 5:15 PM ET, on `058908b8`):** `just check` exit 0: API 6727 passed (13 added since the merge), web 5229 passed, every script test passed, ruff, Prettier and pyright clean (0 errors). `just semgrep`: 0 findings (280 rules, 347 files). No suppression and no `nosemgrep` added.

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
- `_bmad-output/implementation-artifacts/34-2-the-api-reads-and-previews-a-modpack.md` (new; review follow-ups)
- `api/src/vintagestory_api/services/safe_open.py` (new, review: safe opens under a root)
- `api/tests/test_safe_open.py` (new, review)
- Modified in the review: `api/src/vintagestory_api/services/mod_api.py`, `api/src/vintagestory_api/services/modpack_preview.py`, `api/src/vintagestory_api/models/modpack_preview.py` (`text_omitted: "same"`), `api/tests/test_mod_lookup_cache.py`, `api/tests/test_modpack_preview.py`
- Joined with Story 34.1 (merge `4466c9ec`; Story 34.1's own files are in its File List): `api/src/vintagestory_api/routers/mods.py` (one `_modpack_refusal` for both stories), `api/tests/test_modpack_export_router.py` (the export's 422 names its field), `_bmad-output/implementation-artifacts/sprint-status.yaml`
- Modified in the join: `api/src/vintagestory_api/services/safe_open.py` (`open_folder_at`, `open_file_at`, the check before opening, `_close_all`), `api/tests/test_safe_open.py`, `api/src/vintagestory_api/services/modpack_export.py` (reads through `safe_open`, symlinked folders pruned, bookmark docstrings), `api/tests/test_modpack_export.py`, `api/tests/test_modpack_preview.py` (the `read_body` buffer test), `_bmad-output/implementation-artifacts/34-1-the-api-exports-a-modpack.md` (its review nits ticked)
