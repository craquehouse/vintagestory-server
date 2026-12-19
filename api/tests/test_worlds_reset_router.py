"""`POST /worlds/{id}/reset` (Story 32.3 Task 4, Epic 32 ADR-3; AC 3, 4 and 6).

The service's steps are tested in `test_world_resetting.py`.
"""

from __future__ import annotations

import json
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from world_options_helpers import CREATIVE, SURVIVAL, fake_assembly

import vintagestory_api.services.mod_updates as mod_updates_module
import vintagestory_api.services.mods as mods_module
import vintagestory_api.services.server as server_module
import vintagestory_api.services.world_create as create_module
import vintagestory_api.services.world_reset as reset_module
from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.services.server import ServerService, get_server_service
from vintagestory_api.services.world_options import clear_cache
from vintagestory_api.services.world_registry import (
    WorldEntry,
    WorldSource,
    new_registry,
    write_registry,
)
from vintagestory_api.services.worlds import registry_path, set_registry, world_for

API = "/api/v1alpha1"
T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)
NOW = datetime(2026, 12, 18, 23, 30, 5, tzinfo=UTC)
ADMIN = {"X-API-Key": TEST_ADMIN_KEY}
BACKUP = "BackupSaves/default-before-reset-20261218T233005Z.vcdbs"


def _entry(world_id: str) -> WorldEntry:
    return WorldEntry.model_validate(
        {
            "id": world_id,
            "name": world_id.capitalize(),
            "state": "ready",
            "error": None,
            "created_at": T0,
            "source": WorldSource(start_from="blank", world_id=None),
            "size_bytes": None,
            "size_at": None,
        }
    )


@pytest.fixture
def settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    monkeypatch.setenv("VS_DATA_DIR", str(tmp_path))
    return Settings(
        data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY
    )


@pytest.fixture
def server(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> Generator[ServerService]:
    for world_id in ("main", "test"):
        world = world_for(settings, world_id)
        (world.data_dir / "Saves").mkdir(parents=True)
        (world.data_dir / "Saves" / "default.vcdbs").write_text("save")
        config = {"ServerName": world_id, "WorldConfig": {"Seed": "123"}}
        (world.data_dir / "serverconfig.json").write_text(json.dumps(config))
        world.state_dir.mkdir(parents=True)
    registry = new_registry(T0)
    registry = registry.model_copy(
        update={"main_state_moved_at": T0, "worlds": [*registry.worlds, _entry("test")]}
    )
    write_registry(registry_path(settings), registry)
    set_registry(registry)
    mods = settings.server_dir / "Mods"
    mods.mkdir(parents=True)
    (mods / "VSSurvivalMod.dll").write_bytes(fake_assembly(SURVIVAL))
    (mods / "VSCreativeMod.dll").write_bytes(fake_assembly(CREATIVE))
    clear_cache()
    service = ServerService(settings)
    monkeypatch.setattr(server_module, "_server_service", service)
    monkeypatch.setattr(mods_module, "_mod_service", None)
    monkeypatch.setattr(mod_updates_module, "_mod_update_service", None)
    monkeypatch.setattr(create_module, "_creation", None)
    monkeypatch.setattr(reset_module, "_utc_now", lambda: NOW)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_server_service] = lambda: service
    yield service
    app.dependency_overrides.clear()
    clear_cache()
    set_registry(None)


@pytest.fixture
async def api(server: ServerService) -> Any:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client


async def _reset(
    api: httpx.AsyncClient, world_id: str, body: dict[str, Any], status: int
) -> dict[str, Any]:
    response = await api.post(f"{API}/worlds/{world_id}/reset", json=body, headers=ADMIN)
    assert response.status_code == status, response.text
    return response.json()


def _config(settings: Settings, world_id: str = "test") -> dict[str, Any]:
    return json.loads((world_for(settings, world_id).data_dir / "serverconfig.json").read_text())


async def test_a_reset(api: httpx.AsyncClient, settings: Settings) -> None:
    answer = await _reset(api, "test", {"confirm": "test"}, 200)

    data = answer["data"]
    assert data["world_id"] == "test"
    assert data["old_save"] == BACKUP
    test = next(w for w in data["worlds"] if w["id"] == "test")
    assert test["reset_at"] == "2026-12-18T23:30:05Z"
    assert next(w for w in data["worlds"] if w["id"] == "main")["reset_at"] is None
    world = world_for(settings, "test")
    assert (world.data_dir / BACKUP).read_text() == "save"
    assert _config(settings)["WorldConfig"]["Seed"] == "123"


async def test_the_primary_without_keeping_the_save(
    api: httpx.AsyncClient, settings: Settings
) -> None:
    answer = await _reset(api, "main", {"confirm": "main", "keep_old_save": False}, 200)

    assert answer["data"]["old_save"] is None
    assert not (world_for(settings, "main").data_dir / "BackupSaves").exists()


@pytest.mark.parametrize(
    ("body", "seed"),
    [({}, "123"), ({"seed": None}, None), ({"seed": "42"}, "42")],
)
async def test_the_seed_left_out_null_or_given(
    api: httpx.AsyncClient, settings: Settings, body: dict[str, Any], seed: str | None
) -> None:
    await _reset(api, "test", {"confirm": "test", **body}, 200)

    assert _config(settings)["WorldConfig"]["Seed"] == seed


