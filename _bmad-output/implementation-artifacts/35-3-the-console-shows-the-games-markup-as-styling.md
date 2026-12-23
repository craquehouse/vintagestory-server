# Story 35.3: The Console Shows the Game's Markup as Styling

Status: done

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

- [x] Task 1: Real console and log lines with markup as fixtures (AC: 1)
  - [x] Record them from a throwaway 1.22.8 server; `web/src/test/console-markup-samples.ts`.
  - [x] ADR-4: the facts, the list of tags, closing tags on a later line, entities.
- [x] Task 2: A line's markup becomes styled pieces, and drawing makes them escape codes + tests (AC: 2, 3)
  - [x] New `web/src/lib/console-markup.ts`: a parser with no HTML and no escape codes, in linear time.
  - [x] `console-lines.ts`: `markup` in `ConsoleDrawOptions`; the pieces are drawn over the level's colour. `console-screen.ts`: `setOptions` compares it.
  - [x] Tests: the samples, nesting, crossed, stray and unclosed tags, attributes, entities, hostile addresses and sizes.
- [x] Task 3: The option in the View menu, the settings and the preferences + tests (AC: 2, 3, 4)
  - [x] `PreferencesContext.tsx`: `consoleMarkup`, true by default, validated on load. `ConsoleViewMenu.tsx`, `UIPreferencesPanel.tsx`, `ConsolePanel.tsx`.
  - [x] Tests on xterm's real buffer: lines already shown, new lines, a log file, a reconnect.
- [x] Task 4: The drawn result in a browser: contrast in both themes, no link, no HTML + tests (AC: 2, 3, 5)
  - [x] New `web/e2e/console-markup.spec.ts`, untagged; `web/e2e/README.md`; the redraw time of 2000 lines.
- [x] Task 5: Epic 21 ADR-11 decision 7 says what PR #280 does (AC: 6)
- [x] Task 6: Validate and move to review (AC: 7)
  - [x] `just check`; console, settings and Content-Security-Policy E2E specs; no `act(...)` warnings.
  - [x] Dev Agent Record, File List; `just sprint set 35-3-the-console-shows-the-games-markup-as-styling review`.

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

**`just check`,** its recipes run separately (2026-12-22, 11:40 PM ET), each exit 0: `just lint`, `just typecheck`, `just test-scripts`, `just test-api` (6917 tests), and `just test-web` on its own (5628 tests in 213 files). No `act(...)` warning in the whole web run.

**E2E** (`just test-e2e-ci` with the console, settings, Content-Security-Policy, terminal and width specs): exit 0, 353 passed in the untagged set, API E2E 4 passed. The first run of this set had one failure, a race in the new spec: it asked for the place of a piece of text that xterm had just drawn again. The spec now uses the row, and passed 12 repeats beside the level colours spec. The full set was not run here; the coordinator runs it on the joined tree.

### Contrast as drawn (AC5)

Read in Chromium from the text and the background behind it, by `web/e2e/console-markup.spec.ts`; plain, bold italic and underlined text all have at least 4.5.

