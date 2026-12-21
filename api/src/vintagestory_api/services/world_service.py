"""Listing, switching, renaming and the primary world (Epic 31 ADR-3, ADR-5, ADR-6).

Story 31.2: The API Keeps a List of Worlds and Switches Between Them (FR401, FR402, FR408
to FR410)

Every change reads the registry in use, makes the new one, writes it and then uses it,
without an `await` in between, so two changes never interleave and no lock is needed. A
write that fails changes nothing.

A switch runs under `ServerService.world_switch()`, which holds the lifecycle lock and
refuses at once while the game runs, starts, stops or installs. A mod request that got the
old world's mod service before the switch, and is still waiting for the mod database (an
install marks its mod busy only after the lookup), keeps the old world's paths: it can only
write into the old world, never the new one.

Paths come from the `ServerService` settings, as every per-world service's do.
"""

from __future__ import annotations

import asyncio
import os
from collections.abc import Callable, Generator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

import structlog

from vintagestory_api.config import Settings
from vintagestory_api.models.modpack_import import ModpackMissingDependency
from vintagestory_api.services.config_parse import ConfigParseError, parse_config_text
from vintagestory_api.services.server import WorldSwitchBlockedError, get_server_service
from vintagestory_api.services.world_registry import (
    WorldsRegistry,
    check_name,
    write_registry,
)
from vintagestory_api.services.worlds import (
    MAIN_WORLD_ID,
    WORLDS_DIRNAME,
    active_world,
    current_registry,
    registry_invalid_reason,
    registry_path,
    reset_world_services,
    set_registry,
    world_for,
)

logger = structlog.get_logger()

SERVERCONFIG_FILENAME = "serverconfig.json"


class WorldsInvalidError(Exception):
    """`worlds.json` cannot be used, so worlds cannot be listed or changed (ADR-1 dec. 6)."""

    def __init__(self, reason: str) -> None:
        super().__init__(f"The worlds list cannot be read ({reason}); it is left as it is")
        self.reason = reason


class WorldNotFoundError(Exception):
    """No world has this id."""

    def __init__(self, world_id: str) -> None:
        super().__init__(f"There is no world {world_id!r}")
        self.world_id = world_id


class WorldNameTakenError(Exception):
    """Another world has this name, ignoring letter case (ADR-1 decision 2)."""

    def __init__(self, name: str) -> None:
        super().__init__(f"Another world is already named {name!r}")


class WorldPrimaryInvalidError(Exception):
    """`{"primary": false}`: the primary is moved by making another world primary."""

    def __init__(self) -> None:
        super().__init__(
            "A world stops being primary when another world is made primary; "
            'send {"primary": true} for that world'
        )


class WorldBusyError(Exception):
    """The world, or the creation of one, is busy (ADR-6 decision 3, `WORLD_BUSY`)."""


class WorldsWriteError(Exception):
    """`worlds.json` could not be written; nothing changed."""

    def __init__(self) -> None:
        super().__init__("The worlds list could not be saved; nothing was changed")


class WorldPathsSharedError(Exception):
    """The world's serverconfig.json names another world's folder (ADR-3 decision 6)."""

    def __init__(self, setting: str, other_world: str) -> None:
        super().__init__(
            f"{setting} in this world's serverconfig.json points into the folder of world "
            f"{other_world!r}; change it so each world uses its own folders"
        )
        self.setting = setting
        self.other_world = other_world


@dataclass(frozen=True)
class WorldView:
    """One world as `GET /worlds` shows it (ADR-6 decision 2)."""

    id: str
    name: str
    active: bool
    primary: bool
    state: str
    error: str | None
    created_at: datetime
    start_from: str
    source_world_id: str | None
    size_bytes: int | None
    size_at: datetime | None
    reset_at: datetime | None = None
    source_name: str | None = None
    """The modpack's name, for a world made from one (Story 34.4)."""
    error_message: str | None = None
    missing_dependencies: list[ModpackMissingDependency] | None = None


@dataclass(frozen=True)
class WorldsView:
    """The answer of `GET /worlds`."""

    active: str
    primary: str
    worlds: list[WorldView]


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _settings() -> Settings:
    return get_server_service().settings


