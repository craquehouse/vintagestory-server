"""Resetting a world (Epic 32 ADR-3).

Story 32.3: The API Resets a World (FR419, FR420)

A reset takes the world's save away, so the game makes a new one at the next start, from
the config's seed, play style and options (the game reads those only when it creates a
save; Story 32.1's research). The world keeps its id, name, mods, mod settings, config,
whitelist, bans, roles, logs and player history (the maintainer, 2026-12-18).

Every refusal is decided before the first file changes. The active world is reset under
the lifecycle lock (`ServerService.world_switch()`), so the game cannot start meanwhile; a
start asked for during the reset waits and starts the reset world. Any world being reset
is marked (`world_service.resetting`), so it is not switched to, deleted or copied from
until the reset is done. The file work runs in a worker thread, in the order of ADR-3
decision 6: the save, `Cache/`, then the manager's state and the world record. A step
that fails stops the reset with `WorldResetFailedError` naming it; a second reset finishes
the job.
"""

from __future__ import annotations

import asyncio
import os
import shutil
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import ClassVar, Literal, cast

import structlog

from vintagestory_api.config import Settings
from vintagestory_api.services.entity_spawning import EntitySpawningStore
from vintagestory_api.services.server import (
    ServerService,
    WorldSwitchBlockedError,
    get_server_service,
)
from vintagestory_api.services.server_config_paths import DEFAULT_SAVE_FILE
from vintagestory_api.services.world_create import (
    WorldConfirmMismatchError,
    WorldSaveOutsideError,
    creation_sources,
    read_config,
)
from vintagestory_api.services.world_generation import WorldGeneration
from vintagestory_api.services.world_registry import WorldsRegistry
from vintagestory_api.services.world_service import (
    SERVERCONFIG_FILENAME,
    WorldFolders,
    WorldNotFoundError,
    WorldsWriteError,
    config_paths,
    mods_busy,
    require_registry,
    reset_running,
    resetting,
    save_registry,
)
from vintagestory_api.services.worlds import World, world_for

logger = structlog.get_logger()

BACKUP_SAVES_DIRNAME = "BackupSaves"
"""Where the old save goes (ADR-3 decision 4); disk cleanup never touches it."""
CACHE_DIRNAME = "Cache"
SAVE_COMPANIONS = ("-wal", "-shm", "-journal")
"""SQLite's files beside a save, named after it (ADR-3 decision 4)."""

ResetReason = Literal[
    "game_running",
    "lifecycle_busy",
    "install_running",
    "world_creating",
    "world_not_ready",
    "creation_source",
    "mod_operation",
    "reset_running",
    "config_unreadable",
]
ResetStep = Literal["save", "cache", "config", "state", "record"]


class WorldResetBlockedError(Exception):
    """The world cannot be reset now (ADR-3 decision 3, `WORLD_RESET_BLOCKED`)."""

    MESSAGES: ClassVar[dict[str, str]] = {
        "game_running": "Stop the game server before resetting the world it runs",
        "lifecycle_busy": "The game server is starting or stopping; try again when it is stopped",
        "install_running": "The game server is being installed; try again when it is done",
        "world_creating": "That world is being created; try again when it is ready",
        "world_not_ready": "That world failed to be created, so there is nothing to reset",
        "creation_source": "A new world is being made from this one; try again when it is done",
        "mod_operation": "A mod operation is running on this world; try again when it is done",
        "reset_running": "This world is already being reset",
        "config_unreadable": (
            "This world's serverconfig.json does not parse, so its save cannot be found; "
            "fix the file first"
        ),
    }

    def __init__(self, reason: ResetReason) -> None:
        self.reason: ResetReason = reason
        super().__init__(self.MESSAGES[reason])


class WorldResetFailedError(Exception):
    """A step of the reset failed (ADR-3 decision 6, `WORLD_RESET_FAILED`)."""

    def __init__(self, step: ResetStep) -> None:
        self.step: ResetStep = step
        super().__init__(
            f"The reset stopped at step {step!r}; the steps before it are done. "
            "Reset the world again to finish it"
        )


