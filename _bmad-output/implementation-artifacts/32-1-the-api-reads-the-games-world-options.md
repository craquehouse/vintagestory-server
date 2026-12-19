# Story 32.1: The API Reads the Game's World Options

Status: review

<!-- Implements Epic 32 ADR-1 and the research of ADR-2 decision 3. FR415. Bead: VSS-ic59 (closes with Stories 32.1, 32.2 and 32.5). Branch story/32-1-the-api-reads-the-games-world-options; the PR targets main. API only. -->

## Story

As an **administrator**,
I want **the manager to know the installed game's play styles and world options**,
so that **I can pick from them instead of editing JSON**.

## Acceptance Criteria

1. **Given** the game's own behaviour, **then** the story records, before any code, how the game writes `WorldConfiguration` values, the `PlayStyleLangCode` of each play style, and which keys set the world's size, and raises any surprise with the maintainer (ADR-2 decision 3).
2. **Given** game 1.22.7 installed, **then** `GET /world-options` answers its 5 play styles and 64 options in the game's categories and order, with values, labels and defaults, and the primary world's current values, for Admin and Monitor (FR415; ADR-1 decisions 1, 2 and 6).
3. **Given** no game installed, or assemblies without world options, **then** it answers `available: false` with a reason, not an error (ADR-1 decision 4).
4. **Given** a game install or update, **then** the next answer is read from the new version (ADR-1 decision 3).
5. Tests use a small test assembly or bytes built in the test, not the game's files.
6. `just check` green.

## Tasks / Subtasks

- [x] Task 1: Find out from the game what it writes, and record it (AC 1)
  - [x] Read the `WorldConfig` JSON out of `VSSurvivalMod.dll` and `VSCreativeMod.dll` by the byte search ADR-1 decision 1 describes, and check it is reliable (one hit per file, the JSON parses, 5 play styles and 64 options).
  - [x] Read the game's own code for writing and reading `WorldConfiguration`, `PlayStyleLangCode`, `MapSizeX/Z` and `worldWidth/worldLength` (decompiled in a throwaway container; nothing added to the repo).
  - [x] Start a world in a throwaway container (`vss-321-*`) with a play style and options set in `serverconfig.json`, read what the game leaves and what `/worldconfig` reports.
  - [x] Record the findings below; findings for Story 32.2 under their own heading, with anything that differs from ADR-2 flagged. Stop and ask the maintainer if a finding changes what this story delivers.
- [x] Task 2: Read the `WorldConfig` JSON from an assembly's bytes + tests (AC 2, 5)
  - [x] `services/world_options.py`: find `0x54 0x0E 0x0B "WorldConfig"` (an ECMA-335 named property argument of type string), read the compressed length and the UTF-8 string after it (0xFF is a null string), parse it as JSON. A file with none, or with JSON that is not an object with `playstyles`/`worldConfigAttributes` lists, yields nothing.
  - [x] Merge the files as the game does: play styles kept by first code, then stably sorted by `listOrder`; each option inserted after the last option of its category (or appended), first code kept; categories in order of first appearance.
  - [x] Tests build the bytes in the test (a fake assembly: junk, the encoded property, junk), including a length over 127 (two-byte length), a 0xFF null, a truncated string, invalid UTF-8, JSON that is not an object, two files merged with a duplicate code and a `listOrder` tie.
- [x] Task 3: The catalogue with English labels, cached per installed game + tests (AC 2, 3, 4, 5)
  - [x] Read `<server_dir>/Mods/*.dll` (sorted by name) and label from `<server_dir>/assets/game/lang/en.json`: play style `playstyle-<langCode>` (description `playstyle-desc-<langCode>`), category `worldconfig-category-<code>`, option `worldattribute-<code>` (description `worldattribute-<code>-desc`), value `worldconfig-<code>-<name>`, falling back to the name and then the value; a missing label falls back to the code. A missing or unreadable `en.json` gives code labels, still available.
  - [x] `available: false` with a reason when the game is not installed (no `Mods` folder or no assembly), or no assembly holds world options. Never an error.
  - [x] Cache the catalogue keyed by the installed version (`vsmanager/current_version`) and each file's size and modification time, so an install, update or reinstall reads again; nothing is stored on disk.
  - [x] Tests: a fake game folder with fake assemblies and a small `en.json`; labels and fallbacks; not installed; no options; cached (no second read) and read again after the version or a file changes.
