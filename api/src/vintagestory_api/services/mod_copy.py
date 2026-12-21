"""Comparing another world's mods with the active world's, and copying them (Story 32.4).

Epic 32 ADR-4: a mod list is copied from any other ready world onto the **active** world
only (decision 1), after a comparison whose fingerprint the copy must still match
(decisions 2 and 3).

The other world's list is read without writing anything to that world, and gives what a
rescan of it would (Epic 19 ADR-10): an entry whose file is gone is left out, and an
archive in its `Mods/` without an entry is listed as found in the folder. So a world
made by hand, or one whose `mods.json` lags its folder, compares as the game would load
it.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

import structlog
from pydantic import ValidationError

from vintagestory_api.config import Settings
from vintagestory_api.models.mods import (
    ModCopyChangeKind,
    ModCopyResult,
    ModCopySide,
    ModDifference,
    ModState,
)
from vintagestory_api.services.mod_state import ModStateManager
from vintagestory_api.services.mods import ModCopyStep, ModsBusyError, ModService
from vintagestory_api.services.world_create import creation_sources
from vintagestory_api.services.world_service import (
    WorldBusyError,
    WorldNotFoundError,
    require_registry,
)
from vintagestory_api.services.worlds import world_for

logger = structlog.get_logger()

MODS_STATE_FILENAME = "mods.json"
MODS_DIRNAME = "Mods"
MOD_CONFIG_DIRNAME = "ModConfig"


class ModsCopySameWorldError(Exception):
    """The world to compare with is the active world itself (ADR-4 decision 1)."""

    def __init__(self, world_id: str) -> None:
        super().__init__(
            f"World {world_id!r} is the active world; compare with another world, "
            "or switch to the world to copy onto first"
        )


class SourceModsUnreadableError(Exception):
    """The other world's `mods.json` cannot be read, so its list is unknown.

    Never read as "no mods": every active mod would then show as a removal.
    """

    def __init__(self, world_id: str, reason: str) -> None:
        super().__init__(
            f"The mod list of world {world_id!r} cannot be read ({reason}); "
            "make it the active world once so the manager rebuilds it"
        )
        self.world_id = world_id


class ModsChangedError(Exception):
    """Either mod list changed since the comparison (ADR-4 decision 3, `MODS_CHANGED`)."""

    def __init__(self) -> None:
        super().__init__(
            "The active world's or the other world's mods changed since the comparison; "
            "compare again"
        )


class ModCopyUnknownSlugError(Exception):
    """A chosen mod is not one of the comparison's differences."""

    def __init__(self, slugs: list[str]) -> None:
        super().__init__(f"Not a difference between the two worlds: {', '.join(slugs)}")
        self.slugs = slugs


@dataclass(frozen=True)
class SourceMod:
    """One mod of the other world, with its file."""

    entry: ModState
    path: Path
    size: int
    mtime_ns: int
    name: str
    """The display name: the cached or read modinfo.json's, else the mod ID."""


def is_plain_archive_name(name: str) -> bool:
    """Whether `name` is one plain `.zip` or `.zip.disabled` file name, safe to join."""
    return (
        bool(name)
        and name not in (".", "..")
        and "/" not in name
        and "\\" not in name
        and "\0" not in name
        and Path(name).name == name
        and ModStateManager.is_archive_name(name)
    )


def mod_key(slug: str) -> str:
    """Mod IDs match ignoring case, as the mod lock compares them (`ModService._lock_key`)."""
    return slug.lower()


def _read_entries(state_file: Path, world_id: str) -> dict[str, ModState]:
    """A world's `mods.json`; empty when there is none.

    Raises:
        SourceModsUnreadableError: It exists but cannot be read or is not a mod list.
    """
    try:
        text = state_file.read_text(encoding="utf-8")
    except FileNotFoundError:
        return {}
    except (OSError, UnicodeDecodeError) as e:
        raise SourceModsUnreadableError(world_id, type(e).__name__) from e
    try:
        data = json.loads(text)
    except json.JSONDecodeError as e:
        raise SourceModsUnreadableError(world_id, "not JSON") from e
    if not isinstance(data, dict):
        raise SourceModsUnreadableError(world_id, "not an object")
    entries: dict[str, ModState] = {}
    for filename, value in cast(dict[str, object], data).items():
        try:
            entries[filename] = ModState.model_validate(value)
        except ValidationError as e:
            raise SourceModsUnreadableError(world_id, f"invalid entry {filename!r}") from e
    return entries


