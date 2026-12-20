"""Previewing a RiftLauncher modpack against a world (Story 34.2).

Epic 34 ADR-3 decisions 1 to 4 and ADR-4 decision 2: what a pack would change in the
active world (or in an empty one), read without writing anything. The comparison follows
Epic 32's copy-from (`services/mod_copy.py`): mods match by mod ID ignoring case, the
world's list is the mod service's state, and a fingerprint over both sides ties the
preview to the import (Story 34.3 answers 409 `MODS_CHANGED` when it no longer matches).
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Sequence
from dataclasses import dataclass

from vintagestory_api.models.modpack import ModpackManifest, ModpackMod
from vintagestory_api.models.modpack_preview import (
    GameVersionComparison,
    ModpackDuplicateMod,
    ModpackGameVersion,
    ModpackModChange,
    PreviewTarget,
)
from vintagestory_api.services.mod_compatibility import compare_game_versions
from vintagestory_api.services.mod_copy import ActiveMod, entry_fields, index_active, mod_key


@dataclass(frozen=True)
class PackRow:
    """One mod of the comparison: a pack mod, or an installed mod the pack does not list."""

    key: str
    """The mod key (`mod_copy.mod_key`): the mod ID in lower case."""
    change: ModpackModChange
    pack_mod: ModpackMod | None
    """The pack's entry; None for `removed`."""
    active: ActiveMod | None
    """The world's copy; None for `added`."""

    @property
    def modid(self) -> str:
        """The pack's spelling of the mod ID; the world's for `removed`."""
        if self.pack_mod is not None:
            return self.pack_mod.modid
        assert self.active is not None
        return self.active.entry.slug


@dataclass(frozen=True)
class PackComparison:
    rows: list[PackRow]
    """Sorted by mod key, as an import runs (ADR-3 decision 5)."""
    duplicates: list[ModpackDuplicateMod]
    """Later entries of a mod ID the pack lists more than once, in pack order."""


def compare_pack(manifest: ModpackManifest, active: Sequence[ActiveMod]) -> PackComparison:
    """Each pack mod against `active` by mod ID ignoring case, and each active mod the pack
    does not list as `removed` (ADR-3 decision 2). Pass no mods for an empty world.

    RiftLauncher's reader accepts a mod ID listed twice; the first entry is kept, as the
    world can hold one copy of a mod, and the others are returned as duplicates.
    """
    pack: dict[str, ModpackMod] = {}
    duplicates: list[ModpackDuplicateMod] = []
    for index, mod in enumerate(manifest.mods):
        key = mod_key(mod.modid)
        if key in pack:
            duplicates.append(
                ModpackDuplicateMod(index=index, modid=mod.modid, version=mod.version)
            )
            continue
        pack[key] = mod
    ours = index_active(active)

    rows: list[PackRow] = []
    for key in sorted(pack.keys() | ours.keys()):
        wanted, mine = pack.get(key), ours.get(key)
        change: ModpackModChange
        if wanted is None:
            change = "removed"
        elif mine is None:
            change = "added"
        elif mine.entry.version != wanted.version:
            change = "version"
        elif not mine.entry.enabled:
            change = "enabled"
        else:
            change = "same"
        rows.append(PackRow(key=key, change=change, pack_mod=wanted, active=mine))
    return PackComparison(rows=rows, duplicates=duplicates)


def canonical_pack_json(manifest: ModpackManifest) -> str:
    """The pack as canonical JSON: the manifest as read (RiftLauncher's normalization and
    drops applied), the file's field names, sorted keys, no spaces, ASCII only."""
    document = manifest.model_dump(mode="json", by_alias=True)
    return json.dumps(document, sort_keys=True, separators=(",", ":"))


def preview_fingerprint(
    manifest: ModpackManifest,
    against: PreviewTarget,
    world_id: str | None,
    active: Sequence[ActiveMod],
) -> str:
    """The digest an import must still match (ADR-3 decision 4).

    Covers the pack's canonical JSON, what it is compared with (`against` and the world's
    id), and every active mod entry's file, mod ID, version, enabled state and provenance,
    as Epic 32's `mod_copy.fingerprint` covers the active world (not `installed_at`).
    `against=empty` covers no world and no mods.
    """
    payload = {
        "against": against,
        "world": world_id if against == "active" else None,
        "pack": canonical_pack_json(manifest),
        "active_mods": sorted(entry_fields(m.entry) for m in active) if against == "active" else [],
    }
    text = json.dumps(payload, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(text.encode()).hexdigest()


def game_version_comparison(pack: str, installed: str | None) -> ModpackGameVersion:
    """The pack's game version against the installed base version (ADR-3 decision 8),
    compared as the mod compatibility code compares game versions (`1.21` is `1.21.0`)."""
    comparison: GameVersionComparison = "unknown"
    if installed:
        order = compare_game_versions(pack, installed)
        if order is not None:
            comparison = "same" if order == 0 else ("older" if order < 0 else "newer")
    return ModpackGameVersion(pack=pack, installed=installed or None, comparison=comparison)
