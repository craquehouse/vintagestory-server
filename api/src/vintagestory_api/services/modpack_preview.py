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
import os
import stat
from collections.abc import AsyncIterator, Sequence
from dataclasses import dataclass
from pathlib import Path

import structlog

from vintagestory_api.config import Settings
from vintagestory_api.models.moddb import ModDict, ReleaseDict
from vintagestory_api.models.modpack import (
    MAX_MODPACK_BYTES,
    ModpackManifest,
    ModpackMod,
    ModpackReadResult,
    ModpackSetting,
    text_utf8_bytes,
)
from vintagestory_api.models.modpack_preview import (
    DiskTextOmitted,
    GameVersionComparison,
    ModpackDiskFile,
    ModpackDuplicateMod,
    ModpackGameVersion,
    ModpackModChange,
    ModpackModdbLookup,
    ModpackPreview,
    ModpackPreviewMod,
    ModpackPreviewPack,
    ModpackPreviewSetting,
    ModpackSubstitute,
    PreviewTarget,
    VersionDirection,
)
from vintagestory_api.models.mods import MANUAL_SOURCES
from vintagestory_api.services.config_files import CONFIG_FILE_MAX_BYTES
from vintagestory_api.services.mod_api import (
    ExternalApiError,
    ModApiClient,
    check_compatibility,
    validate_slug,
)
from vintagestory_api.services.mod_compatibility import compare_game_versions
from vintagestory_api.services.mod_copy import (
    MOD_CONFIG_DIRNAME,
    ActiveMod,
    active_mods,
    copy_side,
    entry_fields,
    index_active,
    mod_key,
)
from vintagestory_api.services.mod_release_selection import has_file, select_install_release
from vintagestory_api.services.mod_releases import is_newer
from vintagestory_api.services.modpack_format import ModpackTooLargeError
from vintagestory_api.services.mods import ModService
from vintagestory_api.services.world_service import require_registry
from vintagestory_api.services.worlds import world_for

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
    LOOKUP_CONCURRENCY at once. A mod ID that is not a valid slug (`validate_slug`: a
    link, a dot, a space) is `not-on-moddb` without a request. A lookup that fails is
    that row's `lookup-failed`; it never fails the preview.
    """
    limit = asyncio.Semaphore(LOOKUP_CONCURRENCY)

    async def one(row: PackRow) -> tuple[str, RowLookup]:
        assert row.pack_mod is not None
        if not validate_slug(row.pack_mod.modid):
            # The mod database cannot look it up by this name. Not sent: `get_mod` would
            # take a link's last segment as the slug and ask about another name.
            return row.key, judge_lookup(row, None, game_version)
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


# --- Settings against `ModConfig` (ADR-3 decision 2; read as ADR-3 decision 6 writes)

DISK_TEXT_MAX_BYTES = CONFIG_FILE_MAX_BYTES
"""The largest disk file whose text a preview gives, as the config file viewer reads."""

DISK_TEXT_TOTAL_MAX_BYTES = MAX_MODPACK_BYTES
"""The disk text one preview gives at most, all files together (8 MiB, as the pack)."""

_READ_CHUNK = 1024 * 1024


class _Blocked(Exception):
    """The settings file's path cannot be read or written safely."""


@dataclass
class _TextBudget:
    """How much disk text a preview may still give, and whether it gives any."""

    left: int
    show: bool


def _check_folders(mod_config: Path, segments: Sequence[str]) -> bool:
    """Whether every folder from `ModConfig` down to the file's exists; raises `_Blocked`
    for one that is a symlink or not a folder (nothing is read or written through a
    symlink, as `copy_mod_config` checks)."""
    folder = mod_config
    for part in (None, *segments[:-1]):
        if part is not None:
            folder = folder / part
        if folder.is_symlink():
            raise _Blocked(f"{_shown(mod_config, folder)} is a symlink")
        if not folder.exists():
            return False
        if not folder.is_dir():
            raise _Blocked(f"{_shown(mod_config, folder)} is not a folder")
    return True