def read_world_mods(world_id: str, data_dir: Path, state_dir: Path) -> list[SourceMod]:
    """The mods of a world that is not active, as a rescan would list them; writes nothing.

    - A `Mods/` that is a symlink is not read: no file is listed.
    - An entry is kept only when its file name is a plain archive name and the file is a
      regular file (not a symlink) in the world's `Mods/`. Others are logged and left out.
    - An archive in `Mods/` with no entry is listed with source `folder`, enabled unless
      its name ends in `.disabled`, when its modinfo.json is readable; an archive that
      cannot be read is logged and left out.
    - A mod ID listed twice (ignoring case) keeps the first file by name, as the sync does.

    Raises:
        SourceModsUnreadableError: `mods.json` exists but cannot be used, or the `Mods`
            folder is a symlink or cannot be listed.
    """
    mods_dir = data_dir / MODS_DIRNAME
    reader = ModStateManager(state_dir=state_dir, mods_dir=mods_dir)
    entries = _read_entries(state_dir / MODS_STATE_FILENAME, world_id)
    # A folder that cannot be listed is refused, not read as empty: every active mod
    # would then show as a removal. A symlink is never read through, as no other path
    # of the copy does.
    if mods_dir.is_symlink():
        logger.warning("mod_copy_source_unlisted", world=world_id, error="Mods is a symlink")
        raise SourceModsUnreadableError(world_id, "its Mods folder is a symlink")
    try:
        listing = sorted(p.name for p in mods_dir.iterdir()) if mods_dir.is_dir() else []
    except OSError as e:
        logger.warning("mod_copy_source_unlisted", world=world_id, error=str(e))
        raise SourceModsUnreadableError(world_id, type(e).__name__) from e
    present = set(listing)

    mods: dict[str, SourceMod] = {}

    def add(entry: ModState, path: Path, name: str) -> None:
        key = mod_key(entry.slug)
        if key in mods:
            logger.warning(
                "mod_copy_source_entry_skipped",
                world=world_id,
                filename=path.name,
                reason="mod ID listed twice",
            )
            return
        try:
            info = path.stat()
        except OSError as e:
            # Gone or unreadable since it was listed
            logger.warning(
                "mod_copy_source_entry_skipped", world=world_id, filename=path.name, reason=str(e)
            )
            return
        mods[key] = SourceMod(entry, path, info.st_size, info.st_mtime_ns, name)

    for filename in sorted(entries):
        entry = entries[filename]
        path = mods_dir / filename
        if not is_plain_archive_name(filename) or filename not in present:
            logger.warning(
                "mod_copy_source_entry_skipped",
                world=world_id,
                filename=filename,
                reason="not a mod file in the Mods folder",
            )
            continue
        if path.is_symlink() or not path.is_file():
            logger.warning(
                "mod_copy_source_entry_skipped",
                world=world_id,
                filename=filename,
                reason="not a regular file",
            )
            continue
        cached = reader.get_cached_metadata(entry.slug, entry.version)
        # The entry's own name is authoritative: the game reads it, not the entry
        entry = entry.model_copy(update={"filename": filename})
        add(entry, path, cached.name if cached is not None else entry.slug)

    # As the sync: only an entry whose own name is listed keeps its file from being
    # read as unlisted, so a gone `Foo.zip` entry does not hide a present `foo.zip`
    listed = present & entries.keys()
    now = datetime.now(UTC)
    for filename in listing:
        path = mods_dir / filename
        if (
            filename in listed
            or not ModStateManager.is_archive_name(filename)
            or path.is_symlink()
            or not path.is_file()
        ):
            continue
        metadata = reader.read_modinfo_or_none(path)
        if metadata is None:
            logger.warning(
                "mod_copy_source_entry_skipped",
                world=world_id,
                filename=filename,
                reason="no usable modinfo.json",
            )
            continue
        entry = ModState(
            filename=filename,
            slug=metadata.modid,
            version=metadata.version,
            enabled=not filename.endswith(".disabled"),
            installed_at=now,
            source="folder",
        )
        add(entry, path, metadata.name)
    return list(mods.values())