async def test_a_play_style_and_options(api: httpx.AsyncClient, settings: Settings) -> None:
    body = {
        "confirm": "test",
        "play_style": "surviveandbuild",
        "world_options": {"playerlives": "1", "allowFallingBlocks": False},
    }

    await _reset(api, "test", body, 200)

    written = _config(settings)["WorldConfig"]
    assert written["PlayStyle"] == "surviveandbuild"
    assert written["WorldConfiguration"] == {
        "worldClimate": "realistic",
        "playerlives": "1",
        "allowFallingBlocks": False,
    }
    assert (world_for(settings, "test").state_dir / "config-history" / "serverconfig.json").is_dir()


@pytest.mark.parametrize(
    ("body", "code", "field"),
    [
        ({"play_style": "nope"}, "WORLD_OPTION_INVALID", "play_style"),
        ({"world_options": {"nope": "1"}}, "WORLD_OPTION_INVALID", "world_options.nope"),
        (
            {"world_options": {"playerlives": 1}},
            "WORLD_OPTION_INVALID",
            "world_options.playerlives",
        ),
    ],
)
async def test_invalid_options(
    api: httpx.AsyncClient, settings: Settings, body: dict[str, Any], code: str, field: str
) -> None:
    answer = await _reset(api, "test", {"confirm": "test", **body}, 422)

    assert answer["detail"]["code"] == code
    assert answer["detail"]["field"] == field
    assert (world_for(settings, "test").data_dir / "Saves" / "default.vcdbs").exists()


async def test_empty_options_change_nothing(api: httpx.AsyncClient, settings: Settings) -> None:
    """Review: `world_options: {}` is checked against the game but rewrites nothing."""
    path = world_for(settings, "test").data_dir / "serverconfig.json"
    before = path.read_bytes()

    await _reset(api, "test", {"confirm": "test", "world_options": {}}, 200)

    assert path.read_bytes() == before
    assert not (world_for(settings, "test").state_dir / "config-history").exists()


async def test_options_not_available(api: httpx.AsyncClient, settings: Settings) -> None:
    for name in ("VSSurvivalMod.dll", "VSCreativeMod.dll"):
        (settings.server_dir / "Mods" / name).unlink()
    clear_cache()

    answer = await _reset(api, "test", {"confirm": "test", "world_options": {}}, 422)

    assert answer["detail"]["code"] == "WORLD_OPTIONS_UNAVAILABLE"


async def test_a_wrong_or_missing_confirm(api: httpx.AsyncClient, settings: Settings) -> None:
    for body in ({"confirm": "Test"}, {}):
        answer = await _reset(api, "test", body, 422)
        assert answer["detail"]["code"] == "WORLD_CONFIRM_MISMATCH"
    assert (world_for(settings, "test").data_dir / "Saves" / "default.vcdbs").exists()


async def test_blocked_with_the_reason(
    api: httpx.AsyncClient, server: ServerService, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(server, "_process", SimpleNamespace(returncode=None, pid=4242))

    answer = await _reset(api, "main", {"confirm": "main"}, 409)

    assert answer["detail"]["code"] == "WORLD_RESET_BLOCKED"
    assert answer["detail"]["reason"] == "game_running"
    assert "Stop the game server" in answer["detail"]["message"]


async def test_a_save_outside_the_world(api: httpx.AsyncClient, settings: Settings) -> None:
    config = {"WorldConfig": {"SaveFileLocation": "serverdata/Saves/default.vcdbs"}}
    (world_for(settings, "test").data_dir / "serverconfig.json").write_text(json.dumps(config))

    answer = await _reset(api, "test", {"confirm": "test"}, 409)

    assert answer["detail"]["code"] == "WORLD_SAVE_OUTSIDE"


async def test_a_failed_step_is_500_with_the_step(
    api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*_: object) -> None:
        raise PermissionError("no")

    monkeypatch.setattr(reset_module.os, "rename", fail)

    answer = await _reset(api, "test", {"confirm": "test"}, 500)

    assert answer["detail"]["code"] == "WORLD_RESET_FAILED"
    assert answer["detail"]["step"] == "save"


async def test_an_unknown_world_is_404_before_the_options(api: httpx.AsyncClient) -> None:
    answer = await _reset(api, "nope", {"confirm": "nope", "play_style": "nope"}, 404)

    assert answer["detail"]["code"] == "WORLD_NOT_FOUND"


async def test_an_unknown_field_is_422(api: httpx.AsyncClient) -> None:
    response = await api.post(
        f"{API}/worlds/test/reset", json={"confirm": "test", "keep": True}, headers=ADMIN
    )

    assert response.status_code == 422


async def test_monitor_is_403_and_no_key_401(api: httpx.AsyncClient, settings: Settings) -> None:
    """AC 6."""
    path = f"{API}/worlds/test/reset"
    monitor = await api.post(
        path, json={"confirm": "test"}, headers={"X-API-Key": TEST_MONITOR_KEY}
    )
    nobody = await api.post(path, json={"confirm": "test"})

    assert monitor.status_code == 403
    assert nobody.status_code == 401
    assert (world_for(settings, "test").data_dir / "Saves" / "default.vcdbs").exists()
