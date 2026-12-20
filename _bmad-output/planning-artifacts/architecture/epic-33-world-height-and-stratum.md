# Epic 33: World Height and Stratum - Architecture Decisions

Decisions for Epic 33 (2026-12-20). Facts were checked by reading the code at `4b07ce45` (`main`), the installed game 1.22.7 in the maintainer's dev data folder and the macOS client's `assets/game/lang/en.json`, Terra Prety's mod page and its 7.11.2-pre.1 zip, and Stratum's source (`main`, 2026-12-20) and its `v1.22.7-stratum.3` linux-x64 release. API paths are under `api/src/vintagestory_api/`, web paths under `web/src/`.

The maintainer named the scope in conversation on 2026-12-20: setting a world's height, with the values worldgen mods recommend (`VSS-i9jx`), and running Stratum, a server-side fork of Vintage Story (`VSS-qr73`). The maintainer also decided that the recommendations ship in the repo with operator overrides in the data volume, that conflicting recommendations are shown with a warning, and that how the game takes a new height on an existing world folder is researched first.

| Story | ADRs |
|---|---|
| 33.0 Epic 33 Technical Preparation | ADR-1 decision 5, ADR-3 decision 7 |
| 33.1 The API Sets a World's Height | ADR-1 |
| 33.2 The API Serves Worldgen Mods' Recommended Settings | ADR-2 |
| 33.3 The Web Sets Height and Applies Recommendations | ADR-5 decisions 1 to 3 |
| 33.4 The API Installs and Starts Stratum | ADR-3 |
| 33.5 Stratum Versions, Updates and Compatibility | ADR-4 |
| 33.6 The Web Chooses the Server Build | ADR-5 decisions 4 to 6 |

## Facts Checked in the Code

**World height (game 1.22.7):**

- Height is `MapSizeY`, a top-level server config key (`templates/serverconfig-template.json:22`, 256) and a `WorldConfig` key (`:164`, `null`). Both dev configs (`data/serverdata`, `data/worlds/sexatorium`) have 256 and `null`. `VS_CFG_MAP_SIZE_Y` sets the top-level key when the config is first written (`services/config_init.py:83`).
- It is not a world option: the 64 options in `VSSurvivalMod.dll`'s `WorldConfig` include `worldWidth` and `worldLength` (dropdowns, 32 to 8192000, default `1024000`) but no height. Story 32.1 recorded that `MapSizeY` "is separate" (`implementation-artifacts/32-1-...md:66`).
- `apply_world_generation` (`services/world_generation.py:168-206`) writes `PlayStyle`, `WorldType` and `WorldConfiguration` and never touches `MapSizeY`. A new world takes the primary's value through `build_new_config` (Epic 32 facts).
- The client warns about height, and does not forbid it (`en.json`): survival "recommended world height ... is 256 blocks" (both `-largeworldheight` and `-smallworldheight` warnings), creative building "128-1024 blocks", and "Slow chunk loading at this height". The values the client offers, and what the server accepts, are not known (Story 33.0).
- A reset already starts a new save: Epic 32 ADR-3 moves or deletes the save and empties `Cache/` (`services/world_reset.py`). So a new height after a reset meets no old chunks in the save. What else in the world's folder might hold the old height is not known (Story 33.0).
- `WorldCreateRequest` and `WorldResetRequest` (`routers/worlds.py:89-160`, `extra="forbid"`) carry `seed`, `play_style` and `world_options`, checked by `resolve_world_generation` (`:290`, `:382`).

**Worldgen mods' recommendations:**

- Terra Prety (modid `terraprety`, mod database 2347) recommends "World Height: 448 ... (Ignore the game warning about this height, Terra Prety is built for it.) Landform Scale: 300% Upheaval: 0%". The figure is in the mod page's description only, and has changed (an earlier version said 384). Its `modinfo.json` (7.11.2-pre.1) has no such field, and no asset names one.
- The matching game options are `landformScale` (values `"0.2"` to `"3"`, default `"1.0"`) and `upheavelCommonness` (`"0"` to `"1"`, default `"0.3"`). Values are strings.
- A world's mods are in its `mods.json`, keyed by file name, with `slug` holding the modid (Epic 32 facts, `models/mods.py:76-123`).

**Installing and starting the game:**

