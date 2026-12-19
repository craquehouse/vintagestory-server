# Sprint Change Proposal: Making and Remaking Worlds (Epic 32)

**Date:** 2026-12-18
**Trigger:** the maintainer, in conversation
**Scope:** a new epic, six stories

## 1. Issue Summary

**Trigger:** the maintainer wanted to generate new worlds and asked where the worldgen settings are edited. The answer was "by hand in `worlds/<id>/serverconfig.json`, before the first start", which became `VSS-ic59`. Asked what else could join it, the maintainer chose all six candidates (2026-12-18):

1. World options when creating a world (`VSS-ic59`).
2. Reset a world: a new save, everything else kept.
3. Copy a mod list onto an existing world, with the differences shown first (deferred from Epic 31).
4. The hand-made-world gap Story 31.2 recorded: a world started without a `serverconfig.json` gets the template, which names main's `Mods` folder.
5. `VSS-hnt1`: the restart notice flashes when a mod is disabled while the server is stopped.
6. `VSS-wshu`: narrow layouts overflow when the browser's font is wide.

**Evidence:** `architecture/epic-32-making-and-remaking-worlds.md`, facts checked at `e15eb46e` and in the installed game 1.22.7. Three facts shape the design:

- The game's play styles and options (5 and 64) are not in any asset file; they are JSON inside the game's own mod assemblies. Reading them from the installed game keeps the list right after every game update, with no hand-made copy to maintain.
- How the game writes `WorldConfiguration` once set, and which keys set a world's size, is not known from what is on disk (every config on hand has `null`). Story 32.1 finds out from the game before any writing code.
- The restart flash has a clear cause in the web: the enable, disable and remove hooks write `pendingRestart: true` into the cache before the API answers. The API is correct.

## 2. Impact Analysis

**Epic impact:** none invalidated. Epic 26 (login, backlog) is unaffected. Epic 31's design is extended, not changed: creation gains two optional fields, the start path gains the shared-path check.

**Artifact conflicts:** none in the PRD. FR408 ("no world names another world's folder") is completed by FR418 at start.

**Technical impact:**

- New routes: `GET /world-options`, `POST /worlds/{id}/reset`, `GET /mods/compare`, `POST /mods/copy-from`. New codes: `WORLD_OPTION_INVALID`, `WORLD_OPTIONS_UNAVAILABLE`, `WORLD_RESET_BLOCKED`, `MODS_CHANGED`; existing ones reused (`WORLD_PROTECTED`, `WORLD_CONFIRM_MISMATCH`, `WORLD_SAVE_OUTSIDE`, `WORLD_PATHS_SHARED`).
- No new dependency planned (ADR-1 decision 1). No Docker or compose change.
- Disk: a reset that keeps the old save moves it within the same folder, so it needs no extra space; the save stays until someone deletes it from `BackupSaves/`.

**Docs:** the README's Worlds section gains world options, reset and copying a mod list (Stories 32.3 and 32.4).

## 3. Recommended Approach

**Direct adjustment:** a new epic, six stories. 32.1 (options, read only), then 32.2 (create with options, and the start check); then 32.3 (reset) and 32.4 (mod list copy) in parallel; 32.5 (web: options and reset) after 32.3, 32.6 (web: mod list, `VSS-hnt1`) after 32.4. Each PR to `main`.

**Effort:** 32.1 medium (including the research), 32.2 medium, 32.3 medium, 32.4 medium to large, 32.5 large (it carries `VSS-wshu`), 32.6 medium.

**Risks:**

- **Reading a .NET assembly.** A game update could change how the JSON is stored. The reader fails soft (ADR-1 decision 4): creation then works with a seed only, as today.
- **Writing options the game reads differently.** Covered by the research step and by Docker checks that start a world and read back its options (Stories 32.2 and 32.3).
- **A reset loses a world, the primary included.** Only with the name typed, never while the game runs, and the old save is kept by default where disk cleanup never deletes it.
- **Copying mods onto the primary.** Shown as a list first, refused if either side changed meanwhile, and it stops at the first failure with `mods.json` rescanned.

## 4. Detailed Change Proposals

- `prd.md`: FR415 to FR424 under "Epic 32: Making and Remaking Worlds".
- `epics.md`: the FR coverage rows, Epic 32 with Stories 32.1 to 32.6.
- `architecture/epic-32-making-and-remaking-worlds.md`: ADR-1 to ADR-5, indexed in `architecture/index.md`.
- `sprint-status.yaml`: `epic-32` and its six stories, backlog, added with `just sprint`.

**Deferred:**

- Mods' own world options (from their modinfo). Values already in the primary's config are kept, but the dialog does not offer them (ADR-1 decision 5).
- Copying a mod list onto a world that is not active.
- Still deferred from Epic 31: a game version per world, several worlds running at once.

## 5. Implementation Handoff

**Decided by the maintainer (2026-12-18):** the scope, items 1 to 6 above; the primary can be reset (ADR-3 decision 3); a reset keeps player history (ADR-3 decision 5); a mod list is copied onto the active world only (ADR-4 decision 1).

**Planner decisions not reviewed yet:**

- Options are read from the installed game's assemblies, not kept as a list in the repo (ADR-1 decision 1).
- `GET /world-options` sits outside `/worlds/`, because `options` is a valid world id (ADR-1 decision 6).
- A chosen play style replaces its keys in `WorldConfiguration`; options the game does not list are kept (ADR-2 decision 4).
- A hand-made world's first config is the primary's with paths rewritten, and every start checks for shared paths (ADR-2 decision 6).
- A reset keeps the old save in `BackupSaves/` by default, empties `Cache/`, and drops `entity_spawning.json` (ADR-3 decisions 4 and 5).
- Copying a mod list while the game runs is allowed, with a restart required (ADR-4 decision 4).
- Copying mod settings overwrites files and deletes none, and is off by default (ADR-4 decision 3).
- The copy dialog lives on the Mods page's Installed tab, not the Worlds page (ADR-5 decision 3).

**Open for the maintainer:** the release this targets.

**Success criteria:** `just check` and the CI E2E set pass on each PR; on the dev stack, a world created with options and a reset world each start and report the chosen options, and a mod list copied onto the primary matches the test world's.

**Beads (proposed, not yet done):** an epic bead groups the stories, opened and closed with the epic (net 0). `VSS-ic59` closes with Stories 32.1, 32.2 and 32.5, `VSS-hnt1` with Story 32.6, `VSS-wshu` with Story 32.5: a net decrease of 3. No new bead is needed.
