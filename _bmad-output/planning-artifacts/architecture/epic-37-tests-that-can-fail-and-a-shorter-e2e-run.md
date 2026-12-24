# Epic 37: Tests That Can Fail, and a Shorter E2E Run - Architecture Decisions

Decisions for Epic 37 (2026-12-23), the second pass over the tests after Epic 36. Facts were measured at `a6be0e94` (`main`), in the latest CI runs and on a 14-core Mac with scratch copies and a throwaway container. The maintainer accepted the plan and its order on 2026-12-23; details marked "planner" are open to review.

| Story | Decisions |
|---|---|
| 37.1 The Refusal Tests Can Fail | ADR-1 |
| 37.2 The Layout Tests Load Each Page Once | ADR-2 |
| 37.3 CI Skips the Browser's System Packages | ADR-3 |
| 37.4 Tests That Repeat Others Are Gone | ADR-4 |
| 37.5 E2E in Two Jobs | ADR-5 |

## Facts Measured

**CI:** the E2E job takes 211 to 301 s and decides how long a pull request waits. API takes about 90 s, web about 73 s, the rest less. Unit tests are therefore not worth trimming for speed.

**E2E, latest run on `main` (274 s):** about 60 s of set-up and 214 s in `just test-e2e-ci`. The untagged run took 161 s, or 606 s summed over its 4 workers; `layout-widths.spec.ts` was 367 s (61%) of that sum.

**Tests that cannot fail:** 14 API tests pass whatever the code does, most with `except Exception: pass` round the check. About 10 more check only that nothing is raised while their names promise more. Four faults were put into the log WebSocket, one at a time, in scratch copies: a Monitor API key accepted, the filename check off, the symlink check off, and both of those off. The whole API suite gave the same result as without them. The product code is correct today. For the two file checks `tail_log_file` checks again, so files stay protected; nothing else stands behind the role check.

**Layout prototype:** 9 groups of `layout-widths.spec.ts` changed to load once and resize. The spec took 27.6 and 27.9 s instead of 40.9 and 40.5 s, all passed, none flaky.

**Failures:** of the last 200 CI runs 9 failed, one of them in E2E: a layout test at 1024px, a real fault.

## ADR-1: A Refusal Test Asserts the Refusal

1. **A refusal test asserts the close code,** and the reason where the code alone does not say which check refused. The token tests in `test_websocket_token_auth.py` already do this.
2. **Each repaired test is proved** by breaking the check it names and seeing it fail. The break is never committed.
3. **A test that another one already covers properly is deleted,** not repaired. The story names the other test.
4. **A name says what is checked.** A test that only shows nothing is raised either asserts what its name promises or is renamed.
5. **No product code changes.** If a repaired test finds a fault, the story stops and reports it.

## ADR-2: One Page Load, Several Widths

This takes up what Epic 36 deferred. Its two objections were that it saves less once pages open at once, which the prototype answers, and that a failure is harder to place, which decision 3 answers.

1. **A group that repeats one page at several widths loads it once** and sets the viewport to each width in turn. Every assertion stays, at every width, in both projects.
2. **Fresh loads stay at 390 and 1024 px** for each converted group that covers them: the phone and the narrowest desktop. They cover the first render, which a resize does not.
3. **Each width is a `test.step` that names it,** so the report shows where it failed. Widths after a failed one do not run; accepted.
4. **Measure after the layout has settled,** by waiting for a condition or two animation frames, not a fixed time.
5. **A group stays as it is** when its state depends on the width at load, or when it has one width only.

## ADR-3: Less Set-up and Less Waiting in E2E

1. **CI installs Chromium without `--with-deps`.** Every library it needs is on GitHub's image. The step took 10 to 57 s, once 414 s from a slow mirror. A developer's `just install-e2e-browsers` keeps the packages.
2. **Accepted:** 9 packages, mostly fonts for Asian scripts, are missing in CI. A library missing from a later image stops the job with a clear error. The wide font (DejaVu) is on the image, and `wide-font.spec.ts` fails without it.
3. **The test "polls that report the same version fetch no browse page" goes.** It waits 10 s for two real polls. `use-server-status.test.tsx` checks the same rule. Accepted loss: the check in a real browser. The test beside it, that a new version refreshes the cards, stays.

## ADR-4: What Counts as a Test Worth Keeping

For upkeep, not speed.

1. **Exact copies go;** one of each stays, where a reader would look for it.
2. **`web/src/components/ui`:** tests of variants, behaviour and accessibility stay. Tests that only repeat a fixed class name, `data-slot` or tag go. Other directories are left alone (planner): there a class is often what a story asked for.
3. **`test_mod_models.py`:** validators, defaults, optional and required fields, and the exact form of a response stay. Tests that set a field and read it back go.
4. **Coverage is compared before and after.** A line or branch no longer covered means the test stays or the story says why not.
5. **Doubt keeps the test.**

## ADR-5: E2E in Two Jobs

**Status:** accepted and kept; the maintainer chose to try it on 2026-12-23, with the CI times of 37.2 and 37.3 (189 and 208 s, before that about 265 s), and to keep it after the first runs.

1. **One job runs the layout spec and the recorded mod database tests, the other everything else.** The first plan put only the layout spec in the first job. The CI times put that at about 110 s against 150 s; moving the mod database pass, which has its own containers, makes both about 125 s.
2. **A small job keeps the required check's name, "E2E tests",** and fails unless both jobs passed or E2E was not needed.
3. **"Everything else" is what the layout job leaves out,** not a list, so a new spec always runs.
4. **Measured over five CI runs:** the check "E2E tests" is there after 186 s instead of 233 s on average, for about 87 s more runner time. Each job takes 116 to 167 s, more than the 125 s expected, since both repeat the set-up. The price is also a third job to keep.
5. Epic 36 (ADR-2 decision 6) put a split off unless E2E takes more than 5 minutes. The maintainer's choice replaces that.

## Left Alone

- The wide-font run (Epic 36 ADR-4), the single `@worlds` worker, and E2E on `main`, the only test of merged code.
- The real waits in the log streaming tests (Epic 36 ADR-3 decision 2).
