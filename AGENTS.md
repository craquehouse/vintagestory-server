# Agent Instructions

Guidance for AI agents working in this repository. `CLAUDE.md` imports this file, so every agent reads the same rules; edit them here.

## Project Overview

Custom VintageStory game server infrastructure with three components:

1. **Docker Image** - VintageStory dedicated server container
2. **API Server** (Python/FastAPI) - Game control, configuration, and mod management
3. **Web UI** (Node.js) - Admin interface for server management

## Development Methodology: BMad

This project uses the BMad method for structured AI-assisted development:

1. **Stories** live in `_bmad-output/implementation-artifacts/` - Each feature is a standalone story file
2. **Tasks** break down stories into implementation steps
3. **Checklist-driven** - Stories contain acceptance criteria that must be verified
4. **Incremental commits** - Commit on the story branch as tasks complete (see "Committing and Pushing")

When implementing features:
- Read the story file completely before starting
- Work through tasks sequentially
- Mark checklist items as complete in the story file

### Sprint Status

**NEVER edit `_bmad-output/implementation-artifacts/sprint-status.yaml` directly.** Use the `just sprint` commands instead:

```bash
just sprint get 10-1-mod-browse-api       # Get status of a story
just sprint set 10-1-mod-browse-api done  # Update story status
just sprint list in-progress              # List items by status
just sprint add-story 10 10-9-new-feature # Add a new story
```

See the skill at `.claude/skills/sprint-status-yaml/SKILL.md` for complete documentation.

### Issue Tracking (Beads)

