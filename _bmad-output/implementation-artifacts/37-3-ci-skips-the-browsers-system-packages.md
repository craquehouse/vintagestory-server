# Story 37.3: CI Skips the Browser's System Packages

Status: in-progress

<!-- Implements Epic 37 ADR-3. FR464. No bead of its own; the epic's is VSS-a9oq. Branch story/37-3-ci-skips-the-browsers-system-packages, from chore/epic-37-plan. -->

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
- [ ] Task 4: Validate (AC 5)

## Dev Notes

Decisions: `_bmad-output/planning-artifacts/architecture/epic-37-tests-that-can-fail-and-a-shorter-e2e-run.md`, ADR-3.

- **Files:** `Justfile` (`install-e2e-browsers`), `.github/workflows/ci.yml` (the `e2e` job; its comment mentions `--with-deps`), `scripts/tests/test-e2e-ci.sh` (about 298 to 312 finds the step by its exact command), `web/e2e/browse-version-refresh.spec.ts:145`, `web/e2e/README.md`.
- **The unit test:** "invalidates nothing while the version stays the same" in `web/src/hooks/use-server-status.test.tsx`, about line 1439.
- Whether the job passes without the packages shows only in CI, after a push, which needs the maintainer's word. Say so in the story instead of claiming it.
- Starts after Story 37.2: both may change `web/e2e/README.md`, and only one E2E run can use the machine.

## Dev Agent Record

### Agent Model Used

### Completion Notes List

### File List

### Change Log

- 2026-12-23: story created.

### Review
