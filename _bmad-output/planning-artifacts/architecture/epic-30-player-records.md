# Epic 30: Player Records - Architecture Decisions

Decisions for Epic 30 (2026-12-13). Facts were checked by reading the code at `0bf0c23d` (`main`). API paths are under `api/src/vintagestory_api/`, web paths under `web/src/`.

The maintainer named the scope: player notes ("who they are in real life, or why they were banned", `VSS-l8q6`) and player history (`VSS-5ood`), both in v0.3.0-rc.2. Every ADR is a planner decision, listed for review in the proposal's section 5.

| Story | Bead | ADRs |
|---|---|---|
| 30.1 The API Records Player Sessions | `VSS-5ood` (API-107) | ADR-1, ADR-2, ADR-3 |
| 30.2 The API Keeps a Private Note per Player | `VSS-l8q6` (API-111) | ADR-1, ADR-4 |
| 30.3 The Players Page Shows Players, History and Notes | `VSS-5ood`, `VSS-l8q6` | ADR-5 |

## Facts Checked in the Code

- `PlayerTracker` (`services/players.py`) reads `{name} {address} joins.`, `Player {name} left.` and `{name} joined again, killing previous client.` from the game's stdout. The join line's second field is the player's **network address**, not the UID (maintainer's sample, Story 22.1). The tracker keeps a set of names in memory only.
- `ServerService` calls `PlayerTracker.reset()` before each start, after a stop, after a failed stop that ended the process, and when the process exits. Reader faults in the tracker are caught and never stop console capture.
- `playerdata.json` maps `LastKnownPlayername` to `PlayerUID`; its dates are the game's local time without a zone. Whitelist and ban entries always carry a UID (`PlayerListEntry.uid`).
- A UID is base64-like text and can hold `/` and `+`, so it does not fit a URL path; a URL is also written to access logs.
- Manager state lives in `settings.state_dir`. `services/config_history.py` has the durable write pattern (temporary file, fsync, replace, fsync of the directory).
- Player lists are open to Admin and Monitor; changes take Admin (Epic 27 ADR-8). `FR379`: no log line at INFO or above holds a player name or UID.
- The web UI uses whatever key `VS_API_KEY` names, for everyone who can load it. Where that is the Admin key, "Admin only" means "anyone who can open the page" until Epic 26's login (`VSS-2kdt`).

## ADR-1: Two JSON Files in the Manager's State

**Status:** Accepted (planner)

1. Sessions are in `state_dir/players/history.json`, notes in `state_dir/players/notes.json`, each with a `version` field. The directory is `0700`, the files `0600`. No database: a small server has tens of players.
2. Writes are atomic and durable, and do not block the event loop. One writer at a time per file.
3. An unreadable or newer-version file is never overwritten by an empty one. Notes: reading and writing answer 502 `PLAYER_RECORDS_INVALID` until it is repaired. History: the bad file is kept under another name, recording starts again, and a warning without names is logged.
4. Everything is keyed by player UID. The last known name is stored beside it, because a player can leave every list of the game.
5. Names, UIDs, addresses and note text are in no log line at any level, no metric and no error message. UIDs are never in a URL. Nothing here is sent to the game.

## ADR-2: What a Session Is

**Status:** Accepted (planner)

1. The tracker reports a join and a leave to a recorder as they are observed; the recorder stamps them with the manager's UTC clock. The tracker's own count and rules do not change. A recorder fault never affects the count, console capture or the game.
2. `joined again` while online continues the open session. A repeated join changes nothing.
3. **The address is never stored**, not even for a player whose UID is unknown.
4. **UID.** The name is looked up in `playerdata.json` (any letter case). A new player may not be in the file yet, so the session is kept by name and looked up again later, at the latest when it closes or is next read. Two entries with the same last known name: the one with the latest join date. A session that still has no UID is kept and shown by name, never dropped or guessed.
5. **Closing.** A leave line closes the session. `reset()` (stop, exit, crash, start) closes every open one.
6. **Crash of the manager.** While sessions are open, a "last alive" time is saved about once a minute. At the next start, a session left open ends at that time, so time played can be short by about a minute and never grows while nothing runs.
7. A clock that goes backwards gives a session of zero length, never a negative one.

## ADR-3: Totals for Good, Sessions for a Year

**Status:** Accepted (planner)

1. Per player: first seen, last seen, number of sessions and total seconds, kept for good. Single sessions are kept for 365 days; pruning never lowers the totals.
2. `GET /players/history`, any role, as the player lists (it adds detail to `last_joined`, which Monitor already reads). Response `data`:

   ```json
   {
     "recording_since": "2026-12-13T15:00:00Z",
     "players": [
       {
         "uid": "…", "name": "…",
         "online": true, "online_since": "…",
         "first_seen": "…", "last_seen": "…",
         "session_count": 12, "total_seconds": 45210,
         "sessions": [{ "joined_at": "…", "left_at": null }]
       }
     ]
   }
   ```

   Times are ISO 8601 UTC. `uid` is null for a session without one (ADR-2). `total_seconds` includes the open session so far. `sessions` has the newest 20, newest first. `recording_since` is null before anything was recorded.
3. Nothing is estimated for the time before recording began: the game keeps only a first and a last join date.

## ADR-4: One Private Note per Player

**Status:** Accepted (planner)

1. One free-text note per player, with the time of its last change. No list of entries and no author: the API has one Admin key.
2. **Admin only, for reading too.** Monitor gets 403. A note can hold a real name.
3. `GET /players/notes` answers `{"notes": [{"uid", "name", "text", "updated_at"}]}`. `PUT /players/notes` takes `uid`, `name` and `text` in the body and answers `{"note": {…}}`; an empty or blank text removes the note and answers `{"note": null}`.
4. Up to 2000 characters, several lines. Control characters other than newline and tab are refused with 422 `PLAYER_NOTE_INVALID`; `\r\n` becomes `\n`. The text is returned as typed and shown as plain text, never as HTML or Markdown. The refusal does not repeat the text.
5. Reading and writing work whether or not the game runs. The note does not depend on any game list, so it survives an unban or a whitelist removal.

## ADR-5: The Players Page

**Status:** Accepted (planner)

1. A new **Players** section comes first on the page, above the whitelist mode. It lists everyone who has joined, joined with history and notes by UID. A player with a note who is in no list of the game is listed too, so no note is ever out of reach.
2. Each row: name, "Online" or last seen as an age with the exact time available, total time played, whitelisted and banned marks. Without recorded history, the game's own last join date shows as the game wrote it, and the total as "not recorded yet". The section says since when time is recorded.
3. Sort by last seen (default, newest first; online first), time played or name, in either direction. The filter matches the name and, for an Admin, the note.
4. Opening a row shows the recent sessions with start and length.
5. **Notes.** For an Admin, a player's note shows in the Players, whitelist and bans lists and is edited from each in one shared dialog. The filters of all three match it. Monitor sees no note, no note control, and sends no note request.
6. **Ban dialog.** A "Private note" field under the reason says that the reason goes to the game and the note does not. It loads the existing note when a known player is named. The note is saved after the ban succeeds, with the UID the ban answered with. If that is missing or saving fails, the dialog says that the player is banned and the note is not saved, and keeps the text.
7. Where the note is written, the UI says who can read it: everyone who can open this page with an Admin key.
8. Phone width as the other sections: no sideways scrolling, controls at least 44px.
