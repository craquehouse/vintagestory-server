# Story 37.4: Tests That Repeat Others Are Gone

Status: in-progress

<!-- Implements Epic 37 ADR-4. FR465. No bead of its own; the epic's is VSS-a9oq. Branch story/37-4-tests-that-repeat-others-are-gone, from chore/epic-37-plan. -->

## Story

As a **maintainer**,
I want no copied tests and none that only test a library, so that a change to the code does not mean changing tests that protect nothing.

## Acceptance Criteria

1. **Given** the exact copies in the Dev Notes, **then** each was compared by reading, set-up included, and one of each remains (FR465; ADR-4 decision 1).
2. **Given** `web/src/components/ui`, **then** the tests of variants, behaviour and accessibility remain and those that only repeat a fixed class, slot or tag are gone (decision 2).
3. **Given** `test_mod_models.py`, **then** validators, defaults, required and optional fields and exact response forms are still tested, and tests that set a field and read it back are gone (decision 3).
4. **Given** coverage before and after, **then** the story records both, and any line or branch no longer covered is explained (decision 4).
5. The story lists what was removed, by file and reason, with test counts before and after. No product code changes. `just check` green.

## Tasks / Subtasks

- [x] Task 1: Exact copies, API and web (AC 1)
- [x] Task 2: `web/src/components/ui` (AC 2)
- [ ] Task 3: `test_mod_models.py` (AC 3)
- [ ] Task 4: Coverage and validation (AC 4, 5)

## Dev Notes

Decisions: `_bmad-output/planning-artifacts/architecture/epic-37-tests-that-can-fail-and-a-shorter-e2e-run.md`, ADR-4.

Line numbers are at `a6be0e94`.

- **API copies:** `test_mod_state_coverage.py:185-206` and `test_mod_state.py:1116-1135` (4 tests); `test_health.py:59/217` and `186/223`; `test_scheduler.py:46/67`; `test_pending_restart.py:13` and `test_mod_state.py:2046`; `test_websocket.py:46/428`; `test_websocket.py:57` and `test_websocket_token_auth.py:163`.
- **Web copies, from a scan that can be wrong when the set-up around a test differs:** `ConsolePanel.test.tsx:282/300`, `329/1012`, `349/1021`; `utils.test.ts:73-103/144-156`; `use-browse-mods.test.tsx:1410/1708`.
- **`web/src/components/ui/*.test.tsx`:** 3377 lines, 223 tests; about 110 check only a class, slot or tag. Most came from a coverage push (285857d5).
- **`test_mod_models.py`:** 1234 lines.
- `test_scheduler.py:294,320` wait 1.5 s each to see APScheduler repeat a job. Remove them only if our own code's part is tested elsewhere.
- Baseline: 6919 API tests, 5933 web tests. Coverage: `just coverage-api`, `just coverage-web`.
- **Not this story's files:** those Story 37.1 lists (`api/tests/console/` except `test_websocket.py` and `test_websocket_token_auth.py`, which are this story's; `test_main.py`, `test_internal_methods.py`, `test_debug_logging.py`, `test_config.py`).

## Dev Agent Record

### Agent Model Used

### Completion Notes List

### File List

### Change Log

- 2026-12-23: story created.

### Review
