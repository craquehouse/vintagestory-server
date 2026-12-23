# Sprint Change Proposal: Pages and Tests Without the Wait (Epic 36)

**Date:** 2026-12-23
**Trigger:** the maintainer, in conversation: "tests take too long, especially e2e"
**Scope:** a new epic, five stories

## 1. Issue Summary

A pull request waits about 11.5 minutes for CI, and E2E alone takes 10 of them. Measuring showed three causes: the app itself makes every page wait 300 ms or more, CI runs the E2E tests on one worker, and the wide-font run repeats tests the font cannot change. The first one affects every user too.

**Decided by the maintainer (2026-12-23):** write the five steps up as a small epic and start with the page-load fix.

**Evidence:** `architecture/epic-36-pages-and-tests-without-the-wait.md`.

## 2. Impact Analysis

**Epic impact:** none invalidated. Epic 26 (login, backlog) will change what `App.tsx` shows without a key; Story 36.1 changes how its routes are declared.

**Technical impact:** no API route, setting or error code changes. One new development dependency, `pytest-xdist` (Story 36.4). Page chunks are the same.

## 3. Recommended Approach

**Direct adjustment:** a new epic, five stories, with no preparation story. The measurements were made during planning.

**Order:** 36.1 first, because it changes the times the others are judged by. 36.2 before 36.3. 36.4 and 36.5 are independent. Each PR to `main`.

**Effort:** 36.1 small, 36.2 small to medium, 36.3 small, 36.4 small, 36.5 small.

**Expected result (an estimate):** the E2E job takes 4 to 5 minutes instead of 10. CI's runners have fewer cores than the machine measured, so Story 36.3 records the real number.

**Risks:**

- **New flaky tests.** Story 36.2 removes the known races first, and Story 36.3 reports any test that needed a retry.
- **A blank page for up to 300 ms on a slow connection,** where the layout used to show at once. "Loading..." then shows as before.
- **Less wide-font coverage** on the pages ADR-4 names.

## 4. Detailed Change Proposals

- `prd.md`: FR456 to FR460.
- `epics.md`: the FR coverage rows, Epic 36 with Stories 36.1 to 36.5.
- `architecture/epic-36-pages-and-tests-without-the-wait.md`: ADR-1 to ADR-4, indexed in `architecture/index.md`.
- `sprint-status.yaml`: `epic-36` and its five stories, added with `just sprint`.

**Left out of this epic:** `VSS-jna` and `VSS-2kdt` stay in Epic 26. `VSS-asva` (measure polling and re-renders), `VSS-edym` (API fixtures) and `VSS-uzwy` (modpack export with many files) share no files with it. No retrospective items are open.

## 5. Implementation Handoff

**Planner decisions not reviewed yet:**

- The first render waits up to 300 ms for the page's code (ADR-1 decision 4).
- 2 workers first, then 4 if CI is as stable with them (ADR-2 decision 4).
- E2E stays one CI job (ADR-2 decision 6).
- The tests left out of the wide-font run (ADR-4).

**Success criteria:** five CI runs in a row with no failed or flaky E2E test, and the E2E job at 5 minutes or less.

**Beads:** an epic bead groups the stories, opened and closed with the epic (net 0). No open bead covers this work.
