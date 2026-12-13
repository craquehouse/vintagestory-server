# Project Context for AI Agents

Project rules an agent would not guess from the code. `AGENTS.md` has the overview, the `just` commands, the project structure, and who may commit and push.

Procedures live in skills, loaded when needed:
- `.claude/skills/story-pr/SKILL.md`: the PR template, opening a PR and reviewing a story
- `.claude/skills/epic-checklist/SKILL.md`: checks before an epic starts, and retrospective action items in beads

## Technology Stack

| Component | Version | Notes |
|-----------|---------|-------|
| Python | >= 3.14 | A minimum, not an exact pin |
| FastAPI | 0.127.1+ | Includes Uvicorn via `fastapi[standard]` |
| React | 19.3 | |
| TypeScript | 7.0 | Strict mode |
| Bun, uv | see `.mise.toml` | The Dockerfile uses the same versions |
| Tailwind CSS | v4 | CSS variables approach |
| TanStack Query | v5 | Server state |
| structlog | 25.5+ | Structured logging |

The container is based on the .NET 10 runtime on Ubuntu 26.04, which VintageStory 1.22+ requires; Python 3.14 comes from its apt.

Give minimum versions unless there is a reason to pin, and write the reason next to an exact pin.

## Implementation Rules

### Tests

- **Each task includes its tests**, in the same commit as the code. A separate "write tests" task at the end finds design problems too late and leaves review to discover what is missing.
- **All tests pass before a task is complete**, including ones you did not write. If one fails, find out why and fix it. Skipping, excluding or accepting a failing test needs the user's confirmation.
- **Manual test tasks** are marked complete only when the user confirms the result.
- Web tests sit next to what they test (`*.test.tsx`); `web/tests/` holds only setup and helpers.

**Stubbing browser globals in web unit tests** (Vitest `vmThreads` pool, Story 20.2):
- `window.location` and `document` cannot be redefined or deleted: `Object.defineProperty(window, 'location', ...)`, `delete global.document` and `vi.stubGlobal` on either fail.
- To change the URL, call `setTestUrl(url)` from `web/tests/location.ts`; `tests/setup.ts` resets it after each test.
- For configurable globals (`WebSocket`, `fetch`, `EventSource`), use `vi.stubGlobal` with `vi.unstubAllGlobals()` in `afterEach`, not assignment.
- To test code with no `document`, put those tests in their own file whose first line is `// @vitest-environment node`.
- Browser APIs jsdom lacks and many components call (`scrollIntoView`, `scrollTo`, `ResizeObserver`, `matchMedia`) are stubbed once in `web/tests/setup.ts`, fresh before each test; a test that needs a spy installs its own in `beforeEach`. `tests/setup.ts` also clears `sessionStorage` after each test, so no test inherits another's browse state.

### API Responses

```python
{"status": "ok", "data": {...}}                                       # success
{"detail": {"code": "ERROR_CODE", "message": "Human readable"}}       # error
```

Errors use FastAPI's own `HTTPException` shape, so no custom handler is needed. Codes come from `ErrorCode`:

```python
raise HTTPException(
    status_code=404,
    detail={"code": ErrorCode.MOD_NOT_FOUND, "message": f"Mod '{slug}' not found"},
)
```

The API uses snake_case and the web camelCase. The translation happens only in the API client, `web/src/api/client.ts`.

### State in the Web UI

Data from the API lives in TanStack Query; React Context holds only UI state, such as the theme. Do not copy API data into Context.

### Atomic File Writes

Persisted state is written to a temporary file in the same directory and then renamed over the target, so a crash cannot leave half a file:

```python
temp = path.with_suffix(".tmp")
temp.write_text(content)
temp.replace(path)
```

### Suppressions

Suppressions hide problems instead of fixing them. `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `# noqa`, `# type: ignore`, `pytest.skip`, `pytest.mark.xfail`, and `it.skip` / `test.skip` / `describe.skip` in unit tests are forbidden unless all three hold: a comment says why it is necessary, a tracking issue for the real fix is linked, and it is explicitly approved in code review. Code review rejects any other.

A precondition skip inside an E2E test body (`test.skip(!MONITOR_KEY, ...)`) is allowed.

**The one exception: a verified semgrep false positive** (Matt, 2026-11-17; Epic 20 ADR-7)

