# Story 35.2: Console Lines Can Be Coloured by Level

Status: in-progress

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
- [ ] Task 5: Validate and move to review (AC: 6)
  - [ ] `just check`; console, settings and Content-Security-Policy E2E specs; redraw time of 2000 coloured lines; no `act(...)` warnings in the touched test files.
  - [ ] Dev Agent Record, File List; `just sprint set 35-2-console-lines-can-be-coloured-by-level review`.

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

### Completion Notes List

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
