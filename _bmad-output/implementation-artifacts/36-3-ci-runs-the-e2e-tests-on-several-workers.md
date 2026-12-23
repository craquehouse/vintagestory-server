# Story 36.3: CI Runs the E2E Tests on Several Workers

Status: in-progress

<!-- Implements Epic 36 ADR-2 decisions 4 and 5. FR458. No bead of its own; the epic's is VSS-n735. Branch story/36-3-ci-runs-the-e2e-tests-on-several-workers, from main at b1d566b4. -->

## Story

As a **maintainer**,
I want **CI to run the E2E tests on several workers**,
so that **a pull request does not wait 11 minutes**.

## Acceptance Criteria

1. **Given** CI, **then** the untagged and `@moddb` runs use 2 workers, or 4 if that is faster and as stable; the times of each are recorded in the story (FR458; ADR-2 decision 4).
2. **Given** the `@worlds` run, **then** it keeps one worker.
3. **Given** a test that passes only on a retry, **then** the job says so where a reviewer sees it (ADR-2 decision 5).
4. **Given** five CI runs with the chosen number, **then** none has a failed or flaky test.
5. `just check` green, with `scripts/tests/test-e2e-ci.sh` updated.

## Tasks / Subtasks

- [x] Task 1: The number of workers is a setting, and a flaky test shows on the pull request (AC 1, 2, 3)
- [ ] Task 2: Compare 2 and 4 workers in CI, choose, and run the chosen number five times (AC 1, 4)
- [ ] Task 3: Validate (AC 5)

## Dev Notes

- **The number:** `E2E_WORKERS`, 4 when it is not set. A run started by hand takes it as an input: `gh workflow run ci.yml --ref <branch> -f e2e_workers=2`. Such runs no longer cancel each other, so several can be compared at once.
- **`@worlds`** passes `--workers=1` last on the command line, which wins over the configuration and the caller's arguments.
- **A flaky test** gets an annotation from Playwright's `github` reporter, on the page of the run, which the pull request's Checks tab shows, and in its changed files if the spec is one of them. The job still passes. Its report and trace are uploaded, which before happened only after a failure.
- **Before:** one worker; the E2E job took 449 s in PR #342's run and `just test-e2e-ci` 358 s of the job in PR #343's.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

- Task 1, 2026-12-23: `CI=1 just test-e2e-ci` on the Mac passed with 4 workers, none flaky: 481 untagged, 10 `@worlds` (1 worker), 4 API and 28 `@moddb` tests, in 141 s with the image build. The parts of `just check` passed: API 6919, web 5933, scripts, lint, type checks.
- Task 1: tried with a throwaway test that fails once and passes on the retry: the reporter printed the annotation and "1 flaky", and the trace was kept.

### File List

- `.github/workflows/ci.yml`
- `_bmad-output/implementation-artifacts/36-3-ci-runs-the-e2e-tests-on-several-workers.md` (new)
- `scripts/tests/test-e2e-ci.sh`
- `web/playwright.config.ts`

### Change Log

- 2026-12-23: story created; Task 1 implemented.