A semgrep finding is read first. If the code can be changed so that it is correct, or so that it says what it means, change the code (example: `hashlib.md5(usedforsecurity=False)` for a download checksum). Only a finding that is verified to be a false positive may be marked on its line:

```python
tar.extractall(target, filter=safe_filter)  # nosemgrep: <full-rule-id> — <reason>
```

(`// nosemgrep: <full-rule-id> — <reason>` in TypeScript.)

- It names exactly one rule, by the full ID semgrep prints. A bare `nosemgrep` is never allowed.
- The reason is on the same line and says why the rule is wrong here.
- Every such comment is looked at in code review; `scripts/tests/test-semgrep.sh` fails on one that does not have this form.
- No tracking issue is needed: a false positive has no fix to track.
- No baseline file and no list of accepted findings exists, and none may be added.

## Security Patterns

- **Test and development endpoints** are registered only when `settings.debug` is true (`VS_DEBUG=true`), so production never exposes them.
- **API keys are compared with `secrets.compare_digest`**, never `==`, to prevent timing attacks.
- **API keys, passwords and tokens never appear in logs**, not even in part (such as a prefix). Log the reason instead: `logger.warning("auth_failed", client_ip=client_ip, reason="invalid_key")`. uvicorn logs whole WebSocket URLs, so a new credential query parameter must be added to `CREDENTIAL_PARAMETERS` in `access_log.py`.
- **Client IPs in logs** come from `get_client_ip` in `middleware/auth.py`, which reads the proxy headers.
- **Roles are checked by dependency:** `CurrentUser` (`middleware/auth.py`) for any valid key, `RequireAdmin` (`middleware/permissions.py`) for Admin only. Writes need `RequireAdmin`.

## Logging Conventions

