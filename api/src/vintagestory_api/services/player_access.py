"""Player commands sent to the running game, one at a time (Epic 27 ADR-1, ADR-3, ADR-4).

Stories 27.1 and 27.2.

The game's replies to `/whitelist`, `/ban` and `/unban` do not name the player
("Player is now whitelisted until ...", ADR-2's recorded replies), so two commands in
flight could not be told apart. `PlayerAccessService.run` holds one lock around each
send-and-wait: a second command is sent only after the first's reply or timeout.

The lists are read from the game's files at any time (`PlayerListFile`); a change is
sent to the running game, which then rewrites the file about a second later, so a change
waits briefly for the file before answering (ADR-4 decision 3). The manager never writes
the files (ADR-3 decision 2).

No log line here holds a player name, a UID or a command (ADR-4 decision 4).
"""

from __future__ import annotations

import asyncio
import re
import unicodedata
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

import structlog

from vintagestory_api.services.console_replies import (
    ConsoleReplyWatcher,
    NoReply,
    Reply,
    echo_of,
)
from vintagestory_api.services.player_lists import (
    BANS_FILENAME,
    PLAYERDATA_FILENAME,
    WHITELIST_FILENAME,
    PlayerFileInvalidError,
    PlayerListEntry,
    PlayerListFile,
)

logger = structlog.get_logger()

PLAYER_COMMAND_TIMEOUT_SECONDS = 10.0
"""How long a player command waits for its reply; the game may ask the Vintage Story
auth server for a name first (ADR-1 decision 4)."""

FILE_WAIT_SECONDS = 3.0
"""How long a change waits for the game to rewrite its file (ADR-4 decision 3)."""

_FILE_POLL_SECONDS = 0.1
_REREAD_SECONDS = 0.2

PLAYER_NAME = re.compile(r"[A-Za-z0-9_-]{1,16}")
"""The game's own rule, `^(\\w|-){1,16}$`, kept to ASCII (ADR-4 decision 1). It also keeps a
name from adding anything else to the command line. Use `fullmatch`: `$` would also
accept a name ending in a newline (Story 27.2 review L1)."""

# Replies recorded on 1.22.7 (ADR-2): one line, tagged, after the timestamp
_NOTIFICATION = r"^[^\[]*\[Server Notification\] "
WHITELIST_ADDED = re.compile(_NOTIFICATION + r"Player is now whitelisted until .+$")
WHITELIST_ALREADY = re.compile(_NOTIFICATION + r"Player is already whitelisted$")
WHITELIST_REMOVED = re.compile(_NOTIFICATION + r"Player is now removed from the whitelist$")
WHITELIST_NOT_LISTED = re.compile(_NOTIFICATION + r"Player is not whitelisted$")
NO_SUCH_PLAYER = re.compile(
    _NOTIFICATION + r"Error in argument \d+ \([^)]*\): No player with name or uid '.*' exists$"
)
OTHER_ERROR = re.compile(
    _NOTIFICATION
    + r"(?P<message>(?:Error in argument|Argument) .+"
    + r"|Can't kick or ban a player with a superior or equal group level)$"
)
BANNED = re.compile(_NOTIFICATION + r"Player is now banned until .+$")
UNBANNED = re.compile(_NOTIFICATION + r"Player is now unbanned$")
NOT_BANNED = re.compile(_NOTIFICATION + r"Player was not banned$")

_NOT_IN_A_REASON = frozenset({"Zl", "Zp"})

BAN_REASON_MAX = 200
BAN_DAYS_MAX = 3650
NO_REASON = "No reason given"
"""Sent when an Admin gives no reason: the game requires one (ADR-7 decision 1)."""
PERMANENT_BAN = "1000 year"
"""A permanent ban's duration, as `/hardban` gives (ADR-2), keeping the reason."""


class PlayerAccessError(Exception):
    """A player change that was refused or failed; `code` is the API's error code."""

    code = "PLAYER_COMMAND_FAILED"

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class PlayerNameInvalidError(PlayerAccessError):
    """The name does not follow the game's rule; nothing was sent (422)."""

    code = "PLAYER_NAME_INVALID"

    def __init__(self) -> None:
        super().__init__("A player name has 1 to 16 letters, digits, underscores or hyphens")


class PlayerBanInvalidError(PlayerAccessError):
    """The reason or the number of days is not accepted; nothing was sent (422)."""

    code = "PLAYER_BAN_INVALID"


class PlayerCommandNeedsRunningServerError(PlayerAccessError):
    """The game is not running, or not ready yet; nothing was sent (409)."""

    code = "PLAYER_COMMAND_NEEDS_RUNNING_SERVER"

    def __init__(self) -> None:
        super().__init__("Players can be changed only while the game server is running and ready")


