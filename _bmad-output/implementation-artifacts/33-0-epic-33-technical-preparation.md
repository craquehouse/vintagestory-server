# Story 33.0: Epic 33 Technical Preparation

Status: review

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

- [x] Task 1: The game's height rules (AC 1)
  - [x] 1.1: Read the installed server's code for `MapSizeY` (top-level `ServerConfig.MapSizeY`, `WorldConfig.MapSizeY` in the config, the save's own value), decompiled in a throwaway `vss-33-0-*` container; nothing added to the repo.
  - [x] 1.2: Read the client's offer: the macOS client's `assets/game/lang/en.json` (height strings) and its world customize screen in its assemblies (the heights it offers, and the warnings it shows).
  - [x] 1.3: Start new worlds in a throwaway container from the `vss-33-0` image with: top-level only, `WorldConfig` only, both disagreeing; heights 448, a non-multiple of 32, very small and very large. Record the height each save takes (`World size = ...` log line, `/worldconfig`, the save) and what the server does outside its bounds.
  - [x] 1.4: Record the answers for ADR-1 decisions 2 and 3; flag anything that differs.
- [x] Task 2: A new height on a reset, and on a kept save (AC 2)
  - [x] 2.1: Make a world at 256, play it far enough to write chunks and player data, stop it; reset it as `world_reset.py` does (save to `BackupSaves/`, `Cache/` emptied) with `MapSizeY` 448; start it. Record the new save's height everywhere it shows.
  - [x] 2.2: List what a world's folder holds besides the save (`Playerdata/`, `ModConfig/`, `Logs/`, mod data folders, `Cache/`) and whether any of it records the height.
  - [x] 2.3: Change `MapSizeY` on a world whose save is kept and start it: refused, ignored, new chunks only, or broken. Record the evidence.
  - [x] 2.4: Record the answer for ADR-1 decision 5; if a reset cannot take a new height cleanly, stop and report (maintainer decision).
- [x] Task 3: Stratum installs and starts in the image (AC 3, part 1)
  - [x] 3.1: Download `stratum-1.22.7-stratum.3-linux-x64.zip`, check its sha256 against the release's digest.
  - [x] 3.2: In a `vss-33-0` container as `vsmanager`, with no `DOTNET_ROOT`: unzip, `chmod +x`, run `StratumServer --stratum-prepare-only --stratum-no-banner`. Record the exit code, output, time, the files it writes (anything outside its folder?), and the prepared folder's size with and without `.vanilla-cache/`.
  - [x] 3.3: Delete `.vanilla-cache/` and start with `--stratum-skip-bootstrap --stratum-no-banner --dataPath worlds/<id>` in a container with no network (`--network none`); record that it reaches readiness and that `--stratum-skip-bootstrap` makes no request. Also record what a start without it does with no network.
- [x] Task 4: What the manager reads from Stratum (AC 3, part 2)
  - [x] 4.1: List the console lines the manager parses (`services/players.py`, `entity_spawning.py`, `console_replies.py`, `player_access.py`) and check Stratum prints each: ready line, join/leave, "Handling Console Command", whitelist/ban and entity spawning replies.
  - [x] 4.2: Read the world option catalogue with `services/world_options.py` from Stratum's prepared `Mods/` and compare with vanilla's (play styles, options, defaults).
  - [x] 4.3: Record where `stratum.json`, `stratum-commands.json` and `stratum-performance.json` are written for `--dataPath worlds/<id>` (and what else Stratum writes), and so whether world creation and copying should carry them.
- [x] Task 5: Saves between vanilla and Stratum (AC 3, part 3)
  - [x] 5.1: Start a vanilla-made save on Stratum, then the same save (now written by Stratum) on vanilla again. Record the outcome (loads, warnings, errors, data lost).
- [x] Task 6: Decisions, ADRs and validation (AC 4)
  - [x] 6.1: Compare each finding with the maintainer's decisions (stop if one is contradicted or a later story is made infeasible) and the planner's decisions (sprint change proposal section 5, ADRs). Update `architecture/epic-33-world-height-and-stratum.md` and later stories' acceptance criteria in `epics.md` where a finding changes them; list each change here.
  - [x] 6.2: Remove every container, image and volume this story made; `just check` green; Dev Agent Record and File List; move the story to review.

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

