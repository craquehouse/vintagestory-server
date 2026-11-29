"""Player commands sent to the running game, one at a time (Epic 27 ADR-1).

Story 27.1: The Manager Reads the Game's Replies to Player Commands

The game's replies to `/whitelist`, `/ban` and `/unban` do not name the player
("Player is now whitelisted until ...", ADR-2's recorded replies), so two commands in
flight could not be told apart. `PlayerAccessService.run` holds one lock around each
send-and-wait: a second command is sent only after the first's reply or timeout.

The whitelist and ban routes (Stories 27.2 and 27.4) build on it. Nothing here logs a
player name or a command (ADR-4 decision 4).
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Awaitable, Callable, Sequence

from vintagestory_api.services.console_replies import (
    ConsoleReplyWatcher,
    NoReply,
    Reply,
    echo_of,
)

PLAYER_COMMAND_TIMEOUT_SECONDS = 10.0
"""How long a player command waits for its reply; the game may ask the Vintage Story
auth server for a name first (ADR-1 decision 4)."""


class PlayerAccessService:
    """Sends player commands to the game one at a time and returns their replies."""

    def __init__(
        self,
        replies: ConsoleReplyWatcher,
        send_command: Callable[[str], Awaitable[bool]],
        *,
        timeout: float = PLAYER_COMMAND_TIMEOUT_SECONDS,
    ) -> None:
        self._replies = replies
        self._send_command = send_command
        self._timeout = timeout
        self._lock = asyncio.Lock()

    async def run(self, command: str, patterns: Sequence[re.Pattern[str]]) -> Reply | NoReply:
        """Send `command` once no other player command waits, and wait for its reply.

        Args:
            command: The console command, already checked by the caller.
            patterns: Every reply the command can get, errors included.

        Returns:
            The reply, or why there is none.
        """
        async with self._lock:
            # Replies count only after the game's echo of this command, so a late reply
            # to a command that timed out is never taken for this one (review M1)
            return await self._replies.expect(
                patterns,
                lambda: self._send_command(command),
                self._timeout,
                after=echo_of(command),
            )
