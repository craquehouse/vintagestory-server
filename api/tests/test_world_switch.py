"""Switching, renaming and the primary world, in the service (Story 31.2 Task 4).

Epic 31 ADR-3 (switching), ADR-5 decisions 1 and 3, ADR-6 decision 2 (sizes). The routes
and the two-world check of every page are in `test_worlds_router.py`.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import pytest

import vintagestory_api.services.mod_updates as mod_updates_module
import vintagestory_api.services.mods as mods_module
import vintagestory_api.services.server as server_module
from vintagestory_api.config import Settings
from vintagestory_api.models.server import ServerState
from vintagestory_api.services import world_registry
from vintagestory_api.services.mod_updates import ModUpdateService, get_mod_update_service
from vintagestory_api.services.mods import ModService, get_mod_service, get_restart_state
from vintagestory_api.services.server import ServerService, WorldSwitchBlockedError
from vintagestory_api.services.world_registry import (
    WorldEntry,
    WorldNameInvalidError,
    WorldSource,
    WorldsRegistry,
    new_registry,
    read_registry,
    write_registry,
)
from vintagestory_api.services.world_service import (
    WorldNameTakenError,
    WorldNotFoundError,
    WorldPathsSharedError,
    WorldPrimaryInvalidError,
    WorldsInvalidError,
    WorldsWriteError,
    activate,
    find_shared_path,
    list_worlds,
    update_world,
    wait_for_size_measurements,
)
from vintagestory_api.services.worlds import (
    active_world,
    current_registry,
    registry_path,
    set_registry,
    world_for,
)

T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)


def _entry(world_id: str, name: str, **changes: Any) -> WorldEntry:
    entry = WorldEntry(
        id=world_id,
        name=name,
        state="ready",
        error=None,
        created_at=T0,
        source=WorldSource(start_from="blank", world_id=None),
        size_bytes=None,
        size_at=None,
    )
    return entry.model_copy(update=changes)


def _two_worlds(**changes: Any) -> WorldsRegistry:
    registry = new_registry(T0)
    registry = registry.model_copy(
        update={"main_state_moved_at": T0, "worlds": [*registry.worlds, _entry("test", "Test")]}
    )
    return registry.model_copy(update=changes)


@pytest.fixture
def settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    monkeypatch.setenv("VS_DATA_DIR", str(tmp_path))
    return Settings(data_dir=tmp_path, api_key_admin="test-key")


@pytest.fixture
def server(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> Generator[ServerService]:
    """Two worlds made by hand, the registry in use, a ServerService as the singleton."""
    for world_id in ("main", "test"):
        world = world_for(settings, world_id)
        (world.data_dir / "Mods").mkdir(parents=True)
        world.state_dir.mkdir(parents=True)
    registry = _two_worlds()
    write_registry(registry_path(settings), registry)
    set_registry(registry)
    service = ServerService(settings)
    monkeypatch.setattr(server_module, "_server_service", service)
    monkeypatch.setattr(mods_module, "_mod_service", None)
    monkeypatch.setattr(mod_updates_module, "_mod_update_service", None)
    yield service


def _config(settings: Settings, world_id: str, value: object) -> None:
    path = world_for(settings, world_id).data_dir / "serverconfig.json"
    path.write_text(json.dumps(value))


class TestActivate:
    """ADR-3 decisions 1 to 4; AC 3 and 4."""

    @pytest.mark.asyncio
    async def test_a_switch_changes_the_world_and_leaves_the_game_stopped(
        self, settings: Settings, server: ServerService
    ) -> None:
        get_mod_service()
        get_restart_state().require_restart("a mod changed")

        await activate("test")

        assert active_world(settings).id == "test"
        stored = read_registry(registry_path(settings))
        assert stored is not None
        assert stored.active == "test"
        assert stored.primary == "main"
        assert server.game_server_pid is None
        assert get_restart_state().pending_restart is False
        assert (
            get_mod_service().state_manager.mods_dir
            == world_for(settings, "test").data_dir / "Mods"
        )
        history = server.console_buffer.get_history()
        assert history[-1] == 'Switched to world "Test"'

    @pytest.mark.asyncio
    async def test_activating_the_active_world_changes_nothing(
        self, settings: Settings, server: ServerService
    ) -> None:
        service = get_mod_service()
        before = registry_path(settings).read_bytes()

        await activate("main")

        assert registry_path(settings).read_bytes() == before
        assert get_mod_service() is service
        assert server.console_buffer.get_history() == []

    @pytest.mark.asyncio
    async def test_an_unknown_world_is_not_found(self, server: ServerService) -> None:
        with pytest.raises(WorldNotFoundError):
            await activate("nowhere")

    @pytest.mark.asyncio
    async def test_the_game_is_never_started(
        self, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        async def no_start() -> None:
            raise AssertionError("a switch started the game")

        monkeypatch.setattr(server, "start_server", no_start)

        await activate("test")

    @pytest.mark.asyncio
    async def test_the_old_world_is_measured_after_a_switch(
        self, settings: Settings, server: ServerService
    ) -> None:
        main = world_for(settings, "main")
        (main.data_dir / "Mods" / "a.zip").write_bytes(b"x" * 100)
        (main.state_dir / "mods.json").write_bytes(b"y" * 20)

        await activate("test")
        await wait_for_size_measurements()

        registry = current_registry()
        assert registry is not None
        main_entry = registry.get("main")
        assert main_entry is not None
        assert main_entry.size_bytes == 120
        assert main_entry.size_at is not None
        stored = read_registry(registry_path(settings))
        assert stored is not None
        stored_main = stored.get("main")
        assert stored_main is not None
        assert stored_main.size_bytes == 120

    @pytest.mark.asyncio
    async def test_a_failed_write_changes_nothing(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        service = get_mod_service()
        before = registry_path(settings).read_bytes()

        def fail(*_: object, **__: object) -> None:
            raise OSError(28, "No space left on device")

        monkeypatch.setattr(world_registry, "write_atomically", fail)
        with pytest.raises(WorldsWriteError):
            await activate("test")

        assert active_world(settings).id == "main"
        assert registry_path(settings).read_bytes() == before
        assert get_mod_service() is service


class TestRefusals:
    """AC 3: each reason answers, and nothing changes."""

    @staticmethod
    def _assert_unchanged(settings: Settings, before: bytes, service: ModService) -> None:
        assert registry_path(settings).read_bytes() == before
        assert active_world(settings).id == "main"
        assert mods_module.get_mod_service() is service

    @pytest.mark.asyncio
    async def test_game_running(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        service = get_mod_service()
        before = registry_path(settings).read_bytes()
        monkeypatch.setattr(server, "_process", SimpleNamespace(returncode=None, pid=4242))

        with pytest.raises(WorldSwitchBlockedError) as caught:
            await activate("test")

        assert caught.value.reason == "game_running"
        self._assert_unchanged(settings, before, service)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("state", [ServerState.STARTING, ServerState.STOPPING])
    async def test_starting_or_stopping(
        self,
        settings: Settings,
        server: ServerService,
        monkeypatch: pytest.MonkeyPatch,
        state: ServerState,
    ) -> None:
        service = get_mod_service()
        before = registry_path(settings).read_bytes()
        monkeypatch.setattr(server, "_server_state", state)

        with pytest.raises(WorldSwitchBlockedError) as caught:
            await activate("test")

        assert caught.value.reason == "lifecycle_busy"
        self._assert_unchanged(settings, before, service)

    @pytest.mark.asyncio
    async def test_a_lifecycle_lock_held(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        service = get_mod_service()
        before = registry_path(settings).read_bytes()
        monkeypatch.setattr(ServerService, "lifecycle_busy", property(lambda _: True))

        with pytest.raises(WorldSwitchBlockedError) as caught:
            await activate("test")

        assert caught.value.reason == "lifecycle_busy"
        self._assert_unchanged(settings, before, service)

    @pytest.mark.asyncio
    async def test_install_running(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        service = get_mod_service()
        before = registry_path(settings).read_bytes()
        monkeypatch.setattr(server, "_install_state", ServerState.INSTALLING)

        with pytest.raises(WorldSwitchBlockedError) as caught:
            await activate("test")

        assert caught.value.reason == "install_running"
        self._assert_unchanged(settings, before, service)

    @pytest.mark.asyncio
    async def test_a_mod_operation(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        service = get_mod_service()
        before = registry_path(settings).read_bytes()
        monkeypatch.setattr(ModService, "busy_mod_ids", property(lambda _: frozenset({"demo"})))

        with pytest.raises(WorldSwitchBlockedError) as caught:
            await activate("test")

        assert caught.value.reason == "mod_operation"
        self._assert_unchanged(settings, before, service)

    @pytest.mark.asyncio
    async def test_an_update_check(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        get_mod_update_service()
        service = get_mod_service()
        before = registry_path(settings).read_bytes()
        monkeypatch.setattr(ModUpdateService, "is_running", property(lambda _: True))

        with pytest.raises(WorldSwitchBlockedError) as caught:
            await activate("test")

        assert caught.value.reason == "mod_operation"
        self._assert_unchanged(settings, before, service)

    @pytest.mark.asyncio
    async def test_asking_about_mod_operations_builds_no_service(
        self, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        built: list[str] = []
        monkeypatch.setattr(mods_module, "get_mod_service", lambda: built.append("mods"))

        assert mods_module.mod_operation_running() is False
        assert mod_updates_module.mod_update_running() is False
        assert built == []

    @pytest.mark.asyncio
    async def test_a_world_being_created(self, settings: Settings, server: ServerService) -> None:
        registry = _two_worlds(
            worlds=[*_two_worlds().worlds, _entry("new", "New", state="creating")]
        )
        write_registry(registry_path(settings), registry)
        set_registry(registry)
        service = get_mod_service()
        before = registry_path(settings).read_bytes()

        with pytest.raises(WorldSwitchBlockedError) as caught:
            await activate("test")

        assert caught.value.reason == "world_creating"
        self._assert_unchanged(settings, before, service)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("state", ["creating", "failed"])
    async def test_a_world_that_is_not_ready(
        self, settings: Settings, server: ServerService, state: str
    ) -> None:
        registry = _two_worlds(worlds=[*_two_worlds().worlds, _entry("new", "New", state=state)])
        write_registry(registry_path(settings), registry)
        set_registry(registry)

        with pytest.raises(WorldSwitchBlockedError) as caught:
            await activate("new")

        assert caught.value.reason == "world_not_ready"

    @pytest.mark.asyncio
    async def test_an_invalid_registry(self, server: ServerService) -> None:
        set_registry(None, invalid="does not parse (1 errors)")

        with pytest.raises(WorldsInvalidError):
            await activate("test")
        with pytest.raises(WorldsInvalidError):
            list_worlds()
        with pytest.raises(WorldsInvalidError):
            update_world("main", name="New name")


class TestQueuedBehindTheLock:
    """Review H1: a lock just released to a queued waiter reads as free until it runs."""

    @staticmethod
    def _lock(server: ServerService) -> asyncio.Lock:
        return cast(asyncio.Lock, vars(server)["_lifecycle_lock"])

    @pytest.mark.asyncio
    async def test_a_start_queued_first_refuses_the_switch(
        self, settings: Settings, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        lock = self._lock(server)
        before = registry_path(settings).read_bytes()

        async def start() -> None:
            async with lock:
                # What start_server leaves behind: a live game process
                monkeypatch.setattr(server, "_process", SimpleNamespace(returncode=None, pid=4242))

        await lock.acquire()
        waiter = asyncio.create_task(start())
        await asyncio.sleep(0)
        lock.release()
        # The waiter is woken but has not run: the lock reads as free
        assert not lock.locked()

        with pytest.raises(WorldSwitchBlockedError) as caught:
            await activate("test")
        await waiter

        assert caught.value.reason == "game_running"
        assert registry_path(settings).read_bytes() == before
        assert active_world(settings).id == "main"

    @pytest.mark.asyncio
    async def test_two_switches_queued_switch_once(self, server: ServerService) -> None:
        lock = self._lock(server)

        async def other() -> None:
            async with lock:
                pass

        await lock.acquire()
        waiter = asyncio.create_task(other())
        await asyncio.sleep(0)
        lock.release()
        # Started eagerly, each switch checks before the woken waiter runs, sees the lock
        # free and queues behind it
        first = asyncio.create_task(activate("test"), eager_start=True)
        second = asyncio.create_task(activate("test"), eager_start=True)

        await asyncio.gather(first, second, waiter)

        lines = server.console_buffer.get_history()
        assert lines.count('Switched to world "Test"') == 1


class TestSharedPaths:
    """ADR-3 decision 6; AC 5."""

    @pytest.mark.parametrize(
        "config",
        [
            # The template's own entry
            {"ModPaths": ["Mods", "/data/serverdata/Mods"]},
            # Relative to the server install
            {"ModPaths": ["../serverdata/Mods"]},
            {"WorldConfig": {"SaveFileLocation": "serverdata/Saves/default.vcdbs"}},
            {"WorldConfig": {"SaveFileLocation": "/data/serverdata/Saves/x.vcdbs"}},
            # A world folder the registry does not list
            {"ModPaths": ["/data/worlds/other/Mods"]},
        ],
    )
    def test_a_path_into_another_world_is_refused(
        self, settings: Settings, server: ServerService, config: dict[str, Any]
    ) -> None:
        # /data in the examples is the test's data directory; the install is <data>/server
        rebased = json.loads(json.dumps(config).replace("/data/", f"{settings.data_dir}/"))
        _config(settings, "test", rebased)

        assert find_shared_path(settings, _two_worlds(), "test") is not None

    @pytest.mark.parametrize(
        "config",
        [
            {"ModPaths": ["Mods"]},
            {"ModPaths": ["Mods", "/data/worlds/test/Mods"]},
            {"ModPaths": ["/opt/shared-mods"]},
            {"WorldConfig": {"SaveFileLocation": None}},
            {"WorldConfig": {"SaveFileLocation": "worlds/test/Saves/default.vcdbs"}},
            {"ModPaths": None},
            {"ModPaths": ["foo\u0000bar"]},
            ["not", "an", "object"],
        ],
    )
    def test_own_and_shared_paths_are_allowed(
        self, settings: Settings, server: ServerService, config: object
    ) -> None:
        rebased = json.loads(json.dumps(config).replace("/data/", f"{settings.data_dir}/"))
        _config(settings, "test", rebased)

        assert find_shared_path(settings, _two_worlds(), "test") is None

    def test_a_link_into_another_world_is_refused(
        self, settings: Settings, server: ServerService
    ) -> None:
        link = settings.data_dir / "elsewhere"
        link.symlink_to(world_for(settings, "main").data_dir)
        _config(settings, "test", {"ModPaths": [str(link / "Mods")]})

        assert find_shared_path(settings, _two_worlds(), "test") == ("ModPaths", "main")

    def test_a_missing_or_unparseable_config_is_not_refused(
        self, settings: Settings, server: ServerService
    ) -> None:
        assert find_shared_path(settings, _two_worlds(), "test") is None
        (world_for(settings, "test").data_dir / "serverconfig.json").write_text("{not json")
        assert find_shared_path(settings, _two_worlds(), "test") is None

    @pytest.mark.asyncio
    async def test_activation_is_refused_and_nothing_changes(
        self, settings: Settings, server: ServerService
    ) -> None:
        main_mods = world_for(settings, "main").data_dir / "Mods"
        _config(
            settings,
            "test",
            {"WorldConfig": {"SaveFileLocation": str(main_mods.parent / "Saves" / "a.vcdbs")}},
        )
        before = registry_path(settings).read_bytes()

        with pytest.raises(WorldPathsSharedError) as caught:
            await activate("test")

        assert caught.value.setting == "WorldConfig.SaveFileLocation"
        assert caught.value.other_world == "main"
        assert registry_path(settings).read_bytes() == before
        assert active_world(settings).id == "main"

    def test_main_may_name_its_own_folder(self, settings: Settings, server: ServerService) -> None:
        main = world_for(settings, "main")
        _config(settings, "main", {"ModPaths": ["Mods", str(main.data_dir / "Mods")]})

        assert find_shared_path(settings, _two_worlds(), "main") is None


class TestUpdate:
    """ADR-5 decisions 1 and 3; AC 6."""

    def test_a_rename_changes_the_name_only(
        self, settings: Settings, server: ServerService
    ) -> None:
        _config(settings, "test", {"WorldConfig": {"WorldName": "Old"}})
        config_before = (world_for(settings, "test").data_dir / "serverconfig.json").read_bytes()

        update_world("test", name="  Spring test ")

        registry = read_registry(registry_path(settings))
        assert registry is not None
        entry = registry.get("test")
        assert entry is not None
        assert entry.name == "Spring test"
        assert registry.active == "main"
        assert registry.primary == "main"
        assert world_for(settings, "test").data_dir == settings.data_dir / "worlds" / "test"
        assert (
            world_for(settings, "test").data_dir / "serverconfig.json"
        ).read_bytes() == config_before

    def test_a_name_taken_ignoring_case_is_refused(self, server: ServerService) -> None:
        with pytest.raises(WorldNameTakenError):
            update_world("test", name="MAIN")

    def test_a_world_may_take_its_own_name_in_other_case(self, server: ServerService) -> None:
        update_world("test", name="TEST")

        registry = current_registry()
        assert registry is not None
        entry = registry.get("test")
        assert entry is not None
        assert entry.name == "TEST"

    @pytest.mark.parametrize("name", ["", "   ", "x" * 65, "a\nb"])
    def test_a_bad_name_is_refused(self, server: ServerService, name: str) -> None:
        with pytest.raises(WorldNameInvalidError):
            update_world("test", name=name)

    def test_primary_moves(self, settings: Settings, server: ServerService) -> None:
        update_world("test", primary=True)

        registry = read_registry(registry_path(settings))
        assert registry is not None
        assert registry.primary == "test"
        assert registry.active == "main"

    def test_primary_moves_while_the_game_runs(
        self, server: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(server, "_process", SimpleNamespace(returncode=None, pid=4242))

        update_world("test", primary=True)

        assert list_worlds().primary == "test"

    def test_primary_false_is_refused(self, server: ServerService) -> None:
        with pytest.raises(WorldPrimaryInvalidError):
            update_world("main", primary=False)

    def test_an_unknown_world_is_not_found(self, server: ServerService) -> None:
        with pytest.raises(WorldNotFoundError):
            update_world("nowhere", name="X")


class TestList:
    """ADR-6 decision 2."""

    def test_the_list_marks_active_and_primary(self, server: ServerService) -> None:
        update_world("test", primary=True)

        view = list_worlds()

        assert (view.active, view.primary) == ("main", "test")
        assert [(w.id, w.active, w.primary) for w in view.worlds] == [
            ("main", True, False),
            ("test", False, True),
        ]
        assert view.worlds[0].start_from == "existing"