- Versions come from `api.vintagestory.at/{stable,unstable}.json` and files from `cdn.vintagestory.at/gamefiles/{channel}/vs_server_linux-x64_{version}.tar.gz` (`services/server.py:198-200`, `:869`, `:1080`). The list is cached by the `server_versions_check` job (`jobs/server_versions.py`) and served at `GET /versions` (`routers/versions.py`).
- `_install_server_locked` (`server.py:1259-1440`): resolve alias, validate (`MIN_SUPPORTED_VERSION` 1.22, `:208`), download into a staging folder in `/data`, check MD5, extract, check `VintagestoryServer.dll` and `VintagestoryLib.dll` (`install_recovery.py:47`), write `.vsmanager-version` (`:43`), then swap into `/data/server` under the lifecycle lock and record `vsmanager/current_version`. `recover_interrupted_install` finishes or undoes an interrupted swap at API start.
- Start runs `dotnet /data/server/VintagestoryServer.dll --dataPath <world folder relative to /data>` (`server.py:1629-1634`).
- `current_version` is read by mod compatibility (`services/mod_updates.py:708`, `mod_compatibility.py`), the world option cache key (`world_options.py:422`), the status and install routes (`routers/server.py:124`) and uninstall.
- The final image is `mcr.microsoft.com/dotnet/runtime:10.0.14-resolute-amd64`, user `vsmanager`, `/data` a writable volume (`Dockerfile:36-100`).
- GitHub releases are already read for mods from outside the mod database (`services/mod_releases.py:65`, Epic 28 ADR-7).
- The E2E set blocks `mods.vintagestory.at`, `api.vintagestory.at`, `cdn.vintagestory.at` and `moddbcdn.vintagestory.at` (`scripts/e2e-ci.sh:38`).

**Stratum (`v1.22.7-stratum.3`, MIT):**

- Releases are GitHub releases tagged `v<vs-version>-stratum.<rev>[.<n>][-indev.<n>]`. `-indev` releases are marked prerelease; the others are not. Each has `linux-x64`, `linux-arm64` and `win-x64` zips, about 10.9 MB, and GitHub gives a `sha256:` digest per asset (`32dcfac5...` for linux-x64, matched by download).
- The linux-x64 zip holds `LICENSE`, `NOTICE.md`, `README.md` and `StratumServer`: a 19.7 MB framework-dependent single-file ELF apphost for `net10.0` (`Microsoft.NETCore.App` 10.0.0). It embeds patched `VintagestoryLib`, `VintagestoryAPI`, `cairo-sharp`, `VSSurvivalMod` and `VSEssentials`.
- `StratumServer` (`StratumServer/Program.cs`) works in its own folder (`AppContext.BaseDirectory`). Unless `--stratum-skip-bootstrap` is given, it runs `VanillaBootstrap.EnsureVanillaAssets` and then `PatchedFileOverlay.Apply`, and then loads `VintagestoryLib.dll` into its own process to run the server. `--stratum-prepare-only` does the first two and exits: 0 on success, 1 when the build embeds no patched files or a step fails. Other arguments, `--dataPath` included, go to the server; without `--dataPath` it adds `<install>/Data`.
- `VanillaBootstrap` (`StratumServer/VanillaBootstrap.cs`) reads `api.vintagestory.at/stable-unstable.json`, downloads the base game's server archive from its `cdn` URL into `<install>/.vanilla-cache/`, checks its MD5, unpacks it over the folder and writes `<install>/.stratum-base` holding the base version. When `.stratum-base` already matches, it returns at once with no network (x64). `PatchedFileOverlay` writes the patched files into the folder and `Mods/`, and records `.stratum-patched-files` and `.stratum-patched-files-manifest`.
- Stratum reads its own settings from `stratum.json`, `stratum-commands.json` and `stratum-performance.json` "next to the world data" (`docs/README.md`), and adds commands (`/stratum`, `/kit`, `/friendlyfire`, `/vanish`, `/group admin` and more).

## ADR-1: Setting a World's Height

**Status:** Accepted (planner); the reset question by the maintainer, 2026-12-20

