---
name: epic-checklist
description: Checks before starting a new epic, and how retrospective action items are tracked in beads. Use when planning or starting an epic, or when running or following up on a retrospective.
---

# Epic Checklist and Retrospective Items

## Before starting an epic

1. **Open retrospective items:** `bd list --label RETRO --status open`. Close each with a reason or defer it with the reason written down. Without this check they were forgotten: only 1 of 4 items from Epic 8 was done by the end of Epic 9.
2. **Related issues:** go through `bd list` for issues that touch the epic's subject or files. Include or defer each, and record the decision in the epic's plan or first story.
3. **The epic itself:** read its definition and all stories, and note dependencies between them and any research needed first (see "Story Numbering" in `project-context.md`).
4. **Status:** set the epic to `in-progress` with `just sprint` when its first story starts.

## Retrospective action items

They are beads issues with the `RETRO` label, in three levels:

```
Epic 12: Enhanced Dashboard with Server Metrics   (epic)
└── Epic 12 Retrospective                         (task)
    ├── E12-A1: Update manual verification docs   (task)
    └── E12-A2: Close pending E13 action items    (task)
```

```bash
bd create --title "Epic X: Title" --type epic --labels RETRO                                    # if it does not exist
bd create --title "Epic X Retrospective" --type task --parent <epic-id> --labels RETRO
bd create --title "EX-A1: Description" --type task --parent <retro-id> --labels RETRO --priority 2 --description "Context"
```

Close items as they are done, the retrospective when all its items are closed, and then the epic.