- [x] Task 4: `GET /world-options` with the primary world's current values + tests (AC 2, 3)
  - [x] `routers/world_options.py`, registered in `main.py`, any role (`get_current_user`). Not under `/worlds/` (ADR-1 decision 6).
  - [x] The answer: `available`, `reason`, `game_version`, `play_styles`, `categories` (each with its `options`), and `primary` (`world_id`, `play_style`, `play_style_lang_code`, `world_type`, `world_configuration`) read leniently from the primary's `serverconfig.json`; nulls when it is missing or unreadable.
  - [x] Tests: Admin and Monitor 200, no key 401; available and not available answers; the primary's values, also with another world active and another primary; a primary with no config.
  - [x] README: the route, in the Worlds section.
- [x] Task 5: Validation (AC 6)
  - [x] A real-game check: the reader against the installed game 1.22.7 gives 5 play styles, 64 options in 5 categories, every label found (recorded in the Debug Log, not a test).
  - [x] `just check` green; record the counts; move the story to review.

## Dev Notes

### Research findings (Task 1, 2026-12-18, game 1.22.7)

How it was found: the play-style and option JSON read from the game's assemblies with the byte search; the game's own code (`VintagestoryLib.dll`, `VintagestoryAPI.dll`) decompiled with `ilspycmd` in a throwaway `mcr.microsoft.com/dotnet/sdk:10.0` container (`vss-321-decompile`), nothing added to the repo; and two runs of the game (`dotnet VintagestoryServer.dll --dataPath ...` in a throwaway `mcr.microsoft.com/dotnet/runtime:10.0` amd64 container, `vss-321-research`, the installed game mounted read-only, its data folder in a scratch folder), the first making a world from a `serverconfig.json` with options set, the second loading that save again, each asking `/worldconfig` for values. The maintainer's `data/` and dev stack were not touched. Code references below are to the decompiled sources.

**The byte search is reliable (ADR-1 holds).** `0x54 0x0E 0x0B "WorldConfig"` occurs exactly once in `VSSurvivalMod.dll` and once in `VSCreativeMod.dll`, never in `VSEssentials.dll` (whose other `WorldConfig` bytes are a type or member name, without the prefix); the string after it parses as JSON with `playstyles` and `worldConfigAttributes`: 4 + 1 play styles, 64 + 0 options, 51 `dropdown` and 13 `bool`. No metadata library is needed. Every option, category, play style and dropdown value has an English label in `assets/game/lang/en.json`.

**Labels: one correction to the planning facts.** The facts say a label is `worldconfig-<code>-<display name>`; that is the label of a dropdown **value**. An option's own label is `worldattribute-<code>` (with `worldattribute-<code>-desc`), a category's `worldconfig-category-<code>`, a play style's `playstyle-<langCode>` (with `playstyle-desc-<langCode>`). The assembly also carries each value's English display name (`names`), the fallback. This changes nothing the story delivers.

**1. How the game writes `WorldConfiguration` values.**

- The game **never writes `WorldConfiguration` into `serverconfig.json`.** It reads it once, when it creates a new save (`SaveGame.SetNewWorldConfig`, called from `ServerSystemModHandler` only when `SaveGameData.IsNewWorld`), and keeps the result in the save. After both runs the config file still held exactly what was put there, unknown key and mixed types included. `/worldconfig <key> <value>` changes the save, not the config.
- At creation the save's world configuration is built as: every known option's default, then the chosen play style's `worldConfig`, then the config's `WorldConfiguration` on top (`WorldConfig.selectPlayStyle`, `loadWorldConfigValues`, `updateJWorldConfigFrom`). Only keys that a loaded mod declares are taken; others are ignored (`/worldconfig notAKnownOption` answered "No such config found").
- In the save the values are typed by the option's data type: a `bool` option as a boolean, a `dropdown` option as a string (`updateJWorldConfigFrom`).
- Read from the config, a `bool` option accepts a JSON boolean or the strings `"true"`/`"false"` (`JsonObject.AsBool`): `"allowFallingBlocks": "false"` gave False, `"lightningFires": true` gave True. A `dropdown` option takes a JSON **string**: `"worldWidth": "1024"` and `"daysPerMonth": "3"` were applied, but `"worldLength": 512` (a JSON number) was **silently replaced by the default** `1024000`.