class PlayerNotFoundError(PlayerAccessError):
    """The game found no such player (404)."""

    code = "PLAYER_NOT_FOUND"

    def __init__(self) -> None:
        # An unreachable auth server gives the same reply (ADR-2's findings)
        super().__init__(
            "The game server found no player with that name, on this server or through "
            "the Vintage Story auth server"
        )


class PlayerCommandFailedError(PlayerAccessError):
    """No reply in time, the game stopped meanwhile, or it refused the command (502)."""

    code = "PLAYER_COMMAND_FAILED"


@dataclass(frozen=True)
class KnownPlayer:
    """A player who has joined the server (Story 27.5, ADR-8)."""

    name: str
    uid: str
    last_joined: str
    online: bool
    whitelisted: bool
    banned: bool


@dataclass(frozen=True)
class PlayerChange:
    """The outcome of a change: whether the game changed anything, and the entry the
    game's file shows afterwards (None when removed, or the file has not caught up)."""

    name: str
    changed: bool
    entry: PlayerListEntry | None


class PlayerAccessService:
    """Sends player commands to the game one at a time and reads its player lists."""

    def __init__(
        self,
        replies: ConsoleReplyWatcher,
        send_command: Callable[[str], Awaitable[bool]],
        *,
        playerdata_dir: Path,
        is_ready: Callable[[], bool],
        is_online: Callable[[str], bool] = lambda _name: False,
        timeout: float = PLAYER_COMMAND_TIMEOUT_SECONDS,
        file_wait: float = FILE_WAIT_SECONDS,
    ) -> None:
        self._replies = replies
        self._send_command = send_command
        self._is_ready = is_ready
        self._is_online = is_online
        self._timeout = timeout
        self._file_wait = file_wait
        self._lock = asyncio.Lock()
        self.whitelist = PlayerListFile(playerdata_dir, WHITELIST_FILENAME)
        self.bans = PlayerListFile(playerdata_dir, BANS_FILENAME)
        self.playerdata = PlayerListFile(playerdata_dir, PLAYERDATA_FILENAME)

    def known_players(self) -> list[KnownPlayer]:
        """The players who have joined (FR378), from `playerdata.json`, newest first.

        A player only whitelisted or banned has no join date and is left out (ADR-8
        decision 1). `whitelisted` and `banned` match by UID and count only entries that
        have not expired.

        Raises:
            PlayerFileInvalidError: One of the three files is not the game's format.
        """
        now = self.whitelist.now()
        whitelisted = {e.uid for e in self.whitelist.entries() if not e.expired(now)}
        banned = {e.uid for e in self.bans.entries() if not e.expired(now)}
        players = [
            KnownPlayer(
                name=p.name,
                uid=p.uid,
                last_joined=p.last_joined,
                online=self._is_online(p.name),
                whitelisted=p.uid in whitelisted,
                banned=p.uid in banned,
            )
            for p in self.playerdata.players()
            if p.name and p.last_joined
        ]
        return sorted(players, key=lambda p: _join_order(p.last_joined), reverse=True)

    async def run(self, command: str, patterns: Sequence[re.Pattern[str]]) -> Reply | NoReply:
        """Send `command` once no other player command waits, and wait for its reply.

        Args:
            command: The console command, already checked by the caller.
            patterns: Every reply the command can get, errors included.

        Returns:
            The reply, or why there is none.
        """
        async with self._lock:
            return await self._send_and_wait(command, patterns)

    async def _send_and_wait(
        self, command: str, patterns: Sequence[re.Pattern[str]]
    ) -> Reply | NoReply:
        # Replies count only after the game's echo of this command, so a late reply to a
        # command that timed out is never taken for this one (Story 27.1 review M1)
        return await self._replies.expect(
            patterns,
            lambda: self._send_command(command),
            self._timeout,
            after=echo_of(command),
        )

    async def whitelist_add(self, name: str) -> PlayerChange:
        """Whitelist a player (`/whitelist add`, FR368)."""
        return await self._change(
            "whitelist_add",
            f"/whitelist add {name}",
            name,
            self.whitelist,
            done=WHITELIST_ADDED,
            unchanged=WHITELIST_ALREADY,
            removes=False,
        )

    async def whitelist_remove(self, name: str) -> PlayerChange:
        """Remove a player from the whitelist (`/whitelist remove`, FR369)."""
        return await self._change(
            "whitelist_remove",
            f"/whitelist remove {name}",
            name,
            self.whitelist,
            done=WHITELIST_REMOVED,
            unchanged=WHITELIST_NOT_LISTED,
            removes=True,
        )

    async def ban(self, name: str, reason: str | None, days: int | None) -> PlayerChange:
        """Ban a player (`/ban`, FR376): for `days` days, or permanently without.

        Banning a banned player replaces its until date and reason (ADR-2's findings).

        Raises:
            PlayerBanInvalidError: The reason or the days are not accepted.
        """
        text = _ban_reason(reason)
        duration = PERMANENT_BAN if days is None else f"{_ban_days(days)} day"
        return await self._change(
            "ban", f"/ban {name} {duration} {text}", name, self.bans, done=BANNED, removes=False
        )

    async def unban(self, name: str) -> PlayerChange:
        """Unban a player (`/unban`, FR377)."""
        return await self._change(
            "unban",
            f"/unban {name}",
            name,
            self.bans,
            done=UNBANNED,
            unchanged=NOT_BANNED,
            removes=True,
        )

    async def _change(
        self,
        action: str,
        command: str,
        name: str,
        file: PlayerListFile,
        *,
        done: re.Pattern[str],
        unchanged: re.Pattern[str] | None = None,
        removes: bool,
    ) -> PlayerChange:
        if PLAYER_NAME.fullmatch(name) is None:
            raise PlayerNameInvalidError()
        if not self._is_ready():
            raise PlayerCommandNeedsRunningServerError()
        # The lock is held until the file has caught up, so another change's rewrite is
        # never taken for this one's (Story 27.2 review M1)
        async with self._lock:
            before = file.modified()
            expected = [done] if unchanged is None else [done, unchanged]
            reply = await self._send_and_wait(command, [*expected, NO_SUCH_PLAYER, OTHER_ERROR])
            if reply == "not_sent":
                raise PlayerCommandNeedsRunningServerError()
            if not isinstance(reply, Reply):
                logger.warning("player_command_no_reply", action=action, outcome=reply)
                raise PlayerCommandFailedError(
                    "The game server did not answer in time"
                    if reply == "timed_out"
                    else "The game server stopped before it answered"
                )
            if reply.pattern is NO_SUCH_PLAYER:
                logger.info("player_command_done", action=action, outcome="not_found")
                raise PlayerNotFoundError()
            if reply.pattern is OTHER_ERROR:
                logger.warning("player_command_refused", action=action)
                raise PlayerCommandFailedError(
                    f"The game server refused the change: {reply.match.group('message')}"
                )
            changed = reply.pattern is done
            if changed:
                await self._wait_for_file(file, before)
            # A removal the game confirmed has no entry, even if the file is late (review M2)
            entry = None if changed and removes else await self._find(file, name)
        logger.info(
            "player_command_done", action=action, outcome="changed" if changed else "unchanged"
        )
        return PlayerChange(name=name, changed=changed, entry=entry)

    async def _find(self, file: PlayerListFile, name: str) -> PlayerListEntry | None:
        """The entry, read once more after a moment if the game was still writing the
        file (Story 27.2 review L2)."""
        try:
            return file.find(name)
        except PlayerFileInvalidError:
            await asyncio.sleep(_REREAD_SECONDS)
            return file.find(name)

    async def _wait_for_file(self, file: PlayerListFile, before: int | None) -> None:
        """Wait until the game has rewritten the file, at most `file_wait` seconds."""
        loop = asyncio.get_running_loop()
        deadline = loop.time() + self._file_wait
        while file.modified() == before and loop.time() < deadline:
            await asyncio.sleep(_FILE_POLL_SECONDS)


