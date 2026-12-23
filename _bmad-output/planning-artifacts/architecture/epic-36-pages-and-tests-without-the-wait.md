# Epic 36: Pages and Tests Without the Wait - Architecture Decisions

Decisions for Epic 36 (2026-12-23). Facts were measured at `46e492d3` (`main`, after v0.3.0-rc.7), in CI run 51314693917 and on a 14-core Mac with throwaway containers. The decisions are the planner's proposals until the maintainer reviews them.

| Story | Decisions |
|---|---|
| 36.1 Pages Open Without a Wait | ADR-1 |
| 36.2 E2E Tests Can Run Together | ADR-2 decisions 1 to 3 |
| 36.3 CI Runs the E2E Tests on Several Workers | ADR-2 decisions 4 and 5 |
| 36.4 The API Tests Run in Several Processes | ADR-3 |
| 36.5 The Wide Font Runs Only Where It Matters (withdrawn) | ADR-4 |
| 36.6 CI Runs on Our Own Runners | ADR-5 |

## Facts Measured

**CI:** the E2E job took 616 s, API tests 106 s, web tests 84 s. The jobs run side by side, so E2E sets the time. Its 477 Playwright tests ran on one worker for 517 s. `web/playwright.config.ts` has had `workers: 1` in CI since Story 4.4, when there were 8 tests.

**Pages:**

- Each page is a `React.lazy` component under one `Suspense` boundary (`web/src/App.tsx`). React keeps a fallback on screen for at least 300 ms (`globalMostRecentFallbackTime + 300` in `react-dom`).
- The server answers in 2 to 4 ms and the page's `load` event comes after about 50 ms, but the version page's heading was visible only after about 830 ms. With the 300 ms removed from the built bundle, the same page took about 105 ms.
- `React.lazy` suspends on its first render even when its chunk is already there, so loading the chunk early is not enough.

**E2E:** `layout-widths.spec.ts` took 277 of the 517 s: 154 tests in each of the two projects, almost all of them a page load and a short measurement. On the Mac, 52 of those tests took 49 s with 1 worker, 26 s with 2 and 14 s with 4. All 505 tests of the CI set passed with 4 workers and no retries, once.

**API tests:** 6919 tests took 89 s with 42 s of processor time; they mostly wait. With `pytest-xdist` and 4 processes they took 37 s and all passed, twice.

## ADR-1: The Page Loads Before the First Render

**Status:** Proposed (planner)

1. **The first render waits for the page's chunk.** `main.tsx` finds the page for the address, loads its chunk and then renders the app.
2. **A loaded page does not suspend.** `lib/lazy-page.tsx` replaces `React.lazy` for pages: it renders the component directly when its chunk is loaded, and suspends as before when it is not.
3. **The routes stay in one place.** The preload matches the address against the app's own route list. A route whose element is a redirect or a wrapper names its page in `handle`.
4. **The wait ends after 300 ms.** Then the layout and "Loading..." show. A fallback costs at least that long anyway, so the wait never makes a page later than today.
5. **Not a top-level `await`.** The page chunks import from the entry's chunk. With one, each waited for the other and every page opened at the 300 ms limit. An E2E test opens each page with that limit disabled.
6. **Rejected:** loading every page up front, which makes the first download bigger; removing the `Suspense` fallback, which leaves a slow connection with an empty page.

## ADR-2: E2E Tests on Several Workers

**Status:** Proposed (planner)

The races were found by reading the specs. None was seen to fail.

1. **Three races are removed at their cause:**
   - `copy-mod-list.spec.ts` ends with a disk sync that can list the archive `mods-rescan-and-unused-files.spec.ts` expects to be unlisted. That test runs alone, with the `@worlds` tests *(amended by Story 36.2)*: writing the archive later is not enough, because the open page refreshes its list every 10 s.
   - `copy-mod-list.spec.ts` creates and deletes worlds while `layout-widths.spec.ts` measures the live Worlds page. The layout test gets a stubbed list.
   - `config-file-editor.spec.ts` and `config-file-history.spec.ts` create `ModConfig` while `file-browser-monitor-note.spec.ts` compares the directory list. The container starts with that directory.
