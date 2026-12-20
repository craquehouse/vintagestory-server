# Epic 34: RiftLauncher Modpacks - Architecture Decisions

Decisions for Epic 34 (2026-12-20). Facts were checked by reading the code at `5676a80e` (`main`, v0.3.0-rc.6) and RiftLauncher's source at `0938cdb7` (`main`, 2026-12-17, the commit of the latest release's tag, v1.7.0-beta.16; MIT). API paths are under `api/src/vintagestory_api/`, web paths under `web/src/`, RiftLauncher paths prefixed `rift:`.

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

- One JSON object: `name` (string, at most 256), `gameVersion` (string, at most 128), `mods` (array of `{modid, version, name?}`; `modid` at most 256, `version` at most 128, `name` at most 256), and optionally `servers` and `settings`. The reader is `parseModpackManifestWithReport` (`rift:src/ipc/handlers/modsHandlers.ts:69-98`). A required string must also be non-empty and hold no NUL, and every length is JavaScript's `length` (UTF-16 code units, so an emoji counts two) (`assertString`, `rift:src/ipc/validation.ts:159-165`). A missing or wrong-typed required field (a `null` mod name included), a mod entry that is not an object, or more than 2000 mods refuses the whole file. The import decodes the file as UTF-8 with invalid bytes replaced, and `JSON.parse` refuses a byte order mark (`:350-355`). Unknown fields are ignored. *(Story 34.1: non-empty, NUL, UTF-16 lengths, the mod limit and the decoding added.)*
- `servers` (added in #460): bookmarks `{id, name, host, port, lastLaunched}`, normalized by `normalizeServerBookmarks` and `checkServerBookmark` (`rift:src/domain/servers/bookmarks.ts:75-92,130-155`). Reading stops once 50 rows are kept. A row must be an object with an `id` string of 1 to 128 characters not used by an earlier kept row, string `name` and `host` and a number `port`. The name is trimmed (JavaScript's `trim`), then not empty, at most 64 characters, no control character; the host is trimmed and loses brackets around an IPv6 literal, then must be a hostname or IPv4 literal (`[A-Za-z0-9.-]`, no empty label, no leading or trailing dot or hyphen, at most 253) or an IPv6 literal (hex and colons, at least two colons); the port is an integer 1 to 65535; a row with the same host (any case) and port as a kept row is a duplicate. `lastLaunched` is kept when it is a finite number and is -1 otherwise. Bad rows are dropped one by one; a `servers` value that is not a list is ignored. The stored name and host are the trimmed ones. The export writes `lastLaunched: -1` (`rift:.../adapters/importModpack.ts:17`). *(Story 34.1: the id, type, trim, duplicate and `lastLaunched` rules added.)*
- `settings` (added in #363, shipped in v1.7.0-beta.13): `{"<key>": {sha256, text}}`. The key is a path relative to the installation's `ModConfig` folder, with `/` separators, at most 512 characters, and a last segment ending in `.json` (any case). Every segment must be a safe file name: not empty, `.` or `..`, at most 255 characters; no backslash or NUL; no Windows-forbidden character (`?*<>|":` and control characters); no format (`Cf`) or default-ignorable character (bidi controls, zero-width characters and the like); no Windows device name (with any extension); no trailing dot or space (for the file, before `.json`) (`rift:src/domain/mods/modConfigs.ts:70-105`). `sha256` must be 64 lowercase hex characters; the reader checks only that shape, and whether it is the digest of the text's UTF-8 bytes is checked file by file when the file is written (`rift:src/ipc/handlers/modConfigs.ts:678`), so a hand-edited pack still reads. `text` may be empty, holds no NUL, and is at most 8 Mi characters. Two keys that differ only in case refuse the block, as do more than 2000 keys or a `settings` value that is not an object. A bad block is dropped whole, reported with the first key that caused it, and the mods still import (`parseModpackSettings`, `rift:src/ipc/handlers/modConfigs.ts:74-132`). *(Story 34.1: the digest is checked at write, not read; the character classes, segment and text limits added.)*
- Limits: at most 8 MiB per file (`MAX_MODPACK_BYTES`; the import compares the file's size, the export the UTF-8 bytes it writes), and `MAX_MODPACK_ENTRIES`, 2000, which the two sides apply differently. The reader refuses more than 2000 mods, drops a settings block with more than 2000 keys and keeps at most 50 servers; only the export counts mods, servers and settings together and refuses more than 2000 (`rift:src/ipc/handlers/modsHandlers.ts:70,285`). Optional fields are left out, never written empty, so older readers open the file. *(Story 34.1: the summary said the 2000 counted all three together on both sides.)*
- **RiftLauncher's export** (`rift:.../ManageModsActionBar.tsx:77-84,159,180`) has two variants. "Export modpack" lists enabled mods. "Export server modpack" lists enabled mods whose side does not start with `client`, case-insensitive; an unknown side counts as server. The server variant is named `<installation> (Server)`. The `name` comes from the installed `modinfo.json`, cut to 256 characters. The file is `JSON.stringify(manifest, undefined, 2)` with no trailing newline, keys in the order `name`, `gameVersion`, `servers`, `mods`, `settings` (the settings are appended last, `rift:src/ipc/handlers/modsHandlers.ts:291,296`; `rift:src/ipc/atomicJsonFile.ts:96-99`).
- **RiftLauncher's import** (`rift:src/domain/mods/importModpack.ts`) is additive. Each entry installs its exact version from the mod database, or else the newest release compatible with the installation's game version. An enabled copy already at that version is skipped. A disabled copy is reinstalled enabled. Downgrades are shown before anything happens. Mods the pack does not list are left alone, and dependencies are not resolved.

**The manager:**

- Each world's `mods.json` holds `ModState`: `filename`, `slug` (the modid), `version`, `enabled`, `installed_at`, `asset_id`, `source` (`moddb`, `folder`, `upload`, `url`) and `source_url` (`models/mods.py:76-123`). `ModMetadata.side` is `Both`, `Client`, `Server` or None (`:60`, `:163`).
- `ModService.install_mod(slug_or_url, version=None)` installs from the mod database (`services/mods.py:1946`). `change_version(slug, version, confirm=...)` updates or rolls back (`:1645`). Enable, disable and delete are routes on `routers/mods.py` (`:1343`, `:1441`, `:1539`).
- Epic 32's copy-from (`services/mod_copy.py`) compares two lists by mod ID ignoring case (`compare`, `:289`) into `added`, `removed`, `version` and `enabled`. It has a fingerprint (`:337`), refuses when busy (`:420-460`), and applies the chosen steps through `ModService.copy_from` (`services/mods.py:705`), stopping at the first failure. The routes are `GET /mods/compare` and `POST /mods/copy-from` (`routers/mods.py:406`, `:447`).
- `copy_mod_config` copies a `ModConfig` folder through a working folder and refuses symlinked folders (`services/mod_config_copy.py:53`). Config files and `ModConfig` are readable by Monitor keys (`services/config_files.py:69`), but with every secret value (a key naming a password, token, secret, API key or webhook, and URLs with user info) replaced by `[redacted]` for any role but Admin (Story 17.5 FR186, Story 19.1 FR207). *(Story 34.1: the redaction added; it is why ADR-2 decision 4 makes config files Admin-only.)*
- World creation kinds are `blank`, `mods` and `copy` (`services/world_create.py:80`). Creation runs in the background and leaves nothing half made (Epic 31, FR414).
- The server config has `ServerName` and `Port` (template `:4`, `:9`). Nothing records the server's public address.
- Uploads already exist: `POST /mods/upload` takes the request body (Epic 28 ADR-3).

## ADR-1: The Modpack File

**Status:** Accepted (planner)

1. **One model, two directions.** A Pydantic model of the manifest checks exactly what RiftLauncher's reader checks (the facts above): required fields, lengths, `.json` settings keys, the segment rules, sha256 format, case-folded duplicate keys, the bookmark rules, and the 8 MiB and 2000-entry limits, each on the side RiftLauncher applies it. The export path runs the same checks before writing, and also refuses more than 2000 entries counting mods, servers and settings, and a settings digest that does not match its text. Then a file the manager writes is always one RiftLauncher reads, and a file RiftLauncher writes is one the manager reads. *(Story 34.1: `models/modpack.py`, `services/modpack_format.py`.)*
2. **Tolerance matches RiftLauncher.** A bad required field refuses the file (422 `MODPACK_INVALID`, naming the field). Bad server rows are dropped and reported. A bad settings block is dropped whole and reported with the key that caused it. The mods still import.
3. **Compatibility fixtures.** The tests include packs taken from RiftLauncher's own tests and from a file exported by RiftLauncher v1.7.0-beta.16, kept in the repo with their source commit (`api/tests/fixtures/riftlauncher/`). RiftLauncher publishes no exported pack, so the export fixture was made by running v1.7.0-beta.16's own export code, and every fixture's expected reading was recorded by running RiftLauncher's own reader (the fixture README says how). Story 34.1 part A records the RiftLauncher commit the rules were checked against: `0938cdb7`, the v1.7.0-beta.16 tag. *(Story 34.1: was "Story 34.2 records"; part A is shared with Story 34.2.)*
4. **Unknown fields.** Fields the manager does not know are ignored on import and never written on export, as RiftLauncher's reader does.

## ADR-2: Exporting

**Status:** Accepted; decisions 2 and 4 by the maintainer, 2026-12-20

1. **Route.** `GET /mods/modpack?variant=all|server&configs=<key>&configs=<key>&bookmark=true` answers the file as `application/json`, with `Content-Disposition: attachment; filename="<name>.json"` (a safe ASCII name, plus the UTF-8 name as `filename*` when the name is not ASCII). Admin and Monitor can call it: Monitor already reads the mod list. `configs=` needs Admin (decision 4). With no game server installed there is no game version: 409 `SERVER_NOT_INSTALLED`. *(Story 34.1: the `filename*`, the Admin-only configs and the 409 added.)*
2. **Which mods (maintainer).** `variant=all` (the default) lists the active world's enabled mods. `variant=server` lists the enabled mods whose side is not `Client`, an unknown side counting as server, as RiftLauncher's does. The pack is named after the world's display name, plus ` (Server)` for the server variant. `gameVersion` is the installed base game version.
3. **Mods RiftLauncher cannot fetch.** Mods whose `source` is not `moddb` are left out. Their names come back in an `X-Modpack-Left-Out` header and through `GET /mods/modpack/preview-export`, which the dialog reads first. A pack never lists a mod an importer cannot download. *(Story 34.1: the header holds the left-out mods' IDs, each percent-encoded as UTF-8 as `encodeURIComponent` encodes, joined by commas, at most 4096 bytes; `X-Modpack-Left-Out-Count` always gives the total, and the preview gives every name and source. The preview's shape is in the story file.)*
4. **Extras (maintainer).** Both are opt-in:
   - **Bookmark:** `bookmark=true` adds one `servers` row: `{id: <uuid derived from the server>, name: <ServerName, cut to 64>, host: <public host>, port: <Port>, lastLaunched: -1}`. The host comes from a new API setting, `public_host` (empty by default). The option is refused (422) while it is empty.
   - **Configs:** `configs=` adds the named files from the active world's `ModConfig`, each as UTF-8 text with its sha256. A name the folder does not have, a file that is not UTF-8, a symlink, or a key that breaks ADR-1's rules refuses the export (422 naming it), so a pack never silently loses a file. Only Admin may include them (403 for Monitor): the file viewer shows Monitor these files with their secrets redacted, and an export must not hand over what the viewer hides, nor carry a redacted text that would overwrite a player's real file. *(Story 34.1: Admin-only added, a planner change; the maintainer's decision, opt-in extras, is unchanged.)*
   - *(Story 34.1)* The refusals are 422 `MODPACK_BOOKMARK_UNAVAILABLE` (no `public_host`, or no usable `ServerName` or `Port`: an empty or control-character name, a port outside 1 to 65535, an unreadable `serverconfig.json`) and 422 `MODPACK_CONFIG_INVALID` (a config file). A `serverconfig.json` not yet written, or one without `ServerName` or `Port`, takes the value the manager writes it with (the template with the `VS_CFG_*` overrides). The bookmark id is a uuid5 of the host (lower case) and port in a fixed namespace, so every export of one server gives the same id. `public_host` is stored as RiftLauncher stores a bookmark's host (trimmed, IPv6 brackets removed) and refused unless it is a host name, IPv4 or IPv6 address without a port.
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

   *(Story 34.2, details the decision left open:)* a lookup the mod database does not answer is `lookup-failed` for that mod only, and cannot be chosen; an entry whose releases all belong to another mod ID is `not-on-moddb`, since installing it would not install the pack's mod; the substitute is the newest release with a file whose tags match the installed version exactly, else its major.minor (the update check's preference). A mod ID the pack lists twice (RiftLauncher's reader allows it) keeps its first entry, and the others are reported. A version change of a mod installed from an upload or a link cannot be chosen, since `change_version` refuses it. Settings are also `same` (the file's bytes are the pack's text) or `blocked` (a symlink on the way, a folder in the file's place, an unreadable file), and one whose sha256 does not match its text cannot be chosen (decision 6 refuses it). For the diff, the preview gives the disk file's digest and size, and its text to an Admin key only: the config files API redacts `ModConfig` secrets for Monitor keys.
3. **Defaults (maintainer).** In the preview, `added`, `version` and `enabled` start chosen and `removed` starts unchosen. So the default import is additive, like RiftLauncher's, and the Admin can make the world match exactly by choosing the removals. Settings start unchosen, because they overwrite files.
4. **Fingerprint.** A fingerprint over the pack's canonical JSON and the active world's list, as Epic 32 ADR-4 has. An import whose fingerprint is no longer current answers 409 `MODS_CHANGED`.
5. **Import.** `POST /mods/modpack/import` (Admin) takes the pack, the fingerprint, the chosen mod IDs (each with the release to install when the preview offered a substitute) and the chosen settings keys. Steps run in mod ID order:
   - `added` → `install_mod(slug, version)`
   - `version` → `change_version(slug, version, confirm=True)`
   - `enabled` → enable
   - `removed` → delete

   Then the chosen settings are written. The busy checks, the restart rule (a restart is required only while the game runs) and the stop-at-first-failure report are Epic 32 ADR-4's. The answer names what was done, what failed and what was not tried, and `mods.json` matches the folder afterwards.

   *(Story 34.3, how:)* the request is one JSON object `{pack, fingerprint, mods: [{modid, version?}], settings: [key]}`, at most 10 MiB (the 8 MiB pack plus the choices), with `pack` the file's JSON object, read as RiftLauncher reads the file; the fingerprint proves it is the pack the preview read. Each chosen addition and version change is looked up afresh and judged as the preview judges it, then every chosen release is downloaded into the cache in mod ID order, while the import holds every mod's lock (`ModService.hold_every_mod`). Only then are the changes made, synchronously, through copy-from's own apply path (`ModService.apply_changes`, which `copy_from` now wraps): an addition is placed and recorded as an install places it (source `moddb`, the entry's asset ID), a version change is swapped in as a version change swaps it, with rollback. So a failed download changes nothing, and nothing interleaves with the changes. A version change installs the release enabled, as the pack lists it (RiftLauncher reinstalls a disabled copy enabled); `change_version` alone keeps the enabled state. Settings are written only when every chosen mod change was made, as copy-from copies `ModConfig`; after a mod failure they are reported as not tried. A choice the preview does not offer is 400 `VALIDATION_ERROR` (as copy-from answers a slug that is not a difference); a release the mod database no longer offers as the preview did is 409 `MODS_CHANGED`, since the fingerprint does not cover the mod database. The downloaded archives stay pinned in the cache until the changes are made, so the cache's size limit cannot evict one before it is copied in. The answer reports the dependencies the installed or changed releases declare and the world lacks (decision 9). *(Story 34.3 review: the cache pins and the dependency report added; the earlier text said the import reads no archive's dependencies.)*
