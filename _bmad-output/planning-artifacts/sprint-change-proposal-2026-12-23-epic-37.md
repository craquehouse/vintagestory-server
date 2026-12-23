# Sprint Change Proposal: Tests That Can Fail, and a Shorter E2E Run (Epic 37)

**Date:** 2026-12-23
**Trigger:** the maintainer, in conversation: a second pass over CI for "low value tests, tests that need to be refactored", then "let's put a small epic together for this"
**Scope:** a new epic, five stories, one of them waiting for a decision

## 1. Issue Summary

Epic 36 brought the E2E job from 616 s to about 275 s. It still decides how long a pull request waits. The second pass also found API tests that pass whatever the code does, among them the only one for a Monitor key on the log WebSocket.

**Evidence:** `architecture/epic-37-tests-that-can-fail-and-a-shorter-e2e-run.md`.

## 2. Impact Analysis

**Epic impact:** none. Epic 26 (login, backlog) will change WebSocket access; Story 37.1 gives it tests that notice a mistake.

**Technical impact:** tests, CI and documentation only. No product code, route or setting changes.

## 3. Recommended Approach

**Order:** 37.1, 37.2 and 37.4 at the same time; 37.3 after 37.2, because two E2E runs cannot share a machine. 37.5 waits.

**Expected result (an estimate):** E2E about 40 to 80 s shorter with 37.2 and 37.3. 37.1 and 37.4 save no waiting.

**Risks:**

- **Fewer fresh page loads** in the layout tests; ADR-2 decision 2 keeps the two that matter most.
- **A useful test removed by mistake** in 37.4; ADR-4 compares coverage and keeps a test in doubt.
- **A library missing in CI** after 37.3; the job then fails at once with a clear message.

## 4. Detailed Change Proposals

- `prd.md`: FR462 to FR466.
- `epics.md`: the FR coverage rows, Epic 37 with Stories 37.1 to 37.5.
- `architecture/epic-37-tests-that-can-fail-and-a-shorter-e2e-run.md`: ADR-1 to ADR-5, indexed.
- Story files for 37.1 to 37.4; `sprint-status.yaml` through `just sprint`.

**Left out:** the open beads. `VSS-jna` and `VSS-2kdt` stay in Epic 26; `VSS-uzwy`, `VSS-asva` and `VSS-edym` share no files with this epic. No retrospective items are open.

## 5. Implementation Handoff

**Who:** Claude Opus 5.6 agents implement, each on its story's branch; Gemini Helium at medium reviews each story, read only (the maintainer's choice for this epic).

**Planner decisions not reviewed yet:**

- Only `components/ui` loses its class name tests (ADR-4 decision 2).
- Fresh loads stay at 390 and 1024 px (ADR-2 decision 2).
- A developer's browser install keeps the system packages (ADR-3 decision 1).

**Success criteria:** every broken refusal check fails a test; five CI runs in a row with no failed or flaky E2E test; the new E2E time recorded.

**Beads:** an epic bead groups the stories (net 0).
