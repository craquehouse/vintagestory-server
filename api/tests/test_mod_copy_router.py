"""`GET /mods/compare` and `POST /mods/copy-from` (Story 32.4, Epic 32 ADR-4)."""

from __future__ import annotations

import io
import json
import zipfile
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient

from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.models.mods import ModState
from vintagestory_api.services.mod_updates import (
    ModUpdateService,
    ModUpdateStore,
    get_mod_update_service,
)
from vintagestory_api.services.mods import ModService, get_mod_service
from vintagestory_api.services.pending_restart import PendingRestartState
from vintagestory_api.services.world_registry import WorldEntry, WorldSource, new_registry
from vintagestory_api.services.worlds import World, set_registry, world_for

ADMIN = {"X-API-Key": TEST_ADMIN_KEY}
MONITOR = {"X-API-Key": TEST_MONITOR_KEY}
MODS = "/api/v1alpha1/mods"
T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)


def zip_bytes(modid: str, version: str) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr("modinfo.json", json.dumps({"modid": modid, "name": modid, "version": version}))
    return buffer.getvalue()


def _entry(world_id: str, state: str = "ready") -> WorldEntry:
    return WorldEntry.model_validate(
        {
            "id": world_id,
            "name": world_id.capitalize(),
            "state": state,
            "error": None,
            "created_at": T0,
            "source": WorldSource(start_from="blank", world_id=None),
            "size_bytes": None,
            "size_at": None,
        }
    )


def put(world: World, filename: str, slug: str, version: str = "1.0.0", **extra: Any) -> None:
    """A mod in a world that is not active: its file and its mods.json entry."""
    mods_dir = world.data_dir / "Mods"
    mods_dir.mkdir(parents=True, exist_ok=True)
    (mods_dir / filename).write_bytes(zip_bytes(slug, version))
    world.state_dir.mkdir(parents=True, exist_ok=True)
    state_file = world.state_dir / "mods.json"
    data: dict[str, Any] = json.loads(state_file.read_text()) if state_file.exists() else {}
    data[filename] = ModState(
        filename=filename,
        slug=slug,
        version=version,
        enabled=not filename.endswith(".disabled"),
        installed_at=T0,
        **extra,
    ).model_dump(mode="json")
    state_file.write_text(json.dumps(data))


def install(service: ModService, filename: str, slug: str, version: str = "1.0.0") -> None:
    """A mod in the active world, as the manager installs it."""
    path = service.state_manager.mods_dir / filename
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(zip_bytes(slug, version))
    service.state_manager.set_mod_state(
        filename,
        ModState(
            filename=filename,
            slug=slug,
            version=version,
            enabled=not filename.endswith(".disabled"),
            installed_at=T0,
        ),
    )
    service.state_manager.save()


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY
    )


@pytest.fixture
def source(settings: Settings) -> World:
    registry = new_registry(T0)
    worlds = [*registry.worlds, _entry("test"), _entry("new", "creating")]
    set_registry(registry.model_copy(update={"worlds": worlds}))
    world = world_for(settings, "test")
    world.data_dir.mkdir(parents=True)
    return world


@pytest.fixture
def service(settings: Settings, source: World) -> ModService:
    main = world_for(settings, "main")
    svc = ModService(
        state_dir=main.state_dir,
        mods_dir=main.data_dir / "Mods",
        restart_state=PendingRestartState(),
        cache_dir=settings.cache_dir,
        game_version_provider=lambda: "1.22.7",
    )
    svc.state_manager.mods_dir.mkdir(parents=True)
    return svc


@pytest.fixture
def update_service(settings: Settings, service: ModService) -> ModUpdateService:
    return ModUpdateService(
        store=ModUpdateStore(world_for(settings, "main").state_dir),
        mod_source=service,
        game_version_provider=lambda: "1.22.7",
    )


@pytest.fixture
def client(
    settings: Settings, service: ModService, update_service: ModUpdateService
) -> Generator[TestClient]:
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_mod_service] = lambda: service
    app.dependency_overrides[get_mod_update_service] = lambda: update_service
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


def compare(client: TestClient, world_id: str = "test", headers: Any = ADMIN) -> Any:
    return client.get(f"{MODS}/compare", params={"from": world_id}, headers=headers)


class TestCompare:
    """AC 1 (FR421; ADR-4 decision 2)."""

    @pytest.mark.parametrize("headers", [ADMIN, MONITOR])
    def test_lists_the_differences_for_any_role(
        self, client: TestClient, service: ModService, source: World, headers: Any
    ) -> None:
        put(source, "new.zip", "new", asset_id=9, source="moddb")
        put(source, "same.zip", "same")
        install(service, "same.zip", "same")
        install(service, "old.zip", "old")

        response = compare(client, headers=headers)

        assert response.status_code == 200, response.text
        data = response.json()["data"]
        assert data["from"] == "test"
        assert data["active"] == "main"
        assert data["has_mod_config"] is False
        assert len(data["fingerprint"]) == 64
        assert [(d["slug"], d["change"]) for d in data["differences"]] == [
            ("new", "added"),
            ("old", "removed"),
        ]
        added = data["differences"][0]
        assert added["active_mod"] is None
        assert added["from_mod"] == {
            "filename": "new.zip",
            "version": "1.0.0",
            "enabled": True,
            "source": "moddb",
            "source_url": None,
            "asset_id": 9,
        }

    def test_says_when_the_source_has_mod_settings(self, client: TestClient, source: World) -> None:
        (source.data_dir / "ModConfig").mkdir()

        assert compare(client).json()["data"]["has_mod_config"] is True

    def test_needs_a_key(self, client: TestClient) -> None:
        assert compare(client, headers={}).status_code == 401

    @pytest.mark.parametrize(
        ("world_id", "status", "code"),
        [
            ("nope", 404, "WORLD_NOT_FOUND"),
            ("main", 400, "MODS_COPY_SAME_WORLD"),
            ("new", 409, "WORLD_BUSY"),
        ],
    )
    def test_refusals(self, client: TestClient, world_id: str, status: int, code: str) -> None:
        response = compare(client, world_id)

        assert response.status_code == status, response.text
        assert response.json()["detail"]["code"] == code

    def test_an_unreadable_source_list_is_refused(self, client: TestClient, source: World) -> None:
        source.state_dir.mkdir(parents=True)
        (source.state_dir / "mods.json").write_text("{broken")

        response = compare(client)

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "MODS_SOURCE_UNREADABLE"

    def test_an_unusable_worlds_list_is_refused(self, client: TestClient) -> None:
        set_registry(None, invalid="not JSON")

        response = compare(client)

        assert response.status_code == 502
        assert response.json()["detail"]["code"] == "WORLDS_INVALID"

    def test_from_is_required(self, client: TestClient) -> None:
        assert client.get(f"{MODS}/compare", headers=ADMIN).status_code == 422