def require_registry() -> WorldsRegistry:
    """The registry in use.

    Raises:
        WorldsInvalidError: `worlds.json` cannot be used.
    """
    registry = current_registry()
    if registry is None:
        raise WorldsInvalidError(registry_invalid_reason() or "not loaded")
    return registry


def save_registry(registry: WorldsRegistry) -> None:
    """Write the registry, then use it.

    Raises:
        WorldsWriteError: It could not be written; the one in use is unchanged.
    """
    try:
        write_registry(registry_path(_settings()), registry)
    except OSError as e:
        logger.error("worlds_registry_write_failed", error_type=type(e).__name__, errno=e.errno)
        raise WorldsWriteError() from None
    set_registry(registry)


def list_worlds() -> WorldsView:
    """The worlds, from the registry in use; nothing is measured (ADR-6 decision 2).

    Raises:
        WorldsInvalidError: `worlds.json` cannot be used.
    """
    registry = require_registry()
    return WorldsView(
        active=registry.active,
        primary=registry.primary,
        worlds=[
            WorldView(
                id=w.id,
                name=w.name,
                active=w.id == registry.active,
                primary=w.id == registry.primary,
                state=w.state,
                error=w.error,
                created_at=w.created_at,
                start_from=w.source.start_from,
                source_world_id=w.source.world_id,
                size_bytes=w.size_bytes,
                size_at=w.size_at,
                reset_at=w.reset_at,
                source_name=w.source.name,
                error_message=w.error_message,
                missing_dependencies=w.missing_dependencies,
            )
            for w in registry.worlds
        ],
    )


def update_world(world_id: str, *, name: str | None = None, primary: bool | None = None) -> None:
    """Rename a world and/or make it primary (ADR-5 decisions 1 and 3).

    A rename changes the name only: the id, the folders and serverconfig.json stay.
    Making a world primary works whatever is running.

    Raises:
        WorldsInvalidError, WorldNotFoundError, WorldPrimaryInvalidError,
        WorldNameInvalidError, WorldNameTakenError, WorldBusyError, WorldsWriteError.
    """
    registry = require_registry()
    entry = registry.get(world_id)
    if entry is None:
        raise WorldNotFoundError(world_id)
    if primary is False:
        raise WorldPrimaryInvalidError()
    updated = registry
    if name is not None:
        name = check_name(name)
        if any(w.id != world_id and w.name.casefold() == name.casefold() for w in registry.worlds):
            raise WorldNameTakenError(name)
        worlds = [
            w.model_copy(update={"name": name}) if w.id == world_id else w for w in registry.worlds
        ]
        updated = updated.model_copy(update={"worlds": worlds})
    if primary:
        if entry.state != "ready":
            # New worlds take their config from the primary (Story 31.3)
            raise WorldBusyError("A world that is being created or failed cannot be primary")
        updated = updated.model_copy(update={"primary": world_id})
    if updated == registry:
        return
    save_registry(updated)
    logger.info(
        "world_updated",
        world=world_id,
        renamed=name is not None and name != entry.name,
        primary=registry.primary != updated.primary,
    )


def resolve_path(path: Path) -> Path:
    """The path with `..` and symbolic links resolved, also where it does not exist yet."""
    return Path(os.path.realpath(path))


