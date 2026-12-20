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
import copy
import json
import os
import shutil
import stat
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import ClassVar, Literal, cast

import structlog

from vintagestory_api.config import Settings
from vintagestory_api.middleware.auth import UserRole
from vintagestory_api.services.config_files import (
    ConfigDirectoryForbiddenError,
    ConfigFileChangedError,
    ConfigFileInvalidError,
    ConfigFileNotFoundError,
    ConfigFileNotSupportedError,
    ConfigFileReadError,
    ConfigFilesService,
    ConfigFileTooLargeError,
    ConfigFileWriteError,
    ConfigPathInvalidError,
    SavedConfigFile,
    content_version,
)
from vintagestory_api.services.config_history import ConfigHistoryWriteError
from vintagestory_api.services.config_init_service import ConfigInitService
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
    build_new_config,
    creation_sources,
    read_config,
    write_config,
)
from vintagestory_api.services.world_generation import WorldGeneration, apply_world_generation
from vintagestory_api.services.world_registry import MAIN_WORLD_ID, WorldsRegistry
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
    "save_not_a_file",
    "backup_saves_not_a_folder",
    "config_not_savable",
]
ResetStep = Literal["save", "cache", "config", "state", "record"]

_CONFIG_SAVE_ERRORS = (
    OSError,
    ConfigPathInvalidError,
    ConfigDirectoryForbiddenError,
    ConfigFileNotSupportedError,
    ConfigFileNotFoundError,
    ConfigFileTooLargeError,
    ConfigFileReadError,
    ConfigFileInvalidError,
    ConfigFileChangedError,
    ConfigFileWriteError,
    ConfigHistoryWriteError,
)
"""What `ConfigFilesService.save_file` raises when the file cannot be saved."""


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
        "save_not_a_file": (
            "This world's save (WorldConfig.SaveFileLocation) or a SQLite file beside it is a "
            "folder or a link, not a file, so it cannot be reset safely; point it at the save "
            "file or fix it by hand"
        ),
        "backup_saves_not_a_folder": (
            "This world's BackupSaves is a link or not a folder, so the old save cannot be "
            "kept there; fix it by hand, or reset without keeping the old save"
        ),
        "config_not_savable": (
            "This world's serverconfig.json cannot be saved through the config editor (a "
            "link outside the world's folder, not a regular file, or too large), so the "
            "seed and world options cannot be written; fix the file first"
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
class _ConfigChange:
    """The world's new `serverconfig.json`, its text, and the bytes it replaces (None: no
    file)."""

    config: dict[str, object]
    text: str
    replaces: bytes | None


@dataclass(frozen=True)
class _Plan:
    world: World
    active: bool
    save: Path
    config: _ConfigChange | None
    """None when neither a seed nor options were given, or they change nothing: the config
    is not touched."""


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


def _read_config(world: World) -> tuple[dict[str, object], bytes] | None:
    """The world's `serverconfig.json` and its bytes; None when there is none.

    Raises:
        WorldResetBlockedError: `config_unreadable`, when it exists but cannot be read or
            does not parse.
    """
    path = world.data_dir / SERVERCONFIG_FILENAME
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        if path.is_symlink():
            # A link to nothing is not "no config": writing would replace the link
            raise WorldResetBlockedError("config_unreadable") from None
        return None
    except OSError:
        raise WorldResetBlockedError("config_unreadable") from None
    config = read_config(path)
    if config is None:
        raise WorldResetBlockedError("config_unreadable")
    return config, data


def _config_change(
    settings: Settings,
    registry: WorldsRegistry,
    world: World,
    current: tuple[dict[str, object], bytes] | None,
    request: ResetRequest,
) -> _ConfigChange | None:
    """The seed, options and height written into the config (ADR-3 decisions 2 and 5;
    Epic 33 ADR-1 decision 6).

    A world with no config gets the one its first start would write (`main` the template
    with its `VS_CFG_*` overrides, another world the primary's), with the changes. When the
    changes leave the config as it was (`world_options: {}`, the seed it has), None: the
    file is not rewritten and config history gains no revision.
    """
    if not request.seed_given and request.generation is None:
        return None
    if current is not None:
        config, replaces = copy.deepcopy(current[0]), current[1]
    elif world.id == MAIN_WORLD_ID:
        config, replaces = cast(dict[str, object], ConfigInitService(settings).build_config()), None
    else:
        config, replaces = build_new_config(settings, registry, world.id, world.name, None), None
    unchanged = copy.deepcopy(config)
    if request.seed_given:
        world_config = config.get("WorldConfig")
        if not isinstance(world_config, dict):
            world_config = {}
            config["WorldConfig"] = world_config
        cast(dict[str, object], world_config)["Seed"] = request.seed
    if request.generation is not None:
        apply_world_generation(config, request.generation)
    text = json.dumps(config, indent=2, ensure_ascii=False) + "\n"
    # Compared with sorted keys: the same values in another order are no change
    if json.dumps(config, sort_keys=True) == json.dumps(unchanged, sort_keys=True):
        return None
    return _ConfigChange(config=config, text=text, replaces=replaces)


def _plan(
    settings: Settings, registry: WorldsRegistry, world_id: str, request: ResetRequest
) -> _Plan:
    """Where the save is, decided before anything changes.

    Raises:
        WorldResetBlockedError: `config_unreadable`, `save_not_a_file`,
            `backup_saves_not_a_folder`, `config_not_savable`.
        WorldSaveOutsideError: The save is outside the world's folder.
    """
    entry = registry.get(world_id)
    assert entry is not None
    world = world_for(settings, world_id)
    world = World(id=world.id, name=entry.name, data_dir=world.data_dir, state_dir=world.state_dir)
    current = _read_config(world)
    _, given = config_paths(current[0]) if current is not None else ([], None)
    save = world.data_dir / DEFAULT_SAVE_FILE if given is None else settings.data_dir / given
    if WorldFolders(settings, registry).owner(save) != world_id:
        raise WorldSaveOutsideError(
            "This world's save (WorldConfig.SaveFileLocation) is outside its folder, so it "
            "cannot be reset; point it inside the world's folder or remove it by hand"
        )
    _check_save_files(world, save, request.keep_old_save)
    change = _config_change(settings, registry, world, current, request)
    if change is not None and change.replaces is not None:
        _check_config_savable(settings, world, change.text)
    return _Plan(world=world, active=world_id == registry.active, save=save, config=change)


def _check_config_savable(settings: Settings, world: World, text: str) -> None:
    """The config write path will take the new text, so the save never moves for a config
    that cannot then be written (ADR-3 decision 6): the path rules of a config save, a
    regular file, and the size limit.

    Raises:
        WorldResetBlockedError: `config_not_savable`.
    """
    service = ConfigFilesService(settings, world=world)
    try:
        target = service.target_for_history(SERVERCONFIG_FILENAME)
        # As a save checks it: a regular file whose resolved name ends in .json
        if not (target.is_file() and target.name.casefold().endswith(".json")):
            raise WorldResetBlockedError("config_not_savable")
        problem = service.check_text(SERVERCONFIG_FILENAME, text)
    except (
        ConfigPathInvalidError,
        ConfigDirectoryForbiddenError,
        ConfigFileNotSupportedError,
        ConfigFileTooLargeError,
    ):
        raise WorldResetBlockedError("config_not_savable") from None
    if problem is not None:
        raise WorldResetBlockedError("config_not_savable")


def _check_save_files(world: World, save: Path, keep: bool) -> None:
    """The save, its companions and `BackupSaves/` are what the file steps expect.

    Each file is moved by one rename or deleted, so each must be a regular file, not a
    folder (a `SaveFileLocation` naming `Saves/` or the world's folder) nor a link (only
    the link would move). Kept saves go into `BackupSaves/`, which must be a real folder
    in the world when it exists, so a rename cannot carry the save elsewhere.

    Raises:
        WorldResetBlockedError: `save_not_a_file`, `backup_saves_not_a_folder`.
    """
    files = _save_files(save)
    for path in files:
        if not stat.S_ISREG(path.lstat().st_mode):
            raise WorldResetBlockedError("save_not_a_file")
    backups = world.data_dir / BACKUP_SAVES_DIRNAME
    if keep and files and os.path.lexists(backups) and not stat.S_ISDIR(backups.lstat().st_mode):
        raise WorldResetBlockedError("backup_saves_not_a_folder")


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
        old_save, saved = await asyncio.to_thread(_files, settings, plan, request, now)
        if saved is not None and plan.active:
            # As a config save does: a pending edit of a key the save changed is dropped
            server.drop_pending_edits_changed_by_save(saved.previous_bytes, saved.value)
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
        map_size_y=request.generation.map_size_y if request.generation is not None else None,
    )
    return ResetResult(world_id=plan.world.id, old_save=old_save)


