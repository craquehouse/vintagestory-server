"""Creating and deleting worlds (Epic 31 ADR-4, ADR-5 decisions 4 and 5).

Story 31.3: The API Creates and Deletes Worlds (FR404 to FR408, FR410, FR414)

This module holds the pieces of a new world that need no I/O beyond reading configs: its
id, its `serverconfig.json` and the rewriting of the paths in it, so that no world names
another world's folder (ADR-4 decision 6). The work of copying and deleting comes after.
"""

from __future__ import annotations

import asyncio
import dataclasses
import errno
import json
import os
import re
import shutil
import unicodedata
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Literal, cast

import structlog

from vintagestory_api.config import Settings
from vintagestory_api.models.modpack_import import ModpackMissingDependency
from vintagestory_api.services.config_init_service import ConfigInitService
from vintagestory_api.services.config_parse import ConfigParseError, parse_config_text
from vintagestory_api.services.durable_files import write_atomically
from vintagestory_api.services.mod_state import ModStateManager
from vintagestory_api.services.stratum_install import STRATUM_WORLD_FILES
from vintagestory_api.services.world_generation import WorldGeneration, apply_world_generation
from vintagestory_api.services.world_registry import (
    DELETING_PREFIX,
    INCOMING_PREFIX,
    MAIN_WORLD_ID,
    WorldEntry,
    WorldSource,
    WorldsRegistry,
    WorldState,
    check_name,
)
from vintagestory_api.services.world_service import (
    SERVERCONFIG_FILENAME,
    WorldBusyError,
    WorldFolders,
    WorldNameTakenError,
    WorldNotFoundError,
    WorldsInvalidError,
    WorldsWriteError,
    config_paths,
    find_shared_path,
    folder_size,
    measure_in_background,
    mods_busy,
    require_registry,
    reset_running,
    resolve_path,
    save_registry,
    shared_path_in,
)
from vintagestory_api.services.worlds import (
    WORLDS_DIRNAME,
    active_world,
    current_registry,
    world_for,
)

if TYPE_CHECKING:
    from vintagestory_api.services.server import ServerService

logger = structlog.get_logger()

ID_MAX = 32
WHITELIST_ON = 2
"""`WhitelistMode` 2 is "on" (`game_config.WHITELIST_MODE_CHOICES`): every new world has
the whitelist on (maintainer, 2026-12-17; ADR-4 decision 5)."""

Kind = Literal["blank", "mods", "copy", "modpack"]


class WorldSaveOutsideError(Exception):
    """A world's save is outside its folder, so it cannot be copied (or reset) safely."""

    def __init__(self, message: str | None = None) -> None:
        super().__init__(
            message
            or "The source world's save (WorldConfig.SaveFileLocation) is outside its folder, "
            "so it cannot be copied; use a world whose save is in its own folder"
        )


def new_world_id(name: str, registry: WorldsRegistry, settings: Settings) -> str:
    """An id made from `name` (ADR-1 decision 2): unique, never used, no folder on disk.

    Lower case, accents dropped, every run of other characters a `-`, at most 32
    characters, `world` when nothing is left; `-2`, `-3`... when it is taken. Taken means
    a listed id, a retired id, `main`, or a folder of that name for game data or manager
    state (a world made by hand).
    """
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    base = re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")[:ID_MAX].strip("-")
    base = base or "world"
    taken = {w.id for w in registry.worlds} | set(registry.retired_ids) | {MAIN_WORLD_ID}

    def free(candidate: str) -> bool:
        # A leftover of an earlier creation or delete of that id counts too: recovery at
        # start must never mistake a live world for one being deleted (review H1)
        names = (candidate, f"{INCOMING_PREFIX}{candidate}", f"{DELETING_PREFIX}{candidate}")
        parents = (settings.data_dir / WORLDS_DIRNAME, settings.vsmanager_dir / WORLDS_DIRNAME)
        return candidate not in taken and not any(
            os.path.lexists(parent / name) for parent in parents for name in names
        )

    if free(base):
        return base
    number = 2
    while True:
        suffix = f"-{number}"
        candidate = base[: ID_MAX - len(suffix)].rstrip("-") + suffix
        if free(candidate):
            return candidate
        number += 1


