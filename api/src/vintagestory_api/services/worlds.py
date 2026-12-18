"""Worlds: where each world's game data and manager state live (Epic 31 ADR-1, ADR-2).

Story 31.1: every per-world path comes from the active world, so the manager can switch
worlds without any service writing into the wrong one.

A world is a game data folder (the game's `--dataPath`) and the manager's state for it
(`mods.json`, config history, player history and so on). Global state (API settings,
player notes, the download cache, the game install) stays in `Settings`.

Only the active world's **id** is kept here. Its paths are worked out from the `Settings`
passed in each time, because `Settings` is built in several places and tests give
`ServerService` their own, with a temporary data directory.

Story 31.2 adds the registry (`worlds.json`, `services/world_registry.py`): it is read at
start by `prepare_worlds()`, kept here, and gives the active world and the worlds' names.
Main's manager state is in `vsmanager/worlds/main`, moved there once at that start.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

import structlog

from vintagestory_api.config import Settings
from vintagestory_api.services.config_parse import ConfigParseError, parse_config_text
from vintagestory_api.services.world_registry import (
    MAIN_WORLD_ID,
    MAIN_WORLD_NAME,
    REGISTRY_FILENAME,
    RegistryInvalidError,
    WorldNameInvalidError,
    WorldsRegistry,
    check_name,
    move_main_state,
    new_registry,
    read_registry,
    recover_leftovers,
    remove_deleting,
    write_registry,
)

logger = structlog.get_logger()

__all__ = [
    "MAIN_WORLD_ID",
    "WORLDS_DIRNAME",
    "World",
    "active_world",
    "active_world_id",
    "current_registry",
    "main_world_name",
    "prepare_worlds",
    "registry_invalid_reason",
    "registry_path",
    "reset_world_services",
    "set_active_world_id",
    "set_registry",
    "world_for",
]

WORLDS_DIRNAME = "worlds"
"""Holds the other worlds' game data (`/data/worlds/<id>`) and manager state
(`/data/vsmanager/worlds/<id>`), ADR-1 decision 3."""


@dataclass(frozen=True)
class World:
    """One world's identity and folders."""

    id: str
    name: str
    data_dir: Path
    """The game's data path: saves, mods, mod settings, player lists, serverconfig.json."""
    state_dir: Path
    """The manager's state for this world: mods.json, config history, player history."""


def world_for(settings: Settings, world_id: str) -> World:
    """The world `world_id` with its folders under `settings` (ADR-1 decision 3).

    Its name is the registry's; a world the registry does not list is named by its id.
    """
    entry = _registry.get(world_id) if _registry is not None else None
    name = entry.name if entry is not None else world_id
    data_dir = (
        settings.data_dir / "serverdata"
        if world_id == MAIN_WORLD_ID
        else settings.data_dir / WORLDS_DIRNAME / world_id
    )
    return World(
        id=world_id,
        name=name,
        data_dir=data_dir,
        state_dir=settings.vsmanager_dir / WORLDS_DIRNAME / world_id,
    )


_active_world_id: str = MAIN_WORLD_ID
_registry: WorldsRegistry | None = None
"""The registry in use; None before start and while `worlds.json` is invalid."""
_registry_invalid: str | None = None
"""Why `worlds.json` cannot be used, or None (ADR-1 decision 6)."""


def registry_path(settings: Settings) -> Path:
    """`state_dir/worlds.json`, shared by every world (ADR-1 decision 1)."""
    return settings.state_dir / REGISTRY_FILENAME


def current_registry() -> WorldsRegistry | None:
    """The registry in use, or None before start or while `worlds.json` is invalid."""
    return _registry


def registry_invalid_reason() -> str | None:
    """Why `worlds.json` cannot be used; None when it can."""
    return _registry_invalid


def set_registry(registry: WorldsRegistry | None, *, invalid: str | None = None) -> None:
    """Use `registry` and make its active world the active one.

    With None the active world is `main`; `invalid` gives the reason when `worlds.json`
    cannot be used. Only the registry and the id change: services keep their paths until
    `reset_world_services()`. Called at start, by the world changes and by tests.
    """
    global _registry, _registry_invalid
    _registry = registry
    _registry_invalid = invalid
    set_active_world_id(registry.active if registry is not None else MAIN_WORLD_ID)


def _utc_now() -> datetime:
    return datetime.now(UTC)


