# Story 36.2: E2E Tests Can Run Together

Status: review

<!-- Implements Epic 36 ADR-2 decisions 1 to 3. FR457. No bead of its own; the epic's is VSS-n735. Branch story/36-2-e2e-tests-can-run-together, from main at 6cd188dd. -->

## Story

As a **maintainer**,
I want **the E2E tests not to disturb each other**,
so that **running them together does not make them fail at random**.

## Acceptance Criteria

1. **Given** the three shared-state races in ADR-2, **then** each is removed at its cause, not with a retry (FR457; ADR-2 decision 1).
2. **Given** `mod-remove-dialog.spec.ts`, **then** the removal waits for the test to release it instead of for 1.5 s (ADR-2 decision 2).
3. **Given** CI, **then** assertions have 10 s, the explicit 5 s timeouts included, and `mod-browse-state.spec.ts` has the time its waits add up to (ADR-2 decision 3).
4. **Given** five runs in a row of the untagged and `@moddb` sets with 4 workers and no retries, **then** all pass.
5. `just check` green.

## Tasks / Subtasks

- [x] Task 1: Remove the three races, with guards in `scripts/tests/test-e2e-ci.sh` (AC 1)
  - [x] Rescan: the mod's file is written once the page is open
  - [x] The Worlds page's layout is measured on worlds of its own
  - [x] `ModConfig` is in the container from the start
- [x] Task 2: The removal is held until the test releases it, and CI's limits fit several workers (AC 2, 3)
- [x] Task 3: Validate with five runs (AC 4, 5)

## Dev Notes

- **Rescan.** A copy in `copy-mod-list.spec.ts` ends with the sync that Rescan does, so a page opened after it could already list the mod. A page that is already open cannot, so the check before Rescan stays.
- **Worlds.** The layout test had one real world; it now has the two of `web/tests/worlds.ts`.
- **`ModConfig`.** `file-browser-monitor-note.spec.ts` compares two readings of the directory list. The specs that write into the folder no longer create it.
- **The 5 s limits** in `settings-as-saved.spec.ts` tell a refresh from the page's 30 s poll. 10 s still does.
- **`mod-browse-state.spec.ts`** gets 90 s per test, one full 60 s wait and the rest of the test. The waits add up to more, but reaching several limits in one test is a failure in any case.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

- None of the three races was seen to fail; they were found by reading the specs.
- Task 3 found a fourth problem, in run 4 of the first five: `players-page.spec.ts` clicked the link "Players", and the Game Settings page has a link "Players page" in its content. With the settings loaded before the click, both matched. It is a race inside one test, and Story 36.1 made it likelier by opening pages sooner. That click and the one on "Config Files" in `file-manager-sort.spec.ts` now look in the main navigation, by exact name. Both specs passed 15 repeats with 6 workers, and the five runs were started again.
- Task 3, 2026-12-23: five runs in a row, each on fresh containers, in CI mode with 4 workers and no retries: 482 untagged and 28 `@moddb` passed each time, the untagged ones in 76 to 78 s. They ran from a copy of `scripts/e2e-ci.sh` that starts the two passes at the same time, on a 14-core Mac. The 9 `@worlds` and 4 API tests passed once, before the navigation fix, which does not touch them. The parts of `just check` passed: API 6919, web 5933, scripts, lint, type checks.

### File List

- `_bmad-output/implementation-artifacts/36-2-e2e-tests-can-run-together.md` (new)
- `scripts/e2e-ci.sh`
- `scripts/tests/test-e2e-ci.sh`
- `web/e2e/README.md`
- `web/e2e/config-file-editor.spec.ts`
- `web/e2e/config-file-history.spec.ts`
- `web/e2e/file-manager-sort.spec.ts`
- `web/e2e/layout-widths.spec.ts`
- `web/e2e/mod-browse-state.spec.ts`
- `web/e2e/mod-remove-dialog.spec.ts`
- `web/e2e/modpack-new-world.spec.ts` (a comment)
- `web/e2e/mods-rescan-and-unused-files.spec.ts`
- `web/e2e/player-records.spec.ts`
- `web/e2e/players-page.spec.ts`
- `web/e2e/settings-as-saved.spec.ts`
- `web/e2e/terminal.spec.ts`
- `web/playwright.config.ts`

### Change Log

- 2026-12-23: story created; Tasks 1 and 2 implemented.
- 2026-12-23: loose navigation links fixed; validated; story to review.
