# Epic 34: RiftLauncher Modpacks - Architecture Decisions

Decisions for Epic 34 (2026-12-20). Facts were checked by reading the code at `5676a80e` (`main`, v0.3.0-rc.6) and RiftLauncher's source at `0938cdb7` (`main`, 2026-12-17; latest release v1.7.0-beta.16; MIT). API paths are under `api/src/vintagestory_api/`, web paths under `web/src/`, RiftLauncher paths prefixed `rift:`.

The maintainer asked on 2026-12-20 for export and import of RiftLauncher-compatible mod lists (`VSS-xw1f`), and decided the scope the same day:

1. Export: the Admin chooses all enabled mods (default) or server-side only.
2. Export extras: this server as a bookmark, and chosen mod config files, each opt-in.
3. Import: preview, then choose, as Epic 32's copy-from does.
4. Import into the active world and into a new world.

| Story | ADRs |
|---|---|
| 34.1 The API Exports a Modpack | ADR-1, ADR-2 |
| 34.2 The API Reads and Previews a Modpack | ADR-1, ADR-3 decisions 1 to 4 |
| 34.3 The API Imports a Modpack Into the Active World | ADR-3 decisions 5 to 9 |
| 34.4 A New World From a Modpack | ADR-4 |
| 34.5 The Web Exports a Modpack | ADR-5 decisions 1, 2, 5 |
| 34.6 The Web Imports a Modpack | ADR-5 decisions 3 to 5 |

## Facts Checked in the Code

**The RiftLauncher modpack (`rift:src/global.d.ts` `ModpackManifestType`):**

