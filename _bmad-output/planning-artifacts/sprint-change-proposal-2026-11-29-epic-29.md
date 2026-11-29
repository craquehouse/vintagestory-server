# Sprint Change Proposal: The File Manager Page (Epic 29)

**Date:** 2026-11-29
**Author:** BMAD planner (PM and Architect), for Matt
**Workflow:** correct-course (scope named by the maintainer; no question round)
**Scope classification:** Minor
**Status:** Scope named by Matt (2026-11-29): "let's do av87 and ak3j". Every decision below is the planner's, listed in section 5 for review.

## 1. Issue Summary

**Trigger:** two open beads on the same panel: `VSS-ak3j` (UI-106, the file manager's order is not clear: sort by name, default alphabetical, or by last modified, ascending or descending) and `VSS-av87` (UI-108, move the file manager from VSManager's tabs to a Game Server page).

**Problem:** the files are listed in a case-sensitive order with no control, and the file manager, which is about the game server's config files, sits among the manager's own settings.

**Evidence:** `architecture/epic-29-file-manager-page.md`, facts checked at `9d21c7da`.

## 2. Impact Analysis

**Epic impact:** Epics 1 to 25, 27 and 28 are done; none is invalidated. Epic 26 stays proposed. Epic 29 has 2 stories.

**Artifact conflicts:** none. The listings only gain a field. VSManager settings lose a tab. Seven E2E specs change how they open the file manager.

**Technical impact:** two API listing routes (additive), the file manager panel, a new Game Server route and nav item, VSManager settings.

## 3. Recommended Approach

**Direct adjustment:** 29.1 (sorting, API and web) first, then 29.2 (the move), stacked, each PR to `main`.

## 4. Detailed Change Proposals

FR383 to FR388 in `prd.md`; the epic and stories in `epics.md`; decisions in the architecture file, indexed in `architecture/index.md`.

**Beads:** `VSS-ak3j` maps to 29.1, `VSS-av87` to 29.2; each closes with an AAR after its story merges. An epic bead groups them.

## 5. Implementation Handoff

**Planner decisions not reviewed yet:**

- The listings add a `modified` map beside the unchanged name lists, and list names case-insensitively (ADR-1).
- Sorting in the web: Name (case-insensitive, natural numbers) or Last modified, Ascending/Descending, default Name ascending, folders first, remembered in `localStorage`; each file shows its time (ADR-2).
- The page is `/game-server/files`, "Config Files", after Settings, icon `FolderOpen`; shown whether or not a game server is installed (ADR-3).
- Leaving the page keeps unsaved edits through `config-drafts` ("Resume editing"); the open folder resets; no navigation block (ADR-3).
- VSManager loses the tab with no redirect, since nothing named it (ADR-4).

**On approval:** add the two stories to `sprint-status.yaml`, create the epic bead; implement 29.1.

**Success criteria:** both beads closed with AARs; `just check` and the CI E2E set pass on each PR.

**Backlog change (projected):** closes `VSS-ak3j` and `VSS-av87` (and the epic bead opened for them): net -2.
