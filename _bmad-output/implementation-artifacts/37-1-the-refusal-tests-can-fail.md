# Story 37.1: The Refusal Tests Can Fail

Status: review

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
- [x] Task 2: The other tests that cannot fail or promise more than they check (AC 4, 5)
- [x] Task 3: Validate (AC 6)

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
- The path test now asks for a log file that exists outside `Logs`, by two paths. The filename check also refuses names that start with a dot, so only `sub/../../secret.log` proves the path part. The symlink test no longer skips when a symlink cannot be made.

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

Each break was made alone in a copy of `api/src` outside the repository. The tests of `tests/console` ran against that copy, and for all but the third row `tests/test_logs_service.py` too. All breaks are in `logs_websocket`, and `tail_log_file` stayed as it is, unless the row says otherwise. The table lists every test that failed.

| Break | Tests that failed |
|---|---|
| Missing key accepted as Admin | `test_rejected_key_is_not_logged[missing_key, logs/ws]` |
| Invalid key accepted as Admin | `test_rejected_key_is_not_logged[invalid_key, logs/ws]` |
| Monitor API key accepted, Monitor token still refused | `test_logs_ws_rejects_monitor_role` |
| Monitor role accepted, key and token | `test_logs_ws_rejects_monitor_role`, `test_logs_websocket_rejects_monitor_token` |
| Filename check off | `test_logs_ws_rejects_path_traversal` (both paths), `test_logs_ws_rejects_invalid_extension` |
| Filename check replaced by an extension test: the path part and the rule against hidden files both off | `test_logs_ws_rejects_path_traversal` (both paths) |
| Only the path part off, in `validate_log_filename` (so in `tail_log_file` too) | `test_logs_ws_rejects_path_traversal[sub/../../secret.log]`, `test_validate_log_filename_rejects_path_traversal` |
| Filename check replaced by a path test | `test_logs_ws_rejects_invalid_extension` |
| Containment check off | `test_logs_ws_rejects_symlink_attack` |
| Filename and containment checks off | `test_logs_ws_rejects_path_traversal` (both paths), `test_logs_ws_rejects_invalid_extension`, `test_logs_ws_rejects_symlink_attack` |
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

**Task 2: the other tests**

Now assert what their names say:

| Test | Asserts |
|---|---|
| `test_main.py::test_cors_middleware_configured` | An allowed origin gets `Access-Control-Allow-Origin`, another one does not |
| `test_main.py::test_request_context_middleware_configured` | The app's own log line about a request has a request ID, 36 characters long |
| `test_internal_methods.py::test_update_mod_service_logs_debug_message`, `test_update_mod_service_logs_on_exception` | The debug line and its fields |
| `test_internal_methods.py::test_clear_pending_restart_handles_exception_gracefully` | The failure is logged at debug level and not raised |
| `test_internal_methods.py::test_read_stream_handles_stream_errors`, `test_monitor_process_handles_exceptions` | The error line; for the stream also that the line read before is kept |
| `test_internal_methods.py::test_read_stream_handles_cancelled_error`, `test_monitor_process_handles_cancelled_error` | Nothing is logged; for the monitor also that the state stays `RUNNING` |
| `test_debug_logging.py::test_configure_logging_debug_enables_debug_level`, `test_configure_logging_production_filters_debug` | Which lines are written |
| `test_config.py::test_configure_logging_with_invalid_log_level` | The fallback to DEBUG or INFO, one case for each mode |

Deleted, with the test that covers each:

| Deleted test | Covered by |
|---|---|
| `test_main.py::test_websocket_router_included` | `test_auth_logging.py::test_rejected_key_is_not_logged` (console WebSocket cases, on the same app) |
| `test_internal_methods.py::test_update_mod_service_handles_exception_gracefully` | `test_update_mod_service_logs_on_exception` in the same file: the same path, with another exception |
| `test_debug_logging.py::test_configure_logging_respects_log_level_override`, `test_config.py::test_configure_logging_with_valid_log_level` | `test_runtime_debug_toggle.py::test_start_up_level_and_renderer` |

No test was renamed.

The breaks, made as in Task 1, with every test that failed among the changed files, `test_runtime_debug_toggle.py`, `test_request_context.py` and `test_auth_logging.py`:

| Break | Tests that failed |
|---|---|
| CORS allows every origin | `test_cors_middleware_configured` (other origin) |
| CORS allows no origin | `test_cors_middleware_configured` (allowed origin) |
| `RequestContextMiddleware` not added | `test_request_context_middleware_configured` |
| Console WebSocket at another path | `test_rejected_key_is_not_logged` (both console cases) |
| Unknown level gives INFO in debug mode | `test_configure_logging_with_invalid_log_level[True]` |
| Unknown level gives DEBUG outside debug mode | `test_configure_logging_with_invalid_log_level[False]` |
| Given level ignored | `test_start_up_level_and_renderer` (4 cases), `test_switch_round_trip_returns_to_the_configured_level`, `test_warning_filters_out_api_starting` |
| Default levels swapped | `test_configure_logging_debug_enables_debug_level`, `test_configure_logging_production_filters_debug` |
| Mod service update not logged | `test_update_mod_service_logs_debug_message` |
| Mod service update raises, or logs another event | `test_update_mod_service_logs_on_exception` |
| Clearing the pending restart raises | `test_clear_pending_restart_handles_exception_gracefully` |
| Stream read error raised | `test_read_stream_handles_stream_errors` |
| Stream cancellation raised, or logged as an error | `test_read_stream_handles_cancelled_error` |
| Monitor error raised | `test_monitor_process_handles_exceptions` |
| Monitor cancellation raised, or taken for an exit | `test_monitor_process_handles_cancelled_error` |

