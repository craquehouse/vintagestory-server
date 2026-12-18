# Epic 31: World Profiles - Architecture Decisions

Decisions for Epic 31 (2026-12-17). Facts were checked by reading the code at `ed35816a` (`main`). API paths are under `api/src/vintagestory_api/`, web paths under `web/src/`.

The maintainer named the scope in conversation on 2026-12-17: several worlds on one server, **one running at a time**, so a test world or new mods can be tried without touching the main world. He decided: new worlds have the whitelist on; one world is the **primary**, which can be renamed and handed to another world but not deleted; switching leaves the game stopped; a new world can start with another world's mod list. Promoting a mod list onto an existing world is deferred. Decisions marked "Accepted (planner)" are listed for review in the proposal's section 5.

In the UI and the API the thing is a **world**; "world profile" is its name in documents. A world here is more than the game's save file: it is a game data folder and its manager state.

| Story | ADRs |
|---|---|
| 31.1 The API Reads Every World Path From the Active World | ADR-2 |
| 31.2 The API Keeps a List of Worlds and Switches Between Them | ADR-1, ADR-3, ADR-5, ADR-6 |
| 31.3 The API Creates and Deletes Worlds | ADR-4, ADR-5, ADR-6 |
| 31.4 The Web Shows and Changes Worlds | ADR-7 |

## Facts Checked in the Code