2. **A test releases what it holds back.** `mod-remove-dialog.spec.ts` must make several assertions inside a 1.5 s delay; it gets a promise the test resolves.
3. **Assertions get 10 s in CI** instead of Playwright's 5 s. A timeout is a limit, so a passing run is no slower.
4. **4 workers** *(chosen by Story 36.3: the E2E job took 211 to 285 s, against 295 s with 2 and about 380 s with 1)*. GitHub's runner has 4 cores, shared with the API and the browsers; E2E stays on it (ADR-5 decision 5). `@worlds` keeps one worker: it switches the active world.
5. **A flaky test is reported.** CI retries twice, which would hide a race.
6. **Rejected for now:** splitting E2E over several jobs. Each repeats about 70 s of set-up. Look again if E2E still takes more than 5 minutes.

## ADR-3: API Tests in Several Processes

**Status:** Proposed (planner)

1. **`pytest-xdist` as a development dependency,** used by `just test-api` and `just coverage-api` when they run the whole suite. With arguments they use one process *(amended by Story 36.4)*: a single file takes 0.2 s that way and 5 s with processes to start, and `-s` does not work across processes.
2. **The short waits stay.** The slowest tests wait 1 to 2 s for real log polling. Running side by side makes that cheap without changing what they check.
3. **Six processes, one test at a time** *(added by Story 36.4)*. By default xdist hands out blocks, and one process got nearly all the slow log-stream tests: with 8 processes it ran for 28 s and the others for 10 s. On 4 cores, 6 processes took 27 s, 4 took 33 s and 8 no less than 6.

## ADR-4: The Wide Font Only Where It Matters

**Status:** Withdrawn (the maintainer, 2026-12-23). When it was planned, the E2E tests ran one at a time and took about 9 minutes. With the four workers of Story 36.3, leaving out about 47 short tests would save an estimated 10 to 20 seconds, which is not worth the loss in decision 3. The wide-font run keeps all its tests.

1. **Left out of the wide-font project:** about 47 tests of `layout-widths.spec.ts` (content width and centring, the sidebar, Game Settings from 1024px, keyboard use of tabs, fixed control sizes). They still run in the `chromium` project.
2. **Kept:** Game Settings at 1024px, the narrowest desktop width, where wide text is most likely to overflow.
3. **Accepted loss:** an overflow that only a wide font causes on those pages at larger widths.

## ADR-5: CI on Our Own Runners

**Status:** Proposed (planner; the maintainer decided on self-hosted runners on 2026-12-23)

1. **The three jobs without Docker go first:** API, web and scripts. Their commands all pass in the runner image, with 4 cores and 6 GB. The two other jobs without Docker stay on GitHub's: Semgrep may write code scanning results, and the changed-files check takes seconds and decides whether E2E runs.
2. **A repository variable chooses the runner.** `CI_RUNNER` unset means GitHub's. It can be switched back at once when the runners are down. Its value is one runner name, not a list.
3. **A fork's pull request stays on GitHub's runners.** The expression in `ci.yml` is a default, not a protection: a fork can edit the workflow. The protection is that every outside contributor's run waits for approval, and that a runner holds nothing worth taking. **Before approving a run, look for changes under `.github/`:** an approved run can use our runners.
4. **Runners of this repository only,** registered to it and not to the organization, so no other repository can use them and the organization's runners stay closed to public repositories. No Docker: it needs a privileged container, which is a way out to the machine.
5. **E2E and the image build stay on GitHub's runners** *(decided by the maintainer after the trial, Story 36.6)*. They need Docker, and the trial showed no speed to gain. If they move later, it is to a virtual machine of their own, not to a privileged container.
6. **Releases stay on GitHub's runners.** They publish the image and its attestations.

## Deferred

- Measuring several widths in one page load. It saves less once pages open at once, and a failure is harder to place.
