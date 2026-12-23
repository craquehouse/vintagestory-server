# Story 37.2: The Layout Tests Load Each Page Once

Status: review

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

- [x] Task 1: The groups load once and resize (AC 1, 2, 3, 4)
- [x] Task 2: Measure, and repeat for stability (AC 5)
- [x] Task 3: Documentation and validation (AC 6)

## Dev Notes

Decisions: `_bmad-output/planning-artifacts/architecture/epic-37-tests-that-can-fail-and-a-shorter-e2e-run.md`, ADR-2.

- **The spec:** 1828 lines, 154 tests in each of the projects `chromium` and `chromium-wide-font`. The largest groups in CI, in seconds summed over workers: content width 64, tab heights 38, installed mods 26 and 12, Players card 23, Scheduled Jobs 22.
- **A prototype converted 9 groups** and went from 308 to 216 tests, with two animation frames after each resize. It is a proof, not finished code: it has no extra fresh loads at 390 and 1024 px.
- **Before a resize,** make sure no menu, dialog or scroll position of the earlier width changes the next measurement.
- **A story before this one found a race here:** the phone menu was measured while it slid in (Story 36.3). Keep that wait.
- `scripts/tests/test-e2e-ci.sh` checks one line of this spec (the stubbed Worlds page).
- **The E2E containers have fixed names,** so only one E2E run can use the machine at a time. This story has it while it runs.
- CI's times are recorded after the branch is pushed, which needs the maintainer's word.

### The Groups (AC 1, 3)

"Before" and "after" are page loads in one project; each runs twice, once per project. The first width of a list is the fresh load, so a list with 390 or 1024px starts with it. No width needed a second load.

| Group | Loads before | Loads after | Widths, in order |
|---|---|---|---|
| Installed mods, cards, 2 sidebar states | 12 | 2 | 390, 320, 430, 768, 900, 1023 |
| Installed mods, table, 2 states | 6 | 2 | 1024, 1440, 1920 |
| Table, short names on one line, 2 states | 6 | 2 | 1280, 1440, 1920 |
| Table, long name wraps | 3 | 2 | collapsed 1440, 1920; expanded 1920 |
| Settings tabs, by click | 3 | 1 | 390, 320, 430 |
| Settings tabs, by arrow keys | 3 | 1 | 390, 320, 430 |
| Mods tabs fit | 2 | 1 | 390, 320 |
| Version channel tabs fit | 2 | 1 | 390, 320 |
| Tab heights, 3 tab lists | 21 | 6 | expanded 390, 320, 430, 768, 1023; collapsed 768, 1023 |
| Settings tabs wrap inside their list | 3 | 1 | 390, 320, 430 |
| Scheduled Jobs cards, 2 states | 10 | 2 | 390, 320, 430, 768, 1023 |
| Version table on phones | 3 | 1 | 390, 320, 430 |
| Console header on phones | 3 | 1 | 390, 320, 430 |
| Game Settings title row, 2 states | 8 | 2 | 1024, 1440, 1600, 1920 |
| Game Settings panel, 2 states and phone | 9 | 3 | 390; 1024, 1440, 1920, 2560 |
| Content width, 6 pages, 2 states | 48 | 12 | 1280, 1440, 1920, 2560 |
| Players card, 2 states | 12 | 4 | 390, 320, 768; 1024, 1440, 2560 |
| Phone header and restart bar | 2 | 1 | 320, 375 |
| Worlds page and its two dialogs | 2 | 1 | 390, 320 |

Left as they are:

| Group | Reason |
|---|---|
| Sort control on the cards, 900 and 390px | It starts from a browser with no stored sort and stores one. A second width in the same page would not start from the default. |
| Sidebar default and choice | What is checked is the sidebar's state at load, for each width. |
| Table at 1024px (long name, short names, long version), tabs at 1024px, Jobs table at 1024px, Version table at 768 and 1024px, console buttons at 1024px | One width for each page and state. They stay fresh loads. |
| Update action at 900px, mod browser, console and mod page at 1920px, file manager and skip link at 375px, phone menu at 390px | One width each. The phone menu keeps the wait from Story 36.3. |

### The Comparison (AC 2, 4)

