# Story 37.4: Tests That Repeat Others Are Gone

Status: review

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
- [x] Task 3: `test_mod_models.py` (AC 3)
- [x] Task 4: Coverage and validation (AC 4, 5)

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

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

**Counts**

| | Before | After | Removed |
|---|---|---|---|
| API tests | 6919 | 6879 | 40 (14 copies, 1 of APScheduler itself, 25 in `test_mod_models.py`) |
| Web tests | 5933 | 5833 | 100 (8 copies, 92 in `components/ui`) |
| `components/ui` tests | 223 (3377 lines) | 131 (2156 lines) | 92 |
| `test_mod_models.py` test functions | 54 (1234 lines) | 29 (721 lines) | 25 |

**Coverage**

| | Before | After |
|---|---|---|
| API, `src/` | 15345 statements, 311 missed | the same, and the same missed lines in every file |
| Web, all files | 97.52 / 94.42 / 98.05 / 98.52 | 97.53 / 94.43 / 98.05 / 98.52 |

(Web: statements, branches, functions, lines.) No line or branch lost coverage. The web was compared statement by statement, function by function and branch by branch: the only difference is `DurationSettingField.tsx:246`, covered in the second run and not in the first. This story does not touch that component or its tests.

**Task 1: exact copies removed.** Each pair was read with its fixtures, `beforeEach` and mocks. All were real copies.

| File | Removed | Kept |
|---|---|---|
| `test_mod_state_coverage.py` | 4 single `..` and `/` tests of `get_cached_metadata` | `test_mod_state.py`, `TestGetCachedMetadata`; both files build the same `state_manager` |
| `test_mod_state.py` (after the review) | the other 4 tests of `TestPendingRestartState`, so the class | `test_pending_restart.py`, which checks the same calls and more: exact reasons and their order |
| `test_health.py` | `test_healthz_returns_200`, `test_readyz_returns_200` | the two in `TestHealthEndpointsNoAuth`, whose names also say why the request has no key |
| `test_scheduler.py` | `test_shutdown_clears_running_state` | `test_shutdown_with_wait_false` |
| `test_mod_state.py` | `test_initial_state_no_restart_pending` | `test_init_no_restart_pending` in `test_pending_restart.py` |
| `console/test_websocket.py` | `test_websocket_monitor_cannot_send_commands` | `test_websocket_rejects_monitor_role`; its docstring took over the reason |
| `console/test_websocket.py` | `test_websocket_accepts_admin_key` | `test_websocket_legacy_api_key_still_works` in `test_websocket_token_auth.py` |
| `ConsolePanel.test.tsx` | "renders header by default", "command input has aria-label", "source selector has accessible label through testid" | "renders default title", "renders command input", "renders source selector button" |
| `use-browse-mods.test.tsx` | "handles game version filtering" | "accepts version (flat format)" |
| `utils.test.ts` | the 4 "boundary conditions" tests | the same values under each suffix |

**Task 2: `components/ui`.**

| File | Removed | Reason |
|---|---|---|
| `card.test.tsx` | 21 | 7 fixed slot, 7 tag, 7 fixed class |
| `dialog.test.tsx` | 16 | 7 slot (one of them checked only that the trigger renders), 2 tag, 5 fixed class, and the "portal" and "overlay" tests, which had one body and checked neither |
| `dropdown-menu.test.tsx` | 27 | 13 slot, 2 tag, 7 fixed class, 3 copies in the same file (`aria-haspopup`, `aria-expanded`, separator role), and 2 that repeated another test's render with a weaker check ("uses default sideOffset of 4", "renders sub menu structure") |
| `select.test.tsx` | 9 | 5 slot, 1 tag, 2 fixed class, 1 copy (`aria-expanded`) |
| `table.test.tsx` | 19 | 8 slot, 8 tag, 3 fixed class |

Merged or changed in the tests that stay:
- Table: "renders full table with all components" now checks the roles (named table, row groups, column headers, row, cells). That is what the tag tests were worth.
- Dialog: "renders content with overlay" now checks the overlay, and that both are outside the parent.
- Table: the class tests of `TableHead` and `TableCell` check only `whitespace-nowrap`. Epic 18 decided to keep it there.
- Select (after the review): the placeholder test checks that the placeholder is shown.
- The test of `DropdownMenuPortal` has a name that says what it checks.

Class and slot tests kept, with the reason:
- `card-action` and `select-value` slots: `CardHeader` and `SelectTrigger` style by them.
- `TableRow` hover: a state.
- `sr-only` on the close text, the 44px close buttons, the scroll limits of tall dialogs, the destructive colours and the muted skeleton: accessibility or a documented decision.
- `data-size`, `data-variant`, `data-inset`: variants.
- Custom `className` and `cn()` merge tests, `type="button"` and "renders children": not a fixed class, slot or tag, so in doubt and kept.

