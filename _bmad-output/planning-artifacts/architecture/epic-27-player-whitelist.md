# Epic 27: Player Whitelist - Architecture Decisions

Decisions from the Epic 27 course correction (2026-11-29). Each fact below was checked by reading the code at commit `b36897c9` (`main`) and the game files of the dev container (game 1.22.7). API paths are under `api/src/vintagestory_api/`, web paths under `web/src/`.

The maintainer named the scope on 2026-11-29 (four answers): the list is read at any time and changed only while the game runs; the whitelist mode is shown and set next to the list; bans, picking from known players and a read-only view for Monitor are in; it all lives on a new Players page. He did not pick showing each entry's expiry and reason or setting a reason when whitelisting, so those are out. ADRs marked "Accepted (Matt)" follow his answers; "Accepted (planner)" are listed for review in the proposal's section 5.

| Story | Bead | ADRs |
|---|---|---|
| 27.1 The Manager Reads the Game's Replies to Player Commands | `VSS-msrt.1` (API-103) | ADR-1, ADR-2 |
| 27.2 The Whitelist Can Be Read and Changed Through the API | `VSS-2n2` (API-021) | ADR-3, ADR-4, ADR-5 |
| 27.3 The Whitelist Mode Can Be Read and Set | `VSS-msrt.2` (API-104) | ADR-6 |
| 27.4 Bans Can Be Read and Changed Through the API | `VSS-msrt.3` (API-105) | ADR-3, ADR-4, ADR-7 |
| 27.5 The API Lists the Players Who Have Joined | `VSS-msrt.4` (API-106) | ADR-8 |
| 27.6 The Players Page Manages the Whitelist | `VSS-2n2` (API-021) | ADR-9 |
| 27.7 The Players Page Manages Bans | `VSS-msrt.5` (UI-107) | ADR-9 |

## Facts Checked in the Code

**The game's files** (dev container, `/data/serverdata/Playerdata/`).

- `playerswhitelisted.json` is a JSON array of entries: `PlayerUID`, `PlayerName` (lower case as stored), `UntilDate` (ISO with offset; a console add gives 50 years), `Reason` (null), `IssuedByPlayerName` (`Console`).
- `playersbanned.json` is an array (empty on the dev server). The game's `/list banned` prints `{0} until {1}. Reason: {2}`, so an entry has at least a name, an until date and a reason; the field names are recorded in Story 27.1.
- `playerdata.json` is an array with `PlayerUID`, `LastKnownPlayername`, `RoleCode`, `FirstJoinDate` and `LastJoinDate` (game format `MM/dd/yyyy HH:mm`, no time zone).
- `serverconfig.json` holds `WhitelistMode` as an int (`0` default, `1` off, `2` on, per `agentdocs/server-commands.md:511`) and `OnlyWhitelisted` (false). The game's own help for `OnlyWhitelisted` reads "No longer used. Use WhitelistMode instead".

**The game's commands** (strings in `VintagestoryLib.dll` 1.22.7, not yet run).

- `/whitelist add <player> [reason]`, `/whitelist remove <player>`, `/whitelist on`, `/whitelist off`; also `/player <name> whitelist on|off`. Replies include `Player is now whitelisted until {0}`, `Player is already whitelisted`, `Player is now removed from the whitelist`, `Player is not whitelisted`, `Whitelist now enabled`, `Whitelist was already enabled` and the disabled forms. None of them names the player.
- `/ban <player> <duration> <reason>`, `/unban <player>`, `/hardban <player>` ("Ban a player forever without reason"); `/list banned`. Ban replies come from language keys (`cmdban-playerisnowbanned`, `cmdban-playerwasbanned`), so their English text is only known by running them. Unban replies `Player is now unbanned` or `Player was not banned`.
- `/serverconfig whitelistmode default|off|on` replies `WhitelistMode set to {0}`; without a value, `Current WhitelistMode is {0}`.
- A name for a player who is not online is resolved through `https://auth3.vintagestory.at/resolveplayername`. A failure prints `No player with this playername found` (or a similar line; recorded in 27.1). The game's name rule is `^(\w|-){1,16}$`.
- The game holds both lists in memory and writes the file itself (`whiteListDirty`, "Failed saving player whitelist, will try again"), so a file edited while it runs is overwritten.

