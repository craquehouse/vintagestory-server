"""Player sessions end whenever the game or the manager ends (Story 30.1, Epic 30 ADR-2).

`ServerService` with a fake game process whose stdout the test writes.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import pytest
from structlog.testing import capture_logs

from vintagestory_api.config import Settings
from vintagestory_api.models.server import ServerState
from vintagestory_api.services import mods as mods_module
from vintagestory_api.services.player_history import PlayerHistoryEntry
from vintagestory_api.services.server import ServerService
from vintagestory_api.services.worlds import active_world

from .test_pending_config_edits_lifecycle import FakeGameProcess, run_until

NAME = "ExamplePlayer"
UID = "qX/7+example=="
ADDRESS = "203.0.113.5:42420"
JOIN = f"13.12.2026 10:00:00 [Server Event] {NAME} {ADDRESS} joins."
LEAVE = f"13.12.2026 10:05:00 [Server Event] Player {NAME} left."


class Output:
    """The game's stdout: lines the test says, until the end."""

    def __init__(self) -> None:
        self._lines: asyncio.Queue[bytes] = asyncio.Queue()

    def say(self, line: str) -> None:
        self._lines.put_nowait(f"{line}\n".encode())

    def end(self) -> None:
        self._lines.put_nowait(b"")

    async def readline(self) -> bytes:
        return await self._lines.get()


class TalkingGame(FakeGameProcess):
    def __init__(self) -> None:
        super().__init__()
        self.output = Output()
        self.stdout: Any = self.output


class Game:
    """Starts fake games; `clock` is the manager's clock in the recorder."""

    def __init__(self, service: ServerService, settings: Settings) -> None:
        self.service = service
        self.settings = settings
        self.now = datetime(2026, 12, 13, 15, 0, tzinfo=UTC)
        self.processes: list[TalkingGame] = []

    @property
    def process(self) -> TalkingGame:
        return self.processes[-1]

    async def spawn(self, *args: object, **kwargs: object) -> TalkingGame:
        self.processes.append(TalkingGame())
        return self.process

    def forward(self, minutes: int) -> None:
        self.now += timedelta(minutes=minutes)

    async def join(self) -> None:
        self.process.output.say(JOIN)
        await run_until(lambda: self.service.players_online == 1)

    async def player(self) -> PlayerHistoryEntry:
        [player] = (await self.service.player_history.read()).players
        return player

    def saved(self) -> dict[str, Any]:
        path = active_world(self.settings).state_dir / "players" / "history.json"
        return json.loads(path.read_text())


