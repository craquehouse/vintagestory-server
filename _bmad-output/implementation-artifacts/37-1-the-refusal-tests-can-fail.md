# Story 37.1: The Refusal Tests Can Fail

Status: in-progress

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

- [x] Task 1: The log WebSocket refusals (AC 1, 2, 3)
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

Claude Opus 5.6 (`claude-opus-5-6`)

### Completion Notes List

**Task 1: the log WebSocket refusals**

- The refusal tests assert the close code and the reason. A lost check makes them fail: they expect the connection to close before any text.
- `tail_log_file` repeats the two file checks and also ends in 4005, but with other reasons: "Invalid log filename" and "Path traversal attempt detected". The endpoint says "Invalid filename" and "Invalid path". The reason therefore shows which layer refused.
- The path test now asks for a log file that exists outside `Logs`. The symlink test no longer skips when a symlink cannot be made.

Deleted, with the test that covers each:

| Deleted test | Covered by |
|---|---|
| `test_logs_endpoint.py::test_logs_ws_requires_api_key`, `test_logs_ws_rejects_invalid_key` | `test_auth_logging.py::test_rejected_key_is_not_logged` (log WebSocket cases: 4001 and the logged reason) |
| `test_logs_endpoint.py::test_logs_ws_handles_tail_file_access_error` (it asked for a missing file) | `test_coverage_additions.py::test_logs_ws_tail_file_access_exception` (repaired) and `test_logs_ws_rejects_missing_file` (repaired) |
| `test_logs_streaming.py::test_logs_ws_rejects_path_with_valueerror` | `test_logs_ws_rejects_symlink_attack` (repaired): a real symlink raises the same `ValueError` |
| `test_logs_streaming.py::test_logs_ws_handles_oserror_during_streaming`; `test_coverage_additions.py::test_logs_ws_with_permission_error_simulation`, `test_logs_ws_oserror_during_file_stat` | `test_logs_endpoint.py::test_logs_ws_keeps_streaming_after_read_error` |
| `test_coverage_additions.py::test_logs_ws_tail_file_not_found_exception` | `test_logs_ws_handles_missing_file_during_tail` in the same file, and `test_logs_endpoint.py::test_logs_ws_handles_tail_file_not_found_error` |
| `test_coverage_additions.py::test_logs_ws_with_actual_file_growth` | `test_logs_streaming.py::test_logs_ws_reads_new_content_in_chunks` and `test_logs_ws_streams_lines_written_while_the_history_is_sent` |
| `test_coverage_additions.py::test_logs_ws_with_file_rotation_simulation` | `test_logs_streaming.py::test_logs_ws_detects_file_rotation` |
| `test_coverage_additions.py::test_logs_ws_with_file_deletion_during_streaming` | `test_logs_streaming.py::test_logs_ws_handles_file_deletion` |

**The breaks (AC 3)**

Each break was made alone in a copy of `api/src` outside the repository. The tests of `tests/console` ran against that copy, and for all but the third row `tests/test_logs_service.py` too. All breaks are in `logs_websocket`; `tail_log_file` stayed as it is. The table lists every test that failed.

| Break | Tests that failed |
|---|---|
| Missing key accepted as Admin | `test_rejected_key_is_not_logged[missing_key, logs/ws]` |
| Invalid key accepted as Admin | `test_rejected_key_is_not_logged[invalid_key, logs/ws]` |
| Monitor API key accepted, Monitor token still refused | `test_logs_ws_rejects_monitor_role` |
| Monitor role accepted, key and token | `test_logs_ws_rejects_monitor_role`, `test_logs_websocket_rejects_monitor_token` |
| Filename check off | `test_logs_ws_rejects_path_traversal`, `test_logs_ws_rejects_invalid_extension` |
| Filename check looks at the extension only | `test_logs_ws_rejects_path_traversal` |
| Filename check looks at the path only | `test_logs_ws_rejects_invalid_extension` |
| Containment check off | `test_logs_ws_rejects_symlink_attack` |
| Filename and containment checks off | `test_logs_ws_rejects_path_traversal`, `test_logs_ws_rejects_invalid_extension`, `test_logs_ws_rejects_symlink_attack` |
| `OSError` from resolving the path not caught | `test_logs_ws_rejects_path_with_oserror` |
| Missing file check off | `test_logs_ws_rejects_missing_file` |

These breaks show that the tests named as cover for deleted ones can fail:

| Break | Tests that failed |
|---|---|
| `LogFileAccessError` from the history not caught | `test_logs_ws_tail_file_access_exception` |
| `LogFileNotFoundError` from the history not caught | `test_logs_ws_handles_missing_file_during_tail`, `test_logs_ws_handles_tail_file_not_found_error` |
| `OSError` while streaming ends the stream | `test_logs_ws_keeps_streaming_after_read_error` |
| Rotation not noticed | `test_logs_ws_detects_file_rotation` |
| Deletion not handled | `test_logs_ws_handles_file_deletion` |
| New content not sent | 13 tests, among them `test_logs_ws_reads_new_content_in_chunks` |

### File List

- `_bmad-output/implementation-artifacts/37-1-the-refusal-tests-can-fail.md`
- `api/tests/console/test_coverage_additions.py`
- `api/tests/console/test_logs_endpoint.py`
- `api/tests/console/test_logs_streaming.py`

### Change Log

- 2026-12-23: story created.
- 2026-12-23: Task 1 done.

### Review