def _shown(mod_config: Path, path: Path) -> str:
    """A path as the admin knows it: `ModConfig/...`."""
    return Path(mod_config.name, path.relative_to(mod_config)).as_posix()


def _read_disk_file(mod_config: Path, path: Path, budget: _TextBudget) -> ModpackDiskFile | None:
    """The file at `path` (None when there is none), opened without following a symlink.

    Raises:
        _Blocked: A symlink, a folder or another non-file at the path, or a read failure.
    """
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except FileNotFoundError:
        return None
    except OSError as error:
        if path.is_symlink():
            raise _Blocked(f"{_shown(mod_config, path)} is a symlink") from error
        if path.is_dir():
            raise _Blocked(f"{_shown(mod_config, path)} is a folder") from error
        raise _Blocked(
            f"{_shown(mod_config, path)} could not be read: {error.strerror or error}"
        ) from error
    info = os.fstat(fd)
    if not stat.S_ISREG(info.st_mode):
        os.close(fd)
        kind = "a folder" if stat.S_ISDIR(info.st_mode) else "not a regular file"
        raise _Blocked(f"{_shown(mod_config, path)} is {kind}")
    with os.fdopen(fd, "rb") as handle:
        try:
            digest = hashlib.sha256()
            kept = bytearray()
            keep = budget.show and info.st_size <= min(DISK_TEXT_MAX_BYTES, budget.left)
            size = 0
            while chunk := handle.read(_READ_CHUNK):
                digest.update(chunk)
                size += len(chunk)
                if keep:
                    kept.extend(chunk)
                    keep = size <= min(DISK_TEXT_MAX_BYTES, budget.left)
        except OSError as error:
            raise _Blocked(
                f"{_shown(mod_config, path)} could not be read: {error.strerror or error}"
            ) from error
    text: str | None = None
    omitted: DiskTextOmitted | None = None
    if not budget.show:
        omitted = "monitor"
    elif not keep:
        omitted = "too-large"
    else:
        try:
            text = bytes(kept).decode("utf-8")
            budget.left -= size
        except UnicodeDecodeError:
            omitted = "not-utf8"
    return ModpackDiskFile(sha256=digest.hexdigest(), size=size, text=text, text_omitted=omitted)


def preview_setting(
    key: str, setting: ModpackSetting, mod_config: Path | None, budget: _TextBudget
) -> ModpackPreviewSetting:
    """One pack settings file against the file at its path under `mod_config` (None: an
    empty world, where every file is new). Starts unchosen (ADR-3 decision 3)."""
    pack_bytes = text_utf8_bytes(setting.text)
    digest_matches = setting.digest_matches()
    disk: ModpackDiskFile | None = None
    blocked: str | None = None
    if mod_config is not None:
        segments = key.split("/")
        try:
            if _check_folders(mod_config, segments):
                disk = _read_disk_file(mod_config, mod_config.joinpath(*segments), budget)
        except _Blocked as error:
            blocked = str(error)
    if blocked is not None:
        status = "blocked"
    elif disk is None:
        status = "new"
    else:
        same = disk.sha256 == hashlib.sha256(pack_bytes).hexdigest()
        status = "same" if same else "differs"
    if blocked is None and not digest_matches:
        blocked = "The pack's sha256 is not the digest of its text, so the import refuses it"
    return ModpackPreviewSetting(
        key=key,
        status=status,
        sha256=setting.sha256,
        digest_matches=digest_matches,
        size=len(pack_bytes),
        disk=disk,
        choosable=blocked is None,
        blocked_reason=blocked,
    )


def preview_settings(
    manifest: ModpackManifest, mod_config: Path | None, *, show_text: bool
) -> list[ModpackPreviewSetting]:
    """Every pack settings file, sorted by key, against `mod_config` (the active world's
    `ModConfig`; None against an empty world). `show_text` gives the disk files' text for
    the diff (an Admin key only; never a Monitor's, whose config file reads are
    redacted), each up to DISK_TEXT_MAX_BYTES and all up to DISK_TEXT_TOTAL_MAX_BYTES."""
    budget = _TextBudget(left=DISK_TEXT_TOTAL_MAX_BYTES, show=show_text)
    return [
        preview_setting(key, manifest.settings[key], mod_config, budget)
        for key in sorted(manifest.settings)
    ]