@dataclass(frozen=True)
class ResetRequest:
    """`POST /worlds/{id}/reset`, checked by the route (ADR-3 decision 2)."""

    world_id: str
    confirm: str | None
    seed_given: bool = False
    """False keeps the config's seed; True writes `seed` (None lets the game choose)."""
    seed: str | None = None
    generation: WorldGeneration | None = None
    keep_old_save: bool = True


@dataclass(frozen=True)
class ResetResult:
    world_id: str
    old_save: str | None
    """Where the old save went, relative to the world's data folder; None when it was
    deleted or there was none."""


@dataclass(frozen=True)
class _Plan:
    world: World
    active: bool
    save: Path


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _refuse(server: ServerService, registry: WorldsRegistry, world_id: str) -> None:
    """The refusals that do not need the lifecycle lock (ADR-3 decision 3).

    Raises:
        WorldNotFoundError, WorldResetBlockedError.
    """
    entry = registry.get(world_id)
    if entry is None:
        raise WorldNotFoundError(world_id)
    if entry.state == "creating":
        raise WorldResetBlockedError("world_creating")
    if entry.state != "ready":
        raise WorldResetBlockedError("world_not_ready")
    if reset_running(world_id):
        raise WorldResetBlockedError("reset_running")
    if world_id in creation_sources():
        raise WorldResetBlockedError("creation_source")
    if world_id == registry.active:
        if server.world_copy_running:
            raise WorldResetBlockedError("creation_source")
        # Mod operations run on the active world only
        if mods_busy():
            raise WorldResetBlockedError("mod_operation")


def _read_config(world: World) -> dict[str, object] | None:
    """The world's `serverconfig.json`; None when there is none.

    Raises:
        WorldResetBlockedError: `config_unreadable`, when it exists but does not parse.
    """
    path = world.data_dir / SERVERCONFIG_FILENAME
    if not path.exists():
        return None
    config = read_config(path)
    if config is None:
        raise WorldResetBlockedError("config_unreadable")
    return config


def _plan(
    settings: Settings, registry: WorldsRegistry, world_id: str, request: ResetRequest
) -> _Plan:
    """Where the save is, decided before anything changes.

    Raises:
        WorldResetBlockedError: `config_unreadable`.
        WorldSaveOutsideError: The save is outside the world's folder.
    """
    entry = registry.get(world_id)
    assert entry is not None
    world = world_for(settings, world_id)
    world = World(id=world.id, name=entry.name, data_dir=world.data_dir, state_dir=world.state_dir)
    config = _read_config(world)
    _, given = config_paths(config) if config is not None else ([], None)
    save = world.data_dir / DEFAULT_SAVE_FILE if given is None else settings.data_dir / given
    if WorldFolders(settings, registry).owner(save) != world_id:
        raise WorldSaveOutsideError(
            "This world's save (WorldConfig.SaveFileLocation) is outside its folder, so it "
            "cannot be reset; point it inside the world's folder or remove it by hand"
        )
    return _Plan(world=world, active=world_id == registry.active, save=save)


async def reset_world(request: ResetRequest) -> ResetResult:
    """Reset a world (ADR-3).

    Raises:
        WorldsInvalidError, WorldNotFoundError, WorldResetBlockedError,
        WorldConfirmMismatchError, WorldSaveOutsideError, WorldResetFailedError.
    """
    server = get_server_service()
    settings = server.settings
    registry = require_registry()
    _refuse(server, registry, request.world_id)
    if request.world_id != registry.active:
        return await _reset(server, settings, request)
    entered = False
    try:
        async with server.world_switch():
            entered = True
            return await _reset(server, settings, request)
    except WorldSwitchBlockedError as e:
        if entered:
            raise
        raise WorldResetBlockedError(cast(ResetReason, e.reason)) from None


async def _reset(server: ServerService, settings: Settings, request: ResetRequest) -> ResetResult:
    """Check (again, under the lock for the active world), mark the world and do the work.

    The order of the refusals: the world and what is under way, `confirm`, then the save.
    Nothing awaits between the checks and the mark.
    """
    registry = require_registry()
    _refuse(server, registry, request.world_id)
    if request.confirm != request.world_id:
        raise WorldConfirmMismatchError("reset")
    plan = _plan(settings, registry, request.world_id, request)
    with resetting(request.world_id):
        now = _utc_now()
        old_save = await asyncio.to_thread(_files, plan, request, now)
        await asyncio.to_thread(_forget_state, server, plan)
        _record(plan.world.id, now)
        if plan.active:
            await server.console_buffer.append(f'World "{plan.world.name}" was reset')
    logger.info(
        "world_reset",
        world=plan.world.id,
        active=plan.active,
        kept_old_save=request.keep_old_save,
        seed_changed=request.seed_given,
        generation=request.generation is not None,
    )
    return ResetResult(world_id=plan.world.id, old_save=old_save)


