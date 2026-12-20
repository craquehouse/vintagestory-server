# Story 34.1: The API Exports a Modpack

Status: in-progress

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
- [ ] Task 5: `GET /mods/modpack` and `GET /mods/modpack/preview-export` + tests (AC 1, 2, 5)
  - [ ] `variant=all|server`, the pack's name and game version, mods not from the mod database left out and named in `X-Modpack-Left-Out` and the preview; `Content-Disposition: attachment`; Admin and Monitor; 422 `MODPACK_TOO_LARGE` past the limits; each exported file passes the part A reader.
- [ ] Task 6: Validation (AC 7)
  - [ ] `just check` green; Dev Agent Record and File List; story to review.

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
- `clamp_modpack_mod_name(name) -> str` (for part B's mod names from `modinfo.json`); `setting_from_bytes(raw) -> ModpackSetting` (for part B's `ModConfig` files) raising `SettingNotTextError(.problem: "not-utf8"|"nul-character"|"too-long")`.
- Errors, each with `.code` (an `ErrorCode`), `.message`, `.field` (a path into the file such as `mods[3].modid` or `settings["a.json"]`, or None) and `.detail()` (`{"code", "message"}` for a 422): `ModpackError` (base), `ModpackInvalidError` (`MODPACK_INVALID`), `ModpackTooLargeError` (`MODPACK_TOO_LARGE`), `ModpackSettingMismatchError` (`MODPACK_SETTING_MISMATCH`, raised by the writer).

Reading raises `ModpackTooLargeError` (file over 8 MiB, more than 2000 mods) or `ModpackInvalidError` (not JSON, not an object, `mods` not a list, a bad required field, checked in RiftLauncher's order: `name`, `gameVersion`, then each mod's `modid`, `version`, `name`). Writing raises `ModpackInvalidError` (a manifest built past the rules, e.g. with `model_construct`), `ModpackTooLargeError` (more than 2000 entries together, or more than 8 MiB written) or `ModpackSettingMismatchError`.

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

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**RiftLauncher commit checked:** `0938cdb701ac14b9630621cd29e04dc5ebe2f0b0` (`0938cdb7`, 2026-12-17), which is the `v1.7.0-beta.16` tag: `git log v1.7.0-beta.16..0938cdb7` is empty. Cloned into the session scratchpad, read there; nothing installed, no build script run.

