"""Deleting a world (Story 31.3 Task 3, Epic 31 ADR-5 decisions 4 and 5; AC 7)."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY

import vintagestory_api.services.mod_updates as mod_updates_module
import vintagestory_api.services.mods as mods_module
import vintagestory_api.services.server as server_module
import vintagestory_api.services.world_create as create_module
from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.services import world_registry
from vintagestory_api.services.server import ServerService, get_server_service
from vintagestory_api.services.world_create import new_world_id, wait_for_deletions
from vintagestory_api.services.world_registry import (
    WorldEntry,
    WorldSource,
    WorldsRegistry,
    new_registry,
    read_registry,
    write_registry,
)
from vintagestory_api.services.worlds import (
    current_registry,
    registry_path,
    set_registry,
    world_for,
)

API = "/api/v1alpha1"
T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)
ADMIN = {"X-API-Key": TEST_ADMIN_KEY}


def _entry(world_id: str, state: str = "ready") -> WorldEntry:
    return WorldEntry.model_validate(
        {
            "id": world_id,
            "name": world_id.capitalize(),
            "state": state,
            "error": "copy_failed" if state == "failed" else None,
            "created_at": T0,
            "source": WorldSource(start_from="blank", world_id=None),
            "size_bytes": None,
            "size_at": None,
        }
    )


def _use(settings: Settings, registry: WorldsRegistry) -> None:
    write_registry(registry_path(settings), registry)
    set_registry(registry)


@pytest.fixture
def settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    monkeypatch.setenv("VS_DATA_DIR", str(tmp_path))
    return Settings(
        data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY
    )


@pytest.fixture
def server(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> Generator[ServerService]:
    for world_id in ("main", "test", "other", "broken"):
        world = world_for(settings, world_id)
        world.data_dir.mkdir(parents=True)
        (world.data_dir / "serverconfig.json").write_text(json.dumps({"ServerName": world_id}))
        world.state_dir.mkdir(parents=True)
        (world.state_dir / "mods.json").write_text("{}")
    registry = new_registry(T0)
    worlds = [*registry.worlds, _entry("test"), _entry("other"), _entry("broken", "failed")]
    _use(settings, registry.model_copy(update={"main_state_moved_at": T0, "worlds": worlds}))
    service = ServerService(settings)
    monkeypatch.setattr(server_module, "_server_service", service)
    monkeypatch.setattr(mods_module, "_mod_service", None)
    monkeypatch.setattr(mod_updates_module, "_mod_update_service", None)
    monkeypatch.setattr(create_module, "_creation", None)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_server_service] = lambda: service
    yield service
    app.dependency_overrides.clear()


@pytest.fixture
async def api(server: ServerService) -> Any:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client
    await wait_for_deletions()


def _files(folder: Path) -> list[str]:
    return sorted(str(p.relative_to(folder)) for p in folder.rglob("*"))


async def _delete(api: httpx.AsyncClient, world_id: str, confirm: str | None, status: int) -> Any:
    params = {} if confirm is None else {"confirm": confirm}
    response = await api.delete(f"{API}/worlds/{world_id}", params=params, headers=ADMIN)
    assert response.status_code == status, response.text
    return response.json()


async def test_a_delete_removes_the_world_and_nothing_else(
    api: httpx.AsyncClient, settings: Settings
) -> None:
    before = {i: _files(world_for(settings, i).data_dir) for i in ("main", "other")}

    answer = await _delete(api, "test", "test", 200)
    await wait_for_deletions()

    assert [w["id"] for w in answer["data"]["worlds"]] == ["main", "other", "broken"]
    stored = read_registry(registry_path(settings))
    assert stored is not None
    assert stored.get("test") is None
    assert not world_for(settings, "test").data_dir.exists()
    assert not world_for(settings, "test").state_dir.exists()
    assert list((settings.data_dir / "worlds").glob(".deleting-*")) == []
    assert list((settings.vsmanager_dir / "worlds").glob(".deleting-*")) == []
    assert {i: _files(world_for(settings, i).data_dir) for i in ("main", "other")} == before


@pytest.mark.parametrize(
    ("world_id", "setup"),
    [("main", "primary"), ("test", "active"), ("test", "creating")],
)
async def test_protected_worlds(
    api: httpx.AsyncClient,
    settings: Settings,
    world_id: str,
    setup: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    registry = current_registry()
    assert registry is not None
    if setup == "active":
        _use(settings, registry.model_copy(update={"active": "test"}))
    elif setup == "creating":
        worlds = [_entry("test", "creating") if w.id == "test" else w for w in registry.worlds]
        _use(settings, registry.model_copy(update={"worlds": worlds}))
    before = registry_path(settings).read_bytes()

    answer = await _delete(api, world_id, world_id, 409)

    assert answer["detail"]["code"] == "WORLD_PROTECTED"
    assert registry_path(settings).read_bytes() == before
    assert world_for(settings, world_id).data_dir.exists()


@pytest.mark.parametrize("confirm", [None, "", "Test", "other"])
async def test_a_wrong_confirm_is_422(
    api: httpx.AsyncClient, settings: Settings, confirm: str | None
) -> None:
    before = registry_path(settings).read_bytes()

    answer = await _delete(api, "test", confirm, 422)

    assert answer["detail"]["code"] == "WORLD_CONFIRM_MISMATCH"
    assert registry_path(settings).read_bytes() == before


async def test_an_unknown_world_is_404(api: httpx.AsyncClient) -> None:
    answer = await _delete(api, "nowhere", "nowhere", 404)

    assert answer["detail"]["code"] == "WORLD_NOT_FOUND"


async def test_a_failed_world_can_be_deleted(api: httpx.AsyncClient) -> None:
    await _delete(api, "broken", "broken", 200)


async def test_main_once_neither_primary_nor_active_retires_its_id(
    api: httpx.AsyncClient, settings: Settings
) -> None:
    registry = current_registry()
    assert registry is not None
    _use(settings, registry.model_copy(update={"active": "test", "primary": "test"}))

    await _delete(api, "main", "main", 200)
    await wait_for_deletions()

    stored = read_registry(registry_path(settings))
    assert stored is not None
    assert stored.retired_ids == ["main"]
    assert not (settings.data_dir / "serverdata").exists()
    assert new_world_id("Main", stored, settings) == "main-2"


async def test_a_failed_registry_write_puts_the_folders_back(
    api: httpx.AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail(*_: object, **__: object) -> None:
        raise OSError(28, "No space left on device")

    monkeypatch.setattr(world_registry, "write_atomically", fail)

    answer = await _delete(api, "test", "test", 500)

    assert answer["detail"]["code"] == "WORLDS_WRITE_FAILED"
    assert (world_for(settings, "test").data_dir / "serverconfig.json").exists()
    assert (world_for(settings, "test").state_dir / "mods.json").exists()
    assert list((settings.data_dir / "worlds").glob(".deleting-*")) == []


async def test_monitor_is_403(api: httpx.AsyncClient) -> None:
    response = await api.delete(
        f"{API}/worlds/test", params={"confirm": "test"}, headers={"X-API-Key": TEST_MONITOR_KEY}
    )

    assert response.status_code == 403


def _hold(monkeypatch: pytest.MonkeyPatch, step: str) -> tuple[asyncio.Event, asyncio.Event]:
    """Hold the creation at `step` (`_bytes_to_copy` or `_copy_all`) until released."""
    reached, release = asyncio.Event(), asyncio.Event()
    original = create_module.asyncio.to_thread

    async def held(func: Any, *args: Any) -> Any:
        if func.__name__ == step:
            reached.set()
            await release.wait()
        return await original(func, *args)

    monkeypatch.setattr(create_module.asyncio, "to_thread", held)
    return reached, release


async def test_every_world_a_creation_reads_is_protected(
    api: httpx.AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Review M3: the source and the world the players come from."""
    reached, release = _hold(monkeypatch, "_copy_all")
    body = {"name": "New", "start_from": "mods", "source": "test", "copy_players_from": "other"}
    response = await api.post(f"{API}/worlds", json=body, headers=ADMIN)
    assert response.status_code == 202, response.text
    await reached.wait()

    for world_id in ("test", "other"):
        answer = await _delete(api, world_id, world_id, 409)
        assert answer["detail"]["code"] == "WORLD_PROTECTED"
    release.set()
    await create_module.wait_for_creation()
    assert world_for(settings, "test").data_dir.exists()
    assert world_for(settings, "other").data_dir.exists()