**Task 3: `test_mod_models.py`.** 25 tests removed:
- `ModMetadata` 2, `ModState` 1, `ModInfo` 1, `ModRelease` 1, `ModLookupResponse` 3, `ModBrowseItem` 3, `PaginationMeta` 6, `ModBrowseResponse` 4: each set fields and read them back, directly, through JSON, or nested. Defaults and exact response forms have their own tests, which stay.
- `CompatibilityInfo` 4: three set one status each and read it back, one did so through JSON. Taking each status out of the model in turn (not committed) made lookup tests in `test_mod_service.py` fail, so all three stay protected.

Changed: `test_create_with_releases_and_metadata` checks only the response now, with the fields it used to read back, and is named for that. Kept in doubt: the `ModState` JSON round trip, because the server reads that file back.

**The two 1.5 s tests in `test_scheduler.py`**
- `test_interval_job_executes` removed. Our part is tested in `test_jobs_registration.py`: `test_mod_cache_refresh_uses_correct_interval` checks the interval given to APScheduler, and `test_running_execution_finishes_when_interval_changes` runs a function handed to `add_interval_job`. The rest is APScheduler repeating a job.
- `test_job_kwargs_passed_to_func` kept. No other test shows that `add_interval_job` passes extra arguments on.

**After the review: WebSocket tests that could not fail**

A refused connection is accepted first and then closed, so a test that only connects and closes passes either way. Five such tests now wait for an answer that only an accepted connection gives. A sixth swallowed the exception it was about, and its last check was met by the clean-up at the end of the connection. It now makes a send fail and checks that the subscriber is gone while the connection is still open.

Each was proved by breaking `routers/console.py` for one run (not committed). "Before" is the test at `673de4c9`.

| Break | Test | Before | Now |
|---|---|---|---|
| The Admin key is refused | `test_websocket_legacy_api_key_still_works` | passed | fails |
| | `test_logs_websocket_legacy_api_key_still_works` | passed | fails |
| | `test_websocket_empty_buffer_connects_successfully` | passed | fails |
| A valid token is refused | `test_websocket_accepts_valid_admin_token` | passed | fails |
| | `test_websocket_token_takes_precedence_over_api_key` | passed | fails |
| The API key is used before the token | `test_websocket_token_takes_precedence_over_api_key` | passed | fails |
| A failed send is not raised again | `test_websocket_send_failure_unsubscribes` | passed, as did both whole files | fails |

No other test in the two files swallows an exception.

**Seen, not changed**
- On a loaded machine the API suite can print "coroutine `connect_tcp...try_connect` was never awaited", in a different test each time. The tests at `b50fa278` print it too, so it is not from this story. All tests pass.
- `LazyMetricsChart.test.tsx` failed once, in the first `just check` after the review fixes, with a load average above 20. It waits at most 1 s for the chart's lazy import. The whole test takes 0.3 s alone and took up to 1.6 s in full runs here. The next `just check` passed. This story does not touch that test or its component.

**Validation:** `just check` green: 6879 API tests, 5833 web tests, lint, type checks and script tests. No E2E run, as the coordinator asked. No product code changed.

### File List

- `_bmad-output/implementation-artifacts/37-4-tests-that-repeat-others-are-gone.md`
- `api/tests/console/test_websocket.py`
- `api/tests/console/test_websocket_token_auth.py`
- `api/tests/test_health.py`
- `api/tests/test_mod_models.py`
- `api/tests/test_mod_state.py`
- `api/tests/test_mod_state_coverage.py`
- `api/tests/test_scheduler.py`
- `web/src/components/ConsolePanel.test.tsx`
- `web/src/components/ui/card.test.tsx`
- `web/src/components/ui/dialog.test.tsx`
- `web/src/components/ui/dropdown-menu.test.tsx`
- `web/src/components/ui/select.test.tsx`
- `web/src/components/ui/table.test.tsx`
- `web/src/hooks/use-browse-mods.test.tsx`
- `web/src/lib/utils.test.ts`

### Change Log

- 2026-12-23: story created.
- 2026-12-23: the Dev Notes give `test_websocket.py` and `test_websocket_token_auth.py` to this story, as the coordinator confirmed.
- 2026-12-23: tasks 1 to 4 done, moved to review.
- 2026-12-23: after the review, at the coordinator's request: six WebSocket tests and the select placeholder test can fail now, and four more copies are gone.

### Review

- **Reviewer:** Gemini Helium, thinking level medium, independent of the implementer, 2026-12-23.
- **Range:** `b50fa278..673de4c9`.
- **Verdict:** APPROVED, no findings.
- **Not part of that review:** the later `test(story-37.4/review)` commits. They come from the weak tests that Stories 37.1 and 37.4 reported, which the epic took into its scope, not from review findings.