- The manager runs one game process. `ServerService` is a module singleton (`get_server_service`, `services/server.py`) and starts `VintagestoryServer --dataPath {serverdata_dir}`. `Settings.serverdata_dir` is `/data/serverdata` (`config.py`).
- The data folder holds everything about the world: `Saves/default.vcdbs`, `Mods/`, `ModConfig/`, `Playerdata/` (`playerdata.json` with each player's `RoleCode`, `playerswhitelisted.json`, `playersbanned.json`, `playergroups.json`), `serverconfig.json`, `Logs/`, `Backups/`, `BackupSaves/`, `Cache/`, `Macros/`, `WorldEdit/`.
- Manager state is in `Settings.state_dir` (`/data/vsmanager/state`). It holds both global and per-world files:
  - per world: `mods.json` and `mods/<slug>/<version>/modinfo.json` (`services/mod_state.py`), `mod-updates.json` (`services/mod_updates.py`), `config-history/` (`services/config_files.py`), `pending-config-edits.json`, `entity_spawning.json`, `players/history.json` (`services/player_history.py`);
  - global: `api-settings.json`, `players/notes.json` (`services/player_notes.py`, keyed by player UID).
- `players/` holds both a per-world file (`history.json`) and a global one (`notes.json`).
- The download cache and the upload staging area are in `Settings.cache_dir` (`/data/vsmanager/cache`, `mods/` and `incoming/`). A mod is copied out of the cache into `{serverdata}/Mods`, so evicting the cache never breaks an installed mod. A disabled mod is the same file renamed `.zip.disabled`.
- Per-world services capture their paths when they are built: `ModService` (`services/mods.py`, module singleton, `state_dir`, `serverdata_dir/Mods`), `ModUpdateService` (singleton), `ServerService.player_access` and `.player_history` (built in `ServerService.__init__` from `serverdata_dir/Playerdata` and `state_dir/players`), `ConfigFilesService` (reads `settings.serverdata_dir` on each call, builds `ConfigHistory` once), `ConfigInitService`, `check_paths` (`services/server_config_paths.py`), log listing (`routers/console.py`), disk cleanup (`jobs/disk_cleanup.py`). About 70 references in 10 files.
- **The config template hard-codes the main world's folder:** `templates/serverconfig-template.json` has `"ModPaths": ["Mods", "/data/serverdata/Mods"]`, and the maintainer's live config has the same. Game 1.22.7 resolves a relative `ModPaths` entry against the **server install** (so `"Mods"` is the game's own folder, shared by every world), and a relative `SaveFileLocation` against the data folder; `null` means `{data}/Saves/default.vcdbs` (Epic 25 ADR-2). A config copied as it is would make a new world load the main world's mods folder.
- `ConfigInitService` writes `serverconfig.json` from the template and `VS_CFG_*` environment overrides when the file is missing; once it exists, the file is the source of truth.
- Durable writes follow `services/config_history.py` (temporary file, fsync, replace, fsync of the directory). Leftovers of interrupted installs are removed at start by `services/install_recovery.py`.
- `/data/server` holds one installed game version; `vsmanager/current_version` records it.
- The web's Game Server section has tabs `version`, `settings`, `files`, `mods`, `players`, `console` (`App.tsx`).

## ADR-1: A World Is a Data Folder and Its Manager State

**Status:** Accepted (planner)

1. **Registry.** `state_dir/worlds.json`, with a `version` field: the worlds, which one is active and which is primary. It is written durably. A missing file is created with the one world `main`, active and primary.
2. **Ids and names.** The existing world has the id `main`. Its first name is the game's `WorldConfig.WorldName` from its `serverconfig.json`, or `Main` when that is missing or breaks the name rules (maintainer, 2026-12-18). A new world's id is made from its name: `[a-z0-9][a-z0-9-]{0,31}`, unique, with a number added if needed. An id never changes. A name is 1 to 64 characters, no control characters, unique ignoring letter case.
3. **Folders.**

   | | `main` | any other world `<id>` |
   |---|---|---|
   | game data (`--dataPath`) | `/data/serverdata` (unchanged) | `/data/worlds/<id>` |
   | manager state | `/data/vsmanager/worlds/main` | `/data/vsmanager/worlds/<id>` |

   The main world's game data is not moved: worlds are large, and the README and backups name `/data/serverdata`.
4. **Per world:** `mods.json`, `mods/`, `mod-updates.json`, `config-history/`, `pending-config-edits.json`, `entity_spawning.json`, `players/history.json`, and the pending-restart state. **Shared:** `api-settings.json`, `players/notes.json` (a note is about a person, who is the same person in every world), the download cache, the game install, WS tokens, scheduler, metrics.
5. **Moving main's state, once.** At the first start that has worlds, each per-world file is moved from `state_dir` into `vsmanager/worlds/main/` by a rename. A file moves only when the destination does not exist yet. A missing file is skipped. When both exist, neither is touched and an error is logged. The registry records when the move is done. The move survives being interrupted at any point and can be repeated. `players/notes.json` stays where it is.
6. **An unreadable or newer-version registry** is kept as it is and never overwritten. The manager runs with `main` active, refuses every world change with 502 `WORLDS_INVALID`, and logs an error. `GET /worlds` answers the same 502, so the web can say so.
7. World ids and names are not personal data and may be logged.

## ADR-2: Every Per-World Path Comes From the Active World

**Status:** Accepted (planner)

1. A `World` value (id, name, data folder, state folder) and one way to get the active one. Every per-world use of `Settings.serverdata_dir` and `Settings.state_dir` goes through it. `Settings.serverdata_dir` is removed, so a use that was missed fails to type-check, not silently at run time. Global uses keep `Settings`.
2. Services that hold per-world paths (ADR-1 decision 4, and the services in the facts) are built for one world. A single `reset_world_services()` drops them all, and they are built again for the new world on next use. `ServerService` stays one object, because there is one game process; its `player_access` and `player_history` are rebuilt.
3. **Story 31.1 changes no behaviour.** It does this with `main` only, still reading `state_dir` for per-world files. Story 31.2 adds the registry and the move (ADR-1 decision 5).
4. The file manager, the config file editor and the log listing work inside the active world's data folder only. No path reaches `/data/worlds` or another world.
5. Only the active world's folders are created at start (`ensure_data_directories`), so a deleted world's folder does not come back.

## ADR-3: Switching

**Status:** Decision 3 by the maintainer (2026-12-17); the rest Accepted (planner)

1. `POST /worlds/{id}/activate`, Admin. It is refused with 409 `WORLD_SWITCH_BLOCKED` and a `reason` (`game_running`, `lifecycle_busy`, `install_running`, `mod_operation`, `world_creating`) unless the game is stopped and nothing is being started, stopped, installed or created. A target that is `creating` or `failed` is refused the same way with the reason `world_not_ready` (added in Story 31.2, accepted by the maintainer 2026-12-18). Activating the active world answers 200 and changes nothing.
2. Under the lifecycle lock: check, write the registry, `reset_world_services()`, clear the pending-restart state, release. If the registry cannot be written, nothing changes.
3. **The game stays stopped after a switch.** A switch never starts it.
4. The console keeps its lines, and the manager adds one: `Switched to world "<name>"`.
5. Scheduled jobs act on whatever world is active when they run: a scheduled restart restarts the game that runs, the mod update check looks at the active world's mods, and disk cleanup prunes the active world's `Backups/`.
6. Activation refuses with 409 `WORLD_PATHS_SHARED` a world whose `serverconfig.json` names another world's folder in `ModPaths` or `SaveFileLocation` (ADR-4 decision 6). This catches a hand edit.

## ADR-4: Creating a World

**Status:** Decision 5's whitelist and decision 7's mod list by the maintainer (2026-12-17); the rest Accepted (planner)

1. `POST /worlds`, Admin, with `name` and `start_from`: `blank`, `mods` (with another world's mods) or `copy` (a full copy), and for `mods` and `copy` a `source` world. Options: `seed` (blank and mods), `copy_mod_config` (mods, default true), `copy_players_from` (a world id, blank and mods, default none). It answers 202 with the new world in state `creating`, and the work runs in the background. One creation at a time (409 `WORLD_BUSY`).
2. **Sources.** `copy` needs a stopped source: the active world while the game runs is refused with 409 `WORLD_SOURCE_RUNNING`, since the save is being written. `mods` may copy from the running world, because mod files are only read when the game starts, but not during a mod operation on it (409 `WORLD_BUSY`).
3. **Space.** The size to copy is measured first. Creation is refused with 409 `WORLD_DISK_SPACE` when free space is below that plus 1 GiB.
4. **All or nothing.** The work is done in `/data/worlds/.incoming-<id>/` and `/data/vsmanager/worlds/.incoming-<id>/` and renamed into place at the end. On failure both are removed and the world is listed as `failed` with an error code, until it is deleted. At start, leftover `.incoming-*` folders are removed and a world still `creating` becomes `failed`. No other world is changed at any point.
5. **The new `serverconfig.json`** (blank and mods) starts from the primary world's file, or from the template with its `VS_CFG_*` overrides when the primary has none, so the port, password and roles carry over. Then: `WorldConfig.WorldName` is the world's name, `Seed` is the one given or `null`, `SaveFileLocation` is `null`, **`WhitelistMode` is on**, and `ServerName` is the primary's followed by ` - <name>`, so players can see which world they joined. A full copy keeps the source's file and changes only `ServerName`, `WhitelistMode` and the paths.
6. **No world names another world's folder.** In `ModPaths`, an entry that resolves inside the source's (or the primary's) data folder is rewritten to the same place in the new world, as an absolute path (for example `/data/serverdata/Mods` becomes `/data/worlds/<id>/Mods`). An entry inside any other world's folder is dropped. Any other entry, such as `Mods` (the game's own folder), is kept and shared. A `SaveFileLocation` inside the source is rewritten to the same relative place. One outside every world (a custom absolute path) refuses a full copy with 409 `WORLD_SAVE_OUTSIDE`, because that save cannot be copied safely. The result is checked again before the world becomes `ready`.
7. **What is copied:**
   - `blank`: the config (decision 5). With `copy_players_from`, that world's `playerswhitelisted.json`, `playersbanned.json` and `playerdata.json` (roles); otherwise none of them, so the whitelist is on and empty.
   - `mods`: as blank, plus the source's manager mods folder (`.zip` and `.zip.disabled` files), its `mods.json` and `mods/`, so each mod keeps its enabled state, and with `copy_mod_config` its `ModConfig/`. `mod-updates.json` is not copied; the next check builds it. Mods in shared folders such as the game's own are not copied, because every world loads them already. Files come from the source world's folder, not the download cache, which may have evicted them.
   - `copy`: the source's data folder except `Logs/`, `Cache/`, `Backups/` and `BackupSaves/`, and its manager state except `players/history.json`, `config-history/` and `pending-config-edits.json`.
8. A new world has no player history. Player notes are shared, so they show in every world.

## ADR-5: Primary, Rename and Delete

**Status:** Decisions 1 and 2 by the maintainer (2026-12-17); the rest Accepted (planner)

1. Exactly one world is primary; at first that is `main`. `PATCH /worlds/{id}` with `{"primary": true}`, Admin, moves it, whatever is running. `{"primary": false}` is refused with 422: the primary is moved by naming another world.
2. The primary cannot be deleted. The header warns while another world is active (ADR-7). New blank and mods worlds take their config from it (ADR-4 decision 5).
3. `PATCH /worlds/{id}` with `{"name": "…"}` renames for display only. The id, the folders, `WorldName` and `ServerName` do not change.
4. `DELETE /worlds/{id}?confirm=<id>`, Admin. It is refused with 409 `WORLD_PROTECTED` for the primary, the active world or one being created, and with 422 when `confirm` is not the id. It removes the world's data folder and manager state. `main` can be deleted once it is no longer primary and not active; its id is never used again.
5. The folders are first renamed to `.deleting-<id>` and the entry is removed from the registry, then they are removed in the background. A crash never leaves half a world in the list. Leftovers are removed at start.

## ADR-6: The Worlds API

**Status:** Accepted (planner)

1. Routes under `/api/v1alpha1/worlds`. Reading takes any role; every change takes Admin (Monitor 403, no key 401).
2. `GET /worlds` answers `data`:

   ```json
   {
     "active": "main",
     "primary": "main",
     "worlds": [
       {
         "id": "main", "name": "Spring 2026",
         "active": true, "primary": true,
         "state": "ready", "error": null,
         "created_at": "2026-12-17T15:00:00Z",
         "source": { "start_from": "existing", "world_id": null },
         "size_bytes": 1830000000, "size_at": "2026-12-17T15:00:00Z"
       }
     ]
   }
   ```

   `state` is `creating`, `ready` or `failed`. `start_from` is `existing` (the world from before this epic), `blank`, `mods` or `copy`. Sizes are measured in the background after creation and when a world stops being active, never during a `GET`; `null` until first measured.
3. Error codes: `WORLD_NOT_FOUND` (404), `WORLD_NAME_INVALID` (422), `WORLD_NAME_TAKEN` (409), `WORLD_SWITCH_BLOCKED` (409, with `reason`), `WORLD_BUSY` (409), `WORLD_SOURCE_RUNNING` (409), `WORLD_SAVE_OUTSIDE` (409), `WORLD_PATHS_SHARED` (409), `WORLD_DISK_SPACE` (409), `WORLD_PROTECTED` (409), `WORLDS_INVALID` (502). Added in Story 31.2 and accepted by the maintainer (2026-12-18): `WORLD_PRIMARY_INVALID` (422, `{"primary": false}`), `WORLDS_WRITE_FAILED` (500, `worlds.json` could not be written; nothing changed). `WORLD_PATHS_SHARED`'s detail also has `setting` and `world_id`, the world it points into.
4. Every other route works on the active world, unchanged. No route takes a world id except `/worlds`.
5. Metrics: one gauge `vintagestory_active_world_info{world="<id>"} 1`. No other metric gets a world label.

## ADR-7: The Web

**Status:** Accepted (planner)

1. **Header badge.** The header always shows the active world's name. It is neutral for the primary world and in the warning colour, marked "Not primary", for any other world. It links to the Worlds page. At phone width the name is cut short with an ellipsis, and the full name is still available.
2. **Worlds page.** A new `Worlds` tab in Game Server (`/game-server/worlds`). Each world shows its name, Active and Primary marks, state (creating with a spinner, failed with the reason), created date, source and size. Admins get New world, Switch, Rename, Make primary and Delete; Monitor sees the list only.
3. **Switch dialog.** It names both worlds and says the game stays stopped. While the game runs, the button is "Stop and switch", with the number of players online, and it stops the game and then switches. A refusal shows its reason.
4. **New world dialog.** Name; Start from: Blank, Mods from… or Copy of…, with the source world; Seed (Blank and Mods); "Copy mod settings (ModConfig)" (Mods, on by default); "Copy whitelist, bans and roles from…" (Blank and Mods, none by default, with a note that the whitelist is otherwise on and empty). For Copy it says the source must be stopped, and the running world cannot be picked. While a world is being created the page shows it, and a failure shows the reason.
5. **Delete dialog.** It lists what is removed and enables Delete only once the world's name is typed. Primary and active worlds have no Delete.
6. After a switch, every cached query is refetched, so no page shows the old world's data.
7. Phone width as the other pages: no sideways scrolling, controls at least 44px.
