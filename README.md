# VintageStory Server Manager

A Docker image that runs a VintageStory dedicated server together with a web UI and API for managing it: start and stop the server, watch the console, install and update mods, and edit configuration without a shell.

## Artificial Intelligence Disclaimer

This project is developed with the assistance of AI coding tools (such as Claude Code, opencode, cursor, or similar). All AI-generated code is reviewed and tested before inclusion. While we strive for quality and correctness, users should evaluate the code independently for their specific use cases.

## Features

- **Server lifecycle:** install any stable or unstable VintageStory version, or [Stratum](#stratum), a server-side fork, start, stop and restart the server, and see its status, uptime and pending restarts
- **Worlds:** keep several worlds and run one at a time; create or reset a world with its play style, options and [height](#world-height), with the settings worldgen mods [recommend](#recommended-world-settings)
- **Console:** the live console, with history and command input, and the game's log files; search either with Ctrl+F or Cmd+F inside the console, and choose in its **View** menu whether lines are coloured by level and whether the game's markup is shown as styling or as raw text
- **Mods:** browse and search the mod database, install with compatibility checks, enable, disable and remove mods, see available updates, update one or all mods, and switch any mod to another release
- **Update alerts:** scheduled update checks with a count in the navigation and Dashboard, and optional webhook alerts (Discord or any HTTP receiver)
- **Configuration:** edit the game's JSON configuration files and server settings, and manage server files
- **Dashboard:** server status, player and resource metrics, disk space warnings
- **Scheduled jobs:** background tasks such as mod cache refreshes, daily scheduled restarts that warn players first, and a daily cleanup of old backups when you ask, with their status in the UI
- **API:** a versioned REST API (`/api/v1alpha1`) with Admin and Monitor (read-only) keys, health endpoints (`/healthz`, `/readyz`), Prometheus metrics (`/metrics`) and an OpenAPI document

## Installation

Releases are published as `ghcr.io/craquehouse/vintagestory-server`, tagged with their version (`0.1.0`), their minor version (`0.1`) and `latest`. The image is built for `linux/amd64`. Pin a full version so upgrades happen only when you choose; release notes are on the [GitHub releases page](https://github.com/craquehouse/vintagestory-server/releases) and in [`CHANGELOG.md`](CHANGELOG.md).

1. Download [`docker-compose.yaml`](docker-compose.yaml) and [`.env.example`](.env.example) into an empty directory, and rename `.env.example` to `.env`.
2. In `.env`, set `VS_API_KEY_ADMIN` to a long random value (`openssl rand -hex 32`). Optionally set `VS_API_KEY_MONITOR` for read-only access. Also set `VS_API_KEY` to the key the web UI should use (see [Security](#security)), or the web UI shows a set-up message instead of the app.
3. In `docker-compose.yaml`, replace `:latest` with the version you want, for example `ghcr.io/craquehouse/vintagestory-server:0.1.0`.
4. Start it:

   ```bash
   docker compose up -d
   ```

5. Open `http://<host>:8080`, go to **Game Server → Installation** and install a VintageStory version (the item is called **Version** once a server is installed). Game data, mods and manager state live in `./data`. Mod archives copied into or deleted from `data/serverdata/Mods` by hand are picked up as described in [Mods added by hand](#mods-added-by-hand).

**Interrupted installations.** An installation or update works in a hidden `.server-staging-*` folder in the data directory and replaces `data/server` only once the new version is complete. If the manager is stopped in the middle, the next start puts the earlier or the new version in place, with the right version shown, and then removes the folder. If it cannot tell which version a server is, it keeps the files and logs the reason (`install_recovery_incomplete`). Your world, configuration and mods in `data/serverdata` are never touched. A failed update keeps the installed version, and the **Version** page shows why it failed.

### Security

The web UI receives its API key from the server at runtime (`/config.js`): the value of `VS_API_KEY`. There is no fallback: with `VS_API_KEY` unset, the page shows what to set instead of the app. **Anyone who can load the web UI receives that key.** Set it to the Monitor key for a read-only web UI (recommended). Setting it to the Admin key means everyone who can load the page has full access, including the game server password, and the API logs a warning at every start. Keep port 8080 on a trusted network or put it behind a reverse proxy with authentication, and terminate TLS there; that is the way to use the Admin key in the page safely. The image itself contains no key.

**Content-Security-Policy.** The web UI's pages are sent with a Content-Security-Policy, so a script injected into a page does not run, and the pages cannot be shown in a frame. `VS_CSP_MODE=report-only` sends the policy as a report only (the browser logs what it would block) and `off` sends none; both also allow framing again. Use them only when a reverse proxy injects its own scripts or styles into the page, or a dashboard frames the web UI. `VS_DEBUG=true` serves the API documentation at `/docs`, so leave it off outside development.

**Mod database address.** `VS_MOD_DB_URL` replaces `https://mods.vintagestory.at` as the address the manager asks for mod listings and downloads mod files from. It is for a mirror of the same database, or for tests. The game server runs the mod files that come from that address, so point it only at a server you trust. An address other than the default is logged at every start as `mod_db_url_overridden`. It must serve the same database, because the download cache and the records of installed mods are kept by the database's IDs. Mod images still load only from `moddbcdn.vintagestory.at`, and links to mod pages still go to `mods.vintagestory.at`.

**What a Monitor key can read.** In the file manager, a Monitor key sees the configuration files in the root of the server data directory and under `ModConfig` only; saves, backups, logs and player data are for the Admin key. Values under key names that look like secrets (password, token, secret, API key, webhook and similar), `StartupCommands`, URLs that contain a user name or password, and Discord webhook URLs are shown as `[redacted]`, and a file that is not valid JSON is not shown at all. A secret stored under another key name (for example `Key1`) is not recognised, so give Monitor keys only to people you would show your mod configuration to.

### Upgrading

1. Read the release notes for every version between yours and the new one.
2. Change the image tag in `docker-compose.yaml`.
3. Pull and restart:

   ```bash
   docker compose pull
   docker compose up -d
   ```

Your data in `./data` is kept. The running version is shown in the sidebar and reported by `/healthz` (`data.version`).

### Stopping and restarting the container

When the container is stopped or restarted (`docker stop`, `docker restart`, `docker compose down`, or `docker compose up -d` with a new image), the manager first stops a running game server the normal way, so the game saves the world, and then exits. It gives open requests up to 1 second to finish, then waits up to 8 seconds for the game to stop (a save usually takes about a second) and then ends it. Docker gives a container 10 seconds by default before it kills it, which is enough: do not make it shorter (`docker stop -t`, `stop_grace_period` in a compose file). On Kubernetes, keep `terminationGracePeriodSeconds` at 10 or more (the default is 30). A shorter grace period, `docker kill`, or a crash or power loss of the host can still lose what changed since the game's last autosave. Whether the game server starts again with the container depends on the auto-start setting.

### Verifying an image

Each release image has signed build provenance and an SBOM attestation, created by the release workflow. With the [GitHub CLI](https://cli.github.com):

```bash
# Build provenance: built by this repository's release workflow
gh attestation verify oci://ghcr.io/craquehouse/vintagestory-server:0.1.0 --owner craquehouse

# SBOM attestation (SPDX)
gh attestation verify oci://ghcr.io/craquehouse/vintagestory-server:0.1.0 --owner craquehouse \
  --predicate-type https://spdx.dev/Document/v2.3
```

The SBOM file is also attached to each GitHub release (`sbom.spdx.json`).

### Configuration

Set these in `.env` (see [`.env.example`](.env.example) for all of them). The game version, and whether to run Vintage Story or [Stratum](#stratum), are chosen in the UI, under **Game Server → Installation**.

| Variable | Required | Description |
|---|---|---|
| `VS_API_KEY_ADMIN` | Yes | Admin API key (full access) |
| `VS_API_KEY_MONITOR` | No | Read-only API key |
| `VS_API_KEY` | For the web UI | Key the web UI uses. Unset: the web UI shows a set-up message. Set it to the Monitor key (read-only) or the Admin key (full access); any other value logs a warning at start-up and the UI cannot sign in |
| `VS_DEBUG` | No | Verbose, human-readable logs; also serves the API documentation at `/docs` and the RBAC test routes, so it is for development (`false`) |
| `VS_LOG_LEVEL` | No | Level of the API's log lines: `DEBUG`, `INFO`, `WARNING` or `ERROR`, any letter case. Unset: `DEBUG` with `VS_DEBUG=true`, `INFO` otherwise. It changes only the level, nothing else that `VS_DEBUG` does. Turning debug logging on in the web UI gives `DEBUG`; turning it off returns to this level. uvicorn's own lines are not affected. Any other value stops start-up |
| `VS_CSP_MODE` | No | How the web UI's Content-Security-Policy is sent: `enforce`, `report-only` or `off` (`enforce`). Any other value stops start-up |
| `VS_MOD_DB_URL` | No | Base address of the mod database (`https://mods.vintagestory.at`). Set it only to use a mirror of the same database; mods are downloaded from this address. Must be an `https` URL with a host and nothing else; `http` is accepted only with `VS_DEBUG=true`. Any other value stops start-up |
| `VS_CORS_ORIGINS` | No | Allowed browser origins for a separately hosted UI |
| `VS_DATA_DIR` | No | Data directory inside the container (`/data`); change it only with a matching volume mount |
| `VS_CONSOLE_HISTORY_LINES` | No | Console lines sent when a client connects without asking for a number (`100`); the web UI asks for 2000 |
| `VS_DISK_SPACE_WARNING_THRESHOLD_GB` | No | Free space below which the health check warns (`1.0`; `0` turns the fixed threshold off). Negative values stop start-up |
| `VS_MOD_CACHE_MAX_SIZE_MB` | No | Size of the downloaded-mods cache before old files are evicted (`500`; `0` turns eviction off) |
| `VS_MOD_UPLOAD_MAX_MB` | No | Largest mod file an upload or a link install takes (`200`) |
| `VS_MOD_URL_PRIVATE_HOSTS` | No | Hosts a link install may reach on a private network, comma-separated, for example a Forgejo on your LAN (empty) |
| `TZ` | No | Time zone of the container, for example `Europe/Berlin` (UTC when unset). Scheduled restarts follow it; log timestamps stay in UTC |

**Entity Spawning.** Game 1.22.7 keeps Entity Spawning in the world save, not in `serverconfig.json`, so the manager asks the running game for it once the server is ready and changes it through the server console. While the server runs, Game Settings shows the game's value; while it is stopped, the last value the game reported, read-only, with when it was reported ("Not known yet" before the first start). A change while the server is stopped or still starting is refused (`409 SETTING_NEEDS_RUNNING_SERVER`); a change the game does not confirm within 5 seconds answers `502`. With `VS_CFG_ENTITY_SPAWNING=true` or `false` set, the manager applies it through the console after every start and the setting cannot be changed in the UI; it is never written to `serverconfig.json`. The last value is kept in `vsmanager/worlds/<world>/entity_spawning.json`, for each world.

**Game settings that need a restart.** `Port`, `Ip` and a cleared server description take effect only when the game server starts. If you change one while the server runs, the manager keeps the change in `vsmanager/worlds/<world>/pending-config-edits.json` and writes it to `serverconfig.json` again after the server stops and before every start (the Start and Restart buttons, scheduled restarts and auto-start), because the game rewrites `serverconfig.json` with its own values when another setting is changed live. Until the server stops, the Game Settings page shows the game's value; "Restart required" shows while the running game has not loaded the change, and goes away when the server stops, since the next start loads it. A change made while the server is stopped needs no restart. If the manager itself restarts in the meantime, it writes the change when it starts and does not show "Restart required" again; the next start still uses the change.

### Scheduled restarts

The API setting `scheduled_restart_times` holds daily times as `HH:MM` (24-hour) in the container's time zone (`TZ`); it is empty by default. Example with an Admin key:

```bash
curl -X POST http://<host>:8080/api/v1alpha1/config/api/settings/scheduled_restart_times \
  -H "X-API-Key: <admin key>" -H "Content-Type: application/json" \
  -d '{"value": ["04:00", "16:00"]}'
```

`{"value": []}` turns them off. Up to 24 times, at least 16 minutes apart; duplicates are dropped and the list is stored sorted.

- Players are warned with `/announce`: `Server restarts in 15 minutes`, `in 5 minutes`, `in 1 minute`; then the game server restarts the way the Restart button does, whether or not players are online.
- A stopped server is never started. If it is not running when the warnings start or stops during them, nothing more is announced. If a start, stop, restart, install or uninstall is in progress at the restart time, the restart is skipped. Skips are logged as `scheduled_restart_skipped` with the reason.
- Removing a time during its warnings cancels that restart; players are not told. Deleting a `scheduled_restart_HHMM` job in Scheduled Jobs also cancels a restart in its warnings, and that time then has no job until the setting is saved again or the API restarts.
- A time less than 15 minutes ahead when it is saved first runs the next day. The same holds when the API (or the container) starts less than 15 minutes before a time: that day's restart does not happen.
- Each time is a `scheduled_restart_HHMM` job in **Settings → Scheduled Jobs**; its next run is the first warning, 15 minutes before the restart, shown in your browser's time zone.
- With a time zone that has daylight saving, a restart whose first warning falls in the hour the clocks change runs late or not at all when they go forward and twice when they go back; choose times outside that hour.

### Worlds

The manager can keep several worlds and runs one at a time, so a test world or new mods can be tried without touching the main one. Each world has its own game data (save, mods, mod settings, `serverconfig.json`, whitelist, bans and roles) and its own manager state (mod list, config history, pending game settings, Entity Spawning, player history). Player notes, API settings, the mod download cache and the installed game are shared by every world.

The world from before this feature is `main`. Its game data stays in `serverdata/`; other worlds keep theirs in `worlds/<id>/`. Each world's manager state is in `vsmanager/worlds/<id>/`: at its first start, this version moves main's from `vsmanager/state/` to `vsmanager/worlds/main/`, once, by renaming the files. `vsmanager/state/` keeps what every world shares (`api-settings.json`, `players/notes.json`) and `worlds.json`, the list of worlds.

In the web UI, the header shows the active world on every page, beside the server status: plain for the primary world, and in the warning colour marked "Not primary" for any other, so a test world is not mistaken for the main one. It links to the Worlds page under Game Server, which lists every world with its state (creating, failed with the reason), created date, source and size. With the Admin key it offers New world (Blank, Mods from… or Copy of…, with the options below), Switch (while the game runs the button is "Stop and switch": it stops the game, then switches, and the game stays stopped), Rename, Make primary, and Delete, which asks you to type the world's name; the primary and the active world have no Delete. A Monitor key sees the list only. After a switch, from this page or through the API, every page shows the new world's data without a reload.

`GET /api/v1alpha1/worlds` (any key) lists the worlds, which one is active and which one is the primary. With the Admin key:

- `POST /api/v1alpha1/worlds/{id}/activate` switches to a world. It works only while the game server is stopped and nothing is starting, stopping, installing or changing mods; otherwise it answers `409 WORLD_SWITCH_BLOCKED` with the `reason`. The game server stays stopped after the switch, "Restart required" is cleared, and the console shows `Switched to world "<name>"`. Every other page then shows the new world. A world whose `serverconfig.json` points into another world's folder (in `ModPaths` or `SaveFileLocation`) is refused with `409 WORLD_PATHS_SHARED`. Every start and restart checks the same again, since the file may have been edited since: such a world is not started (`409 WORLD_PATHS_SHARED` with the `setting` and the other `world_id`), and a restart is refused before the running game is stopped. A world made by hand with no `serverconfig.json` gets, at its first start, the config a new blank world would get (the primary's, its own name, no seed, its own paths), not the template, which names main's folders; `main` still gets the template.
- `PATCH /api/v1alpha1/worlds/{id}` with `{"name": "..."}` renames a world. Only the name shown changes, not its folders or `serverconfig.json`. `{"primary": true}` makes it the primary world, the one the others are tests of and the one new worlds take their settings from; `{"primary": false}` is refused, since the primary moves by making another world primary. A world that is being created or failed cannot be made primary (`409 WORLD_BUSY`).
- `POST /api/v1alpha1/worlds` creates a world, with `name` and `start_from`. It answers `202` at once with the world in state `creating`; it becomes `ready`, or `failed` with an `error` code, when the work is done. `GET /worlds` shows how it stands.
  - `blank`: a new world with the primary's `serverconfig.json` (port, password, roles and the rest), its own `WorldName`, the `seed` you give or a random one, and the default save.
  - `mods`: the same, plus the mods of the `source` world: every `.zip` and `.zip.disabled` in its `Mods` folder with its mod list, so each mod stays enabled or disabled, and its `ModConfig` folder unless `copy_mod_config` is `false`. The source may be running, but not in the middle of a mod change (`409 WORLD_BUSY`). Mods in folders every world shares, such as the game's own `Mods`, are not copied, since every world loads them already.
  - `copy`: a full copy of a stopped `source` world, without its `Logs`, `Cache`, `Backups` and `BackupSaves`, player history, config history and pending game settings. Copying the running world answers `409 WORLD_SOURCE_RUNNING`, and while the active world is being copied the game server cannot be started. A world whose save (`SaveFileLocation`) is outside its folder cannot be copied (`409 WORLD_SAVE_OUTSIDE`).

  For `blank` and `mods`, `play_style` (a play style code) and `world_options` (option code to value) shape the new world, from the lists `GET /world-options` gives: a dropdown's value as a string, a bool as `true` or `false`. A chosen play style sets `PlayStyle`, `PlayStyleLangCode` and `WorldType` as the game's own create screen does, and replaces every option the game lists in the primary's `WorldConfiguration` with the play style's values; `world_options` then go on top. Options the game does not list, such as a mod's, are kept. The world's size is `worldWidth` and `worldLength`, which the game reads when it makes the save; the top-level `MapSizeX`/`MapSizeZ` are left as they are. A play style, option or value the installed game does not offer answers `422 WORLD_OPTION_INVALID` with the `field`; either field without an installed game whose options can be read answers `422 WORLD_OPTIONS_UNAVAILABLE`; a `copy` takes neither. The game reads them when it makes the world's save, at its first start.

  Every new world has the whitelist on (`WhitelistMode` 2), and its `ServerName` is the primary's (or the source's) followed by ` - <name>`, so players can see which world they joined. For `blank` and `mods`, `copy_players_from` copies that world's whitelist, bans and roles; without it the whitelist is empty. Paths in `ModPaths` and `SaveFileLocation` that point into the source's folder are pointed at the new world's, ones that point into another world are dropped, and ones elsewhere (such as `Mods`, the game's own folder) are kept. Player notes show in every world; a new world has no player history. One world is created at a time (`409 WORLD_BUSY`), and creation is refused with `409 WORLD_DISK_SPACE` unless the free space is at least what will be copied plus 1 GiB. The world is put together in a `.incoming-<id>` folder and renamed into place at the end, so a failure, or a manager stopped part way, leaves nothing half made and changes no other world; the next start removes the leftovers and marks the world `failed` (`interrupted`).
- `DELETE /api/v1alpha1/worlds/{id}?confirm=<id>` deletes a world's game data and manager state. The primary world, the active world, and a world being created or copied from cannot be deleted (`409 WORLD_PROTECTED`); a `confirm` that is not the id answers `422 WORLD_CONFIRM_MISMATCH`. The folders are renamed to `.deleting-<id>` before the world leaves the list and are removed in the background; the next start finishes a delete the manager could not. `main` can be deleted once it is neither primary nor active, and its id is not used again.
- `POST /api/v1alpha1/worlds/{id}/reset` with `{"confirm": "<id>"}` resets a world: its save is taken away, so the game makes a new world at its next start, and the world keeps its mods, mod settings, `serverconfig.json`, whitelist, bans, roles, logs and player history. Any world can be reset, the primary included. The save and its `-wal`, `-shm` and `-journal` files move into the world's `BackupSaves/` folder as `<name>-before-reset-<UTC time>.vcdbs` (the answer's `old_save`), which disk cleanup never touches; with `"keep_old_save": false` they are deleted. `Cache/` is emptied, and the Entity Spawning value the game last reported is forgotten, since it lived in the old save. `seed` left out keeps the world's seed, `null` lets the game choose one, and a string sets it; `play_style` and `world_options` work as for a new world. A changed seed or option is saved like an edit of `serverconfig.json`, so the world's config history keeps the text it replaced. Resetting the active world needs the game server stopped and nothing starting, stopping, installing or changing mods, and no world may be being created from or into the world being reset: otherwise `409 WORLD_RESET_BLOCKED` with the `reason`, and nothing changes. A `confirm` that is not the id answers `422 WORLD_CONFIRM_MISMATCH`, and a world whose save is outside its folder `409 WORLD_SAVE_OUTSIDE`. If a step fails part way, the answer is `500 WORLD_RESET_FAILED` with the `step`, and resetting again finishes the job. The world's `reset_at` in `GET /worlds` says when it was last reset, and the console shows `World "<name>" was reset` for the active world.

If `worlds.json` is damaged or comes from a newer version of the manager, it is left as it is, `main` runs, and the worlds routes answer `502 WORLDS_INVALID` until you repair it or move it away.

`GET /api/v1alpha1/world-options` (any key) lists the installed game's play styles and world options, as the game's world creation screen shows them: each option with its category, allowed values, default and English label (from the game's `assets/game/lang/en.json`). The game keeps them inside its own mod assemblies (`Mods/VSSurvivalMod.dll`, `VSCreativeMod.dll`), so the list follows the installed version and is read again after a game install or update. Without an installed game, or when its assemblies hold no options, it answers `available: false` with a `reason`. It also answers the primary world's current `PlayStyle`, `PlayStyleLangCode`, `WorldType` and `WorldConfiguration` from its `serverconfig.json`. The game reads `WorldConfiguration` only when it creates a world's save, so these are the values a new world would start from, not necessarily the ones the running world uses.

To move a tested mod set onto the active world (switch to the primary first, then copy from the test world), `GET /api/v1alpha1/mods/compare?from=<id>` (any key) compares the active world's mods with another ready world's, matched by mod ID: each difference is `added` (only in the other world), `removed` (only in the active world), `version` or `enabled`, with both sides' version, enabled state and source, and a `fingerprint`. The other world's list is read as a rescan of it would find it, without changing that world. `POST /api/v1alpha1/mods/copy-from` (Admin key) with `from`, that `fingerprint`, the `slugs` to change and `copy_mod_config` (default `false`) makes the chosen mods match the other world, using its own files and keeping their source, link and asset ID; with `copy_mod_config` its `ModConfig` files overwrite the active world's and none is deleted. If either list changed since the comparison it answers `409 MODS_CHANGED` and changes nothing; it is refused while another mod operation runs (`409 MODS_BUSY`) or a world is being created from the active world (`409 WORLD_BUSY`). It works while the game runs, which then needs a restart. It stops at the first change that fails and answers `200` with the changes made (`copied`) and the one that failed (`failed`); the mod list then matches the `Mods` folder.

### World height

A world's height is `MapSizeY` in its `serverconfig.json`. The New world dialog (Blank and Mods from…) and the Reset dialog have a **World height** field, prefilled with the world's current height, in steps of 32 from 32 to 16384; through the API it is `map_size_y` in `POST /api/v1alpha1/worlds` (not for `copy`) and `POST /api/v1alpha1/worlds/{id}/reset`, and `GET /api/v1alpha1/world-options` answers each world's current height. Any other whole number answers `422 WORLD_OPTION_INVALID` naming `map_size_y`, since the game breaks on a height that is not a multiple of 32 and caps anything above 16384 without saying so; a value that is not a whole number gets FastAPI's standard `422` validation error. The manager writes both the top-level `MapSizeY` and `WorldConfig.MapSizeY`, since a set `WorldConfig.MapSizeY` wins over the other at every start; a reset's height goes through the config history like its seed. The dialogs show the game's own warnings where its world creation screen warns (below 256 or above 384 for every play style but Creative Building, above 1024 for Creative Building) and a further one outside the heights the game's own screen offers (below 128, above 2048); the API accepts every height in the range all the same.

- **The game reads the height only when it makes a world's save.** Changing `MapSizeY` on a world that keeps its save does nothing, silently, for old and new chunks alike, and the config then disagrees with the world. Reset the world to give it a new height: a reset starts a new save, which takes the new height throughout.
- **A reset keeps the roles' spawn points.** `DefaultSpawn` and `ForcedSpawn` in the roles in `serverconfig.json` (and `serverroles.json` under Stratum) stay as they were, as with a new seed. A lower height can leave such a point above the new world's top; clear or move it after the reset.

### Recommended world settings

Some worldgen mods are built for other world settings; Terra Prety, for example, asks for a height of 448, a landform scale of 300% and no upheaval. `GET /api/v1alpha1/worldgen-recommendations?world=<id>` (any key) answers the recommendations for that world's installed mods, enabled or not, each with the mod's installed version; without `?world`, the whole list. In the New world dialog (Mods from…, with the source world's mods) and the Reset dialog, each shows as "Recommended by <mod>" with its settings in words, a link to the mod's page and **Apply**, which fills the fields; nothing is applied without it, and a Monitor key sees them without Apply.

- The manager ships the recommendations it knows (`templates/worldgen-recommendations.json` in the API package, starting with Terra Prety), each with the mod version it was checked against, since mods change their advice.
- **Your own:** put a file at `vsmanager/worldgen-recommendations.json` in the data directory (`/data/vsmanager/worldgen-recommendations.json` in the container), in the same shape: a JSON object of modid to `{"name", "source_url", "checked_version", "map_size_y", "world_options", "note"}`, with `map_size_y`, `world_options` (option code to value, as the game writes it: a dropdown's value as a string, a bool as `true` or `false`) or both. Its entries are added, and an entry with a shipped modid (any letter case) replaces the shipped one whole. `source_url` must be an `http` or `https` address. It is read on every request, so an edit shows at once. A file that cannot be read, is not JSON or not an object, is a link, or is larger than 1 MiB is reported in the answer's `override_error` and logged as `worldgen_recommendations_override_invalid`, and the shipped entries are still served; an entry that does not fit is left out and named the same way, and your other entries are still served.
- Each entry is checked against the installed game's options: an option the game does not list, a value it does not allow, or a height that is not a multiple of 32 from 32 to 16384 is left out of that entry and listed under `ignored` with the reason (a height that is not a whole number leaves the entry out, as one that does not fit), and shown in muted text. Without an installed game every option is ignored and the height stays.
- When two of a world's mods recommend different values for one setting, the answer lists each value with its mod under `conflicts`, and the dialogs show them under a warning with Apply per mod. The manager never picks one.

### Stratum

[Stratum](https://stratumvs.dev) ([source](https://github.com/StratumServer/Stratum), MIT) is a server-side fork of Vintage Story built for performance; players join it with the normal game. The manager installs either Vintage Story or Stratum, and every world runs the installed one.

- **Installing and switching.** On **Game Server → Installation** (or **Version**), choose **Vintage Story** or **Stratum** above the version list, or in the install dialog, which lists that build's versions. Through the API it is `POST /api/v1alpha1/server/install` with `"build": "stratum"` and a Stratum version (`1.22.7-stratum.3`) or `stable`/`unstable`. The manager downloads the linux-x64 release from GitHub, checks it against the release's SHA-256 digest, lets Stratum fetch the matching Vintage Story base game and patch it in a staging folder (about 30 seconds and 350 MB), and swaps it in only when that worked, as for a Vintage Story install. Starting the game then needs no network. Switching between Vintage Story and Stratum is an install over the installed server: worlds, mods and configs are kept, and saves move between the two both ways.
- **Versions and updates.** The Version page and the Dashboard show "Stratum 1.22.7-stratum.3 (Vintage Story 1.22.7)"; `GET /api/v1alpha1/server/status` answers `build`, `build_version` and `version` (the base game version, which mod compatibility and the world options use). Stratum's releases come from GitHub (`GET /api/v1alpha1/versions?build=stratum`), read at most every 5 minutes by the version check job and kept, so a GitHub outage or rate limit keeps the last list. With Stratum installed, an update is a newer Stratum release on the installed channel (pre-releases only for one installed from the unstable channel); a newer Vintage Story is shown as information ("Vintage Story 1.22.8 is out; Stratum has not caught up yet"), not as an update, since Stratum has to release a version for it first.
- **Each world's own Stratum settings.** On a world's first start under Stratum, Stratum writes `stratum.json`, `stratum-commands.json` and `stratum-performance.json` into that world's folder (`serverdata/` or `worlds/<id>/`), with its defaults. Edit them in **Config Files** while the server is stopped. A new world, a copy included, gets Stratum's defaults rather than its source's files.
- **Roles live in `serverroles.json` under Stratum.** Stratum also writes the roles into the world's `serverroles.json` on its first start, and from then on that file wins over the roles in `serverconfig.json` (Stratum keeps `serverconfig.json`'s in step when it saves). On a switch from Vintage Story to Stratum, or a Stratum install with no server installed, the manager renames each world's leftover `serverroles.json` to `serverroles.json.bak` (replacing an older one), so roles changed since are not overwritten by an old copy; an update from one Stratum release to another leaves it alone. Stratum also rewrites `serverconfig.json` without null-valued keys.
- **Update check and anonymous stats, both on by default.** Each world's `stratum.json` turns on Stratum's own update check (`UpdateChecker`: asks GitHub at start and every 12 hours; the manager's own version list is separate) and its anonymous server stats (`ServerStats`: a report to `https://my.stratumvs.dev/stratum-stats.php` at start and every 30 minutes with a random per-world server ID, the Stratum and game versions, the player counts and limit, the operating system and the time; no player names, IP addresses or server name in the report, though the receiving server sees your public IP address as with any request). The manager leaves `stratum.json` as Stratum writes it. To turn either off, stop the server and set `"Enabled": false` under `UpdateChecker` or `ServerStats` in each world's `stratum.json` (the console line at start says which file); a new world needs it set again after its first start under Stratum. Stratum creates the server ID even with the report off.

### Logs and disk use

Who rotates what:

| What | Who | How |
|---|---|---|
| The game's logs, `serverdata/Logs/server-*.log` | The game | At every start it moves the previous run's logs into `serverdata/Logs/Archive/<start time of that run>/` and begins new files. It keeps at most 5 archives, deleting the oldest itself. It also splits a file after `LogFileSplitAfterLine` lines (a game setting in `serverconfig.json`, 500000 by default). The manager does not touch `Logs/` |
| `/genbackup` files, `serverdata/Backups/` | The manager, only when `backup_keep_count` is above 0 | Daily cleanup (below) |
| The world, `serverdata/BackupSaves/`, mods, player data | Nobody | Never deleted by the manager |
| The manager's own log (standard output) | Docker or Kubernetes | Docker's `json-file` log driver options, or your Kubernetes log rotation |

Every day at 03:00 in the container's time zone (`TZ`), the `disk_cleanup` job keeps only the newest `backup_keep_count` files in `serverdata/Backups/` and deletes the older ones, newest by modification time. The default, 0, keeps all, so nothing is deleted until you set a limit. It runs whether or not the game server is running, logs each deletion (`disk_cleanup_deleted`) and a summary (`disk_cleanup_finished`), and is listed in **Settings → Scheduled Jobs**. If the API is not running at 03:00, that day's cleanup is skipped.

`backup_keep_count` is an API setting from 0 to 1000. Example with an Admin key:

```bash
curl -X POST http://<host>:8080/api/v1alpha1/config/api/settings/backup_keep_count \
  -H "X-API-Key: <admin key>" -H "Content-Type: application/json" \
  -d '{"value": 10}'
```

A change applies at the next run. `{"value": 0}` keeps every backup again.

The cleanup never touches `BackupSaves/` (the game's own world backups), the world in `Saves/`, mods, player data, anything in `Logs/`, directories inside `Backups/`, anything reached through a symbolic link, or anything outside `Backups/`.

To rotate the manager's own log, set Docker's log options on its service, for example in your compose file:

```yaml
services:
  manager:
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "5"
```

### Config files

**Game Server → Config Files** shows the `.json` files in the server's data directory (`serverdata`). An Admin key sees every folder. A Monitor key sees the top level and `ModConfig`, with secrets such as passwords replaced by `[redacted]`.

Files are read as [JSON5](https://json5.org/), the relaxed JSON that the game's own reader also accepts: `//` and `/* */` comments, trailing commas, single-quoted strings and unquoted keys. JSON5 and the game's reader differ in small ways, so a file the viewer reads may still be refused by the game or a mod. Check the server log after changing a file.

A file that cannot be read shows the parser's message with the line and column of the error. An Admin key also sees the file's text below it.

An Admin key sees each file as its text, with its comments, and can edit it: open the file and press **Edit**. Editing is possible only while the game server is stopped, because the game and mods can write their config files while they run and would overwrite the change. The editor checks the text as you type and shows where an error is, and the file is saved exactly as typed, comments included. `serverconfig.json` is also read by the manager itself, so it must stay standard JSON: comments and trailing commas are refused there. If the file changed on disk after you opened it, the save is refused; reload it and make the change again. Unsaved changes are kept while you switch Settings tabs or visit another page, until the browser tab is closed or reloaded.

Each save keeps the text it replaced, in `vsmanager/worlds/<world>/config-history/` in the data volume (outside `serverdata`, so the game never loads it). Only saves made in the file browser or through the API are recorded, not changes by the game, mods, the Game Settings page or by hand. Each file keeps its newest 20 earlier versions by default: set `config_history_keep_count` (1 to 200) and `config_history_max_age_days` (0 to 3650; 0 keeps them whatever their age, and the newest is always kept). A lower limit applies when the file is next saved. If the earlier version cannot be kept, the save is refused, so every save can be undone. The API lists them at `GET /api/v1alpha1/config/history/{path}` and restores one with `POST /api/v1alpha1/config/history/{path}/restore` (Admin key, game server stopped). A restore is a save of the earlier text, so it follows the save's rules: for example, a UTF-8 byte order mark is kept only if the file has one now. Earlier versions are stored readable by the manager only, since config files can hold passwords.

**Mod and save paths.** `GET /api/v1alpha1/config/game/paths` (Admin or Monitor key) checks the paths in `serverconfig.json` that the game depends on: each `ModPaths` entry and the save file (`WorldConfig.SaveFileLocation`). For each it gives the path as written, the path the game uses, and a status. A relative `ModPaths` entry is relative to the game's install folder (`data/server`), so `"Mods"` is the game's own mods and `"../serverdata/Mods"` is `data/serverdata/Mods`; a relative save location is relative to `data`; no save location means `data/serverdata/Saves/default.vcdbs`. The check also names `data/serverdata/Mods`, where the manager installs mods (`manager_mods_folder`), and says whether it is one of the `ModPaths`: if it is not, the game loads none of them. Statuses that need a fix are `missing`, `not_a_directory`, `not_a_file`, `not_readable`, `not_writable` and `invalid` (a value of the wrong type). `not_installed` (the game's own mods folder before a game is installed) and `not_created_yet` (folders the game or the manager creates when first needed) are normal on a new install. **Game Server → Settings** shows a warning naming each problem, so you see it without calling the API. Use absolute paths such as `/data/serverdata/Mods` to avoid mistakes. If `serverconfig.json` is not valid JSON, Game Settings and this check answer with the parser's message and the line and column of the error.

### Mods from outside the mod database

A mod that is not on the mod database, or a patched build of one that is, can be installed from its `.zip` or from a link: with an Admin key, press **Add from file or link** on the **Installed** tab, then choose or drop the file, or paste the link. If a mod with the same mod ID is installed, the dialog says which version and offers to replace it.

Through the API, upload the file with `POST /api/v1alpha1/mods/upload?filename=<name>.zip`, with the file itself as the request body (for example `curl -H "X-API-Key: $KEY" --data-binary @mymod.zip "http://host:8080/api/v1alpha1/mods/upload?filename=mymod.zip"`). The file must be a zip with a `modinfo.json` that names a mod ID, a name and a version, and at most `VS_MOD_UPLOAD_MAX_MB` (200 MB by default). It is kept under the name given, which must end in `.zip` in lowercase, since the game loads only such files.

A mod can also be installed from a link that the manager downloads, such as a GitHub or Forgejo release asset or an S3 object or presigned URL: `POST /api/v1alpha1/mods/install-from-url` with `{"url": "https://..."}` (Admin key). The link must use `https` and must not contain a user name or password. The manager follows at most five redirects, ignores proxy settings, and stops a download that takes longer than 300 seconds or passes `VS_MOD_UPLOAD_MAX_MB`. It never connects to a host on a private or local network (including the Docker host, `localhost` and cloud metadata addresses), even after a redirect. To install from a server on your LAN, such as a self-hosted Forgejo, list its host name in `VS_MOD_URL_PRIVATE_HOSTS`; loopback and link-local addresses stay refused. The file is named as the server names it, else after the link, else `<modid>_<version>.zip`. The mod is listed as **Installed from a link**; the link is kept without its query string, so a presigned URL's signature is never stored.

If a mod with the same mod ID is installed, the upload or link install is refused and says which version is installed and where it came from; add `&replace=true` to the upload, or `"replace": true` to the link install, to replace it. A replace keeps the mod enabled or disabled as it was, and puts the original back if anything fails.

**Updates from GitHub and Forgejo releases.** A mod installed from a release asset link (`https://<host>/<owner>/<repo>/releases/download/<tag>/<file>.zip`) is checked for updates with the other mods: the update check asks the repo for its latest release (GitHub's API on `github.com`, `/api/v1` on any other host, which covers Forgejo and Gitea; drafts and pre-releases are skipped). The release's file is the `.zip` whose name matches the installed one apart from its version, or the only `.zip`. A newer tag (a leading `v` is ignored) is offered as an update; it is not verified against the game version, so **Update** asks you to confirm and **Update all** skips it. The update installs the release's file over the mod, keeping it enabled or disabled, and refuses a file of another mod ID. If no file matches, the mod says **No matching file**. GitHub answers 60 unauthenticated requests an hour per address, one per release mod per check; private repositories are not supported. Other links (S3, plain URLs) get no update offers.

An uploaded mod is listed as an **Uploaded file**. The mod database is never asked about it, even when its mod ID is also a mod there, so it gets no update offers and its version is never changed from the mod database: upload or link the newer file instead. While the game server runs, an upload or link install asks for a restart.

### Mods added by hand

Mod archives (`.zip`, or `.zip.disabled` for a disabled mod) copied into or deleted from `data/serverdata/Mods` by hand are picked up when the manager container starts, or at once with **Rescan** on the **Installed** tab (Admin key). A rescan is refused while a mod install, version change, update or update check runs; while the game server runs, a rescan that changed the list asks for a restart. A file replaced by hand under the same name keeps the listed version until it is reinstalled, or removed and added again.

A mod added by hand gets its mod database link at the next update check (**Check for updates**, or the scheduled check). A mod the mod database does not know is shown as a **Local mod**: it can be enabled, disabled and removed, and gets no update offers.

The manager imports only `.zip` mods. Source mods (`.cs` files) and unzipped mod folders in `data/serverdata/Mods` are left alone: the game loads them, but the manager does not list, update or delete them.

**Unused files.** With an Admin key, the **Installed** tab shows a notice when the mods folder holds files the manager does not use: names ending in `.tmp` or `.bak` (for example an editor's backup or a copy left by an interrupted transfer), archives without a readable `modinfo.json`, and a second archive of a mod that is already installed under another file (as an interrupted version change can leave). Each can be deleted after confirming. Nothing is deleted without asking, since such a file may be the only copy of a mod. Deleting an archive while the game server runs asks for a restart; deleting a `.tmp` or `.bak` file does not. The API lists them at `GET /api/v1alpha1/mods/unused-files` and deletes one with `DELETE /api/v1alpha1/mods/unused-files/{name}`.

### RiftLauncher modpacks

A [RiftLauncher](https://github.com/StratumServer/RiftLauncher) modpack is one `.json` file that lists mods by mod ID and version; RiftLauncher installs them from the mod database in one step. The **Installed** tab exports the active world's mods as one, and imports one from players or another server.

**Export modpack…** (any key) writes the active world's enabled mods, or only those that are not client-side, named after the world. Mods not from the mod database are left out, since RiftLauncher cannot fetch them; the dialog lists what is included and what is left out before anything is downloaded. Two extras are off unless you tick them: this server as a bookmark in the players' server list, which needs the server's **Public address**, set with an Admin key in **VSManager** settings, **API Settings** tab (the host name or IP players type to join, without the port; it is used for nothing else), and chosen `ModConfig` files (Admin key only). Config files can hold passwords or keys: read them before you share a pack. Through the API: `GET /api/v1alpha1/mods/modpack?variant=all|server&bookmark=true&configs=<key>`.

**Import modpack…** previews a picked file against the active world, matched by mod ID, before anything changes: mods to add, other versions (downgrades marked) and mods to enable start checked; mods the world has that the pack does not list, and the pack's settings files, start unchecked, so the default import adds to the world as RiftLauncher does, and ticking the removals makes the world match the pack. A version the mod database does not publish is offered as its newest compatible release; a mod not on the mod database cannot be chosen. Each settings file shows its changes against the file on disk. A file RiftLauncher would refuse shows why, and bookmarks or settings RiftLauncher would drop are reported. **Import** makes the checked changes and stops at the first that fails, saying what was done, what failed and what was not tried. A settings file it overwrites is first copied to `ModConfig/.modpack-backup-<UTC time>/`, so an import can be undone by hand. Dependencies are not installed: the result names the mods the new ones need and the world does not have enabled. If the world's mods changed since the preview, nothing is imported and the pack is previewed again. A Monitor key sees the preview and cannot import, and only an Admin sees the text of files on disk. Through the API: `POST /api/v1alpha1/mods/modpack/preview` with the file as the body, then `POST /api/v1alpha1/mods/modpack/import` (Admin key).

**New world → From a modpack…** (Admin key) makes a blank world with the pack's chosen mods and settings files, with the seed and world generation as for Blank (`POST /api/v1alpha1/worlds` with `start_from: "modpack"`). A mod that cannot be downloaded fails the creation and leaves nothing behind; the Worlds page names it, and lists what a ready world's mods lack.

### Whitelist

Since game 1.20 a dedicated server lets only whitelisted players join. The manager reads the game's whitelist (`data/serverdata/Playerdata/playerswhitelisted.json`) at any time, whether or not the game server runs: `GET /api/v1alpha1/players/whitelist` (Admin or Monitor key) lists each entry's `name`, `uid` and `expired` (an expired entry no longer lets the player join).

With an Admin key, `POST /api/v1alpha1/players/whitelist` with `{"name": "..."}` whitelists a player and `DELETE /api/v1alpha1/players/whitelist/{name}` removes one. The manager sends `/whitelist add` or `/whitelist remove` to the running game and answers from its reply: `changed` is false when the player was already listed (or not listed). A name has 1 to 16 letters, digits, underscores or hyphens. The game looks up a player who has never joined through the Vintage Story auth server; a name it cannot find answers 404 `PLAYER_NOT_FOUND`, which is also the answer when the auth server cannot be reached. While the game server is stopped or still starting, a change answers 409 `PLAYER_COMMAND_NEEDS_RUNNING_SERVER`: the game keeps the list in memory and rewrites the file itself, so the manager never edits it.

**Whitelist mode.** Whether the list applies is the game's `WhitelistMode`: **Game Server → Settings → Player Settings → Whitelist Mode**, or `POST /api/v1alpha1/config/game/settings/WhitelistMode` with `{"value": "default"}`, `"off"` or `"on"` (Admin key). `default` is the game's default, which is on for a dedicated server; `off` lets anyone with the address (and the password, if set) join. While the server runs, the manager sends `/serverconfig whitelistmode` and waits up to 5 seconds for the game to confirm (`502` otherwise; `409` while it is still starting); while it is stopped, it writes `serverconfig.json` (stored as `0`, `1` or `2`) and the mode applies at the next start. `/whitelist on` or `off` typed in the console changes it too. `VS_CFG_WHITELIST_MODE` (`default`, `off`, `on`, or `0`, `1`, `2`) sets it when `serverconfig.json` is first created, like every `VS_CFG_*` variable, and the setting then cannot be changed in the UI.

### Players who have joined

`GET /api/v1alpha1/players` (Admin or Monitor key) lists the players who have joined the server, newest first, from the game's `data/serverdata/Playerdata/playerdata.json`: `name`, `uid`, `last_joined` (as the game writes it, `MM/dd/yyyy HH:mm` in the server's time), `online`, and whether each is `whitelisted` or `banned` (an expired entry does not count). A player who was only whitelisted or banned and never joined is not listed. The player names reach only callers of these routes: metrics and the dashboard still carry counts only, and the manager logs no player name.

### Who played, and for how long

The **Players** page lists everyone who has joined with when they were last seen and how long they played, sortable; a row opens to the recent sessions.

The manager records when players join and leave, from the lines the game writes to its console. `GET /api/v1alpha1/players/history` (Admin or Monitor key) returns `recording_since` and, for each player, `uid`, `name`, `online`, `online_since`, `first_seen`, `last_seen`, `session_count`, `total_seconds` and the newest 20 `sessions` (`joined_at`, and `left_at`, which is null while the player is online). Times are UTC. `uid` is null until the player is in the game's `playerdata.json`. Nothing is known about the time before recording began.

Sessions end when the player leaves and when the game server stops or crashes. If the manager itself is killed, they end at the last minute it was known to run, so a session can come out about a minute short.

Each world has its own records, in `vsmanager/worlds/<world>/players/history.json` in the data volume, readable by the manager only. Single sessions are deleted after 365 days; the totals stay. Players' network addresses are not stored, and the manager logs no player name or UID. If the file cannot be read, the manager keeps it as `history.unreadable-<time>.json` beside it and starts a new one.

### Bans

`GET /api/v1alpha1/players/bans` (Admin or Monitor key) reads the game's bans (`data/serverdata/Playerdata/playersbanned.json`) at any time: each ban's `name`, `uid`, `until` (null for a permanent ban), `reason` and `expired`. With an Admin key, `POST /api/v1alpha1/players/bans` with `{"name": "...", "reason": "...", "days": 7}` bans a player through the running game; without `days` the ban is permanent (the game's `/ban` for 1000 years, as `/hardban`, keeping the reason). The reason is one line of at most 200 characters; the game requires one, so the manager sends "No reason given" when it is empty. `days` is 1 to 3650. Banning a player who is already banned replaces the until date and reason. The game disconnects a banned player who is online, and refuses to ban one whose role is as high as the console's. `DELETE /api/v1alpha1/players/bans/{name}` unbans. The manager's own logs hold no player name or reason, but the commands it sends, with both, appear on the **Console** page and in the game's own logs, like anything typed in the console. As for the whitelist, changes need the game server running and ready (409 otherwise), and a name the game cannot find answers 404.

### Private player notes

On the **Players** page, an Admin key shows each player's private note in the players list, the whitelist and the bans, and adds, edits or removes it there. The ban dialog takes one too, next to the reason: the reason goes to the game, the note does not.

With an Admin key, the manager keeps one private note per player, for example who they are or the story behind a ban. `GET /api/v1alpha1/players/notes` lists the notes (`uid`, `name`, `text`, `updated_at`) and `PUT /api/v1alpha1/players/notes` with `{"uid": "...", "name": "...", "text": "..."}` saves one; an empty or blank `text` removes it. A note is plain text of at most 2000 characters and several lines; control characters other than line breaks and tabs answer 422 `PLAYER_NOTE_INVALID`. It belongs to the player's UID, so it stays after an unban or a removal from the whitelist, and it works whether or not the game server runs.

A Monitor key can neither read nor write notes (403). Notes are never sent to the game, and no log, metric or error message holds a note, a name or a UID. If the web UI uses the Admin key (`VS_API_KEY`), everyone who can open it can use that key to read them. They are stored, not encrypted, in `vsmanager/state/players/notes.json` in the data volume, readable by the manager only. If that file is damaged or comes from a newer version of the manager, both routes answer 502 `PLAYER_RECORDS_INVALID` and the file is left as it is until you repair it or move it away. If a note cannot be saved, for example on a full disk, the answer is 500 `PLAYER_RECORDS_WRITE_FAILED` and the notes already stored are unchanged.

### Metrics

`GET /metrics` serves the game server's metrics and the manager's own in the Prometheus text format. Values are read at each scrape, so it works with metrics collection turned off in API Settings.

| Series | Meaning | Absent when |
|---|---|---|
| `vintagestory_server_info{version="..."}` | The installed game version; always 1 | No game is installed, or the installed version file is missing |
| `vintagestory_server_up` | 1 while the game server is running, else 0 (also 0 while it starts or stops) | Never |
| `vintagestory_server_state{state="..."}` | 1 for the current state, 0 for the others (`not_installed`, `installing`, `installed`, `starting`, `running`, `stopping`, `error`) | Never |
| `vintagestory_server_uptime_seconds` | Seconds since the game server was started | The game server is not running |
| `vintagestory_players_online` | Players on the game server, counted from its join and leave lines; 0 when it is not running | Never |
| `vintagestory_players_max` | `MaxClients` from the game's `serverconfig.json` | The file does not exist yet (before the first start) or the value is not a whole number; also when the file cannot be read or is not valid JSON, with a `prometheus_source_failed` warning |
| `vintagestory_server_pending_restart` | 1 after a mod change or a game setting change that the running game server needs a restart for, until it restarts or stops; else 0 | Never |
| `vintagestory_active_world_info{world="..."}` | The id of the active world (see [Worlds](#worlds)); always 1. No other series has a world label | Never |
| `vintagestory_server_process_cpu_seconds_total` | User and system CPU time of the game server process, in seconds (a counter; it starts again from 0 when the game restarts) | No game server process |
| `vintagestory_server_process_resident_memory_bytes` | Resident memory of the game server process, in bytes | No game server process |

Any read that fails leaves the series built from it out of the scrape, and the API logs a `prometheus_source_failed` warning; "Never" means that is the only time the series is absent. The info, up, state and uptime series come from one read of the server status, so they go missing together. The manager's own process, Python and garbage collector series (`process_*`, `python_info`, `python_gc_*`) come in the same scrape. To alert when the game server is down, use `vintagestory_server_up == 0`.

**The endpoint is open, like `/healthz`:** it needs no API key. It shows the game version, the state, player counts and resource use, never player names. To keep it off the internet, do not publish `/metrics` through your reverse proxy (or block the path there), and let Prometheus reach port 8080 on the internal network.

```yaml
scrape_configs:
  - job_name: vintagestory
    metrics_path: /metrics
    static_configs:
      - targets: ["vintagestory-manager.example.internal:8080"]
```

## Development

### Prerequisites

- [mise](https://mise.jdx.dev/) for tool versions, and Docker for the image and end-to-end tests

### Install development tools

```bash
mise trust && mise install
just install
```

`mise install` installs the versions pinned in [`.mise.toml`](.mise.toml): Python 3.14, uv, Bun, just, yq, git-cliff, actionlint and ShellCheck.

`git blame` can skip formatting-only commits, listed in [`.git-blame-ignore-revs`](.git-blame-ignore-revs). GitHub's blame view does this by itself. Locally it needs the git setting `blame.ignoreRevsFile`, which `scripts/worktree-setup.sh` sets; in another clone run `git config blame.ignoreRevsFile ':(optional).git-blame-ignore-revs'` once (the `:(optional)` prefix keeps `git blame` working on branches without the file; on an older Git leave it out).

### Development commands

Run `just` to list every recipe. Common ones:

```bash
just check          # Full validation: lint + typecheck + test
just test           # API, web and script tests
just test-api       # API tests (pytest); accepts pytest arguments
just test-web       # Web tests (Vitest)
just format         # Format the API (ruff) and the web (Prettier); just check checks both
just dev-api        # API dev server
just dev-web        # Web dev server (reads web/.env, see web/.env.example)
just docker start   # Build and start the development stack (docker-compose.dev.yaml)
just docker stop    # Stop it
just semgrep        # Static security scan (needs the network; not part of just check)
```

CI runs the same scan on every pull request and fails only on findings the pull request adds; `main`'s findings are under Security > Code scanning.

The API and web tests need no `.env` file: the API tests use a placeholder admin key when `VS_API_KEY_ADMIN` is not set, so a fresh clone or a new worktree can run `just test` at once (the API tests leave empty `dev/` directories behind, which git ignores). Running the app (`just dev-api`, `just docker start`) still needs `.env`.

### End-to-end tests

```bash
just install-e2e-browsers   # once: the Chromium builds Playwright uses
just test-e2e-ci    # The CI set: untagged tests, then the mod database tests on recorded answers
just test-e2e-api   # API E2E tests (pytest); needs the stack running (just docker start)
just test-e2e-web   # Every web E2E test (Playwright); starts and stops the stack itself
```

The CI set includes the mod database tests, on recorded answers replayed to a second throwaway container. What each test tag means, and what the CI set needs, is in [`web/e2e/README.md`](web/e2e/README.md).

### Releases

Commit messages become release notes, and releases are cut with `just release`. See [`RELEASING.md`](RELEASING.md).

## License

MIT, see [`LICENSE`](LICENSE).
