# Story 36.6: CI Runs on Our Own Runners

Status: done

<!-- Implements Epic 36 ADR-5. FR461. No bead of its own; the epic's is VSS-n735. Branch story/36-6-ci-runs-on-our-own-runners, from 655938bd, the head of PR #342, which is merged. The runners are defined in the maintainer's private infrastructure repository. -->

## Story

As a **maintainer**,
I want **CI to run on my own runners**,
so that **its speed is mine to decide, without letting a stranger's code onto them**.

## Acceptance Criteria

1. **Given** the repository variable `CI_RUNNER`, **then** the API, web and scripts jobs run on the runner it names; without it they run on GitHub's, so the change can merge first and be undone without a commit (FR461; ADR-5 decisions 1 and 2).
2. **Given** a pull request from a fork, **then** its jobs run on GitHub's runners, and any workflow run from an outside contributor waits for approval (ADR-5 decision 3).
3. **Given** the runners, **then** they serve this repository only, are thrown away after each job, and have no Docker, no cluster access and no route to the private network; a job shows the last one (ADR-5 decision 4).
4. **Given** three runs of each job on them, **then** all pass, and the times next to GitHub's are recorded in the story.
5. **Given** those times, **then** the story says whether the E2E and Docker jobs should follow, and what they would need (ADR-5 decision 5).
6. `just check` green.

## Tasks / Subtasks

- [x] Task 1: `ci.yml` chooses the runner, with a guard test (AC 1, 2)
- [x] Task 2: The runners exist (AC 2, 3; the maintainer's steps)
  - [x] The runner definition is reviewed and applied in the infrastructure repository
  - [x] The GitHub App of the runners has access to this repository
  - [x] Public repositories are not allowed in the organization's default runner group
  - [x] Workflow runs of all outside contributors need approval
- [x] Task 3: Trial: set `CI_RUNNER`, check that the runner cannot reach the private network, run each job three times, and record the times (AC 1, 3, 4)
- [x] Task 4: Decide on E2E and Docker, and validate (AC 5, 6)

## Dev Notes

### Trial (2026-12-23, 8:46 to 8:54 AM ET)

`CI_RUNNER` was set and `ci.yml` started three times on this branch. The three jobs ran on our runners and all nine passed; the other jobs ran on GitHub's. Runs 51347451792, 51347993996 and 51348564625. The first two were cancelled by the next one and the third by hand, once the three jobs were done, to save the E2E job.

| Job | GitHub's (PR #342) | Ours, round 1 | Round 2 | Round 3 |
|---|---|---|---|---|
| API tests | 136 s | 137 s | 139 s | 136 s |
| Web tests and build | 63 s | 80 s | 74 s | 74 s |
| Release scripts | 20 s | 28 s | 31 s | 33 s |

A job waited 4 s for its runner in rounds 2 and 3. Our runners are as fast for the API tests and slower for the two short jobs.

The network was tested from a pod with the runner's label, next to one without it: private addresses and the cluster could be reached only without the label, and the runner's pod held no cluster token. This differs from AC 3, which asks for a job: a job's log is public and would list private addresses.

### Task 4: E2E and the image build stay on GitHub's runners

The maintainer decided this on 2026-12-23. API, web and scripts stay on ours, though they are no faster there: the maintainer prefers the project's own hardware. The changed-files check and Semgrep stay on GitHub's (ADR-5 decision 1).

- They need Docker, which on our runners means a privileged container. A compromised dependency in one of our own branches could then get out to the machine, past the limits of ADR-5 decision 4.
- The trial gives no reason to expect them to be faster on ours.
- To move them later: a virtual machine for these jobs only, outside the cluster and cut off from the private network. E2E without Docker would no longer test the image we ship.

Story 36.3 chooses the number of E2E workers for GitHub's 4 cores.

### Notes

- **The jobs fit the runner image.** On 2026-12-23 every command of the three jobs passed in it (arm64, on a Mac, 4 cores and 6 GB, no Docker): `test-api` in 101 s, `test-web` in 44 s, `test-scripts` in 7 s. The amd64 image first ran in the trial.
- **The expression does not protect the runners.** A fork's pull request can change `runs-on` in its own copy of the workflow. Approval and runners that hold nothing worth taking do.
- **To switch back:** `gh variable delete CI_RUNNER`, then run the jobs again.
- **A job that waits for a runner** shows as queued. It means the runners are down or `CI_RUNNER` names none.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

- Task 2: the maintainer applied the runner definition, closed the organization's default group to public repositories and set approval for all external contributors. The last one was read back through the API.
- Task 1: `scripts/tests/test-ci-runners.sh` checks the runner of every job in every workflow.
- Task 4: the parts of `just check` passed on 2026-12-23: API 6919, web 5933, scripts, lint, type checks.

### File List

- `.github/workflows/ci.yml`
- `_bmad-output/implementation-artifacts/36-6-ci-runs-on-our-own-runners.md` (new)
- `_bmad-output/planning-artifacts/architecture/epic-36-pages-and-tests-without-the-wait.md` (ADR-5; ADR-2 decision 4)
- `_bmad-output/planning-artifacts/architecture/index.md`
- `_bmad-output/planning-artifacts/epics.md`
- `_bmad-output/planning-artifacts/prd.md`
- `scripts/tests/test-ci-runners.sh` (new)

### Change Log

- 2026-12-23: story created; Task 1 drafted.
- 2026-12-23: the runners exist; trial done.
- 2026-12-23: E2E and the image build stay on GitHub's runners; story to review.
- 2026-12-23: reviewed, the findings fixed; story done.

### Review

Independent review (Gemini Helium, high, 2026-12-23) of `main...9f296f3c`: CHANGES REQUESTED, with no critical or high finding, 4 medium and 5 low.

- Medium, fixed: the guard test did not see a new job in `ci.yml` or a new workflow. It now reads the jobs from the files.
- Medium, recorded: the network was tested from a pod, not from a job (see Trial).
- Medium, fixed: the result of `just check` was not recorded.
- Medium, fixed: FR461 and ADR-5 did not say why Semgrep and the changed-files check stay on GitHub's runners.
- Low, fixed: a pull request whose fork was deleted would have used our runners; the three jobs had no time limit; the value of `CI_RUNNER` and the risk of approving a changed workflow were not described; stale references.
- Low, not changed: `actions/checkout` keeps its read-only token during the job, on a public repository.
