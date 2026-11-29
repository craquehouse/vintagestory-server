"""The whitelist, read from the game's file and changed through the game (Story 27.2)."""

import asyncio
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient
from structlog.testing import capture_logs

from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.routers.players import get_player_access
from vintagestory_api.services.console_replies import ConsoleReplyWatcher
from vintagestory_api.services.player_access import (
    PlayerAccessService,
    PlayerCommandFailedError,
    PlayerCommandNeedsRunningServerError,
    PlayerNameInvalidError,
    PlayerNotFoundError,
)
from vintagestory_api.services.player_lists import PlayerFileInvalidError, PlayerListFile

UID = "HomHcj0+AX3S1TMFgraEwlLD"
NOTE = "29.11.2026 18:48:50 [Server Notification] "
ADDED = NOTE + "Player is now whitelisted until 11/29/2076 18:48:50"
ALREADY = NOTE + "Player is already whitelisted"
REMOVED = NOTE + "Player is now removed from the whitelist"
NOT_LISTED = NOTE + "Player is not whitelisted"
UNKNOWN = NOTE + "Error in argument 1 (player): No player with name or uid 'nobody' exists"
OTHER = NOTE + "Argument 1 (player) is missing"


def entry(name: str, until: str = "2076-11-29T18:49:19.6517611+00:00") -> dict[str, Any]:
    return {
        "PlayerUID": UID,
        "PlayerName": name,
        "UntilDate": until,
        "Reason": None,
        "IssuedByPlayerName": "Console",
    }


class FakeGame:
    """Answers each command with its echo and the queued reply; can rewrite the file."""

    def __init__(self, replies: ConsoleReplyWatcher, whitelist: Path) -> None:
        self.replies = replies
        self.whitelist = whitelist
        self.sent: list[str] = []
        self.running = True
        self.reply: str | None = None
        self.writes: list[dict[str, Any]] | None = None
        self.writes_for: dict[str, list[dict[str, Any]]] = {}
        self.write_delay = 0.05

    async def send(self, command: str) -> bool:
        if not self.running:
            return False
        self.sent.append(command)
        loop = asyncio.get_running_loop()
        loop.call_soon(self.replies.observe, f"{NOTE}Handling Console Command {command}")
        if self.reply is not None:
            loop.call_soon(self.replies.observe, self.reply)
        entries = self.writes_for.get(command, self.writes)
        if entries is not None:
            loop.call_later(self.write_delay, lambda: self.write_file(entries))
        return True

    def write_file(self, entries: list[dict[str, Any]]) -> None:
        self.whitelist.parent.mkdir(parents=True, exist_ok=True)
        self.whitelist.write_text(json.dumps(entries))


@pytest.fixture
def playerdata(tmp_path: Path) -> Path:
    return tmp_path / "serverdata" / "Playerdata"


@pytest.fixture
def replies() -> ConsoleReplyWatcher:
    return ConsoleReplyWatcher()


@pytest.fixture
def game(replies: ConsoleReplyWatcher, playerdata: Path) -> FakeGame:
    return FakeGame(replies, playerdata / "playerswhitelisted.json")


@pytest.fixture
def ready() -> dict[str, bool]:
    return {"ready": True}


@pytest.fixture
def access(
    replies: ConsoleReplyWatcher, game: FakeGame, playerdata: Path, ready: dict[str, bool]
) -> PlayerAccessService:
    return PlayerAccessService(
        replies,
        game.send,
        playerdata_dir=playerdata,
        is_ready=lambda: ready["ready"],
        timeout=0.5,
        file_wait=0.5,
    )


def write_whitelist(playerdata: Path, entries: list[dict[str, Any]] | str) -> None:
    playerdata.mkdir(parents=True, exist_ok=True)
    text = entries if isinstance(entries, str) else json.dumps(entries)
    (playerdata / "playerswhitelisted.json").write_text(text)