def _failed(step: ResetStep, world_id: str, error: Exception) -> WorldResetFailedError:
    # No str(error): its text holds absolute paths
    logger.error("world_reset_failed", world=world_id, step=step, error_type=type(error).__name__)
    return WorldResetFailedError(step)


def _files(plan: _Plan, request: ResetRequest, now: datetime) -> str | None:
    """The game data steps, in a worker thread: the save, then `Cache/`."""
    try:
        old_save = _take_save(plan, request.keep_old_save, now)
    except OSError as e:
        raise _failed("save", plan.world.id, e) from None
    try:
        _empty_cache(plan.world.data_dir / CACHE_DIRNAME)
    except OSError as e:
        raise _failed("cache", plan.world.id, e) from None
    return old_save


def _save_files(save: Path) -> list[Path]:
    """The save and its companions that exist, the save first."""
    candidates = [save, *(save.with_name(save.name + s) for s in SAVE_COMPANIONS)]
    return [p for p in candidates if os.path.lexists(p)]


def _backup_name(save: Path, now: datetime, backups: Path) -> str:
    """`<stem>-before-reset-<UTC time><suffix>`, numbered when it or a companion is taken."""
    stamp = now.strftime("%Y%m%dT%H%M%SZ")
    number = 1
    while True:
        tail = "" if number == 1 else f"-{number}"
        name = f"{save.stem}-before-reset-{stamp}{tail}{save.suffix}"
        names = [name, *(name + s for s in SAVE_COMPANIONS)]
        if not any(os.path.lexists(backups / n) for n in names):
            return name
        number += 1


def _take_save(plan: _Plan, keep: bool, now: datetime) -> str | None:
    """Move the save and its companions into `BackupSaves/`, or delete them.

    Each file moves by one rename. Returns the save's new place, relative to the world's
    data folder, when the save itself was moved.
    """
    files = _save_files(plan.save)
    if not files:
        return None
    if not keep:
        for path in files:
            path.unlink()
        return None
    backups = plan.world.data_dir / BACKUP_SAVES_DIRNAME
    backups.mkdir(parents=True, exist_ok=True)
    name = _backup_name(plan.save, now, backups)
    for path in files:
        os.rename(path, backups / (name + path.name.removeprefix(plan.save.name)))
    if files[0] != plan.save:
        # Only companions were left by an earlier reset that stopped part way
        return None
    return f"{BACKUP_SAVES_DIRNAME}/{name}"


def _empty_cache(cache: Path) -> None:
    """Remove everything in `Cache/`, keeping the folder; links are removed, not followed."""
    if cache.is_symlink() or not cache.is_dir():
        return
    for entry in cache.iterdir():
        if entry.is_dir() and not entry.is_symlink():
            shutil.rmtree(entry)
        else:
            entry.unlink()


def _forget_state(server: ServerService, plan: _Plan) -> None:
    """Remove `entity_spawning.json`, which described the old save (ADR-3 decision 5).

    Player history is kept: the players are the same people (maintainer, 2026-12-18).
    """
    try:
        if plan.active:
            server.entity_spawning.forget()
        else:
            EntitySpawningStore(plan.world.state_dir).forget()
    except OSError as e:
        raise _failed("state", plan.world.id, e) from None


def _record(world_id: str, now: datetime) -> None:
    """Write `reset_at` into the world record (ADR-3 decision 6)."""
    try:
        registry = require_registry()
        worlds = [
            w.model_copy(update={"reset_at": now}) if w.id == world_id else w
            for w in registry.worlds
        ]
        save_registry(registry.model_copy(update={"worlds": worlds}))
    except WorldsWriteError as e:
        raise _failed("record", world_id, e) from None
