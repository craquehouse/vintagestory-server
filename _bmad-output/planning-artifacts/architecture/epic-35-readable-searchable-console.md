# Epic 35: A Console You Can Read and Search - Architecture Decisions

Decisions for Epic 35 (2026-12-22). Facts were checked by reading the code at `0034a3f4` (`main`, after v0.3.0-rc.7), the installed `@xterm/xterm` 6.0.0, the `@xterm/addon-search` 0.16.0 package, and the log files of the local development data. Web paths are under `web/src/`, API paths under `api/src/vintagestory_api/`.

The maintainer chose the scope on 2026-12-22: the three console beads (`VSS-uk32`, `VSS-m16u`, `VSS-cb33`), with `VSS-5ebd`, `VSS-64d0` and `VSS-08c5` added. The maintainer decided ADR-5 the same day. The other ADRs are the planner's proposals until the maintainer reviews them.

| Story | Decisions |
|---|---|
| 35.1 The Console Keeps Its Lines | ADR-1, ADR-2 |
| 35.2 Console Lines Can Be Coloured by Level | ADR-3 |
| 35.3 The Console Shows the Game's Markup as Styling | ADR-4, ADR-5 |
| 35.4 The Console Can Be Searched | ADR-6 |
| 35.5 Config Files Are Chosen Together in a Modpack Export | ADR-7 |
| 35.6 The Page Opens in the Chosen Theme | ADR-8 |

## Facts Checked in the Code

**The console panel:**

- `components/ConsolePanel.tsx` writes each WebSocket message straight to xterm with `writeln` and keeps no copy. Lines are queued (at most 500) only until the terminal exists. A display option therefore cannot change a line already shown.
- The live console and the log files share the panel, the terminal and `writeToTerminal`. Changing the source resets the terminal.
- Both hooks ask for 100 lines of history on every connection, reconnections included (`hooks/use-console-websocket.ts:96`, `hooks/use-log-stream.ts:105`). The panel does not clear the terminal when a socket reconnects, so up to 100 lines already on screen are written again.
- The API accepts `history_lines` up to 10,000 on both sockets, and its console buffer holds 10,000 lines (`routers/console.py`, `services/console.py`).
- xterm's scrollback is not set, so it is the default 1000 rows. A wrapped line uses several rows.
- The API sends the console's lines as the game wrote them, decoded and with trailing whitespace removed (`services/server.py:2311`). Neither side removes control characters, so an escape sequence in the game's output is interpreted by xterm. Whether the game lets a player put one in chat was not tested.
- Two kinds of line carry escape codes on purpose: the API's cyan `[CMD]` echo (`services/server.py:2366`) and the red error text that `formatConsoleMessage` makes from a JSON error frame.
- Preferences are in the `vs_ui_prefs` cookie, each field validated on load (`contexts/PreferencesContext.tsx`). The console font size is in the panel's toolbar and in the UI preferences' "Console" group (`features/settings/UIPreferencesPanel.tsx:86`).

**The game's lines:**

- A line starts with a date, a time and a level: `29.11.2026 18:48:50 [Server Notification] …` on stdout, `… [Notification] …` in a log file. Some log files add milliseconds to the time.
- The development logs hold the levels Notification, Event, VerboseDebug, Debug and Warning. The tests also have Chat. The game's other level names were not checked. *(Story 35.2)* They are now: `EnumLogType` has Chat, Event, StoryEvent, Build, VerboseDebug, Debug, Notification, Warning, Error, Fatal, Audit and Worldgen, checked in the API source, the 1.22.8 assembly and a running server. StoryEvent is written as `[Event]`; VerboseDebug, StoryEvent, Build and Audit do not reach stdout.
- The development logs hold no HTML-style tag at all. `VSS-m16u` names `<font color=...>`, `<strong>` and `<a href=...>`; real samples are still needed. *(Story 35.3)* Recorded from a 1.22.8 server (`web/src/test/console-markup-samples.ts`): command answers and help use `<code>`, `<i>`, `<a href="chattype:///…">`, `<font scale="80%">`, `<br>`, `&lt;`, `&gt;` and `&nbsp;`; `/announce` adds `<strong><font color="orange">` around the message, tags in it included. A help text opens `<code>` and `<font>` on one line and closes them on a later one.
- *(Story 35.3)* The game escapes `<` and `>` in a player's chat message before it logs it, so chat reaches the console as `&lt;…&gt;`. Text typed on the server console and `/announce` is not escaped, and a mod can log anything. Join and leave lines hold no markup, and a death is only in `server-audit.log`.
- *(Story 35.3)* The game's own parser (`Common/Text/VtmlParser.cs` in its API source) reads colours with .NET's `ColorTranslator.FromHtml`: names, `#rgb`, `#rrggbb` and `#aarrggbb`. It decodes `&lt;`, `&gt;` and `&nbsp;` only. It knows no `<b>` and no `<em>`.