class TestReading:
    def test_no_file_is_an_empty_list(self, playerdata: Path) -> None:
        assert PlayerListFile(playerdata, "playerswhitelisted.json").entries() == []

    def test_entries_and_expiry(self, playerdata: Path) -> None:
        write_whitelist(
            playerdata,
            [entry("CraqueHead"), {**entry("old", "2020-01-01T00:00:00+00:00"), "PlayerUID": "x"}],
        )
        file = PlayerListFile(playerdata, "playerswhitelisted.json")

        [current, old] = file.entries()

        assert (current.name, current.uid) == ("CraqueHead", UID)
        assert not current.expired(file.now())
        assert old.expired(file.now())

    def test_a_byte_order_mark_is_accepted(self, playerdata: Path) -> None:
        playerdata.mkdir(parents=True)
        (playerdata / "playerswhitelisted.json").write_text(
            "﻿" + json.dumps([entry("a")]), encoding="utf-8"
        )

        assert [
            e.name for e in PlayerListFile(playerdata, "playerswhitelisted.json").entries()
        ] == ["a"]

    def test_find_ignores_letter_case(self, playerdata: Path) -> None:
        write_whitelist(playerdata, [entry("CraqueHead")])
        found = PlayerListFile(playerdata, "playerswhitelisted.json").find("craquehead")

        assert found is not None and found.name == "CraqueHead"

    @pytest.mark.parametrize("text", ["not json", '{"a": 1}', '[{"PlayerName": "a"}]', "[1]"])
    def test_an_invalid_file_is_refused(self, playerdata: Path, text: str) -> None:
        write_whitelist(playerdata, text)

        with capture_logs() as logs, pytest.raises(PlayerFileInvalidError):
            PlayerListFile(playerdata, "playerswhitelisted.json").entries()
        assert [log["event"] for log in logs] == ["player_file_invalid"]