| Markup colour | Light theme (on `#eff1f5`) | Dark theme (on `#181825`) |
|---|---|---|
| `#eff1f5` (light background) | `#646568` 5.15 | `#eff1f5` 15.52 |
| `white` | `#6c6c6c` 4.64 | `#ffffff` 17.56 |
| `#eeeeee` | `#636363` 5.31 | `#eeeeee` 15.13 |
| `yellow` | `#6c6c00` 4.91 | `#ffff00` 16.35 |
| `orange` (the game's own) | `#956000` 4.70 | `#ffa500` 8.89 |
| `lime` | `#007800` 5.04 | `#00ff00` 12.79 |
| `#808080` | `#676767` 5.00 | `#8d8d8d` 5.29 |
| `red` | `#ce0000` 5.12 | `#ff1a1a` 4.53 |
| `blue` | `#0000ff` 7.60 | `#7979ff` 5.01 |
| `navy` | `#000080` 14.16 | `#8787c6` 5.28 |
| `black` | `#000000` 18.57 | `#878787` 4.89 |
| `#1e1e2e` | `#1e1e2e` 14.50 | `#8a8a92` 5.13 |
| `#181825` (dark background) | `#181825` 15.52 | `#86868d` 4.86 |

### Redraw time

2000 lines, 30 redraws, median (max) until parsed, in ms; Chromium 159.0.8154.6, headless, Apple M4 Pro, ratio 4.5. The part spent on making the text is in the last column (1200 px).

| Lines | 1200 px | 390 px | Text |
|---|---|---|---|
| No markup, option off | 7.5 (17.8) | 13.4 (14.7) | 0.1 |
| No markup, option on | 9.0 (10.0) | 15.0 (23.9) | 1.7 |
| The recorded samples, option off | 9.6 (10.8) | 16.3 (24.2) | 0.2 |
| The recorded samples, both options on | 14.8 (18.6) | 20.6 (22.1) | 4.8 |
| 16 tags in every line, both options on | 17.9 (21.2) | 21.5 (25.8) | 8.7 |

### Completion Notes List

- **AC1:** the samples are real, see "The samples". They changed ADR-4 decision 2: `<code>` is allowed, a stray closing tag of an allowed name is left out, and `&lt;`, `&gt;` and `&nbsp;` are decoded.
- **AC2:** every allowed tag, nested and crossed, is tested in the parser, on xterm's real buffer and in the browser. A link is underlined text and its address. xterm makes no link by itself: no web links addon is loaded, and an OSC 8 link's escape codes are shown as symbols. The browser test hovers and clicks, with Ctrl and Cmd too.
- **AC3:** a tag with any attribute that is not listed stays as text, event attributes included. Only xterm's own `div` and `span` elements are in the console. A style ends with its line.
- **AC4:** on by default, also for a cookie from before this story or a wrong-typed value; the View menu and the settings change one preference, and the lines already shown are drawn again.
- **AC5:** see above. **AC6:** the ADR is amended; no code changed.
- **Hostile input:** 19 kinds of line of 200,000 characters or so are each read in well under a second, and a test fails if the time grows with the square of the length.
- **Choices:**
  - `<code>` has no style: the console has one font already.
  - An unknown colour keeps the tag as text. The game would drop it silently.
  - An address is never shortened, because its end can hold the real host (`https://good.example…@evil.example`). It is percent-encoded, so the game's own `chattype:///whitelist add` reads `chattype:///whitelist%20add`.
  - Characters that turn the direction of text (U+202A to U+202E, U+2066 to U+2069) become `�`, because they could show an address or a name backwards. First only in a line with markup styled; since the review in every line (ADR-2 decision 1).
  - A help text's last line, `</font>`, becomes an empty line, as in the game.
- **Limits:** xterm does not correct the contrast of box-drawing and block characters (U+2500 to U+259F) or powerline symbols, so such drawings can still be hidden by a colour. Text is not affected. `<hk>`, `<hotkey>`, `<icon>` and `<itemstack>`, which the game's client knows, did not appear in any recorded line and stay as text.
- **For 35.4 (search):** the terminal holds the styled text, so a search does not find tags or entities while the option is on, finds a link's address in its percent-encoded form, and finds `<` where the log has `&lt;`. With the option off it is the other way round. `ConsoleScreen.setOptions` returns early when nothing changed, and otherwise redraws; that is where a search has to run again.

### File List

- `web/src/test/console-markup-samples.ts` (new: the recorded lines)
- `web/src/lib/console-markup.ts`, `web/src/lib/console-markup.test.ts` (new: the parser)
- `web/src/lib/css-colors.ts`, `web/src/lib/css-colors.test.ts` (new: the colours)
- `web/src/lib/console-lines.ts`, `web/src/lib/console-lines.test.ts` (modified: `markup`, drawing the pieces)
- `web/src/lib/console-screen.ts`, `web/src/lib/console-screen.test.ts` (modified: `setOptions`)
- `web/src/contexts/PreferencesContext.tsx`, `web/src/contexts/PreferencesContext.test.tsx` (modified: `consoleMarkup`)
- `web/src/components/ConsoleViewMenu.tsx`, `web/src/components/ConsolePanel.tsx`, `web/src/components/ConsolePanel.reconnect.test.tsx` (modified: the option)
- `web/src/features/settings/UIPreferencesPanel.tsx`, `web/src/features/settings/UIPreferencesPanel.test.tsx` (modified: the switch)
- `web/e2e/console-markup.spec.ts`, `web/e2e/drawn-console.ts` (new), `web/e2e/console-level-colours.spec.ts`, `web/e2e/README.md` (modified)
- `_bmad-output/planning-artifacts/architecture/epic-35-readable-searchable-console.md` (modified: the facts, ADR-4)
- `_bmad-output/planning-artifacts/architecture/epic-21-maintainer-decisions-and-web-polish.md` (modified: ADR-11 decision 7)
- `_bmad-output/implementation-artifacts/35-3-the-console-shows-the-games-markup-as-styling.md` (new: this story)

## Change Log

- 2026-12-22: Story created.
- 2026-12-22: Implemented; moved to review.

## Review

Independent review (Gemini Helium, medium, 2026-12-23) of `a50f8894..8ca7518b`: CHANGES REQUIRED, one medium and one low finding; no way to HTML, a link or an escape code. The coordinator fixed both:

- Medium: an address without quotes that ends in `/` (`<a href=https://a.b/>`) was read as a self-closing tag, so the tag showed as text and its closing tag was left out.
- Low: characters that turn the direction of text still acted with the option off, and in command echoes and manager errors. `showControlCharacters` now replaces them everywhere; ADR-2 decision 1 and ADR-4 decision 4 say so.
- Not taken: a rejected tag keeps its entities as they are written; the weaker direction marks (U+200E, U+200F, U+061C) stay in text and are percent-encoded in addresses.

Re-check of `8ca7518b..2b60afd0`: PASS, no findings. Checks on the fixed code: lint, typecheck and `test-scripts` exit 0; web 5629 passed; the console E2E specs 11 passed. API 6917 passed before the fixes, which change no API file.