class WorldFolders:
    """Whose data folder a path is in (Epic 31 ADR-3 decision 6, ADR-4 decision 6).

    Paths resolve as game 1.22.7 resolves them: `ModPaths` entries against the server
    install and `SaveFileLocation` against the game's working directory, the data
    directory (Epic 25 ADR-2; `services/server_config_paths.py`). `..` and symbolic links
    are followed (`os.path.realpath`). Every listed world counts, `main` always, and any
    folder under `data_dir/worlds/` the registry does not list (left by hand, or being
    created) counts as the world of that name.
    """

    def __init__(self, settings: Settings, registry: WorldsRegistry) -> None:
        self._settings = settings
        ids = [w.id for w in registry.worlds]
        if MAIN_WORLD_ID not in ids:
            ids.append(MAIN_WORLD_ID)
        self._folders = [(i, resolve_path(world_for(settings, i).data_dir)) for i in ids]
        self._worlds_root = resolve_path(settings.data_dir / WORLDS_DIRNAME)

    def owner(self, path: Path) -> str | None:
        """The id of the world whose data folder holds `path`, or None for no world's."""
        try:
            resolved = resolve_path(path)
        except OSError, ValueError:
            # A NUL byte or a link loop names no folder at all; the game reports it
            return None
        for world_id, folder in self._folders:
            if resolved.is_relative_to(folder):
                return world_id
        if resolved.is_relative_to(self._worlds_root) and resolved != self._worlds_root:
            return resolved.relative_to(self._worlds_root).parts[0]
        return None

    def mod_path(self, given: str) -> Path:
        """Where the game looks for a `ModPaths` entry."""
        return self._settings.server_dir / given

    def save_path(self, given: str) -> Path:
        """Where the game looks for a `SaveFileLocation`."""
        return self._settings.data_dir / given


def config_paths(config: dict[str, object]) -> tuple[list[str], str | None]:
    """The `ModPaths` entries and the `SaveFileLocation` of a parsed serverconfig.json.

    Entries that are not non-blank strings are left out; they name no folder.
    """
    mod_paths = config.get("ModPaths")
    entries = (
        [e for e in cast(list[object], mod_paths) if isinstance(e, str) and e.strip()]
        if isinstance(mod_paths, list)
        else []
    )
    world_config = config.get("WorldConfig")
    save = (
        cast(dict[str, object], world_config).get("SaveFileLocation")
        if isinstance(world_config, dict)
        else None
    )
    return entries, save if isinstance(save, str) and save.strip() else None


def shared_path_in(
    config: dict[str, object], folders: WorldFolders, world_id: str
) -> tuple[str, str] | None:
    """The setting of `config` that names another world's folder than `world_id`'s.

    Returns:
        (setting, other world's id), or None when every path is the world's own or no
        world's.
    """
    entries, save = config_paths(config)
    for given in entries:
        found = folders.owner(folders.mod_path(given))
        if found is not None and found != world_id:
            return ("ModPaths", found)
    if save is not None:
        found = folders.owner(folders.save_path(save))
        if found is not None and found != world_id:
            return ("WorldConfig.SaveFileLocation", found)
    return None


def find_shared_path(
    settings: Settings, registry: WorldsRegistry, world_id: str
) -> tuple[str, str] | None:
    """The setting of `world_id`'s serverconfig.json that names another world's folder.

    A missing or unparseable file is not refused: the game reports it.

    Returns:
        (setting, other world's id), or None when every path is the world's own or no
        world's.
    """
    target = world_for(settings, world_id)
    try:
        text = (target.data_dir / SERVERCONFIG_FILENAME).read_text(encoding="utf-8-sig")
        config = parse_config_text(text)
    except OSError, UnicodeDecodeError, ConfigParseError:
        return None
    if not isinstance(config, dict):
        return None
    return shared_path_in(
        cast(dict[str, object], config), WorldFolders(settings, registry), world_id
    )


_resetting: set[str] = set()
"""The worlds being reset (Story 32.3); a reset runs in a worker thread, so a switch to
the world, its delete and a creation from it are refused meanwhile."""


def reset_running(world_id: str) -> bool:
    """Whether `world_id` is being reset."""
    return world_id in _resetting


@contextmanager
def resetting(world_id: str) -> Generator[None]:
    """Mark `world_id` as being reset while the block runs."""
    _resetting.add(world_id)
    try:
        yield
    finally:
        _resetting.discard(world_id)


def mods_busy() -> bool:
    # Imported here: services/mods.py imports services/worlds.py
    from vintagestory_api.services.mod_updates import mod_update_running
    from vintagestory_api.services.mods import mod_operation_running

    return mod_operation_running() or mod_update_running()


