# Story 35.1: The Console Keeps Its Lines

Status: ready-for-dev

<!-- Implements Epic 35 ADR-1 and ADR-2. FR445 and FR446. Branch story/35-1-the-console-keeps-its-lines, from plan/epic-35 at 74cdc734. -->

## Story

As an **administrator**,
I want **the console to keep its lines and show them once**,
so that **a dropped connection does not muddle what I am reading**.

## Acceptance Criteria

1. **Given** more than 2000 lines, **then** the panel keeps the last 2000 of the current source, and the terminal's scrollback is 10,000 rows (FR445; ADR-1 decisions 1 and 5).
2. **Given** a dropped connection to the live console or a log file, **when** it reconnects, **then** no line shows twice and the lines written meanwhile show, as far as the server's history reaches (FR445; ADR-1 decision 4).
3. **Given** a reconnect that sends no history, **then** the lines already shown stay (ADR-1 decision 4).
4. **Given** a redraw, **then** a view at the bottom stays there and any other view stays on the same line; the time to redraw 2000 lines in a browser is recorded in the story (ADR-1 decision 3).
5. **Given** a line with an escape sequence or another control character, **then** it shows as symbols and changes no colour, cursor, title or link; command echoes and manager errors keep their colours (FR446; ADR-2).
6. **Given** Clear, Copy, the font size and changing the source, **then** they work as before.
7. `just check` green; E2E for a reconnect without repeated lines in the CI set.

## Tasks / Subtasks

- [ ] Task 1: The streams miss no line while they send their history + tests (AC: 2)
  - [ ] `routers/console.py`, live console: subscribe before the history is sent; a line that arrives meanwhile waits and follows the history, once and in order.
  - [ ] `routers/console.py` and `services/logs.py`, log files: streaming starts at the position the history was read up to, not at the file's size after sending it.
  - [ ] Tests: a line appended while history is being sent arrives exactly once and in order, on both sockets.
- [ ] Task 2: The kept lines and the function that draws one + tests (AC: 1, 5)
  - [ ] New `web/src/lib/console-lines.ts`: line kinds (game, command, error), reading a message by source, the bounded append (2000), the visible symbols, `drawConsoleLine`, and finding where the old lines continue in a new history.
  - [ ] Tests, including the exact `[CMD]` echo, lines that only contain cyan codes, and C0, DEL and C1 characters.
- [ ] Task 3: The panel draws from the kept lines + tests (AC: 1, 2, 3, 4, 5, 6)
  - [ ] New `web/src/lib/console-screen.ts`: owns the kept lines of the current source and writes them to the terminal; append, clear, change of source, new connection, redraw with the view kept.
  - [ ] `use-log-stream.ts` gains `onOpen`; both hooks ask for 2000 lines.
  - [ ] `TerminalView.tsx`: scrollback 10,000. `ConsolePanel.tsx` uses the screen; `writeToTerminal`, the queue and `formatConsoleMessage` go.
  - [ ] Tests against the real xterm buffer: reconnect with and without history (console and log file), source change while reconnecting, view kept at the bottom and on a line, Clear, terminal made after the lines.
- [ ] Task 4: E2E for a reconnect without repeated lines, in the CI set (AC: 2, 3, 5, 7)
  - [ ] New `web/e2e/console-reconnect.spec.ts`, untagged; `web/e2e/README.md` (the spec and the counts).
- [ ] Task 5: Browser check and the redraw time (AC: 4, 5, 6)
  - [ ] Measure redrawing 2000 lines in a real browser; record the number and the conditions.
  - [ ] Check Clear, Copy, font size and source change in the browser.
- [ ] Task 6: Validate and move to review (AC: 7)
  - [ ] `just check`, full `just test-e2e-ci`, no `act(...)` warnings in the touched test files.
  - [ ] ADR changes, Dev Agent Record, File List; `just sprint set 35-1-the-console-keeps-its-lines review`.

## Dev Notes

### What the code does today

- `ConsolePanel.tsx` writes each message with `writeln` and keeps nothing; a reconnect asks for 100 lines and writes them again under the ones shown.
- Both hooks guard callbacks with a connection generation, so an old socket cannot deliver to the panel. `useConsoleWebSocket` has `onOpen`; `useLogStream` does not.
- `ConsolePanel` is the only user of `TerminalView` and both hooks (`ConsolePage.tsx` renders the panel).

### xterm 6.0.0 facts (read in `web/node_modules/@xterm/xterm/src`)

- `write` only queues; parsing happens in a later task (`common/input/WriteBuffer.ts`). `terminal.reset()` and `clear()` act at once and leave the queue alone, so lines already queued appear **after** the reset. A reset must be written into the stream (`ESC c`, which calls the same reset), and a clear must run in a write callback.
- One `write` call is parsed in one go and its callback runs right after it, before the next paint. So "reset + all lines" in one write, with the scroll in the callback, does not flash.
- A wrapped line's further rows have `isWrapped`, so counting rows without it, from the cursor up, finds a kept line's row whatever the width.
- A `Terminal` that was never opened still parses and scrolls, so unit tests can use the real one in jsdom.

### Design

- **Keep the view on a reconnect.** A replacement is a redraw too (AC4), and lines arrive one per message with no end marker. The kept list is replaced by the first line at once, but the screen is redrawn when the messages pause (100 ms) or after 2 s. The old line at the top of the view is found in the new history by lining up the two lists. If it is no longer there, the view goes to the oldest line.
- **An error frame is not history.** The manager's error answers on a new connection are added to the lines and do not replace them; only a console line does.
- **Echo and errors only on the live console.** Log files have neither, so a log line of that form is drawn as text.
- **Extending the drawing function:** Story 35.2 adds the level and options to `drawConsoleLine`, and calls the screen's `redraw()` when an option changes.

### Rules

- `project-context.md`: tests in the same commit as the code, no suppressions, Prettier on changed files.
- `\p{Cc}` with the `u` flag covers C0, DEL and C1 without control characters in the pattern.
- Release-note types: `fix` for what users notice, worded for users.

### References

- [Source: _bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md#ADR-1, #ADR-2]
- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.1], [Source: _bmad-output/planning-artifacts/prd.md FR445, FR446]
- [Source: web/e2e/README.md], [Source: project-context.md]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6).

### Debug Log References

### Completion Notes List

### File List

## Change Log

- 2026-12-22: Story created.