async def test_a_source_deleted_while_sizes_are_measured_refuses_the_creation(
    api: httpx.AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Review H2: the sources are checked again after the measurement."""
    reached, release = _hold(monkeypatch, "_bytes_to_copy")
    body = {"name": "New", "start_from": "mods", "source": "other"}
    creating = asyncio.create_task(api.post(f"{API}/worlds", json=body, headers=ADMIN))
    await reached.wait()

    await _delete(api, "other", "other", 200)
    release.set()
    response = await creating

    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "WORLD_NOT_FOUND"
    registry = current_registry()
    assert registry is not None
    assert registry.get("new") is None


async def test_a_switch_while_sizes_are_measured_refuses_the_creation(
    api: httpx.AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Review H2: the plan watched the old active world, so it is not used."""
    reached, release = _hold(monkeypatch, "_bytes_to_copy")
    body = {"name": "New", "start_from": "mods", "source": "test"}
    creating = asyncio.create_task(api.post(f"{API}/worlds", json=body, headers=ADMIN))
    await reached.wait()

    response = await api.post(f"{API}/worlds/test/activate", headers=ADMIN)
    assert response.status_code == 200, response.text
    release.set()
    response = await creating

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "WORLD_BUSY"
    registry = current_registry()
    assert registry is not None
    assert registry.get("new") is None
