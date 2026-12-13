# Story 30.3: The Players Page Shows Players, History and Notes

Status: done

<!-- Implements FR396 to FR398 and the web part of FR395, Epic 30 ADR-5. Beads: VSS-5ood (API-107) and VSS-l8q6 (API-111); both close with this story after merge. Branch t3/player-history-notes-ui, started from main with the open PRs #285 (30.2) and #286 (30.1) merged in; main was merged again after both landed. The PR targets main. Web only. -->

## Story

As an **administrator**,
I want **history and notes on the Players page**,
so that **I see everything about a player in one place**.

## Acceptance Criteria

1. **Given** players who have joined, **then** the Players section lists them with last seen, time played and marks, sortable, with recent sessions on opening a row *(FR396; ADR-5)*
2. **Given** an Admin, **then** notes show, are edited and can be searched in all three lists *(FR397)*
3. **Given** a player with a note who is in no list of the game, **then** the Players section lists them.
4. **Given** the ban dialog, **then** it takes a private note as in ADR-5 decision 6, including when the ban succeeds and the note does not *(FR398)*
5. **Given** Monitor, **then** history shows, no note or note control shows, and no note request is sent.
6. **Given** a note holding HTML or Markdown, **then** it shows as the plain text typed.
7. **(Quality gates.)** `just check` green; E2E for a note and the Players section in the CI set.

## Tasks / Subtasks

- [x] Task 1: Shared pieces: `ColumnSortControl` (out of the file manager's control), `useLeaveWarning` (out of the config editor), `Textarea`; the API functions, types and hooks for history and notes
- [x] Task 2: The Players section: rows joined by UID, order, filter, opened row; unit tests (AC 1, 3, 5)
- [x] Task 3: Notes in the three lists and the shared dialog; unit tests, `key-roles.test.tsx` per role (AC 2, 3, 5, 6)
- [x] Task 4: The ban dialog's private note, moved to `BanDialog.tsx`; unit tests (AC 4)
- [x] Task 5: `e2e/player-records.spec.ts` (five untagged tests), READMEs, the maintainer's answers in the proposal's section 5; `just check` (AC 7)

## Dev Agent Record

### Agent Model Used

Claude Opus 5.5 (claude-opus-5-5).

### Debug Log References

- `just check` (2026-12-13): exit 0; API 4821 passed, web 4599 passed, all script tests passed. `just build-web`: exit 0. Run after merging `main` at `d925833f`, which holds 30.1 and 30.2.
- `just test-e2e-ci`, whole set, on an image of this branch after that merge: 268 of 271 untagged tests (all five new ones) and 27 of 27 `@moddb` tests passed. The three failures are in `layout-widths.spec.ts` (the mods table at 1024px, the settings tabs at 320px twice). They fail the same way on an image of plain `main` (`b5a5de60`) on this Mac, so this story did not cause them; whether CI passes them decides.
- Breaking each of these by hand fails a test: notes requested for every role, counting with `.length`, hiding the page on a failed status poll, replacing an unseen note unasked, guessing the UID from the name, banning again on a retry, and a note without word breaking.

### Implementation decisions

- **Only the page reads the notes** and hands them to the lists, enabled for a key known to be Admin. Without them a list has nothing to show, so Monitor, a loading role and a failed read all show no note and no control. With a failed first read nothing can be edited, since that could replace a note nobody saw.
- **History and notes have their own query key**, not one under `players`: a ban or whitelist change waits until what it invalidates is read again, and should not wait for these.
- **Last seen order.** Online first, then recorded times, then players with only the game's date, then unknown. The game's date has no zone, so it is never compared with a recorded time: whoever has only that date was here before recording began. Among them the order of `GET /players` (newest first) is used. A player without a value is last in either direction.
- **Choosing a sort column starts with its useful direction** (newest, most, A to Z). The file manager and the installed mods keep the direction instead.
- **A failed read is not "not recorded yet".** The total then says "not available".
- **A failed status poll no longer replaces the page with an error** when there was an earlier answer; it would have closed a dialog with an unsaved note.
- **Unsaved text.** Escape, the close button, a click outside and Cancel ask first; a reload or closed tab gets the browser's prompt; after going back in the browser, the text is there again when the dialog opens. It is kept in memory only, as the config editor's drafts. If the note changed elsewhere meanwhile, the dialog shows the new one and says that saving replaces it.
- **Ban dialog.** The name only decides which note is shown; the ban's answer decides where it is saved. "Try the note again" never bans: with no UID in the answer it reads the bans again and takes the one ban of that name.
- **A note is not replaced unseen.** If the ban answers with a player who has another note than the one shown, the dialog shows it and asks. The ADR does not cover this case.
- **Focus.** Radix returns the focus to a trigger only, and these dialogs have none, so they return it themselves: to the button, or to the page's heading when the row is gone. While a request runs, the button is `aria-disabled`, not `disabled`, so it keeps the focus.

### Against the plan

No ADR was changed and nothing was left out. Limits:

- **A player without a UID cannot have a note** (the API keys notes by UID). The opened row says so.
- **Two people editing one note:** the last save wins; the API has no version check. The warning above appears only after the next read, at most 15 seconds later.
- **Confirming a removal or an unban** still leaves the focus nowhere afterwards, as before this story.

Not checked against a real game server: the E2E tests stub the joined players, the history and the ban's answer. The notes go through the real API.

### Completion Notes List

### Review

Delegated review (opencode `zai-coding-plan/glm-5.3-flash`, variant high, read-only, 2026-12-13): **approved**, with two low findings in the ban dialog, both fixed with a test.

- **L-1** Clearing a loaded note, when the game then bans another player with that name, closed the dialog without saying that the note stays. A message says so now.
- **L-2** A note kept from an earlier visit was saved although the notes could not be read, so it could replace one unseen. It is not saved now; once the notes can be read, an existing one is shown first.

### File List

- `web/src/features/game-server/PlayersSection.tsx`, `player-rows.ts`, `PlayerNoteDialog.tsx`, `PrivateNoteParts.tsx`, `private-notes.ts`, `BanDialog.tsx` (new)
- `web/src/features/game-server/PlayersPage.tsx`, `WhitelistSection.tsx`, `BansSection.tsx`
- `web/src/features/game-server/PlayersSection.test.tsx`, `player-rows.test.ts`, `PlayerNoteDialog.test.tsx`, `private-notes.test.ts`, `BanDialog.test.tsx` (new), `web/src/test/players-page.tsx` (new), `web/src/features/key-roles.test.tsx`
- `web/src/api/players.ts`, `query-keys.ts`, `types.ts`, `web/src/hooks/use-players.ts`, `use-leave-warning.ts` (new)
- `web/src/components/ColumnSortControl.tsx` (new), `FileSortControl.tsx`, `ui/textarea.tsx` (new)
- `web/src/features/settings/ConfigFileEditor.tsx`, `ConfirmDialog.tsx`
- `web/e2e/player-records.spec.ts` (new), `web/e2e/README.md`, `README.md`
- `_bmad-output/planning-artifacts/sprint-change-proposal-2026-12-13-epic-30.md`
