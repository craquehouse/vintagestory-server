# Story 35.3: The Console Shows the Game's Markup as Styling

Status: ready-for-dev

<!-- Implements Epic 35 ADR-4 and ADR-5. FR448, FR449, FR450, FR455. Closes VSS-m16u and VSS-5ebd. Branch story/35-3-the-console-shows-the-games-markup-as-styling, from story/35-2-console-lines-can-be-coloured-by-level at a50f8894. -->

## Story

As an **administrator**,
I want **the game's markup shown as styling**,
so that **I read messages without the tags**.

## Acceptance Criteria

1. **Given** a running game, **then** real console and log lines with markup are recorded as fixtures before the parser is written, and ADR-4 decision 2's list is changed to match. If none can be produced, the story stops and asks the maintainer (ADR-4 decision 1).
2. **Given** allowed tags, **then** their text shows with the colour, bold, italic or underline; a link shows its address and cannot be clicked (FR449; ADR-4 decisions 2 and 4).
3. **Given** an unknown, malformed or unclosed tag, `<script>`, or a tag with an event attribute, **then** it adds no HTML, script or link, unknown tags stay as text, and no style reaches the next line (FR449; ADR-4 decisions 3 and 6).
4. **Given** "Show markup as styling" turned off, **then** the raw text shows, for the lines already shown too; it is on by default and kept in the preferences (FR450; ADR-4 decision 5).
5. **Given** a markup colour close to the background in either theme, **then** the text is still readable (FR448).
6. **Given** the maintainer's decision on `VSS-5ebd` (PR #280 accepted), **then** Epic 21 ADR-11 decision 7 is amended to say that an author's inline styles win except for text and background colours outside SVGs; the code does not change (FR455; ADR-5).
7. `just check` green. Closes `VSS-m16u` and `VSS-5ebd`.

## Tasks / Subtasks

- [ ] Task 1: Real console and log lines with markup as fixtures (AC: 1)
  - [ ] Record them from a throwaway 1.22.8 server; `web/src/test/console-markup-samples.ts`.
  - [ ] ADR-4: the facts, the list of tags, closing tags on a later line, entities.
- [ ] Task 2: A line's markup becomes styled pieces, and drawing makes them escape codes + tests (AC: 2, 3)
  - [ ] New `web/src/lib/console-markup.ts`: a parser with no HTML and no escape codes, in linear time.
  - [ ] `console-lines.ts`: `markup` in `ConsoleDrawOptions`; the pieces are drawn over the level's colour. `console-screen.ts`: `setOptions` compares it.
  - [ ] Tests: the samples, nesting, crossed, stray and unclosed tags, attributes, entities, hostile addresses and sizes.
- [ ] Task 3: The option in the View menu, the settings and the preferences + tests (AC: 2, 3, 4)
  - [ ] `PreferencesContext.tsx`: `consoleMarkup`, true by default, validated on load. `ConsoleViewMenu.tsx`, `UIPreferencesPanel.tsx`, `ConsolePanel.tsx`.
  - [ ] Tests on xterm's real buffer: lines already shown, new lines, a log file, a reconnect.
- [ ] Task 4: The drawn result in a browser: contrast in both themes, no link, no HTML + tests (AC: 2, 3, 5)
  - [ ] New `web/e2e/console-markup.spec.ts`, untagged; `web/e2e/README.md`; the redraw time of 2000 lines.
- [ ] Task 5: Epic 21 ADR-11 decision 7 says what PR #280 does (AC: 6)
- [ ] Task 6: Validate and move to review (AC: 7)
  - [ ] `just check`; console, settings and Content-Security-Policy E2E specs; no `act(...)` warnings.
  - [ ] Dev Agent Record, File List; `just sprint set 35-3-the-console-shows-the-games-markup-as-styling review`.

## Dev Notes

### The samples (AC1)

Recorded on 2026-12-22 from version 1.22.8 (`vs_server_linux-x64_1.22.8.tar.gz`, MD5 `d5260827a211597dfba708a09e485348`), in a container of the image's own .NET runtime, with no mod.

| Lines | Origin |
|---|---|
| Help, subcommand lists, the tags around an announcement, `Admin:` | **Real:** the game's own text |
| The message inside `/announce`, and text typed on the console | **Real output** of text typed by the developer |
| Player chat | **Real output.** `VerifyPlayerAuth` was off and a test client, built on the game's own packet classes, joined as "TestPlayer" and sent the messages |
| Lines from a mod | None were needed |
| Hostile, crossed and malformed lines | **Constructed,** in the unit tests and the E2E spec, not in the samples file |

- Join: `TestPlayer <address> joins.`; leave: `Player TestPlayer left.`; death: only in `server-audit.log`, `TestPlayer died. Death message: Player TestPlayer died.` None has markup. The join line holds an address, so it is not in the fixtures.
- A player's `/hlp` and `/help` are answered to the player only; the console does not show them.
- Read in the decompiled server (`ServerMain.HandleChatMessage`): the message's `<` and `>` become `&lt;` and `&gt;` before anything else sees it, and the log gets that text. A player name can hold only letters, digits, `_` and `-`.
- So on an unmodified server a player cannot put a tag in the console. A mod, a player with the right to `/announce`, and the console itself can. The parser still treats every line as hostile.

### Design

- **Two steps.** `console-markup.ts` turns text into pieces `{ text, color, bold, italic, underline }`; `drawConsoleLine` turns pieces into escape codes. No escape code is made in the parser.
- **Control characters first.** They are replaced in the whole line before it is parsed, so no later step can bring one back. Entities are decoded last, and only to `<`, `>` and a space.
- **A tag** runs from `<` to the next `>` with no `<` between, as in the game. Each search stops at the next `<` or `>`, so thousands of `<` cost one pass.
- **One stack for each kind of tag.** Crossed tags need no search, and depth costs nothing.
- **A tag that is not understood is kept on its stack,** so that its closing tag stays as text too and does not close an outer tag.
- **The level** is read from the raw line when it arrives, and reconnects compare raw lines: neither changes.
- **For 35.4:** what is searched is what these functions return.

### Rules

- `project-context.md`: tests in the same commit as the code, no suppressions, Prettier on changed files.
- Not the dim style: xterm gives it half of the minimum contrast (ADR-3 decision 5).
- Story 35.6 also edits `loadPreferences` on another branch: keep that change small.

### References

- [Source: _bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md#ADR-4], ADR-5, and ADR-1 to ADR-3
- [Source: _bmad-output/planning-artifacts/epics.md#Story 35.3], [Source: _bmad-output/planning-artifacts/prd.md FR448, FR449, FR450, FR455]
- [Source: _bmad-output/implementation-artifacts/35-2-console-lines-can-be-coloured-by-level.md#Completion Notes List]
- The game's rich text: `github.com/anegostudios/vsapi`, `Common/Text/VtmlParser.cs`

## Dev Agent Record

### Agent Model Used

Claude Opus 5.6 (claude-opus-5-6).

### Debug Log References

### Completion Notes List

### File List

## Change Log

- 2026-12-22: Story created.
