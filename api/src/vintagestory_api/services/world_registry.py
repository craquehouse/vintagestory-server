"""The worlds registry, `state_dir/worlds.json` (Epic 31 ADR-1).

Story 31.2: The API Keeps a List of Worlds and Switches Between Them (FR400)

The file lists the worlds, which one is active and which is primary. It is written
durably and never overwritten when it cannot be read or comes from a newer version of
the manager (ADR-1 decision 6): the caller then runs `main` and refuses world changes.

This module also moves main's per-world state, once, from `state_dir` into
`vsmanager/worlds/main` (ADR-1 decision 5). Only the items in `MAIN_STATE_ITEMS` move;
anything else in `state_dir`, such as `players/history.unreadable-*.json` (Story 30.1
keeps a damaged history beside it) or temporary files, stays where it is.

It reads and writes files only; the registry in use is kept by `services/worlds.py`.
"""

from __future__ import annotations

import os
import re
import shutil
import unicodedata
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Literal

import structlog
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

from vintagestory_api.models.modpack_import import ModpackMissingDependency
from vintagestory_api.services.durable_files import write_atomically

logger = structlog.get_logger()

REGISTRY_FILENAME = "worlds.json"
REGISTRY_VERSION = 1
MAIN_WORLD_ID = "main"
MAIN_WORLD_NAME = "Main"
"""Main's name when the game's `WorldConfig.WorldName` gives none it can use."""

WORLD_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,31}")
"""A world id (ADR-1 decision 2), matched whole with `fullmatch`; it names folders, so
nothing else is allowed (not even a trailing newline, which `$` would let through)."""

NAME_MAX = 64

MAIN_STATE_ITEMS: tuple[str, ...] = (
    "mods.json",
    "mods",
    "mod-updates.json",
    "config-history",
    "pending-config-edits.json",
    "entity_spawning.json",
    "players/history.json",
)
"""Main's per-world state, relative to `state_dir` (ADR-1 decision 4). `api-settings.json`
and `players/notes.json` are shared by every world and stay."""

INCOMING_PREFIX = ".incoming-"
"""Where a world is put together before it is renamed into place (ADR-4 decision 4)."""
DELETING_PREFIX = ".deleting-"
"""A deleted world's folders, renamed before they are removed (ADR-5 decision 5)."""

WorldState = Literal["creating", "ready", "failed"]
StartFrom = Literal["existing", "blank", "mods", "copy", "modpack"]


def _none(value: object) -> bool:
    return value is None


class WorldSource(BaseModel):
    """What a world was made from (ADR-6 decision 2)."""

    model_config = ConfigDict(extra="forbid")

    start_from: StartFrom
    world_id: str | None
    name: str | None = Field(default=None, exclude_if=_none)
    """The modpack's name, for `modpack` (Epic 34 ADR-4 decision 4); None otherwise. Left
    out of the file while None, so the entries of other kinds are written as before."""


class WorldEntry(BaseModel):
    """One world in the registry."""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    state: WorldState
    error: str | None
    created_at: AwareDatetime
    source: WorldSource
    size_bytes: int | None
    size_at: AwareDatetime | None
    reset_at: AwareDatetime | None = Field(default=None, exclude_if=_none)
    """When the world was last reset (Epic 32 ADR-3 decision 6). Left out of the file while
    None, so a registry with no reset stays readable by a manager from before Story 32.3."""
    error_message: str | None = Field(default=None, exclude_if=_none)
    """What failed, in a sentence, beside `error`'s code: the mod a creation from a modpack
    could not download or install (Story 34.4). Left out of the file while None."""
    missing_dependencies: list[ModpackMissingDependency] | None = Field(
        default=None, exclude_if=_none
    )
    """For a world made from a modpack, what its installed mods declare as dependencies
    and the world does not have enabled, as a modpack import reports it (Epic 34 ADR-3
    decision 9; Story 34.4): information only. Left out of the file while None."""


class WorldsRegistry(BaseModel):
    """The content of `worlds.json`."""

    model_config = ConfigDict(extra="forbid")

    version: int
    active: str
    primary: str
    main_state_moved_at: AwareDatetime | None
    retired_ids: list[str]
    """Ids of deleted worlds, never used again (ADR-5 decision 4; Story 31.3 adds them)."""
    worlds: list[WorldEntry]

    def get(self, world_id: str) -> WorldEntry | None:
        """The world `world_id`, or None."""
        return next((w for w in self.worlds if w.id == world_id), None)


