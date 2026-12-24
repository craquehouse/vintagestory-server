# Story 37.5: E2E in Two Jobs

Status: done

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

- [x] Task 1: `scripts/e2e-ci.sh` can run one part (AC 1, 2, 5)
- [x] Task 2: Two CI jobs and the check that joins them (AC 1, 3, 4)
- [x] Task 3: Documentation (AC 6)
- [x] Task 4: Validate (AC 2, 6)
- [x] Task 5: Record the CI times (AC 7; coordinator, after the push)

## Dev Notes

Decisions: `_bmad-output/planning-artifacts/architecture/epic-37-tests-that-can-fail-and-a-shorter-e2e-run.md`, ADR-5.

- **Measured in CI on 2026-12-23** (pull requests 349 and 351): job 189 and 208 s, of which about 50 to 58 s is set-up. In `just test-e2e-ci`: untagged 89 and 101 s on 4 workers, `@worlds` 12 and 14 s, API under 5 s, the mod database pass about 20 to 24 s. `layout-widths.spec.ts` is 154 and 184 s summed over the workers.
- **Files:** `scripts/e2e-ci.sh`, `.github/workflows/ci.yml` (job `e2e`), `scripts/tests/test-e2e-ci.sh` (many guards read the script and the job by exact text), `web/e2e/README.md`, perhaps `Justfile`.
- **The check's name** is in the ruleset "main: CI must pass". It must stay exactly "E2E tests", on one job. GitHub counts a skipped required check as passed, so the joining job has to run when a part fails or is cancelled.
- The release commit skips every job today; keep that.
- The `changes` job failing makes E2E run anyway; keep that.
- Only one E2E run at a time fits on a developer's machine: names and ports are fixed.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

**Task 1.** `E2E_PART=layout` runs the untagged tests of `layout-widths.spec.ts` and the second pass; `E2E_PART=rest` runs every other untagged test, the `@worlds` tests and the API's. Unset runs everything, in the same order as before. Any other name stops the script before its exit trap is set, so nothing is built, started or removed.

The script passes the part to the untagged run as `E2E_SPECS`, and `playwright.config.ts` leaves out the other part's files. It is not done with arguments because Playwright joins file arguments with "or", and a second `--grep` replaces the first, so a developer's own would have widened the part. The pattern matches the whole file name: in a scratch copy a spec named `more-layout-widths.spec.ts` ran in `rest` only. The `@worlds` and `@moddb` runs ignore the part's files and choose by tag alone, so a tagged test added to the layout spec would run too.

**Task 2.** The `e2e` job is a matrix of `layout` and `rest` with `fail-fast: false`; its checks are named "E2E part (layout)" and "E2E part (rest)". The new job `e2e-result` is named "E2E tests" and runs `scripts/e2e-result.sh`, which passes for two results only: both parts passed, or they were skipped and the `changes` job succeeded and said `false`. It runs with `always()`: with `!cancelled()` a cancelled run would skip it, and a skipped required check counts as passed. The release commit skips it.

GitHub gives a matrix one joined result, so the script sees one value for both parts. That it is `success` only when both succeeded is GitHub's rule; no local test can show it.

**No test is lost.** From `playwright test --list` with the script's own tag patterns:

| Run | Whole | `layout` | `rest` |
|---|---|---|---|
| Untagged | 336 | 164 (82 in each project) | 172 (9 of them wide-font) |
| `@worlds` | 10 | - | 10 |
| `@moddb` on recorded answers | 28 | 28 | - |
| Together | 374 | 192 | 182 |

The two parts sorted together are identical to the whole; none is in both. `web/playwright.config.test.ts` keeps checking this for the specs, and `test-e2e-ci.sh` for the runs, with stand-ins for docker, curl, bun and uv.

**Breaks tried,** each in a scratch copy, and each made the named guard fail:

| Break | Failed |
|---|---|
| `rest` always exits 0 | "part rest fails when ... fails" (3) |
| The `@worlds` and API runs in no part | "part rest: ..." and others (13) |
| Any part name accepted; or checked after the exit trap | "part ... is refused", "... touches nothing" |
| `E2E_SPECS` inherited by the other runs | the lists of runs of all three ways (3) |
| `rest` leaves out `worlds.spec.ts` too; or the wide-font project not split | "hold every test once" |
| Matrix without `rest` | "ci.yml's parts together run everything, each once" |
| `fail-fast: true`; one artifact name; `E2E_PART` not passed | the check for each |
| Any skip passes; a failed `changes` job justifies a skip; cancelled passes | the combinations concerned (2, 3 and 12 of 48) |
| `!cancelled()` for `always()`; the check renamed; `continue-on-error`; the joining job on a release commit | the check for each |