**xterm and its search addon:**

- `@xterm/addon-search` 0.16.0 has `findNext`, `findPrevious`, `clearDecorations` and `onDidChangeResults` (`resultIndex`, `resultCount`). It highlights at most 1000 matches by default, and past the limit `resultIndex` is -1. It fires results only when decorations are on. It searches again after new output. *(Story 35.4)* It works with 6.0.0, but not for this console: see ADR-6 decision 1.
- Decorations use `registerDecoration`, which throws unless the terminal was made with `allowProposedApi: true`. The panel's terminal does not set it.
- xterm's `minimumContrastRatio` changes a foreground colour as it draws, so that it meets the ratio against its background. The default, 1, does nothing.

**The other two pages:**

- `ConfigFilesOption` (`features/mods/ExportModpackDialog.tsx`) has one checkbox per file. The chosen keys are a `Set` in the dialog; the request holds only the chosen keys the preview lists.
- PR #280 made `lib/mod-description.ts` remove an author's text and background colours outside SVGs. Epic 21 ADR-11 decision 7 still says an author's inline styles win.
- `next-themes` sets the theme class when React mounts. The preference is read from the `vs_ui_prefs` cookie, then given to `next-themes`, which keeps its own copy in `localStorage`. The policy is `script-src 'self'`, so an inline script is blocked, and `index.html` already loads a classic script from the same origin (`/config.js`). The flash itself was found by reading the code and has not been seen in a browser.

## ADR-1: The Panel Keeps the Lines and Draws From Them

**Status:** Proposed (planner)

1. **A bounded list of raw lines.** The panel keeps the last 2000 lines of the current source, as received, with their kind: game line, command echo or manager error. The queue for a terminal that is not ready yet is replaced by this list.
2. **One pure function draws a line.** It takes the line, its level (ADR-3) and the display options, and returns the text for xterm. All escape codes are made there and nowhere else in the web.
3. **An option change redraws.** The terminal is reset and the kept lines are written again in one write. The view stays at the bottom if it was there; otherwise it stays on the same line.
4. **A reconnect replaces, and does not repeat.** The hooks ask for 2000 lines of history. The first line received on a new connection replaces the kept list. If the new connection sends nothing, the old lines stay. *(Story 35.1)* A manager error frame is not a line of the history: it is added and replaces nothing. The screen is redrawn once, when the messages pause for 100 ms or after 2 s, and decision 3 applies: a view that was not at the bottom stays on its line, found by lining up the old lines with the new ones, or goes to the oldest line if its line is gone.
5. **Scrollback is 10,000 rows,** so 2000 lines fit when they wrap.
6. **Clear empties the list too.** A later reconnect brings back the server's history, as it does today.
7. **The API leaves no gap** *(added by Story 35.1)*. Both sockets used to miss the lines written while they sent the history, and 2000 lines take longer to send than 100. The live console now subscribes before it sends; the log stream starts where the history it read ended. A log line that is still being written waits until it is complete, or until the file has not grown for a second.
8. **A reset goes through the stream** *(added by Story 35.1)*. xterm parses what is written later, but its `reset()` and `clear()` act at once, so lines still in its queue would appear after them. The redraw starts with `ESC c`, and Clear waits for its turn in the queue.

