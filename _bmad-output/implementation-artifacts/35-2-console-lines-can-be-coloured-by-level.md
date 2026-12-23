# Story 35.2: Console Lines Can Be Coloured by Level

Status: done

<!-- Implements Epic 35 ADR-3. FR447 and FR448. Closes VSS-uk32. Branch story/35-2-console-lines-can-be-coloured-by-level, from story/35-1-the-console-keeps-its-lines at e77a2fa3. -->

## Story

As an **administrator**,
I want **warnings and errors to stand out by colour**,
so that **I spot trouble while scrolling**.

## Acceptance Criteria

1. **Given** the toolbar's "View" menu or the UI preferences, **then** "Colour lines by level" turns the colours on and off for the lines already shown and new ones; it is off by default and kept in the preferences (FR447; ADR-3 decision 1).
2. **Given** stdout lines (`[Server Warning]`) and log file lines (`[Warning]`, with or without milliseconds), **then** each gets its level's colour; a line without a stamp takes the level before it; the story lists the game's level names and where they were checked (FR447; ADR-3 decisions 2 to 4).
3. **Given** a chat line that holds `[Error]`, **then** it has the chat colour (ADR-3 decision 2).
4. **Given** either theme, **then** every level's colour meets 4.5:1 against the console's background (FR448; ADR-3 decision 5).
5. **Given** a preferences cookie from before this story, or a wrong-typed value, **then** the default applies.
6. `just check` green. Closes `VSS-uk32`.

## Tasks / Subtasks

- [x] Task 1: A line knows its level and can be drawn in its colour + tests (AC: 2, 3)
  - [x] `console-lines.ts`: `level` on a line, read from the stamp only; without a stamp, the level before it. Drawing options with `levelColors`; the level's colour is made in `drawConsoleLine`.
  - [x] `console-screen.ts`: remembers the last level itself, so that dropping lines, Clear, an echo or an error does not lose it; a new connection and a new source start without one. `setOptions` redraws when an option changed.
  - [x] ADR-3: the real level names and their colours.
- [x] Task 2: The preference + tests (AC: 1, 5)
  - [x] `PreferencesContext.tsx`: `consoleLevelColors`, false by default, validated on load, with a setter.
- [x] Task 3: The View menu and the settings page + tests (AC: 1, 2, 3)
  - [x] New `ConsoleViewMenu.tsx` in the console toolbar: a checkbox item for each view option; the menu stays open after a choice.
  - [x] `ConsolePanel.tsx` gives the option to the screen. `UIPreferencesPanel.tsx`: a switch in the "Console" group.
  - [x] Tests on xterm's real buffer: lines already shown, new lines, a log file.
- [x] Task 4: Console text is readable in both themes + tests (AC: 4)
  - [x] `TerminalView.tsx`: `minimumContrastRatio: 4.5`.
  - [x] New `web/e2e/console-level-colours.spec.ts`, untagged: the contrast that is really drawn for every level in both themes, the menu at 320 px and by keyboard. `web/e2e/README.md`.
- [x] Task 5: Validate and move to review (AC: 6)
  - [x] `just check`; console, settings and Content-Security-Policy E2E specs; redraw time of 2000 coloured lines; no `act(...)` warnings in the touched test files.
  - [x] Dev Agent Record, File List; `just sprint set 35-2-console-lines-can-be-coloured-by-level review`.

## Dev Notes

### The game's levels (checked for AC2)

Checked on 2026-12-22 against version 1.22.8, in four places that agree:

1. `EnumLogType` in the game's published API source: `github.com/anegostudios/vsapi`, `Common/EnumLogType.cs`.
2. `EnumLogType` in the metadata of `VintagestoryAPI.dll` from the official `vs_server_linux-x64_1.22.8.tar.gz` (MD5 `d5260827a211597dfba708a09e485348`, as the version API lists it).
3. The line formats in `VintagestoryLib.dll`: `{0:d.M.yyyy HH:mm:ss} [{1}] {2}`, and `d.M.yyyy HH:mm:ss.fff` for VerboseDebug.
4. A running 1.22.8 server with a throwaway mod that logged one line at every level.

