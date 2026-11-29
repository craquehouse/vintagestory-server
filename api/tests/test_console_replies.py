"""Waiting for the game's reply to a console command (Story 27.1, Epic 27 ADR-1)."""

import asyncio
import re

import pytest

from vintagestory_api.services.console_replies import ConsoleReplyWatcher, Reply, echo_of

pytestmark = pytest.mark.asyncio

ADDED = re.compile(r"^[^\[]*\[Server Notification\] Player is now whitelisted until (?P<until>.+)$")
ALREADY = re.compile(r"^[^\[]*\[Server Notification\] Player is already whitelisted$")
REMOVED = re.compile(r"^[^\[]*\[Server Notification\] Player is now removed from the whitelist$")

ADDED_LINE = (
    "29.11.2026 18:48:50 [Server Notification] Player is now whitelisted until 11/29/2076 18:48:50"
)
ALREADY_LINE = "29.11.2026 18:48:54 [Server Notification] Player is already whitelisted"
REMOVED_LINE = "29.11.2026 18:49:07 [Server Notification] Player is now removed from the whitelist"
HANDLING_LINE = (
    "29.11.2026 18:48:50 [Server Notification] Handling Console Command /whitelist add someone"
)


class FakeGame:
    """Sends commands; `answer` queues the lines the game prints after the next command."""

    def __init__(self, watcher: ConsoleReplyWatcher, *, running: bool = True) -> None:
        self.watcher = watcher
        self.running = running
        self.sent = 0
        self._answers: list[list[str]] = []

    def answer(self, *lines: str) -> None:
        self._answers.append(list(lines))

    async def send(self) -> bool:
        if not self.running:
            return False
        self.sent += 1
        if self._answers:
            lines = self._answers.pop(0)
            loop = asyncio.get_running_loop()
            loop.call_soon(lambda: [self.watcher.observe(line) for line in lines])
        return True


async def settle() -> None:
    for _ in range(5):
        await asyncio.sleep(0)


class TestExpect:
    async def test_resolves_on_a_matching_line_after_the_command(self) -> None:
        watcher = ConsoleReplyWatcher()
        game = FakeGame(watcher)
        game.answer(HANDLING_LINE, ADDED_LINE)

        reply = await watcher.expect([ADDED, ALREADY], game.send, 1.0)

        assert isinstance(reply, Reply)
        assert reply.pattern is ADDED
        assert reply.match.group("until") == "11/29/2076 18:48:50"
        assert watcher.waiting == 0

    async def test_says_which_pattern_matched(self) -> None:
        watcher = ConsoleReplyWatcher()
        game = FakeGame(watcher)
        game.answer(ALREADY_LINE)

        reply = await watcher.expect([ADDED, ALREADY], game.send, 1.0)

        assert isinstance(reply, Reply)
        assert reply.pattern is ALREADY

    async def test_a_line_before_the_command_does_not_count(self) -> None:
        watcher = ConsoleReplyWatcher()
        assert watcher.observe(ADDED_LINE) is False

        game = FakeGame(watcher)
        assert await watcher.expect([ADDED], game.send, 0.05) == "timed_out"

    async def test_other_lines_are_left_alone(self) -> None:
        watcher = ConsoleReplyWatcher()
        game = FakeGame(watcher)
        game.answer(HANDLING_LINE, REMOVED_LINE)

        assert await watcher.expect([ADDED], game.send, 0.05) == "timed_out"

    async def test_no_reply_in_time(self) -> None:
        watcher = ConsoleReplyWatcher()
        game = FakeGame(watcher)

        assert await watcher.expect([ADDED], game.send, 0.05) == "timed_out"
        assert watcher.waiting == 0

    async def test_a_command_that_cannot_be_sent(self) -> None:
        watcher = ConsoleReplyWatcher()
        game = FakeGame(watcher, running=False)

        assert await watcher.expect([ADDED], game.send, 1.0) == "not_sent"
        assert watcher.waiting == 0

    async def test_reset_ends_every_wait(self) -> None:
        watcher = ConsoleReplyWatcher()
        game = FakeGame(watcher)
        first = asyncio.create_task(watcher.expect([ADDED], game.send, 5.0))
        second = asyncio.create_task(watcher.expect([REMOVED], game.send, 5.0))
        await settle()
        assert watcher.waiting == 2

        watcher.reset()

        assert await first == "process_ended"
        assert await second == "process_ended"
        assert watcher.waiting == 0

    async def test_reset_while_sending_ends_the_wait(self) -> None:
        watcher = ConsoleReplyWatcher()

        async def send_then_stop() -> bool:
            watcher.reset()
            return True

        assert await watcher.expect([ADDED], send_then_stop, 5.0) == "process_ended"

    async def test_the_oldest_waiter_gets_the_line(self) -> None:
        watcher = ConsoleReplyWatcher()
        game = FakeGame(watcher)
        first = asyncio.create_task(watcher.expect([ADDED], game.send, 5.0))
        second = asyncio.create_task(watcher.expect([ADDED], game.send, 5.0))
        await settle()

        assert watcher.observe(ADDED_LINE) is True
        await settle()
        assert first.done()
        assert not second.done()

        watcher.observe(ADDED_LINE)
        assert isinstance(await first, Reply)
        assert isinstance(await second, Reply)

    async def test_a_line_goes_to_the_waiter_it_answers(self) -> None:
        watcher = ConsoleReplyWatcher()
        game = FakeGame(watcher)
        adding = asyncio.create_task(watcher.expect([ADDED], game.send, 5.0))
        removing = asyncio.create_task(watcher.expect([REMOVED], game.send, 5.0))
        await settle()

        watcher.observe(REMOVED_LINE)
        await settle()

        assert removing.done() and not adding.done()
        watcher.observe(ADDED_LINE)
        assert isinstance(await adding, Reply)

    async def test_a_cancelled_caller_stops_waiting(self) -> None:
        watcher = ConsoleReplyWatcher()
        game = FakeGame(watcher)
        task = asyncio.create_task(watcher.expect([ADDED], game.send, 5.0))
        await settle()

        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

        assert watcher.waiting == 0
        assert watcher.observe(ADDED_LINE) is False


class TestAfterTheEcho:
    """Story 27.1 review M1: `after` makes only lines after the command's echo count."""

    async def test_a_line_before_the_echo_is_not_the_reply(self) -> None:
        watcher = ConsoleReplyWatcher()
        game = FakeGame(watcher)
        task = asyncio.create_task(
            watcher.expect([ADDED], game.send, 5.0, after=echo_of("/whitelist add someone"))
        )
        await settle()

        assert watcher.observe(ADDED_LINE) is False
        assert watcher.observe(HANDLING_LINE) is False
        assert watcher.observe(ADDED_LINE) is True
        assert isinstance(await task, Reply)

    async def test_the_echo_must_be_of_this_command(self) -> None:
        pattern = echo_of("/whitelist add someone")

        assert pattern.match(HANDLING_LINE) is not None
        assert pattern.match(HANDLING_LINE + "x") is None
        assert pattern.match(HANDLING_LINE.replace("someone", "someone else")) is None
        assert echo_of("/ban a 1 day (x)").match(
            "29.11.2026 [Server Notification] Handling Console Command /ban a 1 day (x)"
        )
        chat = "29.11.2026 [Server Chat] 0 | a: Handling Console Command /whitelist add someone"
        assert pattern.match(chat) is None