def read_config(path: Path) -> dict[str, object] | None:
    """A `serverconfig.json`, parsed leniently; None when missing or not an object."""
    try:
        config = parse_config_text(path.read_text(encoding="utf-8-sig"))
    except OSError, UnicodeDecodeError, ConfigParseError:
        return None
    return cast(dict[str, object], config) if isinstance(config, dict) else None


def _world_config(config: dict[str, object]) -> dict[str, object]:
    """`WorldConfig`, made an object if it is missing or something else."""
    world_config = config.get("WorldConfig")
    if not isinstance(world_config, dict):
        world_config = {}
        config["WorldConfig"] = world_config
    return cast(dict[str, object], world_config)


def _marked_server_name(config: dict[str, object], name: str) -> str:
    """The `ServerName` players see, marked with the new world's name (ADR-4 decision 5)."""
    base = config.get("ServerName")
    base = base if isinstance(base, str) and base.strip() else "Vintage Story Server"
    return f"{base} - {name}"


def build_new_config(
    settings: Settings,
    registry: WorldsRegistry,
    world_id: str,
    name: str,
    seed: str | None,
    generation: WorldGeneration | None = None,
) -> dict[str, object]:
    """The `serverconfig.json` of a new `blank` or `mods` world (ADR-4 decisions 5 and 6).

    It starts from the primary world's file, or from the template with its `VS_CFG_*`
    overrides when the primary has none that parses, so the port, password and roles
    carry over. Then its own name, the seed or none, the default save, the whitelist on
    and a marked `ServerName`, the chosen play style and options (Epic 32 ADR-2), and the
    paths rewritten.
    """
    primary = world_for(settings, registry.primary)
    config = read_config(primary.data_dir / SERVERCONFIG_FILENAME)
    # The template names main's folder (/data/serverdata/Mods), so main is its source
    source_id = registry.primary if config is not None else MAIN_WORLD_ID
    if config is None:
        config = cast(dict[str, object], ConfigInitService(settings).build_config())
    world_config = _world_config(config)
    world_config["WorldName"] = name
    world_config["Seed"] = seed
    world_config["SaveFileLocation"] = None
    config["WhitelistMode"] = WHITELIST_ON
    config["ServerName"] = _marked_server_name(config, name)
    if generation is not None:
        apply_world_generation(config, generation)
    return rewrite_paths(config, settings, registry, source_id, world_id, kind="blank")


def build_copy_config(
    settings: Settings, registry: WorldsRegistry, source_id: str, world_id: str, name: str
) -> dict[str, object]:
    """The `serverconfig.json` of a full copy: the source's, with only `ServerName`,
    `WhitelistMode` and the paths changed (ADR-4 decision 5).

    Raises:
        WorldSaveOutsideError: The source's save is outside its own folder.
    """
    config = read_config(world_for(settings, source_id).data_dir / SERVERCONFIG_FILENAME)
    paths_from = source_id
    if config is None:
        # The template names main's folder (/data/serverdata/Mods), so main is its source
        config = cast(dict[str, object], ConfigInitService(settings).build_config())
        paths_from = MAIN_WORLD_ID
    config["WhitelistMode"] = WHITELIST_ON
    config["ServerName"] = _marked_server_name(config, name)
    return rewrite_paths(config, settings, registry, paths_from, world_id, kind="copy")


