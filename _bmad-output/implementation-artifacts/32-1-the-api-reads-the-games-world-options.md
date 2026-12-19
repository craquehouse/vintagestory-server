# Story 32.1: The API Reads the Game's World Options

Status: ready-for-dev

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

- [ ] Task 1: Find out from the game what it writes, and record it (AC 1)
  - [ ] Read the `WorldConfig` JSON out of `VSSurvivalMod.dll` and `VSCreativeMod.dll` by the byte search ADR-1 decision 1 describes, and check it is reliable (one hit per file, the JSON parses, 5 play styles and 64 options).
  - [ ] Read the game's own code for writing and reading `WorldConfiguration`, `PlayStyleLangCode`, `MapSizeX/Z` and `worldWidth/worldLength` (decompiled in a throwaway container; nothing added to the repo).
  - [ ] Start a world in a throwaway container (`vss-321-*`) with a play style and options set in `serverconfig.json`, read what the game leaves and what `/worldconfig` reports.
  - [ ] Record the findings below; findings for Story 32.2 under their own heading, with anything that differs from ADR-2 flagged. Stop and ask the maintainer if a finding changes what this story delivers.
- [ ] Task 2: Read the `WorldConfig` JSON from an assembly's bytes + tests (AC 2, 5)
  - [ ] `services/world_options.py`: find `0x54 0x0E 0x0B "WorldConfig"` (an ECMA-335 named property argument of type string), read the compressed length and the UTF-8 string after it (0xFF is a null string), parse it as JSON. A file with none, or with JSON that is not an object with `playstyles`/`worldConfigAttributes` lists, yields nothing.
  - [ ] Merge the files as the game does: play styles kept by first code, then stably sorted by `listOrder`; each option inserted after the last option of its category (or appended), first code kept; categories in order of first appearance.
  - [ ] Tests build the bytes in the test (a fake assembly: junk, the encoded property, junk), including a length over 127 (two-byte length), a 0xFF null, a truncated string, invalid UTF-8, JSON that is not an object, two files merged with a duplicate code and a `listOrder` tie.
- [ ] Task 3: The catalogue with English labels, cached per installed game + tests (AC 2, 3, 4, 5)
  - [ ] Read `<server_dir>/Mods/*.dll` (sorted by name) and label from `<server_dir>/assets/game/lang/en.json`: play style `playstyle-<langCode>` (description `playstyle-desc-<langCode>`), category `worldconfig-category-<code>`, option `worldattribute-<code>` (description `worldattribute-<code>-desc`), value `worldconfig-<code>-<name>`, falling back to the name and then the value; a missing label falls back to the code. A missing or unreadable `en.json` gives code labels, still available.
  - [ ] `available: false` with a reason when the game is not installed (no `Mods` folder or no assembly), or no assembly holds world options. Never an error.
  - [ ] Cache the catalogue keyed by the installed version (`vsmanager/current_version`) and each file's size and modification time, so an install, update or reinstall reads again; nothing is stored on disk.
  - [ ] Tests: a fake game folder with fake assemblies and a small `en.json`; labels and fallbacks; not installed; no options; cached (no second read) and read again after the version or a file changes.
- [ ] Task 4: `GET /world-options` with the primary world's current values + tests (AC 2, 3)
  - [ ] `routers/world_options.py`, registered in `main.py`, any role (`get_current_user`). Not under `/worlds/` (ADR-1 decision 6).
  - [ ] The answer: `available`, `reason`, `game_version`, `play_styles`, `categories` (each with its `options`), and `primary` (`world_id`, `play_style`, `play_style_lang_code`, `world_type`, `world_configuration`) read leniently from the primary's `serverconfig.json`; nulls when it is missing or unreadable.
  - [ ] Tests: Admin and Monitor 200, no key 401; available and not available answers; the primary's values, also with another world active and another primary; a primary with no config.
- [ ] Task 5: Validation (AC 6)
  - [ ] A real-game check: the reader against the installed game 1.22.7 gives 5 play styles, 64 options in 5 categories, every label found (recorded in the Debug Log, not a test).
  - [ ] `just check` green; record the counts; move the story to review.

## Dev Notes

### What this story is and is not

Read only. It adds one route and a reader; nothing writes a world's config (that is Story 32.2) and there is no web change (Story 32.5). Commit types: `docs(story-32.1/task-1)` for the research, `refactor(story-32.1/task-2)` and `refactor(story-32.1/task-3)` for the reader and catalogue (no user reaches them yet), `feat(story-32.1/task-4)` for the route (the one release note: "the API lists the installed game's play styles and world options"), `chore(story-32.1/task-5)` for validation.

### The game's world options (from the planning, checked again in Task 1)

- Not in asset JSON: a JSON string in the `WorldConfig` property of the `ModInfo` assembly attribute of `Mods/VSSurvivalMod.dll` and `Mods/VSCreativeMod.dll`; `VSEssentials.dll` has none. In the file: `0x54` (PROPERTY), `0x0E` (ELEMENT_TYPE_STRING), the SerString name (`0x0B` + `WorldConfig`), then the SerString value: an ECMA-335 compressed unsigned length (1, 2 or 4 bytes; `0xFF` is null) and UTF-8 bytes [Source: ECMA-335 II.23.3, II.23.2].
- `playstyles`: `code`, `playListCode`, `langCode`, `mods`, `listOrder`, `worldType`, `worldConfig` (option code to string value). `worldConfigAttributes`: `category`, `code`, `dataType` (`dropdown` or `bool` in 1.22.7), `values` and `names` (dropdowns), `default` (a string), `onlyDuringWorldCreate` (some). The game's type also has `onCustomizeScreen` (default true; none set it in 1.22.7). The reader keeps unknown data types as they come (the game knows `string`, `intinput`, `doubleinput`, `intrange`, `doublerange`, `stringrange` too).
- Order (the game's world customize screen, `GuiScreenWorldCustomize`): each option is inserted after the last option of its category, so options are grouped and categories keep the order they first appear in: `spawnndeath`, `survivalchallenges`, `worldgen`, `temporalstability`, `multiplayer` in 1.22.7. Play styles (`WorldConfig.LoadPlayStyles`): first by code wins, stably sorted by `listOrder`: `surviveandbuild` (5), `exploration` (6), `wildernesssurvival` (7), `homosapiens` (7), `creativebuilding` (10).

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

### Implementation decisions

### Completion Notes List

### File List
