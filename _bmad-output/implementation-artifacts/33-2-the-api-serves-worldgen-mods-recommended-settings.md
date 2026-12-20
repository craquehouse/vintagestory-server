# Story 33.2: The API Serves Worldgen Mods' Recommended Settings

Status: ready-for-dev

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

- [ ] Task 1: The shipped recommendations, their schema, and `GET /worldgen-recommendations` answering the whole list + tests (AC 1, 3)
  - [ ] `api/src/vintagestory_api/templates/worldgen-recommendations.json`: `{"terraprety": {...}}` exactly as ADR-2 decision 1 shows: name "Terra Prety", `source_url` `https://mods.vintagestory.at/terraprety`, `checked_version` `7.11.2-pre.1`, `map_size_y` 448, `world_options` `{"landformScale": "3", "upheavelCommonness": "0"}` (strings, as the game writes dropdown values), and a `note` that the game warns about this height and the mod says to ignore it.
  - [ ] `services/worldgen_recommendations.py`: the schema is a pydantic model, `RecommendationEntry` (`extra="forbid"`, frozen): `name` (non-empty), `source_url` (an `http`/`https` URL with a host: the web renders it as a link, so no `javascript:` or other scheme), `checked_version` (non-empty), `map_size_y: StrictInt | None`, `world_options: dict[str, StrictStr | StrictBool]` (default empty), `note: str | None`; at least one of `map_size_y` and `world_options` is given ("any of", ADR-2 decision 1). The file is a JSON object of modid to entry. `load_shipped()` reads the packaged file (`Path(__file__).parent.parent / "templates" / ...`, as `config_init_service.TEMPLATE_PATH` does), cached for the process.
  - [ ] Response models: `Recommendation` (the entry's fields plus `modid`, `origin: "shipped" | "operator"`, `installed_version: str | None`, `enabled: bool | None`, `ignored: list[IgnoredSetting]`), `IgnoredSetting(code, reason)`, `ConflictValue(modid, name, value)`, `Conflict(code, values)`, and `WorldgenRecommendations(world, game_version, recommendations, conflicts, override_error)`. Recommendations are sorted by name (casefolded), then modid.
  - [ ] `routers/worldgen_recommendations.py`: `GET /worldgen-recommendations` (prefix outside `/worlds/`, as `GET /world-options`: Epic 32 ADR-1 decision 6), `CurrentUser`-style dependency (`get_current_user`: Admin and Monitor), `{"status": "ok", "data": ...}`. Registered in `main.py`.
  - [ ] Packaging: the JSON sits in the package's `templates/` folder beside `serverconfig-template.json`; hatchling's wheel takes every file in `src/vintagestory_api`, and the image runs the project from `src/` (`Dockerfile` copies `api/src/`). Check the built wheel lists the file.
  - [ ] Tests (`test_worldgen_recommendations.py`, `test_worldgen_recommendations_router.py`): the shipped file validates against the schema entry by entry and holds Terra Prety exactly as above; the schema refuses a missing name, an unknown key, a `javascript:` URL, an entry with neither setting, a number as an option value; the route answers the shipped list for Admin and Monitor; 401 without a key.
- [ ] Task 2: The operator file adds and replaces entries; a broken file is reported + tests (AC 2)
  - [ ] `settings.vsmanager_dir / "worldgen-recommendations.json"` (no new environment variable, ADR-2 decision 2), read on every request (it is small, and an operator's edit shows at once). Missing: nothing added, `override_error` null.
  - [ ] An operator entry is added; one whose modid matches a shipped modid (ignoring case, as mod IDs match elsewhere: `mod_copy.mod_key`) replaces it whole, so no shipped field survives; its `origin` is `operator`.
  - [ ] A file that cannot be read, is not UTF-8, is not JSON, or is not an object: `override_error` names the problem and only the shipped entries are served. An entry that does not fit the schema is left out, and `override_error` names it with pydantic's first error, while the operator's other entries are still served ("one bad line hides nothing else", ADR-2 decision 3). Each problem is logged as `worldgen_recommendations_override_invalid` with the reason (no file contents).
  - [ ] Tests: an added entry; a replaced Terra Prety (whole: a field only the shipped entry has is gone); case-insensitive replacement; a missing file; invalid JSON, a list, unreadable bytes: `override_error` set, shipped served; one bad entry beside a good one: the good one served, the bad named.
- [ ] Task 3: `?world=<id>` answers the recommendations for that world's installed mods + tests (AC 3)
  - [ ] The world's mods are read with `mod_copy.read_world_mods(world_id, data_dir, state_dir)`: what a rescan would list (its `mods.json` and its `Mods/` folder), enabled or not, without writing anything, for the active world or any other. Off the event loop (`asyncio.to_thread`): it may open zips.
  - [ ] Only recommendations whose modid matches an installed mod (ignoring case) are answered, each with `installed_version` and `enabled` from that mod. `world` echoes the id. Without `?world`, every recommendation, with `installed_version` and `enabled` null and `world` null.
  - [ ] An unknown world: 404 `WORLD_NOT_FOUND` (`world_options.known_world`, as `GET /world-options` checks it, before and after the read). A world whose `mods.json` cannot be used (`SourceModsUnreadableError`): 409 `MODS_SOURCE_UNREADABLE`, as the mod list comparison answers it; never read as "no mods".
  - [ ] Tests: a world with Terra Prety (enabled) and another mod: one recommendation with its installed version; a disabled Terra Prety is still answered (`enabled` false); a mod only in `Mods/` without a `mods.json` entry; a world without recommended mods: empty list; modid case differs; unknown world 404; unreadable `mods.json` 409; Monitor may ask.
- [ ] Task 4: Each entry is checked against the installed game's catalogue; what does not fit is listed under `ignored` + tests (AC 5)
  - [ ] Each served entry's `world_options` are checked against `read_catalogue(settings)` (off the event loop, as `GET /world-options` reads it) with the same rule as world creation (`world_generation._option_value`, made public as `option_value`): an option code the game does not list, a dropdown value it does not allow, or a bool that is not true/false is left out of `world_options` and listed as `{code, reason}` under `ignored`; the value served is the one creation would write (`"true"` becomes `true` for a bool).
  - [ ] When the catalogue is not available (no game, or no options in its assemblies), every option is ignored with a reason naming that, since world creation refuses options then (Story 32.2); the height still stands, as creation takes a height alone.
  - [ ] `map_size_y` is checked with `world_generation.check_map_size_y` (ADR-1 decision 3: a multiple of 32 from 32 to 16384); a height outside that is left out (`map_size_y` null) and listed under `ignored` with code `map_size_y`.
  - [ ] The answer carries `game_version` (the catalogue's) so a reader knows what the entries were checked against.
  - [ ] Tests (with the fake assemblies of `world_options_helpers.py`): an unknown option code ignored, the other option kept; a value the dropdown does not list ignored; a bool `"true"` served as `true`; no game: every option ignored, height kept; a height of 300 ignored with code `map_size_y`.
- [ ] Task 5: `conflicts` lists every setting on which two or more of a world's mods disagree + tests (AC 4)
  - [ ] With `?world`, for the height and for each option code, after Task 4's checks: when the answered recommendations give two or more different values, a conflict `{code, values: [{modid, name, value}, ...]}` (code `map_size_y` or the option code) lists every recommending mod with its value, in the recommendations' order. The API picks none (ADR-2 decision 5) and leaves every recommendation whole. Settings on which they agree are no conflict. Conflicts are sorted by code. Without `?world`, `conflicts` is empty: the whole list is not one world's mods.
  - [ ] Tests: two mods with different heights: one conflict listing both; same height: none; different values for one option and the same for another: only the first; an ignored value takes no part; without `?world`: none.
- [ ] Task 6: The web's API types and client function; validation + tests (AC 6)
  - [ ] `web/src/api/types.ts`: `WorldgenRecommendation`, `IgnoredRecommendationSetting`, `RecommendationConflict`, `RecommendationConflictValue`, `WorldgenRecommendationsData` (camelCase, `worldOptions` keyed as the game writes them). `web/src/api/worlds.ts`: `fetchWorldgenRecommendations(worldId?)` with `GAME_KEYED` as `opaqueKeys`, so option codes are not camelCased. No hook, query key or UI (Story 33.3).
  - [ ] Test (`web/src/api/worlds.test.ts`): the path with and without `?world`, `installed_version` arriving as `installedVersion`, and an option code with an underscore kept as it is in `worldOptions`.
  - [ ] `just check` green; record the counts; complete the Dev Agent Record and File List; move the story to review.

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

### Debug Log References

### Completion Notes List

### File List