# --- The whole preview (ADR-3 decisions 1 to 4, ADR-4 decision 2)


async def read_body(chunks: AsyncIterator[bytes], declared_length: str | None) -> bytes:
    """A request body of at most MAX_MODPACK_BYTES, refused by its `Content-Length` before
    reading and counted while reading, as `POST /mods/upload` takes its body (Epic 28
    ADR-3); kept in memory, since the preview keeps nothing (ADR-3 decision 1).

    Raises:
        ModpackTooLargeError: Over 8 MiB, declared or read.
    """
    if declared_length is not None and _declares_too_much(declared_length):
        raise _too_large()
    body = bytearray()
    async for chunk in chunks:
        if len(body) + len(chunk) > MAX_MODPACK_BYTES:
            raise _too_large()
        body.extend(chunk)
    return bytes(body)


def _declares_too_much(declared_length: str) -> bool:
    """Whether a `Content-Length` of ASCII digits says more than MAX_MODPACK_BYTES.

    Anything else (Unicode digits such as `²`, a sign, spaces) declares nothing, and the
    read still counts. The digits are compared by count before `int()`, so a value past
    Python's int conversion limit is too large rather than a `ValueError`.
    """
    if not (declared_length.isascii() and declared_length.isdigit()):
        return False
    digits = declared_length.lstrip("0") or "0"
    return len(digits) > len(str(MAX_MODPACK_BYTES)) or int(digits) > MAX_MODPACK_BYTES


def _too_large() -> ModpackTooLargeError:
    return ModpackTooLargeError(
        f"The modpack file is larger than {MAX_MODPACK_BYTES // (1024 * 1024)} MiB"
    )


async def preview_modpack(
    read: ModpackReadResult,
    *,
    against: PreviewTarget,
    settings: Settings,
    service: ModService,
    show_text: bool,
) -> ModpackPreview:
    """What `read`'s pack would change in the active world (`against="active"`) or in an
    empty one (`"empty"`, ADR-4 decision 2); reads, never writes, keeps nothing.

    Everything local (the world's mod list, its `ModConfig`, the fingerprint) is read
    before the first await, so the fingerprint describes the list the preview shows; the
    mod database lookups come after.

    Raises:
        WorldsInvalidError: `worlds.json` cannot be used (`against="active"` only).
    """
    manifest = read.manifest
    world_id: str | None = None
    mine: list[ActiveMod] = []
    mod_config: Path | None = None
    if against == "active":
        world_id = require_registry().active
        mine = active_mods(service)
        mod_config = world_for(settings, world_id).data_dir / MOD_CONFIG_DIRNAME
    game_version = service.game_version()
    comparison = compare_pack(manifest, mine)
    fingerprint = preview_fingerprint(manifest, against, world_id, mine)
    setting_rows = preview_settings(manifest, mod_config, show_text=show_text)

    looked_up = await lookup_rows(service.api_client, comparison.rows, game_version)
    logger.info(
        "modpack_previewed",
        against=against,
        mods=len(manifest.mods),
        lookups=len(looked_up),
        settings=len(manifest.settings),
    )
    return ModpackPreview(
        against=against,
        world=world_id,
        pack=ModpackPreviewPack(
            name=manifest.name,
            game_version=manifest.game_version,
            mod_count=len(manifest.mods),
            server_count=len(manifest.servers),
            setting_count=len(manifest.settings),
        ),
        game_version=game_version_comparison(manifest.game_version, game_version),
        mods=[preview_mod(row, looked_up.get(row.key)) for row in comparison.rows],
        duplicate_mods=comparison.duplicates,
        settings=setting_rows,
        servers=list(manifest.servers),
        dropped=read.report,
        fingerprint=fingerprint,
    )