How it was found (2026-12-20, about 10:40 to 11:00 AM ET): the game's code decompiled with `ilspycmd` in a throwaway `mcr.microsoft.com/dotnet/sdk:10.0` container (`vss-33-0-decompile`, run with `--rm`), from copies of the installed server's `VintagestoryLib.dll`, `VintagestoryAPI.dll`, `Mods/VSSurvivalMod.dll`, `Mods/VSEssentials.dll` and the macOS client's `Vintagestory.dll` (the client's `VintagestoryLib.dll` is byte-identical to the server's: sha1 `828c0f68...`, so its client screens are 1.22.7's); the game run in throwaway containers from the `vss-33-0` image (built from this worktree, the manager's own runtime image), as user `vsmanager`, with `--network none`, the installed server mounted read-only at `/data/server`, the data folder in the session scratchpad, started as the manager starts it (`dotnet /data/server/VintagestoryServer.dll --dataPath worlds/<id>`, cwd `/data`) by a small driver script that waits for the ready line, sends console commands and `/stop`. Each world's `serverconfig.json` is the repo's `templates/serverconfig-template.json` with seed `33012` and the `MapSizeY` keys set. Nothing was added to the repo; the maintainer's `data/` was only read. Code references are to the decompiled sources; log lines are from those runs (times in the logs are UTC).

### Task 1: the game's height rules (AC 1)

**1. Which key decides a new save's height: `WorldConfig.MapSizeY` when it is not null, otherwise top-level `MapSizeY`.**

- A new save takes `SaveGame.MapSizeY = Math.Min(config.MapSizeY, 16384)` from the top-level `ServerConfig.MapSizeY` (`SaveGame.CreateNew`, `SaveGame.cs:234`).
- But the dedicated server first calls `ServerConfig.ApplyStartServerArgs(Config.WorldConfig)` on every start (`ServerSystemLoadConfig.OnBeginConfiguration`, `server.Standalone`), which does `if (serverargs.MapSizeY.HasValue) MapSizeY = serverargs.MapSizeY.Value` (`ServerConfig.cs:578`). So a non-null `WorldConfig.MapSizeY` replaces the top-level value in memory, and the game writes it back to the top-level key when it saves the config.
- Runs (`World size = X Y Z` log line, `/info mapsize`, the config after the run):

  | World | top-level | `WorldConfig` | Save's height | Config after the run (top / WC) |
  |---|---|---|---|---|
  | h1 | 448 | null | 448 (`Loading 7x7x14 spawn chunks`) | 448 / null |
  | h2 | 256 | 448 | **448** | 448 / 448 |
  | h3 | 448 | 256 | **256** (`7x7x8`) | 256 / 256 |

- The height is fixed in the save: a started save's map is sized from `SaveGameData.MapSizeY` (`ServerMain.cs:1418`, `WorldMap.Init`), never from the config again (Task 2). The save's chunk table shows it: h1 holds 3150 chunks in 225 columns (14 per column, 448 / 32), h3 1800 in 225 (8 per column).
- `MapSizeY` is not a world option and is not in `WorldConfiguration`: the client's world customize screen keeps it apart (`wcu.MapsizeY`) and passes it as `StartServerArgs.MapSizeY`, which is `WorldConfig.MapSizeY` in a dedicated server's config.

**2. The heights the client offers** (`GuiScreenWorldCustomize.updateWorldHeightSlider`, `GuiScreenSingleplayerNewWorld.OnCreate`, macOS client 1.22.7):

- **Which play styles count as creative:** the client tests the play style's code only. `wcu.CurrentPlayStyle.Code == "creativebuilding"` (Creative Building) takes the creative rules; every other code takes the survival rules (`if (... == "creativebuilding") { ... } else { ... }` in `OnCreate`, `if (... != "creativebuilding")` in `updateWorldHeightSlider`). In 1.22.7 that is `surviveandbuild`, `exploration`, `wildernesssurvival` and `homosapiens` (Story 32.1's play style list), and any play style a mod adds. Below, "survival" means every play style but `creativebuilding`.
- A slider, step 64, default 256 (`WorldConfig.MapsizeY = 256`): **128 to 512** for every play style but Creative Building, **128 to 2048** for Creative Building (`SetValues(wcu.MapsizeY, 128, 512, 64, ...)` and `SetValues(wcu.MapsizeY, 128, 2048, 64, ...)`). So **128 is the least the client offers, for every play style**: the client never makes a world 32 to 96 high, and has no warning for those heights under Creative Building (the survival small-height warning covers them only because they are below 256). Disabled for an existing world (`!wcu.IsNewWorld`).
- The slider's tooltip adds "Slow chunk loading at this height" (`createworld-worldheight-warning`) above 384 (survival) or above 1024 (creative).
- On Create, a confirmation is asked only when: survival and height **above 384** (`createworld-surviveandbuild-warning-largeworldheight`: "The recommended world height for survival is 256 blocks, you've selected {0}. This will slow down certain parts of the game. Also World generation is not well adapted to large heights yet. Continue?"), survival and height **below 256** (`...-smallworldheight`: "...You might not get the full survival experience at that height. Continue?"), or creative and height **above 1024** (`createworld-creativebuilding-warning-largeworldheight`: "The recommended world height for creative building is 128-1024 blocks..."). **320 and 384 are not warned about.** Terra Prety's 448 gets the survival large-height confirmation.

**3. The bounds the server accepts: any integer, capped silently at 16384. It checks nothing else.** No lower bound and no multiple-of-32 check exist in the server: `CreateNew` only takes `Math.Min(..., 16384)`, and `ServerWorldMap.Init` divides by 32 with truncation (`chunkMapSizeY = sizey / 32`).

**4. What the server does outside them** (runs h4 to h10; none is refused: h4 to h8 and h10 reached "Dedicated Server now running", and h9 was accepted past world creation, capped at 16384, and killed while still loading its spawn chunks):

