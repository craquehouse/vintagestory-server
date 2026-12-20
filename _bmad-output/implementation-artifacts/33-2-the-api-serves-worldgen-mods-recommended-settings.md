# Story 33.2: The API Serves Worldgen Mods' Recommended Settings

Status: review

<!-- Implements Epic 33 ADR-2 (decisions 2 and 5 by the maintainer, 2026-12-20). FR427 to FR430. Branch story/33-2-the-api-serves-worldgen-mods-recommended-settings, from story/33-1-the-api-sets-a-worlds-height (d576475e), since the height bounds this story checks recommendations against come from Story 33.1. API only, with the web's API types and client function; Story 33.3 adds the UI (the recommendations panel and Apply). -->

## Story

As an **administrator**,
I want **the manager to know what worldgen mods recommend**,
so that **I do not have to dig the settings out of mod pages**.

## Acceptance Criteria

1. **Given** the shipped `templates/worldgen-recommendations.json`, **then** it has Terra Prety's entry as ADR-2 decision 1 shows, and a test checks the file against its schema (FR427).
2. **Given** an operator file at `/data/vsmanager/worldgen-recommendations.json`, **then** its entries are added and an entry with a shipped modid replaces it whole; **given** a file that does not parse, **then** `override_error` says so and the shipped entries are still served (FR427, FR430; ADR-2 decisions 2 and 3).
3. **Given** `GET /worldgen-recommendations?world=<id>`, **then** it answers the recommendations for that world's installed mods with their installed versions; without `?world`, the whole list; for Admin and Monitor (FR428; ADR-2 decision 4).
4. **Given** two of a world's mods that recommend different values for one setting, **then** `conflicts` lists each value with its mod (FR429; ADR-2 decision 5).
5. **Given** an entry with an option or value the installed game does not list, **then** that option is left out of the entry and listed under `ignored` with the reason (FR430).
6. `just check` green.

## Tasks / Subtasks

