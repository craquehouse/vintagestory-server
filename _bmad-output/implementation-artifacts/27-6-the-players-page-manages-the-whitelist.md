# Story 27.6: The Players Page Manages the Whitelist

Status: review

<!-- Implements FR380, FR382 (whitelist part), FR374 (on the page), Epic 27 ADR-9. Bead: VSS-2n2 (API-021), which closes with this story after merge (it also covered 27.2). Branch story/27-6-the-players-page-manages-the-whitelist from story/27-5; the PR targets main after 27.5 merges. Web only. -->

## Story

As an **administrator**,
I want **a Players page with the whitelist and its mode**,
so that **I can let players in from the web UI**.

## Acceptance Criteria

1. **Given** the Game Server nav group, **then** it has Players after Mods, opening `/game-server/players` *(FR380; ADR-9)*
2. **Given** the page, **then** the whitelist mode shows with its meaning and an Admin can change it, also while the game is stopped *(FR374)*
3. **Given** the whitelist, **then** each entry shows its name, "online" and "expired" where they apply.
4. **Given** "Add", **then** a picker offers players who have joined and are not listed, and also takes a typed name; the API's error shows next to it and the input is kept.
5. **Given** "Remove", **then** it asks for confirmation naming the player.
6. **Given** the game is stopped, **then** add and remove are disabled with "Changes need the server to be running"; **given** Monitor, **then** no change control is shown *(FR382)*
7. **Given** phone width, **then** the list is cards and every control is at least 44px.
8. **(Quality gates.)** `just check` green; an E2E test in the CI set covers the page; adding and removing are covered on a running game (a `@game-server` test).

## Tasks / Subtasks

- [x] Task 1: `api/players.ts`, the player types, `queryKeys.players`, `hooks/use-players.ts` (lists poll every 15 s; a change invalidates every list)
- [x] Task 2: `PlayersPage` (route, lazy load, nav item `Users` after Mods), `WhitelistModeSection` (Story 27.3's choice field), `WhitelistSection` (list, add with a `datalist` picker, remove with `ConfirmDialog`, the stopped note, no controls for Monitor)
- [x] Task 3: Unit tests; `e2e/players-page.spec.ts` (CI) and `e2e/players-whitelist-game.spec.ts` (`@game-server`, needs `E2E_PLAYER_NAME`); `e2e/README.md` counts

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just test-e2e-ci e2e/players-page.spec.ts` (2026-11-29): 4 passed.
- `just check` at the top of the stack (with 27.7, 2026-11-29): exit 0; API 4576 passed, web 4034 passed.

### Implementation decisions

- The picker is a native `datalist` on the name field: it offers the known players who are not listed and still takes any typed name, with no custom combobox to make accessible.
- "Running" for the controls is the server state `running`; a game still starting answers 409 and its message shows next to the field.
- "Online" is matched by UID from `GET /players` (the whitelist keeps the name as typed).
- The list is a bordered list of rows that wrap at phone width (each row and button at least 44px), rather than a table.
- The remove confirmation says only that the player can no longer join while the whitelist applies: whether the game disconnects an online player was not checked.
- The mode stays settable while stopped (it is written to `serverconfig.json`); for Monitor it is disabled.

### Completion Notes List

- Throwaway container (image from the top of the stack, the dev stack's 1.22.7 install copied into a fresh data dir, 2026-11-29; removed with its image): `players-page.spec.ts` passed with the game stopped; `players-whitelist-game.spec.ts` (E2E_PLAYER_NAME set) passed with it running. The API key had to be the dev placeholder in `web/.env`, which bun loads over the environment.

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only worktree, 2026-11-29): **changes requested**. Findings and what was done:

- **M1** A failed add or remove was also toasted by the global mutation handler, so it showed twice. Fixed: the player change hooks skip the global toast (as `use-server-status.ts` does); a test runs with the app's handler and checks no toast.
- **L1** A failed poll hid the list and its alert was announced at every poll. Fixed: the last list stays with "Showing the last list read.", in a plain paragraph.
- **L2** The confirm dialog's buttons were 36px. Fixed in `ConfirmDialog` (`min-h-11`), for its other uses too.
- **L3** Monitor saw a disabled mode without a reason. Fixed: "Only an Admin key can change the whitelist mode.", named by the select's `aria-describedby`.
- **L4** `aria-label` on a plain `div`. Removed.
- **L5** A failed remove was a toast only. Fixed: shown next to the list until the next attempt (ADR-9 decision 5).
- **L6** Focus goes to the page after a removed row unmounts. Kept: Radix returns focus to the trigger, which is gone; not worth a custom focus manager here.
- **L7** The CI spec expects an empty whitelist and a stopped game, so it does not suit a used dev stack. Kept: its header says it needs the CI stack.
- **L8** The `@game-server` test restores a pre-listed player only when it passes. Kept: local only, and its header says so.
- **L9** `fetchBans`/`useBans` arrive before Story 27.7 uses them. Kept: 27.7 is the next branch in the stack.
- **L10** The read-error paths were untested. Added: a failed later read keeps the list; a first read that fails shows the error.

### File List

- `web/src/api/players.ts`, `web/src/api/types.ts`, `web/src/api/query-keys.ts`
- `web/src/hooks/use-players.ts`
- `web/src/features/game-server/PlayersPage.tsx`, `WhitelistModeSection.tsx`, `WhitelistSection.tsx`, `players-notes.ts`, `index.ts`
- `web/src/features/game-server/PlayersPage.test.tsx`, `WhitelistSection.test.tsx`
- `web/src/App.tsx`, `web/src/components/layout/Sidebar.tsx`
- `web/e2e/players-page.spec.ts`, `web/e2e/players-whitelist-game.spec.ts`, `web/e2e/README.md`
