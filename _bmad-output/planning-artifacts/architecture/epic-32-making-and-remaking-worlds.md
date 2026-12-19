# Epic 32: Making and Remaking Worlds - Architecture Decisions

Decisions for Epic 32 (2026-12-18). Facts were checked by reading the code at `e15eb46e` (`main`) and the installed game, version 1.22.7, in the maintainer's dev data folder. API paths are under `api/src/vintagestory_api/`, web paths under `web/src/`.

The maintainer named the scope in conversation on 2026-12-18. It starts from `VSS-ic59` (worldgen options when creating a world) and adds: resetting a world, copying a mod list onto an existing world (deferred from Epic 31), closing the hand-made-world gap that Story 31.2 recorded, and two open beads that share these files, `VSS-hnt1` (the restart notice flashes) and `VSS-wshu` (narrow layouts overflow). The maintainer then decided (2026-12-18): the primary can be reset, a reset keeps player history, and a mod list is copied onto the active world only. The other decisions are the planner's ("Accepted (planner)"), listed for review in the proposal's section 5.

| Story | ADRs |
|---|---|
| 32.1 The API Reads the Game's World Options | ADR-1 |
| 32.2 A New World Takes a Play Style and World Options | ADR-2 |
| 32.3 The API Resets a World | ADR-3 |
| 32.4 The API Copies a Mod List Onto the Active World | ADR-4 |
| 32.5 The Web Sets World Options and Resets Worlds | ADR-5 decisions 1, 2, 5, 6 |
| 32.6 The Web Copies a Mod List Onto the Active World | ADR-5 decisions 3, 4, 6 |

## Facts Checked in the Code

**The game's world options (game 1.22.7):**

