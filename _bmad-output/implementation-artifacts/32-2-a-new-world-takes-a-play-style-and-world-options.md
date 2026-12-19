# Story 32.2: A New World Takes a Play Style and World Options

Status: in-progress

<!-- Implements Epic 32 ADR-2 (decisions 4 and 5 as the maintainer changed them on 2026-12-18, after Story 32.1's research). FR416, FR417, FR418. Bead: VSS-ic59 (closes with Stories 32.1, 32.2 and 32.5). Branch story/32-2-a-new-world-takes-a-play-style-and-world-options, stacked on story/32-1-the-api-reads-the-games-world-options (PR #307, not merged yet); the PR targets main after #307. API only. -->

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
- [ ] Task 4: A start writes a hand-made world's config and refuses another world's folders + tests (AC 4)
  - [ ] `world_create.prepare_start_config(settings, config_init)`: when the active world's `serverconfig.json` is missing, `main` (or no registry) gets the template as today; another world gets `build_new_config` (the primary's, its own name, no seed, paths rewritten). Then, with a registry, the config is checked for another world's folder (`find_shared_path`).
  - [ ] `ServerService._start_server_locked` calls it in place of the bare `ConfigInitService` call; `restart_server` checks the paths before it stops the game, so a refused restart leaves the game running. The refusal is `StartPathsSharedError`, a `RuntimeError` whose text is `WORLD_PATHS_SHARED`, so the scheduled restart and auto-start, which catch `RuntimeError`, log it as any other refused start.
  - [ ] `POST /server/start` and `/server/restart` answer 409 `WORLD_PATHS_SHARED` with `setting` and `world_id`.
  - [ ] Tests: a hand-made world's first start writes the primary-based config without main's `Mods` folder; main still gets the template; a config naming another world's folder refuses start (no process spawned) and restart (not stopped); route answers.
  - [ ] README: the start check, beside the activation check.
- [ ] Task 5: Docker check: a world created with options starts and reports them (AC 5)
  - [ ] Build this branch's image as `vss-322-*`, run it on a scratch data folder with a copy of the installed game 1.22.7, create a world with a play style and options, activate and start it, and ask `/worldconfig` for the chosen options; record what was run and seen below. Remove only the containers and images made for it.
- [ ] Task 6: Validation (AC 6)
  - [ ] `just check` green; record the counts; move the story to review.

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

### Implementation decisions

### Completion Notes List

### File List

- `_bmad-output/implementation-artifacts/32-2-a-new-world-takes-a-play-style-and-world-options.md` (new)
- `_bmad-output/planning-artifacts/architecture/epic-32-making-and-remaking-worlds.md`
