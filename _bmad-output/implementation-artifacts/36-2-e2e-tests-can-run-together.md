# Story 36.2: E2E Tests Can Run Together

Status: done

<!-- Implements Epic 36 ADR-2 decisions 1 to 3. FR457. No bead of its own; the epic's is VSS-n735. Branch story/36-2-e2e-tests-can-run-together, from main at 6cd188dd. -->

## Story

As a **maintainer**,
I want **the E2E tests not to disturb each other**,
so that **running them together does not make them fail at random**.

## Acceptance Criteria

1. **Given** the three shared-state races in ADR-2, **then** each is removed at its cause, not with a retry (FR457; ADR-2 decision 1).
2. **Given** `mod-remove-dialog.spec.ts`, **then** the removal waits for the test to release it instead of for 1.5 s (ADR-2 decision 2).
3. **Given** CI, **then** assertions have 10 s, the explicit 5 s timeouts included, and `mod-browse-state.spec.ts` has room for one of its 60 s waits (ADR-2 decision 3).
4. **Given** five runs in a row of the untagged and `@moddb` sets with 4 workers and no retries, **then** all pass.
5. `just check` green.

## Tasks / Subtasks

- [x] Task 1: Remove the three races, with guards in `scripts/tests/test-e2e-ci.sh` (AC 1)
  - [x] Rescan: the test runs alone, with the `@worlds` tests
  - [x] The Worlds page's layout is measured on worlds of its own
  - [x] `ModConfig` is in the container from the start
- [x] Task 2: The removal is held until the test releases it, and CI's limits fit several workers (AC 2, 3)
- [x] Task 3: Validate with five runs (AC 4, 5)

## Dev Notes

- **Rescan.** A copy in `copy-mod-list.spec.ts` ends with the sync that Rescan does, so the mod could be listed before Rescan, or by the copy instead of Rescan. Nothing else syncs in the `@worlds` run, so the test is as before and now also checks that Rescan added one mod.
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
- Task 3, 2026-12-23, repeated on the reviewed code: five runs in a row, each on fresh containers, in CI mode with 4 workers and no retries (`@worlds` with one): 481 untagged, 10 `@worlds`, 4 API and 28 `@moddb` tests passed each time, the untagged ones in 76 to 78 s. They ran from a copy of `scripts/e2e-ci.sh` that starts the two passes at the same time, on a 14-core Mac; Story 36.3 measures CI's runners. The parts of `just check` passed: API 6919, web 5933, scripts, lint, type checks.

### File List

- `_bmad-output/implementation-artifacts/36-2-e2e-tests-can-run-together.md` (new)
- `_bmad-output/planning-artifacts/architecture/epic-36-pages-and-tests-without-the-wait.md` (ADR-2 decision 1)
- `_bmad-output/planning-artifacts/epics.md` (AC 3)
- `scripts/e2e-ci.sh`
- `scripts/tests/test-e2e-ci.sh`
- `web/e2e/README.md`
- `web/e2e/config-file-editor.spec.ts`
- `web/e2e/config-file-history.spec.ts`
- `web/e2e/content-security-policy.spec.ts`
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
- 2026-12-23: reviewed, the findings fixed, five runs repeated; story done.

### Review

Independent review (Gemini Helium, high, 2026-12-23) of `main...048658b6`: CHANGES REQUESTED, with no critical or high finding, 3 medium and 3 low.

- Medium, fixed: the Rescan race was only narrowed. The open page refreshes its list every 10 s, and a copy between the check and the click would have let the test pass without Rescan adding anything. The test now runs with the `@worlds` tests, and ADR-2 decision 1 says so.
- Medium, fixed: the guards missed a commented-out seed and other spellings of `mkdir`, and there was none for the Rescan and Worlds fixes. The seed, Rescan and Worlds guards were each seen to fail with their fix undone.
- Medium, fixed in the wording: AC 3 asked for the sum of the waits, which would be over 5 minutes. It now asks for room for one 60 s wait, which is what the 90 s are for.
- Low, fixed: a held removal is dropped when its test fails.
- Low, fixed: the Content-Security-Policy spec skipped its log stream when no other spec had written a log file yet. The container now has one, and in CI the test requires it.
- Low, fixed: the sidebar click in `terminal.spec.ts` names its navigation.
- Low, not changed: the 10 s limits in `settings-as-saved.spec.ts` could reach the 30 s poll if the steps before them took over 20 s, and the fixed waits that check that nothing happens prove less on a slow machine. Neither can fail a working app.
