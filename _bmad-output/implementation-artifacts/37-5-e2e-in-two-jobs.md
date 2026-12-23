# Story 37.5: E2E in Two Jobs

Status: ready-for-dev

<!-- Implements Epic 37 ADR-5. FR466. No bead of its own; the epic's is VSS-a9oq. Branch story/37-5-e2e-in-two-jobs, from main at 1dbdbbdd (Stories 37.1 to 37.4 merged). -->

## Story

As a maintainer, I want the E2E tests to run in two CI jobs side by side, so that a pull request waits less.

## Acceptance Criteria

1. **Given** a change that needs E2E, **then** two jobs run side by side: the layout spec with the recorded mod database tests, and everything else (FR466; ADR-5 decision 1).
2. **Given** the two jobs together, **then** they run every test `just test-e2e-ci` runs, each once. The story shows it from Playwright's own lists. A spec added later runs without anyone naming it in a list.
3. **Given** the required check "E2E tests", **then** it fails when either job fails, is cancelled or is skipped without the "Changed files" job having said E2E is not needed, and passes when both pass or E2E is not needed (decision 2). Every combination is tested in `just test-scripts`.
4. **Given** a failure in one job, **then** the other still finishes, and each uploads its report under its own name.
5. **Given** a developer who runs `just test-e2e-ci` without a part, **then** everything runs as before, also with Playwright arguments.
6. The documentation and comments match. `just check` green, and each part and the whole run pass locally.
7. **Given** a CI run, **then** the times of both jobs are recorded next to those before (needs a push).

## Tasks / Subtasks

- [ ] Task 1: `scripts/e2e-ci.sh` can run one part (AC 1, 2, 5)
- [ ] Task 2: Two CI jobs and the check that joins them (AC 1, 3, 4)
- [ ] Task 3: Documentation (AC 6)
- [ ] Task 4: Validate (AC 2, 6)
- [ ] Task 5: Record the CI times (AC 7; coordinator, after the push)

## Dev Notes

Decisions: `_bmad-output/planning-artifacts/architecture/epic-37-tests-that-can-fail-and-a-shorter-e2e-run.md`, ADR-5.

- **Measured in CI on 2026-12-23** (pull requests 349 and 351): job 189 and 208 s, of which about 50 to 58 s is set-up. In `just test-e2e-ci`: untagged 89 and 101 s on 4 workers, `@worlds` 12 and 14 s, API under 5 s, the mod database pass about 20 to 24 s. `layout-widths.spec.ts` is 154 and 184 s summed over the workers.
- **Files:** `scripts/e2e-ci.sh`, `.github/workflows/ci.yml` (job `e2e`), `scripts/tests/test-e2e-ci.sh` (many guards read the script and the job by exact text), `web/e2e/README.md`, perhaps `Justfile`.
- **The check's name** is in the ruleset "main: CI must pass". It must stay exactly "E2E tests", on one job. GitHub counts a skipped required check as passed, so the joining job has to run when a part fails or is cancelled.
- The release commit skips every job today; keep that.
- The `changes` job failing makes E2E run anyway; keep that.
- Only one E2E run at a time fits on a developer's machine: names and ports are fixed.

## Dev Agent Record