1. **Field.** `WorldCreateRequest` (for `blank` and `mods`) and `WorldResetRequest` gain an optional `map_size_y` (int). `copy` refuses it, as it refuses the other generation fields. Left out, the height is what the starting config has: the primary's for a new world, the world's own for a reset.
2. **Where it is written.** The top-level `MapSizeY`, and `WorldConfig.MapSizeY` set to the same value, so neither can disagree with the other. Story 33.0 confirms which one the game reads for a new save. If it is only one of them, write that one and set the other to `null`.
3. **Checks.** A positive multiple of 32 (the chunk size), within the bounds Story 33.0 finds. Anything else answers 422 `WORLD_OPTION_INVALID`, naming `map_size_y`, as for options. A height other than 256 is accepted; the web warns (ADR-5 decision 2). The API does not refuse a height the game only warns about.
4. **Reading it.** `GET /world-options` gains the primary's (or, with `?world`, that world's) current height beside the options' current values, so the dialogs can prefill it.
5. **Reset (maintainer, 2026-12-20: research first).** A reset starts a new save and empties `Cache/`, so a new height should apply to the whole new world. Story 33.0 confirms that nothing kept in the world's folder (`Playerdata/`, `ModConfig/`, mod data folders) holds the old height. It also records what the game does when `MapSizeY` changes on a world whose save is kept (refused, ignored, new chunks only, or broken), so the README can warn against editing it by hand. If Story 33.0 finds that a reset does not take a new height cleanly, the reset dialog does not offer it, and the story says why.
6. **Config history.** A reset's height goes through the config history, as its seed and options do (Epic 32 ADR-3 decision 2).

## ADR-2: Worldgen Mods' Recommended Settings

**Status:** Accepted; decisions 2 and 5 by the maintainer, 2026-12-20

1. **What a recommendation is.** A modid with a display name, the mod page it came from, the mod version it was checked against, and any of: `map_size_y`, and `world_options` (option code to value, as the game writes it). Example:

   ```json
   {
     "terraprety": {
       "name": "Terra Prety",
       "source_url": "https://mods.vintagestory.at/terraprety",
       "checked_version": "7.11.2-pre.1",
       "map_size_y": 448,
       "world_options": { "landformScale": "3", "upheavelCommonness": "0" },
       "note": "The game warns that this height is not optimized; the mod says to ignore it."
     }
   }
   ```

2. **Where they live (maintainer).** Defaults ship in the API package (`templates/worldgen-recommendations.json`), starting with Terra Prety. An operator's file at `/data/vsmanager/worldgen-recommendations.json`, in the same shape, adds entries, and an entry with a shipped modid replaces that entry whole. No new environment variable.
3. **Checking the files.** The shipped file is checked by a test against its schema. Each entry is also checked against the installed game's catalogue when served: an option code the game does not list, or a value it does not allow, is left out of that entry and reported beside it (`ignored: [{code, reason}]`), so one bad line hides nothing else. An operator file that does not parse is reported in the answer (`override_error`) and in the log, and the shipped entries are still served.
4. **Route.** `GET /worldgen-recommendations?world=<id>` (outside `/worlds/`, as `GET /world-options` is: Epic 32 ADR-1 decision 6) answers the recommendations for that world's installed mods, enabled or not, each with the mod's installed version, plus every setting on which two or more of them disagree. Without `?world` it answers the whole list. Admin and Monitor read it.
5. **Conflicts (maintainer).** When two or more of the world's mods recommend different values for one setting, the answer lists each value with its mod under `conflicts`, and the web shows them under a warning (ADR-5 decision 3). The API never picks one.
6. **Which world.** For a `mods` world, the dialog asks with the source world; for a reset, with the world being reset. A `blank` world has no mods, so it gets none.
7. **Nothing is applied by the API.** Creating or resetting takes only what the request sends; recommendations are a read-only aid.

## ADR-3: Installing and Starting Stratum

**Status:** Accepted (planner)

