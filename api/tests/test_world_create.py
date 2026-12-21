"""Creating a world through the route (Story 31.3 Task 2, Epic 31 ADR-4).

Worlds are made by hand in `tmp_path`; each creation's background task is awaited with
`wait_for_creation()`.
"""

from __future__ import annotations

import asyncio
import json
import shutil
import zipfile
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
from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.models.modpack_import import ModpackMissingDependency
from vintagestory_api.services.mod_state import ModStateManager
from vintagestory_api.services.mods import ModService
from vintagestory_api.services.server import ServerService, get_server_service
from vintagestory_api.services.world_create import (
    CreateRequest,
    NewWorldContents,
    WorldContentsError,
    wait_for_creation,
)
from vintagestory_api.services.world_options import clear_cache
from vintagestory_api.services.world_registry import (
    WorldEntry,
    WorldSource,
    new_registry,
    read_registry,
    write_registry,
)
from vintagestory_api.services.world_service import wait_for_size_measurements
from vintagestory_api.services.worlds import (
    current_registry,
    registry_path,
    set_active_world_id,
    set_registry,
    world_for,
)

API = "/api/v1alpha1"
T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)
ADMIN = {"X-API-Key": TEST_ADMIN_KEY}


def _zip(path: Path, modid: str) -> None:
    with zipfile.ZipFile(path, "w") as zf:
        zf.writestr("modinfo.json", json.dumps({"modid": modid, "name": modid, "version": "1.0.0"}))


def _make_main(settings: Settings) -> None:
    """Main with a config, a save, mods (one disabled), mod settings, players, logs."""
    world = world_for(settings, "main")
    data = world.data_dir
    for folder in (
        "Mods",
        "ModConfig",
        "Playerdata",
        "Logs",
        "Cache",
        "Backups",
        "BackupSaves",
        "Saves",
    ):
        (data / folder).mkdir(parents=True)
    (data / "serverconfig.json").write_text(
        json.dumps(
            {
                "ServerName": "Craque",
                "Port": 42420,
                "WhitelistMode": 1,
                "ModPaths": ["Mods", str(data / "Mods")],
                "WorldConfig": {"WorldName": "Spring", "Seed": "123", "SaveFileLocation": None},
            }
        )
    )
    (data / "Saves" / "default.vcdbs").write_bytes(b"save")
    _zip(data / "Mods" / "alpha.zip", "alpha")
    _zip(data / "Mods" / "beta.zip", "beta")
    (data / "Mods" / "script.cs").write_text("// code mod")
    (data / "Mods" / "unpacked").mkdir()
    (data / "ModConfig" / "alpha.json").write_text("{}")
    (data / "Logs" / "server-main.log").write_text("log")
    (data / "Cache" / "x").write_text("cache")
    (data / "Backups" / "b.zip").write_text("backup")
    (data / "BackupSaves" / "s").write_text("save backup")
    for name in ("playerswhitelisted.json", "playersbanned.json", "playerdata.json"):
        (data / "Playerdata" / name).write_text(f'["{name}"]')
    state = world.state_dir
    state.mkdir(parents=True)
    manager = ModStateManager(state, data / "Mods")
    manager.sync_state_with_disk()
    beta = manager.get_mod("beta.zip")
    assert beta is not None
    (data / "Mods" / "beta.zip").rename(data / "Mods" / "beta.zip.disabled")
    manager.remove_mod("beta.zip")
    manager.set_mod_state(
        "beta.zip.disabled",
        beta.model_copy(update={"filename": "beta.zip.disabled", "enabled": False}),
    )
    manager.save()
    (state / "mod-updates.json").write_text("{}")
    (state / "pending-config-edits.json").write_text("{}")
    (state / "entity_spawning.json").write_text("{}")
    (state / "config-history").mkdir()
    (state / "players").mkdir()
    (state / "players" / "history.json").write_text("{}")
    (state / "players" / "history.unreadable-1.json").write_text("{}")


@pytest.fixture
def settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    monkeypatch.setenv("VS_DATA_DIR", str(tmp_path))
    return Settings(
        data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY
    )


