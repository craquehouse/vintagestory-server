"""Previewing a RiftLauncher modpack against a world (Story 34.2).

Epic 34 ADR-3 decisions 1 to 4 and ADR-4 decision 2: what a pack would change in the
active world (or in an empty one), read without writing anything. The comparison follows
Epic 32's copy-from (`services/mod_copy.py`): mods match by mod ID ignoring case, the
world's list is the mod service's state, and a fingerprint over both sides ties the
preview to the import (Story 34.3 answers 409 `MODS_CHANGED` when it no longer matches).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
from collections.abc import Sequence
from dataclasses import dataclass

import structlog

from vintagestory_api.models.moddb import ModDict, ReleaseDict
from vintagestory_api.models.modpack import ModpackManifest, ModpackMod
from vintagestory_api.models.modpack_preview import (
    GameVersionComparison,
    ModpackDuplicateMod,
    ModpackGameVersion,
    ModpackModChange,
    ModpackModdbLookup,
    ModpackPreviewMod,
    ModpackSubstitute,
    PreviewTarget,
    VersionDirection,
)
from vintagestory_api.models.mods import MANUAL_SOURCES
from vintagestory_api.services.mod_api import ExternalApiError, ModApiClient, check_compatibility
from vintagestory_api.services.mod_compatibility import compare_game_versions
from vintagestory_api.services.mod_copy import (
    ActiveMod,
    copy_side,
    entry_fields,
    index_active,
    mod_key,
)
from vintagestory_api.services.mod_release_selection import has_file, select_install_release
from vintagestory_api.services.mod_releases import is_newer

logger = structlog.get_logger()

LOOKUP_CONCURRENCY = 8
"""Mod database lookups a preview runs at once; each answer is cached for 5 minutes."""

LOOKED_UP: frozenset[ModpackModChange] = frozenset({"added", "version"})
"""The changes that download a release, so the mod database is asked about them."""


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


# --- The mod database (ADR-3 decision 2, FR439)


@dataclass(frozen=True)
class RowLookup:
    """The mod database's answer for one row, judged."""

    lookup: ModpackModdbLookup
    versions: list[str] | None
    """The mod ID's release versions, newest first, when its entry was found; for
    ordering versions as the mod database does."""


def version_direction(
    target: str, installed: str, versions: Sequence[str] | None
) -> VersionDirection | None:
    """Whether moving from `installed` to `target` is an upgrade or a downgrade.

    The mod database's release order (newest first) when it lists both, as a version
    change's "older" warning and the update check order releases; otherwise the version
    numbers (`is_newer`); None when neither can order them.
    """
    if versions is not None and target in versions and installed in versions:
        return "upgrade" if versions.index(target) < versions.index(installed) else "downgrade"
    if is_newer(target, installed):
        return "upgrade"
    if is_newer(installed, target):
        return "downgrade"
    return None


def _substitute(releases: Sequence[ReleaseDict], game_version: str) -> ReleaseDict | None:
    """The newest release with a file compatible with the game version: an exact tag
    first, then the same major.minor (or no tags, or no game version known), as the
    update check prefers them; None when every release with a file is incompatible."""
    with_file = [r for r in releases if has_file(r["fileid"])]
    for wanted in ("compatible", "not_verified"):
        for release in with_file:
            if check_compatibility(release, game_version) == wanted:
                return release
    return None


def judge_lookup(row: PackRow, mod: ModDict | None, game_version: str | None) -> RowLookup:
    """What the mod database's entry (or None: not found) means for an `added` or
    `version` row."""
    assert row.pack_mod is not None
    modid, wanted = row.pack_mod.modid, row.pack_mod.version
    if mod is None:
        return RowLookup(
            ModpackModdbLookup(
                status="not-on-moddb", message=f"The mod database has no mod {modid!r}"
            ),
            None,
        )
    releases: list[ReleaseDict] = mod["releases"]
    name = mod["name"] or None
    asset_id = mod["assetid"] or None
    mod_id = next((r["modidstr"] for r in releases if mod_key(r["modidstr"]) == row.key), None)
    if mod_id is None:
        # The entry answered for this name is another mod: installing it would not
        # install the pack's mod
        return RowLookup(
            ModpackModdbLookup(
                status="not-on-moddb",
                name=name,
                asset_id=asset_id,
                message=f"The mod database has no release of mod {modid!r}",
            ),
            None,
        )
    own = [r for r in releases if r["modidstr"] == mod_id]
    versions = [r["modversion"] for r in own]
    installed_version = game_version or ""
    selection = select_install_release(mod_id, releases, wanted)
    if selection.release is not None:
        return RowLookup(
            ModpackModdbLookup(
                status="available",
                name=name,
                asset_id=asset_id,
                mod_id=mod_id,
                compatibility=check_compatibility(selection.release, installed_version),
            ),
            versions,
        )

    missing = (
        f"Version {wanted} of {modid!r} has no downloadable file"
        if selection.refusal == "no_file"
        else f"The mod database does not publish version {wanted} of {modid!r}"
    )
    release = _substitute(own, installed_version)
    substitute = None
    message = None
    if release is not None:
        offered = release["modversion"]
        substitute = ModpackSubstitute(
            version=offered,
            compatibility=check_compatibility(release, installed_version),
            direction=version_direction(offered, row.active.entry.version, versions)
            if row.active is not None
            else None,
        )
    else:
        message = f"{missing}, and no release with a file suits game version {game_version}"
    return RowLookup(
        ModpackModdbLookup(
            status="unavailable",
            name=name,
            asset_id=asset_id,
            mod_id=mod_id,
            substitute=substitute,
            message=message or missing,
        ),
        versions,
    )


