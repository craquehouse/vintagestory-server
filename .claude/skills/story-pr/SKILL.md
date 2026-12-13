---
name: story-pr
description: Open or review the pull request for a story in this repository. Use when a story is finished and the user asks for a PR, when writing a PR description, or when reviewing a story branch or PR.
---

# Story Pull Requests

## Opening a PR

Only when the user asks (`AGENTS.md` "Committing and Pushing"); otherwise propose the commands. Title: `Story 5.2: Mod Installation API`. Base: `main`. If the story belongs to an issue, add the link: `bd comments add VSS-abc "PR: <url>"`.

### Template

```markdown
## Story Reference
- Story: [5-2-mod-installation-api](_bmad-output/implementation-artifacts/5-2-mod-installation-api.md)
- Epic: 5 - Mod Management

## Summary
<!-- 1-3 bullet points of what was implemented -->

## Changes
<!-- Key files modified/created -->

## Test Results
- [ ] `just check` passes
- [ ] Manual tests completed (if applicable)

## Acceptance Criteria Status
- [x] AC 1: ...
- [x] AC 2: ...

## Deferred Items
<!-- Any beads issues added (bd create) -->

## Notes for Reviewers
<!-- Anything the reviewer should pay attention to -->
```

## Reviewing

- Look for the PR first: `gh pr list --head story/<epic>-<story>-<slug>`. If there is one, review it (`gh pr view`, `gh pr diff`) with its CI results. If not, review the branch's commits against `main`: `git diff main...HEAD`.
- Review committed work, not uncommitted files, and check it against the story's acceptance criteria.
- Fixes go on the same branch as `fix(story-5.2/review): ...`, or another type if users would not notice them.

## After the merge

The PR is merged, not squashed, and its branch deleted.