This project uses [beads](https://github.com/steveyegge/beads) (`bd` CLI) for issue tracking. Issues live in a local embedded Dolt database and sync through `refs/dolt/data` on the git remote. `.beads/issues.jsonl` is a passive export, not the source of truth or a sync mechanism. Items are labeled by category (UI, API, INFRA, TOOLS, CICD) and effort (size-s, size-m, size-l).

Run `bd prime` for the full workflow context and command reference. Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files.

**NEVER edit `.beads/` files directly.** Use the `bd` CLI instead:

```bash
bd ready                                  # Show unblocked tasks
bd list                                   # List all open issues
bd list --label API                       # Filter by category
bd show VSS-abc                           # View issue details
bd create "[UI-NNN] Description" -t task -p 1 -l UI,size-m  # Create issue
bd update VSS-abc --claim                 # Claim work
bd sync                                   # Pull and push issues via the Dolt remote (run after closing an issue)
```

**Completing Issues - AAR Required:**

When closing beads, **ALWAYS add an After Action Report (AAR) comment BEFORE closing**:

```bash
# 1. Add AAR (abbreviated format for size-s, full for size-m/l)
bd comments add VSS-abc "$(cat <<'EOF'
## AAR

**Summary:** [What was accomplished in 1-2 sentences]
**Tests:** [X tests covering Y scenarios]
**Files:** Created/Modified `path/to/file` (X lines)
**Commit:** https://github.com/craquehouse/vintagestory-server/commit/abc123
**Status:** ✓ All tests passing, no issues
EOF
)"

# 2. Close with brief reason
bd close VSS-abc --reason "Brief completion summary"

# 3. Share the change through the git remote
bd sync
```

See "After Action Reports" in `.claude/skills/beads/SKILL.md` for the full and abbreviated templates.

**Ending a Beads work session:** explicit user or orchestrator instructions override these steps.

1. File issues for any remaining work
2. Run quality gates if code changed (tests, linters, builds)
3. Update issue status, closing finished work with an AAR
4. Run `bd sync` if you closed an issue. Commit and push only as "Committing and Pushing" allows; otherwise report `git status` and the proposed commands
5. Hand off with a summary of changes, validation, issue status, and any blocked step, including the exact command and error

## Architecture

```
vintagestory-server/
├── Dockerfile           # VintageStory server container
├── api/                 # FastAPI backend
│   └── src/vintagestory_api/
│       ├── routers/     # API route handlers
│       ├── services/    # Business logic
│       ├── models/      # Pydantic models
│       ├── jobs/        # Background job definitions
│       └── middleware/  # Request middleware
├── web/                 # Node.js frontend
└── agentdocs/           # Reference documentation for AI agents
```

### Component Interaction

```
[Web UI] <--HTTP--> [FastAPI] <--Docker API/RCON--> [VS Server Container]
                         |
                    [Config Files]
                    [Mod Storage]
```

### External APIs

The VintageStory mod database API is documented in `agentdocs/vintagestory-modapi.md`. Key endpoints:
- `GET https://mods.vintagestory.at/api/mod/{slug}` - Mod details and releases
- `GET https://mods.vintagestory.at/download?fileid={id}` - Download mod files
- Releases are ordered newest-first; `releases[0]` is always latest
- Status codes are strings (`"200"`), not integers

## Commands

### IMPORTANT: Use `just` for All Development Tasks

**ALWAYS use `just` commands. NEVER use raw `mise exec` commands.** The Justfile wraps all operations and ensures consistency. All recipes accept optional arguments for flexibility.

```bash
# Testing - ALWAYS use just for tests
just test                                    # Run all tests (api + web)
just test-api                                # Run all API tests, in several processes
just test-api -k "restart or install"        # Run tests matching an expression (quote it)
just test-api tests/test_health.py -xvs      # Run specific file, verbose
just test-api --tb=short                     # Any argument: one process (-s and --pdb need that)
just test-api -n 0                           # The whole suite in one process
just test-api -n 6 --maxschedchunk 1 --tb=short  # The whole suite with arguments, in several processes
just test-web                                # Run all web tests
just test-e2e-ci                             # Untagged E2E tests (the CI set) on a throwaway container

# Validation
just check                                   # Full validation: lint + typecheck + test
just lint                                    # Run all linters
just lint-api --fix                          # Lint API (ruff check + format check), auto-fix lint
just lint-web                                # Check the web's format (Prettier)
just typecheck                               # Run all type checks

# Building
just build                                   # Build all projects
just build-api                               # Sync API dependencies
just build-web                               # Build web frontend

# Development
just dev-api                                 # Start API dev server
just dev-api --port 8001                     # Dev server on custom port
just dev-web                                 # Start web dev server
just install                                 # Install all dependencies

# Formatting
just format-api                              # Format the API (ruff format); just lint-api checks it
just format-web                              # Format the web (Prettier, pinned); just lint-web checks it
just format                                  # Format the API and the web (ruff format, Prettier)

# Scripts and workflows
just test-scripts                            # Bash tests for the release/version scripts
just lint-scripts                            # ShellCheck
just lint-workflows                          # actionlint on .github/workflows
just semgrep                                 # Static security scan (needs the network; not part of just check)

# Releases (see RELEASING.md)
just version                                 # Print the version; fails if the version files disagree
just changelog                               # Preview release notes for unreleased commits
just release --dry-run                       # Show the next version and notes; changes nothing
```

**Never run `just release` (without `--dry-run`) or push a tag unless the user explicitly asks in this session:** it publishes a GitHub release and pushes the image to GHCR.

Run `just` with no arguments to see all available commands.

**Note:** This project uses [mise](https://mise.jdx.dev/) for tool version management. The `just` recipes wrap `mise exec` internally - you should never need to call `mise exec` directly.

### Docker
```bash
just docker restart                    # Rebuild and start the dev stack (http://localhost:9080)
just docker logs                       # Follow its logs
just docker stop                       # Stop it
docker build -t vintagestory-server .  # Build the image alone
```

## Committing and Pushing

- **Asking for a story authorizes commits on that story's branch**, as its tasks complete. It does not authorize commits on `main`.
- **Other work** is committed only when the user asks.
- **`bd sync`** runs after closing an issue, without asking. It pushes only issue data (`refs/dolt/data`), not code.
- **Pushing and opening or merging a PR** each need an explicit request, also where a BMad workflow or `project-context.md` lists them as a step. Finish by reporting what changed, the checks you ran, `git status` and the commands you propose.
- **A read-only task**, such as a code review, changes no files, commits or issues.

## Git Workflow

- **Merge PRs, do not squash** - Preserve individual commit history when merging pull requests
- **Delete branches after merge** - Clean up feature branches once merged to main
- **Commit types are release notes** - `feat`, `fix` and `perf` subjects (and anything marked breaking) become user-facing release notes; use them only for changes users would notice and write the subject for users. Use `docs`, `test`, `chore`, `ci`, `build` or `refactor` otherwise, including story bookkeeping (see `project-context.md` "Commit Message Format" and `RELEASING.md`)

## Key Conventions

- **Read `project-context.md` before writing code**: testing, security, logging, suppression and commit rules
- **API responses** use `{"status": "ok", "data": {...}}`; errors use `{"detail": {"code": "...", "message": "..."}}`
- **WebSocket** at `/api/v1alpha1/console/ws` for real-time game console streaming
- **Mod files** stored in mounted volume, not in container image
- **Config files** are JSON (VintageStory native format)
