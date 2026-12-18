# Sprint Change Proposal: World Profiles (Epic 31)

**Date:** 2026-12-17
**Author:** BMAD planner (PM and Architect), for Matt
**Workflow:** correct-course, batch mode (the design was agreed in conversation first)
**Scope classification:** Moderate
**Status:** Approved by Matt (2026-12-17). Scope and five decisions named by Matt (2026-12-17); the rest are the planner's, listed in section 5.

## 1. Issue Summary

**Trigger:** a new requirement from the maintainer, not a story: "manage multiple worlds in the same server, i.e. if I wanted to run a test world or test new mods without impacting the main world."

**Problem:** the manager runs one world. Every mod install, config change or game version test happens on the world players use, and there is nowhere to try a mod set first.

**Options weighed in conversation:** a second manager container (works today, no code, two UIs), world profiles with one running at a time, and several worlds running at once. Matt chose **world profiles**: one game process, the same port, one UI, a switch between worlds. Concurrent worlds stay possible later: Story 31.1's refactor is the same one they would need.

**Evidence:** `architecture/epic-31-world-profiles.md`, facts checked at `ed35816a`. Two facts shape the design:

- `templates/serverconfig-template.json` and the maintainer's live config list `"/data/serverdata/Mods"` in `ModPaths`. A config copied as it is would make a test world load the main world's mods. ADR-4 decision 6 rewrites such paths, and ADR-3 decision 6 refuses to switch to a world that still names another world's folder.
- `state/players/` holds both a per-world file (`history.json`) and a global one (`notes.json`), so the state move splits them (ADR-1 decision 5).

## 2. Impact Analysis

**Epic impact:** no epic is invalidated. Epic 26 (login, proposed) is unaffected. The header badge (ADR-7 decision 1) sits next to where `VSS-n2fn.1` would show the last known status; the two do not conflict.

**Artifact conflicts:** none in the PRD. FR403 changes what every existing page reads from (the active world), not how it behaves. The architecture's single data folder (`/data/serverdata`) becomes "the main world's data folder"; ADR-1 records this.

**Technical impact:**

- About 70 references in 10 files move from `Settings.serverdata_dir` and per-world `state_dir` to the active world (Story 31.1).
- A one-time move of the main world's manager state into `vsmanager/worlds/main` (Story 31.2). The game data stays in `/data/serverdata`.
- New `/worlds` routes, 11 error codes and one metric. No new dependency. The Docker image and compose files do not change: everything stays under `/data`.
- Disk: each world is a full data folder. A copy needs its size free plus 1 GiB.

**Docs:** the README's data layout gains `/data/worlds` and `vsmanager/worlds` (Stories 31.2 and 31.3). Its config history section names `vsmanager/state/config-history/`, which becomes `vsmanager/worlds/<id>/config-history/`, and its disk cleanup and Config Files sections become "the active world's" (Story 31.2).

## 3. Recommended Approach

**Direct adjustment:** a new epic, four stories. 31.1 (a refactor with no behaviour change), then 31.2 (registry, move, switch), then 31.3 (create and delete, API) and 31.4 (web) in parallel, each PR to `main`.

**Effort:** 31.1 large, 31.2 and 31.3 medium to large, 31.4 medium.

**Risks:**

- **A missed path in 31.1** would let one world write into another. Removing `Settings.serverdata_dir` turns a miss into a type error, and 31.2's tests switch between two worlds and check every page.
- **The state move** runs on every existing install. It only renames, never overwrites, and can be repeated after an interruption (ADR-1 decision 5).
- **Copying a large save** takes time and space. It runs in the background, checks space first, and works in a staging folder so a failure leaves nothing behind (ADR-4 decisions 3 and 4).

## 4. Detailed Change Proposals

- `prd.md`: FR399 to FR414 under "Epic 31: World Profiles".
- `epics.md`: the FR coverage rows, Epic 31 with Stories 31.1 to 31.4.
- `architecture/epic-31-world-profiles.md`: ADR-1 to ADR-7, indexed in `architecture/index.md`.

**Deferred:**

- **Promote a mod list** onto an existing world, with the differences listed for review first. It reuses Story 31.3's mod copy.
- A different game version per world. Today every world runs the one installed version, which the "Copy of…" path makes clear: a world saved by a newer game version cannot go back.
- Several worlds running at once.

## 5. Implementation Handoff

**Decided by the maintainer (2026-12-17):**

- World profiles, one running at a time (option 2 of 3).
- Every new world has the whitelist on (ADR-4 decision 5).
- A **primary** world: it can be renamed and the role handed to another world; it cannot be deleted (ADR-5 decisions 1 and 2).
- A switch leaves the game stopped (ADR-3 decision 3).
- A new world can start with another world's mod list; promote is not in this epic (ADR-4 decision 7).

**Planner decisions not reviewed yet:**

- "World" is the word in the UI and the API (`/worlds`, a Worlds tab), not "profile" (ADR-1).
- The main world's game data stays in `/data/serverdata`; only its manager state moves (ADR-1 decision 3).
- Player notes are shared by every world; player history is per world (ADR-1 decision 4, ADR-4 decision 8).
- A new blank or mods world takes the **primary's** `serverconfig.json` (port, password, roles) with world-specific keys reset, and its `ServerName` gets ` - <name>` added (ADR-4 decision 5).
- "Mods from…" works while the source world runs; "Copy of…" needs it stopped (ADR-4 decision 2).
- A full copy leaves out logs, backups and the cache, and starts with no player history or config history (ADR-4 decision 7).
- "Copy whitelist, bans and roles" copies `playerswhitelisted.json`, `playersbanned.json` and `playerdata.json`; it is off by default (ADR-4 decision 7).
- `main` can be deleted once it is no longer primary or active (ADR-5 decision 4).
- Scheduled jobs act on whatever world is active, including a scheduled restart of a test world (ADR-3 decision 5).

**Open for the maintainer:** the release this targets (v0.3.0 is in release candidates; this reads as v0.4.0).

**Success criteria:** `just check` and the CI E2E set pass on each PR; on a copy of a real data folder, the state move completes, a mods-from world starts with the same mods enabled, and switching back to the primary world shows it unchanged.

**Beads and sprint status (proposed, not yet done):** no open bead is in this scope. Following Epic 30, an epic bead would group the stories, opened and closed with the epic: net 0. The open beads that touch the same files, `VSS-n2fn.1` (header) and `VSS-wshu` (narrow layouts overflow), belong to other concerns; pulling `VSS-wshu` into Story 31.4 is possible, because the badge adds to the header's width. Sprint status needs `epic-31` and its four stories added with `just sprint add-story`.