**The manager.**

- `ServerService.send_command` (`services/server.py:1573`) writes a line to the game's stdin and echoes it to the console buffer; it returns False when the game is not running.
- `_read_stream` (`services/server.py:1523`) feeds each output line to `PlayerTracker.observe` (`:1552`) and `EntitySpawningWatcher.observe` (`:1559`), each in its own `try`.
- Epic 25 ADR-4 described a general `ConsoleReplyWatcher` with `expect(pattern, timeout)`. What was built is specific: `EntitySpawningWatcher` (`services/entity_spawning.py:164`) keeps a list of waiters and resolves them from its own two patterns, with a 5-second timeout (`_ask`, `:250`).
- `PlayerTracker` (`services/players.py:21`) keeps the names online in a set and never returns or logs them ("Names never leave this class"; FR287).
- `WhitelistMode` and `OnlyWhitelisted` are in the typed `ServerConfigFile` model for this epic (`models/server_config.py:58`). Neither is in `LIVE_SETTINGS` (`services/game_config.py:124`). `ValueType` is `string`, `int`, `bool`, `float` (`:44`). `VS_CFG_WHITELIST_MODE` already maps to `WhitelistMode` as an int (`services/config_init.py:47`).
- Read routes take `RequireAuth` (any role) and write routes `RequireAdmin` (`routers/config.py:107`, `middleware/permissions.py:107`). 409 `SETTING_NEEDS_RUNNING_SERVER` exists for a change that needs the game (`models/errors.py:60`).
- The Game Server nav group lists Version, Settings, Mods and Console (`components/layout/Sidebar.tsx:64`).

## ADR-1: One Console Reply Watcher

**Status:** Accepted (planner)

**Decision:**

1. **Shared watcher.** A `ConsoleReplyWatcher` (`services/console_replies.py`) does what Epic 25 ADR-4 described: `expect(patterns, timeout)` registers a waiter before the command is sent and resolves on the first line matching any of its patterns, giving the pattern and match; the process ending (`reset`) ends every wait. `_read_stream` feeds it after the player tracker, in its own `try`.
2. **Entity Spawning moves onto it.** `EntitySpawningWatcher` keeps its record, ready hook and patterns but waits through the shared watcher. Behaviour and tests stay as they are (a `refactor`).
3. **One player command at a time.** Whitelist and ban replies do not name the player, so a `PlayerAccessService` holds one `asyncio.Lock` around each send-and-wait. A second request waits for the first. A reply counts only after the game's echo of the command (`Handling Console Command <command>`, ADR-2), so a late reply to a command that timed out, printed before the next command's echo, is not taken for the next command's reply. *(Added in the Story 27.1 review, M1.)* The game handles console commands in order, so the echo of a command comes after the previous command's reply unless the game answers a command asynchronously; then a timed-out command's reply could still be misread, a residual risk accepted with the 10-second timeout.
4. **Timeout.** 10 seconds for player commands, since the game may ask the auth server; 5 for settings, as today. A timeout answers 502 `PLAYER_COMMAND_FAILED` and changes nothing the manager holds.

## ADR-2: Replies Recorded Before Code Is Written

**Status:** Accepted (planner)

**Decision:**

1. Story 27.1's first task runs every command of this epic on a throwaway container (`vss-271-players`, game 1.22.7, with internet) and records the exact console lines in this ADR, as Story 25.3 did: whitelist add (online player, offline player who has joined, a name that never joined, an unknown name, already listed), remove (listed, not listed), ban with and without duration and reason, hardban, unban (banned, not banned), `/list banned`, `whitelistmode` with and without a value, and each with the auth server unreachable.
2. It also records when the game writes `playerswhitelisted.json` and `playersbanned.json` after a change (at once, at the next save, or at stop), the field names of a ban entry, and whether `/whitelist on|off` changes `WhitelistMode` in `serverconfig.json`.
3. If a file is written late, ADR-4 decision 3 applies. If a reply cannot be told apart from another command's, the lock of ADR-1 decision 3 covers it; if a needed reply does not exist at all, the story stops and asks.

