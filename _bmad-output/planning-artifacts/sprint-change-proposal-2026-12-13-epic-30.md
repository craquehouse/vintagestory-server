# Sprint Change Proposal: Player Records (Epic 30)

**Date:** 2026-12-13
**Author:** BMAD planner (PM and Architect), for Matt
**Workflow:** correct-course (scope named by the maintainer; no question round)
**Scope classification:** Moderate
**Status:** Scope named by Matt (2026-12-13): "add the player notes and history to rc.2". Every decision below is the planner's, listed in section 5 for review.

## 1. Issue Summary

**Trigger:** `VSS-l8q6` (a private note on a player) and `VSS-5ood` (sessions, last seen, total time played).

**Problem:** an admin cannot see who has stopped playing or how much anyone plays, and has nowhere to write who a player is or the story behind a ban. A ban's reason is one line stored by the game and is lost with the ban.

**Evidence:** `architecture/epic-30-player-records.md`, facts checked at `0bf0c23d`.

## 2. Impact Analysis

**Epic impact:** none is invalidated. Epic 26 (login) stays proposed. Notes hold personal data that its login would protect; until then they are only as private as the web UI's key (section 5).

**Artifact conflicts:** none. FR379 (no names in logs) is extended to notes, addresses and times.

**Technical impact:** one recorder fed by the player tracker, two state files, three routes under `/players`, new error codes, the Players page. No new dependency. The game is never written to.

## 3. Recommended Approach

**Direct adjustment:** 30.1 and 30.2 in parallel (API), then 30.3 (web), each PR to `main`.

**Risks:** a missed or misread leave line would inflate time played, so every way the game can end closes sessions (ADR-2). Real join and leave lines need a game client; tests use the maintainer's recorded lines from Story 22.1.

## 4. Detailed Change Proposals

FR389 to FR398 in `prd.md`; the epic and stories in `epics.md`; decisions in the architecture file, indexed in `architecture/index.md`.

**Beads:** `VSS-5ood` closes after 30.1 and 30.3, `VSS-l8q6` after 30.2 and 30.3. An epic bead groups them.

## 5. Implementation Handoff

**Confirmed by the maintainer (2026-12-13):**

- Notes may be only as private as the web UI's key for now: they are Admin only, for reading too, and where the web UI is given the Admin key, everyone who can open it reads them (ADR-4).
- Single sessions are kept for one year (365 days), totals for good (ADR-3).

**Planner decisions not reviewed yet:**

- History is open to Monitor, as the player lists are (ADR-3).
- One note per player with its last change, not a dated list (ADR-4).
- Player addresses are never stored (ADR-2).
- Plain JSON files in the manager's state, not a database (ADR-1).

**Success criteria:** both beads closed with AARs; `just check` and the CI E2E set pass on each PR.

**Backlog change (projected):** closes `VSS-5ood` and `VSS-l8q6` (and the epic bead opened for them): net -2.
