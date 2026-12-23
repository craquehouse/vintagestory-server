# Story 35.4: The Console Can Be Searched

Status: in-progress

<!-- Implements Epic 35 ADR-6. FR448, FR451, FR452. Closes VSS-cb33. Branch story/35-4-the-console-can-be-searched, from story/35-3-the-console-shows-the-games-markup-as-styling at 2b60afd0. -->

## Story

As an **administrator**,
I want **to search the console and the log files**,
so that **I find a player or an error without reading everything**.

## Acceptance Criteria

1. **Given** the search bar and a word, **then** every match is highlighted, the active one differently, the count reads "3 of 41", and next and previous go round (FR451; ADR-6 decisions 3 and 4).
2. **Given** no match, or more than 1000, **then** the bar says so (ADR-6 decision 4).
3. **Given** Ctrl+F or Cmd+F, **then** the bar opens only when the focus is inside the panel; Enter, Shift+Enter and Escape work, and Escape clears the highlights and returns the focus (ADR-6 decision 3).
4. **Given** new lines while searching, **then** the count follows and the view does not scroll; **given** another source or a changed display option, **then** the search runs again on what is shown (FR452; ADR-6 decision 5).
5. **Given** a full list, **then** the bar says that only the latest 2000 lines are searched (ADR-6 decision 6).
6. **Given** either theme, **then** the highlights are readable; the bar fits from 320px up.
7. The README's console section, if there is one, gains the view options and search.
8. `just check` green; E2E for searching the live console and a log file in the CI set, with no Content-Security-Policy violation. Closes `VSS-cb33`.

## Tasks / Subtasks

- [x] Task 1: Check `@xterm/addon-search` against the criteria and correct ADR-6 (AC: 1, 2, 4, 5)
  - [x] Run 0.16.0 with xterm 6.0.0 in Chromium; record what it does; change ADR-6 decision 1.
- [x] Task 2: A search over the lines the terminal shows + tests (AC: 1, 2, 4, 5)
  - [x] New `web/src/lib/console-search.ts`: reads the shown lines, finds the matches, keeps the active one, highlights with xterm's decorations.
  - [x] `console-screen.ts` runs it after each write is parsed: new lines (throttled), redraw, reconnect, Clear, another source, resize.
  - [x] Highlight colours in `terminal-themes.ts`, with their contrast in unit tests.
  - [x] Tests on xterm's real buffer: wrapped lines, wide characters, special characters, very long queries, going round, 1000 and 1001 matches, the 2000 lines, the view.
- [x] Task 3: The search bar, the button and the keys + tests (AC: 1, 2, 3, 5)
  - [x] New `web/src/components/ConsoleSearchBar.tsx` and `web/src/hooks/use-console-search.ts`; `ConsolePanel.tsx`; `TerminalView.tsx` (`allowProposedApi`).
  - [x] Tests: focus inside and outside the panel, Enter, Shift+Enter, Escape, focus returned, the announcement, nothing sent to the game.
- [ ] Task 4: The highlights are readable and the bar fits, measured in a browser + tests (AC: 4, 6, 8)
  - [ ] New `web/e2e/console-search.spec.ts`, untagged; `web/e2e/README.md`; the search times.
- [ ] Task 5: The README names the view options and search (AC: 7)
- [ ] Task 6: Validate and move to review (AC: 8)
  - [ ] `just check`; full `just test-e2e-ci`; no `act(...)` warnings.
  - [ ] Dev Agent Record, File List; `just sprint set 35-4-the-console-can-be-searched review`.

## Dev Notes

### The search addon does not fit (Task 1)

`@xterm/addon-search` 0.16.0 with `@xterm/xterm` 6.0.0, in headless Chromium, 100 columns:

| Tried | Result | Against |
|---|---|---|
| Highlights without `allowProposedApi` | Throws; with it they work | - |
| A matching line every 100 ms for 3 s | The count stayed at 2 the whole time, then jumped to 32: its timer starts again on every write | AC4 |
| 900 matching lines, then 2000 others | 900 matches, all older than the kept lines | AC5 |
| A click in the console, then a new line | The active match went from the 6th to the last: its cursor is the terminal's text selection | AC4 |
| The same lines drawn again | The active match went from the 2nd to the last | AC4 |
| 1000 matches, and 2000 | The same result for both, index 0 of 1000 | AC2 |
| `aa` in `aaaa` | "1 of 3", and next goes to "3 of 3": it counts overlapping matches and steps over them | AC1 |
| One line wrapped over 5000 rows | `RangeError: Maximum call stack size exceeded` | AC4 |

Reading its source also shows that it replaces a text selection the reader made as soon as a new line arrives, that an active match is drawn in the selection's colours, and that the way to search without scrolling is not in its public types.

### Design

- **The terminal's buffer is searched,** so what is found is what is shown. `ConsoleScreen` knows which kept line each terminal line is: they are in the same order, counted from the end.
- **Only after parsing.** xterm queues what is written, so the search runs in a write callback with the lines as they were at that place in the queue.
- **The active match is a kept line and the number of the match in it.** That survives new lines, redraws, a new width and, through `findLineAfterReplacement`, a reconnect.
- **New lines:** searched at most four times a second. The search never scrolls; only typing, "Match case", next and previous do. Going to a match also stops the view from following the output, as scrolling up does.
- **Highlights only near the view.** xterm looks at every decoration on each draw. All matches are found, and the ones within a page of the view get a decoration, so with more than 1000 the ones on the screen are still highlighted.

### Rules

- `project-context.md`: tests in the same commit as the code, no suppressions, Prettier on changed files.
- 35.3's notes: a link's address is found percent-encoded, `&lt;` as `<`, and tags only in raw text.

### References

- [Source: _bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md#ADR-6], and ADR-1 to ADR-4
- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.4], [Source: _bmad-output/planning-artifacts/prd.md FR448, FR451, FR452]
- [Source: _bmad-output/implementation-artifacts/35-1-the-console-keeps-its-lines.md], 35-2, 35-3 ("For 35.4")

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6).

### Debug Log References

### Completion Notes List

### File List

## Change Log

- 2026-12-22: Story created.