@pytest.fixture
def server(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> Generator[ServerService]:
    _make_main(settings)
    registry = new_registry(T0).model_copy(update={"main_state_moved_at": T0})
    write_registry(registry_path(settings), registry)
    set_registry(registry)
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
    await wait_for_creation()
    await wait_for_size_measurements()


async def _create(api: httpx.AsyncClient, body: dict[str, Any], status: int = 202) -> Any:
    response = await api.post(f"{API}/worlds", json=body, headers=ADMIN)
    assert response.status_code == status, response.text
    return response.json()


def _files(folder: Path) -> dict[str, bytes]:
    return {
        str(p.relative_to(folder)): p.read_bytes() for p in sorted(folder.rglob("*")) if p.is_file()
    }


def _entry(world_id: str) -> WorldEntry:
    registry = current_registry()
    assert registry is not None
    entry = registry.get(world_id)
    assert entry is not None
    return entry


def _config(settings: Settings, world_id: str) -> dict[str, Any]:
    return json.loads((world_for(settings, world_id).data_dir / "serverconfig.json").read_text())


class TestBlank:
    """AC 1, 5, 8."""

    async def test_a_blank_world(self, api: httpx.AsyncClient, settings: Settings) -> None:
        answer = await _create(api, {"name": "Test world", "start_from": "blank", "seed": "42"})

        assert answer["data"]["world_id"] == "test-world"
        created = next(w for w in answer["data"]["worlds"] if w["id"] == "test-world")
        assert created["state"] == "creating"
        assert created["source"] == {"start_from": "blank", "world_id": None, "name": None}
        await wait_for_creation()

        assert _entry("test-world").state == "ready"
        config = _config(settings, "test-world")
        assert config["ServerName"] == "Craque - Test world"
        assert config["Port"] == 42420
        assert config["WhitelistMode"] == 2
        assert config["ModPaths"] == ["Mods", str(settings.data_dir / "worlds/test-world/Mods")]
        assert config["WorldConfig"] == {
            "WorldName": "Test world",
            "Seed": "42",
            "SaveFileLocation": None,
        }
        world = world_for(settings, "test-world")
        assert sorted(_files(world.data_dir)) == ["serverconfig.json"]
        # No player files, so the whitelist is on and empty; no player history (AC 8)
        assert not (world.data_dir / "Playerdata").exists()
        assert world.state_dir.is_dir()
        assert not (world.state_dir / "players" / "history.json").exists()
        assert not list((settings.data_dir / "worlds").glob(".incoming-*"))

    async def test_players_copied_from_another_world(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        await _create(api, {"name": "Test", "start_from": "blank", "copy_players_from": "main"})
        await wait_for_creation()

        playerdata = world_for(settings, "test").data_dir / "Playerdata"
        assert sorted(p.name for p in playerdata.iterdir()) == [
            "playerdata.json",
            "playersbanned.json",
            "playerswhitelisted.json",
        ]

    async def test_notes_are_shared_with_the_new_world(
        self, api: httpx.AsyncClient, settings: Settings, server: ServerService
    ) -> None:
        note = {"uid": "uid-1", "name": "Alice", "text": "Builds castles"}
        response = await api.put(f"{API}/players/notes", json=note, headers=ADMIN)
        assert response.status_code == 200, response.text
        await _create(api, {"name": "Test", "start_from": "blank"})
        await wait_for_creation()
        set_active_world_id("test")

        response = await api.get(f"{API}/players/notes", headers=ADMIN)

        assert "Builds castles" in response.text


class TestMods:
    """AC 2."""

    async def test_mods_keep_their_enabled_state(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        await _create(api, {"name": "Modded", "start_from": "mods", "source": "main"})
        await wait_for_creation()

        world = world_for(settings, "modded")
        assert sorted(p.name for p in (world.data_dir / "Mods").iterdir()) == [
            "alpha.zip",
            "beta.zip.disabled",
        ]
        state = ModStateManager(world.state_dir, world.data_dir / "Mods")
        state.load()
        assert {m.filename: m.enabled for m in state.list_mods()} == {
            "alpha.zip": True,
            "beta.zip.disabled": False,
        }
        assert (world.state_dir / "mods").is_dir()
        assert not (world.state_dir / "mod-updates.json").exists()
        assert (world.data_dir / "ModConfig" / "alpha.json").exists()
        assert not (world.data_dir / "Saves").exists()

    async def test_without_mod_config(self, api: httpx.AsyncClient, settings: Settings) -> None:
        await _create(
            api,
            {"name": "Modded", "start_from": "mods", "source": "main", "copy_mod_config": False},
        )
        await wait_for_creation()

        assert not (world_for(settings, "modded").data_dir / "ModConfig").exists()

    async def test_from_the_running_world(
        self, api: httpx.AsyncClient, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(server, "_process", SimpleNamespace(returncode=None, pid=4242))

        await _create(api, {"name": "Modded", "start_from": "mods", "source": "main"})
        await wait_for_creation()

        assert _entry("modded").state == "ready"

    async def test_a_mod_operation_on_the_source_is_refused(
        self, api: httpx.AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        mods_module.get_mod_service()
        monkeypatch.setattr(ModService, "busy_mod_ids", property(lambda _: frozenset({"alpha"})))
        before = registry_path(settings).read_bytes()

        answer = await _create(api, {"name": "Modded", "start_from": "mods", "source": "main"}, 409)

        assert answer["detail"]["code"] == "WORLD_BUSY"
        assert registry_path(settings).read_bytes() == before

    async def test_a_change_during_the_copy_fails_the_creation(
        self, api: httpx.AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        write_config = create_module.write_config
        mods_json = world_for(settings, "main").state_dir / "mods.json"

        def write_then_change(path: Path, config: dict[str, object]) -> None:
            # The config is written last, after every file is copied
            write_config(path, config)
            mods_json.write_text(mods_json.read_text().replace("alpha", "alpha2"))

        monkeypatch.setattr(create_module, "write_config", write_then_change)

        await _create(api, {"name": "Modded", "start_from": "mods", "source": "main"})
        await wait_for_creation()

        assert (_entry("modded").state, _entry("modded").error) == ("failed", "source_changed")
        assert not world_for(settings, "modded").data_dir.exists()


class TestCopy:
    """AC 3."""

    async def test_a_full_copy_copies_what_adr_4_lists(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        await _create(api, {"name": "Copy", "start_from": "copy", "source": "main"})
        await wait_for_creation()

        assert _entry("copy").state == "ready"
        world = world_for(settings, "copy")
        data = sorted(p.name for p in world.data_dir.iterdir())
        assert data == ["ModConfig", "Mods", "Playerdata", "Saves", "serverconfig.json"]
        assert (world.data_dir / "Saves" / "default.vcdbs").read_bytes() == b"save"
        assert sorted(p.name for p in (world.data_dir / "Mods").iterdir()) == [
            "alpha.zip",
            "beta.zip.disabled",
            "script.cs",
            "unpacked",
        ]
        state = sorted(p.name for p in world.state_dir.iterdir())
        assert state == ["entity_spawning.json", "mod-updates.json", "mods", "mods.json", "players"]
        assert list((world.state_dir / "players").iterdir()) == []
        config = _config(settings, "copy")
        assert config["ServerName"] == "Craque - Copy"
        assert config["WhitelistMode"] == 2
        assert config["WorldConfig"] == {
            "WorldName": "Spring",
            "Seed": "123",
            "SaveFileLocation": None,
        }
        assert config["ModPaths"] == ["Mods", str(settings.data_dir / "worlds/copy/Mods")]

    async def test_stratums_world_files_are_not_copied(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        """Epic 33 ADR-3 decision 7: a copy gets Stratum's defaults, and its own stats
        `ServerId`, on its first start (Story 33.4)."""
        source = world_for(settings, "main").data_dir
        for name in (
            "stratum.json",
            "stratum-commands.json",
            "stratum-performance.json",
            "serverroles.json",
        ):
            (source / name).write_text("{}")
        (source / "serverroles.json.bak").write_text("{}")

        await _create(api, {"name": "Copy", "start_from": "copy", "source": "main"})
        await wait_for_creation()

        data = sorted(p.name for p in world_for(settings, "copy").data_dir.iterdir())
        assert data == [
            "ModConfig",
            "Mods",
            "Playerdata",
            "Saves",
            "serverconfig.json",
            "serverroles.json.bak",
        ]

    async def test_links_are_copied_as_links(
        self, api: httpx.AsyncClient, settings: Settings, tmp_path: Path
    ) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "secret").write_text("not copied")
        (world_for(settings, "main").data_dir / "Macros").symlink_to(outside)

        await _create(api, {"name": "Copy", "start_from": "copy", "source": "main"})
        await wait_for_creation()

        macros = world_for(settings, "copy").data_dir / "Macros"
        assert macros.is_symlink()

    async def test_a_running_source_is_refused(
        self,
        api: httpx.AsyncClient,
        settings: Settings,
        server: ServerService,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setattr(server, "_process", SimpleNamespace(returncode=None, pid=4242))
        before = registry_path(settings).read_bytes()

        answer = await _create(api, {"name": "Copy", "start_from": "copy", "source": "main"}, 409)

        assert answer["detail"]["code"] == "WORLD_SOURCE_RUNNING"
        assert registry_path(settings).read_bytes() == before

    async def test_a_save_outside_the_world_is_refused(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        config_path = world_for(settings, "main").data_dir / "serverconfig.json"
        config = json.loads(config_path.read_text())
        config["WorldConfig"]["SaveFileLocation"] = "/srv/saves/spring.vcdbs"
        config_path.write_text(json.dumps(config))

        answer = await _create(api, {"name": "Copy", "start_from": "copy", "source": "main"}, 409)

        assert answer["detail"]["code"] == "WORLD_SAVE_OUTSIDE"
        assert not (settings.data_dir / "worlds").exists()

    async def test_no_start_while_the_active_world_is_copied(
        self, api: httpx.AsyncClient, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        release = asyncio.Event()
        copying = asyncio.Event()
        original = create_module.asyncio.to_thread

        async def held(func: Any, *args: Any) -> Any:
            if func.__name__ == "_copy_all":
                copying.set()
                await release.wait()
            return await original(func, *args)

        monkeypatch.setattr(create_module.asyncio, "to_thread", held)

        await _create(api, {"name": "Copy", "start_from": "copy", "source": "main"})
        await copying.wait()
        response = await api.post(f"{API}/server/start", headers=ADMIN)

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "WORLD_BUSY"
        release.set()
        await wait_for_creation()
        assert server.world_copy_running is False


class TestRefusalsAndFailures:
    """AC 6 (FR414)."""

    async def test_too_little_space(
        self, api: httpx.AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def one_gib_free(_path: Path) -> SimpleNamespace:
            return SimpleNamespace(free=1024**3)

        monkeypatch.setattr(create_module.shutil, "disk_usage", one_gib_free)
        before = registry_path(settings).read_bytes()

        answer = await _create(api, {"name": "Modded", "start_from": "mods", "source": "main"}, 409)

        assert answer["detail"]["code"] == "WORLD_DISK_SPACE"
        assert registry_path(settings).read_bytes() == before
        assert not (settings.data_dir / "worlds").exists()

    async def test_one_creation_at_a_time(
        self, api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        release = asyncio.Event()
        original = create_module.asyncio.to_thread

        async def held(func: Any, *args: Any) -> Any:
            if func.__name__ == "_copy_all":
                await release.wait()
            return await original(func, *args)

        monkeypatch.setattr(create_module.asyncio, "to_thread", held)
        await _create(api, {"name": "First", "start_from": "blank"})

        answer = await _create(api, {"name": "Second", "start_from": "blank"}, 409)

        assert answer["detail"]["code"] == "WORLD_BUSY"
        release.set()
        await wait_for_creation()
        assert _entry("first").state == "ready"

    async def test_a_failure_part_way_leaves_nothing_and_changes_no_other_world(
        self, api: httpx.AsyncClient, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        main = world_for(settings, "main")
        main_before = _files(main.data_dir) | {
            f"state/{k}": v for k, v in _files(main.state_dir).items()
        }
        copytree = shutil.copytree
        calls = 0

        def fail_second(*args: Any, **kwargs: Any) -> Any:
            nonlocal calls
            calls += 1
            if calls == 2:
                raise OSError(5, "Input/output error")
            return copytree(*args, **kwargs)

        monkeypatch.setattr(create_module.shutil, "copytree", fail_second)

        await _create(api, {"name": "Copy", "start_from": "copy", "source": "main"})
        await wait_for_creation()

        assert (_entry("copy").state, _entry("copy").error) == ("failed", "copy_failed")
        assert list((settings.data_dir / "worlds").iterdir()) == []
        assert list((settings.vsmanager_dir / "worlds").glob(".incoming-*")) == []
        assert not world_for(settings, "copy").state_dir.exists()
        main_after = _files(main.data_dir) | {
            f"state/{k}": v for k, v in _files(main.state_dir).items()
        }
        assert main_after == main_before
        stored = read_registry(registry_path(settings))
        assert stored is not None
        assert [w.id for w in stored.worlds] == ["main", "copy"]

    async def test_the_new_world_is_not_switched_to_while_creating(
        self, api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        release = asyncio.Event()
        original = create_module.asyncio.to_thread

        async def held(func: Any, *args: Any) -> Any:
            if func.__name__ == "_copy_all":
                await release.wait()
            return await original(func, *args)

        monkeypatch.setattr(create_module.asyncio, "to_thread", held)
        await _create(api, {"name": "First", "start_from": "blank"})

        response = await api.post(f"{API}/worlds/first/activate", headers=ADMIN)

        assert response.status_code == 409
        assert response.json()["detail"]["reason"] == "world_not_ready"
        release.set()
        await wait_for_creation()


class TestContents:
    """Story 34.4 (Epic 34 ADR-4 decision 3): a `modpack` world gets its mods and settings
    inside the background creation, in its incoming folders, before they are renamed into
    place; a failure there leaves nothing behind."""

    @staticmethod
    def request(install: Any) -> CreateRequest:
        return CreateRequest(
            name="Packed",
            start_from="modpack",
            contents=NewWorldContents(source_name="Friends", install=install),
        )

    async def test_the_contents_are_installed_before_the_world_is_ready(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        seen: list[tuple[Path, Path]] = []

        async def install(data_in: Path, state_in: Path) -> list[ModpackMissingDependency]:
            seen.append((data_in, state_in))
            assert (data_in / "serverconfig.json").is_file()
            (data_in / "Mods").mkdir()
            (data_in / "Mods" / "carryon.zip").write_bytes(b"zip")
            (state_in / "mods.json").write_text("{}")
            return [
                ModpackMissingDependency(
                    modid="carryonlib", version="1.0.0", required_by="carryon", status="missing"
                )
            ]

        world_id = await create_module.create_world(self.request(install))
        assert _entry(world_id).state == "creating"
        await wait_for_creation()

        entry = _entry(world_id)
        assert (entry.state, entry.error, entry.error_message) == ("ready", None, None)
        assert entry.source == WorldSource(start_from="modpack", world_id=None, name="Friends")
        world = world_for(settings, world_id)
        assert seen == [
            (
                settings.data_dir / "worlds" / f".incoming-{world_id}",
                settings.vsmanager_dir / "worlds" / f".incoming-{world_id}",
            )
        ]
        assert (world.data_dir / "Mods" / "carryon.zip").read_bytes() == b"zip"
        assert (world.state_dir / "mods.json").read_text() == "{}"
        # A blank world's config, made as for `blank`
        assert _config(settings, world_id)["WorldConfig"]["WorldName"] == "Packed"
        stored = json.loads(registry_path(settings).read_text())
        packed = next(w for w in stored["worlds"] if w["id"] == world_id)
        assert packed["source"] == {"start_from": "modpack", "world_id": None, "name": "Friends"}
        assert packed["missing_dependencies"] == [
            {
                "modid": "carryonlib",
                "version": "1.0.0",
                "required_by": "carryon",
                "status": "missing",
            }
        ]
        assert "error_message" not in packed
        response = await api.get(f"{API}/worlds", headers=ADMIN)
        listed = next(w for w in response.json()["data"]["worlds"] if w["id"] == world_id)
        assert listed["source"] == packed["source"]
        assert listed["missing_dependencies"] == packed["missing_dependencies"]
        assert listed["error_message"] is None

    async def test_a_failed_install_leaves_nothing_and_names_what_failed(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        main = world_for(settings, "main")
        main_before = _files(main.data_dir)

        async def install(data_in: Path, state_in: Path) -> list[ModpackMissingDependency]:
            (data_in / "Mods").mkdir()
            (data_in / "Mods" / "alpha.zip").write_bytes(b"half made")
            (state_in / "mods.json").write_text("{}")
            raise WorldContentsError(
                "mod_download_failed", "Downloading carryon 1.0.0 failed: HTTP 500"
            )

        world_id = await create_module.create_world(self.request(install))
        await wait_for_creation()

        entry = _entry(world_id)
        assert (entry.state, entry.error) == ("failed", "mod_download_failed")
        assert entry.error_message == "Downloading carryon 1.0.0 failed: HTTP 500"
        assert entry.missing_dependencies is None
        assert list((settings.data_dir / "worlds").iterdir()) == []
        assert list((settings.vsmanager_dir / "worlds").glob(f"*{world_id}")) == []
        assert _files(main.data_dir) == main_before
        response = await api.get(f"{API}/worlds", headers=ADMIN)
        listed = next(w for w in response.json()["data"]["worlds"] if w["id"] == world_id)
        assert listed["error"] == "mod_download_failed"
        assert listed["error_message"] == "Downloading carryon 1.0.0 failed: HTTP 500"

    async def test_an_unexpected_error_fails_the_creation_too(self, api: httpx.AsyncClient) -> None:
        async def install(data_in: Path, state_in: Path) -> list[ModpackMissingDependency]:
            raise RuntimeError("bug")

        world_id = await create_module.create_world(self.request(install))
        await wait_for_creation()

        entry = _entry(world_id)
        assert (entry.state, entry.error, entry.error_message) == ("failed", "copy_failed", None)

    async def test_other_kinds_write_the_registry_as_before(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        await _create(api, {"name": "Plain", "start_from": "blank"})
        await wait_for_creation()

        stored = json.loads(registry_path(settings).read_text())
        for world in stored["worlds"]:
            assert set(world["source"]) == {"start_from", "world_id"}
            assert not {"error_message", "missing_dependencies"} & set(world)


class TestRequest:
    @pytest.mark.parametrize(
        "body",
        [
            {"name": "X", "start_from": "blank", "source": "main"},
            {"name": "X", "start_from": "mods"},
            {"name": "X", "start_from": "copy"},
            {"name": "X", "start_from": "copy", "source": "main", "seed": "1"},
            {"name": "X", "start_from": "copy", "source": "main", "copy_players_from": "main"},
            {"name": "X", "start_from": "blank", "copy_mod_config": False},
            {"name": "X", "start_from": "nothing"},
            {"name": "X", "start_from": "blank", "extra": 1},
        ],
    )
    async def test_options_that_do_not_fit_are_422(
        self, api: httpx.AsyncClient, body: dict[str, Any]
    ) -> None:
        await _create(api, body, 422)

    @pytest.mark.parametrize(
        ("body", "status", "code"),
        [
            ({"name": "", "start_from": "blank"}, 422, "WORLD_NAME_INVALID"),
            ({"name": "MAIN", "start_from": "blank"}, 409, "WORLD_NAME_TAKEN"),
            ({"name": "X", "start_from": "mods", "source": "nowhere"}, 404, "WORLD_NOT_FOUND"),
            (
                {"name": "X", "start_from": "blank", "copy_players_from": "nowhere"},
                404,
                "WORLD_NOT_FOUND",
            ),
        ],
    )
    async def test_refusals(
        self, api: httpx.AsyncClient, body: dict[str, Any], status: int, code: str
    ) -> None:
        answer = await _create(api, body, status)

        assert answer["detail"]["code"] == code

    async def test_monitor_is_403(self, api: httpx.AsyncClient) -> None:
        response = await api.post(
            f"{API}/worlds",
            json={"name": "X", "start_from": "blank"},
            headers={"X-API-Key": TEST_MONITOR_KEY},
        )

        assert response.status_code == 403

    async def test_a_world_not_ready_cannot_be_primary(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        registry = current_registry()
        assert registry is not None
        failed = WorldEntry(
            id="broken",
            name="Broken",
            state="failed",
            error="copy_failed",
            created_at=T0,
            source=WorldSource(start_from="blank", world_id=None),
            size_bytes=None,
            size_at=None,
        )
        set_registry(registry.model_copy(update={"worlds": [*registry.worlds, failed]}))

        response = await api.patch(f"{API}/worlds/broken", json={"primary": True}, headers=ADMIN)

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "WORLD_BUSY"


async def test_two_creations_racing_through_the_size_check_make_one_world(
    api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Both pass the first checks while the sizes are measured; only one may go on."""
    measuring = 0
    both = asyncio.Event()
    original = create_module.asyncio.to_thread

    async def held(func: Any, *args: Any) -> Any:
        nonlocal measuring
        if func.__name__ == "_bytes_to_copy":
            measuring += 1
            if measuring == 2:
                both.set()
            await both.wait()
        return await original(func, *args)

    monkeypatch.setattr(create_module.asyncio, "to_thread", held)

    first, second = await asyncio.gather(
        api.post(f"{API}/worlds", json={"name": "First", "start_from": "blank"}, headers=ADMIN),
        api.post(f"{API}/worlds", json={"name": "Second", "start_from": "blank"}, headers=ADMIN),
    )
    await wait_for_creation()

    assert sorted([first.status_code, second.status_code]) == [202, 409]
    refused = first if first.status_code == 409 else second
    assert refused.json()["detail"]["code"] == "WORLD_BUSY"
    registry = current_registry()
    assert registry is not None
    assert len(registry.worlds) == 2


class TestPlayStyleAndWorldOptions:
    """Story 32.2 AC 1 to 3 (Epic 32 ADR-2)."""

    @pytest.fixture(autouse=True)
    def game(self, settings: Settings) -> Generator[None]:
        """The installed game's catalogue, from fake assemblies; main's options set."""
        clear_cache()
        mods = settings.server_dir / "Mods"
        mods.mkdir(parents=True)
        (mods / "VSSurvivalMod.dll").write_bytes(fake_assembly(SURVIVAL))
        (mods / "VSCreativeMod.dll").write_bytes(fake_assembly(CREATIVE))
        yield
        clear_cache()

    def _set_main_options(self, settings: Settings, world_configuration: object) -> None:
        path = world_for(settings, "main").data_dir / "serverconfig.json"
        config = json.loads(path.read_text())
        config["WorldConfig"]["PlayStyle"] = "surviveandbuild"
        config["WorldConfig"]["PlayStyleLangCode"] = "surviveandbuild-bands"
        config["WorldConfig"]["WorldConfiguration"] = world_configuration
        path.write_text(json.dumps(config))

    @pytest.mark.parametrize("start_from", ["blank", "mods"])
    async def test_a_world_takes_them(
        self, api: httpx.AsyncClient, server: ServerService, settings: Settings, start_from: str
    ) -> None:
        self._set_main_options(settings, {"playerlives": "1", "mymod-option": 3})
        body: dict[str, Any] = {
            "name": "Shaped",
            "start_from": start_from,
            "seed": "7",
            "play_style": "exploration",
            "world_options": {"worldClimate": "patchy", "allowFallingBlocks": "false"},
        }
        if start_from == "mods":
            body["source"] = "main"

        await _create(api, body)
        await wait_for_creation()

        assert _entry("shaped").state == "ready"
        config = _config(settings, "shaped")
        # Epic 31's keys as before
        assert config["ServerName"] == "Craque - Shaped"
        assert config["Port"] == 42420
        assert config["WhitelistMode"] == 2
        assert config["ModPaths"] == ["Mods", str(settings.data_dir / "worlds/shaped/Mods")]
        # ADR-2 decision 4: the play style's keys, the options on top, the primary's
        # listed key it does not set removed, the mod's key kept (AC 3)
        assert config["WorldConfig"] == {
            "WorldName": "Shaped",
            "Seed": "7",
            "SaveFileLocation": None,
            "PlayStyle": "exploration",
            "PlayStyleLangCode": "preset-exploration",
            "WorldType": "standard",
            "WorldConfiguration": {
                "gameMode": "survival",
                "worldClimate": "patchy",
                "allowFallingBlocks": False,
                "mymod-option": 3,
            },
        }

    async def test_options_alone_keep_the_primarys(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        self._set_main_options(settings, {"playerlives": "1", "mymod-option": 3})

        await _create(
            api,
            {"name": "Tuned", "start_from": "blank", "world_options": {"worldClimate": "patchy"}},
        )
        await wait_for_creation()

        world = _config(settings, "tuned")["WorldConfig"]
        assert world["PlayStyle"] == "surviveandbuild"
        assert world["PlayStyleLangCode"] == "surviveandbuild-bands"
        assert world["WorldConfiguration"] == {
            "playerlives": "1",
            "mymod-option": 3,
            "worldClimate": "patchy",
        }

    async def test_neither_field_needs_no_game(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        shutil.rmtree(settings.server_dir / "Mods")
        self._set_main_options(settings, {"playerlives": "1"})

        await _create(api, {"name": "Plain", "start_from": "blank"})
        await wait_for_creation()

        world = _config(settings, "plain")["WorldConfig"]
        assert world["WorldConfiguration"] == {"playerlives": "1"}

    @pytest.mark.parametrize(
        ("extra", "field", "named"),
        [
            ({"play_style": "hardcore"}, "play_style", "'hardcore'"),
            ({"world_options": {"tides": "high"}}, "world_options.tides", "'tides'"),
            (
                {"world_options": {"worldClimate": "tropical"}},
                "world_options.worldClimate",
                "'tropical'",
            ),
            ({"world_options": {"playerlives": 1}}, "world_options.playerlives", "'playerlives'"),
            (
                {"world_options": {"allowFallingBlocks": "no"}},
                "world_options.allowFallingBlocks",
                "'allowFallingBlocks'",
            ),
        ],
    )
    async def test_what_the_game_does_not_offer_is_422_naming_it(
        self,
        api: httpx.AsyncClient,
        settings: Settings,
        extra: dict[str, Any],
        field: str,
        named: str,
    ) -> None:
        answer = await _create(api, {"name": "Bad", "start_from": "blank", **extra}, 422)

        assert answer["detail"]["code"] == "WORLD_OPTION_INVALID"
        assert answer["detail"]["field"] == field
        assert named in answer["detail"]["message"]
        registry = current_registry()
        assert registry is not None
        assert [w.id for w in registry.worlds] == ["main"]

    @pytest.mark.parametrize(
        "extra", [{"play_style": "exploration"}, {"world_options": {"gameMode": "creative"}}]
    )
    async def test_without_the_games_options_either_field_is_422(
        self, api: httpx.AsyncClient, settings: Settings, extra: dict[str, Any]
    ) -> None:
        shutil.rmtree(settings.server_dir / "Mods")

        answer = await _create(api, {"name": "Bad", "start_from": "blank", **extra}, 422)

        assert answer["detail"]["code"] == "WORLD_OPTIONS_UNAVAILABLE"
        assert "The game is not installed" in answer["detail"]["message"]

    @pytest.mark.parametrize(
        "extra",
        [
            {"play_style": "exploration"},
            {"world_options": {}},
            {"world_options": {"gameMode": "creative"}},
        ],
    )
    async def test_a_full_copy_with_either_field_is_422(
        self, api: httpx.AsyncClient, extra: dict[str, Any]
    ) -> None:
        answer = await _create(
            api, {"name": "Copy", "start_from": "copy", "source": "main", **extra}, 422
        )

        assert "play style, world options and height" in json.dumps(answer)

    async def test_a_play_style_that_is_not_a_string_is_422(self, api: httpx.AsyncClient) -> None:
        await _create(api, {"name": "Bad", "start_from": "blank", "play_style": 3}, 422)


class TestHeight:
    """Story 33.1 AC 1 and 3 (Epic 33 ADR-1 decisions 1 to 3)."""

    def _set_main_height(self, settings: Settings, top: object, world: object) -> None:
        path = world_for(settings, "main").data_dir / "serverconfig.json"
        config = json.loads(path.read_text())
        config["MapSizeY"] = top
        config["WorldConfig"]["MapSizeY"] = world
        path.write_text(json.dumps(config))

    @pytest.mark.parametrize("start_from", ["blank", "mods"])
    async def test_a_world_takes_the_height_in_both_keys(
        self, api: httpx.AsyncClient, settings: Settings, start_from: str
    ) -> None:
        # No game installed: the height is not a world option and needs none
        self._set_main_height(settings, 256, None)
        body: dict[str, Any] = {"name": "Tall", "start_from": start_from, "map_size_y": 448}
        if start_from == "mods":
            body["source"] = "main"

        await _create(api, body)
        await wait_for_creation()

        assert _entry("tall").state == "ready"
        config = _config(settings, "tall")
        assert config["MapSizeY"] == 448
        assert config["WorldConfig"]["MapSizeY"] == 448
        # The primary's own config is not changed
        assert _config(settings, "main")["MapSizeY"] == 256

    @pytest.mark.parametrize(("top", "world"), [(256, None), (320, 384)])
    async def test_left_out_the_primarys_height_is_kept(
        self, api: httpx.AsyncClient, settings: Settings, top: int, world: int | None
    ) -> None:
        self._set_main_height(settings, top, world)

        await _create(api, {"name": "Same", "start_from": "blank"})
        await wait_for_creation()

        config = _config(settings, "same")
        assert config["MapSizeY"] == top
        assert config["WorldConfig"]["MapSizeY"] == world

    async def test_with_a_play_style_and_options(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        clear_cache()
        mods = settings.server_dir / "Mods"
        mods.mkdir(parents=True)
        (mods / "VSSurvivalMod.dll").write_bytes(fake_assembly(SURVIVAL))

        await _create(
            api,
            {
                "name": "Shaped",
                "start_from": "blank",
                "play_style": "exploration",
                "world_options": {"worldClimate": "patchy"},
                "map_size_y": 512,
            },
        )
        await wait_for_creation()
        clear_cache()

        config = _config(settings, "shaped")
        world = config["WorldConfig"]
        assert config["MapSizeY"] == 512
        assert world["MapSizeY"] == 512
        assert world["PlayStyle"] == "exploration"
        assert world["WorldConfiguration"]["worldClimate"] == "patchy"

    @pytest.mark.parametrize("height", [0, 16, 300, 16416])
    async def test_a_height_outside_the_bounds_is_422_naming_it(
        self, api: httpx.AsyncClient, height: int
    ) -> None:
        answer = await _create(
            api, {"name": "Bad", "start_from": "blank", "map_size_y": height}, 422
        )

        assert answer["detail"]["code"] == "WORLD_OPTION_INVALID"
        assert answer["detail"]["field"] == "map_size_y"
        assert str(height) in answer["detail"]["message"]
        registry = current_registry()
        assert registry is not None
        assert [w.id for w in registry.worlds] == ["main"]

    async def test_a_full_copy_with_a_height_is_422(self, api: httpx.AsyncClient) -> None:
        answer = await _create(
            api, {"name": "Copy", "start_from": "copy", "source": "main", "map_size_y": 448}, 422
        )

        assert "play style, world options and height" in json.dumps(answer)

    @pytest.mark.parametrize("height", ["448", 448.5, True])
    async def test_a_height_that_is_not_an_integer_is_422(
        self, api: httpx.AsyncClient, height: object
    ) -> None:
        await _create(api, {"name": "Bad", "start_from": "blank", "map_size_y": height}, 422)

    async def test_a_null_height_is_left_out(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        # null is no height: the primary's heights are kept, not cleared
        self._set_main_height(settings, 320, 384)

        await _create(api, {"name": "Null", "start_from": "blank", "map_size_y": None})
        await wait_for_creation()

        config = _config(settings, "null")
        assert config["MapSizeY"] == 320
        assert config["WorldConfig"]["MapSizeY"] == 384
