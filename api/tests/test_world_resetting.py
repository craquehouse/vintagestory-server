"""Resetting a world, in the service (Story 32.3 Tasks 2 and 3, Epic 32 ADR-3).

The route is tested in `test_worlds_reset_router.py`.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import pytest

import vintagestory_api.services.mod_updates as mod_updates_module
import vintagestory_api.services.mods as mods_module
import vintagestory_api.services.server as server_module
import vintagestory_api.services.world_create as create_module
import vintagestory_api.services.world_reset as reset_module
from vintagestory_api.config import Settings
from vintagestory_api.models.server import ServerState
from vintagestory_api.services import world_registry
from vintagestory_api.services.config_files import (
    CONFIG_FILE_MAX_BYTES,
    ConfigFilesService,
    ConfigFileWriteError,
)
from vintagestory_api.services.config_init_service import ConfigInitService
from vintagestory_api.services.entity_spawning import ENTITY_SPAWNING_FILENAME
from vintagestory_api.services.mods import ModService
from vintagestory_api.services.server import ServerService, WorldSwitchBlockedError
from vintagestory_api.services.world_create import (
    CreateRequest,
    WorldConfirmMismatchError,
    WorldSaveOutsideError,
    create_world,
    delete_world,
    wait_for_deletions,
)
from vintagestory_api.services.world_generation import WorldGeneration, apply_world_generation
from vintagestory_api.services.world_options import PlayStyle
from vintagestory_api.services.world_registry import (
    WorldEntry,
    WorldSource,
    WorldsRegistry,
    new_registry,
    write_registry,
)
from vintagestory_api.services.world_reset import (
    ResetRequest,
    WorldResetBlockedError,
    WorldResetFailedError,
    reset_world,
)
from vintagestory_api.services.world_service import (
    WorldBusyError,
    WorldNotFoundError,
    activate,
    reset_running,
)
from vintagestory_api.services.worlds import (
    World,
    current_registry,
    registry_path,
    set_registry,
    world_for,
)

T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)
NOW = datetime(2026, 12, 18, 23, 30, 5, tzinfo=UTC)
BACKUP = "default-before-reset-20261218T233005Z.vcdbs"
KEPT = (
    "serverconfig.json",
    "Mods/demo.zip",
    "ModConfig/demo.json",
    "Playerdata/playerdata.json",
    "Playerdata/playerswhitelisted.json",
    "Logs/server-main.log",
    "Backups/backup.vcdbs",
    "BackupSaves/older.vcdbs",
)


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


def _fill(world: World, config: dict[str, Any] | None = None) -> None:
    """A world that has been played: a save with companions, a cache, and the rest."""
    files = {
        "Saves/default.vcdbs": "save",
        "Saves/default.vcdbs-wal": "wal",
        "Saves/default.vcdbs-shm": "shm",
        "Saves/other.vcdbs": "another save",
        "Cache/mapregions/a.db": "cache",
        "Cache/b.db": "cache",
        "Mods/demo.zip": "zip",
        "ModConfig/demo.json": "{}",
        "Playerdata/playerdata.json": "{}",
        "Playerdata/playerswhitelisted.json": "[]",
        "Logs/server-main.log": "log",
        "Backups/backup.vcdbs": "backup",
        "BackupSaves/older.vcdbs": "older",
    }
    for relative, text in files.items():
        path = world.data_dir / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    config = config or {"ServerName": world.id, "WorldConfig": {"Seed": "123"}}
    (world.data_dir / "serverconfig.json").write_text(json.dumps(config))
    (world.state_dir / "players").mkdir(parents=True, exist_ok=True)
    (world.state_dir / "players" / "history.json").write_text('{"players": {}}')
    (world.state_dir / ENTITY_SPAWNING_FILENAME).write_text(
        '{"value": true, "observed_at": "2026-12-18T15:00:00Z", "via": "query"}'
    )
    (world.state_dir / "mods.json").write_text("{}")


def _snapshot(world: World) -> dict[str, bytes]:
    return {p: (world.data_dir / p).read_bytes() for p in KEPT}


@pytest.fixture
def settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    monkeypatch.setenv("VS_DATA_DIR", str(tmp_path))
    return Settings(data_dir=tmp_path)


@pytest.fixture
def server(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> Generator[ServerService]:
    for world_id in ("main", "test", "other"):
        _fill(world_for(settings, world_id))
    registry = new_registry(T0)
    worlds = [
        *registry.worlds,
        _entry("test"),
        _entry("other"),
        _entry("broken", "failed"),
        _entry("making", "creating"),
    ]
    _use(settings, registry.model_copy(update={"main_state_moved_at": T0, "worlds": worlds}))
    service = ServerService(settings)
    monkeypatch.setattr(server_module, "_server_service", service)
    monkeypatch.setattr(mods_module, "_mod_service", None)
    monkeypatch.setattr(mod_updates_module, "_mod_update_service", None)
    monkeypatch.setattr(create_module, "_creation", None)
    monkeypatch.setattr(reset_module, "_utc_now", lambda: NOW)
    yield service
    set_registry(None)


def _request(world_id: str, **changes: Any) -> ResetRequest:
    return ResetRequest(world_id=world_id, confirm=changes.pop("confirm", world_id), **changes)


def _files(folder: Path) -> list[str]:
    return sorted(p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file())


class TestTheReset:
    async def test_the_save_moves_and_nothing_else_changes(
        self, settings: Settings, server: ServerService
    ) -> None:
        """AC 1, AC 5: a world that is neither active nor primary."""
        world = world_for(settings, "test")
        kept = _snapshot(world)
        main_before = _files(world_for(settings, "main").data_dir)

        result = await reset_world(_request("test"))

        assert result.old_save == f"BackupSaves/{BACKUP}"
        backups = world.data_dir / "BackupSaves"
        assert (backups / BACKUP).read_text() == "save"
        assert (backups / f"{BACKUP}-wal").read_text() == "wal"
        assert (backups / f"{BACKUP}-shm").read_text() == "shm"
        assert _files(world.data_dir / "Saves") == ["other.vcdbs"]
        assert (world.data_dir / "Cache").is_dir()
        assert list((world.data_dir / "Cache").iterdir()) == []
        assert _snapshot(world) == kept
        assert _files(world_for(settings, "main").data_dir) == main_before
        assert not (world.state_dir / ENTITY_SPAWNING_FILENAME).exists()
        assert (world.state_dir / "players" / "history.json").read_text() == '{"players": {}}'
        assert (world.state_dir / "mods.json").exists()
        registry = current_registry()
        assert registry is not None
        entry = registry.get("test")
        assert entry is not None and entry.reset_at == NOW
        assert server.console_buffer.get_history() == []

    async def test_without_keep_old_save_the_save_is_deleted(
        self, settings: Settings, server: ServerService
    ) -> None:
        """AC 2."""
        world = world_for(settings, "test")

        result = await reset_world(_request("test", keep_old_save=False))

        assert result.old_save is None
        assert _files(world.data_dir / "Saves") == ["other.vcdbs"]
        assert _files(world.data_dir / "BackupSaves") == ["older.vcdbs"]

    async def test_the_active_primary_world(
        self, settings: Settings, server: ServerService
    ) -> None:
        """The primary is reset like any other world (maintainer, 2026-12-18)."""
        world = world_for(settings, "main")
        assert server.entity_spawning.record is not None

        result = await reset_world(_request("main"))

        assert result.old_save == f"BackupSaves/{BACKUP}"
        assert not (world.data_dir / "Saves" / "default.vcdbs").exists()
        assert server.entity_spawning.record is None
        assert not (world.state_dir / ENTITY_SPAWNING_FILENAME).exists()
        assert server.console_buffer.get_history() == ['World "Main" was reset']

    async def test_a_world_with_no_save(self, settings: Settings, server: ServerService) -> None:
        world = world_for(settings, "test")
        for name in ("default.vcdbs", "default.vcdbs-wal", "default.vcdbs-shm"):
            (world.data_dir / "Saves" / name).unlink()

        result = await reset_world(_request("test"))

        assert result.old_save is None
        assert list((world.data_dir / "Cache").iterdir()) == []

    async def test_a_taken_name_is_numbered(
        self, settings: Settings, server: ServerService
    ) -> None:
        backups = world_for(settings, "test").data_dir / "BackupSaves"
        (backups / f"{BACKUP}-wal").write_text("from before")

        result = await reset_world(_request("test"))

        numbered = "default-before-reset-20261218T233005Z-2.vcdbs"
        assert result.old_save == f"BackupSaves/{numbered}"
        assert (backups / numbered).read_text() == "save"
        assert (backups / f"{numbered}-wal").read_text() == "wal"
        assert (backups / f"{BACKUP}-wal").read_text() == "from before"

    async def test_a_save_elsewhere_in_the_world(
        self, settings: Settings, server: ServerService
    ) -> None:
        world = world_for(settings, "test")
        config = {"WorldConfig": {"SaveFileLocation": "worlds/test/Saves/other.vcdbs"}}
        (world.data_dir / "serverconfig.json").write_text(json.dumps(config))

        result = await reset_world(_request("test"))

        assert result.old_save == "BackupSaves/other-before-reset-20261218T233005Z.vcdbs"
        assert _files(world.data_dir / "Saves") == [
            "default.vcdbs",
            "default.vcdbs-shm",
            "default.vcdbs-wal",
        ]

    async def test_companions_left_by_a_stopped_reset_still_move(
        self, settings: Settings, server: ServerService
    ) -> None:
        world = world_for(settings, "test")
        (world.data_dir / "Saves" / "default.vcdbs").unlink()

        result = await reset_world(_request("test"))

        assert result.old_save is None
        assert _files(world.data_dir / "Saves") == ["other.vcdbs"]
        assert (world.data_dir / "BackupSaves" / f"{BACKUP}-wal").read_text() == "wal"

    async def test_a_link_in_the_cache_is_removed_not_followed(
        self, settings: Settings, server: ServerService, tmp_path: Path
    ) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "keep.txt").write_text("keep")
        cache = world_for(settings, "test").data_dir / "Cache"
        os.symlink(outside, cache / "link")

        await reset_world(_request("test"))

        assert list(cache.iterdir()) == []
        assert (outside / "keep.txt").read_text() == "keep"


class TestRefusals:
    """AC 4: each refusal changes nothing."""

    @staticmethod
    def _unchanged(settings: Settings) -> Generator[None]:
        worlds = ("main", "test")
        before = {i: _files(world_for(settings, i).data_dir) for i in worlds}
        state = {i: _files(world_for(settings, i).state_dir) for i in worlds}
        registry = registry_path(settings).read_bytes()
        yield
        assert {i: _files(world_for(settings, i).data_dir) for i in worlds} == before
        assert {i: _files(world_for(settings, i).state_dir) for i in worlds} == state
        assert registry_path(settings).read_bytes() == registry

    async def _refused(self, settings: Settings, request: ResetRequest) -> Exception:
        check = self._unchanged(settings)
        next(check)
        with pytest.raises(Exception) as caught:
            await reset_world(request)
        next(check, None)
        return caught.value

    async def test_game_running(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(server, "_process", SimpleNamespace(returncode=None, pid=4242))

        error = await self._refused(settings, _request("main"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "game_running"

    @pytest.mark.parametrize("state", [ServerState.STARTING, ServerState.STOPPING])
    async def test_starting_or_stopping(
        self,
        settings: Settings,
        server: ServerService,
        monkeypatch: pytest.MonkeyPatch,
        state: ServerState,
    ) -> None:
        monkeypatch.setattr(server, "_server_state", state)

        error = await self._refused(settings, _request("main"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "lifecycle_busy"

    async def test_installing(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(server, "_install_state", ServerState.INSTALLING)

        error = await self._refused(settings, _request("main"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "install_running"

    async def test_a_mod_operation_on_the_active_world(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(ModService, "busy_mod_ids", property(lambda _: frozenset({"demo"})))
        mods_module.get_mod_service()

        error = await self._refused(settings, _request("main"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "mod_operation"

    async def test_another_world_resets_while_the_game_runs(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The game runs main; mods are changing on main: neither concerns `test`."""
        monkeypatch.setattr(server, "_process", SimpleNamespace(returncode=None, pid=4242))
        monkeypatch.setattr(ModService, "busy_mod_ids", property(lambda _: frozenset({"demo"})))
        mods_module.get_mod_service()

        result = await reset_world(_request("test"))

        assert result.old_save == f"BackupSaves/{BACKUP}"

    @pytest.mark.parametrize(
        ("world_id", "reason"), [("making", "world_creating"), ("broken", "world_not_ready")]
    )
    async def test_a_world_that_is_not_ready(
        self, settings: Settings, server: ServerService, world_id: str, reason: str
    ) -> None:
        error = await self._refused(settings, _request(world_id))

        assert isinstance(error, WorldResetBlockedError) and error.reason == reason

    async def test_a_creation_source(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(
            create_module, "_creation", create_module._Creation("new", frozenset({"test"}))
        )

        error = await self._refused(settings, _request("test"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "creation_source"

    async def test_a_full_copy_of_the_active_world(
        self, settings: Settings, server: ServerService
    ) -> None:
        server.world_copy_running = True

        error = await self._refused(settings, _request("main"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "creation_source"

    async def test_a_wrong_confirm(self, settings: Settings, server: ServerService) -> None:
        error = await self._refused(settings, _request("test", confirm="Test"))

        assert isinstance(error, WorldConfirmMismatchError)
        assert str(error) == "To reset a world, send its id as confirm"

    async def test_no_confirm(self, settings: Settings, server: ServerService) -> None:
        error = await self._refused(settings, _request("test", confirm=None))

        assert isinstance(error, WorldConfirmMismatchError)

    async def test_an_unknown_world(self, settings: Settings, server: ServerService) -> None:
        error = await self._refused(settings, _request("nope"))

        assert isinstance(error, WorldNotFoundError)

    @pytest.mark.parametrize(
        "location", ["serverdata/Saves/default.vcdbs", "Saves/x.vcdbs", "/elsewhere/x.vcdbs"]
    )
    async def test_a_save_outside_the_world(
        self, settings: Settings, server: ServerService, location: str
    ) -> None:
        world = world_for(settings, "test")
        config = {"WorldConfig": {"SaveFileLocation": location}}
        (world.data_dir / "serverconfig.json").write_text(json.dumps(config))

        error = await self._refused(settings, _request("test"))

        assert isinstance(error, WorldSaveOutsideError)
        assert "cannot be reset" in str(error)

    @pytest.mark.parametrize("keep", [True, False])
    @pytest.mark.parametrize("location", ["worlds/test/Saves", "worlds/test"])
    async def test_a_save_that_is_a_folder(
        self, settings: Settings, server: ServerService, location: str, keep: bool
    ) -> None:
        """Review: the save's folder, or the world's own, is not moved or deleted whole."""
        world = world_for(settings, "test")
        config = {"WorldConfig": {"SaveFileLocation": location}}
        (world.data_dir / "serverconfig.json").write_text(json.dumps(config))

        error = await self._refused(settings, _request("test", keep_old_save=keep))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "save_not_a_file"

    async def test_a_companion_that_is_a_folder(
        self, settings: Settings, server: ServerService
    ) -> None:
        wal = world_for(settings, "test").data_dir / "Saves" / "default.vcdbs-wal"
        wal.unlink()
        wal.mkdir()

        error = await self._refused(settings, _request("test"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "save_not_a_file"

    @pytest.mark.parametrize("keep", [True, False])
    async def test_a_save_that_is_a_link(
        self, settings: Settings, server: ServerService, keep: bool
    ) -> None:
        """Review: a link to another save in the world; only the link would move."""
        saves = world_for(settings, "test").data_dir / "Saves"
        (saves / "default.vcdbs").unlink()
        os.symlink("other.vcdbs", saves / "default.vcdbs")

        error = await self._refused(settings, _request("test", keep_old_save=keep))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "save_not_a_file"
        assert (saves / "other.vcdbs").read_text() == "another save"

    async def test_backup_saves_that_links_outside_the_world(
        self, settings: Settings, server: ServerService, tmp_path: Path
    ) -> None:
        world = world_for(settings, "test")
        outside = tmp_path / "outside"
        outside.mkdir()
        backups = world.data_dir / "BackupSaves"
        (backups / "older.vcdbs").unlink()
        backups.rmdir()
        os.symlink(outside, backups)

        error = await self._refused(settings, _request("test"))

        assert isinstance(error, WorldResetBlockedError)
        assert error.reason == "backup_saves_not_a_folder"
        assert list(outside.iterdir()) == []

    async def test_backup_saves_that_is_a_file(
        self, settings: Settings, server: ServerService
    ) -> None:
        backups = world_for(settings, "test").data_dir / "BackupSaves"
        (backups / "older.vcdbs").unlink()
        backups.rmdir()
        backups.write_text("not a folder")

        error = await self._refused(settings, _request("test"))

        assert isinstance(error, WorldResetBlockedError)
        assert error.reason == "backup_saves_not_a_folder"

    async def test_backup_saves_does_not_matter_when_the_save_is_deleted(
        self, settings: Settings, server: ServerService, tmp_path: Path
    ) -> None:
        world = world_for(settings, "test")
        outside = tmp_path / "outside"
        outside.mkdir()
        backups = world.data_dir / "BackupSaves"
        (backups / "older.vcdbs").unlink()
        backups.rmdir()
        os.symlink(outside, backups)

        result = await reset_world(_request("test", keep_old_save=False))

        assert result.old_save is None
        assert _files(world.data_dir / "Saves") == ["other.vcdbs"]
        assert list(outside.iterdir()) == []

    async def test_a_config_that_links_outside_the_world(
        self, settings: Settings, server: ServerService, tmp_path: Path
    ) -> None:
        """Review: the config write path refuses it, so the reset does before the save moves."""
        outside = tmp_path / "outside.json"
        outside.write_text(json.dumps({"WorldConfig": {"Seed": "1"}}))
        config = world_for(settings, "test").data_dir / "serverconfig.json"
        config.unlink()
        os.symlink(outside, config)

        error = await self._refused(settings, _request("test", seed_given=True, seed="42"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "config_not_savable"
        assert json.loads(outside.read_text()) == {"WorldConfig": {"Seed": "1"}}

    async def test_a_config_that_links_to_a_file_not_named_json(
        self, settings: Settings, server: ServerService
    ) -> None:
        """Re-check: a save refuses a resolved name without .json, so the reset does first."""
        data_dir = world_for(settings, "test").data_dir
        config = data_dir / "serverconfig.json"
        backup = data_dir / "serverconfig.bak"
        config.rename(backup)
        os.symlink(backup, config)

        error = await self._refused(settings, _request("test", seed_given=True, seed="42"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "config_not_savable"

    async def test_a_config_that_links_to_nothing(
        self, settings: Settings, server: ServerService, tmp_path: Path
    ) -> None:
        """Re-check: a dangling link is not "no config", and is not replaced."""
        config = world_for(settings, "test").data_dir / "serverconfig.json"
        config.unlink()
        os.symlink(tmp_path / "missing.json", config)

        error = await self._refused(settings, _request("test", seed_given=True, seed="42"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "config_unreadable"
        assert config.is_symlink()

    async def test_a_config_too_large_to_save(
        self, settings: Settings, server: ServerService
    ) -> None:
        config = {"WorldConfig": {"Seed": "1"}, "Padding": "x" * CONFIG_FILE_MAX_BYTES}
        (world_for(settings, "test").data_dir / "serverconfig.json").write_text(json.dumps(config))

        error = await self._refused(settings, _request("test", seed_given=True, seed="42"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "config_not_savable"

    async def test_a_config_that_links_outside_is_fine_when_it_is_not_written(
        self, settings: Settings, server: ServerService, tmp_path: Path
    ) -> None:
        outside = tmp_path / "outside.json"
        outside.write_text(json.dumps({"WorldConfig": {"Seed": "1"}}))
        config = world_for(settings, "test").data_dir / "serverconfig.json"
        config.unlink()
        os.symlink(outside, config)

        result = await reset_world(_request("test"))

        assert result.old_save == f"BackupSaves/{BACKUP}"

    async def test_a_config_that_does_not_parse(
        self, settings: Settings, server: ServerService
    ) -> None:
        (world_for(settings, "test").data_dir / "serverconfig.json").write_text("{nope")

        error = await self._refused(settings, _request("test"))

        assert isinstance(error, WorldResetBlockedError) and error.reason == "config_unreadable"

    async def test_no_config_is_the_default_save(
        self, settings: Settings, server: ServerService
    ) -> None:
        (world_for(settings, "test").data_dir / "serverconfig.json").unlink()

        result = await reset_world(_request("test"))

        assert result.old_save == f"BackupSaves/{BACKUP}"
        assert not (world_for(settings, "test").data_dir / "serverconfig.json").exists()


class TestFailures:
    async def test_a_failed_save_move_names_the_step_and_a_repeat_finishes(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        world = world_for(settings, "test")
        real_rename = os.rename
        calls: list[str] = []

        def rename(source: Any, target: Any) -> None:
            calls.append(str(source))
            if len(calls) == 2:
                raise PermissionError("no")
            real_rename(source, target)

        monkeypatch.setattr(reset_module.os, "rename", rename)
        with pytest.raises(WorldResetFailedError) as caught:
            await reset_world(_request("test"))
        assert caught.value.step == "save"
        assert "Reset the world again" in str(caught.value)
        registry = current_registry()
        assert registry is not None
        entry = registry.get("test")
        assert entry is not None and entry.reset_at is None
        assert (world.state_dir / ENTITY_SPAWNING_FILENAME).exists()

        monkeypatch.setattr(reset_module.os, "rename", real_rename)
        await reset_world(_request("test"))

        assert _files(world.data_dir / "Saves") == ["other.vcdbs"]
        assert len(_files(world.data_dir / "BackupSaves")) == 4
        assert not (world.state_dir / ENTITY_SPAWNING_FILENAME).exists()

    async def test_a_failed_record_write_names_the_step(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def fail(*_: object, **__: object) -> None:
            raise OSError("disk full")

        monkeypatch.setattr(world_registry, "write_atomically", fail)

        with pytest.raises(WorldResetFailedError) as caught:
            await reset_world(_request("test"))

        assert caught.value.step == "record"

    async def test_a_cache_that_cannot_be_emptied_names_the_step(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def fail(*_: object, **__: object) -> None:
            raise PermissionError("no")

        monkeypatch.setattr(reset_module.shutil, "rmtree", fail)

        with pytest.raises(WorldResetFailedError) as caught:
            await reset_world(_request("test"))

        assert caught.value.step == "cache"
        assert not (world_for(settings, "test").data_dir / "Saves" / "default.vcdbs").exists()

    async def test_a_failed_state_step_names_the_step(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Review: `WORLD_RESET_FAILED` with step `state`, after the game data steps."""

        def fail(*_: object, **__: object) -> None:
            raise PermissionError("no")

        monkeypatch.setattr(reset_module.EntitySpawningStore, "forget", fail)

        with pytest.raises(WorldResetFailedError) as caught:
            await reset_world(_request("test"))

        assert caught.value.step == "state"
        world = world_for(settings, "test")
        assert not (world.data_dir / "Saves" / "default.vcdbs").exists()
        registry = current_registry()
        assert registry is not None
        entry = registry.get("test")
        assert entry is not None and entry.reset_at is None


class TestWhileAWorldResets:
    """A switch to it, its delete, a creation from it and a second reset are refused."""

    @staticmethod
    def _hold(monkeypatch: pytest.MonkeyPatch) -> tuple[asyncio.Event, asyncio.Event]:
        reached, release = asyncio.Event(), asyncio.Event()
        original = reset_module.asyncio.to_thread

        async def held(func: Any, *args: Any) -> Any:
            if func.__name__ == "_files":
                reached.set()
                await release.wait()
            return await original(func, *args)

        monkeypatch.setattr(reset_module.asyncio, "to_thread", held)
        return reached, release

    async def test_the_world_is_left_alone(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        reached, release = self._hold(monkeypatch)
        resetting = asyncio.create_task(reset_world(_request("test")))
        await reached.wait()

        with pytest.raises(WorldSwitchBlockedError) as switch:
            await activate("test")
        assert switch.value.reason == "world_resetting"
        with pytest.raises(WorldBusyError):
            delete_world("test", "test")
        await wait_for_deletions()
        with pytest.raises(WorldBusyError):
            await create_world(CreateRequest(name="New", start_from="mods", source="test"))
        with pytest.raises(WorldResetBlockedError) as second:
            await reset_world(_request("test"))
        assert second.value.reason == "reset_running"

        release.set()
        await resetting
        assert not reset_running("test")
        delete_world("test", "test")
        await wait_for_deletions()

    async def test_a_start_waits_for_the_active_worlds_reset(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        reached, release = self._hold(monkeypatch)
        resetting = asyncio.create_task(reset_world(_request("main")))
        await reached.wait()

        assert server.lifecycle_busy
        with pytest.raises(WorldSwitchBlockedError) as caught:
            await activate("test")
        assert caught.value.reason == "lifecycle_busy"

        release.set()
        await resetting
        assert not server.lifecycle_busy


# --- The seed and world options (Task 3, AC 3) ---

EXPLORATION = PlayStyle(
    code="exploration",
    label="Exploration",
    description=None,
    lang_code="preset-exploration",
    world_type="standard",
    play_list_code=None,
    mods=[],
    list_order=2,
    world_config={"creatureHostility": "passive", "allowFallingBlocks": "false"},
)
GENERATION = WorldGeneration(
    play_style=EXPLORATION,
    world_options={"worldWidth": "1024", "temporalStorms": False},
    listed_options=frozenset(
        {"creatureHostility", "allowFallingBlocks", "worldWidth", "temporalStorms", "playerlives"}
    ),
    bool_options=frozenset({"allowFallingBlocks", "temporalStorms"}),
)


def _config(settings: Settings, world_id: str = "test") -> dict[str, Any]:
    return json.loads((world_for(settings, world_id).data_dir / "serverconfig.json").read_text())


def _history(settings: Settings, world_id: str = "test") -> ConfigFilesService:
    return ConfigFilesService(settings, world=world_for(settings, world_id))


class TestTheConfig:
    @pytest.mark.parametrize(
        ("changes", "seed"),
        [({}, "123"), ({"seed_given": True}, None), ({"seed_given": True, "seed": "42"}, "42")],
    )
    async def test_the_seed(
        self, settings: Settings, server: ServerService, changes: dict[str, Any], seed: str | None
    ) -> None:
        await reset_world(_request("test", **changes))

        assert _config(settings)["WorldConfig"]["Seed"] == seed
        assert _config(settings)["ServerName"] == "test"

    async def test_no_seed_and_no_options_leave_the_config_alone(
        self, settings: Settings, server: ServerService
    ) -> None:
        path = world_for(settings, "test").data_dir / "serverconfig.json"
        before = path.read_bytes()

        await reset_world(_request("test"))

        assert path.read_bytes() == before
        assert _history(settings).history.list("serverconfig.json") == []

    @pytest.mark.parametrize(
        "changes",
        [
            {"generation": WorldGeneration(play_style=None)},
            {"seed_given": True, "seed": "123"},
        ],
    )
    async def test_changes_that_change_nothing_leave_the_config_alone(
        self, settings: Settings, server: ServerService, changes: dict[str, Any]
    ) -> None:
        """Review: empty options, or the seed it has, rewrite nothing and add no revision."""
        path = world_for(settings, "test").data_dir / "serverconfig.json"
        before = path.read_bytes()

        await reset_world(_request("test", **changes))

        assert path.read_bytes() == before
        assert _history(settings).history.list("serverconfig.json") == []

    async def test_the_same_play_style_in_another_key_order_changes_nothing(
        self, settings: Settings, server: ServerService
    ) -> None:
        """Re-check: the values the play style would write, in another order, are no change."""
        path = world_for(settings, "test").data_dir / "serverconfig.json"
        config: dict[str, object] = {
            "WorldConfig": {"Seed": "123", "WorldConfiguration": {"mymod-option": "kept"}}
        }
        apply_world_generation(config, GENERATION)
        world_config = cast(dict[str, Any], config["WorldConfig"])
        options = world_config["WorldConfiguration"]
        mod_value = options.pop("mymod-option")
        world_config["WorldConfiguration"] = {**options, "mymod-option": mod_value}
        path.write_text(json.dumps(config))
        before = path.read_bytes()

        await reset_world(_request("test", generation=GENERATION))

        assert path.read_bytes() == before
        assert _history(settings).history.list("serverconfig.json") == []

    async def test_the_change_is_in_config_history(
        self, settings: Settings, server: ServerService
    ) -> None:
        path = world_for(settings, "test").data_dir / "serverconfig.json"
        before = path.read_bytes()

        await reset_world(_request("test", seed_given=True, seed="42"))

        history = _history(settings).history
        revisions = history.list("serverconfig.json")
        assert len(revisions) == 1
        assert revisions[0].saved_by == "admin"
        assert history.read("serverconfig.json", revisions[0].id)[1] == before
        assert _history(settings, "main").history.list("serverconfig.json") == []

    async def test_a_play_style_and_options(
        self, settings: Settings, server: ServerService
    ) -> None:
        """Written as Story 32.2 writes them; a mod's option is kept."""
        world = world_for(settings, "test")
        config = {
            "WorldConfig": {
                "Seed": "123",
                "PlayStyle": "surviveandbuild",
                "WorldConfiguration": {"playerlives": "3", "mymod-option": "kept"},
            }
        }
        (world.data_dir / "serverconfig.json").write_text(json.dumps(config))

        await reset_world(_request("test", generation=GENERATION))

        written = _config(settings)["WorldConfig"]
        assert written["Seed"] == "123"
        assert written["PlayStyle"] == "exploration"
        assert written["PlayStyleLangCode"] == "preset-exploration"
        assert written["WorldType"] == "standard"
        assert written["WorldConfiguration"] == {
            "mymod-option": "kept",
            "creatureHostility": "passive",
            "allowFallingBlocks": False,
            "worldWidth": "1024",
            "temporalStorms": False,
        }

    async def test_the_active_world_drops_pending_edits_the_save_changed(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        dropped: list[bytes] = []

        def drop(previous: bytes, _value: object) -> None:
            dropped.append(previous)

        monkeypatch.setattr(server, "drop_pending_edits_changed_by_save", drop)

        await reset_world(_request("main", seed_given=True, seed="7"))

        assert len(dropped) == 1
        assert _config(settings, "main")["WorldConfig"]["Seed"] == "7"

    async def test_a_world_with_no_config_gets_the_first_start_config(
        self, settings: Settings, server: ServerService
    ) -> None:
        main = world_for(settings, "main")
        primary = {"ServerName": "Server", "Port": 42421, "WorldConfig": {"Seed": "1"}}
        (main.data_dir / "serverconfig.json").write_text(json.dumps(primary))
        (world_for(settings, "test").data_dir / "serverconfig.json").unlink()

        await reset_world(_request("test", seed_given=True, seed="42"))

        written = _config(settings)
        assert written["Port"] == 42421
        assert written["ServerName"] == "Server - Test"
        assert written["WorldConfig"]["WorldName"] == "Test"
        assert written["WorldConfig"]["Seed"] == "42"
        assert _history(settings).history.list("serverconfig.json") == []

    async def test_a_failed_config_write_names_the_step_and_a_repeat_finishes(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        world = world_for(settings, "test")
        original = ConfigFilesService._write_atomically

        def fail(*_: object, **__: object) -> None:
            raise ConfigFileWriteError("serverconfig.json")

        monkeypatch.setattr(ConfigFilesService, "_write_atomically", fail)
        with pytest.raises(WorldResetFailedError) as caught:
            await reset_world(_request("test", seed_given=True, seed="42"))
        assert caught.value.step == "config"
        assert not (world.data_dir / "Saves" / "default.vcdbs").exists()
        assert _config(settings)["WorldConfig"]["Seed"] == "123"
        assert _history(settings).history.list("serverconfig.json") == []

        monkeypatch.setattr(ConfigFilesService, "_write_atomically", original)
        await reset_world(_request("test", seed_given=True, seed="42"))

        assert _config(settings)["WorldConfig"]["Seed"] == "42"

    async def test_the_primary_with_no_config_gets_the_template(
        self, settings: Settings, server: ServerService
    ) -> None:
        """Review: `main` with no config gets what its first start would write."""
        (world_for(settings, "main").data_dir / "serverconfig.json").unlink()
        template = ConfigInitService(settings).build_config()

        await reset_world(_request("main", seed_given=True, seed="42", generation=GENERATION))

        written = _config(settings, "main")
        assert written["ServerName"] == template["ServerName"]
        assert written["ModPaths"] == template["ModPaths"]
        assert written["WorldConfig"]["Seed"] == "42"
        assert written["WorldConfig"]["PlayStyle"] == "exploration"
        assert _history(settings, "main").history.list("serverconfig.json") == []

    async def test_a_world_with_no_data_folder_gets_its_config(
        self, settings: Settings, server: ServerService
    ) -> None:
        """Review: the data folder is made, as world creation makes it."""
        world = world_for(settings, "other")
        shutil.rmtree(world.data_dir)

        result = await reset_world(_request("other", seed_given=True, seed="42"))

        assert result.old_save is None
        assert _config(settings, "other")["WorldConfig"]["Seed"] == "42"