| Level | stdout | Log file | Colour |
|---|---|---|---|
| Error, Fatal | `[Server Error]`, `[Server Fatal]` | `server-main.log` | red |
| Warning | `[Server Warning]` | `server-main.log` | yellow |
| Event | `[Server Event]` | `server-main.log` | green |
| StoryEvent | not on stdout | `server-main.log`, written as `[Event]` | green |
| Chat | `[Server Chat]` | `server-chat.log` | magenta |
| Debug | `[Server Debug]` | `server-debug.log` | muted |
| VerboseDebug | not on stdout | `server-debug.log`, with milliseconds | muted |
| Notification | `[Server Notification]` | `server-main.log` | default |
| Worldgen | `[Server Worldgen]` | `server-worldgen.log` | default |
| Build, Audit | not on stdout | `server-build.log`, `server-audit.log` | default |

A message with line breaks, such as an exception, is one stamped line and then lines without a stamp:

```
23.12.2026 04:10:35 [Server Error] Exception: boom
   at Levels.StartServerSide(ICoreServerAPI api)
```

### Design

- **The level is stored on the line** when it is received. The line before may be gone when it is drawn again, and drawing stays a function of the line and the options, with no walk through the list.
- **Echoes and manager errors carry the level through** but are drawn in their own colours, so a stack trace interrupted by an echo keeps its colour.
- **Palette colours, not fixed ones:** the escape codes name a palette entry, so a theme change needs no redraw.
- **Muted is `brightBlack` (code 90), not the dim style (code 2).** xterm asks dim text for only half of `minimumContrastRatio` (`DomRendererRowFactory.ts`, `_applyMinimumContrast`).
- **The dark theme's `brightBlack` is below 4.5:1,** and nothing used it so far. `minimumContrastRatio` lightens it as it is drawn, so AC4 has to be checked on the drawn text.
- **Order of effects:** `TerminalView`'s effect attaches the terminal before the panel's own effects run, so the screen gets the stored option when it is created. Otherwise it would draw everything twice.
- **For 35.3:** add `markup` to `ConsoleDrawOptions` and an item to the View menu. **For 35.4:** `setOptions` is where the shown text changes.

### Rules

- `project-context.md`: tests in the same commit as the code, no suppressions, Prettier on changed files.
- Story 35.6 also edits `loadPreferences` on another branch: keep that change small.

### References

- [Source: _bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md#ADR-3]
- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.2], [Source: _bmad-output/planning-artifacts/prd.md FR447, FR448]
- [Source: _bmad-output/implementation-artifacts/35-1-the-console-keeps-its-lines.md#Design]

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6).

### Debug Log References

**`just check`,** its recipes run separately (2026-12-22, 11:20 PM ET), each exit 0: `just lint`, `just typecheck`, `just test-scripts`, `just test-api` in three parts (1628 + 2703 + 2586 = 6917 tests), and `just test-web` on its own (5502 tests in 211 files). No `act(...)` warning in the whole web run.

**E2E** (`just test-e2e-ci` with the console, settings, Content-Security-Policy and width specs): exit 0, 349 passed in the untagged set, API E2E 4 passed. The full set was not run here; the coordinator runs it on the joined tree.

**The parser on real output:** the stdout and the six log files of the 1.22.8 server gave the same count per level as the stamps in them; the 36 lines without a stamp took the level of the line before.

### Contrast as drawn (AC4)

Read in Chromium from the text and the background behind it, by `web/e2e/console-level-colours.spec.ts`:

