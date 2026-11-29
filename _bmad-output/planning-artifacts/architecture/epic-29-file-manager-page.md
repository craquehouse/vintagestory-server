# Epic 29: The File Manager Page - Architecture Decisions

Decisions from the Epic 29 course correction (2026-11-29). Each fact below was checked by reading the code at commit `9d21c7da` (`main`). API paths are under `api/src/vintagestory_api/`, web paths under `web/src/`.

The maintainer named the scope on 2026-11-29: do `VSS-ak3j` (sort the file manager by name or last modified, ascending or descending, alphabetical by default) and `VSS-av87` (move the file manager out of the VSManager tabs into a Game Server page). He asked for both to be done; every decision below is the planner's ("Accepted (planner)"), listed for review in the proposal's section 5.

| Story | Bead | ADRs |
|---|---|---|
| 29.1 The File Manager Sorts Its Files | `VSS-ak3j` (UI-106) | ADR-1, ADR-2 |
| 29.2 The File Manager Is a Game Server Page | `VSS-av87` (UI-108) | ADR-3, ADR-4 |

## Facts Checked in the Code

- `ConfigFilesService.list_directories` and `list_files` (`services/config_files.py:353`, `:389`) return bare names through `sorted()`, which is case-sensitive: every name starting with a capital comes before any lowercase name. `GET /config/directories` and `GET /config/files` (`routers/config.py:522`, `:577`) return `{"directories": [...]}` and `{"files": [...]}`; no modification time is returned.
- The web's `FileManagerPanel` (`features/settings/FileManagerPanel.tsx:109`) lists the visible directories, then the files, in the order the API gives; there is no sort control or indicator.
- The file manager is the `file-manager` tab of VSManager settings (`features/settings/SettingsPage.tsx`), kept mounted (`forceMount`) so an edit in progress survives switching tabs (Story 23.5). The tabs start at UI Preferences (`defaultValue`); no tab is kept in the URL or in storage.
- Unsaved edits are kept in memory by path and file version (`features/settings/config-drafts.ts`) and offered again ("Resume editing") when the same file is opened; the app uses `BrowserRouter`, so leaving a page cannot be blocked. The editor warns on `beforeunload`.
- The Game Server nav group (`components/layout/Sidebar.tsx`) has Version, Settings, Mods, Players, Console; the group's open height follows its items (fixed in PR #247).
- E2E specs open the file manager through `file-manager-tab`: `file-browser-monitor-note`, `config-file-editor`, `monitor-password-redaction`, `settings-as-saved`, `file-browser-navigation`, `config-file-history`, `file-browser-new-directory`.
- `InstalledModsSortControl` (`components/InstalledModsSortControl.tsx`) is the project's sort control: a labelled select and an Ascending/Descending button, 44px.

## ADR-1: The Listings Carry Modification Times

**Status:** Accepted (planner)

**Decision:**

1. `GET /config/files` and `GET /config/directories` add `modified`: an object from each listed name to its modification time (ISO 8601, UTC). `files` and `directories` stay lists of names, so every existing reader is unchanged.
2. The time is the entry's own `stat` (not the target of a link). An entry whose time cannot be read is listed without one (missing from `modified`), never left out.
3. The lists themselves are sorted case-insensitively by name (then by name, for names equal but for case), so a reader that does not sort gets a sensible order.

## ADR-2: Sorting in the Web

**Status:** Accepted (planner)

**Decision:**

1. A sort control above the list, like `InstalledModsSortControl`: "Sort by" Name or Last modified, and an Ascending/Descending button. Default: Name, ascending.
2. Name compares case-insensitively and numbers naturally (`localeCompare` with `numeric`, `sensitivity: 'base'`), the same as the folders. Last modified ascending is oldest first; an entry without a time sorts after the others; equal times fall back to name.
3. Folders stay grouped above files, each group sorted by the same rule.
4. The chosen sort is remembered per browser (`localStorage`, in try/catch, falling back to the default).
5. Each file row shows its modification time, in the viewer's locale and as a relative time in a tooltip, so "last modified" can be seen, not only sorted by.

## ADR-3: A Game Server Page

**Status:** Accepted (planner)

**Decision:**

1. `/game-server/files`, labelled "Config Files" in the Game Server nav group after Settings, icon `FolderOpen` (the tab's icon).
2. The page holds the same `FileManagerPanel` with a title row as the other Game Server pages. It shows whether or not a game server is installed, as the tab did (the files are the manager's server data, which exists before an install).
3. Leaving the page and coming back reopens the root folder; an unsaved edit is kept by `config-drafts` and offered again when the file is opened. No navigation block is added (there is no data router).

## ADR-4: VSManager Loses the Tab

**Status:** Accepted (planner)

**Decision:**

1. The File Manager tab and its panel leave VSManager settings. No redirect is needed: no URL or storage named the tab.
2. The VSManager page says nothing about the move; the nav item is where it is found.
3. The E2E specs open `/game-server/files` directly, through one helper.
