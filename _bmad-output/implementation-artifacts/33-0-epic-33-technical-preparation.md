# Story 33.0: Epic 33 Technical Preparation

Status: ready-for-dev

<!-- Preparation story (Epic 33 ADR-1 decision 5, ADR-3 decision 7). Ships nothing a user sees: no application code changes. Findings are recorded here; ADRs and later stories' acceptance criteria are corrected where a finding changes them. Beads: VSS-i9jx (height), VSS-qr73 (Stratum), read only. Branch story/33-0-epic-33-technical-preparation, from plan/epic-33. -->

## Story

As **the team**,
I want **the game's height rules and Stratum's behaviour in our image found out first**,
so that **the stories build on facts**.

## Acceptance Criteria

1. **Given** game 1.22.7, **then** the story records which of top-level `MapSizeY` and `WorldConfig.MapSizeY` decides a new save's height, the heights the client offers, the bounds the server accepts, and what the server does with a height outside them (ADR-1 decisions 2 and 3).
2. **Given** a world reset with a new height, **then** the story records whether the new save takes it everywhere and whether anything kept in the world's folder holds the old height; **given** `MapSizeY` changed on a world whose save is kept, **then** it records what the game does (ADR-1 decision 5).
3. **Given** Stratum `v1.22.7-stratum.3` in the manager's image, **then** the story records: that `StratumServer` runs on the image's runtime as `vsmanager`; the prepared folder's size and whether `.vanilla-cache/` can go; that a start with `--stratum-skip-bootstrap` reaches no network; the console lines readiness and player tracking need, and whether Stratum prints them; the world option catalogue read from its patched mods; where `stratum*.json` are written for `--dataPath worlds/<id>`; and whether a save moves from vanilla to Stratum and back (ADR-3 decision 7).
4. Each surprise is raised with the maintainer, and the ADRs are updated where a finding changes a decision.

## Tasks / Subtasks

<!-- Research story: no application code, so no tests are added. Each task records its findings with evidence (commands, log lines, paths, sizes) under "Research findings" and is committed as docs(story-33.0/task-N). -->

- [ ] Task 1: The game's height rules (AC 1)
  - [ ] 1.1: Read the installed server's code for `MapSizeY` (top-level `ServerConfig.MapSizeY`, `WorldConfig.MapSizeY` in the config, the save's own value), decompiled in a throwaway `vss-33-0-*` container; nothing added to the repo.
  - [ ] 1.2: Read the client's offer: the macOS client's `assets/game/lang/en.json` (height strings) and its world customize screen in its assemblies (the heights it offers, and the warnings it shows).
  - [ ] 1.3: Start new worlds in a throwaway container from the `vss-33-0` image with: top-level only, `WorldConfig` only, both disagreeing; heights 448, a non-multiple of 32, very small and very large. Record the height each save takes (`World size = ...` log line, `/worldconfig`, the save) and what the server does outside its bounds.
  - [ ] 1.4: Record the answers for ADR-1 decisions 2 and 3; flag anything that differs.
- [ ] Task 2: A new height on a reset, and on a kept save (AC 2)
  - [ ] 2.1: Make a world at 256, play it far enough to write chunks and player data, stop it; reset it as `world_reset.py` does (save to `BackupSaves/`, `Cache/` emptied) with `MapSizeY` 448; start it. Record the new save's height everywhere it shows.
  - [ ] 2.2: List what a world's folder holds besides the save (`Playerdata/`, `ModConfig/`, `Logs/`, mod data folders, `Cache/`) and whether any of it records the height.
  - [ ] 2.3: Change `MapSizeY` on a world whose save is kept and start it: refused, ignored, new chunks only, or broken. Record the evidence.
  - [ ] 2.4: Record the answer for ADR-1 decision 5; if a reset cannot take a new height cleanly, stop and report (maintainer decision).
- [ ] Task 3: Stratum installs and starts in the image (AC 3, part 1)
  - [ ] 3.1: Download `stratum-1.22.7-stratum.3-linux-x64.zip`, check its sha256 against the release's digest.
  - [ ] 3.2: In a `vss-33-0` container as `vsmanager`, with no `DOTNET_ROOT`: unzip, `chmod +x`, run `StratumServer --stratum-prepare-only --stratum-no-banner`. Record the exit code, output, time, the files it writes (anything outside its folder?), and the prepared folder's size with and without `.vanilla-cache/`.
  - [ ] 3.3: Delete `.vanilla-cache/` and start with `--stratum-skip-bootstrap --stratum-no-banner --dataPath worlds/<id>` in a container with no network (`--network none`); record that it reaches readiness and that `--stratum-skip-bootstrap` makes no request. Also record what a start without it does with no network.
- [ ] Task 4: What the manager reads from Stratum (AC 3, part 2)
  - [ ] 4.1: List the console lines the manager parses (`services/players.py`, `entity_spawning.py`, `console_replies.py`, `player_access.py`) and check Stratum prints each: ready line, join/leave, "Handling Console Command", whitelist/ban and entity spawning replies.
  - [ ] 4.2: Read the world option catalogue with `services/world_options.py` from Stratum's prepared `Mods/` and compare with vanilla's (play styles, options, defaults).
  - [ ] 4.3: Record where `stratum.json`, `stratum-commands.json` and `stratum-performance.json` are written for `--dataPath worlds/<id>` (and what else Stratum writes), and so whether world creation and copying should carry them.
