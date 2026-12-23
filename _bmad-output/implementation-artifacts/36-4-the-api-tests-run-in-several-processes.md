# Story 36.4: The API Tests Run in Several Processes

Status: done

<!-- Implements Epic 36 ADR-3. FR459. No bead of its own; the epic's is VSS-n735. Branch story/36-4-the-api-tests-run-in-several-processes, from main at b1d566b4. -->

## Story

As a **maintainer**,
I want **the API tests to run in several processes**,
so that **`just test-api` and `just check` finish sooner**.

## Acceptance Criteria

1. **Given** `just test-api`, **then** the tests run in several processes and the same number pass as in one (FR459; ADR-3).
2. **Given** `just test-api -n 0`, **then** they run in one process, for `-s` and the debugger; the Justfile and `AGENTS.md` say so.
3. **Given** `just coverage-api`, **then** its total is the same as before.
4. **Given** five runs in a row, **then** all pass; the times before and after are recorded in the story.
5. `just check` green.

## Tasks / Subtasks

- [x] Task 1: No test leaves a restart pending for the next (AC 4)
- [x] Task 2: `just test-api` and `just coverage-api` run the whole suite in six processes, with the guard test and the docs (AC 1 to 3)
- [x] Task 3: Validate with five runs and with random orders (AC 4, 5)

## Dev Notes

### Measured (2026-12-23)

| Whole suite, 6919 tests | Time |
|---|---|
| One process, 14-core Mac | 89 to 95 s |
| 8 processes, xdist's blocks | 37 s |
| 8 processes, one test at a time | 21 s |
| 6 processes, one test at a time | 23 to 26 s |
| Limited to 4 cores: one process | 101 s |
| Limited to 4 cores: 4, 6 and 8 processes, one test at a time | 33, 27 and 27 s |
| `tests/test_health.py` alone: one process, 4 processes | 0.2 s, 4.8 s |

### Decisions

- **One test at a time** (`--maxschedchunk 1`). In blocks, one of 8 processes got nearly all the slow log-stream tests and ran for 28 s; the others finished in 10 s.
- **With any argument, one process.** A few tests start faster that way, and `-s` does not work across processes. `just test-api -n 6 --maxschedchunk 1 --tb=short` spreads the whole suite with other options.
- **A leak, fixed at its cause.** The third of the first five runs failed: `test_world_reset.py::test_no_reset_while_a_game_process_runs` left a restart pending in the state the whole process shares, and `test_worlds_router.py` compares pages that show it. It never showed in file order. Run one straight after the other, the second failed. `conftest.py` now clears the state after each test. A search of the whole suite found no other test that leaves it set, and four runs in random order (`pytest-random-order`, not a dependency) passed.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

- Task 3, 2026-12-23, through `just test-api`: five runs in a row passed, 6919 tests each, in 24.6 to 25.5 s. `just coverage-api`: 491 lines missed, as before, of 61110 statements (61105 before; the 5 new ones are the fixture's). `just test-api -n 0 tests/test_health.py` and `-xvs` run in one process. The other parts of `just check` passed: web 5933, scripts, lint, type checks.

### File List

- `AGENTS.md`
- `Justfile`
- `_bmad-output/implementation-artifacts/36-4-the-api-tests-run-in-several-processes.md` (new)
- `_bmad-output/planning-artifacts/architecture/epic-36-pages-and-tests-without-the-wait.md` (ADR-3)
- `api/pyproject.toml`
- `api/tests/conftest.py`
- `api/tests/server/test_coverage_additions.py`
- `api/tests/test_mod_service.py`
- `api/uv.lock`
- `scripts/tests/test-justfile-args.sh`

### Change Log

- 2026-12-23: story created; Tasks 1 and 2 implemented.
- 2026-12-23: validated; story to review.
- 2026-12-23: reviewed, the findings fixed; story done.

### Review

Independent review (Gemini Helium, high, 2026-12-23) of `main...9b88f9a6`: CHANGES REQUESTED, with no critical or high finding, 5 medium and 4 low.

- Medium, fixed: the Justfile and `AGENTS.md` did not name `-n 0` (AC 2).
- Medium, fixed: the example for the whole suite with other arguments lacked `--maxschedchunk 1`.
- Medium, fixed: the guard for `just coverage-api` looked only for `-n`. It now compares the whole command.
- Medium, fixed: four older tests in `test_mod_service.py` and `server/test_coverage_additions.py` left a mod or server service of their own for the next test. They use `monkeypatch` now.
- Medium, tested, not changed: tests with 0.5 to 0.7 s of room could fail on a busy 4-core machine. Eight runs in a row in the CI runner image, limited to 4 cores and 6 GB, all passed, in 26 to 32 s.
- Low, not changed: an empty argument (`just test-api ""`) counts as none; the new fixture creates the restart state when there is none; the processes share `VS_DATA_DIR`, which no test writes to; a helper sets an event loop.

After the fixes the parts of `just check` passed again: API 6919, web 5933, scripts, lint, type checks.
