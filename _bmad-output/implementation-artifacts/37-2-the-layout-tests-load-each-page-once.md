# Story 37.2: The Layout Tests Load Each Page Once

Status: ready-for-dev

<!-- Implements Epic 37 ADR-2. FR463. No bead of its own; the epic's is VSS-a9oq. Branch story/37-2-the-layout-tests-load-each-page-once, from chore/epic-37-plan. -->

## Story

As a **maintainer**,
I want the layout tests to measure several widths in one page load, so that a pull request waits less for the same checks.

## Acceptance Criteria

1. **Given** a group of `layout-widths.spec.ts` that repeats one page at several widths, **then** it loads the page once and resizes; the story lists each group as converted or left, with the reason (FR463; ADR-2 decisions 1 and 5).
2. **Given** every page, state, width and assertion checked before, **then** it is still checked, in both projects; the story shows the comparison.
3. **Given** a converted group that covers 390 or 1024 px, **then** a fresh load at that width stays (decision 2).
4. **Given** a layout fault at one width, **then** the report names the width; tried with a fault that is not committed (decision 3).
5. **Given** five local runs of the spec, **then** none has a failed or flaky test; the time before and after is recorded.
6. The counts in `web/e2e/README.md` are updated. `just check` and `just test-e2e-ci` green.

## Tasks / Subtasks

- [ ] Task 1: The groups load once and resize (AC 1, 2, 3, 4)
- [ ] Task 2: Measure, and repeat for stability (AC 5)
- [ ] Task 3: Documentation and validation (AC 6)

## Dev Notes

Decisions: `_bmad-output/planning-artifacts/architecture/epic-37-tests-that-can-fail-and-a-shorter-e2e-run.md`, ADR-2.

- **The spec:** 1828 lines, 154 tests in each of the projects `chromium` and `chromium-wide-font`. The largest groups in CI, in seconds summed over workers: content width 64, tab heights 38, installed mods 26 and 12, Players card 23, Scheduled Jobs 22.
- **A prototype converted 9 groups** and went from 308 to 216 tests, with two animation frames after each resize. It is a proof, not finished code: it has no extra fresh loads at 390 and 1024 px.
- **Before a resize,** make sure no menu, dialog or scroll position of the earlier width changes the next measurement.
- **A story before this one found a race here:** the phone menu was measured while it slid in (Story 36.3). Keep that wait.
- `scripts/tests/test-e2e-ci.sh` checks one line of this spec (the stubbed Worlds page).
- **The E2E containers have fixed names,** so only one E2E run can use the machine at a time. This story has it while it runs.
- CI's times are recorded after the branch is pushed, which needs the maintainer's word.

## Dev Agent Record

### Agent Model Used

### Completion Notes List

### File List

### Change Log

- 2026-12-23: story created.

### Review