- [ ] Task 5: Saves between vanilla and Stratum (AC 3, part 3)
  - [ ] 5.1: Start a vanilla-made save on Stratum, then the same save (now written by Stratum) on vanilla again. Record the outcome (loads, warnings, errors, data lost).
- [ ] Task 6: Decisions, ADRs and validation (AC 4)
  - [ ] 6.1: Compare each finding with the maintainer's decisions (stop if one is contradicted or a later story is made infeasible) and the planner's decisions (sprint change proposal section 5, ADRs). Update `architecture/epic-33-world-height-and-stratum.md` and later stories' acceptance criteria in `epics.md` where a finding changes them; list each change here.
  - [ ] 6.2: Remove every container, image and volume this story made; `just check` green; Dev Agent Record and File List; move the story to review.

## Dev Notes

### What this story is and is not

Research only. Nothing in `api/` or `web/` changes; the outputs are the findings in this file, ADR changes in `architecture/epic-33-world-height-and-stratum.md`, and acceptance criteria corrected in `epics.md`. Commits: `docs(story-33.0/task-N)` for each task's findings, `chore(story-33.0)` for bookkeeping. Never `feat`/`fix`/`perf` (`cliff.toml` keeps `story-X.0` out of release notes anyway).

### Stop conditions (from the coordinator's brief)

- A finding that contradicts a maintainer decision (the scope; shipped recommendations with operator overrides in `/data`; conflicts shown with a warning; the reset question) or makes a later story (33.1 to 33.6) infeasible: record it here, commit, stop, report. No workaround.
- A finding that changes only a planner decision (sprint change proposal section 5; ADR decisions not marked maintainer): update the ADR, record what changed and why, and correct later stories' acceptance criteria in `epics.md`.

### Where things are

- World height: `templates/serverconfig-template.json:22` (`MapSizeY` 256) and `:164` (`WorldConfig.MapSizeY` null); `VS_CFG_MAP_SIZE_Y` (`services/config_init.py:83`); `apply_world_generation` (`services/world_generation.py`) never writes it.
- Reset: `services/world_reset.py` (`_take_save` moves the save and its companions into `BackupSaves/`, `_empty_cache` empties `Cache/`, `_forget_state` removes `entity_spawning.json`).
- Start: `services/server.py` (`dotnet <server_dir>/VintagestoryServer.dll --dataPath <world relative to /data>`, cwd `/data`); stdout lines go to `PlayerTracker.observe`, `ConsoleReplies.observe`, `EntitySpawning.observe` (`_read_stream`).
- Console parsers: `services/players.py` (`[Server Event] ... joins.`, `Player ... left.`, `... joined again, killing previous client.`), `services/entity_spawning.py` (`[Server Event] Dedicated Server now running `, entity spawning replies), `services/console_replies.py` (`[Server Notification] Handling Console Command <cmd>`), `services/player_access.py` (whitelist and ban replies).
- World options: `services/world_options.py` (byte search for the `WorldConfig` property in `<server_dir>/Mods/*.dll`, labels from `assets/game/lang/en.json`).
- Image: `Dockerfile` (final stage `mcr.microsoft.com/dotnet/runtime:10.0.14-resolute-amd64`, user `vsmanager`, `/data` volume).
- Stratum: https://github.com/StratumServer/Stratum, release `v1.22.7-stratum.3`, asset `stratum-1.22.7-stratum.3-linux-x64.zip` (sha256 `32dcfac5...` per the planning facts).

### Docker rules

Throwaway containers and images named `vss-33-0*`, a data folder in the scratchpad, host ports that do not clash (19080 API, 42430 game). The maintainer's `data/` may be read and copied, never mounted read-write or changed. Remove everything this story makes; never touch others' containers or images.

### Previous story intelligence

- Story 32.1 decompiled the game with `ilspycmd` in a throwaway `mcr.microsoft.com/dotnet/sdk:10.0` container and ran the game in a throwaway runtime container with the installed game mounted read-only; the same approach works here. It found that `WorldConfiguration` is read only when a save is created, and that `worldWidth`/`worldLength` override `MapSizeX`/`MapSizeZ` (32-1 research finding 3).
- Story 32.3 (reset) moves the save into `BackupSaves/` and empties `Cache/`; the world keeps its mods, mod settings, config, whitelist, bans, roles, logs and player history.

### References

- `_bmad-output/planning-artifacts/architecture/epic-33-world-height-and-stratum.md` (Facts, ADR-1 decision 5, ADR-3 decision 7)
- `_bmad-output/planning-artifacts/sprint-change-proposal-2026-12-20-epic-33.md` (section 5)
- `_bmad-output/planning-artifacts/epics.md` (Epic 33); `prd.md` FR425 to FR434
- `_bmad-output/implementation-artifacts/32-1-the-api-reads-the-games-world-options.md` (research findings)
- `agentdocs/vs-server-troubleshooting.md`
- `project-context.md`

## Research findings

<!-- Filled in by Tasks 1 to 5. -->

## Dev Agent Record

### Agent Model Used

### Debug Log References

### Completion Notes List

### File List