def rewrite_paths(
    config: dict[str, object],
    settings: Settings,
    registry: WorldsRegistry,
    source_id: str,
    world_id: str,
    *,
    kind: Kind,
) -> dict[str, object]:
    """Point the config's paths at the new world (ADR-4 decision 6).

    A `ModPaths` entry inside the source's folder becomes the same place in the new
    world, written absolute; one inside another world's folder is dropped; any other
    (the game's own `Mods`, a custom folder) is kept and shared. A `SaveFileLocation`
    inside the source becomes the same place in the new world, relative to the data
    directory as the game reads it.

    Raises:
        WorldSaveOutsideError: For a full copy whose save is not inside the source.
    """
    folders = WorldFolders(settings, registry)
    source_dir = world_for(settings, source_id).data_dir
    new_dir = world_for(settings, world_id).data_dir
    entries, save = config_paths(config)

    rewritten: list[str] = []
    for given in entries:
        place = folders.mod_path(given)
        owner = folders.owner(place)
        if owner is None:
            rewritten.append(given)
        elif owner == source_id:
            rewritten.append(str(new_dir / _relative_inside(place, source_dir)))
        # An entry inside any other world's folder is dropped
    if "ModPaths" in config:
        config["ModPaths"] = rewritten

    if save is not None:
        place = folders.save_path(save)
        if folders.owner(place) == source_id:
            moved = new_dir / _relative_inside(place, source_dir)
            _world_config(config)["SaveFileLocation"] = str(moved.relative_to(settings.data_dir))
        elif kind == "copy":
            raise WorldSaveOutsideError()
        else:
            _world_config(config)["SaveFileLocation"] = None
    return config


def _relative_inside(path: Path, folder: Path) -> Path:
    """`path` relative to `folder`, both with `..` and links resolved."""
    return resolve_path(path).relative_to(resolve_path(folder))


def check_new_config(
    config: dict[str, object], settings: Settings, registry: WorldsRegistry, world_id: str
) -> tuple[str, str] | None:
    """ADR-4 decision 6's re-check: the setting that still names another world, or None."""
    return shared_path_in(config, WorldFolders(settings, registry), world_id)