1. **One build for every world.** The server build (`vanilla` or `stratum`) is part of the install, like the version, so every world runs it. A build per world stays deferred with a version per world (Epic 31).
2. **Choosing it.** `POST /server/install` gains `build: "vanilla" | "stratum"` (default `vanilla`, so today's calls are unchanged). For Stratum, `version` is a Stratum tag without the `v` (`1.22.7-stratum.3`) or the aliases `stable` (latest release) and `unstable` (latest, prereleases included).
3. **Download.** From the GitHub release, the `linux-x64` asset only (the image is amd64), checked against the release's `sha256:` digest; a missing digest or a mismatch fails the install with `CHECKSUM_MISMATCH`. Reuse the GitHub release reader from Epic 28 ADR-7 where it fits.
4. **Prepare before the swap.** Unzip into the staging `server/` folder, mark `StratumServer` executable, and run `StratumServer --stratum-prepare-only --stratum-no-banner` there, with a timeout, its output in the install log. Exit 0 and `VintagestoryServer.dll`, `VintagestoryLib.dll` and a matching `.stratum-base` must all be present, or the install fails with `INSTALLATION_FAILED` and the live install is untouched. The swap and recovery then work as today.
5. **Recording the build.** `current_version` and `.vsmanager-version` keep holding the base game version (`1.22.7`), so everything that reads them is unchanged. A new `vsmanager/server_build.json` (`{"build": "stratum", "version": "1.22.7-stratum.3"}`) and a `.vsmanager-build` marker in the server folder record the build, written and recovered with the version marker. No file means vanilla.
6. **Starting.** For Stratum: `<server_dir>/StratumServer --stratum-skip-bootstrap --stratum-no-banner --dataPath <world folder>`, from the same working folder as today. Skipping the bootstrap means a start never reaches the network and never rewrites the install; the install already prepared it. Vanilla starts as today.
7. **Research first (Story 33.0, in the image, with Docker):** that the apphost finds the image's .NET runtime with no `DOTNET_ROOT`; how big the prepared folder is and whether `.vanilla-cache/` can be deleted after prepare; which lines the console readiness and player tracking depend on, and that Stratum still prints them; that the world option reader reads Stratum's patched `VSSurvivalMod.dll` and gets the same catalogue; where `stratum*.json` are written for `--dataPath worlds/<id>`, and so whether world creation and copying should carry them; and whether a save moves from vanilla to Stratum and back.
8. **Switching builds.** Switching is an install with `force`. Worlds, mods and configs are kept. If Story 33.0 finds that saves do not move back from Stratum to vanilla, the install dialog says so before the switch.
9. **Tests.** Unit tests use a fake `StratumServer` script and a small zip built in the test. The E2E set does not reach GitHub: the Stratum install E2E serves a fixture release, or is left to a recorded Docker check if that is not practical (decided in Story 33.4).

## ADR-4: Stratum Versions, Updates and Compatibility

**Status:** Accepted (planner)

1. **Version list.** `GET /versions?build=stratum` lists Stratum releases, newest first, each with its base game version, prerelease flag and date, from a cache the `server_versions_check` job fills, as for vanilla. Releases on a base game version below `MIN_SUPPORTED_VERSION` are left out. One request per refresh, unauthenticated: within GitHub's 60 an hour at the shortest interval allowed.
2. **Status.** `GET /server/status` adds `build` and `build_version` beside `version` (still the base game version).
3. **Updates.** With Stratum installed, an update is a newer Stratum release on the same channel, prereleases only for `unstable`, whatever its base version. A vanilla release newer than Stratum's newest base is shown as information ("Vintage Story 1.22.8 is out; Stratum has not caught up yet"), not as an update.
4. **Compatibility.** Mod compatibility, the world option cache and the minimum version all use the base game version, unchanged.

## ADR-5: The Web

**Status:** Accepted (planner)

1. **Height field.** The New world dialog's World generation section (Blank and Mods from…) and the Reset dialog gain a "World height" number input, prefilled from `GET /world-options`, stepping by 32, with the bounds from ADR-1 decision 3.
2. **Warning.** A height other than 256 shows the game's own warning text ("The recommended world height for survival is 256 blocks…"), and, when a recommendation set it, "Recommended by <mod>".
3. **Recommendations panel.** When `GET /worldgen-recommendations?world=` returns any, the World generation section shows "Recommended by <mod>" with its settings in words ("Height 448, Landform scale 300%, Upheaval 0%"), a link to the mod page, and **Apply**, which fills the fields; nothing is applied without it. Ignored entries are listed in muted text. Conflicts show under a warning, each value with its mod, and Apply is per mod.
4. **Server build.** The Version page's install dialog gains a choice of Vintage Story or Stratum, with a one-line description of Stratum and a link to its site; the version list follows the choice.
5. **Showing the build.** The Version page, the dashboard's server card and the header's version, where shown, read "Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)". Update notices follow ADR-4 decision 3.
6. **Roles.** Monitor sees the build and recommendations, and cannot install or apply, as today.

## Deferred

- A server build per world.
- Stratum's own settings (`stratum*.json`) in the Game Config page; they can be edited in the file manager.
- An arm64 image.
- Reading recommendations from mod pages automatically.