Both specs ran with a temporary recorder in `wide-font.ts` (not committed). It wrote down each assertion with its project, page, sidebar state, stubbed requests, window size, locator, message, matcher and measured value rounded to 1px.

| | Before | After | Lost |
|---|---|---|---|
| Page, state, width and project | 308 | 308 | 0 |
| Assertions | 4094 | 4176 | 0 |
| The same, with the measured values | 4094 | 4176 | 0 |

So a resized page measured the same as a fresh one everywhere. The 82 extra assertions are "the page is ready" at the first width and the steps between widths. The first version lost 80 assertions: "the page is ready" ran only at the first width. The comparison found it, and the check now runs at every width. What the comparison does not show: the content of the stubbed answers, only which requests are stubbed.

**A fault at one width:** a temporary style (`@media (width: N px)`, not committed) was put into every page for each width a test reaches, one width at a time.

| Fault | Failures before | Failures after |
|---|---|---|
| The document is 50px too wide | 262 | 262 (a test of six pages counted once, as before) |
| Buttons and tabs are 30px tall | 66 | 66 |

The same groups fail at the same widths in the same project, first and later widths alike. The report names the width: `... › cards with every control inside the viewport below 1024px, sidebar collapsed › at 320px`.

### Settling After a Resize

Two animation frames, as in the prototype, can measure too early: by their styles, buttons, the header and the page's margin animate for up to 300 ms when a breakpoint is crossed. `layoutSettled` waits until no transition runs and every element has kept its place for three frames. Before each resize the page is scrolled back to its start; Settings goes back to its first tab, and the Reset dialog is closed.

### The Times (AC 5)

`just test-e2e-ci` with the spec's path, on a 14-core Mac with 7 workers and no retries, 2026-12-23. The time is Playwright's own for the spec, both projects. The machine was shared with two other agents (load 11 to 22), so old and new runs were interleaved.

| Run | Spec | Tests | Time |
|---|---|---|---|
| 0, earlier and quieter | before | 308 passed | 39.7 s |
| 1 | after | 164 passed | 30.2 s |
| 2 | before | 306 passed, 2 did not run (below) | 1.2 min |
| 3 | after | 164 passed | 37.8 s |
| 4 | after | 164 passed | 32.2 s |
| 5 | before | 308 passed | 1.1 min |
| 6 | after | 164 passed | 35.1 s |
| 7 | after | 164 passed | 31.3 s |

Five of five runs after the change passed, none with a failed or flaky test. On the loaded machine the spec takes about half the time. CI's times cannot be recorded before the branch is pushed.

**A race in the old spec, fixed here:** in run 2, and once in the first recorded run, the old spec failed because a stubbed server status request was still being answered when the test ended (`route.fetch: Test ended`, `Response has been disposed`). No layout check failed. Three groups already dropped such requests in an `afterEach`. One `afterEach` for the whole file now does it for every group, since a page that stays open longer asks more often.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

- Task 1: 19 groups load each page once and resize: 154 tests become 82 in each project. No page, state, width or assertion is lost. A fault at one width is caught at the same widths as before.
- Task 2: five clean runs of five, 30 to 38 s.
- Task 3: `just test-e2e-ci`, with the image built, passed in 117 s, none flaky: 337 untagged tests (91 with the wide font), 10 `@worlds`, 4 API and 28 `@moddb`. `just check` passed: API 6919, web 5933, scripts, lint, type checks.
- Not done: CI's times, which need a push.

### File List

- `_bmad-output/implementation-artifacts/37-2-the-layout-tests-load-each-page-once.md`
- `web/e2e/README.md`
- `web/e2e/layout-widths.spec.ts`

### Change Log

- 2026-12-23: story created.
- 2026-12-23: implemented, ready for review.
- 2026-12-23: reviewed; the wait for the layout has a limit of its own.

### Review

**Reviewer:** Gemini Helium, medium, 2026-12-23. **Range:** `b50fa278..d56245c6`. **Verdict:** approved, one low finding.

1. **Low, fixed by the coordinator:** `layoutSettled` had no limit of its own, so a layout that never settles used up the test's time without a reason. It now fails after 10 s and names up to five elements that still move. Tried with an element that changes its height all the time: six of the tests below 1024px failed with its name and the width. The whole spec then passed without it: 164 tests in 35 s.

The fix came after the review and was not part of it.
