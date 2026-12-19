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

import vintagestory_api.services.mod_copy as copy_module
import vintagestory_api.services.world_create as create_module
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
from vintagestory_api.services.world_create import _Creation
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


def copy(
    client: TestClient,
    slugs: list[str],
    *,
    fingerprint: str | None = None,
    headers: Any = ADMIN,
    **extra: Any,
) -> Any:
    if fingerprint is None:
        fingerprint = compare(client).json()["data"]["fingerprint"]
    body = {"from": "test", "fingerprint": fingerprint, "slugs": slugs, **extra}
    return client.post(f"{MODS}/copy-from", json=body, headers=headers)


def mods_files(service: ModService) -> list[str]:
    return sorted(p.name for p in service.state_manager.mods_dir.iterdir())


class TestCopy:
    """AC 2 to 6 (FR422; ADR-4 decisions 3 to 5)."""

    def test_copies_the_chosen_changes_and_no_others(
        self, client: TestClient, service: ModService, source: World
    ) -> None:
        put(source, "new.zip", "new", asset_id=9, source="moddb")
        put(source, "ver_2.zip", "ver", "2.0.0", source="url", source_url="https://x.test/v.zip")
        put(source, "skip.zip", "skip")
        install(service, "ver_1.zip", "ver", "1.0.0")
        install(service, "old.zip", "old")

        response = copy(client, ["new", "VER", "old"])

        assert response.status_code == 200, response.text
        data = response.json()["data"]
        assert data == {
            "copied": [
                {"slug": "new", "change": "added"},
                {"slug": "old", "change": "removed"},
                {"slug": "ver", "change": "version"},
            ],
            "failed": None,
            "mod_config_files": 0,
            "pending_restart": False,
        }
        assert mods_files(service) == ["new.zip", "ver_2.zip"]
        state = json.loads(service.state_manager.state_file.read_text())
        assert state["new.zip"]["asset_id"] == 9
        assert state["ver_2.zip"]["source_url"] == "https://x.test/v.zip"
        assert [d["slug"] for d in compare(client).json()["data"]["differences"]] == ["skip"]

    def test_copies_mod_settings_when_asked(
        self, client: TestClient, settings: Settings, source: World
    ) -> None:
        (source.data_dir / "ModConfig").mkdir()
        (source.data_dir / "ModConfig" / "a.json").write_text("{}")

        response = copy(client, [], copy_mod_config=True)

        assert response.status_code == 200, response.text
        assert response.json()["data"]["mod_config_files"] == 1
        assert (world_for(settings, "main").data_dir / "ModConfig" / "a.json").exists()

    def test_a_running_game_needs_a_restart(
        self, client: TestClient, service: ModService, source: World
    ) -> None:
        put(source, "new.zip", "new")
        service.set_server_running(True)

        response = copy(client, ["new"])

        assert response.json()["data"]["pending_restart"] is True
        assert client.get(MODS, headers=ADMIN).json()["data"]["pending_restart"] is True

    def test_a_changed_list_is_refused_and_nothing_changes(
        self, client: TestClient, service: ModService, source: World
    ) -> None:
        put(source, "new.zip", "new")
        fingerprint = compare(client).json()["data"]["fingerprint"]
        install(service, "other.zip", "other")

        response = copy(client, ["new"], fingerprint=fingerprint)

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "MODS_CHANGED"
        assert mods_files(service) == ["other.zip"]

    def test_a_changed_source_list_is_refused(
        self, client: TestClient, service: ModService, source: World
    ) -> None:
        put(source, "new.zip", "new")
        fingerprint = compare(client).json()["data"]["fingerprint"]
        put(source, "more.zip", "more")

        response = copy(client, ["new"], fingerprint=fingerprint)

        assert response.json()["detail"]["code"] == "MODS_CHANGED"
        assert mods_files(service) == []

    def test_refused_while_another_mod_operation_runs(
        self, client: TestClient, service: ModService, source: World
    ) -> None:
        put(source, "new.zip", "new")
        fingerprint = compare(client).json()["data"]["fingerprint"]

        with service._hold("something"):
            response = copy(client, ["new"], fingerprint=fingerprint)

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "MODS_BUSY"
        assert mods_files(service) == []

    def test_a_busy_world_is_refused_without_reading_the_other_world(
        self, client: TestClient, service: ModService, source: World, monkeypatch: Any
    ) -> None:
        """Review (2026-12-18) L7: the busy checks come before any read of the other world."""
        put(source, "new.zip", "new")
        fingerprint = compare(client).json()["data"]["fingerprint"]
        reads: list[str] = []

        def read(world_id: str, data_dir: Path, state_dir: Path) -> list[Any]:
            reads.append(world_id)
            return []

        monkeypatch.setattr(copy_module, "read_world_mods", read)

        with service._hold("something"):
            busy = copy(client, ["new"], fingerprint=fingerprint)
        monkeypatch.setattr(create_module, "_creation", _Creation("new", frozenset({"main"})))
        creating = copy(client, ["new"], fingerprint=fingerprint)

        assert (busy.status_code, busy.json()["detail"]["code"]) == (409, "MODS_BUSY")
        assert (creating.status_code, creating.json()["detail"]["code"]) == (409, "WORLD_BUSY")
        assert reads == []

    def test_refused_while_a_world_is_created_from_the_active_world(
        self, client: TestClient, service: ModService, source: World, monkeypatch: Any
    ) -> None:
        put(source, "new.zip", "new")
        monkeypatch.setattr(create_module, "_creation", _Creation("new", frozenset({"main"})))

        response = copy(client, ["new"])

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "WORLD_BUSY"
        assert mods_files(service) == []

    def test_a_creation_from_another_world_does_not_refuse(
        self, client: TestClient, source: World, monkeypatch: Any
    ) -> None:
        put(source, "new.zip", "new")
        monkeypatch.setattr(create_module, "_creation", _Creation("new", frozenset({"test"})))

        assert copy(client, ["new"]).status_code == 200

    def test_a_slug_that_is_not_a_difference_is_refused(
        self, client: TestClient, service: ModService, source: World
    ) -> None:
        put(source, "new.zip", "new")

        response = copy(client, ["new", "nope"])

        assert response.status_code == 400
        assert response.json()["detail"]["code"] == "VALIDATION_ERROR"
        assert "nope" in response.json()["detail"]["message"]
        assert mods_files(service) == []

    def test_a_failure_part_way_names_the_changes_made(
        self, client: TestClient, service: ModService, source: World
    ) -> None:
        put(source, "a.zip", "a")
        put(source, "b.zip", "b")
        (service.state_manager.mods_dir / "b.zip").write_bytes(b"not a mod")

        response = copy(client, ["a", "b"])

        assert response.status_code == 200, response.text
        data = response.json()["data"]
        assert data["copied"] == [{"slug": "a", "change": "added"}]
        assert data["failed"]["slug"] == "b"
        assert data["failed"]["code"] == "MOD_FILE_CONFLICT"
        state = json.loads(service.state_manager.state_file.read_text())
        assert sorted(state) == ["a.zip"]

    def test_refusals_of_the_world(self, client: TestClient) -> None:
        for world_id, code in (("main", "MODS_COPY_SAME_WORLD"), ("nope", "WORLD_NOT_FOUND")):
            body: dict[str, Any] = {"from": world_id, "fingerprint": "x", "slugs": []}
            response = client.post(f"{MODS}/copy-from", json=body, headers=ADMIN)
            assert response.json()["detail"]["code"] == code

    def test_admin_only(self, client: TestClient, source: World) -> None:
        response = copy(client, [], headers=MONITOR)

        assert response.status_code == 403

    def test_unknown_fields_are_refused(self, client: TestClient) -> None:
        body = {"from_world": "test", "fingerprint": "x"}

        assert client.post(f"{MODS}/copy-from", json=body, headers=ADMIN).status_code == 422