6. **Settings.** Each chosen file is written under the active world's `ModConfig`, after checking its sha256 against its text. The path is built from the key's segments only, and checked to stay inside `ModConfig` with no symlinked folder on the way, as `copy_mod_config` does. Each file is written atomically. Existing files are overwritten, and none is deleted. Each overwritten file is saved first under `ModConfig/.modpack-backup-<UTC timestamp>/`, so an import can be undone by hand.

   *(Story 34.3, how:)* the digest and the path of every chosen file are checked before anything changes, mods included. Files are written through folders opened one segment at a time with `O_NOFOLLOW` relative to the folder before them (`services/safe_open.py`), the working file created `O_CREAT | O_EXCL | O_NOFOLLOW` and renamed within its folder's descriptor, so a folder swapped for a symlink after the checks cannot redirect a write. *(Story 34.3 review:)* `ModConfig` is opened once per import and every folder, backup and file opened below that descriptor; the rename happens only while the target is still the file that was backed up (or still absent), so a symlink, a non-file or a file put there meanwhile refuses the write instead of being replaced without a copy; a failed write removes only the working file it made; each folder that gains an entry is fsynced, as `durable_files` does; a key inside a recovery backup folder (first segment `.modpack-backup-*`, any case) is refused with `MODPACK_SETTING_PATH` and blocked in the preview, so an import never overwrites the copies an earlier one kept. As RiftLauncher's apply does, a file that already holds the pack's bytes is left alone (`unchanged`), the backup folder is made only on the first overwrite and each backup copy is checked against the bytes it replaces; the timestamp is `YYYYMMDDTHHMMSSZ`, with `-2`, `-3` … when that folder exists. The writer takes any world's `ModConfig` (Story 34.4).
