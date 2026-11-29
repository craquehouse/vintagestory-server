# Sprint Change Proposal: Player Whitelist (Epic 27)

**Date:** 2026-11-29
**Author:** BMAD planner (PM and Architect), for Matt
**Workflow:** correct-course
**Scope classification:** Moderate
**Status:** Approved by Matt (2026-11-29). Scope answered by Matt (2026-11-29, four answers): read anytime and change only while the game runs; the whitelist mode shown and set next to the list; bans, picking from known players and Monitor read access in; a new Players page. Showing the whitelist's expiry and reason, and a reason when whitelisting, out. The other decisions are the planner's, listed in section 5 for review.

## 1. Issue Summary

**Trigger:** Epic 27 was proposed on 2026-11-20 by grouping the open beads (`VSS-msrt`, child `VSS-2n2`, API-021: "API to view/add/remove whitelisted players, UI component in Settings tab"). It had no stories, change proposal or ADRs. FR25 and FR26 (view and manage the whitelist) have been in the PRD since Epic 7 and were never built.

**Problem:** Since game 1.20 a dedicated server is whitelisted by default. Letting a friend in means typing `/whitelist add <name>` in the console, and there is no way to see who is on the list, who is banned or what mode applies without reading the game's files.

**Evidence:** see the facts in `architecture/epic-27-player-whitelist.md` (code at `b36897c9`, game 1.22.7). In short: the game keeps the lists in `Playerdata/playerswhitelisted.json` and `playersbanned.json` and overwrites them from memory; it changes them through `/whitelist`, `/ban`, `/unban` and `/hardban`, resolving offline names with its auth server; the replies do not name the player; the manager's reply waiting exists only inside Entity Spawning.

## 2. Impact Analysis

**Epic impact:** Epics 1 to 25 and 28 are done; none is invalidated. Epic 26 stays proposed. Epic 27 gets 7 stories.

**Story impact:** none in progress. Story 25.3's `EntitySpawningWatcher` is refactored onto a shared watcher in 27.1, with its tests unchanged.

**Artifact conflicts:**

- PRD: FR367 to FR382 added; FR287 ("player names are never returned or logged above DEBUG") narrowed: the new player routes return names and UIDs to Admin and Monitor, while metrics, the dashboard and logs keep counts only (ADR-8 decision 3).
- Epic 25 ADR-4 described a general reply watcher that was built specific to Entity Spawning; Epic 27 ADR-1 builds the general one.
- The bead `VSS-2n2` says "UI component in Settings tab"; Matt chose a Players page.
- UX: a new page in the Game Server nav group.

**Technical impact:** a console reply watcher and a player-access service in the API, new routes under `/players`, one new live setting (`WhitelistMode`, a new `choice` value type), new error codes (`PLAYER_COMMAND_NEEDS_RUNNING_SERVER`, `PLAYER_NAME_INVALID`, `PLAYER_NOT_FOUND`, `PLAYER_COMMAND_FAILED`, `PLAYER_FILE_INVALID`), a new web page. No new dependency.

## 3. Recommended Approach

**Direct adjustment:** plan Epic 27 now with a preparation story first.

- 27.1 builds the shared reply watcher and, before any code, records every command's exact reply on a throwaway container, so the later stories match what the game prints rather than strings read from the binary.
- API stories (27.2 to 27.5) before the web stories (27.6, 27.7), as in Epic 28.
- The game stays the only writer of its player files, which avoids a second implementation of the game's name lookup and any race with its own saves.

**Risks:** the auth server may be slow or unreachable (10-second timeout, 502); the game may write the files later than its reply (ADR-4 decision 3 overlay, decided by 27.1's findings); ban duration syntax is unknown until 27.1 runs it.

**Effort:** 7 stories, about two of Epic 28's size each for the API and one for each web story.

## 4. Detailed Change Proposals

The PRD FRs, the epic and its stories (with acceptance criteria) are in `prd.md` (FR367 to FR382) and `epics.md` ("Epic 27"). The decisions are in the architecture file, indexed in `architecture/index.md`.

**Beads:** `VSS-2n2` maps to 27.2 and 27.6 (whitelist API and page) and closes after 27.6. New beads under `VSS-msrt`: `VSS-msrt.1` (27.1), `VSS-msrt.2` (27.3), `VSS-msrt.3` (27.4), `VSS-msrt.4` (27.5), `VSS-msrt.5` (27.7). `VSS-msrt`'s description gets the story map.

**Pulled in:** none. The other open beads (`VSS-ak3j` file manager sorting, Epic 26's `VSS-jna` and `VSS-2kdt`) do not touch these files (backlog rule, 2026-11-17).

## 5. Implementation Handoff

**Planner decisions not reviewed yet:**

- A shared `ConsoleReplyWatcher`, with Entity Spawning moved onto it, and one player command at a time with a 10-second timeout (ADR-1).
- 27.1 records the real replies first; if a needed reply does not exist, the story stops and asks (ADR-2).
- The game's own name rule `^(\w|-){1,16}$` is enforced before any command, which also blocks command injection (ADR-4).
- "Already in that state" is a 200 with `changed: false`, not an error (ADR-4).
- Each whitelist entry shows `expired`, since an expired entry no longer lets the player in; bans show until and reason (ADR-5).
- `WhitelistMode` as a live `choice` setting, written to the file while stopped; `OnlyWhitelisted` is not shown (ADR-6).
- Bans take an optional reason (one line, 200 characters) and optional days (1 to 3650), permanent without; no separate kick; no IP bans created (ADR-7).
- `GET /players` from `playerdata.json`, with the online flag from the tracker; FR287 narrowed so names reach Admin and Monitor through the player routes only (ADR-8).
- The Players page at `/game-server/players` after Mods; the mode stays settable while stopped; change controls hidden for Monitor (ADR-9).

**Scope:** Moderate. Direct implementation by the dev workflow (`create-story`, `dev-story`), one story at a time; code review delegated per the `code-review-delegation` memory.

**On approval:** add the seven stories to `sprint-status.yaml`, create the five new beads and the story map on `VSS-msrt`; then create Story 27.1.

**Success criteria:** the beads closed with AARs; `just check` and the CI E2E set pass on each PR; on a throwaway container, a player is whitelisted, banned and unbanned from the Players page, and the mode change is seen by the game.

**Backlog change (projected):** closes `VSS-2n2` and the epic bead `VSS-msrt`, opens and closes five story beads: net -2.