def copy_side(entry: ModState) -> ModCopySide:
    """One world's copy of a mod as a comparison shows it (also the modpack preview's)."""
    return ModCopySide(
        filename=entry.filename,
        version=entry.version,
        enabled=entry.enabled,
        source=entry.source,
        source_url=entry.source_url,
        asset_id=entry.asset_id,
    )


@dataclass(frozen=True)
class ActiveMod:
    """One mod of the active world, with its display name."""

    entry: ModState
    name: str


def index_active(mods: Sequence[ActiveMod]) -> dict[str, ActiveMod]:
    """The active mods by mod key; a mod ID listed twice keeps the first file by name."""
    index: dict[str, ActiveMod] = {}
    for mod in sorted(mods, key=lambda m: m.entry.filename):
        index.setdefault(mod_key(mod.entry.slug), mod)
    return index


def compare(active: Sequence[ActiveMod], source: Sequence[SourceMod]) -> list[ModDifference]:
    """Each mod that differs, matched by mod ID ignoring case, sorted by mod key (ADR-4 d. 2)."""
    ours = index_active(active)
    theirs = {mod_key(m.entry.slug): m for m in source}
    differences: list[ModDifference] = []
    for key in sorted(ours.keys() | theirs.keys()):
        mine, other = ours.get(key), theirs.get(key)
        change: ModCopyChangeKind
        if other is None:
            if mine is None:
                continue
            change, slug, name = "removed", mine.entry.slug, mine.name
        else:
            slug, name = other.entry.slug, other.name
            if mine is None:
                change = "added"
            elif mine.entry.version != other.entry.version:
                change = "version"
            elif mine.entry.enabled != other.entry.enabled:
                change = "enabled"
            else:
                continue
        differences.append(
            ModDifference(
                slug=slug,
                name=name,
                change=change,
                from_mod=copy_side(other.entry) if other is not None else None,
                active_mod=copy_side(mine.entry) if mine is not None else None,
            )
        )
    return differences


def entry_fields(entry: ModState) -> str:
    """The fields of an entry a fingerprint covers (also the modpack preview's, Story 34.2):
    file, mod ID, version, enabled state and provenance; not `installed_at`."""
    return json.dumps(
        [
            entry.filename,
            entry.slug,
            entry.version,
            entry.enabled,
            entry.source,
            entry.source_url,
            entry.asset_id,
        ]
    )


def fingerprint(
    active_world_id: str,
    from_world_id: str,
    active: Sequence[ActiveMod],
    source: Sequence[SourceMod],
) -> str:
    """A digest of both lists, which a copy must still match (ADR-4 decision 3).

    Covers both world ids (a world switch changes it), every entry's file, mod ID,
    version, enabled state and provenance (not `installed_at`, which a listed-from-folder
    entry gets anew on each read), and each source file's size and modification time (a
    file replaced by hand changes it).
    """
    payload = {
        "active": active_world_id,
        "from": from_world_id,
        "active_mods": sorted(entry_fields(m.entry) for m in active),
        "from_mods": sorted(f"{entry_fields(m.entry)}|{m.size}|{m.mtime_ns}" for m in source),
    }
    text = json.dumps(payload, sort_keys=True)
    return hashlib.sha256(text.encode()).hexdigest()


@dataclass(frozen=True)
class ModComparison:
    """The active world's mods compared with another world's (ADR-4 decision 2)."""

    from_world: str
    active_world: str
    differences: list[ModDifference]
    fingerprint: str
    source_mods: dict[str, SourceMod]
    """The other world's mods by mod key, for a copy."""
    source_mod_config: Path
    """The other world's `ModConfig/` folder."""

    @property
    def has_mod_config(self) -> bool:
        return self.source_mod_config.is_dir() and not self.source_mod_config.is_symlink()


