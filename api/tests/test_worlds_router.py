"""The worlds routes (Story 31.2 Task 5, Epic 31 ADR-6) and every page after a switch (AC 4).

AC 4 is tested with two worlds made by hand in the test data folder: after a switch, the
mods, game settings, config files, files, players and logs routes answer with the new
world's data, and with main's again after switching back (FR403).
"""

from __future__ import annotations

import json
import zipfile
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient

import vintagestory_api.services.mod_updates as mod_updates_module
import vintagestory_api.services.mods as mods_module
import vintagestory_api.services.server as server_module
from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.services.mod_state import ModStateManager
from vintagestory_api.services.player_history import History, PlayerRecord
from vintagestory_api.services.server import ServerService, get_server_service
from vintagestory_api.services.world_registry import (
    WorldEntry,
    WorldSource,
    WorldsRegistry,
    new_registry,
    write_registry,
)
from vintagestory_api.services.worlds import registry_path, set_registry, world_for

API = "/api/v1alpha1"
T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)


def _registry() -> WorldsRegistry:
    registry = new_registry(T0)
    test = WorldEntry(
        id="test",
        name="Test world",
        state="ready",
        error=None,
        created_at=T0,
        source=WorldSource(start_from="blank", world_id=None),
        size_bytes=None,
        size_at=None,
    )
    return registry.model_copy(
        update={"main_state_moved_at": T0, "worlds": [*registry.worlds, test]}
    )


def _make_world(settings: Settings, world_id: str) -> None:
    """A world's game data and manager state, each naming the world."""
    world = world_for(settings, world_id)
    data = world.data_dir
    (data / "Mods").mkdir(parents=True)
    (data / "Playerdata").mkdir()
    (data / "Logs").mkdir()
    (data / "ModConfig").mkdir()
    (data / "serverconfig.json").write_text(
        json.dumps(
            {
                "ServerName": f"{world_id}-server",
                "ModPaths": ["Mods", str(data / "Mods")],
                "WorldConfig": {"WorldName": f"{world_id}-world", "SaveFileLocation": None},
            }
        )
    )
    (data / f"only-{world_id}.json").write_text("{}")
    (data / f"{world_id.capitalize()}OnlyFolder").mkdir()
    (data / "ModConfig" / f"{world_id}-mod.json").write_text("{}")
    (data / "Logs" / f"server-{world_id}.log").write_text("log\n")
    (data / "Playerdata" / "playerswhitelisted.json").write_text(
        json.dumps(
            [
                {
                    "PlayerUID": f"uid-{world_id}",
                    "PlayerName": f"player-{world_id}",
                    "UntilDate": "2076-11-29T18:49:19.6517611+00:00",
                    "Reason": None,
                    "IssuedByPlayerName": "Console",
                }
            ]
        )
    )
    with zipfile.ZipFile(data / "Mods" / f"{world_id}mod.zip", "w") as zf:
        zf.writestr(
            "modinfo.json",
            json.dumps({"modid": f"{world_id}mod", "name": f"{world_id}mod", "version": "1.0.0"}),
        )
    world.state_dir.mkdir(parents=True)
    _write_history(world.state_dir, f"player-{world_id}")
    ModStateManager(world.state_dir, data / "Mods").sync_state_with_disk()


def _write_history(state_dir: Path, name: str) -> None:
    """One finished session of `name` in the world's player history."""
    joined, left = "2026-12-17T20:00:00Z", "2026-12-17T21:00:00Z"
    history = History(
        recording_since=datetime(2026, 12, 17, 19, 0, tzinfo=UTC),
        players=[
            PlayerRecord.model_validate(
                {
                    "uid": None,
                    "name": name,
                    "first_seen": joined,
                    "last_seen": left,
                    "session_count": 1,
                    "total_seconds": 3600,
                    "sessions": [{"joined_at": joined, "left_at": left}],
                }
            )
        ],
    )
    (state_dir / "players").mkdir()
    (state_dir / "players" / "history.json").write_text(history.model_dump_json())


@pytest.fixture
def settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    monkeypatch.setenv("VS_DATA_DIR", str(tmp_path))
    return Settings(
        data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY
    )


@pytest.fixture
def server(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> Generator[ServerService]:
    _make_world(settings, "main")
    _make_world(settings, "test")
    registry = _registry()
    write_registry(registry_path(settings), registry)
    set_registry(registry)
    service = ServerService(settings)
    monkeypatch.setattr(server_module, "_server_service", service)
    monkeypatch.setattr(mods_module, "_mod_service", None)
    monkeypatch.setattr(mod_updates_module, "_mod_update_service", None)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_server_service] = lambda: service
    yield service
    app.dependency_overrides.clear()


@pytest.fixture
def api(server: ServerService) -> TestClient:
    return TestClient(app)