**Recorded on 1.22.7** (Story 27.1 Task 1, throwaway container `vss-271-players` with the dev stack's install copied in and a fresh data dir, 2026-11-29; a second run with `auth3.vintagestory.at` mapped to 127.0.0.1). Every reply is one line tagged `[Server Notification]` after the timestamp (`29.11.2026 18:48:50 [Server Notification] …`), printed after the echo `Handling Console Command <command>`. A lookup through the auth server first prints `[Server Debug] Response from auth server: {…}` lines (they hold the UID); a name the server already knows is resolved locally without them.

| Command | Reply |
|---|---|
| `/whitelist add <name>` | `Player is now whitelisted until 11/29/2076 18:48:50` (50 years, server local time) |
| the same, already listed | `Player is already whitelisted` |
| `/whitelist add <name> <reason>` | the same replies; the reason is ignored by the replies |
| `/whitelist remove <name>` | `Player is now removed from the whitelist`; not listed: `Player is not whitelisted` |
| add or remove, unknown name | `Error in argument 1 (player): No player with name or uid '<name>' exists` |
| `/player <name> whitelist` | `Player is currently whitelisted` / `not whitelisted` |
| `/whitelist on`, `/whitelist off` | `Whitelist now enabled` / `Whitelist now disabled`; again: `Whitelist was already enabled` / `disabled`. They set `WhitelistMode` in `serverconfig.json` to `2` / `1` |
| `/ban <name> <n> <unit> <reason>` | `Player is now banned until 12/01/2026 18:50:29`; the same for a player already banned, whose until date and reason are replaced. Units: `minute`, `hour`, `day`, `week`, `year`, singular only (`3 years` and `3d` fail) |
| `/ban` errors | `Argument 1 (player name) is missing`, `Argument 2 (duration) is missing`, `Argument 3 (reason) is missing` (a reason is required), `Error in argument 2 (duration): Invalid time unit. Valid units: minute, hour, day, week, year. Syntax: /ban playername timespan (hour\|day\|week\|year) reason`, `Error in argument 2 (duration): Invalid timespan. …` |
| ban or unban, unknown name | `Error in argument 1 (player name): No player with name or uid '<name>' exists` |
| `/hardban <name>` | `Player is now banned until 11/29/3026 18:50:09` (1000 years), reason `hard ban` |
| `/unban <name>` | `Player is now unbanned`; not banned: `Player was not banned` |
| `/list banned` | `List of Banned Users:` then one line per ban, `craquehead until 12/06/2026 18:50:32. Reason: updated reason` |
| `/serverconfig whitelistmode` | `Current WhitelistMode is Default` (`Off`, `On`) |
| `/serverconfig whitelistmode off\|on\|default` | `WhitelistMode set to Off` (`On`, `Default`); the file is `1`, `2`, `0` |
| `/serverconfig whitelistmode bogus` or `1` | `Error in argument 1 (Whitelist mode): Invalid word, not in word range [on, off, default]`: numbers are refused (`agentdocs/server-commands.md:513` was wrong) |

Findings:

- **Files.** Both lists are written about a second after the reply (whitelist reply 18:49:19, file 18:49:20.47; ban 18:50:09, file 18:50:10.25), not at stop. ADR-4 decision 3 is changed accordingly.
- **Entries.** A ban entry has the whitelist's fields: `PlayerUID`, `PlayerName`, `UntilDate`, `Reason`, `IssuedByPlayerName` (`Console Admin` for a ban, `Console` for a whitelist add). `PlayerName` keeps the case as typed (`CraqueHead`); the game matches players by UID, so a name in another case finds the same entry.
- **Known players.** Whitelisting or banning a player who never joined adds them to `playerdata.json` with `FirstJoinDate` and `LastJoinDate` null (ADR-8 is changed accordingly).
- **Auth server unreachable.** A name already in `playerdata.json` still works; any other name gets the same "No player with name or uid" error as a name that does not exist, at once. The two cannot be told apart.
- **Timing.** With the auth server reachable, every reply came within one second.
- **Read from the game's strings, not run.** `Can't kick or ban a player with a superior or equal group level` (in `VintagestoryLib.dll` 1.22.7 next to the ban messages; a second account with a higher role was not available). Story 27.4 matches it so such a ban answers with the game's refusal instead of a timeout. *(Recorded in the Story 27.4 review, M2.)*
- **Not run.** Cases with a player online (no game client was available): whether a ban disconnects them, and whether an online player resolves without the auth server. ADR-7 decision 3 stays as read from the game's strings.

## ADR-3: Read the Files, Change Through the Game

**Status:** Accepted (Matt, 2026-11-29, answer 1: read anytime, change only while running)

**Decision:**

1. **Reading.** `GET /players/whitelist` and `GET /players/bans` read the game's files at any time, game running or not. A missing file is an empty list; an unreadable or invalid one answers 502 `PLAYER_FILE_INVALID` (the manager never rewrites it).
2. **Changing.** Add, remove, ban and unban are sent to the running game as console commands. While the game is not running they answer 409 `PLAYER_COMMAND_NEEDS_RUNNING_SERVER`, and nothing is queued. The manager never writes either file.
3. **Roles.** Reading takes any role (Monitor included, Matt's answer 3); changing takes Admin.

## ADR-4: The Command, the Reply and the Answer

**Status:** Accepted (planner)

**Decision:**

1. **Names.** A name must match the game's rule `^(\w|-){1,16}$` (ASCII word characters); anything else is 422 `PLAYER_NAME_INVALID` before a command is formed. This also keeps a request from adding a second command to the line. The manager keeps it to ASCII (`[A-Za-z0-9_-]{1,16}`, checked with a full match), so a player whose name has other letters (the game's .NET `\w` takes them) is managed from the console only. *(Recorded in the Story 27.2 review, L3.)*
2. **Replies to answers.** Done (`now whitelisted`, `now removed`, banned, unbanned) answers 200 with the entry as the file next shows it, or the name alone when the file has not caught up. Already in that state (`already whitelisted`, `not whitelisted`, `was not banned`) answers 200 with `changed: false`. An unknown name (`No player with name or uid`) answers 404 `PLAYER_NOT_FOUND`, saying the game found no such player here or through the Vintage Story auth server, since an unreachable auth server gives the same reply (ADR-2 findings). No reply in time answers 502 `PLAYER_COMMAND_FAILED`.
3. **A file written late.** The game writes the file about a second after its reply (ADR-2 findings). After a reply that changed something, the service waits up to 3 seconds for the file's modification time to change, then answers with the entry read from it; if the file has not changed by then, it answers with the name alone. A list read later reads the file as usual. No overlay is kept. The lock is held from reading the file's time until the answer, so a change never takes another change's rewrite for its own; a confirmed removal answers with no entry even while the file still lists the player; a file read mid-write is read once more after 0.2 seconds. *(Story 27.2 review M1, M2, L2.)* *(Revised in Story 27.1 from the findings; it replaces an overlay of recent changes.)*
4. **Logging.** As for the player tracker, no log line at INFO or above holds a player name or UID: logs carry the action, the outcome and counts.

## ADR-5: What a List Entry Carries

**Status:** Accepted (planner)

**Decision:**

1. The API returns each entry's `name`, `uid` and `expired` (true when `UntilDate` is in the past: such an entry no longer lets the player join, per the game's "Your whitelist entry has expired"). Bans also return `until` and `reason`, since a ban without them is not readable.
2. The whitelist's own reason, until date and "issued by" are not returned and not shown (Matt's answer 3 left "Expiry and reason" out). Adding takes a name only.

## ADR-6: The Whitelist Mode Is a Live Setting

**Status:** Accepted (Matt, 2026-11-29, answer 2: shown and set next to the list), details planner

**Decision:**

1. **Setting.** `WhitelistMode` joins `LIVE_SETTINGS` as a choice setting with values `default`, `off`, `on`, stored in `serverconfig.json` as `0`, `1`, `2`. `ValueType` gains `choice` with a `choices` mapping. The console command is `/serverconfig whitelistmode {value}` with the word (the game refuses numbers), and the reply `WhitelistMode set to (Default|Off|On)` is awaited through ADR-1. `/whitelist on|off` typed in the console also changes it (to `2` / `1`); the file is the value read.
2. **Stopped.** While the game is not running the setting is written to the file and takes effect at the next start, as other live settings do (it lives in `serverconfig.json`, unlike Entity Spawning).
3. **Env.** `VS_CFG_WHITELIST_MODE` makes it env-managed as for other settings; it also accepts `default`, `off` or `on`, besides the numbers.
4. **Explanation.** The API returns the effective meaning: `default` is "on" for this dedicated server (agentdocs), so the page says "Only whitelisted players can join" for `default` and `on`, and "Anyone with the address (and password, if set) can join" for `off`.
5. **OnlyWhitelisted.** Not shown and not written; it is unused by the game. `VS_CFG_ONLY_WHITELISTED` stays as it is.
6. The setting also shows on the Game Server Settings page with the other live settings.

## ADR-7: Bans

**Status:** Accepted (Matt, 2026-11-29, answer 3: bans in), details planner

**Decision:**

1. **Ban.** `POST /players/bans` takes `name`, an optional `reason` (up to 200 characters, one line: control characters are refused with 422) and optional `days` (1 to 3650). The game requires a reason, so without one the manager sends `No reason given`. With `days` it sends `/ban <name> <days> day <reason>`; without, the ban is permanent: `/ban <name> 1000 year <reason>`, matching `/hardban`'s 1000 years while keeping the reason (confirmed in Story 27.4 on 1.22.7: `Player is now banned until 11/29/3026 20:18:27`). Banning a banned player replaces its until date and reason, and answers `changed: true`. *(Revised in Story 27.1 from the recorded syntax.)*
2. **Unban.** `DELETE /players/bans/{name}` sends `/unban <name>`.
3. **Kick.** A ban of a player who is online disconnects them (the game does this). There is no separate kick.
5. **Where a reason is seen.** The manager's own log lines never hold a name or a reason (ADR-4 decision 4), but the command does appear, with both, in the Console page (the manager's `[CMD]` echo and the game's `Handling Console Command` line) and in the game's own log files, as anything typed in the console does. The reason refuses control, format, line and paragraph separator characters, so it is always one line. *(Story 27.4 review L1, L4.)*
4. **Not covered.** IP bans and the game's anti-abuse temporary bans are shown if they appear in the file, and unbanned the same way; the manager does not create them.

## ADR-8: Players Who Have Joined

**Status:** Accepted (Matt, 2026-11-29, answer 3: add from known players), details planner

**Decision:**

1. `GET /players` lists the players in `playerdata.json` who have joined (`LastJoinDate` set; a player only whitelisted or banned has it null, ADR-2 findings): `name` (`LastKnownPlayername`), `uid`, `last_joined` (the game's local time, returned as given), `online`, `whitelisted` and `banned`, the last two matched by UID. Any role may read it.
2. **Online.** `PlayerTracker` gains `is_online(name)`, case-insensitive. Names still never leave the tracker as a set and are still never logged; the list's names come from the game's file.
3. **Personal data.** Player names and UIDs are now returned to Admin and Monitor (Matt chose that Monitor sees the lists). FR287's "names are never returned" is narrowed to the metrics and the logs: the metrics, the dashboard and every log line still carry counts only.

## ADR-9: The Players Page

**Status:** Accepted (Matt, 2026-11-29, answer 4: a Players page), details planner

**Decision:**

1. **Place.** `/game-server/players`, in the Game Server nav group after Mods, icon `Users`.
2. **Whitelist section.** The mode control (ADR-6) with its meaning, the list (name, "online", "expired"), "Add" with a picker that offers known players not yet listed and also takes a typed name, and "Remove" with a confirm.
3. **Bans section.** The list (name, until or "permanent", reason), "Ban" with name (same picker), reason and days, and "Unban" with a confirm. A ban asks for confirmation, naming the player and saying an online player is disconnected.
4. **Stopped and Monitor.** While the game is not running, the change controls are disabled with "Changes need the server to be running"; the mode stays settable (ADR-6 decision 2). For Monitor, the lists show with no change controls.
5. **Errors.** The API's message is shown next to the control; the list refreshes after each change.
6. Phone width: the lists become cards; every control is at least 44px.