**Consequence:** after the manager itself restarts, its buffer is new, so its first line replaces what the browser had. The log files still have the older lines.

## ADR-2: Control Characters Are Shown, Never Obeyed

**Status:** Proposed (planner)

1. Every control character in a game or log line except tab is replaced with its visible symbol (escape becomes `␛`) before anything is drawn. The C1 range (U+0080 to U+009F) becomes `�`. *(Story 35.3)* So do the characters that turn the direction of text (U+202A to U+202E, U+2066 to U+2069), which the browser obeys in the terminal too, in every kind of line and whatever the options are.
2. The API's `[CMD]` echo is recognised by its exact form, the whole line inside its cyan codes, and is drawn with the web's own cyan. Its content gets the same replacement.
3. The API is unchanged. `GET /console/history` keeps returning the lines as stored.

## ADR-3: Colours by Level

**Status:** Proposed (planner)

1. **Off by default,** as the preference `consoleLevelColors`, in a "View" menu in the console toolbar and in the UI preferences' "Console" group.
2. **The level is read from the start of the line only:** the date, the time with or without milliseconds, then `[<level>]` or `[Server <level>]`. Text later in the line never sets it, so chat cannot pretend to be an error.
3. **A line with no stamp takes the level of the line before it,** so a stack trace stays with its error. *(Story 35.2)* The level is stored on the line when it arrives, so it survives a dropped line, Clear, and an echo or manager error in between. The history of a new connection starts without one: lines before its first stamp keep the default colour.
4. **Colours come from the terminal theme's palette:** errors red (Error, Fatal), warnings yellow, events green (Event, StoryEvent), chat magenta, debug muted (Debug, VerboseDebug). Notification, Build, Audit, Worldgen and an unknown level keep the default colour. Command echoes keep cyan.
5. **`minimumContrastRatio` is 4.5** (WCAG AA), whatever the options are. It also covers ADR-4's colours. *(Story 35.2)* xterm asks dim text (SGR 2) for only half of the ratio, so the muted colour is the palette's bright black, and ADR-4 must not use the dim style.

## ADR-4: Markup

**Status:** Proposed (planner)