def active_mods(service: ModService) -> list[ActiveMod]:
    """The active world's mods from the mod service's state, with their names."""
    mods: list[ActiveMod] = []
    for entry in service.state_manager.list_mods():
        cached = service.state_manager.get_cached_metadata(entry.slug, entry.version)
        mods.append(ActiveMod(entry, cached.name if cached is not None else entry.slug))
    return mods


def compare_with(settings: Settings, from_world: str, service: ModService) -> ModComparison:
    """Compare the active world's mods with `from_world`'s; reads, never writes.

    Synchronous: nothing else runs between reading the two lists.

    Raises:
        WorldsInvalidError: `worlds.json` cannot be used.
        WorldNotFoundError: No world has this id.
        ModsCopySameWorldError: It is the active world.
        WorldBusyError: It is being created or failed.
        SourceModsUnreadableError: Its `mods.json` cannot be used.
    """
    registry = require_registry()
    entry = registry.get(from_world)
    if entry is None:
        raise WorldNotFoundError(from_world)
    if from_world == registry.active:
        raise ModsCopySameWorldError(from_world)
    if entry.state != "ready":
        raise WorldBusyError(f"World {from_world!r} is being created or failed")
    world = world_for(settings, from_world)
    source = read_world_mods(from_world, world.data_dir, world.state_dir)
    mine = active_mods(service)
    return ModComparison(
        from_world=from_world,
        active_world=registry.active,
        differences=compare(mine, source),
        fingerprint=fingerprint(registry.active, from_world, mine, source),
        source_mods={mod_key(m.entry.slug): m for m in source},
        source_mod_config=world.data_dir / MOD_CONFIG_DIRNAME,
    )


def copy_onto_active(
    settings: Settings,
    service: ModService,
    *,
    from_world: str,
    expected_fingerprint: str,
    slugs: Sequence[str],
    copy_mod_config: bool,
    other_operation_running: bool,
) -> ModCopyResult:
    """Copy the chosen differences from `from_world` onto the active world (ADR-4).

    Every refusal is raised before anything changes. Then the steps run in the
    comparison's order (by mod ID) through `ModService.copy_from`, which stops at the
    first failure and answers what it did. Synchronous from the first check to the end,
    so no other mod operation, world switch or world delete can come between them.

    Raises:
        As `compare_with`, and:
        WorldBusyError: A world is being created from the active world.
        ModsBusyError: Another mod operation runs.
        ModsChangedError: The fingerprint is not the lists' now.
        ModCopyUnknownSlugError: A chosen mod is not a difference.
    """
    # The busy checks first: a busy world is refused without reading the other world
    if require_registry().active in creation_sources():
        raise WorldBusyError(
            "A world is being created from the active world; try again when it is done"
        )
    if other_operation_running or service.operation_running:
        raise ModsBusyError()
    comparison = compare_with(settings, from_world, service)
    if comparison.fingerprint != expected_fingerprint:
        raise ModsChangedError()
    by_key = {mod_key(d.slug): d for d in comparison.differences}
    chosen = {mod_key(slug) for slug in slugs}
    unknown = sorted({slug for slug in slugs if mod_key(slug) not in by_key})
    if unknown:
        raise ModCopyUnknownSlugError(unknown)

    steps: list[ModCopyStep] = []
    for key, difference in by_key.items():
        if key not in chosen:
            continue
        mod = comparison.source_mods.get(key)
        steps.append(
            ModCopyStep(
                slug=difference.slug,
                change=difference.change,
                source_entry=mod.entry if mod is not None else None,
                source_path=mod.path if mod is not None else None,
            )
        )
    target_config = world_for(settings, comparison.active_world).data_dir / MOD_CONFIG_DIRNAME
    logger.info(
        "mod_copy_started",
        from_world=from_world,
        changes=len(steps),
        copy_mod_config=copy_mod_config,
    )
    return service.copy_from(
        steps,
        from_world=from_world,
        mod_config=(comparison.source_mod_config, target_config) if copy_mod_config else None,
        other_operation_running=other_operation_running,
    )