| World | top-level | Result |
|---|---|---|
| h6 | 32 | Works: `7x7x1` spawn chunks, 49 chunks saved, no errors (a survival world with sea level 110 above the top, but the game does not object) |
| h5 | 64 | Works: `7x7x2`, no errors |
| h10 | 480 | Works: `7x7x15`, no errors (a multiple of 32 that the client's step of 64 never offers) |
| h4 | 300 | **Broken world**: `7x7x9`; 219 worldgen errors `An error was thrown in pass Terrain when generating chunk column ... System.IndexOutOfRangeException ... at Vintagestory.ServerMods.GenCaves.SetBlocks` |
| h7 | 1000 | **Broken world**: `7x7x31`; 188 of the same `GenCaves` errors |
| h8 | 0 | **Broken world**: `Loading 7x7x0 spawn chunks...`, then `Mod exception during event OnWorldgenStartup ... Attempted to divide by zero ... ServerSystemSupplyChunks.loadChunkAreaBlocking`; the server ticks on with no terrain |
| h9 | 20000 | **Capped silently**: `World size = 1024000 16384 1024000`, `Loading 7x7x512 spawn chunks...`; still at "0% (81 in queue)" after a minute, killed at the driver's 240 s limit. The config keeps 20000 |

**Answers for ADR-1:**

- **Decision 2 holds.** Writing the same value to both keys is right: `WorldConfig.MapSizeY` wins when not null, so a reset or create that wrote only the top-level key would be overridden by an old non-null `WorldConfig.MapSizeY`. The game reads both, so the ADR's fallback ("if it is only one of them, write that one and set the other to `null`") does not apply. Under Stratum, a null `WorldConfig.MapSizeY` key is dropped from the file when the game rewrites it (Task 4), so a reader must treat a missing key as null.
- **Decision 3 needs bounds:** a positive multiple of 32 is required in practice (300 and 1000 break worldgen, 0 breaks startup), which the ADR already asks; the upper bound is **16384**, above which the game silently uses 16384 while the config says otherwise. The lower bound the game accepts without error is 32. Recommended: refuse anything that is not a multiple of 32 in **32 to 16384**. Heights far above the client's 2048 are impractical (16384 did not finish loading its spawn area in four minutes); the game does not refuse them, so the web warns rather than the API refusing (FR426).
- **ADR-5 decision 2 differs:** the game warns for survival play styles (every code but `creativebuilding`) below 256 or above 384, and for Creative Building above 1024; "a height other than 256" over-warns at 320 and 384 and never mentions creative's own limit. The API's range also reaches past the client's at both ends (32 to 96 below its 128, above its 2048), so the web adds a warning at each end (review fix: the lower one was missing, leaving Creative Building at 32 to 96 unwarned).

### Task 2: a new height on a reset, and on a kept save (AC 2)

**1. A reset takes the new height everywhere** (world r1, 10:51 to 10:53 AM ET):

- Made at 256 (`World size = 1024000 256 1024000`, 1800 chunks written, stopped). Reset as `world_reset.py` does: `Saves/default.vcdbs` (no companions were left) moved by rename into `BackupSaves/default-reset-test.vcdbs`, `Cache/` emptied, then top-level `MapSizeY` set to 448 in `serverconfig.json` (`WorldConfig.MapSizeY` stayed null). This run wrote only the top-level key; ADR-1 decision 2 writes both. The both-keys case is covered by runs h2 and h3 (a new save takes a non-null `WorldConfig.MapSizeY`, written back to the top-level key) and k1 and k2 (both keys set, on a kept save).
- Next start: `Create new save game data. Playstyle: surviveandbuild`, `World size = 1024000 448 1024000`, `Loading 7x7x14 spawn chunks...`, `/info mapsize` answered `1024000x448x1024000`, no worldgen errors. The new save holds 3150 chunks in 225 columns, 14 per column: the whole new world is 448 high.
- The game reads the height only when it creates the save, so once the save is gone nothing else can carry the old height into the new world, except the config keys themselves (point 2).

**2. What a world's folder keeps, and whether it holds the height** (the worlds made here and the maintainer's `serverdata` and `worlds/sexatorium`, read only):

| Kept | Height? |
|---|---|
| `serverconfig.json` | **Yes: `MapSizeY` and `WorldConfig.MapSizeY`.** A reset must write both (Task 1, decision 2), or a non-null `WorldConfig.MapSizeY` left from before brings the old height back. It also keeps the roles' `DefaultSpawn`/`ForcedSpawn` coordinates (`/player ... role ... setspawn`, `CmdPlayer.cs:314`), which a reset already carries over today with a new seed; a lower height can leave such a spawn above the new world's top. Not new with height; noted for the README (Story 33.6 AC 5). |
| `Playerdata/playerdata.json`, `playergroups.json`, `playersbanned.json`, `playerswhitelisted.json` | No. A player's entry holds role, privileges, groups, join dates and land claim allowance (`AllowInvite`, `CustomPlayerData`, `DeniedPrivileges`, `ExtraLandClaimAllowance`, `ExtraLandClaimAreas`, `FirstJoinDate`, `LastCharacterSelectionDate`, `LastJoinDate`, `LastKnownPlayername`, `PermaPrivileges`, `PlayerGroupMemberShips`, `PlayerUID`, `RoleCode`). Positions and inventories are in the save's own `playerdata` table (`SQLiteDbConnectionv2.cs:443`), so they go with the save. No player could join these headless runs; the file's fields were read from the maintainer's real `playerdata.json`. |
| `servermagicnumbers.json` | No (tick, chunk queue and thread settings). |
| `ModConfig/` | Not by the game. Each mod's own settings (the dev data has `AutoMapMarkers/settings.json`, `CarryOnConfig.json`, `SmithingPlus.json`); a worldgen mod could keep something height-related there, which only that mod knows. |
| `Cache/` | Emptied by the reset (it holds `unpack/`, mod zips unpacked). |
| `BackupSaves/`, `Backups/` | The old save, not loaded. |
| `Logs/`, `Macros/`, `WorldEdit/`, `Mods/` | No. |
| Stratum's `stratum.json`, `stratum-commands.json`, `stratum-performance.json`, `serverroles.json` (Task 4) | No height setting. |

**3. `MapSizeY` changed on a world whose save is kept: ignored, silently, for old and new chunks alike.**