**2. `PlayStyleLangCode`.** The server copies it verbatim from the config into the save and uses it only for display (the heartbeat to the server list, the client's world list, the start log "Playstyle Lang code: something-arbitrary"); nothing checks it. What the game itself writes for a play style is that play style's `langCode` (the singleplayer "create world" screen, `GuiScreenSingleplayerNewWorld.CreateWorld`), so: `surviveandbuild` → `preset-surviveandbuild`, `exploration` → `preset-exploration`, `wildernesssurvival` → `preset-wildernesssurvival`, `homosapiens` → `preset-homosapiens`, `creativebuilding` → `creativebuilding`. The `surviveandbuild-bands` in the live config is the dedicated server's built-in default config (`ServerConfig` constructor: `surviveandbuild`, `surviveandbuild-bands`, `standard`), an older label that still exists in `en.json` ("Survive and Build with realistic climate"). Repair mode writes `preset-surviveandbuild`.

**3. Which keys set the world's size.** `worldWidth` and `worldLength` in the world configuration. The save is first sized from the top-level `MapSizeX`/`MapSizeZ` (the log's first "World size = 2048000 256 2048000"), then `SetNewWorldConfig` overwrites `MapSizeX`/`MapSizeZ` from `worldWidth`/`worldLength` whenever those keys are present, and they always are while `VSSurvivalMod` is loaded, since every option's default (`1024000`) is filled in first. The reloaded save reported "World size = 1024 256 1024000": `worldWidth "1024"` won over `MapSizeX 2048000`, and the numeric `worldLength` fell back to the default, again over `MapSizeZ 2048000`. So top-level `MapSizeX`/`MapSizeZ` do not decide a new world's size with the survival mod loaded. `/worldconfig worldWidth` answers "Changing world size is not supported": the size is fixed at creation. (`MapSizeY`, the height, is separate: top-level or `WorldConfig.MapSizeY`.)

### Research findings for Story 32.2

Recorded for Story 32.2 and its review; differences from ADR-2 are marked **Differs**.

