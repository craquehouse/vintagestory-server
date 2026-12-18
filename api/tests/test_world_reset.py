"""After a reset, every per-world service writes into the active world (Story 31.1, AC 3).

Epic 31 ADR-2 decision 2: `reset_world_services()` drops the services that hold per-world
paths. This is the guard for the refactor: it fails if any of them still writes into
main's folders after another world is made active.
"""

import json
from collections.abc import Generator
from pathlib import Path
from types import SimpleNamespace

import pytest

import vintagestory_api.services.mod_updates as mod_updates_module
import vintagestory_api.services.mods as mods_module
import vintagestory_api.services.server as server_module
from vintagestory_api.config import Settings
from vintagestory_api.services.config_files import ConfigFilesService
from vintagestory_api.services.mod_updates import get_mod_update_service
from vintagestory_api.services.mods import get_mod_service, get_restart_state
from vintagestory_api.services.server import ServerService
from vintagestory_api.services.worlds import (
    World,
    reset_world_services,
    set_active_world_id,
    world_for,
)

ENTITY_SPAWNING_ON = "[Server Notification] Current Entity spawning mode is on"


@pytest.fixture
def settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    """Settings on a temporary data directory, also for the services that build their own."""
    monkeypatch.setenv("VS_DATA_DIR", str(tmp_path))
    return Settings(data_dir=tmp_path, api_key_admin="test-key")


@pytest.fixture
def server(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> Generator[ServerService]:
    """A ServerService as the singleton, and fresh mod and mod update services."""
    service = ServerService(settings)
    monkeypatch.setattr(server_module, "_server_service", service)
    monkeypatch.setattr(mods_module, "_mod_service", None)
    monkeypatch.setattr(mod_updates_module, "_mod_update_service", None)
    yield service


@pytest.fixture
def test_world(settings: Settings) -> World:
    world = world_for(settings, "test")
    world.data_dir.mkdir(parents=True)
    world.state_dir.mkdir(parents=True)
    return world


def _all_files(folder: Path) -> set[Path]:
    return {p for p in folder.rglob("*") if p.is_file()} if folder.exists() else set()


@pytest.mark.asyncio
async def test_every_per_world_service_writes_into_the_active_world(
    settings: Settings, server: ServerService, test_world: World
) -> None:
    main = world_for(settings, "main")
    # Built for main, as at start (the mod update service by a check or the Mods page)
    get_mod_service()
    get_mod_update_service()
    main_files_before = _all_files(main.data_dir) | _all_files(main.state_dir)

    set_active_world_id("test")
    await reset_world_services()

    # Mods: mods.json and the Mods folder
    mods = get_mod_service()
    mods.state_manager.save()
    assert mods.state_manager.state_file == test_world.state_dir / "mods.json"
    assert mods.state_manager.state_file.exists()
    assert mods.state_manager.mods_dir == test_world.data_dir / "Mods"

    # Mod updates
    store = get_mod_update_service().store
    store.save()
    assert store.path == test_world.state_dir / "mod-updates.json"
    assert store.path.exists()

    # Pending config edits
    server.pending_config_edits.record("Port", 42421)
    assert server.pending_config_edits.path.parent == test_world.state_dir
    assert server.pending_config_edits.path.exists()

    # Player lists
    assert server.player_access.whitelist.path.parent == test_world.data_dir / "Playerdata"

    # Entity Spawning
    server.entity_spawning.observe(ENTITY_SPAWNING_ON)
    assert (test_world.state_dir / "entity_spawning.json").exists()

    # Player history: a session seen in the game's output while a (fake) game process runs,
    # through the tracker as the console reader feeds it
    fake_process = SimpleNamespace(returncode=None, pid=4242)
    with pytest.MonkeyPatch.context() as running:
        running.setattr(server, "_process", fake_process)
        server.player_tracker.observe("17.12.2026 21:00:00 [Server Event] Alice 192.0.2.1:5 joins.")
        server.player_tracker.observe("17.12.2026 21:05:00 [Server Event] Player Alice left.")
    await server.player_history.close()
    history = json.loads((test_world.state_dir / "players" / "history.json").read_text())
    assert history["players"]

    # Config history: a save through the config files service
    (test_world.data_dir / "a.json").write_text("{}")
    files = ConfigFilesService(settings=settings, history_limits=lambda: (20, 0))
    version = files.read_file("a.json", role="admin")["version"]
    assert isinstance(version, str)
    files.save_file("a.json", '{"a": 1}', version)
    assert _all_files(test_world.state_dir / "config-history")

    # Main's folders are as they were
    assert _all_files(main.data_dir) | _all_files(main.state_dir) == main_files_before


@pytest.mark.asyncio
async def test_the_reset_clears_the_pending_restart(server: ServerService) -> None:
    state = get_restart_state()
    state.require_restart("mod installed")

    await reset_world_services()

    assert get_restart_state() is state
    assert not state.pending_restart


@pytest.mark.asyncio
async def test_no_reset_while_a_game_process_runs(
    server: ServerService, monkeypatch: pytest.MonkeyPatch
) -> None:
    access_before = server.player_access
    tracker_before = server.player_tracker
    mods_before = get_mod_service()
    mod_updates_before = get_mod_update_service()
    restart = get_restart_state()
    restart.require_restart("mod installed")
    monkeypatch.setattr(server, "_process", SimpleNamespace(returncode=None, pid=4242))
    set_active_world_id("test")

    with pytest.raises(RuntimeError):
        await reset_world_services()
    with pytest.raises(RuntimeError):
        await server.rebind_world()

    assert server.player_access is access_before
    assert server.player_tracker is tracker_before
    assert get_mod_service() is mods_before
    assert get_mod_update_service() is mod_updates_before
    assert restart.pending_restart
