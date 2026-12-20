# Story 34.1: The API Exports a Modpack

Status: done

<!-- Implements Epic 34 ADR-1 (the modpack file) and ADR-2 (exporting). FR435 to FR438. Branch story/34-1-the-api-exports-a-modpack, from plan/epic-34 (36104458). API only; Story 34.5 adds the web's export dialog and the "Public address" setting's field. The story is done in two parts: part A (Tasks 1 to 3, ADR-1) is the modpack format model, which Story 34.2 also builds on (its branch starts from part A's last commit); part B (Tasks 4 to 6, ADR-2) is the export routes, on this branch after part A. -->

## Story

As an **administrator**,
I want **to download my world's mods as a RiftLauncher modpack**,
so that **players install exactly the server's mods in one step**.

## Acceptance Criteria

1. **Given** `GET /mods/modpack`, **then** it answers a file RiftLauncher's reader accepts, with the active world's enabled mod database mods, named after the world, with the installed base game version; `variant=server` keeps mods whose side is not Client, an unknown side counting as server, and adds ` (Server)` to the name (FR435, FR436; ADR-2 decisions 1 and 2).
2. **Given** mods not from the mod database, **then** they are left out and named in `X-Modpack-Left-Out` and in `GET /mods/modpack/preview-export` (FR436; ADR-2 decision 3).
3. **Given** `bookmark=true` and a `public_host` setting, **then** one `servers` row has the server's name, that host and the config's port, with `lastLaunched: -1`; with `public_host` empty, 422 (FR437; ADR-2 decision 4).
4. **Given** `configs=<key>`, **then** each named `ModConfig` file is in `settings` with its UTF-8 text and sha256; a missing, non-UTF-8, symlinked or badly named file answers 422 naming it (FR438).
5. **Given** an export past 8 MiB or 2000 entries, **then** 422 `MODPACK_TOO_LARGE` (ADR-2 decision 5).
6. **Given** each exported fixture, **then** it passes the ADR-1 model, which a test checks against packs from RiftLauncher's own tests (ADR-1 decisions 1 and 3).
7. `just check` green.

## Tasks / Subtasks

### Part A: the modpack format (ADR-1)

- [x] Task 1: The manifest model and RiftLauncher's rules + tests (AC 6)
  - [x] `models/modpack.py`: Pydantic models for the manifest (`name`, `gameVersion`, `mods` of `{modid, version, name?}`, optional `servers` of `{id, name, host, port, lastLaunched}`, optional `settings` of key → `{sha256, text}`), each field checked by the same rule functions the reader runs, with RiftLauncher's lengths counted as JavaScript counts them (UTF-16 code units).
  - [x] The rules, each citing its RiftLauncher source: required strings (non-empty, no NUL, at most 256/128/256/256), bookmarks (`normalizeServerBookmarks`/`checkServerBookmark`: at most 50, id at most 128 and unique, name trimmed with JavaScript's `trim`, at most 64, no control character, host trimmed and unbracketed, hostname/IPv4 or IPv6 pattern, port an integer 1 to 65535, no second row with the same host (any case) and port, `lastLaunched` a finite number or -1), settings keys (`assertModConfigKey`: at most 512, `/` segments each a safe file name, last segment ends in `.json`, no Windows-forbidden, control, `Cf` or default-ignorable character, no device name, no trailing dot or space; case-folded duplicates refused), digests (64 lowercase hex; the reader checks shape only), text (at most 8 Mi UTF-16 units, may be empty, no NUL); the limits 8 MiB per file and 2000 entries.
  - [x] Error codes `MODPACK_INVALID`, `MODPACK_TOO_LARGE` and `MODPACK_SETTING_MISMATCH` in `models/errors.py` (`MODPACK_SETTING_PATH` is left for Story 34.3, which raises it).
  - [x] Tests: each rule at its edge (at the limit passes, one over fails), RiftLauncher's own valid and invalid key and bookmark examples, JavaScript length and trim semantics.
- [x] Task 2: Reading with RiftLauncher's tolerance + tests (AC 6; Story 34.2 AC 1 and 5 use it)
  - [x] `services/modpack_format.py` `read_modpack(raw: bytes)` and `parse_modpack(value)`: a file over 8 MiB or with more than 2000 mods is `MODPACK_TOO_LARGE`; bytes that do not parse as JSON (as Node reads them), a document that is not an object, `mods` not a list, or a bad required field refuses the file as `MODPACK_INVALID` naming the field, in RiftLauncher's order; bad server rows are dropped one at a time and reported with their index and reason; a bad settings block is dropped whole and reported with its reason and the key that caused it; the mods still read. Unknown fields are ignored.
  - [x] The result carries the manifest (as RiftLauncher normalizes it: trimmed names, unbracketed hosts) and a structured report, both serializable in an API response.
  - [x] Tests: each refusal and drop, and every fixture from Task 3 read as RiftLauncher reads it.
- [x] Task 3: Writing, compatibility fixtures and the round trip + tests (AC 5, 6)
  - [x] `build_modpack_json(manifest)`: runs the model's checks again, refuses past 2000 entries (mods, servers and settings together) or 8 MiB (`MODPACK_TOO_LARGE`) and a digest that does not match its text (`MODPACK_SETTING_MISMATCH`), leaves out empty optional fields and a mod's missing name, writes no unknown field, and lays the file out as RiftLauncher v1.7.0-beta.16 writes it (key order, 2-space indent, no trailing newline). Helpers for part B: the mod name clamp (`clampModpackModName`) and a settings entry from a file's bytes (UTF-8, no NUL, digest over the bytes).
  - [x] Fixtures in `api/tests/fixtures/riftlauncher/`: the packs from RiftLauncher's own tests at `0938cdb7`, each naming its source file and test, RiftLauncher's MIT notice beside them; a pack exported by RiftLauncher v1.7.0-beta.16's own writer code (how it was made recorded in the fixture notes and below); RiftLauncher's own reading of each recorded beside it.
  - [x] Tests: the writer's output read back identically (round trip); the writer reproduces the v1.7.0-beta.16 export byte for byte; each limit at its edge; empty optional fields left out.

### Part B: the export routes (ADR-2)

- [x] Task 4: The `public_host` setting, the bookmark row and the config files + tests (AC 3, 4)
  - [x] `public_host` API setting (empty by default); the bookmark row built from `ServerName` (cut to 64), `public_host` and `Port`, with an id derived from the server and `lastLaunched: -1`; 422 while `public_host` is empty.
  - [x] Read the named files from the active world's `ModConfig`, refusing a missing, non-UTF-8, symlinked or badly named file with a 422 naming it.
- [x] Task 5: `GET /mods/modpack` and `GET /mods/modpack/preview-export` + tests (AC 1, 2, 5)
  - [x] `variant=all|server`, the pack's name and game version, mods not from the mod database left out and named in `X-Modpack-Left-Out` and the preview; `Content-Disposition: attachment`; Admin and Monitor; 422 `MODPACK_TOO_LARGE` past the limits; each exported file passes the part A reader.
- [x] Task 6: Validation (AC 7)
  - [x] `just check` green; Dev Agent Record and File List; story to review.

## Dev Notes

### Shared with Story 34.2

Story 34.2 (read and preview) builds on part A's model: its branch starts from part A's last commit, and its preview reads packs through `read_modpack`. Part A's public API is below. Part B must not change its shape without saying so in this file.

### Part A's public API

**`vintagestory_api.models.modpack`** (pure; no I/O):

- Models (Pydantic, `strict`, `frozen`, `extra="forbid"`; snake_case fields, the file's camelCase names as `serialization_alias`; each field checked on construction):
  - `ModpackManifest(name, game_version, mods, servers=[], settings={})`; `entry_count` (mods + servers + settings). Cross-row rules: at most 50 servers, unique ids, no host (any case) and port twice, valid settings keys with no case-folded duplicate. The entry and byte limits are the reader's and writer's, not the model's.
  - `ModpackMod(modid, version, name=None)`.
  - `ModpackServer(id, name, host, port, last_launched=-1)`: `name` and `host` are normalized on construction as RiftLauncher stores them (JavaScript `trim`; host unbracketed); `port` an int 1-65535; `last_launched` finite.
  - `ModpackSetting(sha256, text)`; `ModpackSetting.for_text(text)` computes the digest; `digest_matches()`.
  - Read results: `ModpackReadResult(manifest, report)`; `ModpackReadReport(servers_ignored: bool, dropped_servers: list[ModpackServerDrop] (first 100), dropped_server_count: int, servers_past_limit: int, settings_refused: ModpackSettingsRefusal | None)`, property `dropped_anything`; `ModpackServerDrop(index, id, reason: ServerDropReason, message)`; `ModpackSettingsRefusal(reason: "bad-value"|"bad-key"|"too-many", key, message)`. `ServerDropReason`: `not-an-object`, `bad-id`, `duplicate-id`, `bad-field-type`, `empty-name`, `name-too-long`, `control-character`, `invalid-host`, `invalid-port`, `duplicate`. All serialize with `model_dump(mode="json")` for an API response.
- Rules, each raising `ModpackRuleError(ValueError)` with `.reason` and `.message`: `check_required_string`, `check_bounded_string`, `check_server_id`, `normalize_server_name`, `normalize_server_host`, `check_server_port`, `is_valid_server_host`, `read_last_launched`, `check_setting_key`, `find_case_collision`, `check_sha256`.
- JavaScript semantics: `js_length` (UTF-16 code units), `js_trim`, `as_js_number`, `text_utf8_bytes`, `sha256_of_text`.
- Constants: `MAX_MODPACK_BYTES` (8 MiB), `MAX_MODPACK_ENTRIES` (2000), `MAX_PACK_NAME_LENGTH`, `MAX_GAME_VERSION_LENGTH`, `MAX_MOD_ID_LENGTH`, `MAX_MOD_VERSION_LENGTH`, `MAX_MOD_NAME_LENGTH`, `MAX_SERVER_BOOKMARKS` (50), `MAX_SERVER_ID_LENGTH`, `MAX_SERVER_NAME_LENGTH` (64), `MIN_SERVER_PORT`, `MAX_SERVER_PORT`, `NEVER_LAUNCHED` (-1), `MAX_SETTING_KEY_LENGTH` (512), `MAX_SETTING_SEGMENT_LENGTH` (255), `MAX_SETTING_TEXT_LENGTH`, `MAX_REPORTED_SERVER_DROPS` (100).

**`vintagestory_api.services.modpack_format`**:

- `read_modpack(raw: bytes) -> ModpackReadResult`: size check, Node-style UTF-8 decode, `JSON.parse` semantics, then `parse_modpack`. `parse_modpack(value: object) -> ModpackReadResult` for parsed JSON.
- `build_modpack_json(manifest) -> str`: the file's text (encode UTF-8 to write it), laid out as RiftLauncher v1.7.0-beta.16 writes it; empty `servers`/`settings` and a missing mod name left out.
- `clamp_modpack_mod_name(name) -> str` (for part B's mod names from `modinfo.json`); `setting_from_bytes(raw) -> ModpackSetting` (for part B's `ModConfig` files) raising `SettingNotTextError(.problem: "not-utf8"|"nul-character"|"too-long")`; `validate_setting_bytes(raw) -> int` (added in review: the same checks without the digest, returning `len(raw)`, for part B's listing; the two share one helper).
- Errors, each with `.code` (an `ErrorCode`), `.message`, `.field` (a path into the file such as `mods[3].modid` or `settings["a.json"]`, or None) and `.detail()` (`{"code", "message"}` for a 422): `ModpackError` (base), `ModpackInvalidError` (`MODPACK_INVALID`), `ModpackTooLargeError` (`MODPACK_TOO_LARGE`), `ModpackSettingMismatchError` (`MODPACK_SETTING_MISMATCH`, raised by the writer).

Reading raises `ModpackTooLargeError` (file over 8 MiB, more than 2000 mods) or `ModpackInvalidError` (not JSON, not an object, `mods` not a list, a bad required field, checked in RiftLauncher's order: `name`, `gameVersion`, then each mod's `modid`, `version`, `name`). Writing raises `ModpackInvalidError` (a manifest built past the rules, e.g. with `model_construct`), `ModpackTooLargeError` (more than 2000 entries together, or more than 8 MiB written) or `ModpackSettingMismatchError`.

### Part B's API (the export routes)

**`GET /mods/modpack?variant=all|server&configs=<key>&configs=<key>&bookmark=true`** (Admin or Monitor; `configs` Admin only): the file as `application/json`, `Content-Disposition: attachment; filename="<stem>.json"` (the stem from `file_stem`: Windows-forbidden, control and format characters replaced by `_`, leading and trailing dots and spaces removed, at most 100 characters, `modpack` when empty; other than ASCII replaced by `_`, with the UTF-8 name also given as `filename*=UTF-8''<percent-encoded>`).

- **`X-Modpack-Left-Out-Count`**: always, the number of enabled mods the variant takes that are not from the mod database.
- **`X-Modpack-Left-Out`**: when any, their mod IDs, each percent-encoded as UTF-8 (every byte but `A-Z a-z 0-9 - . _ ~`, as JavaScript's `encodeURIComponent`), joined by `,`; so the value is ASCII whatever the IDs hold, and `decodeURIComponent` of each part gives the ID back. At most 4096 bytes; IDs past that are not listed (the count says how many there are). Mod IDs rather than names: they identify the mod and are short; names and sources are in the preview. The CORS middleware exposes both headers and `Content-Disposition` to the web.
- **Errors** (`{"detail": {"code", "message"}}`): 403 `FORBIDDEN` (`configs` with a Monitor key); 409 `SERVER_NOT_INSTALLED` (no game version); 422 `MODPACK_BOOKMARK_UNAVAILABLE` (no `public_host`; or `ServerName` empty or with a control character, a `Port` outside 1-65535, or a `serverconfig.json` that does not parse); 422 `MODPACK_CONFIG_INVALID` (a named file is missing, not UTF-8 text, holds a NUL, is a symlink or under a symlinked folder, is not a regular file, is over 8 MiB, or its key breaks ADR-1's rules or differs from another chosen key only in case; the message names the key); 422 `MODPACK_TOO_LARGE` (more than 2000 entries, checked before any config file is read, or more than 8 MiB written); 422 `MODPACK_INVALID` (a mod ID over 256 or a version over 128 characters, which RiftLauncher's reader would refuse).
- **Not refused while busy:** a read, like `GET /mods` and `GET /mods/compare`; an install running meanwhile is in the pack or not, depending on whether it has finished.

**`GET /mods/modpack/preview-export?variant=all|server`** (Admin or Monitor), `data`:

```json
{
  "variant": "server",
  "name": "Craquehouse Survival (Server)",
  "file_name": "Craquehouse Survival (Server).json",
  "game_version": "1.22.7",
  "mods": [{"slug": "carryon", "version": "1.0.0", "name": "Carry On"}],
  "left_out": [{"slug": "uploaded", "version": "1.0.0", "name": "Uploaded Mod", "source": "upload"}],
  "client_only": [{"slug": "automap", "version": "1.0.0", "name": "Auto Map Markers", "source": "moddb"}],
  "config_files": [{"key": "carryon.json", "size": 8}],
  "config_files_skipped": [{"path": "latin1.json", "reason": "the file is not UTF-8 text"}],
  "config_files_truncated": false,
  "can_include_configs": true,
  "bookmark": {"available": true, "host": "play.example.org", "name": "Craquehouse", "port": 42420, "reason": null}
}
```

- `mods`: exactly the pack's mods, as written (`name` null when the mod has no metadata). `left_out`: the variant's mods not from the mod database, with the display name (the slug when unknown) and source. `client_only`: the enabled mods the server variant does not take (side Client, any source); always `[]` for `all`. Disabled mods appear nowhere.
- `game_version`: null when no game server is installed (the export then answers 409).
- `config_files`: the `.json` files under `ModConfig` that `configs=` accepts, by `key` (the `configs=` value) with their size in bytes; `config_files_skipped`: `.json` files and symlinked folders it does not accept, with the reason (a symlinked `ModConfig` itself is the path `.`, "the world's ModConfig folder is a symlink"); files not ending in `.json` are not mentioned. At most 2000 files are listed; `config_files_truncated` is true only when a further file that would have been listed was left out.
- `can_include_configs`: true for Admin only, so the dialog hides the option for Monitor.
- `bookmark`: what `bookmark=true` would add, or `available: false` with the `reason` (`host` is null while `public_host` is empty).
- Errors: 422 `MODPACK_INVALID` for what the export would refuse as such: a mod, the pack's name (past 256 UTF-16 units, ` (Server)` included) or the installed game version (past 128); the message is the export's.

**`public_host`** is an API setting like the others: a field of `ApiSettings` (`services/api_settings.py`), persisted in `state_dir/api-settings.json`, read by `GET /config/api` and set by `POST /config/api/settings/public_host` with `{"value": "..."}` (Admin). Empty by default; `""` or `null` clears it. A value is stored as RiftLauncher stores a bookmark's host (`normalize_server_host`: trimmed, IPv6 brackets removed) and refused (400 `API_SETTING_INVALID`, "must be a host name, an IPv4 or an IPv6 address, without a port") otherwise, so a bookmark row always passes RiftLauncher's reader. Not a secret: it is what players type. The web's field is Story 34.5's (ADR-5 decision 2); `API_SETTING_DEFAULTS` in `web/src/api/config.ts` lists only the keys the API Settings tab shows, so it is unchanged here.

**`services/modpack_export.py`**: `export_modpack`, `preview_export`, `select_mods`, `read_config`/`read_configs`/`list_configs`, `server_bookmark`/`bookmark_status`/`bookmark_id`/`bookmark_name`, `content_disposition`/`file_stem`, `left_out_headers`; errors `ModpackConfigError` and `ModpackBookmarkUnavailableError` (subclasses of part A's `ModpackError`, so `.detail()` gives the 422 body) and `GameNotInstalledError`.

### RiftLauncher facts (checked at `0938cdb7`, which is the `v1.7.0-beta.16` tag)

- Reader: `parseModpackManifestWithReport` (`rift:src/ipc/handlers/modsHandlers.ts:69-98`), called by `IMPORT_MODPACK` (`:328-363`) after a file size check (`:351`, more than `MAX_MODPACK_BYTES` refuses) and `readFile(path, "utf-8")` plus `JSON.parse`. Strings through `assertString` (`rift:src/ipc/validation.ts:159-165`: a string, non-empty, `length` at most the limit, no NUL; `length` is UTF-16 code units).
- Bookmarks: `normalizeServerBookmarks` and `checkServerBookmark` (`rift:src/domain/servers/bookmarks.ts:75-92,130-155`).
- Settings: `parseModpackSettings` and `parseModConfigEntry` (`rift:src/ipc/handlers/modConfigs.ts:74-132`; `assertModConfigKey` in `rift:src/domain/mods/modConfigs.ts:70-105`).
- Limits: `MAX_MODPACK_ENTRIES = 2000`, `MAX_MODPACK_BYTES = 8 MiB` (`rift:src/ipc/handlers/modConfigs.ts:29,38`).
- Writer: `toModpackManifest` (`rift:src/renderer/src/features/mods/adapters/importModpack.ts:13-25`), then `EXPORT_MODPACK` (`rift:src/ipc/handlers/modsHandlers.ts:249-326`) runs the reader over it, appends the settings collected by `collectModConfigs` (`rift:src/ipc/handlers/modConfigs.ts:274-326`), checks the entry total and the byte size, and writes `JSON.stringify(manifest, undefined, 2)` (`rift:src/ipc/atomicJsonFile.ts:96-99`, no trailing newline).

### Guardrails

- No route, no `public_host`, no `ModConfig` reading, no `mods.json`, no preview in part A.
- No lint or type suppressions. Pyright strict.
- The model never writes unknown fields and never writes an empty optional field.

### References

- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (ADR-1, ADR-2)
- `_bmad-output/planning-artifacts/epics.md`, "Story 34.1"
- `_bmad-output/planning-artifacts/prd.md`, FR435 to FR438
- `project-context.md`

## Review Follow-ups

The review (2026-12-20) passed the story with nits; each finding was checked against the code before changing it, and each holds. Fixed on the story branch in `b275f78c` (findings 1, 2, 4, 6) and `537563c2` (3, 5). The new tests were also run against the pre-review `modpack_export.py`: the 13 cases that cover changed behavior fail there; the rest pin behavior that already held (the edges, closed descriptors, control characters, the export's own name refusal).

- [x] **1 (Medium): wasted hashing on every `preview-export`.** True: `list_configs` built a full `ModpackSetting` (sha256 over up to 8 MiB) per `.json` file and kept only a size recomputed by re-encoding the text. `modpack_format.validate_setting_bytes(raw) -> int` runs the same strict UTF-8, NUL and length checks as `setting_from_bytes` (both call one `_setting_text` helper, so they cannot drift) and returns `len(raw)`, which equals the old size for any strictly decoded file. The response shape is unchanged (`TestPreview::test_what_the_dialog_reads_first` still pins it, Monitor included). The handler stays `async def` without `await`, as decided in part B, so a listing never interleaves with a mod change. Tests: `test_modpack_write.py::test_validate_setting_bytes_agrees_with_setting_from_bytes` (10 inputs: accepted, each refusal, the length limit at its edge), `test_modpack_export.py::TestListConfigs::test_files_are_checked_without_computing_a_digest` (`setting_from_bytes` and `sha256_of_text` patched to fail).
- [x] **2 (Low): TOCTOU on the folders of `read_config`.** True: the folders were checked by path and only the file opened with `O_NOFOLLOW`. `read_config` now opens the world folder, then `ModConfig` and each folder with `O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC` relative to the previous descriptor, `lstat`s the file relative to its folder (a FIFO or device is still never opened) and opens it with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC`, keeping the `fstat` and size checks; every descriptor is closed in `finally`. macOS answers `ENOTDIR` and Linux `ELOOP` for `O_DIRECTORY | O_NOFOLLOW` on a symlink, so after a failed open the entry is `lstat`ed (for the message only) and the messages are the old ones. `list_configs` shares the file open (`_config_bytes_at`) and walks with `os.fwalk`, which checks that each folder it opens is the one it listed. Tests: `TestReadConfig::test_a_folder_swapped_for_a_symlink_while_it_is_read_is_not_followed` (`ModConfig` and a subfolder, swapped inside `os.open`), `test_a_file_swapped_for_a_symlink_after_its_check_is_not_followed`, `test_every_descriptor_is_closed`, `TestListConfigs::test_a_folder_swapped_for_a_symlink_while_it_is_walked_is_not_followed`; the existing symlink tests pass unchanged.
- [x] **3 (Low): the preview did not refuse what the export refuses.** True for the game version (past 128). For the name, only a hand-edited `worlds.json` reaches it: `check_name` limits a world name to 64 characters (at most 128 UTF-16 units plus 9 for ` (Server)`), but the registry does not check a name it loads. Both are now checked by `check_pack_identity`, which runs the model's `check_required_string` with `MAX_PACK_NAME_LENGTH` and `MAX_GAME_VERSION_LENGTH` (the game version only when a server is installed; otherwise the export answers 409) and is called by `preview_export` and `export_modpack` alike, so both answer the same 422 `MODPACK_INVALID` message. The model's own check stays as a fallback. Tests: `test_modpack_export_router.py::TestPreview::test_a_name_the_export_would_refuse_is_refused`, `test_a_game_version_the_export_would_refuse_is_refused`, `test_a_game_version_at_the_limit_is_previewed`, `TestExport::test_a_name_riftlauncher_would_refuse_refuses_the_export`; `test_a_game_version_riftlauncher_would_refuse_refuses_the_export` now matches the message ("game version is longer than 128") instead of Pydantic's field location.
- [x] **4 (Low): truncation flagged before the extra file was checked.** True. The next file is checked first; `truncated` is set only when it would have been listed. Tests: `TestListConfigs::test_a_further_file_that_would_be_skipped_does_not_truncate`, `test_exactly_the_limit_is_not_truncated`, and the existing `test_past_the_entry_limit_it_is_truncated`.
- [x] **5 (Nit): `bookmark_name` always cut.** True: a short name ending in a lone high surrogate lost it. RiftLauncher at `0938cdb7` (`src/domain/servers/bookmarks.ts:75-79`, read in a scratch clone): `checkServerBookmark` keeps `name.trim()` when it is not empty, at most 64 UTF-16 units and free of `\p{Cc}` (U+0000-U+001F, U+007F-U+009F, the same set as part A's `_CONTROL`); a lone surrogate is not `Cc`, and nothing is cut. `bookmark_name` now cuts only a name longer than 64 units, as `clamp_modpack_mod_name` does, then checks it with `normalize_server_name`, so the name written is the one RiftLauncher keeps, and a control character still refuses the bookmark (422) instead of writing a row RiftLauncher would drop. Tests: `TestBookmarkName::test_a_name_within_64_units_is_kept_whole` (4 names with lone surrogates), `test_a_lone_high_surrogate_at_the_cut_is_dropped`, `test_a_control_character_is_refused_not_dropped_by_riftlauncher` (6 characters, C0 and C1), `test_a_control_character_past_the_cut_is_cut_away`; router `TestBookmark::test_the_name_is_the_one_riftlauncher_keeps` (read back with part A's reader, nothing dropped), `test_a_name_with_a_control_character_is_refused`.
- [x] **6 (Nit): a symlinked `ModConfig` listed nothing without a reason.** True. `list_configs` reports it in `config_files_skipped` as path `.` with read_config's reason, "the world's ModConfig folder is a symlink". Test: `TestListConfigs::test_a_symlinked_mod_config_folder_is_reported` (renamed from `..._lists_nothing`; also checks the reason equals `read_config`'s).

No `nosemgrep` or other suppression was added.

**Second review (2026-12-20, `14434cbe..2a1cf525`): PASS WITH NITS.** All six findings confirmed fixed. Three nits remain, none a security issue, carried to the epic's consolidation of the safe `ModConfig` open helpers (34.1's export and 34.2's preview each have one; they are merged into one when the tracks join):

- [x] `list_configs` checks the `ModConfig` root by path before `os.fwalk`; if it is removed in between, `FileNotFoundError` escapes (a swapped symlink is still not followed). Open the root through the folder-descriptor helper, or catch the error. **Done in the join with Story 34.2** (on `story/34-2-the-api-reads-and-previews-a-modpack`): `90a4bfb8` opens `ModConfig` through `safe_open.open_folder_under` (no check by path) and walks with `os.fwalk(".", dir_fd=...)` from that descriptor; missing or not a folder lists nothing, a symlink or a folder that cannot be opened is skipped as `.` with `read_config`'s reason. Tests in `127a5f32`: `TestListConfigs::test_a_mod_config_folder_removed_as_it_is_listed_lists_nothing`, `test_a_mod_config_file_in_the_folders_place_lists_nothing`, `test_an_unreadable_mod_config_folder_is_reported`.
- [x] `list_configs` leaves symlinked folders it has reported in `dirnames`, so `os.fwalk` still opens them briefly before rejecting them; prune them in place. **Done in `da6cd55b`** (join branch): reported symlinked folders are removed from `dirnames` in place. Test: `TestListConfigs::test_a_symlinked_folder_is_reported_and_never_opened` (records `os.open`; fails without the prune).
- [x] "Implementation decisions (part B)" still says the bookmark name is always cut to 64 units; since review finding 5 it is cut only when longer. **Done in `058908b8`** (join branch): that paragraph, and the `BookmarkStatus.name` and `server_bookmark` docstrings, now say it is cut only when longer than 64 UTF-16 code units.

The export's own descriptor walk (`_open_folder`, `_config_bytes_at`, `_setting_at`) was replaced in the join by Story 34.2's `services/safe_open.py` (`90a4bfb8`), with every message, refusal, limit and listing rule above unchanged; see "Join with Story 34.1" in Story 34.2's Dev Agent Record.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**RiftLauncher commit checked:** `0938cdb701ac14b9630621cd29e04dc5ebe2f0b0` (`0938cdb7`, 2026-12-17), which is the `v1.7.0-beta.16` tag: `git log v1.7.0-beta.16..0938cdb7` is empty. Cloned into the session scratchpad, read there; nothing installed, no build script run.

**How the fixtures and their expected readings were made (part A, 2026-12-20, afternoon ET):** RiftLauncher's pure reader and writer functions were copied out of the checkout by line range into a scratch folder, joined with a small replay of the two IPC handlers (`harness/glue.ts`), and run with Node 26.14.0's built-in type stripping (no dependencies). `harness/generate.ts` defines every input (the packs from RiftLauncher's tests with their file, line and test title; generated edges; the export inputs) and wrote `packs/`, `expected/`, `cases/` and `export/`. `harness/make-harness.sh` rebuilds the harness from a checkout; rebuilding it and running the generator again produced identical files (checked with `diff -r`). The full method is in `api/tests/fixtures/riftlauncher/README.md`.

**The v1.7.0-beta.16 export:** none is published (the repository, its tests and docs hold none; the release's assets are only installers, read with `gh release view -R StratumServer/RiftLauncher v1.7.0-beta.16`), so `export/export-all.json` and `export/export-server.json` were made by running v1.7.0-beta.16's own export code (`toModpackManifest`, then `EXPORT_MODPACK`'s steps) on `export/inputs.json`. The manager's writer reproduces both byte for byte from the same inputs (`test_the_writer_reproduces_riftlaunchers_export_byte_for_byte`); a mutation (sorted keys) made that test fail.

**`just check` (end of part A, 2026-12-20, about 4:10 PM ET, before the Task 3 commit):** exit 0. API 6332 passed (413 added by part A, parametrized cases counted: 97 in `test_modpack_model.py`, 289 in `test_modpack_read.py`, 27 in `test_modpack_write.py`), web 5229 passed, every script test passed, ruff, Prettier and pyright clean (0 errors). The worktree had no web dependencies, so `just install` ran first. **`just semgrep`:** 0 findings (280 rules, 343 files); no `nosemgrep` added. No Docker or E2E check: part A has no route.

**`just check` (end of part B, 2026-12-20, about 4:25 PM ET, on the Task 5 commit `4989b94a`; Task 6 changes only documents):** exit 0. API 6454 passed (122 added by part B: 50 in `test_modpack_export.py`, 47 in `test_modpack_export_router.py`, 25 `public_host` tests in `test_api_settings.py` and `test_routers_config.py`), web 5229 passed, every script test passed, ruff, Prettier and pyright clean (0 errors). **`just semgrep`:** 0 findings (280 rules, 344 files); no `nosemgrep` added. No Docker or E2E run: the story's ACs need none, the repo's API E2E covers only health and metrics, and the export E2E is Story 34.5's.

**`just check` (review follow-ups, 2026-12-20, about 4:40 PM ET, on `537563c2`; the docs commit changes only this file):** exit 0. API 6491 passed (37 added by the review follow-ups, parametrized cases counted), web 5229 passed, every script test passed, ruff, Prettier and pyright clean (0 errors, 0 warnings). **`just semgrep`:** 0 findings (280 rules, 344 files); no `nosemgrep` added. RiftLauncher's `bookmarks.ts` was read again at `0938cdb7` in a scratch clone outside the repo for finding 5; nothing installed or run.

**Hidden characters:** Python's `unicodedata` has no Default_Ignorable property, so the ranges of RiftLauncher's `[\p{Cf}\p{Default_Ignorable_Code_Point}]` were generated by testing every code point in Node 26.14 (ICU 78.3, Unicode 17.0) and are listed in `models/modpack.py`.

### Implementation decisions

- **Layout.** The model and its rules in `models/modpack.py` (pure); reading and writing, with the error classes, in `services/modpack_format.py`, as `services/config_parse.py` keeps `ConfigParseError`. Field names snake_case with the file's names as serialization aliases, so API responses stay snake_case (`project-context.md`) and pyright sees snake_case constructor parameters.
- **JavaScript semantics, so the two ends agree exactly.** Lengths in UTF-16 code units; JavaScript's `trim` set (Python's `strip()` differs on U+001C-U+001F, U+0085 and U+FEFF); `/i` folding only ASCII (`re.ASCII`); numbers as doubles (an integral float port is the integer; an int past Python's 4300-digit limit is a double, not a refused file); `NaN`/`Infinity` refused as `JSON.parse` refuses them; invalid UTF-8 replaced and a byte order mark refused, as Node's `readFile(..., "utf-8")` plus `JSON.parse` do; lone surrogates escaped as `JSON.stringify` escapes them, and digested as U+FFFD as `Buffer.from(text, "utf8")` does. Every one of these is pinned by a generated fixture whose answer RiftLauncher's own code recorded.
- **Tolerance reported, not silent.** RiftLauncher drops bad server rows and a bad settings block without saying which; the manager returns the same manifest plus a report (each dropped row's index, id and reason, the rows past the 50 kept, a `servers` field that is not a list, and the settings refusal with its key), for Story 34.2's preview (FR443).
- **The writer refuses what RiftLauncher's export would silently trim.** RiftLauncher's export re-reads its manifest, which would drop a 51st or duplicate bookmark without a word; the manager's writer refuses such a manifest (`MODPACK_INVALID`), so a pack never loses something silently (ADR-2 decision 4's spirit). It also refuses a digest that does not match its text (`MODPACK_SETTING_MISMATCH`), which RiftLauncher's reader would accept and its apply refuse.
- **Error codes.** `MODPACK_INVALID`, `MODPACK_TOO_LARGE` and `MODPACK_SETTING_MISMATCH` are added because part A raises them; `MODPACK_SETTING_PATH` is left for Story 34.3, which raises it.
- **A known, harmless difference:** a non-integral `lastLaunched`, or one past 2**53, is written in Python's float notation (`1.2345678901234567e+19`), where JavaScript writes the same double as `12345678901234567000`. The value read back is the same; RiftLauncher's own exports always write -1.
- **Fixture size.** Packs that are only loops (2000 and 2001 mods, the 2001-key settings block from `tests/ipc/modConfigs.test.ts:294`) are built in the Python tests rather than kept as files (about 700 KB saved); their expectations come from RiftLauncher's tests.

### Implementation decisions (part B)

- **Layout.** One service, `services/modpack_export.py`, holds the selection, the extras, the download helpers and the preview; the two routes in `routers/mods.py` are thin and sit in one block before `/browse`, so Story 34.2's routes merge beside them. Part A's modules are unchanged except for two new codes in `models/errors.py` (see below).
- **Config files are Admin only** (planner change, see ADR changes): the file viewer redacts secret values in `ModConfig` files for Monitor (FR186, FR207), so an export by a Monitor key would either hand over what the viewer hides or carry redacted text that would overwrite a player's real file. Monitor still exports mods and the bookmark (FR435: any role can export). `preview-export` says so with `can_include_configs`.
- **Reading a config file safely.** The key must pass `check_setting_key` (no `..`, backslash, absolute path, empty or reserved segment), and the path is built from its segments under `ModConfig`. `ModConfig` and each folder on the way are refused when they are symlinks (as `copy_mod_config` skips them); the file is `lstat`ed (a symlink, FIFO, device or folder is refused) and opened with `O_NOFOLLOW | O_NONBLOCK`, re-checked with `fstat` and read up to 8 MiB + 1 byte, as `worldgen_recommendations` reads the operator's file. Since review, the path is walked by descriptor from the world folder (each folder opened relative to the last with `O_DIRECTORY | O_NOFOLLOW`, the file relative to its folder), so a folder swapped for a symlink after a check is refused rather than followed; the listing walks with `os.fwalk` and opens files the same way (Review Follow-ups 2). A file is decoded strictly as UTF-8 by part A's `setting_from_bytes`, so a byte order mark stays in the text and the digest is over the bytes.
- **Two new error codes** in `models/errors.py` (part A's file, appended after part A's codes): `MODPACK_CONFIG_INVALID` and `MODPACK_BOOKMARK_UNAVAILABLE`, both 422. The brief asked for "422 naming it"; a code per extra lets the dialog tell the two apart. No game version reuses 409 `SERVER_NOT_INSTALLED`.
- **`ServerName` and `Port`** come from the active world's `serverconfig.json` through `GameConfigService.read_config`; a file not yet written, or a missing key, takes what the manager will write (`ConfigInitService.build_config`: the template with `VS_CFG_*` overrides), so a fresh world exports `Vintage Story Server` on 42420. The name is trimmed with JavaScript's `trim`; only when it is longer than 64 UTF-16 code units is it cut to them, without splitting a surrogate pair (review finding 5); then it is trimmed again and checked by part A's `normalize_server_name`; an empty or control-character name refuses rather than being dropped by RiftLauncher's reader.
- **Bookmark id:** `uuid5(5d0f1c38-34a1-4e0b-9b7e-1f2c3d4e5a61, "<host lower case>:<port>")`, pinned by a test, so every export of one server gives the same id, and a new address a new one.
- **Mod names:** from the installed mod's cached `modinfo.json`, clamped by part A's `clamp_modpack_mod_name`; a mod without metadata is listed without a name (the field is optional) rather than with its slug, and its side counts as unknown (server). A name holding a NUL is left out instead of refusing the export. Mods are ordered by mod ID (case-folded), so two exports of one world are identical.
- **The left-out header** names mod IDs, not display names (short, identifying; display names can be long and the header is bounded); percent-encoding keeps any ID safe in a header, and the 4096-byte budget keeps the response under the common 8 KiB header limits of proxies. The count header always tells the total.
- **The entry limit is checked before reading config files**, so `configs=` with 2000 mods refuses at once instead of reading files that cannot go in; the writer checks the total and the 8 MiB again.
- **`public_host` validation** reuses part A's `normalize_server_host`, the exact rule RiftLauncher's reader applies to a bookmark's host.
- **No busy refusal:** both routes only read, like `GET /mods`; the handlers are `async` without `await`, so nothing interleaves with a mod change on the event loop.
- **No API E2E:** the repo's API E2E covers only health and metrics, and the epic plans the export E2E in Story 34.5 (web), which checks the file against the ADR-1 rules.

### ADR changes (Stop-and-report rule: planner decisions only)

RiftLauncher's code differs from the ADR's summary in these places; `architecture/epic-34-riftlauncher-modpacks.md` ("Facts Checked in the Code" and ADR-1) now says what the code does, each change marked "Story 34.1". None touches a maintainer decision.

1. **The 2000-entry limit is applied differently on each side.** The reader refuses more than 2000 *mods*, drops a settings block of more than 2000 *keys*, and keeps at most 50 servers; only the export counts mods, servers and settings together (`rift:src/ipc/handlers/modsHandlers.ts:70,285`). The summary said all three counted together. The manager does the same: reading a pack with 2000 mods and 50 servers succeeds; writing it is `MODPACK_TOO_LARGE`.
2. **The reader checks the digest's shape only.** Whether `sha256` matches the text is checked file by file when RiftLauncher writes the file (`rift:src/ipc/handlers/modConfigs.ts:678`), so a hand-edited pack reads. The manager reads it too (`digest_matches()` tells), its writer refuses a mismatch, and Story 34.3's import refuses one (ADR-3 decision 6, unchanged).
3. **Rules the summary left out:** required strings are non-empty with no NUL; lengths are UTF-16 code units; a bookmark's id (1-128, unique), the trim and unbracketing that the stored values carry, duplicates by host (any case) and port, `lastLaunched` replaced by -1 when not a finite number, reading stopped once 50 are kept; settings segments at most 255, every `Cf` and default-ignorable character refused (not only bidi and zero-width), text may be empty and holds no NUL; a `null` mod name refuses the file; the import replaces invalid UTF-8 and refuses a byte order mark; the export's key order puts `settings` after `mods`.
4. **ADR-1 decision 3:** "Story 34.2 records the RiftLauncher commit" now reads Story 34.1 part A (shared with 34.2), and says how the export fixture was made, since RiftLauncher publishes no exported pack.
5. The header notes that `0938cdb7` is the `v1.7.0-beta.16` tag's commit.

Part B (planner decisions only; the maintainer's four decisions are unchanged):

6. **ADR-2 decisions 1 and 4, ADR-5 decisions 1 and 5: config files are Admin only.** The plan said Monitor may export them because "Monitor already reads ... `ModConfig`" (Facts). The code shows Monitor reads those files with every secret value redacted (`services/config_files.py`, Story 17.5 FR186 and Story 19.1 FR207). Exporting raw files to a Monitor key would bypass that redaction, and exporting the redacted text would put `[redacted]` into players' configs. So `configs=` answers 403 for Monitor and the preview's `can_include_configs` is false; the Facts entry now records the redaction. The maintainer's decision 2 (opt-in extras) and FR435 (any role can export) still hold: Monitor exports mods and the bookmark.
7. **ADR-2 decisions 1, 3 and 4: details recorded.** The `filename*` for names beyond ASCII, 409 `SERVER_NOT_INSTALLED` without a game version, the header's encoding and count header, the two new 422 codes, the fallback to the manager's template values for `ServerName` and `Port`, the bookmark id and how `public_host` is stored.

### Completion Notes List

Part A (Tasks 1 to 3), then part B (Tasks 4 to 6, the routes); the story goes to `review` at the end of part B.

- **AC 6 (part A's share): the ADR-1 model, checked against RiftLauncher's own packs.** `test_modpack_read.py::test_each_fixture_is_read_as_riftlauncher_reads_it` reads all 45 packs (14 from `tests/ipc/modsHandlers.test.ts`, 10 from `tests/ipc/modConfigs.test.ts`, 21 generated edges) and matches RiftLauncher's recorded reading: accepted or refused, the same manifest, the same settings refusal and key. `test_each_settings_key_is_judged_as_riftlauncher_judges_it` (110 keys) and `test_each_server_list_keeps_what_riftlauncher_keeps` (79 lists) do the same for the key and bookmark rules. `test_modpack_write.py::TestRiftLauncherExport` reproduces RiftLauncher v1.7.0-beta.16's two exports byte for byte and reads them back unchanged; `TestRoundTrip` reads the writer's output back identically.
- **AC 5 (part A's share): the limits.** Reader: a file over 8 MiB and more than 2000 mods are `MODPACK_TOO_LARGE`; exactly 8 MiB and exactly 2000 mods read; 2001 settings keys drop the block, 2000 read (`test_modpack_read.py::TestRefusals`, `TestDrops`). Writer: 2000 entries together are written and 2001 are `MODPACK_TOO_LARGE`; exactly 8 MiB is written and one byte more is not (`test_modpack_write.py::TestRefusals`). Each field's limit at its edge in `test_modpack_model.py`.
- **Tolerance (ADR-1 decision 2, used by Story 34.2 AC 1):** bad server rows dropped one by one with index, id and reason; reading stopped at 50 kept; a bad settings block dropped whole with its reason and key; the mods still read; a bad required field refuses the file naming it in RiftLauncher's order (`TestRefusals`, `TestDrops`).
- **Unknown fields (ADR-1 decision 4):** ignored when read (`unknown-fields` fixture, `test_unknown_fields_are_ignored`); never written (`TestLayout`: the writer's keys are exactly RiftLauncher's).
- **Optional fields:** empty `servers`/`settings` and a missing mod name are left out (`test_optional_fields_are_left_out_when_empty`).
- ACs 1 to 4 and 7, and the route halves of 5 and 6, are part B's.

Part B (Tasks 4 to 6, the routes), 2026-12-20:

- **AC 1: the file, its mods, name and game version.** `test_modpack_export_router.py::TestExport`: Admin and Monitor get the enabled mod database mods ordered by mod ID, named after the world, with the installed game version, as `application/json` with `Content-Disposition: attachment; filename="<world>.json"`; disabled mods are not listed; a mod without metadata is listed without a name; `test_laid_out_as_riftlauncher_writes_it` pins the text; `test_the_server_variant_keeps_mods_whose_side_is_not_client` (Client left out, Server, Both, no side and no metadata kept, ` (Server)` added to the name and file name); `test_a_long_mod_name_is_clamped_as_riftlauncher_clamps_it`; 401 without a key, 422 for an unknown variant, 409 `SERVER_NOT_INSTALLED`, 422 `MODPACK_INVALID` for a mod ID or game version RiftLauncher's reader would refuse.
- **AC 2: mods not from the mod database.** `TestLeftOut`: `upload`, `url` and `folder` mods are left out and named in `X-Modpack-Left-Out` (with `X-Modpack-Left-Out-Count`); IDs with a comma, space, quote, semicolon, `%` or non-ASCII characters survive the header; the server variant does not count Client mods as left out; the preview names them with name and source. `TestLeftOutHeaders`: the encoding, no header when none, the 4096-byte budget with the count.
- **AC 3: the bookmark.** `TestBookmark` (router): one row with `ServerName`, the `public_host` and `Port`, `lastLaunched: -1` and the derived id, for Admin and Monitor; 422 `MODPACK_BOOKMARK_UNAVAILABLE` while `public_host` is empty; off by default. `test_modpack_export.py::TestBookmark` and `TestBookmarkName`: the stable id, the template values for a config not yet written or a missing key, an unparsable config, empty or control-character names and ports outside 1-65535 refused, the trim, the 64-unit cut without splitting a surrogate pair. `test_api_settings.py::TestPublicHostModel`/`TestPublicHostService` and `test_routers_config.py::TestPublicHostSetting`: empty by default, stored normalized, `""`/`null` clear it, a port, scheme, space, bad label, 254 characters or non-ASCII refused, set by Admin through the API settings route and refused for Monitor.
- **AC 4: the config files.** `TestConfigs` (router): each named file in `settings` with its UTF-8 text and sha256, in the order named; missing, non-UTF-8, symlinked, `..` and non-`.json` keys refuse with 422 `MODPACK_CONFIG_INVALID` naming the key; 403 for Monitor. `test_modpack_export.py::TestReadConfig`: subfolders, a byte order mark kept in the text, an empty file; missing file, missing folder, no `ModConfig`, not UTF-8, a NUL, a symlinked file, a symlinked folder on the way, a symlinked `ModConfig`, a folder or FIFO named as a file (never opened), a file past 8 MiB, and 12 keys breaking ADR-1's rules (traversal, absolute, backslash, not `.json`, empty and `.` segments, a device name, a trailing space, a zero-width space, past 512). `TestReadConfigs`: order, a key named twice read once, case-only duplicates refused. `TestListConfigs`: what the preview offers and skips (each listed file is one `read_config` accepts), no or symlinked `ModConfig`, truncation.
- **AC 5: the limits.** `TestLimits`: 2000 mods export, 2000 mods plus the bookmark are 422 `MODPACK_TOO_LARGE`; 2000 mods plus a config file refuse before the file is read; a 5 MiB file of newlines (10 MiB once escaped) is `MODPACK_TOO_LARGE`.
- **AC 6: every export passes the ADR-1 model.** Each successful export in `test_modpack_export_router.py` goes through `read_back`: part A's `read_modpack` reads it with nothing dropped, and `build_modpack_json` of what was read gives the same text; alongside part A's RiftLauncher fixture tests (`test_modpack_read.py`, `test_modpack_write.py`).
- **The preview.** `TestPreview`: the whole shape for Admin and Monitor (`can_include_configs`), the defaults, a null game version, `mods` equal to the export's, 422 for a mod the export would refuse, 401 without a key.
- **AC 7:** `just check` green (counts below).

### File List

- `api/src/vintagestory_api/models/modpack.py` (new, Task 1)
- `api/src/vintagestory_api/models/errors.py` (modified, Task 1)
- `api/tests/test_modpack_model.py` (new, Task 1)
- `api/src/vintagestory_api/services/modpack_format.py` (new, Tasks 2 and 3)
- `api/tests/test_modpack_read.py` (new, Task 2)
- `api/tests/fixtures/riftlauncher/` (new, Tasks 2 and 3): `NOTICE`, `README.md`, `packs.json`, `packs/` (45 files), `expected/` (45 files), `cases/setting-keys.json`, `cases/server-lists.json`, `harness/make-harness.sh`, `harness/glue.ts`, `harness/generate.ts`
- `api/tests/test_modpack_write.py` (new, Task 3)
- `api/tests/fixtures/riftlauncher/export/` (new, Task 3): `inputs.json`, `export-all.json`, `export-server.json`
- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (modified, Task 3: ADR changes above)
- `_bmad-output/implementation-artifacts/34-1-the-api-exports-a-modpack.md` (new)
- `api/src/vintagestory_api/services/api_settings.py` (modified, Task 4: `public_host`)
- `api/src/vintagestory_api/models/errors.py` (modified, Task 4: `MODPACK_CONFIG_INVALID`, `MODPACK_BOOKMARK_UNAVAILABLE`)
- `api/src/vintagestory_api/services/modpack_export.py` (new, Tasks 4 and 5)
- `api/tests/test_modpack_export.py` (new, Task 4)
- `api/tests/test_api_settings.py` (modified, Task 4)
- `api/tests/test_routers_config.py` (modified, Task 4)
- `api/src/vintagestory_api/routers/mods.py` (modified, Task 5: the two routes)
- `api/src/vintagestory_api/main.py` (modified, Task 5: CORS exposes `Content-Disposition` and the left-out headers)
- `api/tests/test_modpack_export_router.py` (new, Task 5)
- `_bmad-output/planning-artifacts/architecture/epic-34-riftlauncher-modpacks.md` (modified, Task 6: ADR changes 6 and 7)
- `api/src/vintagestory_api/services/modpack_format.py` (modified, review: `validate_setting_bytes`)
- `api/src/vintagestory_api/services/modpack_export.py` (modified, review: descriptor walk, listing, preview checks, bookmark name)
- `api/src/vintagestory_api/routers/mods.py` (modified, review: the routes' documented 422s)
- `api/tests/test_modpack_write.py`, `api/tests/test_modpack_export.py`, `api/tests/test_modpack_export_router.py` (modified, review: tests below)
