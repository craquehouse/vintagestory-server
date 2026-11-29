"""Bans, read from the game's file and changed through the game (Story 27.4)."""

import json
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient
from structlog.testing import capture_logs
from test_players_whitelist import NOTE, UID, FakeGame

from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.routers.players import get_player_access
from vintagestory_api.services.console_replies import ConsoleReplyWatcher
from vintagestory_api.services.player_access import (
    NO_REASON,
    PlayerAccessService,
    PlayerBanInvalidError,
    PlayerCommandFailedError,
    PlayerCommandNeedsRunningServerError,
    PlayerNameInvalidError,
    PlayerNotFoundError,
)

BANNED = NOTE + "Player is now banned until 12/01/2026 18:50:29"
UNBANNED = NOTE + "Player is now unbanned"
NOT_BANNED = NOTE + "Player was not banned"
UNKNOWN = NOTE + "Error in argument 1 (player name): No player with name or uid 'nobody' exists"
SUPERIOR = NOTE + "Can't kick or ban a player with a superior or equal group level"


def ban_entry(
    name: str, until: str = "2026-12-01T18:50:29.1+00:00", reason: str | None = "griefing"
) -> dict[str, Any]:
    return {
        "PlayerUID": UID,
        "PlayerName": name,
        "UntilDate": until,
        "Reason": reason,
        "IssuedByPlayerName": "Console Admin",
    }


@pytest.fixture
def playerdata(tmp_path: Path) -> Path:
    return tmp_path / "serverdata" / "Playerdata"


@pytest.fixture
def game(playerdata: Path) -> FakeGame:
    return FakeGame(ConsoleReplyWatcher(), playerdata / "playersbanned.json")


@pytest.fixture
def ready() -> dict[str, bool]:
    return {"ready": True}


@pytest.fixture
def access(game: FakeGame, playerdata: Path, ready: dict[str, bool]) -> PlayerAccessService:
    return PlayerAccessService(
        game.replies,
        game.send,
        playerdata_dir=playerdata,
        is_ready=lambda: ready["ready"],
        timeout=0.5,
        file_wait=0.5,
    )


def write_bans(playerdata: Path, entries: list[dict[str, Any]] | str) -> None:
    playerdata.mkdir(parents=True, exist_ok=True)
    text = entries if isinstance(entries, str) else json.dumps(entries)
    (playerdata / "playersbanned.json").write_text(text)


