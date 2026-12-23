# Story 37.3: CI Skips the Browser's System Packages

Status: review

<!-- Implements Epic 37 ADR-3. FR464. No bead of its own; the epic's is VSS-a9oq. Branch story/37-3-ci-skips-the-browsers-system-packages, from Story 37.2's branch at d56245c6. -->

## Story

As a **maintainer**,
I want the E2E job to skip set-up and waiting that check nothing, so that a slow package mirror cannot hold up a pull request.

## Acceptance Criteria

1. **Given** the E2E job, **then** it installs the browsers without system packages, and a developer's `just install-e2e-browsers` still installs them (FR464; ADR-3 decision 1).
2. **Given** `scripts/tests/test-e2e-ci.sh`, **then** it fails if the job goes back to installing system packages.
3. **Given** the test "polls that report the same version fetch no browse page", **then** it is gone, and the unit test that covers it is named in the story, having been seen to fail with the rule broken (decision 3).
4. **Given** a busy machine on which a chunk loaded on demand takes longer than 1 s, **then** `LazyMetricsChart.test.tsx` passes and still checks the skeleton, then the chart. Other unit tests with the same risk are named and treated the same way (added by the coordinator, 2026-12-23).
5. The comments in `ci.yml` and the E2E documentation match. `just check` green, and the changed spec passes.

## Tasks / Subtasks

- [x] Task 1: The E2E job installs only the browsers (AC 1, 2)
- [x] Task 2: The same-version test goes (AC 3)
- [x] Task 3: The tests of on-demand chunks pass on a busy machine (AC 4; added by the coordinator)
- [x] Task 4: Validate (AC 5)

## Dev Notes

Decisions: `_bmad-output/planning-artifacts/architecture/epic-37-tests-that-can-fail-and-a-shorter-e2e-run.md`, ADR-3.

- **Files:** `Justfile` (`install-e2e-browsers`), `.github/workflows/ci.yml` (the `e2e` job; its comment mentions `--with-deps`), `scripts/tests/test-e2e-ci.sh` (about 298 to 312 finds the step by its exact command), `web/e2e/browse-version-refresh.spec.ts:145`, `web/e2e/README.md`.
- **The unit test:** "invalidates nothing while the version stays the same" in `web/src/hooks/use-server-status.test.tsx`, about line 1439.
- Whether the job passes without the packages shows only in CI, after a push, which needs the maintainer's word. Say so in the story instead of claiming it.
- Starts after Story 37.2: both may change `web/e2e/README.md`, and only one E2E run can use the machine.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

**Start:** the branch starts from Story 37.2 (`d56245c6`), because both stories change `web/e2e/README.md`.

**Task 1.** `just install-e2e-browsers-ci` is new and runs `playwright install chromium` for the web and the API. The `e2e` job uses it. `just install-e2e-browsers` is unchanged and keeps `--with-deps`. Playwright's documentation (playwright.dev, "Browsers" and "Command line", read 2026-12-23) gives `playwright install chromium` for the browser alone and `--with-deps` as `install` and `install-deps` together.

The guard in `test-e2e-ci.sh` prints what each `just` step of the job would run (`just --dry-run`) and looks there, and in the job's own steps, for `--with-deps`, `install-deps` and `apt`. The check that the cache comes before the install now finds the new step. Each break below was tried and put back:

| Break | What failed |
|---|---|
| The job runs `just install-e2e-browsers` again | no system packages; Chromium with bunx; cache before install (the step is gone) |
| `--with-deps` in `install-e2e-browsers-ci` | no system packages; Chromium with bunx |
| A step of its own with `playwright install-deps` | no system packages |
| The install before the cache | cache before install |
| `--with-deps` gone from `install-e2e-browsers` | the developer's recipe installs the packages |

**Not known yet:** whether the job passes without the packages. That shows only in CI, after a push.

**Task 2.** "polls that report the same version fetch no browse page" is gone from `browse-version-refresh.spec.ts`. The unit test "invalidates nothing while the version stays the same" in `web/src/hooks/use-server-status.test.tsx` covers the rule. With the hook changed to act on every poll (no version comparison, and `dataUpdatedAt` among the effect's dependencies), it failed: `invalidateQueries` was called 2 times. "invalidates nothing when a poll fails" failed too. Without the comparison alone, all 62 tests pass: the effect runs only when the version changes, so the rule still holds.

**Task 3.** The cause: the wait of 1 s covered loading the chunk, which holds Recharts, and React's 300 ms minimum for a fallback. The test files now import the chunk at the top, before any test runs, where no wait limits it. `React.lazy` still suspends on its first render, so the skeleton still shows first.

To find every test with this risk, the first load of each of the 12 modules loaded on demand was made to take 1.5 s, and the whole web suite ran. 3 of 5933 tests failed, and these were changed:

- `LazyMetricsChart.test.tsx`: its only test
- `Dashboard.test.tsx`: "renders chart with data when loaded (AC: 1, 2)"
- `App.test.tsx`: "renders the Worlds page in the real app"

With the change and the same delay, all 46 tests of the three files pass. The checks can still fail: with the chart imported statically the skeleton is not found, and with a chunk that never loads the chart is not found.

`App.preload.test.tsx` also waits for pages loaded on demand, but it did not fail: its earlier tests load every page first. Left as it is.

**Task 4.** The four parts of `just check` ran side by side, all green: lint and type checks; 6919 API tests; 5933 web tests; the script tests, of which `test-e2e-ci.sh` has 100. `just test-e2e-ci e2e/browse-version-refresh.spec.ts`: 1 Playwright test and the 4 API E2E tests passed. `playwright test --list` gives the new counts in `web/e2e/README.md`: 381 tests, 336 untagged. The whole E2E set was not run.

### File List

- `.github/workflows/ci.yml`
- `Justfile`
- `scripts/tests/test-e2e-ci.sh`
- `web/e2e/README.md`
- `web/e2e/browse-version-refresh.spec.ts`
- `web/src/App.test.tsx`
- `web/src/features/dashboard/Dashboard.test.tsx`
- `web/src/features/dashboard/LazyMetricsChart.test.tsx`
- `_bmad-output/implementation-artifacts/37-3-ci-skips-the-browsers-system-packages.md`

### Change Log

- 2026-12-23: story created.
- 2026-12-23: AC 4 and Task 3 added by the coordinator; the validation is now AC 5 and Task 4.
- 2026-12-23: implemented; status review.
- 2026-12-23: reviewed; an unused counter removed.

### Review

**Reviewer:** Gemini Helium, medium, 2026-12-23. **Range:** `d56245c6..94fd5cd3`. **Verdict:** approved, one low finding.

1. **Low, fixed by the coordinator:** `statusAnswers` in `browse-version-refresh.spec.ts` was counted and never read. It is gone.

The reviewer also noted that the unit test watches `invalidateQueries`, so a timer that fetched the browse page by itself would not be noticed. That is part of the loss ADR-3 decision 3 accepts.
