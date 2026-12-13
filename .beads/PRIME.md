# Beads in this project

Issues are tracked with `bd`. This file holds only the project's own rules and replaces bd's built-in text; run `bd --help` or `bd <command> --help` for commands.

- **What goes where:** beads holds the backlog, bugs and retrospective action items. BMad stories and their tasks live in `_bmad-output/implementation-artifacts/`, with status through `just sprint`; a story does not need a bead of its own.
- **Finding and claiming:** `bd ready`, `bd show <id>`, then `bd update <id> --claim`.
- **Creating:** priority is 0 (highest) to 4. Title prefixes and labels are in `.claude/skills/beads/SKILL.md`.
- **Closing:** add an After Action Report comment first (templates in the same skill), then `bd close <id> --reason "..."`, then `bd sync`. The report is the record of what was done and why.
- **Editing:** change issues through `bd`, not by editing files in `.beads/`. Do not use `bd edit`; it opens an interactive editor and hangs.
- **Syncing:** run `bd sync` after closing an issue, without asking; it pushes only issue data. Commits and code pushes follow "Committing and Pushing" in `AGENTS.md`.