**AC 5:** a search of the syntax trees of `api/tests` finds three `try` blocks left with `except Exception`. None has an assertion or a refusal check inside. `test_coverage_additions.py:157` and `test_logs_endpoint.py:321` assert after the block. `test_websocket.py:214` is a file of Story 37.4: its comment says "the send should fail", which nothing asserts; it only asserts afterwards that no subscriber is left.

**After the review: more tests with the same weakness**

The story did not list these. The coordinator added them to it.

| Test | What was done |
|---|---|
| `test_config.py::test_configure_logging_adds_merge_contextvars_debug`, `..._production` | They check the output of `configure_logging` itself, no longer that of a configuration of their own |
| `test_main.py::test_cors_logging_includes_method_and_path`, `..._user_agent`, `..._status_code` | They assert the field with its value on the line of that event |
| `test_debug_logging.py::test_debug_logs_emitted_when_debug_true` | Deleted; covered by `test_configure_logging_debug_enables_debug_level` in the same file |
| `test_debug_logging.py::test_debug_logs_not_emitted_when_debug_false` | Deleted; covered by `test_configure_logging_production_filters_debug` in the same file |
| `test_debug_logging.py::test_info_warning_error_always_emitted` | Deleted; covered by `test_runtime_debug_toggle.py::test_start_up_level_and_renderer` |
| `test_debug_logging.py::test_request_id_in_debug_logs` | Deleted; covered by `test_configure_logging_adds_merge_contextvars_debug` and `test_request_context.py::test_request_id_consistent_across_logs` |

The breaks, with the tests that failed in `test_logs_endpoint.py`, `test_main.py`, `test_config.py`, `test_debug_logging.py`, `test_runtime_debug_toggle.py` and `test_request_context.py`:

| Break | Tests that failed |
|---|---|
| Request ID empty, or not bound to the log | `test_request_context_middleware_configured`, and the 5 tests of `test_request_context.py` |
| `merge_contextvars` removed | `test_configure_logging_adds_merge_contextvars_debug`, `..._production` |
| Removed in debug mode only | `test_configure_logging_adds_merge_contextvars_debug` |
| Removed outside debug mode only | `test_configure_logging_adds_merge_contextvars_production` |
| Default level INFO in debug mode | `test_configure_logging_debug_enables_debug_level` |
| Default level DEBUG outside debug mode | `test_configure_logging_production_filters_debug` |
| Default level WARNING outside debug mode | `test_configure_logging_production_filters_debug`, `test_configure_logging_adds_merge_contextvars_production` |
| Nothing below CRITICAL is written | 17 tests, among them all 6 cases of `test_start_up_level_and_renderer` |
| CORS log without the method, or without the path | `test_cors_logging_includes_method_and_path` |
| CORS log with user agent "unknown" | `test_cors_logging_includes_user_agent` |
| CORS log without the status code, or with an empty one | `test_cors_logging_includes_status_code` |

The coordinator then changed four more:

- Deleted: `test_config.py::test_merge_contextvars_in_debug_mode`, `test_merge_contextvars_in_production_mode` and `test_context_vars_cleared_do_not_appear`. They set up structlog themselves and ran no product code. The first two are covered by `test_configure_logging_adds_merge_contextvars_debug` and `..._production`, the third by the next one.
- Repaired: `test_request_context.py::test_context_cleared_between_requests` passed with `clear_contextvars()` removed from the middleware. It now binds a value before the request and fails with that break.

**Task 3: validation**

- `just check` passed: 6900 API tests, 5933 web tests, and the script tests (6906 API tests before the review fixes). E2E was not run.
- API tests: 6919 before, 6900 after. 22 were deleted (15 in tasks 1 and 2, 7 after the review), and 3 cases were added by parameters (CORS, unknown log level, path outside `Logs`).
- No product code changed: `git diff b50fa278 -- api/src web` is empty. No repaired test found a fault in the product.
- The API run of Task 3 showed two warnings, "coroutine 'connect_tcp.<locals>.try_connect' was never awaited", in the job tests. They come and go: the tests of `b50fa278` give the same warning, and the run after the review fixes had none.

### File List

- `_bmad-output/implementation-artifacts/37-1-the-refusal-tests-can-fail.md`
- `api/tests/console/test_coverage_additions.py`
- `api/tests/console/test_logs_endpoint.py`
- `api/tests/console/test_logs_streaming.py`
- `api/tests/server/test_internal_methods.py`
- `api/tests/test_config.py`
- `api/tests/test_debug_logging.py`
- `api/tests/test_main.py`
- `api/tests/test_request_context.py`

### Change Log

- 2026-12-23: story created.
- 2026-12-23: Task 1 done.
- 2026-12-23: Task 2 done.
- 2026-12-23: Task 3 done, status review.
- 2026-12-23: review findings fixed; nine more weak tests repaired or deleted.
- 2026-12-23: three more deleted and one repaired by the coordinator.

### Review

**Reviewer:** Gemini Helium, medium, 2026-12-23. **Range:** `b50fa278..75464d60`. **Verdict:** approved, two low findings.

1. **Low, fixed:** `test_logs_ws_rejects_path_traversal` still passed with only the path part of `validate_log_filename` off. The reviewer was right and the table was unclear. The break in the table replaced the whole filename check with an extension test, so the rule against hidden files was off too. With only the path part off, that rule still refused `../secret.log`, because the name starts with a dot. The test now also asks for `sub/../../secret.log`, and it fails for the reviewer's break. That path goes up twice, so that it leaves `Logs`; `sub/../secret.log` would stay inside. The table has both breaks.
2. **Low, fixed:** `test_request_context_middleware_configured` accepted an empty `request_id`. It now asserts an ID of 36 characters, and it fails when the ID is empty.

The fixes for these findings and the 13 more weak tests came after this review and were not part of it.