def _failed(step: ResetStep, world_id: str, error: Exception) -> WorldResetFailedError:
    # No str(error): its text holds absolute paths
    logger.error("world_reset_failed", world=world_id, step=step, error_type=type(error).__name__)
    return WorldResetFailedError(step)


def _files(
    settings: Settings, plan: _Plan, request: ResetRequest, now: datetime
) -> tuple[str | None, SavedConfigFile | None]:
    """The game data steps, in a worker thread: the save, `Cache/`, then the config.

    Returns:
        Where the old save went, and the config save when an existing file was replaced.
    """
    try:
        old_save = _take_save(plan, request.keep_old_save, now)
    except OSError as e:
        raise _failed("save", plan.world.id, e) from None
    try:
        _empty_cache(plan.world.data_dir / CACHE_DIRNAME)
    except OSError as e:
        raise _failed("cache", plan.world.id, e) from None
    try:
        saved = _write_config(settings, plan)
    except _CONFIG_SAVE_ERRORS as e:
        raise _failed("config", plan.world.id, e) from None
    return old_save, saved


def _write_config(settings: Settings, plan: _Plan) -> SavedConfigFile | None:
    """Write the new config through the config write path, so config history keeps the
    text it replaces (ADR-3 decision 5); a new file has nothing to keep.

    Raises:
        One of _CONFIG_SAVE_ERRORS: It could not be written; the file is unchanged.
    """
    change = plan.config
    if change is None:
        return None
    path = plan.world.data_dir / SERVERCONFIG_FILENAME
    if change.replaces is None:
        if path.exists():
            # Made since the plan (a start of a world made by hand): not overwritten
            raise ConfigFileChangedError(SERVERCONFIG_FILENAME)
        # A world whose data folder is gone gets it back, as creation makes it
        path.parent.mkdir(parents=True, exist_ok=True)
        write_config(path, change.config)
        return None
    service = ConfigFilesService(settings, world=plan.world)
    return service.save_file(
        SERVERCONFIG_FILENAME,
        change.text,
        content_version(change.replaces),
        saved_by=UserRole.ADMIN,
    )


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
