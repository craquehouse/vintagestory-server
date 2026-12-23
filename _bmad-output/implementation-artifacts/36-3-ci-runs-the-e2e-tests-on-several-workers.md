# Story 36.3: CI Runs the E2E Tests on Several Workers

Status: done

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
- [x] Task 2: Compare 2 and 4 workers in CI, choose, and run the chosen number five times (AC 1, 4)
- [x] Task 3: Validate (AC 5)

## Dev Notes

### Measured in CI (2026-12-23, GitHub's 4-core runners)

| Workers | E2E job | `just test-e2e-ci` | Untagged tests | Result |
|---|---|---|---|---|
| 1 (PRs #343 and #344) | 376 to 381 s | 358 s | | passed |
| 2 (run 51367011134) | 295 s | 251 s | 3.2 min | passed |
| 4, first five runs | 242 to 279 s | 180 to 226 s | 2.2 to 2.9 min | passed; one run with a flaky test |
| 4, five runs after the fix | 211 to 285 s, one 643 s | 160 to 220 s | 2.0 to 2.8 min | passed, none flaky |

- **4 workers.** The slowest run of the tests with 4 was faster than the one with 2.
- **The flaky test** (run 51367039827) was `the phone menu shows the full sidebar with no toggle`, in both projects. It measured the menu once while it slid in and got 254.99999237060547 px, which is 255 less 2^-17: rounding at a position between two pixels. It now waits for the settled width. 240 local runs did not show the failure, so the evidence is the number and the five CI runs. No test disturbed another.
- **The 643 s** were a slow package mirror: 414 s in `just install-e2e-browsers`, 186 s in the tests.
- Runs after the fix: 51369789565, 51369795055, 51369800869, 51369806226, 51369812171, all at f827f977.

### Notes

- **The number:** `E2E_WORKERS`, 4 when it is not set. A run started by hand takes it as an input: `gh workflow run ci.yml --ref <branch> -f e2e_workers=2`. Such runs no longer cancel each other, so several can be compared at once.
- **`@worlds`** passes `--workers=1` last on the command line, which wins over the configuration and the caller's arguments.
- **A flaky test** gets an annotation from Playwright's `github` reporter, on the page of the run, which the pull request's Checks tab shows, and in its changed files if the spec is one of them. The job still passes. Its report and trace are uploaded, which before happened only after a failure.
- **Before:** one worker; the E2E job took 449 s in PR #342's run and `just test-e2e-ci` 358 s of the job in PR #343's.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

- Task 3, 2026-12-23, with `main` merged in: the parts of `just check` passed: API 6919, web 5933, scripts, lint, type checks.
- Task 1, 2026-12-23: `CI=1 just test-e2e-ci` on the Mac passed with 4 workers, none flaky: 481 untagged, 10 `@worlds` (1 worker), 4 API and 28 `@moddb` tests, in 141 s with the image build. The parts of `just check` passed: API 6919, web 5933, scripts, lint, type checks.
- Task 1: tried with a throwaway test that fails once and passes on the retry: the reporter printed the annotation and "1 flaky", and the trace was kept.

### File List

- `.github/workflows/ci.yml`
- `_bmad-output/implementation-artifacts/36-3-ci-runs-the-e2e-tests-on-several-workers.md` (new)
- `_bmad-output/planning-artifacts/architecture/epic-36-pages-and-tests-without-the-wait.md` (ADR-2 decision 4)
- `scripts/e2e-ci.sh`
- `scripts/tests/test-e2e-ci.sh`
- `web/e2e/copy-mod-list.spec.ts`
- `web/e2e/layout-widths.spec.ts`
- `web/playwright.config.ts`

### Change Log

- 2026-12-23: story created; Task 1 implemented.
- 2026-12-23: reviewed, the findings fixed; 4 workers chosen, a flaky measurement fixed, five clean CI runs; story done.

### Review

Independent review (Gemini Helium, high, 2026-12-23) of 287b43c2: CHANGES REQUESTED, with no critical or high finding, 4 medium and 2 low.

- Medium, fixed: a worker number that is not a number would have hung the job until its 30-minute limit. The configuration refuses it.
- Medium, fixed: a cancelled run could upload a partial report.
- Medium, fixed: `copy-mod-list.spec.ts` gave up after 3 attempts, and `add-mod-from-file-or-link.spec.ts` changes the same mods three times. It gets 5.
- Medium, fixed: the guard test did not cover the trace setting, the input and the concurrency group.
- Low, fixed: `just test-e2e-ci --workers=4` gave the `@worlds` run 4 workers too.
- Low, recorded: a flaky test shows in the changed files only if its spec is one of them (see Notes).

The fixes and the later measurement fix were not reviewed again.
