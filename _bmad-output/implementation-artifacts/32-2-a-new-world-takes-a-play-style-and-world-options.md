# Story 32.2: A New World Takes a Play Style and World Options

Status: review

<!-- Implements Epic 32 ADR-2 (decisions 4 and 5 as the maintainer changed them on 2026-12-18, after Story 32.1's research). FR416, FR417, FR418. Bead: VSS-ic59 (closes with Stories 32.1, 32.2 and 32.5). Branch story/32-2-a-new-world-takes-a-play-style-and-world-options, first stacked on Story 32.1's branch, then rebased onto main after PR #307 merged (1629619e); the PR targets main. API only. -->

## Story

As an **administrator**,
I want **to choose the play style and world options of a new world**,
so that **it is generated the way I want at its first start**.

## Acceptance Criteria

1. **Given** `POST /worlds` with `blank` or `mods` and `play_style` and `world_options`, **then** the new world's config has them as ADR-2 decisions 4 and 5 say, and every other key is as Epic 31 makes it (FR416).
2. **Given** an unknown play style, option or value, **then** 422 `WORLD_OPTION_INVALID` naming it; options not available answers 422 `WORLD_OPTIONS_UNAVAILABLE`; `copy` with either field answers 422 (ADR-2 decisions 1 and 2).
3. **Given** a primary whose `WorldConfiguration` has keys the game does not list, **then** the new world keeps them (FR417).
4. **Given** a non-main world with no `serverconfig.json`, **then** its first start writes the config ADR-2 decision 6 describes and it does not name main's folder; **given** a config that names another world's folder, **then** start answers 409 `WORLD_PATHS_SHARED` and the game does not start (FR418).
5. **Given** a world created with options, **then** the game starts it and reports those options (Docker check, recorded in the story).
6. `just check` green.

## Tasks / Subtasks

- [x] Task 1: Check a play style and world options against the game's catalogue + tests (AC 2)
  - [x] `services/world_generation.py` (new; `world_options.py` stays the catalogue reader): `WorldOptionInvalidError` (with `field`: `play_style` or `world_options.<code>`), `WorldOptionsUnavailableError`, and a frozen `WorldGeneration` (the chosen `PlayStyle` or None, and the option values as they will be written).
  - [x] `check_world_generation(catalogue, play_style, world_options) -> WorldGeneration | None`: None when both are None. Not available with either field: `WorldOptionsUnavailableError`. The play style must be a listed code; each option code must be listed; a `dropdown` value must be a JSON string among its values; a `bool` value `true`/`false` or `"true"`/`"false"`, written as a JSON boolean; an option of any other data type (none in 1.22.7) is refused, since the manager cannot check its value.
  - [x] `async resolve_world_generation(settings, play_style, world_options)`: reads the catalogue in a worker thread, then checks. Story 32.3 (reset) calls the same function.
  - [x] `ErrorCode.WORLD_OPTION_INVALID`, `ErrorCode.WORLD_OPTIONS_UNAVAILABLE`.
  - [x] Tests (catalogue built from the fake assemblies of Story 32.1): neither field; each refusal names the code; a number for a dropdown is refused; bools both ways; an empty `world_options`; not available.
- [x] Task 2: Write the chosen play style and options into a new world's config + tests (AC 1, 3)
  - [x] `apply_world_generation(config, generation)` (the `WorldGeneration` carries the listed and `bool` option codes, so no catalogue is passed) (in `world_generation.py`): with a play style, set `PlayStyle`, `PlayStyleLangCode` (its `langCode`, else its code), `WorldType` (its `worldType`, when it has one), remove from `WorldConfiguration` every key the catalogue lists that the play style does not set, write the play style's own values (a `bool` option's `"true"`/`"false"` as a JSON boolean), then `world_options` on top. Without a play style, only `world_options` on top of what the primary has. Keys the catalogue does not list are kept. `MapSizeX`/`MapSizeZ` are never touched (decision 5).
  - [x] `build_new_config` takes an optional `WorldGeneration` and applies it; `CreateRequest` carries them; `_plan` passes them.
  - [x] Tests: play style only (listed keys it does not set removed, a mod's key kept, its values written, lang code and world type); options only (on top, nothing removed); both; neither (config unchanged from today); a `WorldConfiguration` that is `null` or not an object; `worldWidth` written and `MapSizeX` left alone.
- [x] Task 3: `POST /worlds` takes `play_style` and `world_options` + tests and README (AC 1, 2, 3)
  - [x] `WorldCreateRequest`: `play_style: StrictStr | None`, `world_options: dict[str, JsonValue] | None`; `copy` refuses both (pydantic 422, like `seed`).
  - [x] `post_world` resolves them before `create_world` and maps the two errors to 422 with `field`.
  - [x] Route tests: blank and mods worlds with both fields (config as decision 4 says, every other key as Epic 31 makes it); a primary with a mod's key keeps it; each 422; copy with either field; not available.
  - [x] README: the two fields in the `POST /worlds` paragraph.
- [x] Task 4: A start writes a hand-made world's config and refuses another world's folders + tests (AC 4)
  - [x] `world_create.prepare_start_config(settings, config_init)`: when the active world's `serverconfig.json` is missing, `main` (or no registry) gets the template as today; another world gets `build_new_config` (the primary's, its own name, no seed, paths rewritten). Then, with a registry, the config is checked for another world's folder (`find_shared_path`).
  - [x] `ServerService._start_server_locked` calls it in place of the bare `ConfigInitService` call; `restart_server` checks the paths before it stops the game, so a refused restart leaves the game running. The refusal is `StartPathsSharedError`, a `RuntimeError` whose text is `WORLD_PATHS_SHARED`, so the scheduled restart and auto-start, which catch `RuntimeError`, log it as any other refused start.
  - [x] `POST /server/start` and `/server/restart` answer 409 `WORLD_PATHS_SHARED` with `setting` and `world_id`.
  - [x] Tests: a hand-made world's first start writes the primary-based config without main's `Mods` folder; main still gets the template; a config naming another world's folder refuses start (no process spawned) and restart (not stopped); route answers.
  - [x] README: the start check, beside the activation check.
