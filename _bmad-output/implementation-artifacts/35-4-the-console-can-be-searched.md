# Story 35.4: The Console Can Be Searched

Status: done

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
- [x] Task 4: The highlights are readable and the bar fits, measured in a browser + tests (AC: 4, 6, 8)
  - [x] New `web/e2e/console-search.spec.ts`, untagged; `web/e2e/README.md`; the search times.
- [x] Task 5: The README names the view options and search (AC: 7)
- [x] Task 6: Validate and move to review (AC: 8)
  - [x] `just check`; full `just test-e2e-ci`; no `act(...)` warnings.
  - [x] Dev Agent Record, File List; `just sprint set 35-4-the-console-can-be-searched review`.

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

**`just check`,** its recipes run separately (2026-12-23, about midnight ET), each exit 0: `just lint`, `just typecheck`, `just test-scripts`, `just test-api` in four parts (6917 tests), and `just test-web` on its own (5682 tests in 215 files, no `act(...)` warning).

**Full `just test-e2e-ci`:** exit 0; untagged 459 passed, `@worlds` 9, API E2E 4, `@moddb` 28; nothing skipped or repeated.

**Built output:** xterm and the search are in the lazy `ConsolePage` chunk, not in the entry.

### Contrast as drawn (AC6)

Read in Chromium by `web/e2e/console-search.spec.ts`, with each match in turn as the active one: over error, warning, debug, chat and event lines, a command echo, a link and markup in both themes' background colours.

| | Light theme | Dark theme |
|---|---|---|
| A match's text | `#11111b` on `#b0810a` 5.35 | `#ffffff` on `#806316` 5.65 |
| The active match's text | `#ffffff` on `#431a85` 12.17 | `#11111b` on `#ffd9b8` 14.17 |
| A match against the console's background | 3.10 | 3.10 |
| The active match against the others | 3.47 | 4.27 |
| Selected text, a match in it included | `#4c4f69` on `#ccd0da` 5.17 | `#cdd6f4` on `#585b70` 4.62 |

The active match also has an outline, which stays when it is selected.

### Search time

2000 lines with markup and level colours on, 43 rows, 30 searches each, median (max) in ms; Chromium 159.0.8154.6, headless, on an Apple M4 Pro. "Streaming" is 100 lines a second while a key is pressed ten times a second; its last column is from the key to the result.

| Lines | Columns | Matches | One search | Streaming: one search | Key to result |
|---|---|---|---|---|---|
| 98 characters | 138 | 22000 / 4000 / 0 | 7.0 (12.2) / 2.5 (5.7) / 3.1 (8.4) | 3.2 (5.9) | 8.6 (11.1) |
| 294 characters | 138 | 64000 / 18000 / 0 | 11.5 (17.8) / 7.2 (12.3) / 5.7 (6.3) | 8.0 (11.1) | 12.7 (15.7) |
| 98 characters | 42 | 22000 / 4000 / 0 | 3.2 (6.4) / 2.4 (2.8) / 3.8 (5.7) | 3.4 (5.8) | 8.4 (10.6) |
| 182 characters | 42 | 40000 / 10000 / 0 | 5.8 (14.7) / 4.2 (5.1) / 4.5 (5.5) | 4.9 (10.6) | 10.2 (13.2) |

The page kept drawing about every 16.6 ms while streaming, 23.0 ms at most.

### Completion Notes List

- **AC1, AC2:** unit tests on xterm's real buffer, the panel with its real hooks, and the browser. Matches do not overlap, so every counted match is one that next reaches.
- **AC3:** tested in the panel and in the browser, with the focus in the terminal, the command input, a toolbar button and outside. The panel handles the keys before xterm, which takes Ctrl+F for itself. No key reached the game's command input or its socket.
- **AC4:** the active match stays through new lines, a click, a selection, a new width, a changed option and a reconnect. A text selection stays too.
- **AC5:** the search covers exactly the kept lines, also when older ones are still on the screen; those have no highlight. When 2000 long lines need more than 10,000 rows, the note says how many are left ("Only the latest 1432 lines are searched").
- **AC6:** above. At 320 x 700 the console still shows eight rows under the bar and its note.
- **AC7:** the README has no console section, only a line under Features, which now names both.
- **AC8:** `console-search.spec.ts`, 8 untagged tests against the enforced policy; each fails on a violation. The log file is a real one, read through the API.
- **ADR-6 changed:** decision 1 (our own search, no addon and no new dependency), with additions to 5 and 6.
- **Choices:**
  - A new query starts at the first match in the view or below it, or else at the nearest above.
  - Going to a match stops the view from following the output, by one row if the match is in the last page. "Jump to bottom" follows again.
  - The search text is kept when the bar closes, and selected when it opens again. "Match case" is not a stored preference.
  - Escape closes the bar from anywhere in the panel. If the focus was not in the bar, it stays where it is.
  - The count is announced half a second after the reader's last action, and at most every ten seconds while only new lines change it.
  - When a log file is opened with the bar open, the search waits until its history has arrived, as the redraw after a reconnect does.
  - The bar's buttons are 36 px on phones instead of 44 px, so that the console keeps room for its lines.
- **Limits:** with more than 1000 matches next and previous still go through all of them, and the ones on the screen are highlighted. A tab in a line is found as spaces, as it is shown. "İ" is not folded to "i".

### File List

- `web/src/lib/console-search.ts`, `web/src/lib/console-search.test.ts` (new: the search)
- `web/src/lib/console-screen.ts` (modified: runs it when the lines are parsed)
- `web/src/lib/terminal-themes.ts`, `web/src/lib/terminal-themes.test.ts` (modified: the highlights' colours)
- `web/src/hooks/use-console-search.ts` (new: open, close, keys, focus)
- `web/src/components/ConsoleSearchBar.tsx`, `web/src/components/ConsoleSearchBar.test.tsx` (new: the bar)
- `web/src/components/ConsolePanel.tsx`, `web/src/components/ConsolePanel.reconnect.test.tsx` (modified)
- `web/src/components/terminal/TerminalView.tsx`, `web/src/components/terminal/TerminalView.test.tsx` (modified: `allowProposedApi`)
- `web/e2e/console-search.spec.ts` (new), `web/e2e/README.md`, `scripts/tests/test-e2e-ci.sh` (modified)
- `README.md` (modified)
- `_bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md` (modified: the facts, ADR-6)
- `_bmad-output/implementation-artifacts/35-4-the-console-can-be-searched.md` (new: this story)

## Review

Independent review (Gemini Helium, medium, 2026-12-23) of `3bf481d4..7e5f9590`: PASS, two low findings. It read the source of `@xterm/addon-search` 0.16.0 and found the decision for our own search justified.

- Low, fixed: when the bar opened with a kept search text, a screen reader heard the count only after ten seconds. Opening the bar now counts as an action of the reader.
- Low, left: when xterm drops the first rows of the oldest wrapped line, the rest of that line can miss its highlight until the next search, at most 250 ms later. The text of the dropped rows is gone, so the places of its matches are only known after that search.
- Not taken: the bar's buttons stay 36 px on phones. No rule or test asks for 44 px everywhere, and the console keeps more rows.

Checks: API 6917 passed and `test-scripts` exit 0 at `7e5f9590`; after the fix, which changes only the web, web 5683 passed, lint and typecheck exit 0.

## Change Log

- 2026-12-22: Story created.
- 2026-12-23: Implemented; moved to review.
- 2026-12-23: Reviewed; done.
