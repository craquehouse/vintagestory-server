"""A start writes a hand-made world's config and refuses another world's folders.

Story 32.2 Task 4, AC 4 (FR418; Epic 32 ADR-2 decision 6). Story 31.2 recorded the gap: a
world with no `serverconfig.json` got the template at its first start, which names main's
`Mods` folder, and nothing checked the paths at start, only at activation.
"""

from __future__ import annotations

import json
from collections.abc import AsyncGenerator, Generator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from conftest import TEST_ADMIN_KEY

import vintagestory_api.services.mod_updates as mod_updates_module
import vintagestory_api.services.mods as mods_module
import vintagestory_api.services.server as server_module
from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.services.config_init_service import ConfigInitService
from vintagestory_api.services.server import (
    ServerService,
    StartPathsSharedError,
    get_server_service,
)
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


def _entry(world_id: str, name: str) -> WorldEntry:
    return WorldEntry(
        id=world_id,
        name=name,
        state="ready",
        error=None,
        created_at=T0,
        source=WorldSource(start_from="blank", world_id=None),
        size_bytes=None,
        size_at=None,
    )


def _registry(active: str, primary: str = "main") -> WorldsRegistry:
    registry = new_registry(T0)
    worlds = [*registry.worlds, _entry("hand", "Hand Made"), _entry("other", "Other")]
    return registry.model_copy(
        update={"main_state_moved_at": T0, "worlds": worlds, "active": active, "primary": primary}
    )


def _use(settings: Settings, registry: WorldsRegistry) -> None:
    write_registry(registry_path(settings), registry)
    set_registry(registry)


def _write(settings: Settings, world_id: str, config: dict[str, Any]) -> Path:
    path = world_for(settings, world_id).data_dir / "serverconfig.json"
    path.write_text(json.dumps(config))
    return path


def _read(settings: Settings, world_id: str) -> dict[str, Any]:
    return json.loads((world_for(settings, world_id).data_dir / "serverconfig.json").read_text())


@pytest.fixture
def settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    monkeypatch.setenv("VS_DATA_DIR", str(tmp_path))
    return Settings(data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY)


