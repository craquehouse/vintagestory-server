# Story 33.1: The API Sets a World's Height

Status: review

<!-- Implements Epic 33 ADR-1 (decisions 2 to 5 updated by Story 33.0; decision 5's reset question by the maintainer, 2026-12-20, answered by Story 33.0: a reset takes a new height cleanly). FR425, FR426. Branch story/33-1-the-api-sets-a-worlds-height, from story/33-0-epic-33-technical-preparation (79a9655a). API only; Story 33.3 adds the web (height field, warnings, recommendations). Story 33.2 (recommendations) and Story 33.4 (Stratum) are separate. -->

## Story

As an **administrator**,
I want **to set a world's height when I create or reset it**,
so that **worldgen mods built for taller worlds get the room they need**.

## Acceptance Criteria

1. **Given** `POST /worlds` with `blank` or `mods` and `map_size_y`, **then** the new world's config has it where ADR-1 decision 2 says; left out, the primary's height is kept; `copy` with it answers 422 (FR425).
2. **Given** `POST /worlds/{id}/reset` with `map_size_y`, **then** the config has it in both `MapSizeY` keys through the config history, and the new save takes it (Story 33.0 found that a reset takes a new height cleanly; ADR-1 decisions 5 and 6).
3. **Given** a height that is not a multiple of 32 or is outside 32 to 16384 (the bounds Story 33.0 found), **then** 422 `WORLD_OPTION_INVALID` naming `map_size_y` (FR426).
4. **Given** `GET /world-options`, with or without `?world`, **then** it answers that world's current height from its config, a missing `WorldConfig.MapSizeY` read as null (ADR-1 decision 4).
5. **Given** a world created with height 448, **then** the game starts it and reports a world height of 448 (Docker check, recorded in the story).
6. `just check` green.

## Tasks / Subtasks

- [x] Task 1: The height is checked and written with the play style and options + tests (AC 2, 3)
  - [x] `services/world_generation.py`: `MAP_SIZE_Y_MIN = 32`, `MAP_SIZE_Y_MAX = 16384`, `MAP_SIZE_Y_STEP = 32` (Story 33.0's bounds, ADR-1 decision 3). `WorldGeneration` gains `map_size_y: int | None = None`. `check_world_generation(catalogue, play_style, world_options, map_size_y=None)` checks the height first: not a multiple of 32, or outside 32 to 16384, raises `WorldOptionInvalidError("map_size_y", ...)` whose message names the height and the rule. With only a height (no play style, no options), it answers a `WorldGeneration` without asking the catalogue, so an unavailable catalogue does not refuse it (the height is not a world option: no game is needed). With neither of the three, None as before.
  - [x] `resolve_world_generation(settings, play_style, world_options, map_size_y=None)`: the catalogue is read only when a play style or options are given; a height alone reads nothing.
  - [x] `apply_world_generation`: a height sets the top-level `MapSizeY` and `WorldConfig.MapSizeY` to the same value (ADR-1 decision 2); left out, neither key is touched. `WorldConfiguration` is not created by a height alone.
  - [x] Tests (`test_world_generation_check.py`, `test_world_generation_apply.py`): 32, 448, 16384 accepted; 0, -32, 16, 300, 1000, 16416, 20000 refused naming `map_size_y`; a height alone with an unavailable catalogue; height with a play style and options; resolve reads no catalogue for a height alone (no game installed); both keys written over different old values (including a non-null `WorldConfig.MapSizeY` that would otherwise win), a missing `WorldConfig` made, other keys untouched; no height touches neither key.
- [x] Task 2: `POST /worlds` takes `map_size_y` + tests (AC 1, 3)
  - [x] `WorldCreateRequest.map_size_y: StrictInt | None` (blank, mods), described with its bounds; `copy` refuses it as it refuses the other generation fields ("A full copy keeps the source's play style, world options and height"). The route passes it to `resolve_world_generation`; `build_new_config` already applies the `WorldGeneration`. Route docstring names the height and its refusal.
  - [x] Tests (`test_world_create.py`): `blank` and `mods` with 448 write both keys (the primary had 256 and null); left out, the primary's `MapSizeY` and `WorldConfig.MapSizeY` are kept as they are; a height with no game installed succeeds; a height with a play style and options; 300, 16 and 16416 answer 422 `WORLD_OPTION_INVALID` with `field: "map_size_y"` and no world added; `copy` with a height answers 422; a height that is not an integer (`"448"`, `448.5`, `true`) answers 422.
- [x] Task 3: `POST /worlds/{id}/reset` takes `map_size_y` through the config history + tests (AC 2, 3)
  - [x] `WorldResetRequest.map_size_y: StrictInt | None`; the route passes it to `resolve_world_generation`; `_config_change` already applies the `WorldGeneration` and saves through `ConfigFilesService.save_file`, so the replaced text is a revision in the world's config history (ADR-1 decision 6). The reset log line gains `map_size_y`. Route docstring names the height.
  - [x] Tests (`test_worlds_reset_router.py`): a reset with 448 writes both keys, the old text is a config history revision, and the save is moved (the next start makes a new save, which takes the height: Story 33.0, and Task 5); a height alone needs no game installed; the same height the config has already is no change (no revision); invalid heights answer 422 naming `map_size_y` and change nothing (the save stays).
- [x] Task 4: `GET /world-options` answers each world's current height + tests (AC 4)
  - [x] `WorldValues.map_size_y: int | None`: the height the world's next new save takes, as the game decides it (Story 33.0): `WorldConfig.MapSizeY` when it is an integer, otherwise the top-level `MapSizeY` when that is an integer, otherwise null. A missing `WorldConfig.MapSizeY` (Stratum drops null keys, ADR-3 decision 10) reads as null and so falls back to the top-level key; a missing or unreadable config gives null. Answered for `primary` and, with `?world`, for `world`. Route and model docstrings say so.
  - [x] Web: `WorldValues` in `web/src/api/types.ts` gains `mapSizeY: number | null` (the API's shape; the client camelCases it), with the test fixtures that build a `WorldValues` updated; `web/src/api/worlds.test.ts` checks that `map_size_y` arrives as `mapSizeY`. No UI change (Story 33.3).
  - [x] Tests (`test_world_options_router.py`): the primary's height (top-level 256, `WorldConfig.MapSizeY` null: 256); `WorldConfig.MapSizeY` 448 over top-level 256: 448; `WorldConfig.MapSizeY` missing (Stratum's shape): the top-level value; a non-integer (`"448"`, `true`) read as missing; a missing config: null; `?world` answers that world's own height.
- [x] Task 5: Docker check: a world created 448 high starts 448 high (AC 5)
  - [x] Build this branch's image as `vss-33-1`, run it as `vss-33-1-check` on a scratch data folder, host ports 19181 (API) and 42431 (game); install the game (1.22.7) through the API; create a `blank` world with `map_size_y` 448; activate it and start it; record the log lines showing the height (`World size = 1024000 448 1024000`, `Loading 7x7x14 spawn chunks`) and the world's config keys. Record the commands. Remove the container, image and scratch data afterwards; touch nothing else.
- [x] Task 6: Validation (AC 6)
  - [x] `just check` green; record the counts; complete the Dev Agent Record and File List; move the story to review.

## Dev Notes

### The game's rules (Story 33.0's research, game 1.22.7)

- The height is `MapSizeY`, both a top-level `serverconfig.json` key and a `WorldConfig` key. At every start a non-null `WorldConfig.MapSizeY` replaces the top-level value (`ServerConfig.ApplyStartServerArgs`) and is written back to it; the top-level value decides only when `WorldConfig.MapSizeY` is null. So a create or reset writes **both**, or an old non-null `WorldConfig.MapSizeY` would win (ADR-1 decision 2).
- A new save takes `Math.Min(MapSizeY, 16384)` and keeps it for good; a kept save ignores a changed `MapSizeY` silently. A reset starts a new save, so a reset takes a new height cleanly (Story 33.0 Task 2).
- The server checks nothing but the cap: 300 and 1000 break worldgen, 0 breaks startup, 20000 becomes 16384 silently. So the API refuses anything that is not a multiple of 32 in 32 to 16384 (ADR-1 decision 3); every height in that range is accepted, including the ones the client warns about (448) or never offers (32 to 96, above 2048). Warnings are Story 33.3's.
- Stratum rewrites `serverconfig.json` without null keys, so readers treat a missing `WorldConfig.MapSizeY` as null (ADR-1 decision 4, ADR-3 decision 10).
- Story 33.0 recorded the log lines for a 448 world: `World size = 1024000 448 1024000`, `Loading 7x7x14 spawn chunks...` (14 chunks of 32 per column).

### Design

- The height rides on `WorldGeneration`, Story 32.2's checked choice, because create and reset already pass that object to `build_new_config` and `_config_change`, which already write it through the config history. Nothing new is needed in `world_create.py` or `world_reset.py` beyond a log field.
- A height alone needs no game installed: `resolve_world_generation` reads the catalogue only for a play style or options (Story 32.2 kept "a world needs no game to be created").
- The refusal reuses `WorldOptionInvalidError` with `field = "map_size_y"`, which the router already answers as 422 `WORLD_OPTION_INVALID` with `field` (ADR-1 decision 3: "as for options"). A value that is not an integer is a pydantic 422 (`StrictInt`), as `play_style: 3` is today.
- `GET /world-options` answers one `map_size_y` per world: the height its next new save takes, as the game decides it (both keys read). The config may disagree with a kept save if someone edited it by hand; reading the save is not worth it for a prefill (Story 33.0 Task 2 point 4).

### Where things are

- `routers/worlds.py`: `WorldCreateRequest`, `WorldResetRequest`, `post_world`, `post_world_reset`, `_translate` (`WorldOptionInvalidError` → 422 with `field`).
- `services/world_generation.py`: `WorldGeneration`, `check_world_generation`, `resolve_world_generation`, `apply_world_generation`.
- `services/world_create.py`: `build_new_config` (applies the generation to the primary's config copy).
- `services/world_reset.py`: `_config_change` (applies it; no change, no revision), `_write_config` (through `ConfigFilesService.save_file`), the `world_reset` log line.
- `services/world_options.py`: `WorldValues`, `world_values`, `primary_world_values`; `routers/world_options.py`.
- Tests: `test_world_generation_check.py`, `test_world_generation_apply.py`, `test_world_create.py` (`TestPlayStyleAndWorldOptions`), `test_worlds_reset_router.py`, `test_world_options_router.py`; helpers in `world_options_helpers.py`.
- Web: `web/src/api/types.ts` (`WorldValues`), `web/src/api/worlds.test.ts`, fixtures in `web/src/features/game-server/*.test.ts(x)`.

### Guardrails

- Tests in the same commit as each task; no suppressions; no new dependency; `just` for every command.
- No web UI; only the API type mirror and its fixtures.
- Docker on throwaway `vss-33-1*` containers and images, ports 19181 and 42431, scratch data; never `just docker restart`; the maintainer's `data/` is read only, never mounted read-write.
- Commit types: `docs(story-33.1)` for the story file; `refactor(story-33.1/task-1)` (nothing reaches the service before the routes); `feat(story-33.1/task-2|3|4)` with subjects for users (they become release notes); `test(story-33.1/task-5)`; `chore(story-33.1/task-6)`.

### Previous story intelligence

- Story 32.2 built `WorldGeneration` and its checks; Story 32.3 built the reset's config path (`_config_change` compares with sorted keys, so the same height is no change); Story 32.5 added `?world` to `GET /world-options`.
- Story 33.0 found the bounds and both-keys rule above, and ran the game in throwaway containers from an image built from the worktree; its commands are a model for Task 5.

### References

- `_bmad-output/planning-artifacts/architecture/epic-33-world-height-and-stratum.md` (Facts "World height", ADR-1)
- `_bmad-output/planning-artifacts/epics.md` (Epic 33, Story 33.1)
- `_bmad-output/planning-artifacts/prd.md` (FR425, FR426)
- `_bmad-output/implementation-artifacts/33-0-epic-33-technical-preparation.md` (Tasks 1 and 2)
- `_bmad-output/implementation-artifacts/32-2-a-new-world-takes-a-play-style-and-world-options.md`, `32-3-the-api-resets-a-world.md`
- `project-context.md`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (`claude-opus-5-5`), as the implementation worker delegated by the Epic 33 coordinator.

### Debug Log References

#### Docker check (Task 5, AC 5), 2026-12-20, about 11:20 to 11:36 AM ET

Image built from this branch at `fba01a3b` (Tasks 1 to 4); a throwaway container on a scratch data folder in the session scratchpad; nothing of the maintainer's touched (`data/` neither read nor mounted). The game's log times below are UTC (16:33 UTC = 11:33 AM ET).

```bash
docker build -t vss-33-1 .
mkdir -p "$S/vss-33-1-data" && chmod 777 "$S/vss-33-1-data"     # $S: the session scratchpad
docker run -d --name vss-33-1-check -p 19181:8080 -p 42431:42420/tcp -p 42431:42420/udp \
  -v "$S/vss-33-1-data:/data" -e VS_API_KEY_ADMIN=<scratch key> -e VS_DEBUG=true -e VS_DATA_DIR=/data vss-33-1
B=http://localhost:19181/api/v1alpha1; H="X-API-Key: <scratch key>"
curl -X POST -H "$H" -d '{"version":"1.22.7"}' $B/server/install          # polled GET /server/install/status to "installed"
curl -X POST -H "$H" -d '{"name":"Tall","start_from":"blank","seed":"33101","map_size_y":300}' $B/worlds
curl -X POST -H "$H" -d '{"name":"Tall","start_from":"blank","seed":"33101","map_size_y":448}' $B/worlds
curl -H "$H" "$B/world-options?world=tall"
curl -X POST -H "$H" $B/worlds/tall/activate
curl -X POST -H "$H" $B/server/start
curl -X POST -H "$H" -d '{"command":"/info mapsize"}' $B/console/command
# Extra: the reset path
curl -X POST -H "$H" $B/server/stop
curl -X POST -H "$H" -d '{"confirm":"tall","map_size_y":512}' $B/worlds/tall/reset
curl -X POST -H "$H" $B/server/start
curl -X POST -H "$H" $B/server/stop
docker rm -f vss-33-1-check && docker rmi vss-33-1 && rm -rf "$S/vss-33-1-data"
```

(`Content-Type: application/json` on each POST with a body.) Seen:

- `map_size_y: 300` answered 422 `{"code":"WORLD_OPTION_INVALID","message":"World height 300 is not allowed; it is a multiple of 32 from 32 to 16384","field":"map_size_y"}`, and no world was added.
- `map_size_y: 448` made world `tall` (state `ready`); its `serverconfig.json` had `MapSizeY` 448 and `WorldConfig.MapSizeY` 448, seed `33101`. `GET /world-options?world=tall` answered `world.map_size_y` 448 (`primary.map_size_y` null: `main` had never started, so it had no config yet).
- Started (`worlds/tall/Logs/server-main.log`):

  ```text
  20.12.2026 16:33:46 [Notification] Create new save game data. Playstyle: surviveandbuild
  20.12.2026 16:33:46 [Notification] World size = 1024000 448 1024000
  20.12.2026 16:34:07 [Event] Loading 7x7x14 spawn chunks...
  20.12.2026 16:34:21 [Event] Dedicated Server now running on Port 42420 and all ips!
  20.12.2026 16:34:32 [Notification] Handling Console Command /info mapsize
  20.12.2026 16:34:32 [Notification] 1024000x448x1024000
  ```

  14 chunks of 32 per column is 448, as Story 33.0 recorded for its 448 runs. Both keys still said 448 after the start.
- Extra (AC 2): the stopped world reset with `map_size_y: 512` moved the save to `BackupSaves/default-before-reset-20261220T163445Z.vcdbs`, recorded a config history revision (`config-history/serverconfig.json/20261220T163445049883Z.json`), and the next start made a new save 512 high:

  ```text
  20.12.2026 16:34:47 [Notification] Create new save game data. Playstyle: surviveandbuild
  20.12.2026 16:34:47 [Notification] World size = 1024000 512 1024000
  20.12.2026 16:35:07 [Event] Loading 7x7x16 spawn chunks...
  20.12.2026 16:35:20 [Event] Dedicated Server now running on Port 42420 and all ips!
  ```

- Clean-up: container `vss-33-1-check` and image `vss-33-1` removed, the scratch data folder deleted. No volume was created (a bind mount only). No other container or image was touched; `just docker restart` was not used.

### Completion Notes List

- AC 1 (Task 2): `WorldCreateRequest.map_size_y` (`StrictInt | None`) goes through `resolve_world_generation` into the `WorldGeneration` that `build_new_config` already applies, so a `blank` or `mods` world gets the height in the top-level `MapSizeY` and `WorldConfig.MapSizeY`; left out, both keys are the primary's as they were; `copy` with it answers 422 (pydantic, as `copy` with a play style does). Tests: `test_world_create.py::TestHeight`.
- AC 2 (Task 3): `WorldResetRequest.map_size_y` rides the same `WorldGeneration` into `_config_change`, saved through `ConfigFilesService.save_file`, so the replaced text is a config history revision; the reset log line carries `map_size_y`. Tests: `test_worlds_reset_router.py::TestHeight` (both keys, the revision holding the old text, the save moved, the same height as no change, Stratum's missing key). The Docker check also reset a world to 512 and saw the new save 512 high.
- AC 3 (Task 1): `check_map_size_y` refuses anything but a multiple of 32 from 32 to 16384 with `WorldOptionInvalidError("map_size_y", ...)`, which the router already answers as 422 `WORLD_OPTION_INVALID` with `field`. The height is checked before the catalogue, and a height alone needs no game installed (it is not a world option). A value that is not an integer (`"448"`, `448.5`, `true`) is a pydantic 422, like `play_style: 3`. Tests: `test_world_generation_check.py::TestHeight`, and the create and reset route tests.
- AC 4 (Task 4): `WorldValues.map_size_y` is the height the world's next new save takes: `WorldConfig.MapSizeY` when it is an integer, otherwise the top-level `MapSizeY` when that is one, otherwise null; a missing `WorldConfig.MapSizeY` (Stratum) reads as null and so falls back to the top-level key. Answered for `primary` and `world`. Web: `WorldValues.mapSizeY` added to `web/src/api/types.ts` (a type mirror only, no UI) with its fixtures, and `worlds.test.ts` checks that `map_size_y` arrives as `mapSizeY`. Tests: `test_world_options_router.py::TestHeight`.
- AC 5 (Task 5): Docker check passed: `World size = 1024000 448 1024000`, `Loading 7x7x14 spawn chunks...`, `/info mapsize` → `1024000x448x1024000` (see Debug Log References).
- AC 6 (Task 6): `just check` green: API 5552 passed; web 193 files, 4965 tests passed; ruff, Prettier, pyright and tsc clean; ShellCheck and actionlint clean. The first run failed two web tests in `src/hooks/use-worlds.test.tsx`: Task 4 had added `mapSizeY` to the shared fixture but not to `rawWorldOptions` (its snake_case twin), which my targeted web run had not covered; fixed in `df139eef`. `just semgrep` was not run (not part of `just check`).
- No deviation from ADR-1. One planner-level choice recorded: `GET /world-options` answers a single `map_size_y` per world (the effective height the game would use), not the two keys separately, since that is what a prefill needs and ADR-1 decision 4 asks for "the current height".
- No suppressions were added.

#### Review fixes (2026-12-20)

An independent review found one medium and three low issues; all four are fixed:

1. (Medium) `test_world_create.py::TestHeight::test_a_null_height_is_left_out` gave `main` no height, so it would pass even if `map_size_y: null` cleared the primary's. It now sets the primary to 320 / `WorldConfig` 384 and checks that the new world keeps both. (`2e9be272`)
2. (Low) `check_map_size_y` took `448.0` from a direct caller and refused `True` only by accident. It now refuses anything but an `int`, and a `bool`, with `WorldOptionInvalidError("map_size_y", ...)`, as `_integer` in `world_options.py` does, since Story 33.2's loader will call it on JSON values. Tests: `test_world_generation_check.py::TestHeight::test_a_height_that_is_not_an_integer_is_refused_naming_it`. (`dff414c4`)
3. (Low) With a play style or options, `resolve_world_generation` read the catalogue (parsing the assemblies) before checking the height. It now checks the height first in every case. Test: `test_resolve_refuses_a_bad_height_before_reading_the_game`, which fails without the fix. (`8b880aad`)
4. (Low) `test_with_a_play_style_and_options` now checks the top-level `MapSizeY` too, and the reset's `test_a_height_that_is_not_an_integer_is_422` also covers `448.5` and `true`. (`2e9be272`)

`just check` green after the fixes: API 5562 passed; web 193 files, 4965 tests passed; ruff, Prettier, pyright and tsc clean; script tests, ShellCheck and actionlint clean.

### File List

- `_bmad-output/implementation-artifacts/33-1-the-api-sets-a-worlds-height.md` (created)
- `api/src/vintagestory_api/services/world_generation.py` (modified: height bounds, `check_map_size_y`, `WorldGeneration.map_size_y`, both keys written)
- `api/src/vintagestory_api/routers/worlds.py` (modified: `map_size_y` on create and reset requests)
- `api/src/vintagestory_api/services/world_reset.py` (modified: log field, docstring)
- `api/src/vintagestory_api/services/world_options.py` (modified: `WorldValues.map_size_y`, `map_size_y()`)
- `api/src/vintagestory_api/routers/world_options.py` (modified: docstrings)
- `api/tests/test_world_generation_check.py` (modified)
- `api/tests/test_world_generation_apply.py` (modified)
- `api/tests/test_world_create.py` (modified)
- `api/tests/test_worlds_reset_router.py` (modified)
- `api/tests/test_world_options_router.py` (modified)
- `web/src/api/types.ts` (modified: `WorldValues.mapSizeY`)
- `web/src/api/worlds.test.ts` (modified)
- `web/src/features/game-server/ResetWorldDialog.test.tsx` (modified: fixture)
- `web/src/features/game-server/world-generation.test.ts` (modified: fixture)
- `web/tests/world-options.ts` (modified: fixtures)