1. **Samples first.** The story starts by recording real console and log lines with markup from a running game, as test fixtures. The list in decision 2 is changed to match them.
2. **Allowed:** `<font>` (its `color` is a hex colour or a CSS colour name from a fixed list; the game's other font attributes, such as `scale`, are accepted and change nothing), `<strong>` and `<b>`, `<i>` and `<em>`, `<a href="…">`, `<code>` (without a style of its own: the console has one font), and `<br>` as a space. Any other tag stays as text, and so does one that is not understood completely: an attribute that is not listed, given twice or not closed, or an unknown colour; its closing tag stays with it. *(Story 35.3, from the samples)* `<code>` is added, the game's most common tag. A closing tag of an allowed name with nothing to close is left out instead of shown, because the game closes a tag on a later line than it opened it. `&lt;`, `&gt;` and `&nbsp;` are decoded after the tags are read, so escaped chat reads as it was typed and never becomes a tag.
3. **No HTML.** A small parser makes styled pieces of text, and ADR-1's function turns them into escape codes. Nothing reaches `innerHTML` or the DOM.
4. **Links are not clickable.** The link's text is underlined and followed by its address, because a player can choose both. *(Story 35.3)* The address is always shown in full, in parentheses, in the line's own colour and without the markup's styles. Every character of it but printable ASCII is percent-encoded, spaces and look-alike letters included. Characters that turn the direction of text are replaced already (ADR-2 decision 1).
5. **On by default,** as the preference `consoleMarkup`, beside the level colours. Off shows the raw text.
6. **Markup never crosses a line.** Styles end with the line, and a markup colour wins over the level's colour. *(Story 35.3)* Each kind of tag nests on its own: a closing tag ends the innermost open tag of its name, so crossed tags end where they say, and `</font>` returns to the colour around it or to the level's.
7. **Only the game's lines** *(added by Story 35.3)*. A command echo and a manager error are shown as they are.

## ADR-5: Author Colours in Mod Descriptions

**Status:** Accepted (Matt, 2026-12-22; `VSS-5ebd`)

1. **PR #280 is accepted.** Mod descriptions keep the theme's colours, and Epic 21 ADR-11 decision 7 is amended to say that an author's inline styles win except for text and background colours outside SVGs.
2. **The console differs because it can.** xterm corrects a colour's contrast as it draws, so the game's colours stay readable. A description has no such correction.
3. **Rejected:** restoring the authors' colours in descriptions, which brings back text that is unreadable in one theme.

## ADR-6: Search

**Status:** Proposed (planner)

1. **Our own search on xterm's decorations** (`lib/console-search.ts`), with `allowProposedApi: true` for the highlights. *(Changed by Story 35.4; the plan was `@xterm/addon-search`.)* The addon 0.16.0 loads with xterm 6.0.0, but it cannot do what this ADR asks: its count stands still while lines keep arriving, it searches lines older than the kept ones, a click or a redraw moves its active match, 1000 matches and more look the same, and a very long wrapped line overflows the stack. The story file has the measurements. No dependency is added.
2. **It searches what is shown.** With markup styled, a tag is not found; with raw text, it is.
3. **The bar** opens from a toolbar button, or with Ctrl+F or Cmd+F while the focus is inside the panel. Elsewhere the browser's own search is untouched. Enter goes to the next match, Shift+Enter to the previous, Escape closes the bar and clears the highlights. Matching ignores case unless "Match case" is on.
4. **The count** reads "3 of 41". Past 1000 matches it reads "More than 1000". With none it reads "No matches". It is announced politely to screen readers.
5. **New lines** update the count and never scroll the view. A redraw or a change of source runs the open search again. *(Story 35.4)* The active match stays the same one while its line is kept. Going to a match stops the view from following the output, as scrolling up does.
6. **It covers the kept lines** (ADR-1), and says so when the list is full. *(Story 35.4)* When long lines on a narrow screen need more than the 10,000 rows, it says how many lines are left to search. Searching a whole log file on the server is deferred.

## ADR-7: Choosing Config Files Together

**Status:** Proposed (planner)

1. **A header checkbox** above the list, "Select all (3 of 41)", with the mixed state when some are chosen. It chooses every file or clears them.
2. **"Invert selection"** beside it. To send everything except two files, tick the two and invert, or select all and untick them.
3. **No include and exclude modes.** `VSS-64d0` allows either shape. With a mode, a tick would mean two opposite things, in a dialog that can hand out passwords.
4. The request is unchanged. Files that cannot be included are never chosen.

## ADR-8: The Theme Before the First Paint

**Status:** Proposed (planner)

1. **See it first.** The story confirms the flash in a browser. If there is none, the story closes `VSS-08c5` with that evidence and changes nothing.
2. **A small classic script,** `/theme.js` in `web/public`, loaded in `<head>`. It reads the theme from the `vs_ui_prefs` cookie, falls back to the system's setting on any doubt, and sets the class and `color-scheme` on `<html>` as `next-themes` does. It also writes the theme to `next-themes`' own copy in `localStorage` when that differs, because `next-themes` applies its copy first while the app mounts and would put the other class back (amended in Story 35.6).
3. **The policy is not changed.** The script is on our own origin. The API serves it with `Cache-Control: no-cache`: its name has no content hash, and an old copy could disagree with the app after an upgrade (amended in Story 35.6).
4. **One test holds the two readers together:** the script and `PreferencesContext` give the same theme for the same cookies, bad ones included, also when `next-themes`' own copy disagrees.

## Deferred

- Searching a log file beyond the lines kept in the browser.
- Filtering the console by level.
- Clickable links in the console.
