"""Waiting for the game's reply to a console command (Epic 27 ADR-1, Epic 25 ADR-4).

Story 27.1: The Manager Reads the Game's Replies to Player Commands

The game answers a console command on stdout, with no request ID: a reply can only be
recognised by its text. `ConsoleReplyWatcher.expect` registers the reply patterns it is
waiting for *before* the command is sent, sends it, and resolves on the first later
console line matching one of them. `ServerService._read_stream` feeds it every line and
resets it when a game process starts or ends, which ends every wait.

A line goes to the oldest waiter whose patterns match it, since the game answers
commands in the order it receives them (Story 25.3 review L2). Callers whose replies do
not say which request they answer (the player commands, ADR-1 decision 3) send one
command at a time.
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from typing import Literal

NoReply = Literal["not_sent", "timed_out", "process_ended"]
"""Why `expect` has no reply: the command could not be sent (the game is not running),
no matching line came in time, or the game process started or ended meanwhile. These are
non-empty strings, so test for a reply with `isinstance(result, Reply)`, never truth."""


@dataclass(frozen=True)
class Reply:
    """The console line that answered a command."""

    pattern: re.Pattern[str]
    """The pattern that matched, one of those given to `expect`."""

    match: re.Match[str]


@dataclass
class _Waiter:
    patterns: tuple[re.Pattern[str], ...]
    future: asyncio.Future[Reply | None]
    after: re.Pattern[str] | None
    """A line the reply must follow (the game's echo of this command); None: any line."""
    armed: bool


def echo_of(command: str) -> re.Pattern[str]:
    """The line the game prints when it starts handling `command` (ADR-2's recordings):
    `29.11.2026 18:48:50 [Server Notification] Handling Console Command /whitelist add a`."""
    return re.compile(
        r"^[^\[]*\[Server Notification\] Handling Console Command " + re.escape(command) + "$"
    )


class ConsoleReplyWatcher:
    """Resolves waiting commands from the console lines that follow them.

    Callers whose replies can match another caller's (the player commands) go through a
    service that sends one command at a time (`PlayerAccessService`), never through
    `expect` directly.
    """

    def __init__(self) -> None:
        self._waiters: list[_Waiter] = []

    @property
    def waiting(self) -> int:
        """The number of commands waiting for a reply."""
        return len(self._waiters)

    def observe(self, line: str) -> bool:
        """Give one console line to the oldest waiter it answers.

        Returns:
            Whether a waiter took the line.
        """
        for waiter in self._waiters:
            if waiter.future.done():
                continue
            if not waiter.armed:
                if waiter.after is not None and waiter.after.match(line) is not None:
                    waiter.armed = True
                    return False
                continue
            for pattern in waiter.patterns:
                found = pattern.match(line)
                if found is not None:
                    waiter.future.set_result(Reply(pattern=pattern, match=found))
                    return True
        return False

    def reset(self) -> None:
        """A game process starts or ends: every waiting command ends without a reply."""
        for waiter in self._waiters:
            if not waiter.future.done():
                waiter.future.set_result(None)
        self._waiters.clear()

    async def expect(
        self,
        patterns: Sequence[re.Pattern[str]],
        send: Callable[[], Awaitable[bool]],
        timeout: float,
        *,
        after: re.Pattern[str] | None = None,
    ) -> Reply | NoReply:
        """Send a command and wait for the first later line matching one of `patterns`.

        Args:
            patterns: The replies that answer the command.
            send: Sends the command; False when it could not be sent.
            timeout: Seconds to wait for the reply after sending.
            after: Only lines after one matching this count, e.g. `echo_of(command)`:
                a late reply to an earlier command that timed out then comes before this
                command's echo and is not taken for this command's reply (Story 27.1
                review M1).

        Returns:
            The reply, or why there is none.
        """
        waiter = _Waiter(
            patterns=tuple(patterns),
            future=asyncio.get_running_loop().create_future(),
            after=after,
            armed=after is None,
        )
        # Registered before the command is sent, so the reply cannot be missed
        self._waiters.append(waiter)
        try:
            if not await send():
                return "not_sent"
            reply = await asyncio.wait_for(waiter.future, timeout)
        except TimeoutError:
            return "timed_out"
        finally:
            if waiter in self._waiters:
                self._waiters.remove(waiter)
        return "process_ended" if reply is None else reply