def _activate(api: TestClient, headers: dict[str, str], world_id: str) -> Any:
    response = api.post(f"{API}/worlds/{world_id}/activate", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["data"]


def _pages(api: TestClient, headers: dict[str, str]) -> dict[str, str]:
    """The text of every per-world page's answer."""
    pages = {
        "mods": api.get(f"{API}/mods", headers=headers),
        "game": api.get(f"{API}/config/game", headers=headers),
        "files": api.get(f"{API}/config/files", headers=headers),
        "mod_config": api.get(
            f"{API}/config/files", params={"directory": "ModConfig"}, headers=headers
        ),
        "directories": api.get(f"{API}/config/directories", headers=headers),
        "history": api.get(f"{API}/players/history", headers=headers),
        "file": api.get(f"{API}/config/files/serverconfig.json", headers=headers),
        "whitelist": api.get(f"{API}/players/whitelist", headers=headers),
        "logs": api.get(f"{API}/console/logs", headers=headers),
    }
    for name, response in pages.items():
        assert response.status_code == 200, (name, response.text)
    return {name: response.text for name, response in pages.items()}


class TestEveryPageFollowsTheSwitch:
    """AC 4 (FR402, FR403)."""

    def test_after_a_switch_every_page_answers_for_the_new_world(
        self, api: TestClient, admin_headers: dict[str, str], server: ServerService
    ) -> None:
        before = _pages(api, admin_headers)
        test_marks = (
            "testmod",
            "test-server",
            "only-test",
            "test-mod",
            "player-test",
            "server-test",
        )
        for name, text in before.items():
            assert not any(mark in text for mark in test_marks), name

        data = _activate(api, admin_headers, "test")

        assert data["active"] == "test"
        after = _pages(api, admin_headers)
        assert "testmod" in after["mods"] and "mainmod" not in after["mods"]
        assert "test-server" in after["game"]
        assert "only-test.json" in after["files"] and "only-main.json" not in after["files"]
        assert "test-mod.json" in after["mod_config"]
        assert (
            "TestOnlyFolder" in after["directories"]
            and "MainOnlyFolder" not in after["directories"]
        )
        assert "player-test" in after["history"] and "player-main" not in after["history"]
        assert "test-server" in after["file"]
        assert "player-test" in after["whitelist"] and "player-main" not in after["whitelist"]
        assert "server-test.log" in after["logs"] and "server-main.log" not in after["logs"]
        # The game is still stopped and the console has the switch line
        assert server.game_server_pid is None
        assert server.console_buffer.get_history()[-1] == 'Switched to world "Test world"'

        _activate(api, admin_headers, "main")

        assert _pages(api, admin_headers) == before

    def test_the_pending_restart_is_clear_after_a_switch(
        self, api: TestClient, admin_headers: dict[str, str]
    ) -> None:
        mods_module.get_restart_state().require_restart("a mod changed")

        _activate(api, admin_headers, "test")

        assert mods_module.get_restart_state().pending_restart is False


class TestList:
    """ADR-6 decision 2; AC 2."""

    @pytest.mark.parametrize("role", ["admin", "monitor"])
    def test_the_list_for_any_role(
        self,
        api: TestClient,
        admin_headers: dict[str, str],
        monitor_headers: dict[str, str],
        role: str,
    ) -> None:
        headers = admin_headers if role == "admin" else monitor_headers

        response = api.get(f"{API}/worlds", headers=headers)

        assert response.status_code == 200
        assert response.json() == {
            "status": "ok",
            "data": {
                "active": "main",
                "primary": "main",
                "worlds": [
                    {
                        "id": "main",
                        "name": "Main",
                        "active": True,
                        "primary": True,
                        "state": "ready",
                        "error": None,
                        "created_at": "2026-12-18T15:00:00Z",
                        "source": {"start_from": "existing", "world_id": None, "name": None},
                        "size_bytes": None,
                        "size_at": None,
                        "reset_at": None,
                        "error_message": None,
                        "missing_dependencies": None,
                    },
                    {
                        "id": "test",
                        "name": "Test world",
                        "active": False,
                        "primary": False,
                        "state": "ready",
                        "error": None,
                        "created_at": "2026-12-18T15:00:00Z",
                        "source": {"start_from": "blank", "world_id": None, "name": None},
                        "size_bytes": None,
                        "size_at": None,
                        "reset_at": None,
                        "error_message": None,
                        "missing_dependencies": None,
                    },
                ],
            },
        }

    def test_no_key_is_401(self, api: TestClient) -> None:
        assert api.get(f"{API}/worlds").status_code == 401


class TestChangesNeedAdmin:
    """AC 9."""

    @pytest.mark.parametrize(
        ("method", "path", "body"),
        [
            ("POST", "/worlds/test/activate", None),
            ("PATCH", "/worlds/test", {"name": "X"}),
            ("PATCH", "/worlds/test", {"primary": True}),
        ],
    )
    def test_monitor_is_403_and_no_key_is_401(
        self,
        api: TestClient,
        settings: Settings,
        monitor_headers: dict[str, str],
        method: str,
        path: str,
        body: dict[str, Any] | None,
    ) -> None:
        before = registry_path(settings).read_bytes()

        assert (
            api.request(method, API + path, json=body, headers=monitor_headers).status_code == 403
        )
        assert api.request(method, API + path, json=body).status_code == 401
        assert registry_path(settings).read_bytes() == before


class TestRefusals:
    """AC 3, 5, 6, 8: the codes of ADR-6 decision 3."""

    def test_a_running_game_is_409_with_the_reason(
        self,
        api: TestClient,
        admin_headers: dict[str, str],
        server: ServerService,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setattr(server, "_process", SimpleNamespace(returncode=None, pid=4242))

        response = api.post(f"{API}/worlds/test/activate", headers=admin_headers)

        assert response.status_code == 409
        detail = response.json()["detail"]
        assert detail["code"] == "WORLD_SWITCH_BLOCKED"
        assert detail["reason"] == "game_running"
        assert detail["message"]

    def test_an_unknown_world_is_404(self, api: TestClient, admin_headers: dict[str, str]) -> None:
        for response in (
            api.post(f"{API}/worlds/nowhere/activate", headers=admin_headers),
            api.patch(f"{API}/worlds/nowhere", json={"name": "X"}, headers=admin_headers),
        ):
            assert response.status_code == 404
            assert response.json()["detail"]["code"] == "WORLD_NOT_FOUND"

    def test_shared_paths_are_409(
        self, api: TestClient, admin_headers: dict[str, str], settings: Settings
    ) -> None:
        config = world_for(settings, "test").data_dir / "serverconfig.json"
        main_mods = world_for(settings, "main").data_dir / "Mods"
        config.write_text(json.dumps({"ModPaths": ["Mods", str(main_mods)]}))

        response = api.post(f"{API}/worlds/test/activate", headers=admin_headers)

        assert response.status_code == 409
        detail = response.json()["detail"]
        assert (detail["code"], detail["setting"], detail["world_id"]) == (
            "WORLD_PATHS_SHARED",
            "ModPaths",
            "main",
        )

    def test_a_rename(
        self, api: TestClient, admin_headers: dict[str, str], settings: Settings
    ) -> None:
        response = api.patch(
            f"{API}/worlds/test", json={"name": "Spring test"}, headers=admin_headers
        )

        assert response.status_code == 200
        names = {w["id"]: w["name"] for w in response.json()["data"]["worlds"]}
        assert names == {"main": "Main", "test": "Spring test"}

    @pytest.mark.parametrize(
        ("body", "status", "code"),
        [
            ({"name": ""}, 422, "WORLD_NAME_INVALID"),
            ({"name": "a\u0007b"}, 422, "WORLD_NAME_INVALID"),
            ({"name": "mAIN"}, 409, "WORLD_NAME_TAKEN"),
            ({"primary": False}, 422, "WORLD_PRIMARY_INVALID"),
            ({}, 422, "VALIDATION_ERROR"),
        ],
    )
    def test_bad_changes(
        self,
        api: TestClient,
        admin_headers: dict[str, str],
        settings: Settings,
        body: dict[str, Any],
        status: int,
        code: str,
    ) -> None:
        before = registry_path(settings).read_bytes()

        response = api.patch(f"{API}/worlds/test", json=body, headers=admin_headers)

        assert response.status_code == status
        assert response.json()["detail"]["code"] == code
        assert registry_path(settings).read_bytes() == before

    def test_make_primary(self, api: TestClient, admin_headers: dict[str, str]) -> None:
        response = api.patch(f"{API}/worlds/test", json={"primary": True}, headers=admin_headers)

        assert response.status_code == 200
        data = response.json()["data"]
        assert (data["active"], data["primary"]) == ("main", "test")

    @pytest.mark.parametrize(
        ("method", "path", "body"),
        [
            ("GET", "/worlds", None),
            ("POST", "/worlds/test/activate", None),
            ("PATCH", "/worlds/test", {"name": "X"}),
        ],
    )
    def test_an_invalid_registry_is_502_on_every_route(
        self,
        api: TestClient,
        admin_headers: dict[str, str],
        settings: Settings,
        method: str,
        path: str,
        body: dict[str, Any] | None,
    ) -> None:
        registry_path(settings).write_text("not json")
        set_registry(None, invalid="does not parse (1 errors)")

        response = api.request(method, API + path, json=body, headers=admin_headers)

        assert response.status_code == 502
        assert response.json()["detail"]["code"] == "WORLDS_INVALID"
        assert registry_path(settings).read_text() == "not json"