@pytest.mark.asyncio
class TestBanning:
    async def test_a_ban_for_some_days(self, access: PlayerAccessService, game: FakeGame) -> None:
        game.reply = BANNED
        game.writes = [ban_entry("Griefer")]

        change = await access.ban("Griefer", "  griefing the spawn  ", 2)

        assert game.sent == ["/ban Griefer 2 day griefing the spawn"]
        assert change.changed is True
        assert change.entry is not None and change.entry.reason == "griefing"

    async def test_a_permanent_ban_keeps_its_reason(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        game.reply = BANNED

        await access.ban("Griefer", "for good", None)

        assert game.sent == ["/ban Griefer 1000 year for good"]

    @pytest.mark.parametrize("reason", [None, "", "   "])
    async def test_no_reason_sends_the_default(
        self, access: PlayerAccessService, game: FakeGame, reason: str | None
    ) -> None:
        game.reply = BANNED

        await access.ban("Griefer", reason, 1)

        assert game.sent == [f"/ban Griefer 1 day {NO_REASON}"]

    @pytest.mark.parametrize(
        ("reason", "days"),
        [
            ("x" * 201, 1),
            ("two\nlines", 1),
            ("tab\there", 1),
            ("bell\x07", 1),
            ("zero​width", 1),
            ("line\u2028separator", 1),
            ("para\u2029separator", 1),
            ("ok", 0),
            ("ok", 3651),
            ("ok", -1),
            ("ok", True),
        ],
    )
    async def test_a_bad_reason_or_duration_sends_nothing(
        self, access: PlayerAccessService, game: FakeGame, reason: str, days: int
    ) -> None:
        with pytest.raises(PlayerBanInvalidError):
            await access.ban("Griefer", reason, days)
        assert game.sent == []

    async def test_the_longest_reason_and_duration(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        game.reply = BANNED

        await access.ban("Griefer", "x" * 200, 3650)

        assert game.sent == [f"/ban Griefer 3650 day {'x' * 200}"]

    async def test_a_bad_name_sends_nothing(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        with pytest.raises(PlayerNameInvalidError):
            await access.ban("a b", "x", 1)
        assert game.sent == []

    async def test_an_unknown_player(self, access: PlayerAccessService, game: FakeGame) -> None:
        game.reply = UNKNOWN

        with pytest.raises(PlayerNotFoundError):
            await access.ban("nobody", None, 1)

    async def test_a_player_of_a_higher_role(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        game.reply = SUPERIOR

        with pytest.raises(PlayerCommandFailedError, match="superior or equal group level"):
            await access.ban("anadmin", None, 1)

    async def test_not_ready(
        self, access: PlayerAccessService, game: FakeGame, ready: dict[str, bool]
    ) -> None:
        ready["ready"] = False

        with pytest.raises(PlayerCommandNeedsRunningServerError):
            await access.ban("Griefer", None, 1)
        assert game.sent == []

    async def test_unban(
        self, access: PlayerAccessService, game: FakeGame, playerdata: Path
    ) -> None:
        write_bans(playerdata, [ban_entry("Griefer")])
        game.reply = UNBANNED

        change = await access.unban("griefer")

        assert game.sent == ["/unban griefer"]
        assert (change.changed, change.entry) == (True, None)

    async def test_unban_not_banned(self, access: PlayerAccessService, game: FakeGame) -> None:
        game.reply = NOT_BANNED

        change = await access.unban("someone")

        assert (change.changed, change.entry) == (False, None)

    async def test_no_name_uid_or_reason_is_logged(
        self, access: PlayerAccessService, game: FakeGame
    ) -> None:
        game.reply = BANNED
        game.writes = [ban_entry("Secretname", reason="secret reason")]

        with capture_logs() as logs:
            await access.ban("Secretname", "secret reason", 3)
            game.reply = UNBANNED
            await access.unban("Secretname")

        assert logs
        text = repr(logs)
        assert "Secretname" not in text and UID not in text and "secret reason" not in text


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
URL = "/api/v1alpha1/players/bans"


class TestRoutes:
    def test_any_role_reads(self, client: TestClient, playerdata: Path) -> None:
        write_bans(
            playerdata,
            [
                ban_entry("Far", until="2999-01-01T00:00:00+00:00"),
                ban_entry("Forever", until="3026-11-29T18:50:09.4+00:00", reason="hard ban"),
                ban_entry("Over", until="2020-01-01T00:00:00+00:00", reason=None),
            ],
        )

        for headers in (ADMIN, MONITOR):
            response = client.get(URL, headers=headers)
            assert response.status_code == 200
            entries = response.json()["data"]["entries"]
            assert [(e["name"], e["until"], e["reason"], e["expired"]) for e in entries] == [
                ("Far", None, "griefing", False),
                ("Forever", None, "hard ban", False),
                ("Over", "2020-01-01T00:00:00+00:00", None, True),
            ]

    def test_a_ban_that_ends(self, client: TestClient, playerdata: Path) -> None:
        write_bans(playerdata, [ban_entry("Soon", until="2099-12-01T18:50:29+00:00")])

        [entry] = client.get(URL, headers=ADMIN).json()["data"]["entries"]

        assert entry["until"] == "2099-12-01T18:50:29+00:00"

    def test_a_date_without_an_offset_reads_as_utc(
        self, client: TestClient, playerdata: Path
    ) -> None:
        """Review M1: a hand-edited date without an offset is not a 500."""
        write_bans(playerdata, [ban_entry("Edited", until="2020-01-01T00:00:00")])

        response = client.get(URL, headers=MONITOR)

        assert response.status_code == 200
        [entry] = response.json()["data"]["entries"]
        assert (entry["until"], entry["expired"]) == ("2020-01-01T00:00:00+00:00", True)

    def test_about_a_hundred_years_is_the_line_for_permanent(
        self, client: TestClient, playerdata: Path
    ) -> None:
        now = datetime.now(UTC)
        write_bans(
            playerdata,
            [
                ban_entry("Under", until=(now + timedelta(days=36500)).isoformat()),
                ban_entry("Over", until=(now + timedelta(days=36600)).isoformat()),
            ],
        )

        entries = client.get(URL, headers=ADMIN).json()["data"]["entries"]

        assert [(e["name"], e["until"] is None) for e in entries] == [
            ("Under", False),
            ("Over", True),
        ]

    def test_reading_needs_a_key(self, client: TestClient) -> None:
        assert client.get(URL).status_code == 401

    def test_unban_in_another_letter_case(
        self, client: TestClient, game: FakeGame, playerdata: Path
    ) -> None:
        write_bans(playerdata, [ban_entry("Griefer")])
        game.reply = UNBANNED
        game.writes = []

        response = client.delete(f"{URL}/gRIEFER", headers=ADMIN)

        assert response.status_code == 200
        assert response.json()["data"] == {"name": "gRIEFER", "changed": True, "entry": None}
        assert game.sent == ["/unban gRIEFER"]

    def test_no_file(self, client: TestClient) -> None:
        assert client.get(URL, headers=ADMIN).json()["data"] == {"entries": []}

    def test_ban(self, client: TestClient, game: FakeGame) -> None:
        game.reply = BANNED
        game.writes = [ban_entry("Griefer", until="2099-12-01T18:50:29+00:00")]

        response = client.post(
            URL, headers=ADMIN, json={"name": "Griefer", "reason": "griefing", "days": 2}
        )

        assert response.status_code == 200
        assert response.json()["data"] == {
            "name": "Griefer",
            "changed": True,
            "entry": {
                "name": "Griefer",
                "uid": UID,
                "until": "2099-12-01T18:50:29+00:00",
                "reason": "griefing",
                "expired": False,
            },
        }

    @pytest.mark.parametrize(
        "body",
        [
            {"name": "a", "days": 0},
            {"name": "a", "reason": "a\nb"},
            {"name": "a", "days": "3"},
            {"name": "a", "days": True},
            {"name": "a", "days": 1.5},
            {"name": "a", "reason": 5},
        ],
    )
    def test_a_bad_ban_is_422(
        self, client: TestClient, game: FakeGame, body: dict[str, Any]
    ) -> None:
        response = client.post(URL, headers=ADMIN, json=body)

        assert response.status_code == 422
        assert game.sent == []

    def test_unban(self, client: TestClient, game: FakeGame) -> None:
        game.reply = NOT_BANNED

        response = client.delete(f"{URL}/someone", headers=ADMIN)

        assert response.status_code == 200
        assert response.json()["data"] == {"name": "someone", "changed": False, "entry": None}

    def test_monitor_cannot_change(self, client: TestClient, game: FakeGame) -> None:
        assert client.post(URL, headers=MONITOR, json={"name": "a"}).status_code == 403
        assert client.delete(f"{URL}/a", headers=MONITOR).status_code == 403
        assert game.sent == []

    def test_an_invalid_file(self, client: TestClient, playerdata: Path) -> None:
        write_bans(playerdata, "nope")

        response = client.get(URL, headers=MONITOR)

        assert response.status_code == 502
        assert response.json()["detail"]["code"] == "PLAYER_FILE_INVALID"