7. **Errors.** The new codes are `MODPACK_INVALID`, `MODPACK_TOO_LARGE`, `MODPACK_SETTING_MISMATCH` (a sha256 that does not match its text) and `MODPACK_SETTING_PATH` (a key that leaves `ModConfig`; *Story 34.3:* also a path that cannot be written safely, such as a symlink or a folder in the file's place). `MODS_CHANGED`, `MODS_BUSY` and the world busy codes are reused.
8. **Game version.** A pack for another game version is still previewed and imported. The preview shows the difference, and the mod database lookup reports what has no release for the installed version.
9. **Dependencies.** None are resolved, as in RiftLauncher, and the preview does not list them. *(Story 34.2: was "the preview lists any `dependencies` a chosen mod declares that are neither in the pack nor installed". The mod database API publishes no dependencies; they are only in each release's `modinfo.json`, inside the archive. So the preview cannot list them without downloading every archive, and does not. Story 34.3 may report them from the archives its import downloads.)* *(Story 34.3 review: the import reports them. Its answer's `missing_dependencies` lists, as information only, what each release it installed or changed declares in its `modinfo.json` `dependencies` that is neither an enabled mod of the world after the import (`missing`, or `disabled` when installed but disabled) nor the base game (`game`, `creative`, `survival`), with the version asked for and the mod that needs it. It lives in the import because only the downloaded archives carry dependencies, and the import has them in hand; nothing is resolved, blocked or installed because of it. The Docker check showed why it matters: `carryon` did not load without `carryonlib`.)*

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

   It shows the mods left out (ADR-2 decision 3) before downloading. The config file option is shown to Admin only (`can_include_configs` in the preview; ADR-2 decision 4). *(Story 34.1.)*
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
5. **Monitor.** Monitor can export and preview, and cannot import or include config files (ADR-2 decision 4). *(Story 34.1: config files added.)*

## Deferred

- Importing a pack's server bookmarks anywhere (a server has no use for them).
- Resolving mod dependencies.
- Exporting mods that are not from the mod database (RiftLauncher cannot fetch them).
- Packs from other launchers (VS Launcher, MVL) and the `.zip` modpacks some tools share.