def _ban_reason(reason: str | None) -> str:
    """The reason to send: one line, at most 200 characters; the default when empty."""
    if reason is None or reason.strip() == "":
        return NO_REASON
    text = reason.strip()
    if len(text) > BAN_REASON_MAX:
        raise PlayerBanInvalidError(f"A ban reason has at most {BAN_REASON_MAX} characters")
    # A control character (a newline above all) could end the command line early; a line
    # or paragraph separator could make one look like two where it is shown (review L1)
    if any(
        unicodedata.category(c) in _NOT_IN_A_REASON or unicodedata.category(c)[0] == "C"
        for c in text
    ):
        raise PlayerBanInvalidError("A ban reason is one line of text")
    return text


def _ban_days(days: int) -> int:
    if isinstance(days, bool) or not 1 <= days <= BAN_DAYS_MAX:
        raise PlayerBanInvalidError(f"A ban lasts 1 to {BAN_DAYS_MAX} days, or is permanent")
    return days


_JOIN_FORMATS = ("%m/%d/%Y %H:%M", "%m/%d/%Y %H:%M:%S")
"""The game's `MM/dd/yyyy HH:mm` (1.22.7), and the same with seconds, which its console
replies carry, in case a later version writes them (Story 27.5 review L2)."""


def _join_order(last_joined: str) -> tuple[int, str]:
    """A sort key for the game's join date; a date in another form sorts last."""
    for form in _JOIN_FORMATS:
        try:
            return (1, datetime.strptime(last_joined, form).isoformat())
        except ValueError:
            continue
    return (0, last_joined)