async def activate(world_id: str) -> None:
    """Make `world_id` the active world; the game stays stopped (ADR-3).

    Activating the active world changes nothing.

    Raises:
        WorldsInvalidError, WorldNotFoundError, WorldSwitchBlockedError,
        WorldPathsSharedError, WorldsWriteError.
    """
    registry = require_registry()
    entry = registry.get(world_id)
    if entry is None:
        raise WorldNotFoundError(world_id)
    if world_id == registry.active:
        return
    if entry.state != "ready":
        raise WorldSwitchBlockedError("world_not_ready")
    if reset_running(world_id):
        raise WorldSwitchBlockedError("world_resetting")

    server = get_server_service()
    settings = server.settings
    async with server.world_switch():
        # Inside the lock and before any await, so nothing starts in between. The registry
        # is read again: a switch queued behind another may find the world already active
        registry = require_registry()
        entry = registry.get(world_id)
        if entry is None:
            raise WorldNotFoundError(world_id)
        if world_id == registry.active:
            return
        if entry.state != "ready":
            raise WorldSwitchBlockedError("world_not_ready")
        if reset_running(world_id):
            raise WorldSwitchBlockedError("world_resetting")
        if mods_busy():
            raise WorldSwitchBlockedError("mod_operation")
        if any(w.state == "creating" for w in registry.worlds):
            raise WorldSwitchBlockedError("world_creating")
        shared = find_shared_path(settings, registry, world_id)
        if shared is not None:
            raise WorldPathsSharedError(*shared)
        previous = active_world(settings)
        save_registry(registry.model_copy(update={"active": world_id}))
        try:
            await reset_world_services()
        except Exception as e:
            # The services build again on next use from the active world
            logger.error("world_switch_reset_failed", error_type=type(e).__name__, error=str(e))
        world = active_world(settings)
        await server.console_buffer.append(f'Switched to world "{world.name}"')
        logger.info("world_switched", previous=previous.id, world=world.id)
    measure_in_background(settings, previous.id)


_size_tasks: set[asyncio.Task[None]] = set()


def folder_size(folders: list[Path]) -> int:
    """The bytes of every regular file in or under `folders`; links are not followed."""
    total = 0
    for folder in folders:
        if folder.is_file() and not folder.is_symlink():
            try:
                total += folder.stat().st_size
            except OSError:
                # Gone since it was listed (a mod removed meanwhile): nothing to copy
                pass
            continue
        for root, _dirs, files in os.walk(folder):
            for name in files:
                try:
                    info = os.lstat(os.path.join(root, name))
                except OSError:
                    continue
                if not os.path.islink(os.path.join(root, name)):
                    total += info.st_size
    return total


def measure_in_background(
    settings: Settings, world_id: str, *, now: Callable[[], datetime] = _utc_now
) -> None:
    """Measure a world that stopped being active and store its size (ADR-6 decision 2)."""

    async def measure() -> None:
        world = world_for(settings, world_id)
        try:
            size = await asyncio.to_thread(folder_size, [world.data_dir, world.state_dir])
        except Exception as e:
            logger.warning("world_size_failed", world=world_id, error_type=type(e).__name__)
            return
        registry = current_registry()
        if registry is None or registry.get(world_id) is None:
            return
        worlds = [
            w.model_copy(update={"size_bytes": size, "size_at": now()}) if w.id == world_id else w
            for w in registry.worlds
        ]
        try:
            save_registry(registry.model_copy(update={"worlds": worlds}))
        except WorldsWriteError:
            return
        logger.info("world_size_measured", world=world_id, size_bytes=size)

    task = asyncio.create_task(measure())
    _size_tasks.add(task)
    task.add_done_callback(_size_tasks.discard)


async def wait_for_size_measurements() -> None:
    """Wait for the sizes being measured on this event loop; for tests.

    Only unfinished tasks of the running loop count: a task whose loop has closed (another
    test's) may never run its done callback, so it would stay in the set.
    """
    loop = asyncio.get_running_loop()
    while pending := [t for t in _size_tasks if not t.done() and t.get_loop() is loop]:
        await asyncio.gather(*pending, return_exceptions=True)
    _size_tasks.difference_update({t for t in _size_tasks if t.done()})