- `VS_DEBUG=true`: debug mode: console renderer, DEBUG unless `VS_LOG_LEVEL` says otherwise, `/docs` and the test routes. Parsed once, by `Settings.debug` (pydantic's bool: `true/1/yes/on` and so on).
- `VS_LOG_LEVEL`: `DEBUG`, `INFO`, `WARNING` or `ERROR`, any case; validated in `Settings` (an invalid value stops start-up). Sets structlog's level at start-up only; uvicorn's lines do not follow it.
- Default: DEBUG with `VS_DEBUG=true`, INFO otherwise; JSON outside debug mode.
- The run-time switch (`POST /debug/enable`, `/disable`) sets DEBUG and returns to the configured level (`current_log_level()` reports it). Initialise logging only through `initialize_debug_state(settings.debug, settings.log_level)`; never read `VS_DEBUG` from `os.environ`.

Log an event name in snake_case and key=value pairs, not an interpolated string: `logger.info("server_starting", version="1.19.8", port=8080)`.

## Code Patterns

### Backend (Python)

Pyright runs in strict mode. `reportMissingTypeStubs` is `"none"` on purpose; `api/pyproject.toml` says why.

### Frontend (TypeScript)

- **Naming:** files in kebab-case or, for components, PascalCase, as their neighbours; booleans start with `is`
- **Formatting:** Prettier, pinned in `web/package.json` with `web/.prettierrc.json` (an exact pin on purpose: a formatter's output changes between versions); run `just format-web` on the files you change; `just lint-web` and CI check it
- **Reformat commits (API and web):** a change that reformats existing code, such as a new Prettier or ruff version or a changed formatter setting, lands as its own commit containing only the reformat. Typically it is a `chore` commit on top of the version bump, including in a Renovate pull request. A follow-up commit adds that commit's full hash, with its subject as a comment, to `.git-blame-ignore-revs` (see the two entries there), so `git blame` skips it. The setting is `:(optional).git-blame-ignore-revs`. Never mix a reformat with other changes.
- **Query keys** are defined in `web/src/api/query-keys.ts`, not written inline.
- **Mutation errors (TanStack Query v5):** the query client's default `onError` shows a toast for every failed mutation (`web/src/api/query-client.ts`). An `onError` declared in a hook's `useMutation` options **replaces** that default; an `onError` passed to `mutate(...)` runs **in addition** to whichever of the two applies. So each mutation hook does one of two things, never both and never neither: it reports the error itself (its `onError` calls `handleApiError`, as the hooks that roll back an optimistic update do), or it silences the default with `onError: () => {}` and a comment, and then **every** caller passes an `onError` to `mutate` that shows a toast. A hook with no `onError` whose callers show a toast shows two.

## Manual Verification

Use Docker (`just docker restart`, then http://localhost:9080; `just docker stop` when done). The dev servers cannot launch the game server outside Linux, so anything involving server status, metrics, the console or game operations is only realistic in Docker. `just dev-api` and `just dev-web` are fine for styling and for API work that does not need the game process.

## Git Workflow

`AGENTS.md` "Committing and Pushing" says when to commit and push. Each story gets its own branch from `main`, named after its story file: `story/5-2-mod-installation-api`. PRs are merged, not squashed, to keep the task commits.

### Commit Message Format

Story commits: `type(story-X.Y/task-N): description`, one commit per completed task, so that each can be reviewed and bisected on its own. Choose the type by user impact:

- `feat`: new functionality a user can see or use
- `fix`: a bug fix a user would notice
- `perf`: a performance improvement a user would notice
- `test`: test-only changes
- `docs`: documentation, story files, sprint status, planning artifacts
- `refactor`: restructuring with no behavior change
- `chore`: tooling, dependencies, bookkeeping (such as moving a story to review)
- `ci` / `build`: CI workflows, Dockerfile and build configuration

**Release notes:** `feat`, `fix` and `perf` subjects (and any commit marked breaking with `!` or a `BREAKING CHANGE:` footer) become user-facing release notes, generated by git-cliff with the story/task scope removed (Epic 15 ADR-2). Write those subjects for users, and use another type for anything a user would not notice: a task that only adds tests is `test(story-X.Y/task-N)`, validating and moving a story to review is `chore(story-X.Y/task-N)`.

Note: `_bmad/bmm/workflows/4-implementation/dev-story/instructions.xml` was edited to accept any conventional type (2026-11-10, Story 15.0) and to push and open a PR only on request (2026-12-13); re-apply both after a BMAD upgrade.

**Standard suffixes:**
- `/task-N` - Work directly tied to task N
- `/ad-hoc` - Discovered work (fixes or enhancements) not in original task list
- `/user` - User-directed changes during story execution
- `/review` - Code review findings

### PR Template

In `.claude/skills/story-pr/SKILL.md`.

## Story Conventions

- **Size:** at most 6 tasks, one user-facing capability. Split a larger story, or ask the user to approve it: large ones are harder to review and lose documentation when context is compacted.
- **After "done":** no more commits to that story, so its PR stays mergeable as reviewed. A bug in the story is fixed before it is done. Anything else found goes into another story of the epic if it fits, otherwise into beads.
- **File List:** every file created, modified or deleted, except `sprint-status.yaml`, which changes with every story.
- **Beads:** when a story or change belongs to an issue, link the commits or PR in a comment: `bd comments add VSS-abc "PR: <url>"`.

### Story Numbering

**A preparation story is Story X.0. An epic without one starts at Story X.1.**

A preparation story (research, a spike, architecture work before the first feature) is optional. Add one only when the planning says what it must find out; it ships nothing a user sees, and X.0 says so at a glance. Feature stories are numbered from X.1 either way.

| Epic | First story |
|------|-------------|
| Needs preparation | `13-0-epic-13-technical-preparation`, then `13-1-...` |
| Needs none | `17-1-mod-detail-pages-cannot-fail-on-bad-data` |

**Why X.0:** the release notes configuration (`cliff.toml`) keeps `story-X.0` commits out of the notes, the BMAD story template names the spike Story X.0, and done stories cannot be renumbered.

**History:** Epics 4 to 8 and 13 to 16 numbered their preparation story X.0. Epic 12 numbered it 12.1, following the Epic 13 retrospective item E13-A2 ("Eliminate Story 0 naming"), which this rule replaces (Epic 20 ADR-11). Epics 9 to 11 and 17 to 20 had no preparation story and started at X.1. Epics 1 to 3 predate preparation stories.

## References

- Architecture: `_bmad-output/planning-artifacts/architecture.md`
- Epics: `_bmad-output/planning-artifacts/epics.md`
- VintageStory server quirks, paths and config behavior: `agentdocs/vs-server-troubleshooting.md`
