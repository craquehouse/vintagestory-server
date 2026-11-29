"""Player commands run one at a time (Story 27.1, FR373, Epic 27 ADR-1)."""

import asyncio
import re
from collections.abc import Awaitable, Callable
from pathlib import Path

import pytest

from vintagestory_api.config import Settings
from vintagestory_api.services.console_replies import ConsoleReplyWatcher, Reply
from vintagestory_api.services.player_access import (
    PLAYER_COMMAND_TIMEOUT_SECONDS,
    PlayerAccessService,
    PlayerCommandNeedsRunningServerError,
)
from vintagestory_api.services.server import ServerService

pytestmark = pytest.mark.asyncio

ADDED = re.compile(r"^[^\[]*\[Server Notification\] Player is now whitelisted until (?P<until>.+)$")
REMOVED = re.compile(r"^[^\[]*\[Server Notification\] Player is now removed from the whitelist$")
ADDED_LINE = "29.11.2026 18:48:50 [Server Notification] Player is now whitelisted until 11/29/2076"
REMOVED_LINE = "29.11.2026 18:49:07 [Server Notification] Player is now removed from the whitelist"


def service_for(
    replies: ConsoleReplyWatcher,
    send: Callable[[str], Awaitable[bool]],
    *,
    timeout: float = PLAYER_COMMAND_TIMEOUT_SECONDS,
) -> PlayerAccessService:
    """`run` touches no file and checks no readiness (the whitelist tests are in
    test_players_whitelist.py)."""
    return PlayerAccessService(
        replies, send, playerdata_dir=Path("/nonexistent"), is_ready=lambda: True, timeout=timeout
    )


def echo(command: str) -> str:
    """The line the game prints before handling a command (Epic 27 ADR-2)."""
    return f"29.11.2026 18:48:50 [Server Notification] Handling Console Command {command}"


class Recorder:
    def __init__(self) -> None:
        self.sent: list[str] = []
        self.event = asyncio.Event()

    async def send(self, command: str) -> bool:
        self.sent.append(command)
        self.event.set()
        return True


async def settle() -> None:
    for _ in range(5):
        await asyncio.sleep(0)


async def test_a_second_command_waits_for_the_first_reply() -> None:
    replies = ConsoleReplyWatcher()
    game = Recorder()
    service = service_for(replies, game.send, timeout=5.0)

    first = asyncio.create_task(service.run("/whitelist add a", [ADDED]))
    second = asyncio.create_task(service.run("/whitelist remove b", [REMOVED]))
    await settle()
    assert game.sent == ["/whitelist add a"]

    replies.observe(echo("/whitelist add a"))
    replies.observe(ADDED_LINE)
    assert isinstance(await first, Reply)
    await settle()
    assert game.sent == ["/whitelist add a", "/whitelist remove b"]

    replies.observe(echo("/whitelist remove b"))
    replies.observe(REMOVED_LINE)
    assert isinstance(await second, Reply)


async def test_a_second_command_waits_for_the_first_timeout() -> None:
    replies = ConsoleReplyWatcher()
    game = Recorder()
    service = service_for(replies, game.send, timeout=0.05)

    first = asyncio.create_task(service.run("/whitelist add a", [ADDED]))
    second = asyncio.create_task(service.run("/whitelist remove b", [REMOVED]))
    await settle()
    assert game.sent == ["/whitelist add a"]

    assert await first == "timed_out"
    assert await second == "timed_out"
    assert game.sent == ["/whitelist add a", "/whitelist remove b"]


async def test_a_cancelled_caller_releases_the_lock() -> None:
    replies = ConsoleReplyWatcher()
    game = Recorder()
    service = service_for(replies, game.send, timeout=5.0)

    first = asyncio.create_task(service.run("/whitelist add a", [ADDED]))
    await game.event.wait()
    first.cancel()
    with pytest.raises(asyncio.CancelledError):
        await first

    second = asyncio.create_task(service.run("/whitelist remove b", [REMOVED]))
    await settle()
    assert game.sent == ["/whitelist add a", "/whitelist remove b"]
    replies.observe(echo("/whitelist remove b"))
    replies.observe(REMOVED_LINE)
    assert isinstance(await second, Reply)


async def test_a_reply_before_the_echo_is_not_this_commands() -> None:
    """Story 27.1 review M1: a late reply to a timed-out command, printed before the
    next command's echo, is not taken for the next command's reply."""
    replies = ConsoleReplyWatcher()
    game = Recorder()
    service = service_for(replies, game.send, timeout=0.05)
    assert await service.run("/whitelist add a", [ADDED]) == "timed_out"

    service = service_for(replies, game.send, timeout=5.0)
    second = asyncio.create_task(service.run("/whitelist add b", [ADDED]))
    await settle()
    assert replies.observe(ADDED_LINE) is False  # the first command's late reply
    await settle()
    assert not second.done()

    replies.observe(echo("/whitelist add b"))
    assert replies.observe(ADDED_LINE) is True
    assert isinstance(await second, Reply)


async def test_another_commands_echo_does_not_arm_the_wait() -> None:
    replies = ConsoleReplyWatcher()
    game = Recorder()
    service = service_for(replies, game.send, timeout=5.0)
    task = asyncio.create_task(service.run("/whitelist add b", [ADDED]))
    await settle()

    replies.observe(echo("/whitelist add a"))
    assert replies.observe(ADDED_LINE) is False
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task


async def test_a_stopped_game_answers_at_once() -> None:
    replies = ConsoleReplyWatcher()

    async def not_running(command: str) -> bool:
        return False

    service = service_for(replies, not_running)

    assert await service.run("/whitelist add a", [ADDED]) == "not_sent"


async def test_the_server_runs_player_commands(tmp_path: Path) -> None:
    """The server's service sends through `send_command`, so a stopped game answers at once."""
    server = ServerService(Settings(data_dir=tmp_path, api_key_admin="test-admin-key"))
    try:
        assert await server.player_access.run("/whitelist add a", [ADDED]) == "not_sent"
        # Story 27.2: no game process, so no change is even tried
        assert not server.game_ready
        with pytest.raises(PlayerCommandNeedsRunningServerError):
            await server.player_access.whitelist_add("a")
        assert server.player_access.whitelist.path == (
            tmp_path / "serverdata" / "Playerdata" / "playerswhitelisted.json"
        )
    finally:
        await server.close()
    # Long enough for the game to ask the auth server first (ADR-1 decision 4)
    assert PLAYER_COMMAND_TIMEOUT_SECONDS == 10.0
