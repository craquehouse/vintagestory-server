"""Worlds: where each world's game data and manager state live (Epic 31 ADR-1, ADR-2).

Story 31.1: every per-world path comes from the active world, so the manager can switch
worlds without any service writing into the wrong one.

A world is a game data folder (the game's `--dataPath`) and the manager's state for it
(`mods.json`, config history, player history and so on). Global state (API settings,
player notes, the download cache, the game install) stays in `Settings`.

Only the active world's **id** is kept here. Its paths are worked out from the `Settings`
passed in each time, because `Settings` is built in several places and tests give
`ServerService` their own, with a temporary data directory.

Until Story 31.2 adds the registry, the active world is `main` unless a test sets another,
and main's manager state is still `Settings.state_dir`.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

from vintagestory_api.config import Settings

MAIN_WORLD_ID = "main"
"""The world from before worlds existed; its game data is `/data/serverdata` (ADR-1)."""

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
    """The world `world_id` with its folders under `settings` (ADR-1 decision 3)."""
    if world_id == MAIN_WORLD_ID:
        # Main's manager state moves to vsmanager/worlds/main in Story 31.2
        return World(
            id=MAIN_WORLD_ID,
            name=MAIN_WORLD_ID,
            data_dir=settings.data_dir / "serverdata",
            state_dir=settings.state_dir,
        )
    return World(
        id=world_id,
        name=world_id,
        data_dir=settings.data_dir / WORLDS_DIRNAME / world_id,
        state_dir=settings.vsmanager_dir / WORLDS_DIRNAME / world_id,
    )


_active_world_id: str = MAIN_WORLD_ID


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