- One JSON object: `name` (string, at most 256), `gameVersion` (string, at most 128), `mods` (array of `{modid, version, name?}`; `modid` at most 256, `version` at most 128, `name` at most 256), and optionally `servers` and `settings`. The reader is `parseModpackManifestWithReport` (`rift:src/ipc/handlers/modsHandlers.ts:69-98`). A missing or wrong-typed required field, or a mod entry that is not an object, refuses the whole file.
- `servers` (added in #460): bookmarks `{id, name, host, port, lastLaunched}`, normalized by `normalizeServerBookmarks` (`rift:src/domain/servers/bookmarks.ts:130`). There are at most 50, a name is at most 64 characters with no control characters, a port is 1 to 65535, and the host must be valid. Bad rows are dropped one by one. The export writes `lastLaunched: -1` (`rift:.../adapters/importModpack.ts:17`).
- `settings` (added in #363, shipped in v1.7.0-beta.13): `{"<key>": {sha256, text}}`. The key is a path relative to the installation's `ModConfig` folder, with `/` separators, at most 512 characters, and a last segment ending in `.json`. Every segment must be a safe file name: not empty, `.` or `..`; no backslash; no Windows-forbidden, bidi or zero-width characters; no Windows device name; no trailing dot or space (`rift:src/domain/mods/modConfigs.ts:70-107`). `sha256` is 64 lowercase hex characters over the text's UTF-8 bytes. Two keys that differ only in case refuse the block. A bad block is dropped whole and the mods still import (`rift:src/ipc/handlers/modConfigs.ts:74-140`).
- Limits: at most 8 MiB per file (`MAX_MODPACK_BYTES`), and at most 2000 entries (`MAX_MODPACK_ENTRIES`) counting mods, servers and settings together. Optional fields are left out, never written empty, so older readers open the file.
- **RiftLauncher's export** (`rift:.../ManageModsActionBar.tsx:77-84,159,180`) has two variants. "Export modpack" lists enabled mods. "Export server modpack" lists enabled mods whose side does not start with `client`, case-insensitive; an unknown side counts as server. The server variant is named `<installation> (Server)`. The `name` comes from the installed `modinfo.json`, cut to 256 characters.
- **RiftLauncher's import** (`rift:src/domain/mods/importModpack.ts`) is additive. Each entry installs its exact version from the mod database, or else the newest release compatible with the installation's game version. An enabled copy already at that version is skipped. A disabled copy is reinstalled enabled. Downgrades are shown before anything happens. Mods the pack does not list are left alone, and dependencies are not resolved.

**The manager:**

- Each world's `mods.json` holds `ModState`: `filename`, `slug` (the modid), `version`, `enabled`, `installed_at`, `asset_id`, `source` (`moddb`, `folder`, `upload`, `url`) and `source_url` (`models/mods.py:76-123`). `ModMetadata.side` is `Both`, `Client`, `Server` or None (`:60`, `:163`).
- `ModService.install_mod(slug_or_url, version=None)` installs from the mod database (`services/mods.py:1946`). `change_version(slug, version, confirm=...)` updates or rolls back (`:1645`). Enable, disable and delete are routes on `routers/mods.py` (`:1343`, `:1441`, `:1539`).
- Epic 32's copy-from (`services/mod_copy.py`) compares two lists by mod ID ignoring case (`compare`, `:289`) into `added`, `removed`, `version` and `enabled`. It has a fingerprint (`:337`), refuses when busy (`:420-460`), and applies the chosen steps through `ModService.copy_from` (`services/mods.py:705`), stopping at the first failure. The routes are `GET /mods/compare` and `POST /mods/copy-from` (`routers/mods.py:406`, `:447`).
- `copy_mod_config` copies a `ModConfig` folder through a working folder and refuses symlinked folders (`services/mod_config_copy.py:53`). Config files and `ModConfig` are readable by Monitor keys (`services/config_files.py:69`).
- World creation kinds are `blank`, `mods` and `copy` (`services/world_create.py:80`). Creation runs in the background and leaves nothing half made (Epic 31, FR414).
- The server config has `ServerName` and `Port` (template `:4`, `:9`). Nothing records the server's public address.
- Uploads already exist: `POST /mods/upload` takes the request body (Epic 28 ADR-3).

## ADR-1: The Modpack File

**Status:** Accepted (planner)

1. **One model, two directions.** A Pydantic model of the manifest checks exactly what RiftLauncher's reader checks (the facts above): required fields, lengths, `.json` settings keys, the segment rules, sha256 format, case-folded duplicate keys, the bookmark rules, and the 8 MiB and 2000-entry limits. The export path runs the same checks before writing. Then a file the manager writes is always one RiftLauncher reads, and a file RiftLauncher writes is one the manager reads.
2. **Tolerance matches RiftLauncher.** A bad required field refuses the file (422 `MODPACK_INVALID`, naming the field). Bad server rows are dropped and reported. A bad settings block is dropped whole and reported with the key that caused it. The mods still import.
3. **Compatibility fixtures.** The tests include packs taken from RiftLauncher's own tests and from a file exported by RiftLauncher v1.7.0-beta.16, kept in the repo with their source commit. Story 34.2 records the RiftLauncher commit the rules were checked against.
4. **Unknown fields.** Fields the manager does not know are ignored on import and never written on export, as RiftLauncher's reader does.

## ADR-2: Exporting

**Status:** Accepted; decisions 2 and 4 by the maintainer, 2026-12-20

1. **Route.** `GET /mods/modpack?variant=all|server&configs=<key>&configs=<key>&bookmark=true` answers the file as `application/json`, with `Content-Disposition: attachment; filename="<name>.json"`. Admin and Monitor can call it: Monitor already reads the mod list and `ModConfig`.
2. **Which mods (maintainer).** `variant=all` (the default) lists the active world's enabled mods. `variant=server` lists the enabled mods whose side is not `Client`, an unknown side counting as server, as RiftLauncher's does. The pack is named after the world's display name, plus ` (Server)` for the server variant. `gameVersion` is the installed base game version.
3. **Mods RiftLauncher cannot fetch.** Mods whose `source` is not `moddb` are left out. Their names come back in an `X-Modpack-Left-Out` header and through `GET /mods/modpack/preview-export`, which the dialog reads first. A pack never lists a mod an importer cannot download.
4. **Extras (maintainer).** Both are opt-in:
   - **Bookmark:** `bookmark=true` adds one `servers` row: `{id: <uuid derived from the server>, name: <ServerName, cut to 64>, host: <public host>, port: <Port>, lastLaunched: -1}`. The host comes from a new API setting, `public_host` (empty by default). The option is refused (422) while it is empty.
   - **Configs:** `configs=` adds the named files from the active world's `ModConfig`, each as UTF-8 text with its sha256. A name the folder does not have, a file that is not UTF-8, a symlink, or a key that breaks ADR-1's rules refuses the export (422 naming it), so a pack never silently loses a file.
5. **Limits.** An export over 8 MiB or 2000 entries answers 422 `MODPACK_TOO_LARGE`.
6. **Nothing secret by default.** The bookmark and configs are off unless asked for. The dialog says that config files can hold passwords or keys.

## ADR-3: Previewing and Importing Into the Active World

**Status:** Accepted; decision 3's default by the maintainer, 2026-12-20

1. **Stateless.** The client sends the pack with each call, as the request body (at most 8 MiB, as `POST /mods/upload` takes its body). The server keeps nothing between preview and import. The fingerprint (decision 4) ties the two calls together.
2. **Preview.** `POST /mods/modpack/preview` answers:
   - each mod in the pack against the active world, by mod ID ignoring case: `added`, `version` (another version; an `upgrade` or `downgrade` flag), `enabled` (installed but disabled), or `same`;
   - each active-world mod the pack does not list, as `removed`;
   - the pack's settings, each `new` or `differs`, beside the file on disk;
   - its servers, shown only, since a server has no use for bookmarks;
   - `gameVersion` against the installed base version;
   - what was dropped (ADR-1 decision 2).

   Each `added` or `version` entry is looked up in the mod database (cached as browse lookups are). An entry whose version is not published is marked `unavailable` with the newest compatible release offered instead. One not on the mod database is marked `not-on-moddb` and cannot be chosen. Admin and Monitor can preview.
3. **Defaults (maintainer).** In the preview, `added`, `version` and `enabled` start chosen and `removed` starts unchosen. So the default import is additive, like RiftLauncher's, and the Admin can make the world match exactly by choosing the removals. Settings start unchosen, because they overwrite files.
4. **Fingerprint.** A fingerprint over the pack's canonical JSON and the active world's list, as Epic 32 ADR-4 has. An import whose fingerprint is no longer current answers 409 `MODS_CHANGED`.
5. **Import.** `POST /mods/modpack/import` (Admin) takes the pack, the fingerprint, the chosen mod IDs (each with the release to install when the preview offered a substitute) and the chosen settings keys. Steps run in mod ID order:
   - `added` → `install_mod(slug, version)`
   - `version` → `change_version(slug, version, confirm=True)`
   - `enabled` → enable
   - `removed` → delete

   Then the chosen settings are written. The busy checks, the restart rule (a restart is required only while the game runs) and the stop-at-first-failure report are Epic 32 ADR-4's. The answer names what was done, what failed and what was not tried, and `mods.json` matches the folder afterwards.
6. **Settings.** Each chosen file is written under the active world's `ModConfig`, after checking its sha256 against its text. The path is built from the key's segments only, and checked to stay inside `ModConfig` with no symlinked folder on the way, as `copy_mod_config` does. Each file is written atomically. Existing files are overwritten, and none is deleted. Each overwritten file is saved first under `ModConfig/.modpack-backup-<UTC timestamp>/`, so an import can be undone by hand.
7. **Errors.** The new codes are `MODPACK_INVALID`, `MODPACK_TOO_LARGE`, `MODPACK_SETTING_MISMATCH` (a sha256 that does not match its text) and `MODPACK_SETTING_PATH` (a key that leaves `ModConfig`). `MODS_CHANGED`, `MODS_BUSY` and the world busy codes are reused.
8. **Game version.** A pack for another game version is still previewed and imported. The preview shows the difference, and the mod database lookup reports what has no release for the installed version.
9. **Dependencies.** None are resolved, as in RiftLauncher. The preview lists any `dependencies` a chosen mod declares that are neither in the pack nor installed, as information.

## ADR-4: A New World From a Modpack

**Status:** Accepted; the scope by the maintainer, 2026-12-20

1. **A fourth kind.** `POST /worlds` gains `start_from: "modpack"` with `modpack` (the file) and, as for `blank`, `seed`, `play_style`, `world_options` and `map_size_y`. It also takes `mods` (the chosen mod IDs with releases, from a preview against an empty list) and `settings` (the chosen keys). `copy_players_from` and `copy_mod_config` are refused.
2. **Preview against an empty world.** `POST /mods/modpack/preview?against=empty` previews against no installed mods, so every mod is `added` or unavailable, and every setting is `new`.
3. **Creation.** The new world is made as a `blank` world. Then, inside the same background creation, the chosen mods are installed from the mod database into the new world's `Mods/` (through a `ModService` bound to that world, not the active one), and the chosen settings are written into its `ModConfig`. A download failure fails the creation and leaves nothing behind (FR414). The error names the mod.
4. **Source.** The world records `source: {start_from: "modpack", name: <pack name>}`. The Worlds page shows "From modpack <name>".

## ADR-5: The Web

**Status:** Accepted (planner)

1. **Export dialog.** "Export modpack…" on the Mods page's Installed tab, for every role. It offers:
   - a choice between "All enabled mods" (default) and "Server-side mods only";
   - "Add this server as a bookmark", disabled with a hint linking to Settings while `public_host` is empty;
   - "Include mod config files…", which lists `ModConfig` files to tick, with a warning that configs can hold passwords or keys.

   It shows the mods left out (ADR-2 decision 3) before downloading.
2. **Public host.** The Settings page's server section gains "Public address" (`public_host`), with a note that it is what players type to join. It is used only for exported bookmarks.
3. **Import dialog.** "Import modpack…" on the Installed tab (Admin). Pick a file, then see the preview grouped as Epic 32's copy dialog groups its list:
   - additions, version changes (with downgrades marked) and enabling, checked;
   - removals ("Not in the pack"), unchecked;
   - unavailable versions, with the substitute offered;
   - mods not on the mod database, which can't be chosen;
   - settings, unchecked, each with a diff against the file on disk;
   - the pack's bookmarks, shown only.

   A game version difference shows as a warning. `MODS_CHANGED` says the list changed and previews again.
4. **New world.** The New world dialog gains "From a modpack…": pick a file, see the mods and settings to choose, plus the World generation section as for Blank.
5. **Monitor.** Monitor can export and preview, and cannot import.

## Deferred

- Importing a pack's server bookmarks anywhere (a server has no use for them).
- Resolving mod dependencies.
- Exporting mods that are not from the mod database (RiftLauncher cannot fetch them).
- Packs from other launchers (VS Launcher, MVL) and the `.zip` modpacks some tools share.