- k1 (r1's 448 save, both keys set to 256): `World size = 1024000 448 1024000`, `Loading 7x7x14 spawn chunks...`, `/info mapsize` `1024000x448x1024000`.
- k2 (h3's 256 save, both keys set to 448): `World size = 1024000 256 1024000`, `7x7x8`, `1024000x256x1024000`.
- No warning or error in either log, and the config keeps the value that was set, so the config and the world disagree from then on. Not refused, not broken, and not "new chunks only": the whole map is sized from the save's own `MapSizeY` (`WorldMap.Init(SaveGameData.MapSizeX, SaveGameData.MapSizeY, SaveGameData.MapSizeZ)`, `ServerMain.cs:1418`), so every chunk column, old or newly generated, has the save's height. The client disables its height slider for an existing world for the same reason.

**4. Answer for ADR-1 decision 5: a reset takes a new height cleanly**, because it starts a new save; nothing kept in the folder holds the height except the two config keys the reset writes. So the reset dialog offers height, and ADR-1 decision 5's fallback ("the reset dialog does not offer it") does not apply. No stop condition. Two consequences for later stories:

- The README warns that editing `MapSizeY` on a world that keeps its save does nothing until the world is reset (Story 33.6, README).
- `GET /world-options`' current height is the config's, which is what the next new save gets; it may differ from a kept save's real height if someone edited the config by hand (the same caveat Story 32.1 recorded for options). Reading the height out of the save (a protobuf blob in SQLite) is not worth it for a prefill.

### Task 3: Stratum installs and starts in the image (AC 3, part 1)

Source read at the release tag `v1.22.7-stratum.3` (commit `30822e7a`; `main` at `c5ffd31b` differs from it only in `.github/workflows/release.yml`).

**1. Download and digest.** `GET https://api.github.com/repos/StratumServer/Stratum/releases/tags/v1.22.7-stratum.3`: not a prerelease, published 2026-11-21 6:13 AM ET; `stratum-1.22.7-stratum.3-linux-x64.zip` 10,893,304 bytes, `digest` `sha256:32dcfac5cca391f3faf927472cca9a3e8f3d8939ab5b935d6f0f535b7158d0f0`; `shasum -a 256` of the download matched. The zip holds `LICENSE`, `NOTICE.md`, `README.md` and `StratumServer` (19,704,747 bytes). The arm64 and win-x64 assets carry digests too.

**2. It runs on the image's runtime as `vsmanager`, with no `DOTNET_ROOT`.** In a `vss-33-0` container (`id`: `uid=999(vsmanager)`; the environment has `DOTNET_VERSION=10.0.14` and `DOTNET_RUNNING_IN_CONTAINER=true`, no `DOTNET_ROOT`; the runtime is `/usr/share/dotnet`, `/usr/bin/dotnet`): `chmod +x StratumServer`, `./StratumServer --stratum-version` printed `Stratum 1.22.7-stratum.3`, `Base game: Vintage Story 1.22.7`, `Protocol mode: vanilla-compatible`. The apphost finds the runtime in its default location; the started game logs `C# Framework: .net 10.0.14`.

**3. `--stratum-prepare-only --stratum-no-banner`: exit 0 in 24 s**, output:

```
Stratum: downloading vanilla base game from https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_1.22.7.tar.gz
Stratum: unpacking vs_server_linux-x64_1.22.7.tar.gz
Stratum: installed 9637 vanilla file(s) (existing files were refreshed)
Stratum: applied patched files (10 file(s))
Stratum: prepare complete
```

- The base comes from `api.vintagestory.at/stable-unstable.json` and `cdn.vintagestory.at`, checked by MD5 (`VanillaBootstrap.cs`), the hosts a vanilla install uses.
- What it writes, all inside its own folder: the vanilla server files (`VintagestoryServer.dll`, `VintagestoryLib.dll`, `VintagestoryAPI.dll`, `Lib/`, `Mods/`, `assets/`, `server.sh`, ...), the 10 patched files over them (`VintagestoryLib`, `VintagestoryAPI`, `cairo-sharp`, `Mods/VSSurvivalMod`, `Mods/VSEssentials`, each `.dll` and `.pdb`), the markers `.stratum-base` (`1.22.7`), `.stratum-patched-files` (`1.22.7-stratum.3`) and `.stratum-patched-files-manifest` (stamp, then name, size and SHA-256 per patched file), `.vanilla-cache/`, and an empty `Data/` (the default data folder the launcher creates because prepare is run without `--dataPath`; `AddDefaultDataPath`). `find / -xdev -newer <marker>` outside `/proc`, `/sys` and `/data` found nothing, and nothing appeared in the home folder (`/data/vsmanager`).
- **Sizes** (`du -sh`): 714 MB after prepare; `.vanilla-cache/` is 369 MB of it (the 51 MB tarball and its 318 MB unpacked copy in `extract/`, which the x64 path never deletes). **345 MB without it**, against 318 MB for a vanilla install.
- **`.vanilla-cache/` can go.** It is read only when the base is (re)installed: `EnsureVanillaAssets` returns at once when `.stratum-base` matches the build's base version (x64; arm64 also reapplies its native overlay from the cache), and a `--stratum-refresh` or a new base version downloads again when the cached archive is missing. Deleted before every start below, and nothing missed it.
- **The prepared folder can move.** The markers hold no paths. Prepared at `/data/server` and started from `/data/elsewhere/server` (point 4), it ran; so the manager's prepare in a staging folder and swap work.

**4. A start with `--stratum-skip-bootstrap` needs no network.**

- `--network none`, `.vanilla-cache/` and `Data/` deleted, `StratumServer --stratum-skip-bootstrap --stratum-no-banner --dataPath worlds/s1` (a new world from the template), cwd `/data`: `Dedicated Server now running on Port 42420 and all ips!` after 29.0 s, `/stratum` answered, and `/stop` exited 0.
- The launcher makes no request with it: `--stratum-skip-bootstrap` skips both `EnsureVanillaAssets` and `PatchedFileOverlay.Apply`, the launcher's only network and file code (`Program.cs`); it goes straight to loading `VintagestoryLib.dll`.
- **Surprise: the game process itself still reaches for the network**, and each attempt fails harmlessly offline:
  - `Could not get blocked mods from api: Resource temporarily unavailable (cdn.vintagestory.at:443)`, three times. Vanilla does the same (three times in run h1), so it is not Stratum's.
  - `[Stratum] update check failed: Resource temporarily unavailable (api.github.com:443)`: Stratum's own update checker (`stratum.json` `UpdateChecker`: `Enabled: true`, `CheckOnStartup: true`, every 12 hours, `LatestReleaseUrl` `https://api.github.com/repos/StratumServer/Stratum/releases/latest`).
  - `[Stratum] anonymous server stats reporting is on (player count and version only, nothing identifying). Turn it off with ServerStats.Enabled=false in worlds/s1/stratum.json`: `ServerStats` `Enabled: true`, `ReportUrl` `https://my.stratumvs.dev/stratum-stats.php`, every 30 minutes, with a `ServerId` generated per world. **On by default**; raised for the maintainer (Task 6).
  - What a report sends (review fix; read at the tag in `sources/VintagestoryLib/Vintagestory.Server/StratumServerStats.cs`, `BuildPayload` and `StatsPayload`, and `StratumConfig.cs`, `StratumServerStatsConfig`): an HTTP POST of JSON (`application/json`, `User-Agent: StratumServer/<version>`) to `ReportUrl` with these fields: `serverId` (`ServerId`, a random GUID kept in `stratum.json`), `stratumVersion` (`StratumVersion`, e.g. `1.22.7-stratum.3`), `gameVersion` (`GameVersion`, the base game version), `players` (`Players`, the online player count), `playerCounts` (`PlayerCounts`: `apiOnline` (`ApiOnline`, the same count) and `admittedClients` (`AdmittedClients`, connected clients past admission)), `maxPlayers` (`MaxPlayers`, the config's `MaxClients`), `os` (`Os`: `linux`, `windows`, `macos` or `other`) and `reportedAtUtc` (`ReportedAtUtc`, an ISO 8601 UTC time). The JSON names are camelCase (`[JsonProperty]`). Nothing else is in the body: no player names, IP addresses, server name or address. The first report goes on the first server tick after start (`lastReportMs` starts at `long.MinValue`), then one every `IntervalMinutes` (default 30, kept between 5 and 1440); `TimeoutSeconds` 10; the response is ignored. The `ServerId` is generated and saved on the first start **even when `Enabled` is false** (`Start` saves it before it checks `Enabled`). The endpoint also sees the server's public IP address, as any HTTP request shows it; the code does not put it in the body.
- **Without `--stratum-skip-bootstrap`, also offline**, from the moved folder (`/data/elsewhere/server`): ready after 20.6 s, and a listing of every file's modification time and size in the server folder before and after was identical. On x64 the bootstrap returns at once when `.stratum-base` matches, and the overlay writes nothing when its marker and manifest match. So `--stratum-skip-bootstrap` is a guarantee (no download, no rewrite of the install even if a marker went stale), not a requirement; ADR-3 decision 6 keeps it.
- At run time Stratum also creates a Unix socket `/tmp/CoreFxPipe_stratum-metrics-<pid>` (its "metrics pipe", logged as `\\.\pipe\stratum-metrics-7`), beside the .NET diagnostic pipes every .NET process makes in `/tmp`. Harmless in the image (`/tmp` is writable); it would matter only with a read-only root file system.

### Task 4: what the manager reads from Stratum (AC 3, part 2)

**1. Console lines: Stratum prints every line the manager parses, unchanged.** The manager reads the game's stdout line by line (`ServerService._read_stream`) into four parsers. Checked live on Stratum (world s1, `--network none`) where a headless run can produce the line, and in Stratum's source and patched binary where it needs a player:

| Parser (file) | Line it needs | Stratum |
|---|---|---|
| Readiness (`entity_spawning.py` `_READY`) | `[Server Event] Dedicated Server now running ` | Live: `20.12.2026 15:48:26 [Server Event] Dedicated Server now running on Port 42420 and all ips!` (Stratum also logs `[Server Notification] [Stratum] runtime ready...` just before it) |
| Command echo (`console_replies.py`) | `[Server Notification] Handling Console Command <command>` | Live: `... Handling Console Command /info mapsize` (and `/stratum ` with the trailing space vanilla also prints) |
| Entity spawning (`entity_spawning.py`) | `Current Entity spawning mode is on\|off`, `Entity spawning mode set to on\|off` | Live: `Current Entity spawning mode is on`, `Entity spawning mode set to off` |
| Whitelist and bans (`player_access.py`) | `Player is now whitelisted until ...`, `Error in argument N (...): No player with name or uid '...' exists`, other `Error in argument ...`, ban/unban replies | Live for the error replies: `/whitelist add`, `/whitelist remove`, `/unban` answered `Error in argument 1 (player): No player with name or uid 'nosuchplayer33' exists`; `/ban nosuchplayer33 1 test` answered `Error in argument 2 (duration): Invalid time unit...` (the `OTHER_ERROR` shape). The success replies need a known player; they are lang strings, and `assets/game/lang/en.json` is byte-identical in both installs (`cmp`) |
| Players online (`players.py`) | `[Server Event] <name> <address> joins.`, `[Server Event] Player <name> left.`, `[Server Event] <name> joined again, killing previous client.` | Not live (no client can join a headless run). Source: Stratum's `ServerMain.cs.patch` keeps `Logger.Event($"{player.PlayerName} {client.Socket.RemoteEndPoint()} joins.")` and `Logger.Event(logMessage)` with `Lang.Get("Player {0} left.", ...)`, and does not touch the two "joined again" lines. Stratum's changes there only gate the **chat** announcement (its themed join/leave messages, its connection message toggles and `/vanish`); the `[Server Event]` log line is written for every join and leave, vanished players included. Binary: the patched `VintagestoryLib.dll` holds the UTF-16 literals ` joins.` (2), `Player {0} left.` (1) and `joined again, killing previous client.` (1), as many as vanilla's |

So readiness, the console, entity spawning, the player commands and player tracking need no change for Stratum. Story 33.4's Docker check (AC 7) should still join one real client if one is at hand, to see the join and leave lines live.

**2. The world option catalogue read from Stratum's patched mods is identical to vanilla's.** `services/world_options.py` (`_assemblies` + `_read`, the code behind `GET /world-options`) run on the vanilla install and on the prepared Stratum folder: both `available`, 5 play styles, 64 options in `spawnndeath` 7, `survivalchallenges` 30, `temporalstability` 6, `worldgen` 18, `multiplayer` 3; the two catalogues compare equal as a whole (labels, values, defaults, order). Stratum's `Mods/VSSurvivalMod.dll` differs from vanilla's (`cmp`: from byte 137) but carries the same `WorldConfig` JSON. Story 33.5's "world options use the base game version" (ADR-4 decision 4) holds, and the reader needs no change.

**3. Where Stratum writes its settings: in the world's data folder**, `GamePaths.Config`, which is the `--dataPath` (`StratumRuntime.cs:210-212`: `Path.Combine(GamePaths.Config, "stratum.json")` and the same for `stratum-commands.json` and `stratum-performance.json`). For `--dataPath worlds/s1` the first start created `worlds/s1/stratum.json` (`/stratum` reported `Config: worlds/s1/stratum.json (created default config)`), `worlds/s1/stratum-commands.json`, `worlds/s1/stratum-performance.json`, and also **`worlds/s1/serverroles.json`**, which the planning did not know about. Nothing went into the server folder.

- **`serverroles.json`** (Stratum's `ServerSystemLoadConfig.cs.patch`): Stratum keeps the roles (`Roles`, `DefaultRoleCode`) in this file. When it is missing, Stratum writes it from the roles in `serverconfig.json`; when it exists, **its roles replace those in `serverconfig.json`** at load. On every config save Stratum writes both files, putting the roles back into `serverconfig.json` "so vanilla can still boot from this config" (`ServerConfig.cs.patch`, `Save`). The manager never reads or writes roles (`grep` for `Roles`/`DefaultRoleCode` in `api/src`: none), so nothing in the manager breaks; what it means for switching builds is in Task 5.
- **Stratum rewrites `serverconfig.json` in its own shape:** keys whose value is null are left out (`NullValueHandling.Ignore`: after s1's first start `WorldConfig.MapSizeY`, `SaveFileLocation`, `CreatedByPlayerName`, `DisabledMods`, top-level `Password`, `Ip`, `ServerUrl`, `ServerDescription`, `DefaultSpawn`, `StartupCommands`, `ModIdBlackList`, `ModIdWhiteList`, `VhIdentifier` were gone), `FileEditWarning` (the manager's "generated by the VintageStory Server Management API" text) is removed, and a `ServerToken` key may appear. Vanilla, in contrast, keeps the null keys. Readers in the manager must treat a missing key as null; the ones Epic 33 adds (`MapSizeY` in `WorldConfig`, ADR-1 decision 4) must too. `WorldConfiguration` stays (Stratum's preflight requires it).
- **Each world gets its own Stratum settings**, defaults on the first start under Stratum, with its own `ServerStats.ServerId`. A reset keeps them (they are config). **Should world creation and copying carry them? No, not in this epic:** Stratum makes them with defaults when it first starts a world, `serverroles.json` is rebuilt from the copied `serverconfig.json`, and copying `stratum.json` would copy the source world's `ServerStats.ServerId` too. Stratum's settings stay with the file manager (deferred in the proposal); the README says each world has its own. Copying Stratum settings into new worlds is a possible later addition (listed under Deferred in the ADR).

### Task 5: saves between vanilla and Stratum (AC 3, part 3)

**A save moves from vanilla to Stratum and back, and a Stratum-made save runs on vanilla.** All runs offline, the vanilla server and the prepared Stratum folder each mounted in turn over the same data folder (10:51 to 10:57 AM ET):

| Run | Save | Result |
|---|---|---|
| m1 on Stratum | h3's save, made by vanilla (256 high, 1800 chunks in 225 columns) | Loaded: `World size = 1024000 256 1024000`, `Loading 7x7x8 spawn chunks...` read from the save (nothing regenerated), `/info mapsize` `1024000x256x1024000`, no error; Stratum added `stratum.json`, `stratum-commands.json`, `stratum-performance.json` and `serverroles.json` to the world folder |
| m1 back on vanilla | The same save, now written by Stratum | Loaded, same size, no error |
| s1 on vanilla | Made by Stratum (1800 chunks in 225 columns, as vanilla makes from the same seed) | Loaded its spawn chunks from the save, no error |

- Stratum reports itself to the game as `Game Version: v1.22.7 (Stable)` and to clients as `Protocol mode: vanilla-compatible`; its patches keep the save's shapes on purpose (`ServerMapChunk.cs.patch`: "The same mapping is the on-disk format, which keeps saves interchangeable with vanilla"; its `ProtoMember` fields are unchanged).
- Limits of this check: headless runs, so no player data was in the saves, and no mods were installed. The save tables a player adds (`playerdata`) are vanilla's own, which Stratum does not patch.
- **No "cannot move back" warning is needed** (Story 33.6 AC 3's condition does not arise; FR434's "the Admin is told first if a save cannot move back" has nothing to tell).

**Surprise: roles changed under vanilla are lost on the next switch to Stratum.** Stratum keeps the roles in `serverroles.json` and lets that file win over `serverconfig.json` (Task 4). So, after Stratum, then vanilla, then Stratum again:

- m1 under vanilla: `suplayer`'s `LandClaimAllowance` changed from 262144 to 777777 in `serverconfig.json` (as a hand edit or a vanilla `/role` command would). `serverroles.json`, left from the earlier Stratum run, still said 262144.
- m1 on Stratum again: Stratum loads the roles from `serverroles.json` (262144) and writes them over `serverconfig.json` at its next config save; after this run `serverroles.json` still said 262144, so the vanilla-side change is not used and will be overwritten.
- The other way round is safe: Stratum writes its roles into `serverconfig.json` on every config save, so vanilla starts with the roles Stratum last used (m1 and s1 after their vanilla runs: 4 roles, `DefaultRoleCode` `suplayer`).
- Fix for Story 33.4 (ADR-3 decision 8): on a switch from vanilla to Stratum (only then: not on a Stratum-to-Stratum upgrade or reinstall, where the file holds roles edited under Stratum), the install renames each world's leftover `serverroles.json` to `serverroles.json.bak` (replacing an older one), so Stratum rebuilds it from `serverconfig.json`, which holds the roles vanilla last used. The 33.6 switch dialog needs no warning for it then. The README tells file-manager users that, under Stratum, roles are edited in `serverroles.json`.

### Task 6: decisions, ADR and acceptance criteria changes (AC 4)

**Stop conditions: none hit.** No finding contradicts a maintainer decision: the reset question is answered (a reset takes a new height cleanly, so the reset dialog offers it), and the scope, the shipped recommendations with an operator file, and the conflict warning are untouched. No later story becomes infeasible.

**Surprises, raised for the maintainer** (in this story and the coordinator's report; this story has no channel to the maintainer of its own):

1. **Stratum reports anonymous stats and checks GitHub for updates, both on by default** (`stratum.json` `ServerStats.Enabled`, a POST to `https://my.stratumvs.dev/stratum-stats.php` at start and every 30 minutes with `serverId` (per world), `stratumVersion`, `gameVersion`, `players`, `playerCounts` (`apiOnline`, `admittedClients`), `maxPlayers`, `os` and `reportedAtUtc`, Task 3 point 4; `UpdateChecker.Enabled`, `api.github.com` at start and every 12 hours). The plan leaves `stratum.json` alone, so a manager-run Stratum server reports by default. Open: should the manager turn the stats reporting off (for example in each world's `stratum.json` before Stratum's first start), or only document it (Story 33.6's README, as now planned)?
2. **Stratum moves the roles into `serverroles.json`**, which wins over `serverconfig.json`; roles changed under vanilla are lost on the next switch to Stratum unless the install sets the leftover file aside (now ADR-3 decision 8 and Story 33.4 AC 5).
3. **The game accepts heights that break it.** It refuses nothing: 300 or 1000 give worldgen errors, 0 a world with no terrain, and above 16384 it silently uses 16384. The API's bounds (32 to 16384, multiples of 32) keep all of these out.
4. **The client warns only below 256 or above 384** (survival) and above 1024 (creative), not at every height but 256 as ADR-5 assumed; 448 is warned about, 320 and 384 are not.

**Planner decisions changed** (`architecture/epic-33-world-height-and-stratum.md`, each change marked "Story 33.0"; Facts updated too):

| Decision | Change | Why |
|---|---|---|
| ADR-1 decision 2 | Kept (both keys); the fallback removed; a missing `WorldConfig.MapSizeY` reads as null | Both keys are read, `WorldConfig.MapSizeY` winning when not null (Task 1); Stratum drops null keys (Task 4) |
| ADR-1 decision 3 | Bounds: multiples of 32 from 32 to 16384 | Task 1, runs h4 to h10 |
| ADR-1 decision 4 | A missing `WorldConfig.MapSizeY` reads as null (review fix) | Task 4 (Stratum drops null keys), as decision 2 and ADR-3 decision 10 |
| ADR-1 decision 5 | Answered: the reset offers height; a kept save ignores `MapSizeY` | Task 2 |
| ADR-3 decision 4 | Delete `.vanilla-cache/` and the empty `Data/` after a good prepare (345 MB left) | Task 3 |
| ADR-3 decision 6 | "a start never reaches the network" corrected: it needs none, but the game tries the blocked-mods list, Stratum's update check and stats; the stats question opened for the maintainer, with the exact fields a report sends (review fix) | Task 3 |
| ADR-3 decision 7 | Answered; world creation and copying do not carry Stratum's files | Tasks 3 and 4 |
| ADR-3 decision 8 | No move-back warning; on a switch from vanilla to Stratum (not a Stratum upgrade or reinstall), rename each world's `serverroles.json` to `.bak` | Task 5 |
| ADR-3 decision 9 | Notes that a real prepare also needs the vanilla hosts the E2E set blocks | Task 3 |
| ADR-3 decision 10 (new) | Readers of `serverconfig.json` treat a missing key as null, since Stratum rewrites the file without null keys | Task 4 |
| ADR-5 decision 1 | Bounds 32 to 16384 | ADR-1 decision 3 |
| ADR-5 decision 2 | The game's warnings at the game's thresholds (`creativebuilding` against every other play style), plus one below 128 and one above 2048, the client's own range (review fix: the heights that warn are listed per play style) | Task 1 |
| Deferred | Copying a world's Stratum settings into new worlds | Task 4 |

**Acceptance criteria corrected in `epics.md`:**

- Story 33.1 AC 2: the reset takes `map_size_y` into both keys (the "unless a reset cannot take it" branch removed); AC 3: bounds 32 to 16384; AC 4: a missing `WorldConfig.MapSizeY` reads as null.
- Story 33.3 AC 1: the input runs from 32 to 16384; AC 2: the warning follows the game's thresholds, per play style, plus one below 128 and one above 2048.
- Story 33.4 AC 1: `.vanilla-cache/` and `Data/` removed after prepare; AC 5: `serverroles.json` renamed on a switch from vanilla to Stratum only.
- Story 33.6 AC 3: no move-back warning (saves move both ways); AC 5: the README also covers the kept-save height warning, each world's Stratum files, roles in `serverroles.json`, Stratum's update check and stats reporting, and the roles' spawn points that a reset to a lower height can leave above the world.

Unchanged: Story 33.2 (recommendations; Terra Prety's 448 is inside the bounds, and its `landformScale` `"3"` and `upheavelCommonness` `"0"` are values the catalogue lists, Stratum's included), Story 33.5 (the base version and catalogue hold under Stratum). The sprint change proposal is left as the record of the plan; the ADR is where the decisions now stand.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5), as the coordinator's implementation sub-agent.

### Debug Log References

- Research, 2026-12-20, about 10:40 AM to 11:01 AM ET (the game's log times are UTC, five hours ahead). Containers, all run with `--rm`, so none was left: `vss-33-0-decompile` (`mcr.microsoft.com/dotnet/sdk:10.0`, `ilspycmd` installed inside it); `vss-33-0-h1` to `-h10`, `-r1`, `-k1`, `-k2` (vanilla, `--network none`); `vss-33-0-prep` (Stratum prepare, with network); `vss-33-0-s1`, `-s1nb`, `-m1-s`, `-m1-v`, `-s1-v`, `-tmpchk` (Stratum and switching, `--network none`). Image `vss-33-0`, built from this worktree with `docker build -t vss-33-0 .`. No volumes were created (the image declares none). Both images, `vss-33-0` and `mcr.microsoft.com/dotnet/sdk:10.0` (pulled for this story, not present before), were removed at the end; the .NET runtime base images were left, as they were already on the machine for other builds. No container used a host port.
- Data: the session scratchpad only. The maintainer's installed server (`data/server`) was mounted read-only; the maintainer's `data/serverdata` and `data/worlds/sexatorium` were only listed and read. Nothing in the dev stack was touched; `just docker restart` was not used.
- Tools: the driver script, `drive.py` (start the server, wait for "Dedicated Server now running", send commands, `/stop`), and small shell wrappers, all in the scratchpad, not in the repo. The world option comparison used the repo's own `services/world_options.py` through `uv run --no-sync python -I` in `api/`.
- `just install` was run first (a fresh worktree has no web dependencies).
- `just check` (11:04 AM ET, after Task 6's commit `971f2bfc`): exit 0. API 5491 passed, web 4965 passed (193 files), script tests all passed, lint, format and type checks clean. This story changes no code, so these are the existing tests.
- `just check` after the review fixes (about 11:16 AM ET): exit 0. API 5491 passed, web 4965 passed (193 files), script tests all passed, lint, format and type checks clean.

### Completion Notes List

- AC 1 (Task 1): `WorldConfig.MapSizeY` decides when not null, otherwise top-level `MapSizeY`; the client offers 128 to 512 (2048 for Creative Building) in steps of 64 and confirms below 256 or above 384 (survival), above 1024 (creative); the server accepts any value, caps it at 16384 silently, and breaks on heights that are not multiples of 32 or are 0.
- AC 2 (Task 2): a reset takes a new height everywhere (448 throughout the new save); nothing kept in the folder holds the height except the two config keys; on a kept save a changed `MapSizeY` is ignored, silently.
- AC 3 (Tasks 3 to 5): Stratum runs as `vsmanager` on the image's runtime with no `DOTNET_ROOT`; prepared 714 MB, 345 MB once `.vanilla-cache/` (deletable) is gone; a start with `--stratum-skip-bootstrap` needs no network (the game still tries three hosts, failing harmlessly); every console line the manager parses is printed unchanged; the world option catalogue is identical; `stratum*.json` and `serverroles.json` go into the world's data folder, and world creation and copying need not carry them; saves move both ways, but roles need `serverroles.json` set aside on a switch from vanilla to Stratum.
- AC 4 (Task 6): no stop condition; four surprises listed for the maintainer (Stratum's default stats reporting and update check above all); ADR-1, ADR-3 and ADR-5 updated and Stories 33.1, 33.3, 33.4 and 33.6's acceptance criteria corrected, each change listed in Task 6.
- No bead was changed. Found outside Epic 33's stories: nothing.

### Review fixes

2026-12-20, after an independent review (six findings, all fixed; documentation only):

1. Task 1 point 4: h9 did not reach the ready line; the intro now says h4 to h8 and h10 did, and h9 was capped and killed while loading its spawn chunks.
2. Task 1 point 2: the client's play style test recorded (`Code == "creativebuilding"` or not; read again from the decompiled `GuiScreenSingleplayerNewWorld.OnCreate` and `GuiScreenWorldCustomize.updateWorldHeightSlider` that the research run left, no new container), and that 128 is the client's least height for every play style. ADR-5 decision 2 now lists, per play style, which heights warn, adding a warning below 128 (the API takes 32 to 96); Story 33.3 AC 2 follows. ADR-1 decision 3's bounds are unchanged.
3. ADR-3 decision 8, Story 33.4 AC 5 and Task 5: `serverroles.json` is renamed only on a switch from vanilla to Stratum, never on a Stratum upgrade or reinstall.
4. Story 33.6 AC 5: the README covers the roles' spawn points a reset to a lower height can leave above the world.
5. Task 3 point 4, ADR-3 decision 6 and surprise 1: the exact fields a stats report sends, read from `StratumServerStats.cs` and `StratumConfig.cs` at `v1.22.7-stratum.3` on GitHub. The stats question stays open for the maintainer.
6. Task 2 point 1: r1 wrote only the top-level key; the both-keys case is runs h2, h3, k1 and k2. ADR-1 decision 4: a missing `WorldConfig.MapSizeY` reads as null.

### File List

- `_bmad-output/implementation-artifacts/33-0-epic-33-technical-preparation.md` (created)
- `_bmad-output/planning-artifacts/architecture/epic-33-world-height-and-stratum.md` (modified: Facts, ADR-1 decisions 2 to 5; ADR-3 decisions 4, 6 to 9, new 10; ADR-5 decisions 1, 2; Deferred)
- `_bmad-output/planning-artifacts/epics.md` (modified: Stories 33.1, 33.3, 33.4, 33.6 acceptance criteria; review fixes to 33.3 AC 2, 33.4 AC 5, 33.6 AC 5)