**Task 3.** `web/e2e/README.md` has a section "Two jobs in CI"; the comments in the Justfile, `.gitignore` and `playwright.config.ts` match. `e2e-needed.sh` said that E2E takes about 9 minutes, which was long out of date.

**Accepted, to know:** `wide-font.spec.ts` fails when the machine lacks a wide font. It now runs in `rest`, while most wide-font tests run in `layout`. Both jobs use `ubuntu-latest`, so it still speaks for both.

**Task 4.** The recipes `just check` is made of ran one by one, some side by side, all green: `just lint` (with `lint-scripts` and `lint-workflows`), `just typecheck`, `just test-api` (6860 passed), `just test-web` (5836 passed), `just test-scripts` (`test-e2e-ci.sh` 136, `test-e2e-result.sh` 56). `just semgrep` against `main`: no finding.

E2E on a 14-core Mac with `CI=1` (4 workers) and an image already built, one after the other, no retry:

| Run | Passed | Time |
|---|---|---|
| `E2E_PART=layout` | 164 untagged, 28 `@moddb` | 57 s |
| `E2E_PART=rest` | 172 untagged, 10 `@worlds`, 4 of the API's | 64 s |
| Whole | 336 untagged, 10 `@worlds`, 28 `@moddb`, 4 of the API's | 101 s |

These times do not predict CI. Its times, and how the joined check behaves on GitHub, need a push (Task 5).

### File List

- `.github/workflows/ci.yml`
- `.gitignore`
- `Justfile`
- `scripts/e2e-ci.sh`
- `scripts/e2e-needed.sh`
- `scripts/e2e-result.sh` (new)
- `scripts/tests/test-e2e-ci.sh`
- `scripts/tests/test-e2e-result.sh` (new)
- `scripts/tests/test-release.sh`
- `web/e2e/README.md`
- `web/e2e/tsconfig.json`
- `web/playwright.config.test.ts` (new)
- `web/playwright.config.ts`
- `_bmad-output/implementation-artifacts/37-5-e2e-in-two-jobs.md`

### Change Log

- 2026-12-23: story created.
- 2026-12-23: Tasks 1 to 4 implemented; status review. Task 5 waits for a push.

### Added by the coordinator: a stub at work when a test ends (2026-12-23)

The first CI run on `main` with Stories 37.1 to 37.4 (run 51465171750, E2E job 232 s) had one flaky test: `console-reconnect.spec.ts:79` failed with "apiResponse.json: Response has been disposed" in `pretendServerInstalled`, and passed on the retry. The test itself had ended; the stub was still reading the API's answer to a status poll. The fault is older than the epic. Story 37.2 had fixed it for the layout spec only, and two other specs had the same clean-up.

`web/e2e/test.ts` now does it for every spec, and the three clean-ups are gone. Tried with a throwaway spec whose stub is always at work at the end: with Playwright's own `test` 40 of 40 runs failed with the error from CI, with the shared one none of 40. A stub that throws during the test still fails it. The guard on the imports was seen to fail.

### Review

Gemini Helium (medium) on `efb55416..df0f8843`: approved, no findings. On `38968c48` (the stubs): approved, two low findings, both taken up: stubs on the browser context are dropped too, and the import guard catches every form of import and allows types.

### CI times (Task 5)

"Wait" is from the start of the run to the end of the check "E2E tests"; "runner time" adds up the E2E jobs.

| Run | E2E in | Wait | Runner time | Jobs |
|---|---|---|---|---|
| 51457491958 (PR 349) | one job | 225 s | 189 s | |
| 51457521358 (PR 351) | one job | 225 s | 208 s | |
| 51465171750 (`main`) | one job | 249 s | 232 s | |
| 51468236166 (PR 352) | two jobs | 185 s | 275 s | `layout` 116 s, `rest` 155 s, joining job 4 s |
| 51469522707 (PR 352) | two jobs | 206 s | 337 s | 167 s, 165 s, 5 s |
| 51472001926 (`main`) | two jobs | 189 s | 310 s | 148 s, 155 s, 7 s |
| 51472030159 (`main`, by hand) | two jobs | 181 s | 279 s | 140 s, 133 s, 6 s |
| 51472034264 (`main`, by hand) | two jobs | 171 s | 282 s | 139 s, 138 s, 5 s |

On average the wait is 186 s instead of 233 s, about 47 s (20%) less, for about 87 s more runner time. None of the five runs with two jobs had a failed or flaky E2E test, which meets the epic's criterion of five in a row. The maintainer kept the split on 2026-12-23.
