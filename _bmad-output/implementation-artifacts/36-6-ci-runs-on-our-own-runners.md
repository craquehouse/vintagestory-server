# Story 36.6: CI Runs on Our Own Runners

Status: in-progress

<!-- Implements Epic 36 ADR-5. FR461. No bead of its own; the epic's is VSS-n735. Branch story/36-6-ci-runs-on-our-own-runners, from story/36-2-e2e-tests-can-run-together (655938bd, PR #342). The runners are defined in the maintainer's private infrastructure repository. -->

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
- [ ] Task 2: The runners exist (AC 2, 3; the maintainer's steps)
  - [ ] The runner definition is reviewed and applied in the infrastructure repository
  - [ ] The GitHub App of the runners has access to this repository
  - [ ] Public repositories are not allowed in the organization's default runner group
  - [ ] Workflow runs of all outside contributors need approval
- [ ] Task 3: Trial: set `CI_RUNNER`, check that a job cannot reach the private network, run each job three times, and record the times (AC 1, 3, 4)
- [ ] Task 4: Decide on E2E and Docker, and validate (AC 5, 6)

## Dev Notes

- **The jobs fit the runner image.** On 2026-12-23 every command of the three jobs passed in it (arm64, on a Mac, 4 cores and 6 GB, no Docker): `test-api` in 101 s, `test-web` in 44 s, `test-scripts` in 7 s. The amd64 image was not run.
- **The expression does not protect the runners.** A fork's pull request can change `runs-on` in its own copy of the workflow. Approval and runners that hold nothing worth taking do.
- **To switch back:** `gh variable delete CI_RUNNER`, then run the jobs again.
- **A job that waits for a runner** shows as queued. It means the runners are down or `CI_RUNNER` names none.

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6)

### Completion Notes List

- Task 1: `scripts/tests/test-ci-runners.sh` checks the runner of every job in both workflows.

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