def prepare_worlds(settings: Settings, *, now: Callable[[], datetime] = _utc_now) -> None:
    """Read or create the registry, move main's state once and set the active world.

    Runs at start before any per-world service is built (ADR-1 decisions 1, 5 and 6). An
    invalid `worlds.json` is left as it is and `main` runs; the move still runs then, since
    each rename is safe on its own, but is not recorded.
    """
    path = registry_path(settings)
    main_state_dir = world_for(settings, MAIN_WORLD_ID).state_dir
    try:
        registry = read_registry(path)
    except RegistryInvalidError as e:
        logger.error("worlds_registry_invalid", reason=e.reason)
        move_main_state(settings.state_dir, main_state_dir)
        set_registry(None, invalid=e.reason)
        active_world(settings).data_dir.mkdir(parents=True, exist_ok=True)
        return

    if registry is None:
        registry = new_registry(now(), main_world_name(settings))
        if _write_at_start(path, registry):
            logger.info("worlds_registry_created")
    if registry.main_state_moved_at is None and move_main_state(settings.state_dir, main_state_dir):
        registry = registry.model_copy(update={"main_state_moved_at": now()})
        if _write_at_start(path, registry):
            logger.info("worlds_main_state_moved")

    recovered, deleting = recover_leftovers(
        registry,
        (settings.data_dir / WORLDS_DIRNAME, settings.vsmanager_dir / WORLDS_DIRNAME),
        lambda world_id: (
            world_for(settings, world_id).data_dir,
            world_for(settings, world_id).state_dir,
        ),
    )
    listed_before = {w.id for w in registry.worlds}
    if recovered != registry:
        if _write_at_start(path, recovered):
            registry = recovered
        else:
            # Keep every folder whose world is still listed on disk: the next start tries
            # again (review M4)
            deleting = [(i, folder) for i, folder in deleting if i not in listed_before]
    remove_deleting(deleting)

    set_registry(registry)
    world = active_world(settings)
    world.data_dir.mkdir(parents=True, exist_ok=True)
    logger.info("worlds_ready", active=world.id, worlds=len(registry.worlds))


def main_world_name(settings: Settings) -> str:
    """Main's first name: the game's `WorldConfig.WorldName`, or `Main` (maintainer, 2026-12-18).

    Read from main's `serverconfig.json` when the registry is first made. A missing or
    unreadable file, no `WorldName`, or one the name rules refuse gives `Main`.
    """
    path = world_for(settings, MAIN_WORLD_ID).data_dir / "serverconfig.json"
    try:
        config = parse_config_text(path.read_text(encoding="utf-8-sig"))
    except OSError, UnicodeDecodeError, ConfigParseError:
        return MAIN_WORLD_NAME
    if not isinstance(config, dict):
        return MAIN_WORLD_NAME
    world_config = cast(dict[str, object], config).get("WorldConfig")
    if not isinstance(world_config, dict):
        return MAIN_WORLD_NAME
    name = cast(dict[str, object], world_config).get("WorldName")
    if not isinstance(name, str):
        return MAIN_WORLD_NAME
    try:
        return check_name(name)
    except WorldNameInvalidError:
        return MAIN_WORLD_NAME


def _write_at_start(path: Path, registry: WorldsRegistry) -> bool:
    """Write the registry at start; a failure is logged and the next start tries again."""
    try:
        write_registry(path, registry)
    except OSError as e:
        logger.error("worlds_registry_write_failed", error_type=type(e).__name__, errno=e.errno)
        return False
    return True


def active_world(settings: Settings) -> World:
    """The active world, with its folders under `settings`."""
    return world_for(settings, _active_world_id)


def active_world_id() -> str:
    """The id of the active world."""
    return _active_world_id


def set_active_world_id(world_id: str) -> None:
    """Make `world_id` the active world.

    Only the id changes: services that hold per-world paths keep the old ones until
    `reset_world_services()` runs. Story 31.2's switch does both, with the game stopped.
    """
    global _active_world_id
    _active_world_id = world_id


async def reset_world_services() -> None:
    """Rebuild every service that holds per-world paths, for the active world (ADR-2).

    The mod service (and the mod update service built on it) is closed and built again on
    next use; the one pending-restart state is cleared, not replaced, since game settings
    and /healthz hold it; `ServerService` rebuilds its player access, player history,
    player tracker, Entity Spawning watcher and pending config edits. Story 31.2's switch
    calls it under the lifecycle lock, with the game stopped.

    Raises:
        RuntimeError: A game process is running; nothing is changed.
    """
    # Imported here: these modules import this one
    from vintagestory_api.services.mod_updates import drop_mod_update_service
    from vintagestory_api.services.mods import close_mod_service, get_restart_state
    from vintagestory_api.services.server import get_server_service

    server = get_server_service()
    # First, so a refusal changes nothing
    server.ensure_no_game_process()

    await close_mod_service()
    drop_mod_update_service()
    get_restart_state().clear_restart()
    await server.rebind_world()