@pytest.fixture
async def game(
    installed_service: ServerService, installed_settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> Game:
    """A running game, nobody online."""
    monkeypatch.setattr(mods_module, "_restart_state", None)
    monkeypatch.setattr(mods_module, "_mod_service", MagicMock())
    monkeypatch.setattr("vintagestory_api.routers.health.get_disk_space_data", lambda: None)
    (active_world(installed_settings).data_dir / "serverconfig.json").write_text("{}")
    playerdata = active_world(installed_settings).data_dir / "Playerdata"
    playerdata.mkdir()
    (playerdata / "playerdata.json").write_text(
        json.dumps([{"PlayerUID": UID, "LastKnownPlayername": NAME, "LastJoinDate": None}])
    )
    game = Game(installed_service, installed_settings)
    monkeypatch.setattr(asyncio, "create_subprocess_exec", game.spawn)
    monkeypatch.setattr(installed_service.player_history, "_now", lambda: game.now)
    await installed_service.start_server()
    return game


def state(game: Game) -> ServerState:
    return game.service.get_server_status().state


async def test_join_and_leave_lines_make_a_session(game: Game) -> None:
    await game.join()
    game.forward(5)
    player = await game.player()
    assert (player.uid, player.online, player.total_seconds) == (UID, True, 300)

    game.process.output.say(LEAVE)
    await run_until(lambda: game.service.players_online == 0)
    game.forward(60)

    player = await game.player()
    assert (player.uid, player.online, player.total_seconds) == (UID, False, 300)


async def stop(game: Game) -> None:
    await game.service.stop_server()


async def exit_by_itself(game: Game, code: int = 0) -> None:
    game.process.exit(code)
    monitor = game.service._monitor_task
    assert monitor is not None
    await monitor


async def crash(game: Game) -> None:
    await exit_by_itself(game, 134)


async def crash_then_start(game: Game) -> None:
    """Started before the monitor has seen the exit."""
    game.process.exit(134)
    await game.service.start_server()


async def restart(game: Game) -> None:
    await game.service.restart_server()


async def failed_stop(game: Game) -> None:
    """The stop fails after the process has ended."""

    def signal(_: int) -> None:
        game.process.returncode = 3
        raise ProcessLookupError("process already exited")

    game.process.on_signal = signal
    with pytest.raises(RuntimeError):
        await game.service.stop_server()


async def api_shutdown(game: Game) -> None:
    await game.service.stop_for_api_shutdown()


async def api_shutdown_with_a_game_that_cannot_be_stopped(game: Game) -> None:
    def refuse(_: int) -> None:
        raise PermissionError("Operation not permitted")

    game.process.on_signal = refuse
    await game.service.stop_for_api_shutdown()
    # It still runs and writes lines while the manager ends
    game.process.output.say(LEAVE)
    game.process.output.say(JOIN)
    await asyncio.sleep(0.02)


@pytest.mark.parametrize(
    "end",
    [
        stop,
        exit_by_itself,
        crash,
        crash_then_start,
        restart,
        failed_stop,
        api_shutdown,
        api_shutdown_with_a_game_that_cannot_be_stopped,
    ],
)
async def test_every_end_closes_the_session(game: Game, end: Callable[[Game], Any]) -> None:
    """AC 2: time played never grows while nothing runs."""
    await game.join()
    game.forward(5)

    await end(game)
    game.forward(60 * 24)

    player = await game.player()
    assert (player.online, player.session_count, player.total_seconds) == (False, 1, 300)
    assert game.saved()["open"] == []


async def test_the_shutdown_returns_once_the_session_is_on_disk(game: Game) -> None:
    """Nothing runs after it: no read, no heartbeat."""
    await game.join()
    game.forward(5)

    await game.service.stop_for_api_shutdown()

    saved = game.saved()
    assert saved["open"] == []
    assert [(p["uid"], p["total_seconds"]) for p in saved["players"]] == [(UID, 300)]


async def test_a_join_line_drained_after_the_exit_opens_no_session(game: Game) -> None:
    """The reader outlives the process until its pipe is empty."""
    await crash(game)
    game.process.output.say(JOIN)
    await run_until(lambda: JOIN in game.service.console_buffer.get_history())
    game.forward(60)

    assert (await game.service.player_history.read()).players == []


async def test_a_failed_stop_of_a_live_game_keeps_the_session_open(game: Game) -> None:
    await game.join()

    def refuse(_: int) -> None:
        raise PermissionError("Operation not permitted")

    game.process.on_signal = refuse
    with pytest.raises(RuntimeError):
        await game.service.stop_server()
    game.forward(5)

    player = await game.player()
    assert (player.online, player.total_seconds) == (True, 300)
    game.process.on_signal = None


async def test_an_unusable_state_directory_leaves_the_game_alone(game: Game) -> None:
    """AC 7: the count, the console and the stop work, and nothing personal is logged."""
    state_dir: Path = active_world(game.settings).state_dir
    state_dir.parent.mkdir(parents=True, exist_ok=True)
    state_dir.write_text("a file, not a directory")

    with capture_logs() as logs:
        await game.join()
        assert (await game.player()).online is True
        game.process.output.say("another line")
        await run_until(lambda: "another line" in game.service.console_buffer.get_history())
        await game.service.stop_server()

    assert state(game) == ServerState.INSTALLED
    assert "player_history_save_failed" in {log["event"] for log in logs}
    for secret in (NAME, UID, ADDRESS, "203.0.113"):
        assert secret not in repr(logs)