| Colour | Light theme (on `#eff1f5`) | Dark theme (on `#181825`) |
|---|---|---|
| default | `#4c4f69` 7.06 | `#cdd6f4` 12.14 |
| error, fatal | `#d20f39` 4.80 | `#f38ba8` 7.58 |
| warning | `#8f5c08` 5.02 | `#f9e2af` 13.81 |
| event | `#2f7d20` 4.56 | `#a6e3a1` 11.81 |
| chat | `#8839ef` 4.79 | `#cba6f7` 8.64 |
| debug | `#696c82` 4.57 | `#868998` 5.05 (the palette's `#585b70` is 2.63) |
| command echo | `#02709e` 4.87 | `#89dceb` 11.29 |

`minimumContrastRatio` changes none of the colours the console drew before this story. It does change them while selected: an echo or an error had 3.57 and 3.52 (light) or 4.29 and 2.88 (dark) against the selection, and now has at least 4.5.

### Redraw time

Same page and method as Story 35.1 (Chromium 159.0.8154.6, headless, Apple M4 Pro, 2000 lines, 30 redraws), median (max) until parsed. The colours cost nothing measurable, and receiving 2000 lines takes about 1 ms.

| Width | Before (ratio 1, no colours) | Ratio 4.5, no colours | Ratio 4.5, colours |
|---|---|---|---|
| 1200 px | 8.5 ms (10.6) | 8.0 ms (8.7) | 8.3 ms (9.4) |
| 390 px | 16.9 ms (23.5) | 16.4 ms (23.3) | 16.4 ms (23.3) |

### Completion Notes List

- **AC1:** the View menu and the settings switch change one preference, so they agree; `ConsoleScreen.setOptions` redraws the kept lines. Tested on xterm's real buffer in both directions, and once in a browser between the two pages.
- **AC2, AC3:** the level comes from the stamp only and is stored on the line. It survives a dropped line, Clear, an echo and a manager error.
- **AC4:** measured on the drawn text, see above. **AC5:** a missing or wrong-typed `consoleLevelColors` is off and leaves the other preferences alone.
- **Limits:** a history that starts in the middle of a stack trace shows those first lines in the default colour, because their stamped line was not sent. A message with a line break followed by a stamp of its own cannot be told from a real line. The API's note "--- Log file rotated ---" has no stamp, so it takes the colour of the line before it.
- **Choices:** Build, Audit and Worldgen keep the default colour; the menu stays open after a choice; the label is "Colour lines by level" as in the criteria. With `showHeader={false}` the panel has no menu, and the setting still applies.
- **ADR changes:** the facts (level names), ADR-3 decisions 3 (where the level is kept), 4 (which levels) and 5 (dim text).
- **For 35.3,** real 1.22.8 output with markup, from `/announce` on the console. The game writes it raw, on stdout and in `server-main.log`, and nests tags of the same name (in the second line I cut other commands that my test had sent along after "x"):

```
23.12.2026 04:11:02 [Server Notification] Handling Console Command /announce hello <font color="#ff0000">red</font> <strong>bold</strong> <a href="https://example.com">link</a> [Error] x
23.12.2026 04:11:03 [Server Notification] Message to all in group 0: <strong><font color="orange">hello <font color="#ff0000">red</font> <strong>bold</strong> <a href="https://example.com">link</a> [Error] x</font></strong>
```

### File List

- `web/src/lib/console-lines.ts`, `web/src/lib/console-lines.test.ts` (modified: the level, its colour)
- `web/src/lib/console-screen.ts`, `web/src/lib/console-screen.test.ts` (modified: the last level, `setOptions`)
- `_bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md` (modified: the facts, ADR-3)
- `_bmad-output/implementation-artifacts/35-2-console-lines-can-be-coloured-by-level.md` (new: this story)
- `web/src/contexts/PreferencesContext.tsx`, `web/src/contexts/PreferencesContext.test.tsx` (modified: `consoleLevelColors`)
- `web/src/components/ConsoleViewMenu.tsx` (new)
- `web/src/components/ConsolePanel.tsx`, `web/src/components/ConsolePanel.reconnect.test.tsx` (modified: the menu, the option)
- `web/src/features/settings/UIPreferencesPanel.tsx`, `web/src/features/settings/UIPreferencesPanel.test.tsx` (modified: the switch)
- `web/src/components/terminal/TerminalView.tsx`, `web/src/components/terminal/TerminalView.test.tsx` (modified: `minimumContrastRatio`)
- `web/e2e/console-level-colours.spec.ts` (new), `web/e2e/README.md` (modified)

## Change Log

- 2026-12-22: Story created.
- 2026-12-22: Implemented; moved to review.

## Review

Independent review (Gemini Helium, medium, 2026-12-22) of `16c4f7d2..4f445b73`: PASS, no defects. Two notes, nothing changed: "Colour" is the criterion's own spelling, beside some US spelling in the same panel; Story 35.3 must add its option to the comparison in `ConsoleScreen.setOptions`.

After Story 35.1's last changes were merged in, one of its tests did not fit the lines' level and failed the type check; fixed in `a5ab419e`. The parts of `just check`, run separately: lint, typecheck, `test-scripts` exit 0; API 6917 passed; web 5503 passed.
