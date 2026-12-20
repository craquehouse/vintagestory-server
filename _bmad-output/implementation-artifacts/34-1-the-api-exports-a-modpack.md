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
- [ ] Task 3: Writing, compatibility fixtures and the round trip + tests (AC 5, 6)
  - [ ] `build_modpack_json(manifest)`: runs the model's checks again, refuses past 2000 entries (mods, servers and settings together) or 8 MiB (`MODPACK_TOO_LARGE`) and a digest that does not match its text (`MODPACK_SETTING_MISMATCH`), leaves out empty optional fields and a mod's missing name, writes no unknown field, and lays the file out as RiftLauncher v1.7.0-beta.16 writes it (key order, 2-space indent, no trailing newline). Helpers for part B: the mod name clamp (`clampModpackModName`) and a settings entry from a file's bytes (UTF-8, no NUL, digest over the bytes).
  - [ ] Fixtures in `api/tests/fixtures/riftlauncher/`: the packs from RiftLauncher's own tests at `0938cdb7`, each naming its source file and test, RiftLauncher's MIT notice beside them; a pack exported by RiftLauncher v1.7.0-beta.16's own writer code (how it was made recorded in the fixture notes and below); RiftLauncher's own reading of each recorded beside it.
  - [ ] Tests: the writer's output read back identically (round trip); the writer reproduces the v1.7.0-beta.16 export byte for byte; each limit at its edge; empty optional fields left out.

### Part B: the export routes (ADR-2)

- [ ] Task 4: The `public_host` setting, the bookmark row and the config files + tests (AC 3, 4)
  - [ ] `public_host` API setting (empty by default); the bookmark row built from `ServerName` (cut to 64), `public_host` and `Port`, with an id derived from the server and `lastLaunched: -1`; 422 while `public_host` is empty.
  - [ ] Read the named files from the active world's `ModConfig`, refusing a missing, non-UTF-8, symlinked or badly named file with a 422 naming it.
- [ ] Task 5: `GET /mods/modpack` and `GET /mods/modpack/preview-export` + tests (AC 1, 2, 5)
  - [ ] `variant=all|server`, the pack's name and game version, mods not from the mod database left out and named in `X-Modpack-Left-Out` and the preview; `Content-Disposition: attachment`; Admin and Monitor; 422 `MODPACK_TOO_LARGE` past the limits; each exported file passes the part A reader.
- [ ] Task 6: Validation (AC 7)
  - [ ] `just check` green; Dev Agent Record and File List; story to review.

## Dev Notes

### Shared with Story 34.2

Story 34.2 (read and preview) builds on part A's model: its branch starts from part A's last commit, and its preview reads packs through `read_modpack`. Part A's public API is listed below under "Part A's public API" once written. Part B must not change that API's shape without saying so in this file.

### RiftLauncher facts (checked at `0938cdb7`, which is the `v1.7.0-beta.16` tag)

- Reader: `parseModpackManifestWithReport` (`rift:src/ipc/handlers/modsHandlers.ts:69-98`), called by `IMPORT_MODPACK` (`:328-363`) after a file size check (`:351`, more than `MAX_MODPACK_BYTES` refuses) and `readFile(path, "utf-8")` plus `JSON.parse`. Strings through `assertString` (`rift:src/ipc/validation.ts:159-165`: a string, non-empty, `length` at most the limit, no NUL; `length` is UTF-16 code units).
- Bookmarks: `normalizeServerBookmarks` and `checkServerBookmark` (`rift:src/domain/servers/bookmarks.ts:75-92,130-155`).
- Settings: `parseModpackSettings` and `parseModConfigEntry` (`rift:src/ipc/handlers/modConfigs.ts:74-132` in the file's own numbering; `assertModConfigKey` in `rift:src/domain/mods/modConfigs.ts:70-105`).
- Limits: `MAX_MODPACK_ENTRIES = 2000`, `MAX_MODPACK_BYTES = 8 MiB` (`rift:src/ipc/handlers/modConfigs.ts:29,38`).
- Writer: `toModpackManifest` (`rift:src/renderer/src/features/mods/adapters/importModpack.ts:13-25`), then `EXPORT_MODPACK` (`rift:src/ipc/handlers/modsHandlers.ts:249-326`) runs the reader over it, appends the settings collected by `collectModConfigs` (`rift:src/ipc/handlers/modConfigs.ts:395-447`), checks the entry total and the byte size, and writes `JSON.stringify(manifest, undefined, 2)` (`rift:src/ipc/atomicJsonFile.ts:96-99`, no trailing newline).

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

### Implementation decisions

### Completion Notes List

### File List

- `api/src/vintagestory_api/models/modpack.py` (new, Task 1)
- `api/src/vintagestory_api/models/errors.py` (modified, Task 1)
- `api/tests/test_modpack_model.py` (new, Task 1)
- `api/src/vintagestory_api/services/modpack_format.py` (new, Tasks 2 and 3)
- `api/tests/test_modpack_read.py` (new, Task 2)
- `api/tests/fixtures/riftlauncher/` (new, Tasks 2 and 3): `NOTICE`, `README.md`, `packs.json`, `packs/` (45 files), `expected/` (45 files), `cases/setting-keys.json`, `cases/server-lists.json`, `harness/make-harness.sh`, `harness/glue.ts`, `harness/generate.ts`
- `_bmad-output/implementation-artifacts/34-1-the-api-exports-a-modpack.md` (new)