**How the fixtures and their expected readings were made (part A, 2026-12-20, afternoon ET):** RiftLauncher's pure reader and writer functions were copied out of the checkout by line range into a scratch folder, joined with a small replay of the two IPC handlers (`harness/glue.ts`), and run with Node 26.14.0's built-in type stripping (no dependencies). `harness/generate.ts` defines every input (the packs from RiftLauncher's tests with their file, line and test title; generated edges; the export inputs) and wrote `packs/`, `expected/`, `cases/` and `export/`. `harness/make-harness.sh` rebuilds the harness from a checkout; rebuilding it and running the generator again produced identical files (checked with `diff -r`). The full method is in `api/tests/fixtures/riftlauncher/README.md`.

**The v1.7.0-beta.16 export:** none is published (the repository, its tests and docs hold none; the release's assets are only installers, read with `gh release view -R StratumServer/RiftLauncher v1.7.0-beta.16`), so `export/export-all.json` and `export/export-server.json` were made by running v1.7.0-beta.16's own export code (`toModpackManifest`, then `EXPORT_MODPACK`'s steps) on `export/inputs.json`. The manager's writer reproduces both byte for byte from the same inputs (`test_the_writer_reproduces_riftlaunchers_export_byte_for_byte`); a mutation (sorted keys) made that test fail.

**`just check` (end of part A, 2026-12-20, about 4:10 PM ET, before the Task 3 commit):** exit 0. API 6332 passed (413 added by part A, parametrized cases counted: 97 in `test_modpack_model.py`, 289 in `test_modpack_read.py`, 27 in `test_modpack_write.py`), web 5229 passed, every script test passed, ruff, Prettier and pyright clean (0 errors). The worktree had no web dependencies, so `just install` ran first. **`just semgrep`:** 0 findings (280 rules, 343 files); no `nosemgrep` added. No Docker or E2E check: part A has no route.

**Hidden characters:** Python's `unicodedata` has no Default_Ignorable property, so the ranges of RiftLauncher's `[\p{Cf}\p{Default_Ignorable_Code_Point}]` were generated by testing every code point in Node 26.14 (ICU 78.3, Unicode 17.0) and are listed in `models/modpack.py`.

### Implementation decisions

- **Layout.** The model and its rules in `models/modpack.py` (pure); reading and writing, with the error classes, in `services/modpack_format.py`, as `services/config_parse.py` keeps `ConfigParseError`. Field names snake_case with the file's names as serialization aliases, so API responses stay snake_case (`project-context.md`) and pyright sees snake_case constructor parameters.
- **JavaScript semantics, so the two ends agree exactly.** Lengths in UTF-16 code units; JavaScript's `trim` set (Python's `strip()` differs on U+001C-U+001F, U+0085 and U+FEFF); `/i` folding only ASCII (`re.ASCII`); numbers as doubles (an integral float port is the integer; an int past Python's 4300-digit limit is a double, not a refused file); `NaN`/`Infinity` refused as `JSON.parse` refuses them; invalid UTF-8 replaced and a byte order mark refused, as Node's `readFile(..., "utf-8")` plus `JSON.parse` do; lone surrogates escaped as `JSON.stringify` escapes them, and digested as U+FFFD as `Buffer.from(text, "utf8")` does. Every one of these is pinned by a generated fixture whose answer RiftLauncher's own code recorded.
- **Tolerance reported, not silent.** RiftLauncher drops bad server rows and a bad settings block without saying which; the manager returns the same manifest plus a report (each dropped row's index, id and reason, the rows past the 50 kept, a `servers` field that is not a list, and the settings refusal with its key), for Story 34.2's preview (FR443).
- **The writer refuses what RiftLauncher's export would silently trim.** RiftLauncher's export re-reads its manifest, which would drop a 51st or duplicate bookmark without a word; the manager's writer refuses such a manifest (`MODPACK_INVALID`), so a pack never loses something silently (ADR-2 decision 4's spirit). It also refuses a digest that does not match its text (`MODPACK_SETTING_MISMATCH`), which RiftLauncher's reader would accept and its apply refuse.
- **Error codes.** `MODPACK_INVALID`, `MODPACK_TOO_LARGE` and `MODPACK_SETTING_MISMATCH` are added because part A raises them; `MODPACK_SETTING_PATH` is left for Story 34.3, which raises it.
- **A known, harmless difference:** a non-integral `lastLaunched`, or one past 2**53, is written in Python's float notation (`1.2345678901234567e+19`), where JavaScript writes the same double as `12345678901234567000`. The value read back is the same; RiftLauncher's own exports always write -1.
- **Fixture size.** Packs that are only loops (2000 and 2001 mods, the 2001-key settings block from `tests/ipc/modConfigs.test.ts:294`) are built in the Python tests rather than kept as files (about 700 KB saved); their expectations come from RiftLauncher's tests.

### ADR changes (Stop-and-report rule: planner decisions only)

RiftLauncher's code differs from the ADR's summary in these places; `architecture/epic-34-riftlauncher-modpacks.md` ("Facts Checked in the Code" and ADR-1) now says what the code does, each change marked "Story 34.1". None touches a maintainer decision.

1. **The 2000-entry limit is applied differently on each side.** The reader refuses more than 2000 *mods*, drops a settings block of more than 2000 *keys*, and keeps at most 50 servers; only the export counts mods, servers and settings together (`rift:src/ipc/handlers/modsHandlers.ts:70,285`). The summary said all three counted together. The manager does the same: reading a pack with 2000 mods and 50 servers succeeds; writing it is `MODPACK_TOO_LARGE`.
2. **The reader checks the digest's shape only.** Whether `sha256` matches the text is checked file by file when RiftLauncher writes the file (`rift:src/ipc/handlers/modConfigs.ts:678`), so a hand-edited pack reads. The manager reads it too (`digest_matches()` tells), its writer refuses a mismatch, and Story 34.3's import refuses one (ADR-3 decision 6, unchanged).
3. **Rules the summary left out:** required strings are non-empty with no NUL; lengths are UTF-16 code units; a bookmark's id (1-128, unique), the trim and unbracketing that the stored values carry, duplicates by host (any case) and port, `lastLaunched` replaced by -1 when not a finite number, reading stopped once 50 are kept; settings segments at most 255, every `Cf` and default-ignorable character refused (not only bidi and zero-width), text may be empty and holds no NUL; a `null` mod name refuses the file; the import replaces invalid UTF-8 and refuses a byte order mark; the export's key order puts `settings` after `mods`.
4. **ADR-1 decision 3:** "Story 34.2 records the RiftLauncher commit" now reads Story 34.1 part A (shared with 34.2), and says how the export fixture was made, since RiftLauncher publishes no exported pack.
5. The header notes that `0938cdb7` is the `v1.7.0-beta.16` tag's commit.

### Completion Notes List

Part A (Tasks 1 to 3) only; part B (Tasks 4 to 6, the routes) is not started, and the story stays `in-progress`.

- **AC 6 (part A's share): the ADR-1 model, checked against RiftLauncher's own packs.** `test_modpack_read.py::test_each_fixture_is_read_as_riftlauncher_reads_it` reads all 45 packs (14 from `tests/ipc/modsHandlers.test.ts`, 10 from `tests/ipc/modConfigs.test.ts`, 21 generated edges) and matches RiftLauncher's recorded reading: accepted or refused, the same manifest, the same settings refusal and key. `test_each_settings_key_is_judged_as_riftlauncher_judges_it` (110 keys) and `test_each_server_list_keeps_what_riftlauncher_keeps` (79 lists) do the same for the key and bookmark rules. `test_modpack_write.py::TestRiftLauncherExport` reproduces RiftLauncher v1.7.0-beta.16's two exports byte for byte and reads them back unchanged; `TestRoundTrip` reads the writer's output back identically.
- **AC 5 (part A's share): the limits.** Reader: a file over 8 MiB and more than 2000 mods are `MODPACK_TOO_LARGE`; exactly 8 MiB and exactly 2000 mods read; 2001 settings keys drop the block, 2000 read (`test_modpack_read.py::TestRefusals`, `TestDrops`). Writer: 2000 entries together are written and 2001 are `MODPACK_TOO_LARGE`; exactly 8 MiB is written and one byte more is not (`test_modpack_write.py::TestRefusals`). Each field's limit at its edge in `test_modpack_model.py`.
- **Tolerance (ADR-1 decision 2, used by Story 34.2 AC 1):** bad server rows dropped one by one with index, id and reason; reading stopped at 50 kept; a bad settings block dropped whole with its reason and key; the mods still read; a bad required field refuses the file naming it in RiftLauncher's order (`TestRefusals`, `TestDrops`).
- **Unknown fields (ADR-1 decision 4):** ignored when read (`unknown-fields` fixture, `test_unknown_fields_are_ignored`); never written (`TestLayout`: the writer's keys are exactly RiftLauncher's).
- **Optional fields:** empty `servers`/`settings` and a missing mod name are left out (`test_optional_fields_are_left_out_when_empty`).
- ACs 1 to 4 and 7, and the route halves of 5 and 6, are part B's.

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
