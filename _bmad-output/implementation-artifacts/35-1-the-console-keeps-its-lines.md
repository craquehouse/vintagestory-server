# Story 35.1: The Console Keeps Its Lines

Status: done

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

- [x] Task 1: The streams miss no line while they send their history + tests (AC: 2)
  - [x] `routers/console.py`, live console: subscribe before the history is sent; a line that arrives meanwhile waits and follows the history, once and in order.
  - [x] `routers/console.py` and `services/logs.py`, log files: streaming starts at the position the history was read up to, not at the file's size after sending it.
  - [x] Tests: a line appended while history is being sent arrives exactly once and in order, on both sockets.
- [x] Task 2: The kept lines and the function that draws one + tests (AC: 1, 5)
  - [x] New `web/src/lib/console-lines.ts`: line kinds (game, command, error), reading a message by source, the bounded append (2000), the visible symbols, `drawConsoleLine`, and finding where the old lines continue in a new history.
  - [x] Tests, including the exact `[CMD]` echo, lines that only contain cyan codes, and C0, DEL and C1 characters.
- [x] Task 3: The panel draws from the kept lines + tests (AC: 1, 2, 3, 4, 5, 6)
  - [x] New `web/src/lib/console-screen.ts`: owns the kept lines of the current source and writes them to the terminal; append, clear, change of source, new connection, redraw with the view kept.
  - [x] `use-log-stream.ts` gains `onOpen`; both hooks ask for 2000 lines.
  - [x] `TerminalView.tsx`: scrollback 10,000. `ConsolePanel.tsx` uses the screen; `writeToTerminal`, the queue and `formatConsoleMessage` go.
  - [x] Tests against the real xterm buffer: reconnect with and without history (console and log file), source change while reconnecting, view kept at the bottom and on a line, Clear, terminal made after the lines.
- [x] Task 4: E2E for a reconnect without repeated lines, in the CI set (AC: 2, 3, 5, 7)
  - [x] New `web/e2e/console-reconnect.spec.ts`, untagged; `web/e2e/README.md` (the spec and the counts).
- [x] Task 5: Browser check and the redraw time (AC: 4, 5, 6)
  - [x] Measure redrawing 2000 lines in a real browser; record the number and the conditions.
  - [x] Check Clear, Copy, font size and source change in the browser.
- [x] Task 6: Validate and move to review (AC: 7)
  - [x] `just check`, full `just test-e2e-ci`, no `act(...)` warnings in the touched test files.
  - [x] ADR changes, Dev Agent Record, File List; `just sprint set 35-1-the-console-keeps-its-lines review`.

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

**`just check`:** the first run (2026-12-22, 10:55 PM ET) failed one of its checks: `test-docker-context.sh: 12/13 passed`, "the Dockerfile installs the bun version .mise.toml pins". That failure was on the base already (`54383def` raised bun in `.mise.toml` only). Merged the existing fix `18bf375f` (`build/image-bun-1.5.0`), as Story 35.5 did. Afterwards the recipes of `just check` were run side by side (`just lint`, `typecheck`, `test-api`, `test-web`, `test-scripts`): each exit 0; web 5441 tests in 211 files, every script test file passed.

**Full `just test-e2e-ci`:** the first run had 1 failed and 442 passed in the untagged set. The new log file test removed its file while `content-security-policy.spec.ts` was streaming it (that spec opens the first log it finds). The file now stays until the container is removed. The second run, on the image built after the bun merge: exit 0; untagged 443 passed, `@worlds` 9, API E2E 4, `@moddb` 28.

**Tests seen to fail first:** the two API tests for lines written while the history is sent fail on the old router; the live console E2E test fails on the old panel. The third API test (a line written just before the history is read) and the scrolled view E2E test pass on the old code too; they guard against repeats and against losing the reader's place.

**act(...) warnings:** none in the touched test files.

### Redraw time (AC4)

Chromium 159.0.8154.6, headless, on an Apple M4 Pro with other work running (load average about 8); the real `ConsoleScreen` and xterm 6.0.0, bundled and minified; 2000 lines of about 75 to 155 characters, font size 14, 30 redraws for each case.

| Terminal | Rows for 2000 lines | Parsed, median (max) | Next frame done, median (max) |
|---|---|---|---|
| 138 x 43 (1200 px), view at the bottom | 2501 | 8.8 ms (18.4) | 16.6 ms (23.5) |
| 138 x 43 (1200 px), view in the middle | 2501 | 8.6 ms (10.0) | 16.7 ms (17.7) |
| 42 x 43 (390 px), view at the bottom | 6501 | 17.7 ms (25.2) | 32.8 ms (33.5) |
| 42 x 43 (390 px), view in the middle | 6501 | 17.1 ms (23.6) | 32.5 ms (33.7) |

The view was on the same row after the 30 redraws in every case.

### Completion Notes List