- The play styles and world options are not in the asset JSON. They are a JSON string in the `WorldConfig` property of the `ModInfo` assembly attribute of the game's own mods, `/data/server/Mods/VSSurvivalMod.dll` and `VSCreativeMod.dll` (`VSEssentials.dll` has none). In the file the bytes are `0x54 0x0E`, the string `WorldConfig`, then a length-prefixed UTF-8 string: the ECMA-335 encoding of a named property argument.
- `VSSurvivalMod` lists 4 play styles (`surviveandbuild`, `exploration`, `wildernesssurvival`, `homosapiens`, all world type `standard`) and 64 world options in 5 categories: `worldgen` (18, e.g. `worldClimate`, `landcover`, `oceanscale`, `worldWidth`, `worldLength`, `globalTemperature`), `survivalchallenges` (30), `spawnndeath` (7), `temporalstability` (6), `multiplayer` (3). `VSCreativeMod` adds the play style `creativebuilding` (world type `superflat`).
- Each play style has `code`, `langCode`, `worldType`, `mods`, `listOrder` and a `worldConfig` object of option values (18 to 35 keys). Each option has `code`, `category`, `dataType` (`dropdown` or `bool` in 1.22.7), `default` and, for dropdowns, `values` (strings, e.g. `"0.975"`, `"true"`).
- English labels are in `assets/game/lang/en.json`: `playstyle-<langCode>` and `worldconfig-<code>-<display name>`, so a label is found through the option's display names, not its values.
- A world's config: `WorldConfig` has `Seed`, `SaveFileLocation`, `WorldName`, `AllowCreativeMode`, `PlayStyle`, `PlayStyleLangCode`, `WorldType`, `WorldConfiguration` (`null` in every config on hand), `MapSizeY`, `CreatedByPlayerName`, `DisabledMods`, `RepairMode`. `MapSizeX/Y/Z` are also top-level keys (`templates/serverconfig-template.json:21-23`, `:160-164`).
- **Not known yet:** how the game writes `WorldConfiguration` once it is set (strings or typed values), which `PlayStyleLangCode` goes with a play style (the live config has `surviveandbuild-bands`, the play style's `langCode` is `preset-surviveandbuild`), and whether `worldWidth`/`worldLength` or `MapSizeX`/`MapSizeZ` decide the world's size. Story 32.1 finds out first (ADR-2 decision 3).

**Creating worlds (Epic 31):**

- `WorldCreateRequest` (`routers/worlds.py:66-98`, `extra="forbid"`) has `name`, `start_from`, `source`, `seed`, `copy_mod_config`, `copy_players_from`. Its validator refuses `seed` for a copy. It maps onto the frozen `CreateRequest` (`services/world_create.py:290-299`).
- `build_new_config` (`world_create.py:142-164`) starts from the primary's `serverconfig.json` (or the template), sets `WorldName`, `Seed`, `SaveFileLocation`, `WhitelistMode` and `ServerName`, and leaves every other `WorldConfig` key as the primary has it. Then `rewrite_paths(kind="blank")` (`:187-233`).
- The web sends only the chosen kind's fields (`features/game-server/world-display.ts:66-90`, `NewWorldDialog.tsx:98-117`).

**The hand-made-world gap (Story 31.2, "Out of scope, and a hole to know about"):**

- A missing `serverconfig.json` is written at start only, in `_start_server_locked` (`services/server.py:1587-1589`), by `ConfigInitService` for the **active** world's folder (`config_init_service.py:63-65`): the plain template plus `VS_CFG_*`, with `"ModPaths": ["Mods", "/data/serverdata/Mods"]` (template `:153`) and no rewrite.
- `WORLD_PATHS_SHARED` is checked at activation only (`world_service.py:397-399`), where a missing file passes. Nothing checks at start.

**Saves and per-world state:**

- The save is `SaveFileLocation` resolved against the world's data folder, `Saves/default.vcdbs` when `null` (`server_config_paths.py:8-9,30`; `world_service.py:283-306`). Epic 31 refuses a save outside the world (`WORLD_SAVE_OUTSIDE`).
- Player inventories and positions are in the save. `Playerdata/` holds `playerdata.json` (roles), `playergroups.json`, `playerswhitelisted.json`, `playersbanned.json`.
- Disk cleanup touches only `Backups/` (the `/genbackup` files); `BackupSaves/` is never touched (`services/disk_cleanup.py:1-29`, `api_settings.py:120-121`).
- `entity_spawning.json` caches a value the game keeps in the save (`services/entity_spawning.py:5-16`, `:37`). `players/history.json` is per world; `players/notes.json` is global.
- Delete: `DELETE /worlds/{id}?confirm=<id>` (`routers/worlds.py:253-265`), `WORLD_PROTECTED` for the primary, the active world, a world being created and a creation source; `WORLD_CONFIRM_MISMATCH` for a wrong id (`world_create.py:667-725`). The web asks for the name and sends the id.
- Busy checks to reuse: `ServerService.world_switch()` (`server.py:503-531`), `lifecycle_busy`, `mods_busy()` (`world_service.py:354-359`), `creation_running()` and `creation_sources()` (`world_create.py:331-338`).

**Mods:**

- `ModService` is a singleton for the **active** world (`services/mods.py:107-152`). Its state is `mods.json`, keyed by file name; each entry has `slug` (the modid), `version`, `enabled`, `source` (`moddb`, `folder`, `upload`, `url`), `source_url`, `asset_id` (`models/mods.py:76-123`).
- Creating a `mods` world copies the source's `Mods/*.zip` and `*.zip.disabled`, `mods.json`, `mods/` and optionally `ModConfig/` (`world_create.py:389-406`). No code compares two mod lists.
- `require_restart` is called only when `self._server_running` (`mods.py:606, 630, 1179, 1247, 1299, 1412, 1794, 1944`), and that flag is kept correctly (`server.py:554-571`, set False on every stop).
- **The flash (`VSS-hnt1`):** `useSetModEnabled` writes `pendingRestart: true` into the cached mods list in `onMutate` (`hooks/use-mods.ts:164-178`, `:204-207`), so `PendingRestartBanner` (`components/PendingRestartBanner.tsx:37-51`) shows until the refetch in `onSettled` answers `false`. `useRemoveMod` does the same (`:288`). The toast is not the cause: it checks the server state (`features/mods/InstalledTab.tsx:171-180`).

**Narrow layouts (`VSS-wshu`):** the Settings tabs (`features/settings/SettingsPage.tsx:69`), the Players card (`features/dashboard/PlayersCard.tsx:39`), the installed mods table at 1024px (`components/ModTable.tsx:624`) and the install dialog title (`components/InstallVersionDialog.tsx:210`) overflow with a wide default font; the width specs are `web/e2e/layout-widths.spec.ts` and `version-sort-and-close-buttons.spec.ts`.

## ADR-1: World Options Come From the Installed Game

**Status:** Accepted (planner); decision 6's `?world` by the maintainer, 2026-12-19

1. **Source.** The play styles and options are read from the installed game's own mod assemblies (`/data/server/Mods/*.dll`), from the `WorldConfig` named property described in the facts. The reader looks for that encoding, reads the length-prefixed string, and parses it as JSON. A file that has none is skipped. No new dependency; if the story finds the byte search unreliable, a metadata library (e.g. `dnfile`) needs the maintainer's yes first.
2. **What it yields.** Play styles (code, label, world type, mods, order, option values) and options (code, category, type, values with labels, default). The game's order is kept. Labels come from `assets/game/lang/en.json`; a missing label falls back to the code.
3. **Cached per game version.** Read once per installed version (`vsmanager/current_version`) and again after a game install or update. Nothing is stored on disk.
4. **Not available.** With no game installed, or nothing readable, the answer says so (`available: false` and a reason) instead of failing. Creating a world still works with a seed only.
5. **Mods' own world options are not read in this epic.** Mods can declare options in their modinfo; values for them already in the primary's `WorldConfiguration` are kept (ADR-2 decision 4).
6. **Route.** `GET /world-options`, any role (not under `/worlds/`, where `options` is a valid world id). It also answers the **primary** world's current `PlayStyle`, `WorldType` and `WorldConfiguration` values, so the web can prefill. With `?world=<id>` it also answers that world's own values as `world` (`primary` stays the primary's; an unknown id answers 404 `WORLD_NOT_FOUND`), so the Reset dialog starts from the world it resets (decided by the maintainer, 2026-12-19).

## ADR-2: A New World Takes a Play Style and World Options

**Status:** Accepted (planner); decisions 4 and 5 by the maintainer, 2026-12-18, after Story 32.1's research

1. **Request.** `WorldCreateRequest` gains `play_style` (a code) and `world_options` (an object, option code to value), for `blank` and `mods`. `copy` refuses both, like `seed`. Both are optional.
2. **Validation.** The play style must be one ADR-1 offers; each option code must be known and its value one of its values (or `true`/`false` for a `bool`). Otherwise 422 `WORLD_OPTION_INVALID` naming the code. When options are not available (ADR-1 decision 4), either field answers 422 `WORLD_OPTIONS_UNAVAILABLE`.
3. **First, find out what the game writes.** Before writing code, Story 32.1 records from the game itself (a world made with options set, or the in-game `/worldconfig` command and the config it leaves) the form of `WorldConfiguration` values, the `PlayStyleLangCode` for each play style, and which keys set the world's size. Decisions 4 and 5 follow what it finds; a surprise is raised with the maintainer before Story 32.2 starts. Done: Story 32.1 "Research findings"; the maintainer then changed decisions 4 and 5.
4. **Writing** (decided by the maintainer, 2026-12-18, after Story 32.1's research). The config still starts from the primary's (Epic 31 ADR-4 decision 5). A chosen play style sets `PlayStyle` (its code), `PlayStyleLangCode` (its `langCode`) and `WorldType` (its `worldType`), as the game's own create screen does. The keys of `WorldConfiguration` that the game lists (option codes in its catalogue) and the chosen play style does not set are removed, then the play style's own values are written: the game puts the config's `WorldConfiguration` on top of the play style, so a listed key left from the primary would override the play style's default. `world_options` then go on top. Keys the game does not list (a mod's options) are kept (FR417). Dropdown values are written as JSON strings (the game drops a number silently) and bools as JSON booleans. Without a play style, `world_options` go on top of the primary's `WorldConfiguration` and nothing is removed. With neither field, the config is as today.
5. **World size** (decided by the maintainer, 2026-12-18, after Story 32.1's research). The size is written only through `worldWidth` and `worldLength` in `WorldConfiguration`, the keys the game reads; the top-level `MapSizeX`/`MapSizeZ` are left as the primary has them (the game overwrites them from `worldWidth`/`worldLength` when it creates the save, while its survival mod is loaded).
6. **The hand-made-world gap.** At start, a non-main active world with no `serverconfig.json` gets the config `build_new_config` makes (the primary's, its own name, no seed, paths rewritten), not the template. `main` keeps the template. And every start checks the config for another world's folder, as activation does: 409 `WORLD_PATHS_SHARED` and the game does not start.

## ADR-3: Resetting a World

**Status:** Accepted (planner); decisions 3 (the primary) and 5 (player history) by the maintainer, 2026-12-18

1. **What it is.** The world's save is taken away, so the game makes a new one at its next start. The world keeps its id, name, mods, mod settings, server config, whitelist, bans, roles and logs.
2. **Route.** `POST /worlds/{id}/reset`, Admin, with `confirm` (the id, as for delete), `seed` (absent keeps it, `null` lets the game choose, a string sets it), optional `play_style` and `world_options` (validated as ADR-2 decision 2), and `keep_old_save` (default true). It answers 200 with the world.
3. **Refused** with 409 `WORLD_RESET_BLOCKED` and the reason when: the world is active and the game runs, starts, stops or installs; a world is being created from it or into it; a mod operation runs on it. The **primary** can be reset like any other world (maintainer, 2026-12-18). A wrong `confirm` answers 422 `WORLD_CONFIRM_MISMATCH`. A save outside the world answers 409 `WORLD_SAVE_OUTSIDE`.
4. **The old save.** With `keep_old_save`, the save file and its companions with the same name (SQLite `-wal`, `-shm`, `-journal`) move into the world's `BackupSaves/` as `<name>-before-reset-<UTC time>.vcdbs`, which disk cleanup never touches. Without it they are deleted. `Cache/` is emptied. Nothing else in the data folder is touched.
5. **Config and state.** A changed seed or options are written through the config write path, so config history records them. `entity_spawning.json` is removed, since it described the old save. Player history is kept: the players are the same people (maintainer, 2026-12-18).
6. **Order and failure.** The save moves first, then the config is written. Each step is atomic; a failure answers 500 with the step, and the reset can be repeated. The world record gains `reset_at`, and the console gets a line when the world is the active one.

## ADR-4: Copying a Mod List Onto the Active World

**Status:** Accepted (planner); decision 1 confirmed by the maintainer, 2026-12-18

1. **Direction.** From any other ready world onto the **active** world only, because the mod service is built for the active world. To change the primary, switch to it and copy from the test world.
2. **Compare.** `GET /mods/compare?from=<world id>`, any role. Mods are matched by slug (modid). Each difference is one of: `added` (only in the source), `removed` (only in the active world), `version` (both, other version), `enabled` (same version, other enabled state), with both sides' version, enabled state and source. The answer has a `fingerprint` of both lists.
3. **Apply.** `POST /mods/copy-from`, Admin, with `from`, `fingerprint`, the chosen slugs and `copy_mod_config` (default false). If either list changed since the compare: 409 `MODS_CHANGED` and nothing changes. Files come from the source world's `Mods/`, not the mod database, with their `mods.json` entries (`source`, `source_url`, `asset_id`); `removed` uses the existing remove; `enabled` renames. `copy_mod_config` copies the source's `ModConfig/` files over the active world's and deletes none.
4. **One mod operation.** It holds the mod lock, so it is refused while another mod operation or a creation from this world runs. While the game runs it is allowed and asks for a restart, like any other mod change.
5. **Failure part way.** Each file change is atomic. The operation stops at the first failure, answers which changes were made, and rescans, so `mods.json` matches the folder.

## ADR-5: The Web

**Status:** Accepted (planner)

1. **New world dialog.** For Blank and Mods from…, a "World generation" section, closed by default: the play style, then the options grouped by the game's categories, each a select or switch, prefilled from the primary (ADR-1 decision 6), with "Use the play style's defaults". Not shown for Copy of…, or when options are not available.
2. **Reset.** A Reset action on the Worlds page for every world. The dialog says what is kept and what is lost, offers the seed (keep, new random, or one typed in), the same "World generation" section, "Keep the old save in BackupSaves" (checked), and asks for the name to be typed. A refusal shows its reason.
3. **Copy a mod list.** On the Mods page, Installed tab, "Copy from world…" for an Admin when there is more than one world. Pick a world; the differences show grouped (added, removed, other version, enabled), each with a checkbox, all checked; "Also copy mod settings" unchecked. `MODS_CHANGED` says the lists changed and compares again.
4. **No guessed restart notice (`VSS-hnt1`).** Enable, disable and remove stop writing `pendingRestart: true` into the cache; they take the API's `pending_restart` answer. A test with the game stopped checks the banner never shows.
5. **Wide fonts (`VSS-wshu`).** The four places the bead names, and the new dialogs, take wider text; the width specs run once more with a wide font forced.
6. **Monitor** sees the options and the comparison, and no Reset, apply or create controls.