@pytest.mark.asyncio
class TestChanging:
    async def test_add_waits_for_the_file_and_returns_the_entry(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        game.reply = ADDED
        game.writes = [entry("CraqueHead")]

        change = await access.whitelist_add("CraqueHead")

        assert game.sent == ["/whitelist add CraqueHead"]
        assert change.changed is True
        assert change.entry is not None and change.entry.uid == UID

    async def test_add_answers_without_the_entry_when_the_file_lags(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        game.reply = ADDED

        change = await access.whitelist_add("someone")

        assert change.changed is True
        assert change.entry is None

    async def test_already_listed_is_unchanged(
        self, access: PlayerAccessService, game: FakeGame, playerdata: Path
    ) -> None:
        write_whitelist(playerdata, [entry("someone")])
        game.reply = ALREADY

        change = await access.whitelist_add("someone")

        assert change.changed is False
        assert change.entry is not None

    async def test_remove(
        self, access: PlayerAccessService, game: FakeGame, playerdata: Path
    ) -> None:
        write_whitelist(playerdata, [entry("someone")])
        game.reply = REMOVED
        game.writes = []

        change = await access.whitelist_remove("someone")

        assert game.sent == ["/whitelist remove someone"]
        assert (change.changed, change.entry) == (True, None)

    async def test_remove_not_listed_is_unchanged(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        game.reply = NOT_LISTED

        change = await access.whitelist_remove("someone")

        assert (change.changed, change.entry) == (False, None)

    async def test_an_unknown_player(self, access: PlayerAccessService, game: FakeGame) -> None:
        game.reply = UNKNOWN

        with pytest.raises(PlayerNotFoundError):
            await access.whitelist_add("nobody")

    async def test_another_game_error_is_a_failure(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        game.reply = OTHER

        with pytest.raises(PlayerCommandFailedError, match="Argument 1 \\(player\\) is missing"):
            await access.whitelist_add("someone")

    async def test_no_reply_is_a_failure(self, access: PlayerAccessService, game: FakeGame) -> None:
        with pytest.raises(PlayerCommandFailedError, match="did not answer in time"):
            await access.whitelist_add("someone")

    @pytest.mark.parametrize(
        "name", ["", "a" * 17, "two words", "a;b", "a\n/stop", "abc\n", "naïve", "../x", "a​"]
    )
    async def test_an_invalid_name_sends_nothing(
        self, access: PlayerAccessService, game: FakeGame, name: str
    ) -> None:
        with pytest.raises(PlayerNameInvalidError):
            await access.whitelist_add(name)
        assert game.sent == []

    async def test_not_ready_sends_nothing(
        self, access: PlayerAccessService, game: FakeGame, ready: dict[str, bool]
    ) -> None:
        ready["ready"] = False

        with pytest.raises(PlayerCommandNeedsRunningServerError):
            await access.whitelist_add("someone")
        assert game.sent == []

    async def test_a_game_that_stopped_is_not_running(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        game.running = False

        with pytest.raises(PlayerCommandNeedsRunningServerError):
            await access.whitelist_add("someone")

    async def test_a_confirmed_removal_has_no_entry_while_the_file_lags(
        self, access: PlayerAccessService, game: FakeGame, playerdata: Path
    ) -> None:
        """Review M2: the game said removed; the file still listing them is stale."""
        write_whitelist(playerdata, [entry("someone")])
        game.reply = REMOVED

        change = await access.whitelist_remove("someone")

        assert (change.changed, change.entry) == (True, None)

    async def test_concurrent_changes_each_wait_for_their_own_write(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        """Review M1: the second change does not take the first one's rewrite for its own."""
        game.reply = ADDED
        game.write_delay = 0.1
        game.writes_for = {
            "/whitelist add Abe": [entry("Abe")],
            "/whitelist add Bea": [entry("Abe"), {**entry("Bea"), "PlayerUID": "b"}],
        }

        first, second = await asyncio.gather(
            access.whitelist_add("Abe"), access.whitelist_add("Bea")
        )

        assert first.entry is not None and first.entry.name == "Abe"
        assert second.entry is not None and second.entry.name == "Bea"

    async def test_a_file_caught_mid_write_is_read_again(
        self, access: PlayerAccessService, game: FakeGame, playerdata: Path
    ) -> None:
        """Review L2: a torn read right after the rewrite is retried once."""
        torn: list[str] = []

        class TornGame(FakeGame):
            def write_file(self, entries: list[dict[str, Any]]) -> None:
                self.whitelist.parent.mkdir(parents=True, exist_ok=True)
                self.whitelist.write_text('[{"PlayerUID": "')
                torn.append("torn")
                asyncio.get_running_loop().call_later(
                    0.1, lambda: FakeGame.write_file(self, entries)
                )

        torn_game = TornGame(game.replies, game.whitelist)
        torn_game.reply = ADDED
        torn_game.writes = [entry("someone")]
        retried = PlayerAccessService(
            game.replies,
            torn_game.send,
            playerdata_dir=playerdata,
            is_ready=lambda: True,
            timeout=0.5,
            file_wait=0.5,
        )

        change = await retried.whitelist_add("someone")

        assert torn == ["torn"]
        assert change.entry is not None and change.entry.name == "someone"

    async def test_no_name_or_uid_is_logged(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        game.reply = ADDED
        game.writes = [entry("Secretname")]

        with capture_logs() as logs:
            await access.whitelist_add("Secretname")
            game.reply = UNKNOWN
            with pytest.raises(PlayerNotFoundError):
                await access.whitelist_add("Secretname")

        assert logs, "the changes are logged"
        assert "Secretname" not in repr(logs)
        assert UID not in repr(logs)


@pytest.fixture
def client(tmp_path: Path, access: PlayerAccessService) -> Iterator[TestClient]:
    settings = Settings(
        api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY, data_dir=tmp_path
    )
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_player_access] = lambda: access
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


ADMIN = {"X-API-Key": TEST_ADMIN_KEY}
MONITOR = {"X-API-Key": TEST_MONITOR_KEY}
URL = "/api/v1alpha1/players/whitelist"


class TestRoutes:
    def test_any_role_reads(self, client: TestClient, playerdata: Path) -> None:
        write_whitelist(playerdata, [entry("CraqueHead")])

        for headers in (ADMIN, MONITOR):
            response = client.get(URL, headers=headers)
            assert response.status_code == 200
            assert response.json()["data"] == {
                "entries": [{"name": "CraqueHead", "uid": UID, "expired": False}]
            }

    def test_reading_needs_a_key(self, client: TestClient) -> None:
        assert client.get(URL).status_code == 401

    def test_an_invalid_file(self, client: TestClient, playerdata: Path) -> None:
        write_whitelist(playerdata, "nope")

        response = client.get(URL, headers=ADMIN)

        assert response.status_code == 502
        assert response.json()["detail"]["code"] == "PLAYER_FILE_INVALID"

    def test_add(self, client: TestClient, game: FakeGame) -> None:
        game.reply = ADDED
        game.writes = [entry("CraqueHead")]

        response = client.post(URL, headers=ADMIN, json={"name": "CraqueHead"})

        assert response.status_code == 200
        assert response.json()["data"] == {
            "name": "CraqueHead",
            "changed": True,
            "entry": {"name": "CraqueHead", "uid": UID, "expired": False},
        }

    def test_remove(self, client: TestClient, game: FakeGame, playerdata: Path) -> None:
        write_whitelist(playerdata, [entry("someone")])
        game.reply = REMOVED
        game.writes = []

        response = client.delete(f"{URL}/someone", headers=ADMIN)

        assert response.status_code == 200
        assert response.json()["data"] == {"name": "someone", "changed": True, "entry": None}

    @pytest.mark.parametrize(
        ("setup", "status", "code"),
        [
            ("unknown", 404, "PLAYER_NOT_FOUND"),
            ("stopped", 409, "PLAYER_COMMAND_NEEDS_RUNNING_SERVER"),
            ("silent", 502, "PLAYER_COMMAND_FAILED"),
        ],
    )
    def test_refusals(
        self,
        client: TestClient,
        game: FakeGame,
        ready: dict[str, bool],
        setup: str,
        status: int,
        code: str,
    ) -> None:
        if setup == "unknown":
            game.reply = UNKNOWN
        if setup == "stopped":
            ready["ready"] = False

        response = client.post(URL, headers=ADMIN, json={"name": "nobody"})

        assert response.status_code == status
        assert response.json()["detail"]["code"] == code

    def test_an_invalid_name(self, client: TestClient, game: FakeGame) -> None:
        response = client.post(URL, headers=ADMIN, json={"name": "a b"})

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "PLAYER_NAME_INVALID"
        assert game.sent == []

    def test_already_listed(self, client: TestClient, game: FakeGame, playerdata: Path) -> None:
        write_whitelist(playerdata, [entry("CraqueHead")])
        game.reply = ALREADY

        response = client.post(URL, headers=ADMIN, json={"name": "craquehead"})

        assert response.status_code == 200
        assert response.json()["data"]["changed"] is False
        assert response.json()["data"]["entry"]["name"] == "CraqueHead"

    @pytest.mark.parametrize("path", ["a%20b", "abc%0A", "a%3Bb", "na%C3%AFve"])
    def test_an_invalid_name_in_the_path(
        self, client: TestClient, game: FakeGame, path: str
    ) -> None:
        response = client.delete(f"{URL}/{path}", headers=ADMIN)

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "PLAYER_NAME_INVALID"
        assert game.sent == []

    def test_monitor_cannot_change(self, client: TestClient, game: FakeGame) -> None:
        assert client.post(URL, headers=MONITOR, json={"name": "a"}).status_code == 403
        assert client.delete(f"{URL}/a", headers=MONITOR).status_code == 403
        assert game.sent == []