- **AC1:** `keepLine` keeps the last 2000 lines; `TerminalView` sets a scrollback of 10,000 rows. While lines stream in, the terminal itself can show more than 2000 lines; a redraw drops the ones that are no longer kept.
- **AC2, AC3:** the first console line of a new connection replaces the list; a connection that sends nothing changes nothing. Unit tests with the real hooks and xterm's real buffer cover the live console, a log file and a source change while reconnecting. The API fix closes the gap between history and stream.
- **AC4:** `ConsoleScreen.redraw()` writes everything in one write and restores the view by line, wrapped rows included. A reconnect uses it, so a reader who scrolled up keeps their place.
- **AC5:** `drawConsoleLine` makes every escape code. The echo is recognised only as the whole line in its cyan codes, and only on the live console. A game line of exactly that form cannot be told from an echo, because the API marks echoes in no other way.
- **AC6:** checked in Chromium on the dev server: Clear, Copy, font size, source change and back, a command's error in red. Clear now also removes lines xterm had not parsed yet, and so does a source change.
- **AC7:** `web/e2e/console-reconnect.spec.ts`, three untagged tests. The live console tests answer the WebSocket in the test, because the CI stack has no running game.
- **Choices:** the replacement is drawn after a pause of 100 ms, at most 2 s; an error frame does not count as the first line; `formatConsoleMessage` and the 500-line queue are gone. The README's `VS_CONSOLE_HISTORY_LINES` row says that the web asks for 2000.
- **ADR changes:** ADR-1 decision 4 (error frames, when the redraw happens, the view), new decisions 7 (the API leaves no gap) and 8 (a reset goes through the stream).
- **For later stories:** 35.2 adds the level and options to `drawConsoleLine` and calls `redraw()`; 35.4's search should allow for the terminal holding lines older than the kept ones.

### File List

- `api/src/vintagestory_api/routers/console.py`, `api/src/vintagestory_api/services/logs.py` (modified: no gap between history and stream)
- `api/tests/console/test_websocket.py`, `api/tests/console/test_logs_streaming.py`, `api/tests/console/test_logs_endpoint.py` (modified)
- `web/src/lib/console-lines.ts`, `web/src/lib/console-lines.test.ts` (new)
- `web/src/lib/console-screen.ts`, `web/src/lib/console-screen.test.ts` (new)
- `web/src/components/ConsolePanel.tsx`, `web/src/components/ConsolePanel.test.tsx` (modified)
- `web/src/components/ConsolePanel.reconnect.test.tsx` (new)
- `web/src/components/terminal/TerminalView.tsx`, `web/src/components/terminal/TerminalView.test.tsx` (modified: scrollback)
- `web/src/hooks/use-console-websocket.ts`, `web/src/hooks/use-console-websocket.test.ts` (modified: 2000 lines)
- `web/src/hooks/use-log-stream.ts`, `web/src/hooks/use-log-stream.test.ts` (modified: 2000 lines, `onOpen`)
- `web/e2e/console-reconnect.spec.ts` (new), `web/e2e/README.md` (modified)
- `scripts/tests/test-e2e-ci.sh` (modified: the spec names the container)
- `README.md` (modified: `VS_CONSOLE_HISTORY_LINES`)
- `Dockerfile` (modified by the merge of `18bf375f`: bun 1.5.0)
- `_bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md` (modified: ADR-1)
- `_bmad-output/implementation-artifacts/35-1-the-console-keeps-its-lines.md` (new: this story)

## Change Log

- 2026-12-22: Story created.
- 2026-12-22: Implemented; moved to review.
- 2026-12-22: Reviewed three times, findings fixed; done.

## Review

Independent reviews by Gemini Helium (medium), 2026-12-22. The coordinator fixed the findings.

1. **`74cdc734..35514da2`: PASS,** two medium and four low findings.
   - Medium, fixed: one differing line (such as "Log file rotated") sent a scrolled reader to the oldest line after a reconnect. The lists are now lined up where the most lines agree.
   - Medium, fixed: a log line read while it was being written arrived as two lines. The fault is older than this story and was handled here because the story changes the same code. Half a line now waits until it is complete, or until the file has not grown for one poll (1 s).
   - Low, fixed: `list.pop(0)` became a `deque`; a view inside a wrapped line that is no longer kept goes to the first row of the oldest line.
   - Low, left: the lines that wait while a client receives its history have no limit; they collect only during that time.
   - Low, left: if a log file rotates between finding its end and reading it, some lines can show twice. None is lost.
   - Low, left: the scrolled view E2E test waits a fixed 500 ms, so it could pass before the redraw. Unit tests with xterm's real buffer cover the behaviour.
2. **`35514da2..894a232f`: CHANGES REQUIRED,** one medium and two low findings in those fixes, all fixed: a client's message no longer counts as a poll, two outputs that share a line by chance are not lined up on it, and a line that is gone gives the first row of the oldest line.
3. **`894a232f..e77a2fa3`: PASS.** Taken from its suggestions: of two places with as many agreeing lines, the one where fewer differ. Left: a client that sends a message more than once a second would hold back a last line that has no newline; the web never sends on this socket.

**Checks at `e77a2fa3`,** the parts of `just check` run separately: lint, typecheck, `test-scripts` exit 0; API 6917 passed; web 5447 passed.

Files changed by the review: `api/src/vintagestory_api/routers/console.py`, `api/src/vintagestory_api/services/logs.py`, `api/tests/console/test_logs_streaming.py`, `api/tests/test_logs_service.py`, `web/src/lib/console-lines.ts`, `web/src/lib/console-screen.ts` and their tests.