@pytest.fixture
def server(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> Generator[ServerService]:
    """An installed game, three worlds made by hand (only main has a config)."""
    settings.server_dir.mkdir(parents=True)
    (settings.server_dir / "VintagestoryServer.dll").touch()
    (settings.server_dir / "VintagestoryLib.dll").touch()
    for world_id in ("main", "hand", "other"):
        world = world_for(settings, world_id)
        (world.data_dir / "Mods").mkdir(parents=True)
        world.state_dir.mkdir(parents=True)
    main_mods = str(world_for(settings, "main").data_dir / "Mods")
    _write(
        settings,
        "main",
        {
            "ServerName": "Craque",
            "Port": 42420,
            "ModPaths": ["Mods", main_mods],
            "WorldConfig": {"WorldName": "Spring", "Seed": "123", "SaveFileLocation": None},
        },
    )
    service = ServerService(settings)
    monkeypatch.setattr(server_module, "_server_service", service)
    monkeypatch.setattr(mods_module, "_mod_service", None)
    monkeypatch.setattr(mod_updates_module, "_mod_update_service", None)
    yield service


def _process() -> AsyncMock:
    process = AsyncMock()
    process.pid = 12345
    process.returncode = None
    process.stdin = AsyncMock()
    process.stdout = AsyncMock()
    process.stderr = AsyncMock()
    process.stdout.readline = AsyncMock(return_value=b"")
    process.stderr.readline = AsyncMock(return_value=b"")
    return process


async def _start(service: ServerService) -> AsyncMock:
    """Start the game with a fake process; the spawn mock is returned."""
    process = _process()
    with patch("asyncio.create_subprocess_exec", return_value=process) as spawn:
        try:
            await service.start_server()
        finally:
            process.returncode = 0
            await service.close()
    return spawn


class TestAMissingConfig:
    async def test_a_hand_made_world_gets_the_primarys_with_its_own_paths(
        self, settings: Settings, server: ServerService
    ) -> None:
        _use(settings, _registry(active="hand"))

        spawn = await _start(server)

        spawn.assert_called_once()
        config = _read(settings, "hand")
        assert config["ServerName"] == "Craque - Hand Made"
        assert config["Port"] == 42420
        assert config["WhitelistMode"] == 2
        # Main's folder is not named; the entry inside it points at the world's own
        assert config["ModPaths"] == ["Mods", str(world_for(settings, "hand").data_dir / "Mods")]
        assert config["WorldConfig"] == {
            "WorldName": "Hand Made",
            "Seed": None,
            "SaveFileLocation": None,
        }

    async def test_the_primary_made_by_hand_gets_the_template_rewritten(
        self, settings: Settings, server: ServerService
    ) -> None:
        """The primary has no config of its own, so the template, which names main's
        folder, is the start; its paths are rewritten all the same."""
        _use(settings, _registry(active="hand", primary="hand"))
        main_mods = str(world_for(settings, "main").data_dir / "Mods")
        # The real template names /data/serverdata/Mods; here main's folder is under
        # tmp_path, so the template is given one that names it, as it does in the image
        template = {"ModPaths": ["Mods", main_mods], "WorldConfig": {"WorldName": "x"}}

        with patch.object(ConfigInitService, "build_config", return_value=template):
            spawn = await _start(server)

        spawn.assert_called_once()
        config = _read(settings, "hand")
        assert config["ModPaths"] == ["Mods", str(world_for(settings, "hand").data_dir / "Mods")]
        assert main_mods not in json.dumps(config)
        assert config["WorldConfig"]["WorldName"] == "Hand Made"

    async def test_main_still_gets_the_template(
        self, settings: Settings, server: ServerService
    ) -> None:
        _use(settings, _registry(active="main"))
        (world_for(settings, "main").data_dir / "serverconfig.json").unlink()

        spawn = await _start(server)

        spawn.assert_called_once()
        config = _read(settings, "main")
        assert config["ModPaths"] == ["Mods", "/data/serverdata/Mods"]

    async def test_without_a_registry_main_gets_the_template(
        self, settings: Settings, server: ServerService
    ) -> None:
        (world_for(settings, "main").data_dir / "serverconfig.json").unlink()

        spawn = await _start(server)

        spawn.assert_called_once()
        assert _read(settings, "main")["ModPaths"] == ["Mods", "/data/serverdata/Mods"]

    async def test_an_existing_config_is_not_rewritten(
        self, settings: Settings, server: ServerService
    ) -> None:
        _use(settings, _registry(active="hand"))
        own = {"ServerName": "Mine", "ModPaths": ["Mods"], "WorldConfig": {"Seed": "9"}}
        _write(settings, "hand", own)

        await _start(server)

        assert _read(settings, "hand") == own


class TestAnotherWorldsFolder:
    @pytest.mark.parametrize(
        ("config", "setting", "owner"),
        [
            ({"ModPaths": ["Mods", "/OTHER/Mods"]}, "ModPaths", "other"),
            ({"WorldConfig": {"SaveFileLocation": "serverdata/Saves/x.vcdbs"}}, None, "main"),
        ],
    )
    async def test_a_start_is_refused_and_the_game_not_started(
        self,
        settings: Settings,
        server: ServerService,
        config: dict[str, Any],
        setting: str | None,
        owner: str,
    ) -> None:
        _use(settings, _registry(active="hand"))
        text = json.dumps(config).replace("/OTHER", str(world_for(settings, "other").data_dir))
        _write(settings, "hand", json.loads(text))

        with (
            patch("asyncio.create_subprocess_exec") as spawn,
            pytest.raises(StartPathsSharedError) as caught,
        ):
            await server.start_server()

        spawn.assert_not_called()
        assert str(caught.value) == ErrorCode.WORLD_PATHS_SHARED
        assert caught.value.setting == (setting or "WorldConfig.SaveFileLocation")
        assert caught.value.other_world == owner
        assert server.game_server_pid is None

    async def test_a_restart_is_refused_before_the_game_is_stopped(
        self, settings: Settings, server: ServerService
    ) -> None:
        _use(settings, _registry(active="hand"))
        main_mods = str(world_for(settings, "main").data_dir / "Mods")
        _write(settings, "hand", {"ModPaths": [main_mods]})
        server._process = MagicMock(returncode=None)

        with (
            patch.object(server, "_stop_server_locked", new=AsyncMock()) as stop,
            pytest.raises(StartPathsSharedError),
        ):
            await server.restart_server()

        stop.assert_not_called()


class TestTheRoutes:
    @pytest.fixture
    async def api(
        self, settings: Settings, server: ServerService
    ) -> AsyncGenerator[httpx.AsyncClient]:
        app.dependency_overrides[get_settings] = lambda: settings
        app.dependency_overrides[get_server_service] = lambda: server
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            yield client
        app.dependency_overrides.clear()

    @pytest.mark.parametrize("action", ["start", "restart"])
    async def test_409_names_the_setting_and_the_world(
        self, settings: Settings, api: httpx.AsyncClient, action: str
    ) -> None:
        _use(settings, _registry(active="hand"))
        other_mods = str(world_for(settings, "other").data_dir / "Mods")
        _write(settings, "hand", {"ModPaths": ["Mods", other_mods]})

        with patch("asyncio.create_subprocess_exec") as spawn:
            response = await api.post(
                f"{API}/server/{action}", headers={"X-API-Key": TEST_ADMIN_KEY}
            )

        assert response.status_code == 409, response.text
        detail = response.json()["detail"]
        assert detail["code"] == "WORLD_PATHS_SHARED"
        assert detail["setting"] == "ModPaths"
        assert detail["world_id"] == "other"
        assert "'other'" in detail["message"]
        spawn.assert_not_called()
