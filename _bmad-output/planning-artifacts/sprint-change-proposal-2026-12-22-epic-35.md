# Sprint Change Proposal: A Console You Can Read and Search (Epic 35)

**Date:** 2026-12-22
**Trigger:** the maintainer, reviewing the open beads in conversation
**Scope:** a new epic, six stories

## 1. Issue Summary

**Trigger:** the maintainer asked what epic the open beads could make. Three of them ask for a better console and change the same files: colours by level (`VSS-uk32`), the game's markup shown as styling (`VSS-m16u`) and text search (`VSS-cb33`).

**Decided by the maintainer (2026-12-22):** those three, with `VSS-5ebd` (author colours in mod descriptions), `VSS-64d0` (choose all config files in a modpack export) and `VSS-08c5` (light flash before the dark theme). For `VSS-5ebd`: PR #280 is accepted, mod descriptions keep the theme's colours, and Epic 21 ADR-11 is amended.

**Evidence:** `architecture/epic-35-readable-searchable-console.md`, with facts checked at `0034a3f4`. Four facts shape the design:

- The console keeps no copy of its lines, so no display option can change a line already shown. That is why Story 35.1 comes first.
- A reconnect writes up to 100 lines again that are already on screen. No bead covers it; Story 35.1 fixes it.
- Control characters in the game's output reach the terminal and are obeyed. Whether a player can send one through chat was not tested. Story 35.1 closes it either way.
- The development logs hold no markup, so Story 35.3 starts by collecting real samples.

## 2. Impact Analysis

**Epic impact:** none invalidated. Epic 26 (login, backlog) also changes the two WebSocket hooks. Story 35.1's change there is the number of history lines and a signal for a new connection.

**Artifact conflicts:** Epic 21 ADR-11 decision 7 contradicts the code since PR #280. Story 35.3 amends it.

**Technical impact:**

- Web only. No API route, setting or error code changes.
- One new dependency, `@xterm/addon-search` (MIT, from the xterm.js project).
- Two new preferences in the `vs_ui_prefs` cookie. An older cookie gets the defaults.
- One new static file, `/theme.js`. The Content-Security-Policy is unchanged.

**Docs:** the README's console section, if it has one, gains the view options and search (Story 35.4).

## 3. Recommended Approach

**Direct adjustment:** a new epic, six stories, with no preparation story. The one open question, real markup samples, is the first task of Story 35.3.

**Order:** 35.1, 35.2, 35.3, 35.4 one after another, because each changes `ConsolePanel.tsx`. 35.5 and 35.6 are independent and can go at any time. Each PR to `main`.

**Effort:** 35.1 medium, 35.2 small to medium, 35.3 medium, 35.4 medium, 35.5 small, 35.6 small.

**Risks:**

- **Player text is parsed.** The parser has a fixed list of tags, makes no HTML and no clickable link, and leaves anything else as text.
- **Redrawing 2000 lines** on an option change or reconnect could be slow. Story 35.1 measures it in a browser and records the number.
- **xterm calls the API behind search highlights "proposed",** so an xterm upgrade can change it. The E2E test for search would fail.
- **The markup may not look as the bead says.** Story 35.3 changes the list to fit the samples. If no sample can be found, it stops and asks.

## 4. Detailed Change Proposals

- `prd.md`: FR445 to FR455 under "Epic 35: A Console You Can Read and Search".
- `epics.md`: the FR coverage rows, Epic 35 with Stories 35.1 to 35.6.
- `architecture/epic-35-readable-searchable-console.md`: ADR-1 to ADR-8, indexed in `architecture/index.md`.
- `sprint-status.yaml`: `epic-35` and its six stories, backlog, added with `just sprint`.

**Deferred:** searching a log file beyond the kept lines; filtering by level; clickable links in the console.

**Left out of this epic:** `VSS-jna` and `VSS-2kdt` stay in Epic 26. `VSS-asva` (measure polling) and `VSS-edym` (API fixtures) share no files with it.

## 5. Implementation Handoff

**Open for the maintainer:** the release this targets.

**Planner decisions not reviewed yet:**

- The console keeps 2000 lines, and a reconnect replaces them with the server's history (ADR-1).
- Control characters are shown as symbols (ADR-2).
- Level colours are off by default, markup styling is on by default (ADR-3, ADR-4).
- Links in the console show their address and cannot be clicked (ADR-4 decision 4).
- Search covers the kept lines only (ADR-6 decision 6).
- "Select all" and "Invert selection" instead of an exclude mode (ADR-7 decision 3).

**Success criteria:**

- `just check` and the CI E2E set pass on each PR.
- On the dev stack, an Admin turns on level colours, finds a word in the console and in a log file, and sees no repeated lines after the API restarts.

**Beads:**

- An epic bead groups the stories, opened and closed with the epic (net 0).
- `VSS-uk32` closes with Story 35.2, `VSS-m16u` and `VSS-5ebd` with 35.3, `VSS-cb33` with 35.4, `VSS-64d0` with 35.5, `VSS-08c5` with 35.6.
- A net decrease of 6.