- **Write dropdown values as JSON strings** (the option's `values` are strings), and bools as JSON booleans or `"true"`/`"false"` (both are read). A number for a dropdown is silently dropped. ADR-2 decision 2 already limits a value to one of the option's values; the writer must keep them strings.
- **`PlayStyleLangCode`: write the chosen play style's `langCode`**, and `WorldType` its `worldType` (ADR-2 decision 4 "as the game does"). Display only, so a wrong one does no harm beyond the label.
- **An unknown `PlayStyle` stops the game at world creation**: `selectPlayStyle` looks it up and `loadWorldConfigValuesFromPlaystyle` dereferences the missing play style. ADR-2 decision 2's validation covers it; note that a primary whose `PlayStyle` names a play style from a mod that is not installed would carry the same risk into a new world.
- **Differs (decision 4, redundant but harmless):** the game applies the play style's own `worldConfig` itself, from `PlayStyle`, so writing those values into `WorldConfiguration` as well gives the same save. But the config's `WorldConfiguration` goes on top of the play style, so **every key left in it wins**. Decision 4 replaces the chosen play style's own keys, which is right; a game-listed key that the primary's `WorldConfiguration` has and the chosen play style does not set (for example a primary `playerlives: "3"` with `exploration` chosen, which does not set `playerlives`) stays and overrides that option's default in the new world. The game's own creation screen starts from the play style alone. Whether a chosen play style should clear the game-listed keys it does not set (keeping only keys the game does not list, FR417) is a question for the maintainer before Story 32.2.
- **Differs (decision 5):** ADR-2 decision 5 asks whether the game reads both size keys. It reads `worldWidth`/`worldLength`, and they override top-level `MapSizeX`/`MapSizeZ` for every new world while the survival mod is loaded. Writing both from the one value (decision 5) stays harmless and keeps the file consistent; the keys that matter are `worldWidth`/`worldLength`.
- **Keys the game does not list are ignored by the game, not an error** (they stay in `serverconfig.json`), which supports FR417 (keep them).
- **Options only matter at creation.** The config's `WorldConfiguration` is read only when the save is new; for Story 32.3 (reset) that means the options take effect because the save is removed first. The `onlyDuringWorldCreate` flag (15 options, e.g. `worldClimate`, `worldWidth`, `graceTimer`) marks the options `/worldconfig` should not change on a live world; it is in this story's answer for the web.
- **The primary's current values are not the primary's world.** `GET /world-options` answers the primary's `serverconfig.json` values (ADR-1 decision 6), which are `null` in every config on hand; the values the primary world runs with are in its save and may have been changed by `/worldconfig`. A prefill from the config is a prefill of what the config says, not of the live world.

### What this story is and is not

Read only. It adds one route and a reader; nothing writes a world's config (that is Story 32.2) and there is no web change (Story 32.5). Commit types: `docs(story-32.1/task-1)` for the research, `refactor(story-32.1/task-2)` and `refactor(story-32.1/task-3)` for the reader and catalogue (no user reaches them yet), `feat(story-32.1/task-4)` for the route (the one release note: "the API lists the installed game's play styles and world options"), `chore(story-32.1/task-5)` for validation.

### The game's world options (from the planning, checked again in Task 1)

- Not in asset JSON: a JSON string in the `WorldConfig` property of the `ModInfo` assembly attribute of `Mods/VSSurvivalMod.dll` and `Mods/VSCreativeMod.dll`; `VSEssentials.dll` has none. In the file: `0x54` (PROPERTY), `0x0E` (ELEMENT_TYPE_STRING), the SerString name (`0x0B` + `WorldConfig`), then the SerString value: an ECMA-335 compressed unsigned length (1, 2 or 4 bytes; `0xFF` is null) and UTF-8 bytes [Source: ECMA-335 II.23.3, II.23.2].
- `playstyles`: `code`, `playListCode`, `langCode`, `mods`, `listOrder`, `worldType`, `worldConfig` (option code to string value). `worldConfigAttributes`: `category`, `code`, `dataType` (`dropdown` or `bool` in 1.22.7), `values` and `names` (dropdowns), `default` (a string), `onlyDuringWorldCreate` (some). The game's type also has `onCustomizeScreen` (default true; none set it in 1.22.7). The reader keeps unknown data types as they come (the game knows `string`, `intinput`, `doubleinput`, `intrange`, `doublerange`, `stringrange` too).
- Order (the game's world customize screen, `GuiScreenWorldCustomize`): each option is inserted after the last option of its category, so options are grouped and categories keep the order they first appear in: `spawnndeath` (7), `survivalchallenges` (30), `temporalstability` (6), `worldgen` (18), `multiplayer` (3) in 1.22.7. Play styles (`WorldConfig.LoadPlayStyles`): first by code wins, stably sorted by `listOrder`: `surviveandbuild` (5), `exploration` (6), `wildernesssurvival` (7), `homosapiens` (7), `creativebuilding` (10).

### Where things are

- The game: `Settings.server_dir` (`/data/server`); its version: `read_installed_version(settings)` (`services/install_recovery.py:59`), written at install by `_swap_and_record_version` (`services/server.py:1170`) and deleted at uninstall.
- The primary world: `current_registry().primary` (`services/worlds.py:115`), `MAIN_WORLD_ID` when no registry is loaded; its folder `world_for(settings, id).data_dir`; a lenient read: `read_config` (`services/world_create.py:117`).
- Roles: `get_current_user` for any role (as `GET /worlds`, `routers/worlds.py:187`). Route tests follow `tests/test_worlds_router.py` (`settings`, `server` fixtures, `dependency_overrides`).

### Guardrails

- No new dependency (ADR-1 decision 1). No file written.
- A broken or odd assembly must never answer 500: every failure becomes "nothing found in that file".
- The route is async; the first read (about 10 MB of assemblies and the 1 MB `en.json`) runs in a worker thread.
- Tests never read `data/` or the game: assemblies are bytes built in the test.

### References

- `_bmad-output/planning-artifacts/architecture/epic-32-making-and-remaking-worlds.md` (Facts, ADR-1, ADR-2 decision 3)
- `_bmad-output/planning-artifacts/epics.md` (Epic 32, Story 32.1); `prd.md` FR415
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- Research (Task 1, 2026-12-18, about 7:15 to 7:40 PM ET): throwaway containers `vss-321-decompile` (`mcr.microsoft.com/dotnet/sdk:10.0`, `ilspycmd`) and `vss-321-research` (`mcr.microsoft.com/dotnet/runtime:10.0`, amd64), both run with `--rm`, the installed game mounted read-only, output in a scratch folder. Both images were pulled for this and removed afterwards. The game's log lines quoted in the findings are from those runs.
- Real-game check (Task 5, 7:52 PM ET): `read_catalogue` against the installed game 1.22.7 (read only): available, 5 play styles (`surviveandbuild` "Standard", `exploration`, `wildernesssurvival`, `homosapiens`, `creativebuilding` "Creative Building", superflat), 64 options in 5 categories (`spawnndeath` 7, `survivalchallenges` 30, `temporalstability` 6, `worldgen` 18, `multiplayer` 3), every option label and description found in `en.json`, every value labelled (7 `playerlives` values are labelled by themselves, "1" to "20", as in the game), 15 options only during world creation.
- `just check` (7:54 PM ET, at Task 4's commit `be6be317`): exit 0. API 5235 passed (5177 before the story; 58 added: 23 reader, 19 catalogue, 16 route), web 4833 passed, script tests passed, ruff, Prettier and pyright clean. The worktree needed `just install` first (no web dependencies in a fresh worktree).

### Implementation decisions

- **Option labels are `worldattribute-<code>`**, not `worldconfig-<code>-<name>` as the planning facts say (that is a value's label); see the research findings. A value falls back to the assembly's display name, then to itself.
- **Items are validated one by one**: a play style or option the model refuses is dropped and the rest kept, so one odd entry in a future game version does not lose the list. Scalars in `default`, `values` and `names` become the game's text (`true`/`false`, digits).
- **The cache key** is the version on record plus each assembly's and `en.json`'s name, size and modification time, so nothing in the install code had to change to "read again after an install or update", and a reinstall of the same version (or a hand-changed file) is read again too. A `threading.Lock` guards it, since the read runs in a worker thread.
- **`available` is false only for no assemblies (`The game is not installed`) or no options (`The installed game's mod assemblies hold no world options`)**; a missing `en.json` keeps it available with code labels.
- **The answer nests options in their categories** (`categories[].options[]`) so the order needs no separate list; `WorldOptionsCatalogue.options()` gives them flat for Story 32.2's validation. Values stay the game's strings (`default: "true"` for a bool), matching what the config must hold (research finding 1).
- **`primary` is answered also when options are not available**, read with the lenient JSON5 parser (as Epic 31 reads configs). `world_options.py` reads `serverconfig.json` by name rather than importing `world_service`/`world_create`, so Story 32.2's `world_create` can import it without a cycle.
- **README:** one paragraph for the route in the Worlds section (the proposal plans the rest of the Worlds docs for 32.3 and 32.4).

### Completion Notes List

- AC 1: the research findings are above, with those for Story 32.2 under their own heading. None changes what this story delivers; two differ from ADR-2's assumptions (decisions 4 and 5) and are for the maintainer before Story 32.2.
- AC 2 to 5: Tasks 2 to 4, with tests on assemblies built as bytes in the tests; checked once against the real game (Debug Log).
- AC 6: `just check` green (again after the review fixes: API 5242 passed, web 4833 passed).

### Code Review (2026-12-18)

Reviewed read-only by Gemini Helium (thought level high): approve with fixes. Fixed in the `/review` commit:

- Medium: an unreadable `vsmanager/current_version` (a directory, no permission, removed mid-read) made `GET /world-options` answer 500; it now answers without a game version and logs a warning.
- Medium: the cache key was read outside the lock, so a request that waited during an update could store the new files under the old version; the key is now read under the lock.
- Low: `NaN`/`Infinity` in a `WorldConfig` string are refused as not JSON (a response could not carry them); a `null` display name no longer drops its option; an `en.json` that cannot be read for a reason other than being missing is logged.
- Nit: an empty label in `en.json` falls back to the code, as a value's label already did; a test for a four-byte length cut after three bytes.

Not changed: `onCustomizeScreen` is not read (no 1.22.7 option sets it); the route's `RequireAuth` alias matches the other routers; reading the small primary config on the event loop matches the other routes; Tasks 2 and 3 keep `refactor` (not user-visible).

### File List

- `api/src/vintagestory_api/services/world_options.py` (new)
- `api/src/vintagestory_api/routers/world_options.py` (new)
- `api/src/vintagestory_api/main.py`
- `api/tests/world_options_helpers.py` (new)
- `api/tests/test_world_options_reader.py` (new)
- `api/tests/test_world_options_catalogue.py` (new)
- `api/tests/test_world_options_router.py` (new)
- `README.md`
- `_bmad-output/implementation-artifacts/32-1-the-api-reads-the-games-world-options.md` (new)