async def lookup_rows(
    client: ModApiClient, rows: Sequence[PackRow], game_version: str | None
) -> dict[str, RowLookup]:
    """Look up every `added` and `version` row in the mod database, by mod key.

    Lookups come from the 5-minute cache (`get_mod`, VSS-g4uy) and run at most
    LOOKUP_CONCURRENCY at once. A lookup that fails is that row's `lookup-failed`; it
    never fails the preview.
    """
    limit = asyncio.Semaphore(LOOKUP_CONCURRENCY)

    async def one(row: PackRow) -> tuple[str, RowLookup]:
        assert row.pack_mod is not None
        async with limit:
            try:
                mod = await client.get_mod(row.pack_mod.modid)
            except ExternalApiError as error:
                logger.warning("modpack_lookup_failed", modid=row.pack_mod.modid, error=str(error))
                failed = ModpackModdbLookup(status="lookup-failed", message=str(error))
                return row.key, RowLookup(failed, None)
        return row.key, judge_lookup(row, mod, game_version)

    answers = await asyncio.gather(*(one(row) for row in rows if row.change in LOOKED_UP))
    return dict(answers)


# --- The rows as the preview answers them (ADR-3 decision 3)


def _name(row: PackRow, lookup: ModpackModdbLookup | None) -> str:
    """The mod database's name, else the installed modinfo.json's, else the pack's,
    else the mod ID (as RiftLauncher's `modpackRowLabel` falls back)."""
    if lookup is not None and lookup.name:
        return lookup.name
    if row.active is not None and row.active.name != row.active.entry.slug:
        return row.active.name
    if row.pack_mod is not None and row.pack_mod.name:
        return row.pack_mod.name
    return row.modid


def _blocked_reason(row: PackRow, lookup: ModpackModdbLookup | None) -> str | None:
    """Why the import cannot make an `added` or `version` change, or None."""
    if row.change == "version" and row.active is not None:
        source = row.active.entry.source
        if source in MANUAL_SOURCES:
            origin = "an uploaded file" if source == "upload" else "a link"
            return (
                f"The installed copy came from {origin}, so its version is not changed "
                "from the mod database"
            )
    if lookup is None:
        return "The mod database was not asked about this mod"
    if lookup.status == "available" or (
        lookup.status == "unavailable" and lookup.substitute is not None
    ):
        return None
    return lookup.message


def preview_mod(row: PackRow, looked_up: RowLookup | None) -> ModpackPreviewMod:
    """One row as the preview answers it, with its starting choice (ADR-3 decision 3):
    additions, version changes and enabling start chosen when they can be made, removals
    are choosable and start unchosen, and `same` needs nothing."""
    lookup = looked_up.lookup if looked_up is not None else None
    blocked: str | None = None
    if row.change in LOOKED_UP:
        blocked = _blocked_reason(row, lookup)
        choosable = blocked is None
        chosen = choosable
    elif row.change == "enabled":
        choosable = chosen = True
    elif row.change == "removed":
        choosable, chosen = True, False
    else:
        choosable = chosen = False

    direction: VersionDirection | None = None
    if row.change == "version" and row.pack_mod is not None and row.active is not None:
        direction = version_direction(
            row.pack_mod.version,
            row.active.entry.version,
            looked_up.versions if looked_up is not None else None,
        )
    return ModpackPreviewMod(
        modid=row.modid,
        name=_name(row, lookup),
        change=row.change,
        pack_version=row.pack_mod.version if row.pack_mod is not None else None,
        installed=copy_side(row.active.entry) if row.active is not None else None,
        direction=direction,
        moddb=lookup,
        choosable=choosable,
        chosen=chosen,
        blocked_reason=blocked,
    )