- [x] Task 5: Docker check: a world created with options starts and reports them (AC 5)
  - [x] Build this branch's image as `vss-322-*`, run it on a scratch data folder with a copy of the installed game 1.22.7, create a world with a play style and options, activate and start it, and ask `/worldconfig` for the chosen options; record what was run and seen below. Remove only the containers and images made for it.
- [x] Task 6: Validation (AC 6)
  - [x] `just check` green; record the counts; move the story to review.

## Dev Notes

### What changed in ADR-2 before this story (maintainer, 2026-12-18)

After Story 32.1's research the maintainer changed two decisions; the architecture document is updated in this story's first commit:

- **Decision 4:** a chosen play style removes from the new world's `WorldConfiguration` every key the game's catalogue lists that the play style does not set; its own values are written; `world_options` go on top; keys the game does not list (mods' options) are kept (FR417). With neither field, the config is as today. Reason: the game puts the config's `WorldConfiguration` on top of the play style, so a listed key left over from the primary (`playerlives: "3"`) would silently override the chosen play style's default.
- **Decision 5:** the world's size is written only through `worldWidth`/`worldLength` in `WorldConfiguration`; top-level `MapSizeX`/`MapSizeZ` are left as the primary has them (the game overwrites them from `worldWidth`/`worldLength` at creation while the survival mod is loaded).

From the research (Story 32.1, "Research findings for Story 32.2"):

- Dropdown values are written as JSON strings (a number is silently replaced by the default); bools as JSON booleans.
- `PlayStyleLangCode` = the play style's `langCode`; `WorldType` = its `worldType`.
- An unknown `PlayStyle` crashes the game at world creation: the validation is what protects the new world.
- The game reads `WorldConfiguration` only when it creates the save; a new world has none, so the options take effect at its first start.

### Where things are

- The catalogue: `read_catalogue(settings)` and `WorldOptionsCatalogue` (`play_styles`, `categories`, `options()`), `services/world_options.py` (Story 32.1). `PlayStyle.world_config` holds the game's strings; `WorldOption.data_type` is `dropdown` or `bool`, `values` a list of `OptionValue(value, label)`.
- Creating: `WorldCreateRequest` and `post_world` (`routers/worlds.py`), `CreateRequest`, `_plan`, `build_new_config`, `rewrite_paths`, `write_config` (`services/world_create.py`). `world_options.py` does not import `world_create`, so `world_create` can import it.
- Start: `ServerService._start_server_locked` and `restart_server` (`services/server.py`); `ConfigInitService` (`services/config_init_service.py`); `find_shared_path`, `WorldPathsSharedError` (`services/world_service.py`, which imports `server.py`: `server.py` imports `world_create` inside the function).
- Start and restart routes map `RuntimeError(ErrorCode...)` by text (`routers/server.py`); `jobs/scheduled_restart.py` and `main.py` auto-start catch it.

### Guardrails

- Tests in the same commit as each task; no suppressions; no new dependency.
- Validation reads the catalogue only when a field is given: a world created with neither field works without a game installed, as today.
- No `MapSizeX`/`MapSizeZ` write; no change to `copy` configs.
- Docker check on throwaway `vss-322-*` containers and images only; the maintainer's `data/` and dev stack are not touched.
- Commit types: `docs(story-32.2)` for the story and ADR; `refactor(story-32.2/task-1|2)` (no user reaches them yet); `feat(story-32.2/task-3)` (release note: "a new world can take a play style and world options"); `fix(story-32.2/task-4)` (release note: a world made by hand no longer starts with main's settings and folders, and a start refuses another world's folders); `test(story-32.2/task-5)` for the Docker record; `chore(story-32.2/task-6)`.

### References

- `_bmad-output/planning-artifacts/architecture/epic-32-making-and-remaking-worlds.md` (ADR-2)
- `_bmad-output/planning-artifacts/epics.md` (Epic 32, Story 32.2); `prd.md` FR416 to FR418
- `_bmad-output/implementation-artifacts/32-1-the-api-reads-the-games-world-options.md` (research findings)
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

**Docker check (Task 5, AC 5; 2026-12-18, about 8:15 to 8:25 PM ET).** Image `vss-322-check` built from this branch at Task 4's commit `5d8af281` (before the rebase; `116e1211` after it) (`docker build -t vss-322-check .`, the amd64 base under emulation), container `vss-322-check` (`-p 127.0.0.1:9322:8080`, `VS_DEBUG=true`, its own Admin key) on a scratch data folder holding a copy of the installed game 1.22.7 (`data/server` and `vsmanager/current_version` copied read only from the root checkout) and a main `serverconfig.json` made from the template with `"WorldConfiguration": {"playerlives": "3", "daysPerMonth": "3", "mymod-option": "kept"}`. The maintainer's `data/` and dev stack were not touched. Container, image and scratch folder were removed afterwards. Game log times below are the game's, in UTC (01:19 UTC is 8:19 PM ET).

- `GET /world-options`: available, game 1.22.7, 5 play styles; `primary` showed main's three keys.
- `POST /worlds` with `"world_options": {"worldWidth": 1024}` (a number): 422 `WORLD_OPTION_INVALID`, `field` `world_options.worldWidth`, the message listing the 20 allowed strings.
- `POST /worlds` `{"name": "Options check", "start_from": "blank", "seed": "322", "play_style": "exploration", "world_options": {"worldWidth": "1024", "worldLength": "512", "daysPerMonth": "6", "allowFallingBlocks": false, "temporalStorms": "rare"}}`: ready. Its `WorldConfig`: `PlayStyle` `exploration`, `PlayStyleLangCode` `preset-exploration`, `WorldType` `standard`; `WorldConfiguration` the play style's 30 values (bools as JSON booleans, dropdowns as strings) with the five options on top, `mymod-option: "kept"`, and no `playerlives` (main's `"3"` cleared). Top-level `MapSizeX`/`MapSizeZ` stayed `1024000`; `ModPaths` `["Mods", "/data/worlds/options-check/Mods"]`.
- Activated and started. The game: "Using world seed: 322", "Create new save game data. Playstyle: exploration", then "Dedicated Server now running". `/worldconfig` answered `daysPerMonth` 6, `allowFallingBlocks` False, `temporalStorms` rare, `deathPunishment` keep and `creatureHostility` passive (the play style's), `playerlives` -1 (the default, not main's 3), "No such config found: mymod-option" (the game ignores a key no mod declares, as Story 32.1 found); `worldWidth`/`worldLength` answer "Changing world size is not supported".
- Restarted: "Loaded existing save game data. Playstyle: exploration, Playstyle Lang code: preset-exploration, WorldType: standard" and **"World size = 1024 256 512"**: the size came from `worldWidth`/`worldLength`, not `MapSizeX`/`MapSizeZ` (the first start's log line "World size = 1024000 256 1024000" is printed before the game applies them, as Story 32.1 recorded).
- AC 4 in Docker as well: with main's `/data/serverdata/Mods` added to the world's `ModPaths` while the game ran, `POST /server/restart` answered 409 `WORLD_PATHS_SHARED` (`setting` `ModPaths`, `world_id` `main`) and the game stayed `running`; stopped, `POST /server/start` answered the same and the state stayed `installed`. With the world's `serverconfig.json` deleted (inside the container), `POST /server/start` wrote `ServerName` "VSS 322 check - Options check", `WhitelistMode` 2, `ModPaths` `["Mods", "/data/worlds/options-check/Mods"]`, `WorldName` "Options check", `Seed` null (log `world_config_made_at_start primary=main`), and the game loaded the save. A first try that deleted the file from the host side was not seen by the container yet (the API logged `config_init_check exists=True`, and the game then wrote its own default file); deleted inside the container it worked as above. That first try is a Docker Desktop bind mount effect, not the code's.

**`just check` (Task 6, 2026-12-18, about 8:30 PM ET, at `ca1fa353`, before the rebase; `0fe248f3` after it):** exit 0. API 5301 passed (5242 at Story 32.1's last commit; 59 added: 21 check, 13 apply, 15 route, 10 start), web 4833 passed, script tests passed, ruff, Prettier and pyright clean. During Task 4 one full API run had `test_mod_link.py::TestNoProxyFromTheEnvironment::test_https_proxy_is_ignored` fail once; it passed alone right after and in `just check`. It is in code this story does not touch; not investigated further.

### Implementation decisions

- **A module of its own, `services/world_generation.py`**, for checking and writing (the story first said `world_options.py`, which stays the catalogue reader). It imports `world_options`, and `world_create` imports it; no cycle.
- **`WorldGeneration` carries the listed and `bool` option codes**, so `apply_world_generation(config, generation)` needs no catalogue and Story 32.3 can write a checked choice as it is.
- **Values:** a dropdown takes only a JSON string among its values (a number is refused, since the game would drop it silently); a bool takes `true`/`false` or `"true"`/`"false"` and is written as a JSON boolean, and a play style's `"true"`/`"false"` for a `bool` option is written as a boolean too. Dropdowns whose values happen to be `"true"`/`"false"` (such as `snowAccum` in 1.22.7) stay strings. An option of another data type (none in 1.22.7) is refused: the manager cannot check its value.
- **An empty `world_options` counts as given:** it needs the catalogue (else `WORLD_OPTIONS_UNAVAILABLE`), `copy` refuses it, and it changes nothing; a `null` `WorldConfiguration` stays `null`.
- **A play style without `worldType`** keeps the primary's `WorldType`; one without `langCode` writes its code as `PlayStyleLangCode`.
- **`WORLD_OPTION_INVALID` answers `field`** (`play_style` or `world_options.<code>`) besides the message naming the code and value, so the web can mark the field.
- **The start check is a `RuntimeError`** (`StartPathsSharedError`, text `WORLD_PATHS_SHARED`), so the scheduled restart and auto-start, which catch `RuntimeError`, log it like every other refused start, and the start and restart routes answer 409 with `setting` and `world_id`. A restart checks before it stops the game, so a refused restart leaves it running.
- **A missing config of the primary itself made by hand** comes from the template, rewritten as `build_new_config` rewrites it (its paths moved from main's to its own); covered by a test.
- **No `MapSizeX`/`MapSizeZ` write** (decision 5 as the maintainer changed it); the Docker check confirms the game sizes the world from `worldWidth`/`worldLength`.

### Completion Notes List

- AC 1: Tasks 2 and 3; route tests for blank and mods and the Docker check.
- AC 2: Task 1 (`check_world_generation`, reused by Story 32.3) and Task 3 (route 422s; `copy` refuses either field in the request model).
- AC 3: keys the catalogue does not list are kept (apply and route tests; Docker: `mymod-option` kept).
- AC 4: Task 4; unit and route tests, and in Docker (restart and start refused with 409, a deleted config written from the primary's).
- AC 5: Task 5, the Docker check above: the game created the world with the play style and options and reported them.
- AC 6: `just check` green.
- Open, not in this story: a primary whose own `PlayStyle` names a play style the game does not offer (a mod's, since removed) still passes into a new world made without `play_style`, and would stop the game at creation (Story 32.1's note); checking it would refuse creations that work today, so it is left for the maintainer.

### Code Review (2026-12-18)

Reviewed read-only by Gemini Helium (thought level high): approve with fixes. Fixed in the `/review` commit:

- Medium: the test of a primary made by hand passed without checking the rewrite (the template's `/data/serverdata/Mods` is outside `tmp_path`); it now gives a template naming main's folder and checks `ModPaths` names the world's own.
- Medium: no test had a dropdown whose values are `"true"`/`"false"` (`snowAccum` in 1.22.7); tests now check it keeps its text, refuses a boolean, and stays text when a play style writes it.
- Low: `WORLD_OPTIONS_UNAVAILABLE`'s message no longer says "create the world", since Story 32.3's reset reuses it; a dropdown with an empty value list gets the "cannot check" message; `(False, False)` added to the bool test.
- Nit: the start and restart routes' docstrings name `409 WORLD_PATHS_SHARED`; this file's branch note and commit hashes say what changed with the rebase.

Not changed: `WorldGeneration` keeps its dict field (nothing mutates it); `StartPathsSharedError` repeats `WorldPathsSharedError`'s wording to avoid a circular import; the README keeps `true`/`false` as the form to use.

Decided by the maintainer (2026-12-18): a primary whose own `PlayStyle` the game does not offer still carries it into a world created without `play_style`; creation does not check it.

### File List

- `_bmad-output/implementation-artifacts/32-2-a-new-world-takes-a-play-style-and-world-options.md` (new)
- `_bmad-output/planning-artifacts/architecture/epic-32-making-and-remaking-worlds.md`
- `api/src/vintagestory_api/services/world_generation.py` (new)
- `api/src/vintagestory_api/services/world_create.py`
- `api/src/vintagestory_api/services/server.py`
- `api/src/vintagestory_api/routers/worlds.py`
- `api/src/vintagestory_api/routers/server.py`
- `api/src/vintagestory_api/models/errors.py`
- `api/tests/test_world_generation_check.py` (new)
- `api/tests/test_world_generation_apply.py` (new)
- `api/tests/test_world_start_config.py` (new)
- `api/tests/test_world_create.py`
- `README.md`