def write_config(path: Path, config: dict[str, object]) -> None:
    """Write a new world's `serverconfig.json` durably, as plain JSON.

    The game reads JSON5 and rewrites the file itself, so comments in the file it was
    made from are not carried over.
    """
    data = (json.dumps(config, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    write_atomically(path, data, event="world_config_directory_not_synced")


# --- Starting a world (Story 32.2, Epic 32 ADR-2 decision 6) ---


def prepare_start_config(
    settings: Settings, config_init: ConfigInitService
) -> tuple[str, str] | None:
    """Write the active world's missing `serverconfig.json`, then check its paths.

    `main`, or any world while no registry is loaded, gets the template with its
    `VS_CFG_*` overrides, as before. Another world (one made by hand) gets what
    `build_new_config` makes for a new world: the primary's config with its own name, no
    seed and its paths rewritten, so it never names main's folder.

    Returns:
        (setting, other world's id) when the config names another world's folder, else
        None; the caller refuses the start.
    """
    if config_init.needs_initialization():
        registry = current_registry()
        world = active_world(settings)
        if registry is None or world.id == MAIN_WORLD_ID:
            config_init.initialize_config()
        else:
            config = build_new_config(settings, registry, world.id, world.name, None)
            path = world.data_dir / SERVERCONFIG_FILENAME
            path.parent.mkdir(parents=True, exist_ok=True)
            write_config(path, config)
            logger.info("world_config_made_at_start", world=world.id, primary=registry.primary)
    return start_paths_shared(settings)


def start_paths_shared(settings: Settings) -> tuple[str, str] | None:
    """The setting of the active world's config that names another world's folder.

    The check activation makes (Epic 31 ADR-3 decision 6), made at every start too, since
    the file may have been changed by hand since. None without a registry (only main).
    """
    registry = current_registry()
    if registry is None:
        return None
    return find_shared_path(settings, registry, active_world(settings).id)


# --- Creating a world (ADR-4 decisions 1 to 4 and 7) ---

SPACE_MARGIN = 1024**3
"""Free space beyond the bytes to copy (ADR-4 decision 3): 1 GiB."""
PLAYERDATA_DIRNAME = "Playerdata"
PLAYER_FILES = ("playerswhitelisted.json", "playersbanned.json", "playerdata.json")
"""The whitelist, the bans and the roles (ADR-4 decision 7)."""
COPY_SKIPPED_DATA = frozenset({"Logs", "Cache", "Backups", "BackupSaves"} | STRATUM_WORLD_FILES)
"""Stratum's per-world files are not copied (Epic 33 ADR-3 decision 7): a copy gets
Stratum's defaults and its own stats `ServerId` on its first start, and its roles come from
the copied `serverconfig.json`."""
COPY_SKIPPED_STATE = frozenset({"config-history", "pending-config-edits.json"})
COPY_SKIPPED_PLAYER_RECORDS = ("history.json", "history.unreadable-*")
"""A copy has no player history (ADR-4 decision 8), nor damaged history kept beside it."""


class WorldSourceRunningError(Exception):
    """A full copy of the world the game runs (ADR-4 decision 2)."""

    def __init__(self) -> None:
        super().__init__("Stop the game server to make a full copy of the world it runs")


class WorldDiskSpaceError(Exception):
    """Too little free space for the new world (ADR-4 decision 3)."""

    def __init__(self, needed: int, free: int) -> None:
        super().__init__(
            f"The new world needs {needed // 1024**2} MiB with a 1 GiB margin; "
            f"{free // 1024**2} MiB is free"
        )
        self.needed = needed
        self.free = free


class WorldContentsError(Exception):
    """What a new world's contents could not be given: the creation fails with `code`, and
    `message` (naming the mod, for a modpack) is kept on its entry (Story 34.4)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class NewWorldContents:
    """What a `modpack` world gets beyond a blank one (Epic 34 ADR-4 decision 3).

    `install` is awaited by the background creation with the new world's `.incoming-<id>`
    data and state folders, once the blank world is put together there and before it is
    renamed into place, so anything it writes is removed with them when it (or anything
    after it) fails. It returns the dependencies to report on the world's entry, and
    raises `WorldContentsError` to fail the creation.
    """

    source_name: str
    """The modpack's name, recorded as the world's `source.name`."""
    install: Callable[[Path, Path], Awaitable[list[ModpackMissingDependency]]]


@dataclass(frozen=True)
class CreateRequest:
    """`POST /worlds`, checked by the route (ADR-4 decision 1)."""

    name: str
    start_from: Kind
    source: str | None = None
    seed: str | None = None
    copy_mod_config: bool = True
    copy_players_from: str | None = None
    generation: WorldGeneration | None = None
    """The checked play style and options (Epic 32 ADR-2; blank, mods and modpack)."""
    contents: NewWorldContents | None = None
    """The modpack's mods and settings (`modpack` only; Story 34.4)."""


@dataclass(frozen=True)
class _Copy:
    """One file or folder to copy, to `relative` inside the new world's data or state."""

    source: Path
    into: Literal["data", "state"]
    relative: Path
    ignore: tuple[str, ...] = ()


@dataclass(frozen=True)
class _Plan:
    world_id: str
    config: dict[str, object]
    copies: tuple[_Copy, ...]
    watched_source: str | None
    """The active world a `mods` copy reads while it may change (mod operations)."""
    contents: NewWorldContents | None = None


@dataclass
class _Creation:
    world_id: str
    sources: frozenset[str]
    task: asyncio.Task[None] | None = None


_creation: _Creation | None = None


def creation_running() -> bool:
    """Whether a world is being created (one at a time, ADR-4 decision 1)."""
    return _creation is not None


def creation_sources() -> frozenset[str]:
    """The worlds the running creation reads from, which cannot be deleted meanwhile."""
    return _creation.sources if _creation is not None else frozenset()


async def wait_for_creation() -> None:
    """Wait for the running creation to finish; for tests."""
    task = _creation.task if _creation is not None else None
    if task is not None and not task.done() and task.get_loop() is asyncio.get_running_loop():
        await asyncio.gather(task, return_exceptions=True)


def _settings() -> Settings:
    return _server().settings


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _plan(settings: Settings, registry: WorldsRegistry, request: CreateRequest) -> _Plan:
    """What to write and copy, decided before anything is (ADR-4 decisions 5 to 7).

    Raises:
        WorldSaveOutsideError: A full copy whose save is outside its source.
    """
    world_id = new_world_id(request.name, registry, settings)
    copies: list[_Copy] = []
    if request.start_from == "copy":
        assert request.source is not None and request.contents is None
        config = build_copy_config(settings, registry, request.source, world_id, request.name)
        source = world_for(settings, request.source)
        copies += [
            _Copy(entry, "data", Path(entry.name))
            for entry in _entries(source.data_dir)
            if entry.name not in COPY_SKIPPED_DATA and entry.name != SERVERCONFIG_FILENAME
        ]
        for entry in _entries(source.state_dir):
            if entry.name in COPY_SKIPPED_STATE:
                continue
            ignore = COPY_SKIPPED_PLAYER_RECORDS if entry.name == "players" else ()
            copies.append(_Copy(entry, "state", Path(entry.name), ignore))
        return _Plan(world_id, config, tuple(copies), None)

    config = build_new_config(
        settings, registry, world_id, request.name, request.seed, request.generation
    )
    if request.copy_players_from is not None:
        players = world_for(settings, request.copy_players_from).data_dir / PLAYERDATA_DIRNAME
        copies += [
            _Copy(players / name, "data", Path(PLAYERDATA_DIRNAME) / name)
            for name in PLAYER_FILES
            if (players / name).is_file()
        ]
    watched: str | None = None
    if request.start_from == "mods":
        assert request.source is not None
        source = world_for(settings, request.source)
        mods_dir = source.data_dir / "Mods"
        copies += [
            _Copy(entry, "data", Path("Mods") / entry.name)
            for entry in _entries(mods_dir)
            if entry.is_file() and ModStateManager.is_archive_name(entry.name)
        ]
        copies += [
            _Copy(source.state_dir / name, "state", Path(name))
            for name in ("mods.json", "mods")
            if (source.state_dir / name).exists()
        ]
        if request.copy_mod_config and (source.data_dir / "ModConfig").is_dir():
            copies.append(_Copy(source.data_dir / "ModConfig", "data", Path("ModConfig")))
        if request.source == registry.active:
            watched = request.source
    if request.start_from == "modpack":
        assert request.source is None and request.contents is not None
    return _Plan(world_id, config, tuple(copies), watched, request.contents)


def _entries(folder: Path) -> list[Path]:
    """The entries of `folder`, sorted; none when it does not exist."""
    try:
        return sorted(folder.iterdir())
    except FileNotFoundError:
        return []


def _bytes_to_copy(plan: _Plan) -> int:
    return folder_size([c.source for c in plan.copies])


def _check_sources(registry: WorldsRegistry, request: CreateRequest) -> None:
    """The worlds the creation reads from exist and are ready.

    Raises:
        WorldNotFoundError, WorldBusyError.
    """
    for world_id in _sources(request):
        entry = registry.get(world_id)
        if entry is None:
            raise WorldNotFoundError(world_id)
        if entry.state != "ready":
            raise WorldBusyError(f"World {world_id!r} is being created or failed")
        if reset_running(world_id):
            raise WorldBusyError(f"World {world_id!r} is being reset; try again when it is done")


def _sources(request: CreateRequest) -> frozenset[str]:
    """Every world a creation reads from: its source and the one players come from."""
    return frozenset(w for w in (request.source, request.copy_players_from) if w is not None)


def _refuse(settings: Settings, registry: WorldsRegistry, request: CreateRequest) -> None:
    """The refusals that can change while the request waits (ADR-4 decisions 1 and 2).

    Raises:
        WorldBusyError, WorldSourceRunningError.
    """
    from vintagestory_api.services.server import get_server_service

    if creation_running():
        raise WorldBusyError("A world is being created; try again when it is done")
    if request.source is None or request.source != registry.active:
        return
    server = get_server_service()
    if request.start_from == "copy" and (server.is_server_active or server.lifecycle_busy):
        raise WorldSourceRunningError()
    if mods_busy():
        raise WorldBusyError("A mod operation is running on the source world; try again later")


async def create_world(request: CreateRequest) -> str:
    """Add the world in state `creating` and start the work in the background.

    Returns:
        The new world's id.

    Raises:
        WorldsInvalidError, WorldNotFoundError, WorldNameInvalidError, WorldNameTakenError,
        WorldBusyError, WorldSourceRunningError, WorldSaveOutsideError, WorldDiskSpaceError,
        WorldsWriteError.
    """
    global _creation
    settings = _settings()
    registry = require_registry()
    name = check_name(request.name)
    if any(w.name.casefold() == name.casefold() for w in registry.worlds):
        raise WorldNameTakenError(name)
    _check_sources(registry, request)
    request = dataclasses.replace(request, name=name)
    _refuse(settings, registry, request)
    plan = _plan(settings, registry, request)
    needed = await asyncio.to_thread(_bytes_to_copy, plan) + SPACE_MARGIN
    free = shutil.disk_usage(settings.data_dir).free

    # Checked again: anything may have started, switched or been deleted while the size was
    # measured. The plan depends on the active world (what to watch) and the primary (the
    # config), so a change of either refuses rather than going on with a stale plan
    planned_with = (registry.active, registry.primary)
    registry = require_registry()
    if (registry.active, registry.primary) != planned_with:
        raise WorldBusyError("The active or primary world changed meanwhile; try again")
    _check_sources(registry, request)
    _refuse(settings, registry, request)
    if any(w.name.casefold() == name.casefold() for w in registry.worlds):
        raise WorldNameTakenError(name)
    if plan.world_id != new_world_id(name, registry, settings):
        raise WorldBusyError("The worlds changed meanwhile; try again")
    if free < needed:
        raise WorldDiskSpaceError(needed, free)

    entry = WorldEntry(
        id=plan.world_id,
        name=name,
        state="creating",
        error=None,
        created_at=_utc_now(),
        source=WorldSource(
            start_from=request.start_from,
            world_id=request.source,
            name=request.contents.source_name if request.contents is not None else None,
        ),
        size_bytes=None,
        size_at=None,
    )
    save_registry(registry.model_copy(update={"worlds": [*registry.worlds, entry]}))
    server = _server()
    full_copy_of_active = request.start_from == "copy" and request.source == registry.active
    server.world_copy_running = full_copy_of_active
    _creation = _Creation(plan.world_id, _sources(request))
    _creation.task = asyncio.create_task(_run(settings, plan, full_copy_of_active))
    logger.info(
        "world_create_started",
        world=plan.world_id,
        start_from=request.start_from,
        source=request.source,
        bytes=needed - SPACE_MARGIN,
    )
    return plan.world_id


def _server() -> ServerService:
    from vintagestory_api.services.server import get_server_service

    return get_server_service()


class _CreationFailed(Exception):
    def __init__(self, code: str, message: str | None = None) -> None:
        super().__init__(code)
        self.code = code
        self.message = message


def _mods_fingerprint(
    settings: Settings, world_id: str
) -> tuple[bytes, list[tuple[str, int, int]]]:
    """`mods.json` and the mods folder's archives, to notice a change during a copy."""
    world = world_for(settings, world_id)
    try:
        state = (world.state_dir / "mods.json").read_bytes()
    except FileNotFoundError:
        state = b""
    files: list[tuple[str, int, int]] = []
    for entry in _entries(world.data_dir / "Mods"):
        if entry.is_file():
            info = entry.stat()
            files.append((entry.name, info.st_size, info.st_mtime_ns))
    return state, files


def _incoming(settings: Settings, world_id: str) -> tuple[Path, Path]:
    return (
        settings.data_dir / WORLDS_DIRNAME / f"{INCOMING_PREFIX}{world_id}",
        settings.vsmanager_dir / WORLDS_DIRNAME / f"{INCOMING_PREFIX}{world_id}",
    )


def _copy_all(settings: Settings, plan: _Plan) -> None:
    """Put the world together in its `.incoming-<id>` folders; links are copied as links."""
    data_in, state_in = _incoming(settings, plan.world_id)
    data_in.mkdir(parents=True)
    state_in.mkdir(parents=True)
    for item in plan.copies:
        target = (data_in if item.into == "data" else state_in) / item.relative
        target.parent.mkdir(parents=True, exist_ok=True)
        if item.source.is_dir() and not item.source.is_symlink():
            ignore = shutil.ignore_patterns(*item.ignore) if item.ignore else None
            shutil.copytree(item.source, target, symlinks=True, ignore=ignore)
        else:
            shutil.copy2(item.source, target, follow_symlinks=False)
    write_config(data_in / SERVERCONFIG_FILENAME, plan.config)


def _discard_incoming(settings: Settings, world_id: str) -> None:
    for folder in _incoming(settings, world_id):
        shutil.rmtree(folder, ignore_errors=True)


async def _run(settings: Settings, plan: _Plan, full_copy_of_active: bool) -> None:
    """The work: copy, check, rename into place, mark ready; or clean up and mark failed."""
    global _creation
    try:
        before = _mods_fingerprint(settings, plan.watched_source) if plan.watched_source else None
        try:
            await asyncio.to_thread(_copy_all, settings, plan)
        except OSError as e:
            code = "no_space" if e.errno == errno.ENOSPC else "copy_failed"
            raise _CreationFailed(code) from e
        if plan.watched_source is not None and (
            mods_busy() or _mods_fingerprint(settings, plan.watched_source) != before
        ):
            raise _CreationFailed("source_changed")
        report: list[ModpackMissingDependency] | None = None
        if plan.contents is not None:
            data_in, state_in = _incoming(settings, plan.world_id)
            try:
                report = await plan.contents.install(data_in, state_in)
            except WorldContentsError as e:
                raise _CreationFailed(e.code, e.message) from e
        if check_new_config(plan.config, settings, require_registry(), plan.world_id):
            raise _CreationFailed("paths_shared")
        data_in, state_in = _incoming(settings, plan.world_id)
        final = world_for(settings, plan.world_id)
        try:
            data_in.rename(final.data_dir)
            try:
                state_in.rename(final.state_dir)
            except OSError:
                final.data_dir.rename(data_in)
                raise
        except OSError as e:
            raise _CreationFailed("copy_failed") from e
        _set_state(plan.world_id, "ready", None, missing_dependencies=report)
        logger.info("world_created", world=plan.world_id)
        measure_in_background(settings, plan.world_id)
    except Exception as e:
        code = e.code if isinstance(e, _CreationFailed) else "copy_failed"
        message = e.message if isinstance(e, _CreationFailed) else None
        cause = e.__cause__ if isinstance(e, _CreationFailed) and e.__cause__ else e
        logger.error(
            "world_create_failed",
            world=plan.world_id,
            code=code,
            error_type=type(cause).__name__,
            error=message,
        )
        await asyncio.to_thread(_discard_incoming, settings, plan.world_id)
        _set_state(plan.world_id, "failed", code, message=message)
    finally:
        if full_copy_of_active:
            _server().world_copy_running = False
        _creation = None


def _set_state(
    world_id: str,
    state: WorldState,
    error: str | None,
    *,
    message: str | None = None,
    missing_dependencies: list[ModpackMissingDependency] | None = None,
) -> None:
    """Mark the new world `ready` or `failed`, with what failed (`message`) or the
    dependencies its modpack's mods lack; a write that fails is logged."""
    try:
        registry = require_registry()
    except WorldsInvalidError:
        return
    update: dict[str, object] = {
        "state": state,
        "error": error,
        "error_message": message,
        "missing_dependencies": missing_dependencies,
    }
    worlds = [w.model_copy(update=update) if w.id == world_id else w for w in registry.worlds]
    try:
        save_registry(registry.model_copy(update={"worlds": worlds}))
    except WorldsWriteError:
        logger.error("world_create_state_not_saved", world=world_id, state=state)


# --- Deleting a world (ADR-5 decisions 4 and 5) ---


class WorldProtectedError(Exception):
    """The primary, the active world, or one being created or copied from (ADR-5 dec. 4)."""


class WorldConfirmMismatchError(Exception):
    """`confirm` is not the world's id (ADR-5 decision 4)."""

    def __init__(self, action: str = "delete") -> None:
        super().__init__(f"To {action} a world, send its id as confirm")


_deletion_tasks: set[asyncio.Task[None]] = set()


def _deleting(settings: Settings, world_id: str) -> tuple[Path, Path]:
    return (
        settings.data_dir / WORLDS_DIRNAME / f"{DELETING_PREFIX}{world_id}",
        settings.vsmanager_dir / WORLDS_DIRNAME / f"{DELETING_PREFIX}{world_id}",
    )


def delete_world(world_id: str, confirm: str | None) -> None:
    """Remove a world from the list and its folders from the disk (ADR-5 decisions 4, 5).

    The folders are renamed to `.deleting-<id>` first, then the entry leaves the registry,
    then the folders are removed in the background. A crash between the two is finished
    at the next start (`recover_worlds`). Deleting `main` retires its id.

    Raises:
        WorldsInvalidError, WorldNotFoundError, WorldProtectedError,
        WorldConfirmMismatchError, WorldBusyError, WorldsWriteError.
    """
    settings = _settings()
    registry = require_registry()
    entry = registry.get(world_id)
    if entry is None:
        raise WorldNotFoundError(world_id)
    if world_id == registry.primary:
        raise WorldProtectedError("The primary world cannot be deleted; make another primary")
    if world_id == registry.active:
        raise WorldProtectedError("The active world cannot be deleted; switch to another")
    if entry.state == "creating":
        raise WorldProtectedError("A world that is being created cannot be deleted")
    if world_id in creation_sources():
        raise WorldProtectedError("A world that a new world is copied from cannot be deleted")
    if reset_running(world_id):
        raise WorldBusyError("This world is being reset; try again when it is done")
    if confirm != world_id:
        raise WorldConfirmMismatchError()

    world = world_for(settings, world_id)
    moves = list(zip((world.data_dir, world.state_dir), _deleting(settings, world_id), strict=True))
    if any(os.path.lexists(target) for _, target in moves):
        raise WorldBusyError("This world's last delete is still being cleaned up; try again soon")
    moved: list[tuple[Path, Path]] = []
    try:
        for folder, target in moves:
            if folder.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                folder.rename(target)
                moved.append((folder, target))
    except OSError as e:
        _put_back(moved)
        logger.error("world_delete_failed", world=world_id, error_type=type(e).__name__)
        raise WorldsWriteError() from None

    retired = (
        [*registry.retired_ids, world_id] if world_id == MAIN_WORLD_ID else registry.retired_ids
    )
    worlds = [w for w in registry.worlds if w.id != world_id]
    try:
        save_registry(registry.model_copy(update={"worlds": worlds, "retired_ids": retired}))
    except WorldsWriteError:
        _put_back(moved)
        raise
    logger.info("world_deleted", world=world_id)

    task = asyncio.create_task(
        asyncio.to_thread(_remove_deleting, settings, world_id), name=f"delete-{world_id}"
    )
    _deletion_tasks.add(task)
    task.add_done_callback(_deletion_tasks.discard)


def _put_back(moved: list[tuple[Path, Path]]) -> None:
    for folder, target in reversed(moved):
        try:
            target.rename(folder)
        except OSError as e:
            logger.error("world_delete_undo_failed", error_type=type(e).__name__)


def _remove_deleting(settings: Settings, world_id: str) -> None:
    for folder in _deleting(settings, world_id):
        shutil.rmtree(folder, ignore_errors=True)
    logger.info("world_delete_finished", world=world_id)


async def wait_for_deletions() -> None:
    """Wait for the deleted worlds' folders to be removed on this event loop; for tests."""
    loop = asyncio.get_running_loop()
    while pending := [t for t in _deletion_tasks if not t.done() and t.get_loop() is loop]:
        await asyncio.gather(*pending, return_exceptions=True)
    _deletion_tasks.difference_update({t for t in _deletion_tasks if t.done()})
