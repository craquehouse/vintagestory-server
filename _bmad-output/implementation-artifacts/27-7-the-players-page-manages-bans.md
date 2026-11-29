# Story 27.7: The Players Page Manages Bans

Status: review

<!-- Implements FR381, FR382 (bans part), Epic 27 ADR-9 decision 3. Bead: VSS-msrt.5 (UI-107), closes with this story after merge. Branch story/27-7-the-players-page-manages-bans from story/27-6; the PR targets main after 27.6 merges. Web only. -->

## Story

As an **administrator**,
I want **the bans on the Players page**,
so that **I can ban and unban players from the web UI**.

## Acceptance Criteria

1. **Given** the Players page, **then** a Bans section lists each ban's name, until date or "Permanent", and reason *(FR381; ADR-9)*
2. **Given** "Ban", **then** a dialog takes the name (same picker as 27.6), a reason and days (empty for permanent), and confirms, saying an online player is disconnected.
3. **Given** "Unban", **then** it asks for confirmation naming the player.
4. **Given** the game is stopped or Monitor, **then** as in 27.6 *(FR382)*
5. **(Quality gates.)** `just check` green; the E2E test covers a ban and an unban.

## Tasks / Subtasks

- [x] Task 1: `banPlayer`, `unbanPlayer`, `useBanPlayer`, `useUnbanPlayer` (the change hook takes any argument)
- [x] Task 2: `BansSection`: the list (end in the viewer's locale or "Permanent", reason, "Expired"), the ban dialog (name with a `datalist` of players not banned, reason up to 200 characters, days 1 to 3650 checked before sending, the API's error kept in the dialog), unban with `ConfirmDialog`, the stopped note, no controls for Monitor; on the Players page after the whitelist
- [x] Task 3: Unit tests; the CI E2E spec and the `@game-server` spec extended (a ban with the longest reason and duration, then an unban)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-11-29): exit 0; API 4576 passed, web 4034 passed; Pyright 0/0; lints green.

### Implementation decisions

- The dialog is the confirmation (ADR-9 decision 3): its text says a banned player who is online is disconnected, and the button names the player and the length ("Ban Griefer for 7 days", "Ban Griefer permanently").
- Days are checked in the dialog (a whole number from 1 to 3650) so a bad value never reaches the API; the API checks again.
- The reason is sent only when not empty; the API then sends "No reason given" (the game requires one).
- The picker offers known players who are not banned (a whitelisted player can be banned).

### Completion Notes List

- Throwaway container (image from this branch, 1.22.7, 2026-11-29; removed with its image): the CI spec passed with the game stopped; the `@game-server` ban test passed with the game running, banning for 3650 days with a 200-character reason and unbanning. This also covers Story 27.4's review L2: the game echoes the longest command whole and its reply is matched. The container log held no player name or reason.

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only worktree, 2026-11-29): **approve**, two mediums. What was done:

- **M1** A number field hands back an empty value for text it cannot parse, so "3o" became a permanent ban. Fixed: Days is a text field (numeric keyboard) taking digits only; anything else is refused before sending; tests for `3o`, `1e3`, `thirty`, `-1`.
- **M2** The days message and the API error were not tied to their fields. Fixed: `aria-describedby` on Days and on the name field, `aria-invalid` on the name after an API error.
- **L1** The disabled button could read "permanently" for an invalid value. Fixed: it says "permanently" only for an empty field.
- **L2** The API error cleared only on a name edit. Fixed: any field edit clears it.
- **L3** The `@game-server` test read the bans without checking the answer. Fixed: it expects a 200 first.
- **L4** 15 s for a ban that can take 13 s. Raised to 30 s.
- **L5** The pending-close guard and the field reset were untested. Added.
- Also, as in Story 27.6's review: a failed unban shows next to the list instead of only in a toast, the change hooks skip the global toast, and a failed poll keeps the last list.

### File List

- `web/src/api/players.ts`, `web/src/hooks/use-players.ts`
- `web/src/features/game-server/BansSection.tsx` (new), `BansSection.test.tsx` (new), `PlayersPage.tsx`, `PlayersPage.test.tsx`
- `web/e2e/players-page.spec.ts`, `web/e2e/players-whitelist-game.spec.ts`, `web/e2e/README.md`
