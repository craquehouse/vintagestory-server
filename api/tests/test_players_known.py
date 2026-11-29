"""The players who have joined the server (Story 27.5, FR378, Epic 27 ADR-8)."""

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
from vintagestory_api.services.player_access import PlayerAccessService
from vintagestory_api.services.players import PlayerTracker
from vintagestory_api.services.server import ServerService

URL = "/api/v1alpha1/players"


def player(uid: str, name: str | None, last_joined: str | None) -> dict[str, Any]:
    return {
        "PlayerUID": uid,
        "RoleCode": "suplayer",
        "LastKnownPlayername": name,
        "FirstJoinDate": last_joined,
        "LastJoinDate": last_joined,
    }


def listed(uid: str, name: str, until: str = "2076-01-01T00:00:00+00:00") -> dict[str, Any]:
    return {"PlayerUID": uid, "PlayerName": name, "UntilDate": until, "Reason": None}


@pytest.fixture
def playerdata(tmp_path: Path) -> Path:
    path = tmp_path / "Playerdata"
    path.mkdir()
    return path


def write(playerdata: Path, filename: str, entries: list[dict[str, Any]] | str) -> None:
    text = entries if isinstance(entries, str) else json.dumps(entries)
    (playerdata / filename).write_text(text)


@pytest.fixture
def online() -> set[str]:
    return set()


@pytest.fixture
def access(playerdata: Path, online: set[str]) -> PlayerAccessService:
    async def send(command: str) -> bool:
        return False

    return PlayerAccessService(
        ConsoleReplyWatcher(),
        send,
        playerdata_dir=playerdata,
        is_ready=lambda: False,
        is_online=lambda name: name.casefold() in online,
    )


class TestKnownPlayers:
    def test_players_who_joined_newest_first(
        self, access: PlayerAccessService, playerdata: Path, online: set[str]
    ) -> None:
        write(
            playerdata,
            "playerdata.json",
            [
                player("a", "Alice", "11/19/2026 17:32"),
                player("b", "Bob", "12/01/2026 09:05"),
                player("c", "Cleo", "01/02/2025 10:00"),
            ],
        )
        online.add("bob")

        players = access.known_players()

        assert [(p.name, p.last_joined, p.online) for p in players] == [
            ("Bob", "12/01/2026 09:05", True),
            ("Alice", "11/19/2026 17:32", False),
            ("Cleo", "01/02/2025 10:00", False),
        ]

    def test_a_player_who_never_joined_is_left_out(
        self, access: PlayerAccessService, playerdata: Path
    ) -> None:
        """ADR-2: whitelisting or banning a new player adds them with no join date."""
        write(
            playerdata,
            "playerdata.json",
            [
                player("a", "Alice", "11/19/2026 17:32"),
                player("n", "Newbie", None),
                player("x", None, "11/19/2026 17:32"),
            ],
        )

        assert [p.name for p in access.known_players()] == ["Alice"]

    def test_whitelisted_and_banned_by_uid_while_in_force(
        self, access: PlayerAccessService, playerdata: Path
    ) -> None:
        write(
            playerdata,
            "playerdata.json",
            [
                player("a", "Alice", "11/19/2026 17:32"),
                player("b", "Bob", "11/18/2026 17:32"),
                player("c", "Cleo", "11/17/2026 17:32"),
            ],
        )
        write(
            playerdata,
            "playerswhitelisted.json",
            [listed("a", "OldAliceName"), listed("c", "Cleo", "2020-01-01T00:00:00+00:00")],
        )
        write(playerdata, "playersbanned.json", [listed("b", "Bob")])

        flags = {p.name: (p.whitelisted, p.banned) for p in access.known_players()}

        assert flags == {"Alice": (True, False), "Bob": (False, True), "Cleo": (False, False)}

    def test_no_file_is_no_players(self, access: PlayerAccessService) -> None:
        assert access.known_players() == []

    def test_a_date_in_another_form_sorts_last(
        self, access: PlayerAccessService, playerdata: Path
    ) -> None:
        write(
            playerdata,
            "playerdata.json",
            [player("a", "Odd", "2026-11-19 17:32"), player("b", "Bob", "11/18/2026 17:32")],
        )

        assert [p.name for p in access.known_players()] == ["Bob", "Odd"]

    def test_nothing_about_a_player_is_logged(
        self, access: PlayerAccessService, playerdata: Path
    ) -> None:
        write(
            playerdata, "playerdata.json", [player("uid-secret", "Secretname", "11/19/2026 17:32")]
        )

        with capture_logs() as logs:
            access.known_players()

        assert "Secretname" not in repr(logs) and "uid-secret" not in repr(logs)


