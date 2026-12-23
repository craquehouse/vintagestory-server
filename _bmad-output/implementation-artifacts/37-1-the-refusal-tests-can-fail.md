# Story 37.1: The Refusal Tests Can Fail

Status: ready-for-dev

<!-- Implements Epic 37 ADR-1. FR462. No bead of its own; the epic's is VSS-a9oq. Branch story/37-1-the-refusal-tests-can-fail, from chore/epic-37-plan. -->

## Story

As a **maintainer**,
I want a test that names a refusal to fail when the refusal is gone, so that a lost access check does not reach a release.

## Acceptance Criteria

1. **Given** a missing key, an invalid key or a Monitor key on the log WebSocket, **then** a test asserts its close code (4001, 4001, 4003) (FR462; ADR-1 decision 1).
2. **Given** a path outside `Logs`, a symlink out of it, a wrong extension or a missing file, **then** a test asserts the refusal and which check made it.
3. **Given** each of those checks broken in turn in a scratch copy, **then** at least one test fails; the story has a table of the breaks and the tests that failed (decision 2).
4. **Given** the other tests listed in the Dev Notes, **then** each asserts what its name says, is renamed, or is deleted with the covering test named (decisions 3 and 4).
5. **Given** `api/tests`, **then** no test has an assertion or a refusal check inside `try` with `except Exception: pass`.
6. No product code changes (decision 5). `just check` green.

## Tasks / Subtasks

- [ ] Task 1: The log WebSocket refusals (AC 1, 2, 3)
- [ ] Task 2: The other tests that cannot fail or promise more than they check (AC 4, 5)
- [ ] Task 3: Validate (AC 6)

## Dev Notes

Decisions: `_bmad-output/planning-artifacts/architecture/epic-37-tests-that-can-fail-and-a-shorter-e2e-run.md`, ADR-1.

Line numbers are at `a6be0e94`.

- **Product code, read only:** `api/src/vintagestory_api/routers/console.py`, the log WebSocket at about 440 to 680: role check 505, filename check 517, containment check about 530. `tail_log_file` repeats the two file checks, so make sure a test tells the two layers apart.
- **No assertion or a swallowed one:** `api/tests/console/test_logs_endpoint.py:224,241,257,278,292,308,391,448`; `api/tests/console/test_coverage_additions.py:118,196,228` and `test_logs_ws_oserror_during_file_stat` (`test_logs_ws_keeps_streaming_after_read_error` in `test_logs_endpoint.py` tests that properly); `api/tests/console/test_logs_streaming.py:118` (its own comment says it only checks a normal connection); `api/tests/test_main.py:233`.
- **Names that promise more:** `api/tests/test_main.py:199,207` (CORS and request context, but only `/healthz` answers 200); `api/tests/server/test_internal_methods.py:417,429,438,467,616-647`; `api/tests/test_debug_logging.py:162-187`; `api/tests/test_config.py:955,962`.
- **A pattern that works:** the close code tests in `test_websocket_token_auth.py`. Invalid keys and Monitor tokens are also tested in `test_auth_logging.py` and there.
- The growth, rotation and deletion tests of `test_coverage_additions.py` overlap `test_logs_streaming.py`; remove one only when it is really covered.
- **Not this story's files:** those of Story 37.4 (`test_mod_models.py`, `test_mod_state*.py`, `test_health.py`, `test_scheduler.py`, `test_pending_restart.py`, `test_websocket.py`, `test_websocket_token_auth.py`).

## Dev Agent Record

### Agent Model Used

### Completion Notes List

### File List

### Change Log

- 2026-12-23: story created.

### Review