class RegistryInvalidError(Exception):
    """`worlds.json` cannot be used; it must be left as it is."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


class WorldNameInvalidError(ValueError):
    """A world name breaks the rules of ADR-1 decision 2."""


def check_name(name: str) -> str:
    """The name to keep: stripped, 1 to 64 characters, no control characters.

    Raises:
        WorldNameInvalidError: The name breaks a rule.
    """
    name = name.strip()
    # Cc control characters; Cs half of a surrogate pair, which cannot be stored as UTF-8
    if not 1 <= len(name) <= NAME_MAX or any(unicodedata.category(c) in ("Cc", "Cs") for c in name):
        raise WorldNameInvalidError(
            f"A world name has 1 to {NAME_MAX} characters and no control characters"
        )
    return name


def new_registry(now: datetime, main_name: str = MAIN_WORLD_NAME) -> WorldsRegistry:
    """The registry of a manager that had no worlds yet: `main`, active and primary.

    Args:
        now: When the registry is made; main's `created_at`.
        main_name: Main's display name, a name `check_name` accepts.
    """
    return WorldsRegistry(
        version=REGISTRY_VERSION,
        active=MAIN_WORLD_ID,
        primary=MAIN_WORLD_ID,
        main_state_moved_at=None,
        retired_ids=[],
        worlds=[
            WorldEntry(
                id=MAIN_WORLD_ID,
                name=main_name,
                state="ready",
                error=None,
                created_at=now,
                source=WorldSource(start_from="existing", world_id=None),
                size_bytes=None,
                size_at=None,
            )
        ],
    )


def check_registry(registry: WorldsRegistry) -> None:
    """Check the rules a registry keeps (ADR-1 decisions 1 and 2).

    Raises:
        RegistryInvalidError: A rule is broken; the reason says which.
    """
    if registry.version > REGISTRY_VERSION:
        raise RegistryInvalidError(f"newer version {registry.version}")
    if registry.version != REGISTRY_VERSION:
        raise RegistryInvalidError(f"unknown version {registry.version}")
    ids = [w.id for w in registry.worlds]
    if not ids:
        raise RegistryInvalidError("no worlds")
    if len(set(ids)) != len(ids):
        raise RegistryInvalidError("duplicate world id")
    if any(not WORLD_ID.fullmatch(world_id) for world_id in ids):
        raise RegistryInvalidError("bad world id")
    names = [w.name for w in registry.worlds]
    try:
        if any(check_name(name) != name for name in names):
            raise RegistryInvalidError("bad world name")
    except WorldNameInvalidError:
        raise RegistryInvalidError("bad world name") from None
    if len({name.casefold() for name in names}) != len(names):
        raise RegistryInvalidError("duplicate world name")
    active = registry.get(registry.active)
    if active is None:
        raise RegistryInvalidError("active world not listed")
    if active.state != "ready":
        raise RegistryInvalidError("active world not ready")
    if registry.get(registry.primary) is None:
        raise RegistryInvalidError("primary world not listed")
    if any(w.source.start_from == "existing" and w.id != MAIN_WORLD_ID for w in registry.worlds):
        raise RegistryInvalidError("only main is an existing world")
    if any(world_id in registry.retired_ids for world_id in ids):
        raise RegistryInvalidError("retired id in use")


def read_registry(path: Path) -> WorldsRegistry | None:
    """Read `worlds.json`; None when there is none.

    Raises:
        RegistryInvalidError: It cannot be read, does not parse, breaks a rule or comes
            from a newer version. No file content is logged or put in the reason.
    """
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        return None
    except OSError as e:
        raise RegistryInvalidError(f"unreadable ({type(e).__name__})") from None
    try:
        registry = WorldsRegistry.model_validate_json(data)
    except ValidationError as e:
        # A newer version may have other fields: say so rather than "does not parse"
        version = _version_of(data)
        if version is not None and version > REGISTRY_VERSION:
            raise RegistryInvalidError(f"newer version {version}") from None
        # The errors repeat the file's text, so only their count goes in the reason
        raise RegistryInvalidError(f"does not parse ({e.error_count()} errors)") from None
    check_registry(registry)
    return registry


def _version_of(data: bytes) -> int | None:
    """The `version` of a registry that did not validate, if it has an integer one."""

    class _Versioned(BaseModel):
        version: int

    try:
        return _Versioned.model_validate_json(data).version
    except ValidationError:
        return None


def write_registry(path: Path, registry: WorldsRegistry) -> None:
    """Replace `worlds.json` durably.

    Raises:
        RegistryInvalidError: The registry breaks a rule; nothing is written.
        OSError: It could not be written; the old file is unchanged.
    """
    check_registry(registry)
    path.parent.mkdir(parents=True, exist_ok=True)
    data = registry.model_dump_json(indent=2).encode("utf-8")
    write_atomically(path, data, event="worlds_registry_directory_not_synced")


def move_main_state(state_dir: Path, main_state_dir: Path) -> bool:
    """Move main's per-world state from `state_dir` to `main_state_dir`, by renames.

    Each item moves only when its destination does not exist. A missing item is skipped.
    When both exist, neither is touched and an error is logged. Interrupted at any point,
    a second run finishes the move (ADR-1 decision 5).

    Returns:
        True when nothing is left to move, so the move can be recorded as done.
    """
    done = True
    for item in MAIN_STATE_ITEMS:
        source = state_dir / item
        destination = main_state_dir / item
        if not os.path.lexists(source):
            continue
        if os.path.lexists(destination):
            logger.error("worlds_state_move_conflict", item=item)
            done = False
            continue
        try:
            destination.parent.mkdir(parents=True, exist_ok=True)
            source.rename(destination)
        except OSError as e:
            logger.error(
                "worlds_state_move_failed", item=item, error_type=type(e).__name__, errno=e.errno
            )
            done = False
            continue
        logger.info("worlds_state_moved", item=item)
    return done


def recover_leftovers(
    registry: WorldsRegistry,
    folders: tuple[Path, ...],
    live_folders: Callable[[str], tuple[Path, ...]],
) -> tuple[WorldsRegistry, list[tuple[str, Path]]]:
    """Finish what a stopped manager left half done (ADR-4 decision 4, ADR-5 decision 5).

    In each of `folders` (the parents of the worlds' game data and manager state), every
    `.incoming-*` folder is removed now: nothing refers to it. A `.deleting-<id>` folder
    means `<id>` was being deleted: its entry leaves the registry if it is still listed
    and its live folders (`live_folders(id)`) are gone, a stop between the rename and the
    registry write. A listed world whose live folders exist is a newer world of that id,
    and stays. A world still `creating` becomes `failed` with `interrupted`. Nothing
    else in those folders is touched: a world made by hand is never removed.

    Returns:
        The registry to use, and the `.deleting-*` folders to remove. The caller writes
        the registry first and removes the folders after (review M4), so a failed write
        never leaves an entry whose folders are already gone.
    """
    deleting: list[tuple[str, Path]] = []
    for parent in folders:
        try:
            entries = sorted(parent.iterdir())
        except FileNotFoundError:
            continue
        for entry in entries:
            if not entry.is_dir() or entry.is_symlink():
                continue
            if entry.name.startswith(INCOMING_PREFIX):
                shutil.rmtree(entry, ignore_errors=True)
                logger.info("world_incoming_removed", world=entry.name[len(INCOMING_PREFIX) :])
            elif entry.name.startswith(DELETING_PREFIX):
                deleting.append((entry.name[len(DELETING_PREFIX) :], entry))

    deleted = {world_id for world_id, _ in deleting}
    protected = {registry.active, registry.primary}
    worlds: list[WorldEntry] = []
    for world in registry.worlds:
        live = any(os.path.lexists(folder) for folder in live_folders(world.id))
        if world.id in deleted and world.id not in protected and not live:
            logger.info("world_delete_finished", world=world.id)
            continue
        if world.state == "creating":
            logger.warning("world_create_interrupted", world=world.id)
            world = world.model_copy(update={"state": "failed", "error": "interrupted"})
        worlds.append(world)
    retired = registry.retired_ids
    if MAIN_WORLD_ID in deleted and all(w.id != MAIN_WORLD_ID for w in worlds):
        retired = sorted({*retired, MAIN_WORLD_ID})
    updated = registry.model_copy(update={"worlds": worlds, "retired_ids": retired})
    return updated, deleting


def remove_deleting(deleting: list[tuple[str, Path]]) -> None:
    """Remove `.deleting-*` folders that `recover_leftovers` found."""
    for world_id, folder in deleting:
        shutil.rmtree(folder, ignore_errors=True)
        logger.info("world_deleting_removed", world=world_id)
