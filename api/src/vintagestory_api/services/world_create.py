"""Creating and deleting worlds (Epic 31 ADR-4, ADR-5 decisions 4 and 5).

Story 31.3: The API Creates and Deletes Worlds (FR404 to FR408, FR410, FR414)

This module holds the pieces of a new world that need no I/O beyond reading configs: its
id, its `serverconfig.json` and the rewriting of the paths in it, so that no world names
another world's folder (ADR-4 decision 6). The work of copying and deleting comes after.
"""

from __future__ import annotations

import json
import re
import unicodedata
from pathlib import Path
from typing import Literal, cast

from vintagestory_api.config import Settings
from vintagestory_api.services.config_init_service import ConfigInitService
from vintagestory_api.services.config_parse import ConfigParseError, parse_config_text
from vintagestory_api.services.durable_files import write_atomically
from vintagestory_api.services.world_registry import MAIN_WORLD_ID, WorldsRegistry
from vintagestory_api.services.world_service import (
    SERVERCONFIG_FILENAME,
    WorldFolders,
    config_paths,
    resolve_path,
    shared_path_in,
)
from vintagestory_api.services.worlds import WORLDS_DIRNAME, world_for

ID_MAX = 32
WHITELIST_ON = 2
"""`WhitelistMode` 2 is "on" (`game_config.WHITELIST_MODE_CHOICES`): every new world has
the whitelist on (maintainer, 2026-12-17; ADR-4 decision 5)."""

Kind = Literal["blank", "mods", "copy"]


class WorldSaveOutsideError(Exception):
    """A full copy's save is outside its world's folder, so it cannot be copied safely."""

    def __init__(self) -> None:
        super().__init__(
            "The source world's save (WorldConfig.SaveFileLocation) is outside its folder, "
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
        return (
            candidate not in taken
            and not (settings.data_dir / WORLDS_DIRNAME / candidate).exists()
            and not (settings.vsmanager_dir / WORLDS_DIRNAME / candidate).exists()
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
    settings: Settings, registry: WorldsRegistry, world_id: str, name: str, seed: str | None
) -> dict[str, object]:
    """The `serverconfig.json` of a new `blank` or `mods` world (ADR-4 decisions 5 and 6).

    It starts from the primary world's file, or from the template with its `VS_CFG_*`
    overrides when the primary has none that parses, so the port, password and roles
    carry over. Then its own name, the seed or none, the default save, the whitelist on
    and a marked `ServerName`, and the paths rewritten.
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