class TestTracker:
    def test_is_online_ignores_letter_case(self) -> None:
        tracker = PlayerTracker()
        tracker.observe("29.11.2026 18:00:00 [Server Event] CraqueHead 1.2.3.4:5 joins.")

        assert tracker.is_online("craquehead")
        assert not tracker.is_online("someone")

    def test_the_server_says_who_is_online_while_the_game_runs(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Review L3: the shipped wiring, a running game and the tracker."""
        server = ServerService(Settings(data_dir=tmp_path, api_key_admin="admin-key"))
        playerdata = tmp_path / "serverdata" / "Playerdata"
        playerdata.mkdir(parents=True)
        write(
            playerdata,
            "playerdata.json",
            [player("a", "Alice", "11/19/2026 17:32"), player("b", "Bob", "11/18/2026 17:32")],
        )
        monkeypatch.setattr(ServerService, "game_server_pid", property(lambda _self: 4242))
        server._player_tracker.observe("29.11.2026 18:00:00 [Server Event] alice 1.2.3.4:5 joins.")

        online = {p.name: p.online for p in server.player_access.known_players()}

        assert online == {"Alice": True, "Bob": False}

    def test_a_date_with_seconds_sorts_too(
        self, access: PlayerAccessService, playerdata: Path
    ) -> None:
        write(
            playerdata,
            "playerdata.json",
            [player("a", "Old", "11/18/2026 17:32:05"), player("b", "New", "11/19/2026 09:00:59")],
        )

        assert [p.name for p in access.known_players()] == ["New", "Old"]

    def test_the_server_says_no_one_is_online_without_a_game(self, tmp_path: Path) -> None:
        server = ServerService(Settings(data_dir=tmp_path, api_key_admin="admin-key"))
        playerdata = tmp_path / "serverdata" / "Playerdata"
        playerdata.mkdir(parents=True)
        write(playerdata, "playerdata.json", [player("a", "Alice", "11/19/2026 17:32")])

        [alice] = server.player_access.known_players()

        assert alice.online is False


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


class TestRoute:
    @pytest.mark.parametrize("key", [TEST_ADMIN_KEY, TEST_MONITOR_KEY])
    def test_any_role_reads(self, client: TestClient, playerdata: Path, key: str) -> None:
        write(playerdata, "playerdata.json", [player("a", "Alice", "11/19/2026 17:32")])

        response = client.get(URL, headers={"X-API-Key": key})

        assert response.status_code == 200
        assert response.json()["data"] == {
            "players": [
                {
                    "name": "Alice",
                    "uid": "a",
                    "last_joined": "11/19/2026 17:32",
                    "online": False,
                    "whitelisted": False,
                    "banned": False,
                }
            ]
        }

    def test_needs_a_key(self, client: TestClient) -> None:
        assert client.get(URL).status_code == 401

    @pytest.mark.parametrize(
        "filename", ["playerdata.json", "playerswhitelisted.json", "playersbanned.json"]
    )
    def test_an_invalid_file(self, client: TestClient, playerdata: Path, filename: str) -> None:
        write(playerdata, "playerdata.json", [player("a", "Alice", "11/19/2026 17:32")])
        write(playerdata, filename, "{")

        response = client.get(URL, headers={"X-API-Key": TEST_ADMIN_KEY})

        assert response.status_code == 502
        assert response.json()["detail"]["code"] == "PLAYER_FILE_INVALID"