- [x] Task 1: The shipped recommendations, their schema, and `GET /worldgen-recommendations` answering the whole list + tests (AC 1, 3)
  - [x] `api/src/vintagestory_api/templates/worldgen-recommendations.json`: `{"terraprety": {...}}` exactly as ADR-2 decision 1 shows: name "Terra Prety", `source_url` `https://mods.vintagestory.at/terraprety`, `checked_version` `7.11.2-pre.1`, `map_size_y` 448, `world_options` `{"landformScale": "3", "upheavelCommonness": "0"}` (strings, as the game writes dropdown values), and a `note` that the game warns about this height and the mod says to ignore it.
  - [x] `services/worldgen_recommendations.py`: the schema is a pydantic model, `RecommendationEntry` (`extra="forbid"`, frozen): `name` (non-empty), `source_url` (an `http`/`https` URL with a host: the web renders it as a link, so no `javascript:` or other scheme), `checked_version` (non-empty), `map_size_y: StrictInt | None`, `world_options: dict[str, StrictStr | StrictBool]` (default empty), `note: str | None`; at least one of `map_size_y` and `world_options` is given ("any of", ADR-2 decision 1). The file is a JSON object of modid to entry. `load_shipped()` reads the packaged file (`Path(__file__).parent.parent / "templates" / ...`, as `config_init_service.TEMPLATE_PATH` does), cached for the process.
  - [x] Response models: `Recommendation` (the entry's fields plus `modid`, `origin: "shipped" | "operator"`, `installed_version: str | None`, `enabled: bool | None`, `ignored: list[IgnoredSetting]`), `IgnoredSetting(code, reason)`, `ConflictValue(modid, name, value)`, `Conflict(code, values)`, and `WorldgenRecommendations(world, game_version, recommendations, conflicts, override_error)`. Recommendations are sorted by name (casefolded), then modid.
  - [x] `routers/worldgen_recommendations.py`: `GET /worldgen-recommendations` (prefix outside `/worlds/`, as `GET /world-options`: Epic 32 ADR-1 decision 6), `CurrentUser`-style dependency (`get_current_user`: Admin and Monitor), `{"status": "ok", "data": ...}`. Registered in `main.py`.
  - [x] Packaging: the JSON sits in the package's `templates/` folder beside `serverconfig-template.json`; hatchling's wheel takes every file in `src/vintagestory_api`, and the image runs the project from `src/` (`Dockerfile` copies `api/src/`). Check the built wheel lists the file.
  - [x] Tests (`test_worldgen_recommendations.py`, `test_worldgen_recommendations_router.py`): the shipped file validates against the schema entry by entry and holds Terra Prety exactly as above; the schema refuses a missing name, an unknown key, a `javascript:` URL, an entry with neither setting, a number as an option value; the route answers the shipped list for Admin and Monitor; 401 without a key.
- [x] Task 2: The operator file adds and replaces entries; a broken file is reported + tests (AC 2)
  - [x] `settings.vsmanager_dir / "worldgen-recommendations.json"` (no new environment variable, ADR-2 decision 2), read on every request (it is small, and an operator's edit shows at once). Missing: nothing added, `override_error` null.
  - [x] An operator entry is added; one whose modid matches a shipped modid (ignoring case, as mod IDs match elsewhere: `mod_copy.mod_key`) replaces it whole, so no shipped field survives; its `origin` is `operator`.
  - [x] A file that cannot be read, is not UTF-8, is not JSON, or is not an object: `override_error` names the problem and only the shipped entries are served. An entry that does not fit the schema is left out, and `override_error` names it with pydantic's first error, while the operator's other entries are still served ("one bad line hides nothing else", ADR-2 decision 3). Each problem is logged as `worldgen_recommendations_override_invalid` with the reason (no file contents).
  - [x] Tests: an added entry; a replaced Terra Prety (whole: a field only the shipped entry has is gone); case-insensitive replacement; a missing file; invalid JSON, a list, unreadable bytes: `override_error` set, shipped served; one bad entry beside a good one: the good one served, the bad named.
- [x] Task 3: `?world=<id>` answers the recommendations for that world's installed mods + tests (AC 3)
  - [x] The world's mods are read with `mod_copy.read_world_mods(world_id, data_dir, state_dir)`: what a rescan would list (its `mods.json` and its `Mods/` folder), enabled or not, without writing anything, for the active world or any other. Off the event loop (`asyncio.to_thread`): it may open zips.
  - [x] Only recommendations whose modid matches an installed mod (ignoring case) are answered, each with `installed_version` and `enabled` from that mod. `world` echoes the id. Without `?world`, every recommendation, with `installed_version` and `enabled` null and `world` null.
  - [x] An unknown world: 404 `WORLD_NOT_FOUND` (`world_options.known_world`, as `GET /world-options` checks it, before and after the read). A world whose `mods.json` cannot be used (`SourceModsUnreadableError`): 409 `MODS_SOURCE_UNREADABLE`, as the mod list comparison answers it; never read as "no mods".
  - [x] Tests: a world with Terra Prety (enabled) and another mod: one recommendation with its installed version; a disabled Terra Prety is still answered (`enabled` false); a mod only in `Mods/` without a `mods.json` entry; a world without recommended mods: empty list; modid case differs; unknown world 404; unreadable `mods.json` 409; Monitor may ask.
- [x] Task 4: Each entry is checked against the installed game's catalogue; what does not fit is listed under `ignored` + tests (AC 5)
  - [x] Each served entry's `world_options` are checked against `read_catalogue(settings)` (off the event loop, as `GET /world-options` reads it) with the same rule as world creation (`world_generation._option_value`, made public as `option_value`): an option code the game does not list, a dropdown value it does not allow, or a bool that is not true/false is left out of `world_options` and listed as `{code, reason}` under `ignored`; the value served is the one creation would write (`"true"` becomes `true` for a bool).
  - [x] When the catalogue is not available (no game, or no options in its assemblies), every option is ignored with a reason naming that, since world creation refuses options then (Story 32.2); the height still stands, as creation takes a height alone.
  - [x] `map_size_y` is checked with `world_generation.check_map_size_y` (ADR-1 decision 3: a multiple of 32 from 32 to 16384); a height outside that is left out (`map_size_y` null) and listed under `ignored` with code `map_size_y`.
  - [x] The answer carries `game_version` (the catalogue's) so a reader knows what the entries were checked against.
  - [x] Tests (with the fake assemblies of `world_options_helpers.py`): an unknown option code ignored, the other option kept; a value the dropdown does not list ignored; a bool `"true"` served as `true`; no game: every option ignored, height kept; a height of 300 ignored with code `map_size_y`.
- [x] Task 5: `conflicts` lists every setting on which two or more of a world's mods disagree + tests (AC 4)
  - [x] With `?world`, for the height and for each option code, after Task 4's checks: when the answered recommendations give two or more different values, a conflict `{code, values: [{modid, name, value}, ...]}` (code `map_size_y` or the option code) lists every recommending mod with its value, in the recommendations' order. The API picks none (ADR-2 decision 5) and leaves every recommendation whole. Settings on which they agree are no conflict. Conflicts are sorted by code. Without `?world`, `conflicts` is empty: the whole list is not one world's mods.
  - [x] Tests: two mods with different heights: one conflict listing both; same height: none; different values for one option and the same for another: only the first; an ignored value takes no part; without `?world`: none.
- [x] Task 6: The web's API types and client function; validation + tests (AC 6)
  - [x] `web/src/api/types.ts`: `WorldgenRecommendation`, `IgnoredRecommendationSetting`, `RecommendationConflict`, `RecommendationConflictValue`, `WorldgenRecommendationsData` (camelCase, `worldOptions` keyed as the game writes them). `web/src/api/worlds.ts`: `fetchWorldgenRecommendations(worldId?)` with `GAME_KEYED` as `opaqueKeys`, so option codes are not camelCased. No hook, query key or UI (Story 33.3).
  - [x] Test (`web/src/api/worlds.test.ts`): the path with and without `?world`, `installed_version` arriving as `installedVersion`, and an option code with an underscore kept as it is in `worldOptions`.
  - [x] `just check` green; record the counts; complete the Dev Agent Record and File List; move the story to review.

## Dev Notes

### What a recommendation is (ADR-2 decision 1, facts)

- A modid, with a display name, the mod page it came from, the mod version it was checked against, and any of `map_size_y` and `world_options` (option code to value, as the game writes it), and a `note`. Terra Prety's mod page says "World Height: 448 ... (Ignore the game warning about this height, Terra Prety is built for it.) Landform Scale: 300% Upheaval: 0%"; the figure is in the page's description only (no `modinfo.json` field or asset names it) and has changed before (it once said 384), hence `checked_version`.
- The matching game options: `landformScale` (dropdown `"0.2"` to `"3"`, default `"1.0"`) and `upheavelCommonness` (`"0"` to `"1"`, default `"0.3"`). The game's dropdown values are strings; a bool may be a JSON boolean (Story 32.1's research).
- A world's mods: `mods.json` keyed by file name, `slug` holding the modid (`models/mods.py` `ModState`).

### Response shape

```json
{
  "status": "ok",
  "data": {
    "world": "tall",
    "game_version": "1.22.7",
    "override_error": null,
    "recommendations": [
      {
        "modid": "terraprety",
        "name": "Terra Prety",
        "source_url": "https://mods.vintagestory.at/terraprety",
        "checked_version": "7.11.2-pre.1",
        "map_size_y": 448,
        "world_options": {"landformScale": "3", "upheavelCommonness": "0"},
        "note": "...",
        "origin": "shipped",
        "installed_version": "7.11.2-pre.1",
        "enabled": true,
        "ignored": []
      }
    ],
    "conflicts": []
  }
}
```

A conflict: `{"code": "map_size_y", "values": [{"modid": "terraprety", "name": "Terra Prety", "value": 448}, {"modid": "other", "name": "Other", "value": 384}]}`. `code` is `map_size_y` for the height and the option code otherwise, in `ignored` and `conflicts` alike.

### Design

- **One service module** (`services/worldgen_recommendations.py`) holds the schema, the loading and merging, the catalogue check and the conflicts; the router only checks the world, reads off the event loop and wraps the answer. Pure functions (`merge`, `check_entry`, `find_conflicts`) take their inputs so tests need no files where none matter.
- **Reuse, don't copy:** `read_world_mods` (Story 32.4) already lists a world's mods the way the game would load them, active or not, and writes nothing; `_option_value` (Story 32.2) is the creation rule for an option value, so a recommendation that passes the check is one creation accepts; `check_map_size_y` (Story 33.1) is the height rule; `known_world` (Story 32.5) is the `?world` check.
- **Operator entries are validated one by one** so one bad entry hides nothing else (ADR-2 decision 3 says so for options; the same reasoning applies to entries). `override_error` stays one string (or null), as the ADR names it; several problems are joined with "; ".
- **Strict JSON** for the operator file (`json`, refusing `NaN`/`Infinity`): it is the manager's own format, not the game's JSON5-tolerant config.
- **`source_url` must be http(s)**: Story 33.3 renders it as a link, and the operator file is outside the repo's review.
- **Not cached:** the shipped file is read once per process; the operator file and the world's mods on every request (small; edits show at once). The catalogue keeps its own cache.
- **Nothing is applied** (ADR-2 decision 7): create and reset are untouched.

### Where things are

- `services/world_options.py`: `read_catalogue`, `WorldOptionsCatalogue.options()`, `known_world`; `routers/world_options.py` (the `?world` pattern, `_require_known`, `asyncio.to_thread`).
- `services/world_generation.py`: `_option_value`, `check_map_size_y`, `WorldOptionInvalidError`, `MAP_SIZE_Y_FIELD`.
- `services/mod_copy.py`: `read_world_mods`, `SourceModsUnreadableError`, `mod_key`; `routers/mods.py:377` maps it to 409 `MODS_SOURCE_UNREADABLE`.
- `services/worlds.py`: `world_for(settings, id)` (`data_dir`, `state_dir`).
- `services/config_init_service.py:32`: how a template in the package is found.
- `config.py`: `Settings.vsmanager_dir`.
- `middleware/auth.py`: `get_current_user`, `get_settings`.
- Tests: `tests/world_options_helpers.py` (fake assemblies), `tests/test_world_options_router.py` (fixtures for settings, registry, installing a fake game), `tests/conftest.py` (keys and headers).
- Web: `web/src/api/types.ts`, `web/src/api/worlds.ts` (`GAME_KEYED`), `web/src/api/worlds.test.ts`.

### Guardrails

- Tests in the same commit as each task; no suppressions; no new dependency; `just` for every command.
- No web UI, hook or query key: Story 33.3.
- Errors use `{"detail": {"code", "message"}}` from `ErrorCode`; no new code is needed (`WORLD_NOT_FOUND`, `MODS_SOURCE_UNREADABLE`).
- Logging: event names in snake_case, key=value; no file contents, only reasons.
- No Docker check is required by the ACs.
- Commit types: `docs(story-33.2)` for the story file; `feat(story-33.2/task-1..5)` with subjects for users (release notes); `chore(story-33.2/task-6)` for the web types and validation; `chore(story-33.2)` to move to review.

### Previous story intelligence

- Story 33.1 added `map_size_y` to create and reset and `check_map_size_y`; its first `just check` failed on a web fixture that had a snake_case twin (`rawWorldOptions`), so run the whole web suite, not just the touched file.
- Story 32.5 found that option codes must pass the web client untransformed (`GAME_KEYED`); `world_options` in this answer is one of those keys already.
- Story 32.4 (`read_world_mods`) refuses a symlinked `Mods/` and an unreadable `mods.json` rather than reading them as empty.

### References

- `_bmad-output/planning-artifacts/architecture/epic-33-world-height-and-stratum.md` (Facts "Worldgen mods' recommendations", ADR-1 decision 3, ADR-2)
- `_bmad-output/planning-artifacts/epics.md` (Epic 33, Stories 33.2 and 33.3)
- `_bmad-output/planning-artifacts/prd.md` (FR427 to FR430)
- `_bmad-output/implementation-artifacts/33-1-the-api-sets-a-worlds-height.md`
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (`claude-opus-5-5`), as the implementation worker delegated by the Epic 33 coordinator.

### Debug Log References

- The wheel built from `api/` (`uv build --wheel`, into the session scratchpad, then deleted) lists `vintagestory_api/templates/worldgen-recommendations.json` beside `serverconfig-template.json`; the image runs the project from `api/src/` (`Dockerfile` `COPY api/src/`), as it already does for the config template.
- No Docker check (the ACs ask for none); no container or image was made.

### Completion Notes List

- AC 1 (Task 1): `api/src/vintagestory_api/templates/worldgen-recommendations.json` has Terra Prety as ADR-2 decision 1 shows (modid `terraprety`, 448, `landformScale` `"3"`, `upheavelCommonness` `"0"`, checked against `7.11.2-pre.1`, with a note). The schema is the pydantic model `RecommendationEntry` (`extra="forbid"`; `source_url` only http(s), since Story 33.3 renders it as a link; at least one of `map_size_y` and `world_options`). Tests: `test_worldgen_recommendations.py` (`TestShippedFile` validates every entry and checks Terra Prety field by field; `TestSchema` the refusals).
- AC 2 (Task 2): `/data/vsmanager/worldgen-recommendations.json` (`settings.vsmanager_dir`) is read on every request; its entries are added with `origin: "operator"`, and one whose modid matches a shipped one, ignoring case, replaces it whole. A file that cannot be read, is not JSON (`NaN` refused) or is not an object gives `override_error` and only the shipped entries; an entry that does not fit the schema is left out and named in `override_error`, and the file's other entries are still served. Each problem is logged as `worldgen_recommendations_override_invalid` with the reason only. Tests: `test_worldgen_recommendations_router.py::TestTheOperatorFile`.
- AC 3 (Task 3): `GET /worldgen-recommendations` (any valid key: Admin and Monitor). With `?world=<id>` it reads the world's mods with `mod_copy.read_world_mods` (the list a rescan would give, enabled or not, active world or any other, written to nothing), off the event loop, and answers only the matching recommendations with `installed_version` and `enabled`. Unknown world: 404 `WORLD_NOT_FOUND` (checked before and after the read, as `GET /world-options` does); unreadable `mods.json`: 409 `MODS_SOURCE_UNREADABLE`, as the mod list comparison answers it. Tests: `TestRoles`, `TestTheWholeList`, `TestOneWorld`.
- AC 4 (Task 5): with `?world`, `conflicts` lists each setting (`map_size_y` or an option code) on which two or more answered recommendations give different values, every recommending mod with its value; the recommendations stay whole and nothing is picked. An ignored value, or a mod not installed, takes no part; `"true"` and `true` for a bool are one value. Without `?world`, `conflicts` is empty (the whole list is not one world's mods). Tests: `TestConflicts`.
- AC 5 (Task 4): each served entry is checked as a create checks a request: options with `world_generation.option_value` (renamed from `_option_value`, unchanged otherwise) against `read_catalogue`, the height with `check_map_size_y`. What fails is left out and listed under `ignored` as `{code, reason}`; the served value is the one a create writes (`"false"` → `false` for a bool). Without a game, every option is ignored (a create refuses options then) and the height stays. `game_version` says what they were checked against. Tests: `TestCheckedAgainstTheGame`.
- AC 6 (Task 6): `just check` green: API 5617 passed; web 193 files, 4967 tests passed; ruff, Prettier, pyright and tsc clean; script tests, ShellCheck and actionlint clean. `just semgrep` was not run (not part of `just check`). Web: types (`WorldgenRecommendationsData` and its parts) and `fetchWorldgenRecommendations(worldId?)` with `GAME_KEYED`, so option codes keep their spelling; no hook, query key or UI (Story 33.3). Test: `web/src/api/worlds.test.ts`.
- Planner-level choices within ADR-2 (no decision changed): `ignored` and `conflicts` both name a setting by `code`, `map_size_y` for the height (ADR-2 names `ignored: [{code, reason}]`; the height needed a code too); an operator entry that does not fit is left out alone rather than discarding the whole file, and `override_error` names it ("one bad line hides nothing else", decision 3); each recommendation carries `origin` and, with `?world`, `enabled`, so the web can say where an entry came from and that a mod is disabled.
- No suppressions were added. No bead was touched.

### Review fixes

From an independent review, fixed on the story branch (`story-33.2/review` commits); the story stays in review.

- **The operator file is read safely** (medium): `_read_operator` checks `lstat()` first. A symlink (dangling or not) is not read through, a FIFO, device or folder is not opened, and a file over `OPERATOR_MAX_BYTES` (1 MiB) is not read. Each gives `override_error` ("… is a symlink, so it is not read") and the `worldgen_recommendations_override_invalid` log line, and the shipped entries are still served. The open uses `O_NOFOLLOW | O_NONBLOCK`, checks `fstat()` again and reads at most the limit plus one byte, so a file swapped in after the check cannot get past these rules. Tests: `TestTheOperatorFile` (symlink, dangling symlink, FIFO, folder, 1 MiB + 1 byte refused, exactly 1 MiB read).
- **Blank values and unsafe URLs are refused** (low): `name` and `checked_version` may not be blank, nor an operator modid ("an entry has an empty or blank modid"). `source_url` may not contain whitespace or control characters (checked before `urlsplit`, which drops `\n`, `\r` and `\t` silently), nor a user name or password. Tests: `test_worldgen_recommendations.py::TestSchema`.
- **Modids differing only in case** (low): the rule chosen is that none of them is used, whatever their order in the file, and `override_error` names them ("entries 'TerraPrety', 'terraprety' name one mod (modids match ignoring case), so none of them is used"). So a shipped entry for that mod still stands. Keeping the first entry would depend on key order, which an operator editing JSON does not expect to matter. The group is refused even when one of its entries is also invalid. Tests: `TestTheOperatorFile`.
- **`override_error` stays short** (low): at most `MAX_SHOWN_PROBLEMS` (5) problems, then "and N more"; a modid or key from the file is cut at 64 characters with "…", and control characters are escaped; each schema error is cut at 200 characters; a case group names three modids, then "and N more". The log line carries the same string. Tests: `TestTheOperatorFileIsReportedBriefly`.
- **`CurrentUser`** (low): the router uses `middleware.auth.CurrentUser` and no longer defines its own alias.
- **Test gaps** (low): the shipped note's text is asserted; an unparseable file's contents stay out of `override_error` and the log; `true` against `false` is a conflict; entries with the same display name are ordered by modid; assemblies without world options (`NO_OPTIONS`) ignore every option and keep the height.
- **Left as is:** a JSON key written twice in exactly the same spelling is still read as the last one (`json.loads`), as everywhere else the manager reads JSON. Catching it would need an `object_pairs_hook` for every object in the file, and the review did not raise it.
- `just check` green: API 5665 passed; web 193 files, 4967 tests passed; ruff, Prettier, pyright and tsc clean; script tests, ShellCheck and actionlint clean.

### File List

- `_bmad-output/implementation-artifacts/33-2-the-api-serves-worldgen-mods-recommended-settings.md` (created)
- `api/src/vintagestory_api/templates/worldgen-recommendations.json` (created)
- `api/src/vintagestory_api/services/worldgen_recommendations.py` (created)
- `api/src/vintagestory_api/routers/worldgen_recommendations.py` (created)
- `api/src/vintagestory_api/main.py` (modified: router registered)
- `api/src/vintagestory_api/services/world_generation.py` (modified: `_option_value` made public as `option_value`)
- `api/tests/test_worldgen_recommendations.py` (created)
- `api/tests/test_worldgen_recommendations_router.py` (created)
- `web/src/api/types.ts` (modified: worldgen recommendation types)
- `web/src/api/worlds.ts` (modified: `fetchWorldgenRecommendations`)
- `web/src/api/worlds.test.ts` (modified)
