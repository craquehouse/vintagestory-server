# Story 29.2: The File Manager Is a Game Server Page

Status: review

<!-- Implements FR387, FR388, Epic 29 ADR-3 and ADR-4. Bead: VSS-av87 (UI-108), closes with this story after merge. Branch story/29-2-the-file-manager-is-a-game-server-page from story/29-1; the PR targets main after 29.1 merges. Web only. -->

## Story

As an **administrator**,
I want **the config files next to the other game server pages**,
so that **I find them where the game server is**.

## Acceptance Criteria

1. **Given** the Game Server nav group, **then** it has "Config Files" after Settings, opening `/game-server/files` with the file manager *(FR387; ADR-3)*
2. **Given** VSManager settings, **then** there is no File Manager tab *(FR388; ADR-4)*
3. **Given** an unsaved edit, **when** the page is left and the file opened again, **then** "Resume editing" offers it (as for the tab before).
4. **Given** the E2E specs that used the tab, **then** they open the page instead and pass.
5. **(Quality gates.)** `just check` green.

## Tasks / Subtasks

- [x] Task 1: `FilesPage` (title, the panel sized to the page and never under 500px), route `files`, nav item `FolderOpen` "Config Files" after Settings; VSManager loses the tab and its panel
- [x] Task 2: Tests: the page, the nav order, VSManager without the tab; the E2E specs open `/game-server/files` (seven specs and the sort spec), `layout-widths` drops the tab from its list and no longer requires two rows of three tabs at 430px; a navigation E2E test; `e2e/README.md` counts

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-11-29): exit 0; API 4618 passed, web 4071 passed.
- `just test-e2e-ci` on the affected specs (file manager, settings, layout widths): all passed.

### Implementation decisions

- The panel stays in `features/settings/` and the page imports it: moving the files would only churn imports and tests.
- AC 3 needs no code: `config-drafts` keeps an unsaved edit in memory by path and version (Story 23.5), whichever page holds the panel. Leaving the page reopens the root folder next time.
- No redirect: no URL or storage named the tab (`defaultValue` only).
- The `layout-widths` wrap test checked that four tabs take two rows on phones; with three, 430px fits one row, so it now checks only that every tab stays inside its list.
- Found here and fixed in Story 29.1 (`test(story-29.1)`): `file-browser-monitor-note` read file names from accessible names that now include the time, and compared the API's order.

### Completion Notes List

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only worktree, 2026-11-29): **changes requested**. Findings and what was done:

- **H-1** The serverconfig.json paths warning on Game Server Settings still said "Edit serverconfig.json in Settings → File Manager". Fixed: "on Game Server → Config Files"; its two tests updated.
- **L-1** The root README pointed to Settings → File Manager. Fixed.
- **L-2** `web/e2e/README.md` still said 251 untagged tests in the first pass. Fixed (262).
- **L-3** Three spec headers named the old tab. Fixed.
- **L-4** The page lacked the `h-full overflow-auto` wrapper of its siblings, and `files-page` was asserted by no test. Fixed, and the page test checks the title is inside it.

### File List

- `web/src/features/game-server/FilesPage.tsx` (new), `FilesPage.test.tsx` (new), `index.ts`
- `web/src/App.tsx`, `web/src/components/layout/Sidebar.tsx`, `Sidebar.test.tsx`
- `web/src/features/settings/SettingsPage.tsx`, `SettingsPage.test.tsx`
- `web/src/components/ServerConfigPathsWarning.tsx`, `ServerConfigPathsWarning.test.tsx`, `README.md`
- `web/e2e/config-file-editor.spec.ts`, `config-file-history.spec.ts`, `file-browser-monitor-note.spec.ts`, `file-browser-navigation.spec.ts`, `file-browser-new-directory.spec.ts`, `file-manager-sort.spec.ts`, `monitor-password-redaction.spec.ts`, `settings-as-saved.spec.ts`, `layout-widths.spec.ts`, `README.md`
