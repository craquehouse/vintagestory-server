"""Importing the chosen parts of a RiftLauncher modpack into the active world (Story 34.3).

Epic 34 ADR-3 decisions 5 to 9 (FR440, FR441, FR444). The client sends the pack again
with the preview's fingerprint and its choices (decision 1: nothing is kept between the
two calls). The import:

1. Refuses, before anything changes and before its first await, as copy-from refuses
   (Epic 32 ADR-4): a world being created from the active world (`WORLD_BUSY`), another
   mod operation, update check or update all (`MODS_BUSY`), a fingerprint that is no
   longer current (`MODS_CHANGED`), a choice the preview does not offer
   (`VALIDATION_ERROR`), a settings digest that does not match (`MODPACK_SETTING_MISMATCH`)
   or a settings path that cannot be written safely (`MODPACK_SETTING_PATH`).
2. Holds every mod (`ModService.hold_every_mod`) while it looks up the chosen additions
   and version changes afresh and judges them as the preview does (a choice the mod
   database no longer allows, or a release that is no longer the one offered, refuses
   the import; nothing has changed), then downloads each release in mod ID order into
   the cache. A download that fails stops the import there; nothing has changed.
3. Makes the changes in mod ID order through the mod list copy's apply path
   (`ModService.apply_changes`): `added` installs the fetched release, `version` swaps it
   in (enabled, as the pack lists it), `enabled` enables, `removed` deletes; it stops at
   the first failure. Then, only when every mod change was made, the chosen settings are
   written (`services/modpack_settings.py`). `mods.json` matches the `Mods` folder
   afterwards, and a restart is required only while the game runs.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import cast

import structlog
from pydantic import ValidationError

from vintagestory_api.config import Settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.mod_updates import StoredRelease
from vintagestory_api.models.moddb import ModDict, ReleaseDict
from vintagestory_api.models.modpack import (
    MAX_MODPACK_BYTES,
    ModpackManifest,
    ModpackReadResult,
    ModpackSetting,
)
from vintagestory_api.models.modpack_import import (
    ModpackImportChoices,
    ModpackImportFailure,
    ModpackImportResult,
    ModpackImportStep,
    ModpackMissingDependency,
    ModpackModChoice,
    ModpackSettingFailure,
    ModpackSettingsOutcome,
)
from vintagestory_api.models.mods import MANUAL_SOURCES, ModCopyResult, ModState
from vintagestory_api.services.mod_api import (
    DownloadError,
    ExternalApiError,
    ModReleaseNotDownloadableError,
    validate_slug,
)
from vintagestory_api.services.mod_copy import MOD_CONFIG_DIRNAME, active_mods, mod_key
from vintagestory_api.services.mod_release_selection import select_install_release
from vintagestory_api.services.modpack_format import load_json, parse_modpack
from vintagestory_api.services.modpack_preview import (
    LOOKED_UP,
    LOOKUP_CONCURRENCY,
    PackRow,
    compare_pack,
    judge_lookup,
    preview_fingerprint,
    preview_mod,
)
from vintagestory_api.services.modpack_settings import (
    SettingsWriteRecord,
    check_settings,
    write_settings,
)
from vintagestory_api.services.mods import (
    ModCopyStep,
    ModsBusyError,
    ModService,
    ModValidationError,
)
from vintagestory_api.services.world_create import creation_sources
from vintagestory_api.services.world_service import WorldBusyError, require_registry
from vintagestory_api.services.worlds import world_for

logger = structlog.get_logger()

RecordReleases = Callable[[str, list[ReleaseDict]], None]
"""Stores a mod's releases as its update record (`ModUpdateService.record_install`)."""


class ModpackChoiceError(Exception):
    """A choice the preview does not offer (400 `VALIDATION_ERROR`, as copy-from answers
    a slug that is not a difference)."""


MAX_IMPORT_BODY_BYTES = MAX_MODPACK_BYTES + 2 * 1024 * 1024
"""The largest import request: the pack (8 MiB, as the preview takes it; ADR-3 decision 1)
and up to 2 MiB of choices (4000 mod IDs and 2000 settings keys at most)."""


class ModpackChangedError(Exception):
    """The world's mods, or the release the mod database offers, changed since the
    preview (409 `MODS_CHANGED`): preview again."""


class ModpackLookupError(Exception):
    """The mod database did not answer a lookup (502 `EXTERNAL_API_ERROR`)."""


_CHANGED = (
    "The active world's mods changed since the preview (or the pack is not the one "
    "previewed); preview again"
)

FETCH_FAILURE_CODES: dict[type[Exception], str] = {
    DownloadError: ErrorCode.DOWNLOAD_FAILED,
    ModValidationError: ErrorCode.MOD_VALIDATION_FAILED,
    ModReleaseNotDownloadableError: ErrorCode.MOD_RELEASE_NOT_DOWNLOADABLE,
    OSError: ErrorCode.MOD_FILE_WRITE_FAILED,
}
"""What a failed download answers, as a single install or version change would."""
FETCH_FAILURES = tuple(FETCH_FAILURE_CODES)


@dataclass(frozen=True)
class ChosenRow:
    """One chosen row, checked against the comparison."""

    row: PackRow
    choice: ModpackModChoice

    @property
    def change(self) -> str:
        return self.row.change


@dataclass(frozen=True)
class ChosenRelease:
    """The release an `added` or `version` row installs, as looked up now."""

    release: StoredRelease
    releases: list[ReleaseDict]
    asset_id: int


@dataclass
class PlannedChange:
    """One change to make, in mod ID order."""

    chosen: ChosenRow
    release: ChosenRelease | None = None
    archive: Path | None = None

    def step(self) -> ModpackImportStep:
        row = self.chosen.row
        assert row.change != "same"
        return ModpackImportStep(
            modid=row.modid,
            change=row.change,
            version=self.release.release.modversion if self.release is not None else None,
        )


def read_import_request(raw: bytes) -> tuple[ModpackReadResult, ModpackImportChoices]:
    """The pack and the choices of an import request's body.

    The body is a JSON object `{pack, fingerprint, mods, settings}`, read as JavaScript's
    `JSON.parse` reads JSON (`load_json`). `pack` is the modpack file's JSON object, read
    as RiftLauncher reads the file (`parse_modpack`); the fingerprint then proves it is
    the pack the preview read.

    Raises:
        ModpackChoiceError: The body is not UTF-8 JSON, not an object, has no `pack`, or
            its choices are not valid.
        ModpackInvalidError, ModpackTooLargeError: The pack is one RiftLauncher refuses.
    """
    try:
        document = load_json(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError) as error:
        raise ModpackChoiceError(f"The request body is not JSON: {error}") from error
    if not isinstance(document, dict) or "pack" not in document:
        raise ModpackChoiceError("The request body must be an object with the pack and the choices")
    fields = dict(cast(dict[str, object], document))
    pack = fields.pop("pack")
    try:
        choices = ModpackImportChoices.model_validate(fields)
    except ValidationError as error:
        first = error.errors()[0]
        where = ".".join(str(part) for part in first["loc"]) or "body"
        raise ModpackChoiceError(f"The choices are not valid: {where}: {first['msg']}") from error
    return parse_modpack(pack), choices


def check_choices(rows: Sequence[PackRow], mods: Sequence[ModpackModChoice]) -> list[ChosenRow]:
    """The chosen rows in mod ID order, each a change the preview offers.

    Raises:
        ModpackChoiceError: A mod chosen twice, not in the preview, with nothing to
            change, given a version it takes none for, or a version change of a mod
            installed from an upload or a link.
    """
    by_key = {row.key: row for row in rows}
    seen: set[str] = set()
    chosen: list[ChosenRow] = []
    problems: list[str] = []
    for choice in mods:
        key = mod_key(choice.modid)
        row = by_key.get(key)
        if key in seen:
            problems.append(f"{choice.modid!r} is chosen twice")
        elif row is None:
            problems.append(f"{choice.modid!r} is not a mod of the pack or of the world")
        elif row.change == "same":
            problems.append(f"{choice.modid!r} is already installed as the pack lists it")
        elif row.change not in LOOKED_UP and choice.version is not None:
            problems.append(f"{choice.modid!r} is to be {row.change}; it takes no version")
        elif (
            row.change == "version"
            and row.active is not None
            and row.active.entry.source in MANUAL_SOURCES
        ):
            problems.append(
                f"{choice.modid!r} was installed from an uploaded file or a link, so its "
                "version is not changed from the mod database"
            )
        else:
            chosen.append(ChosenRow(row, choice))
        seen.add(key)
    if problems:
        raise ModpackChoiceError("Not a choice the preview offers: " + "; ".join(problems))
    return sorted(chosen, key=lambda c: c.row.key)


def check_setting_keys(manifest: ModpackManifest, keys: Sequence[str]) -> None:
    """Raises ModpackChoiceError for a key chosen twice or not in the pack (or dropped)."""
    problems: list[str] = []
    seen: set[str] = set()
    for key in keys:
        if key in seen:
            problems.append(f"{key!r} is chosen twice")
        elif key not in manifest.settings:
            problems.append(f"{key!r} is not a settings file of the pack")
        seen.add(key)
    if problems:
        raise ModpackChoiceError("Not a choice the preview offers: " + "; ".join(problems))


async def look_up_releases(
    service: ModService, chosen: Sequence[ChosenRow], game_version: str | None
) -> dict[str, ChosenRelease]:
    """Look up each chosen `added` and `version` row afresh and judge it as the preview
    does; the release to install by mod key.

    Raises:
        ModpackLookupError: The mod database did not answer.
        ModpackChoiceError: The preview would not offer this change now.
        ModpackChangedError: The release to install is not the one chosen.
    """
    limit = asyncio.Semaphore(LOOKUP_CONCURRENCY)

    async def one(item: ChosenRow) -> tuple[str, ChosenRelease]:
        row, choice = item.row, item.choice
        assert row.pack_mod is not None
        mod: ModDict | None = None
        # As the preview's `lookup_rows`: a mod ID that is not a valid slug (a link, a
        # dot, a space) is `not-on-moddb` without a request (Story 34.3 review)
        if validate_slug(row.pack_mod.modid):
            async with limit:
                try:
                    # Fresh, as an install looks up (VSS-g4uy): this is what is installed
                    mod = await service.api_client.get_mod(row.pack_mod.modid, fresh=True)
                except ExternalApiError as error:
                    raise ModpackLookupError(
                        f"The mod database did not answer for {row.modid!r}: {error}"
                    ) from error
        judged = judge_lookup(row, mod, game_version)
        previewed = preview_mod(row, judged)
        lookup = judged.lookup
        mod_id = lookup.mod_id
        if not previewed.choosable or mod is None or mod_id is None:
            raise ModpackChoiceError(
                f"{row.modid!r} cannot be imported now: {previewed.blocked_reason}"
            )
        target = (
            row.pack_mod.version
            if lookup.status == "available"
            else (lookup.substitute.version if lookup.substitute is not None else None)
        )
        if target is None or (choice.version or row.pack_mod.version) != target:
            raise ModpackChangedError(
                f"The mod database's releases of {row.modid!r} changed since the preview: "
                f"the release to install is now {target}; preview again"
            )
        selection = select_install_release(mod_id, mod["releases"], target)
        if selection.release is None:
            raise ModpackChangedError(
                f"The mod database no longer offers {row.modid!r} {target}; preview again"
            )
        return row.key, ChosenRelease(
            release=StoredRelease.from_api(selection.release),
            releases=mod["releases"],
            asset_id=mod["assetid"],
        )

    answers = await asyncio.gather(*(one(c) for c in chosen if c.change in LOOKED_UP))
    return dict(answers)


def copy_step(planned: PlannedChange, now: datetime) -> ModCopyStep:
    """The change as the apply path makes it, from the fetched archive for `added` and
    `version` (source `moddb` with the entry's asset ID, as an install records it)."""
    row = planned.chosen.row
    assert row.change != "same"
    if row.change == "removed":
        return ModCopyStep(row.modid, "removed")
    if row.change == "enabled":
        assert row.active is not None
        return ModCopyStep(
            row.modid, "enabled", row.active.entry.model_copy(update={"enabled": True})
        )
    assert planned.release is not None and planned.archive is not None
    release = planned.release.release
    entry = ModState(
        filename=planned.archive.name,
        slug=release.modidstr,
        version=release.modversion,
        enabled=True,
        installed_at=now,
        asset_id=planned.release.asset_id,
        source="moddb",
        source_url=None,
    )
    return ModCopyStep(row.modid, row.change, entry, planned.archive, from_download=True)


def _record_key(planned: PlannedChange) -> str:
    """The mod ID an update record is stored under (`ModUpdateStore` compares it exactly):
    the installed entry's spelling for a version change, which keeps it (as
    `ModService.change_version` records it), the release's for an addition, whose new
    entry takes it (Story 34.3 review)."""
    row = planned.chosen.row
    assert planned.release is not None
    if row.change == "version" and row.active is not None:
        return row.active.entry.slug
    return planned.release.release.modidstr


BASE_GAME_MOD_IDS: frozenset[str] = frozenset({"game", "creative", "survival"})
"""The mods every VintageStory server loads from its own install (the Story 34.3 Docker
check's log: `Mods, sorted by dependency: game, ..., creative, survival` with three
installed mods), so a dependency on one is never missing. Lower case, as `mod_key`."""


def missing_dependencies(
    service: ModService, imported: Sequence[tuple[str, Path]]
) -> list[ModpackMissingDependency]:
    """What the archives `imported` (each with the step's mod ID) declare in their
    `modinfo.json` `dependencies` that is neither an enabled mod of the world now nor the
    base game (Epic 34 ADR-3 decision 9: information only; the mod database does not
    publish dependencies, so only the downloaded archives tell). Mod IDs compare
    ignoring case; versions are not compared (nothing is resolved). An archive whose
    modinfo cannot be read declares nothing."""
    enabled: dict[str, bool] = {}
    for entry in service.state_manager.list_mods():
        key = mod_key(entry.slug)
        enabled[key] = enabled.get(key, False) or entry.enabled
    found: dict[tuple[str, str], ModpackMissingDependency] = {}
    for required_by, archive in imported:
        metadata = service.state_manager.read_modinfo_or_none(archive)
        if metadata is None:
            continue
        for modid, version in metadata.dependencies.items():
            key = mod_key(modid)
            if key in BASE_GAME_MOD_IDS or key == mod_key(metadata.modid) or enabled.get(key):
                continue
            found.setdefault(
                (key, mod_key(required_by)),
                ModpackMissingDependency(
                    modid=modid,
                    version=version,
                    required_by=required_by,
                    status="disabled" if key in enabled else "missing",
                ),
            )
    return [found[k] for k in sorted(found)]


def _settings_outcome(record: SettingsWriteRecord) -> ModpackSettingsOutcome:
    return ModpackSettingsOutcome(
        written=record.written,
        unchanged=record.unchanged,
        failed=ModpackSettingFailure(key=record.failed.key, message=record.failed.message)
        if record.failed is not None
        else None,
        not_tried=record.not_tried,
        backup_folder=record.backup_folder,
    )


def _result(
    plan: Sequence[PlannedChange],
    applied: ModCopyResult | None,
    fetch_failure: tuple[int, ModpackImportFailure] | None,
    record: SettingsWriteRecord,
    setting_keys: Sequence[str],
) -> ModpackImportResult:
    """The answer from what the fetch and the apply did."""
    steps = [p.step() for p in plan]
    if fetch_failure is not None:
        index, failure = fetch_failure
        record.not_tried = list(setting_keys)
        return ModpackImportResult(
            done=[],
            failed=failure,
            not_tried=[s for i, s in enumerate(steps) if i != index],
            settings=_settings_outcome(record),
            pending_restart=False,
        )
    assert applied is not None
    done = steps[: len(applied.copied)]
    failed: ModpackImportFailure | None = None
    not_tried: list[ModpackImportStep] = []
    if applied.failed is not None and applied.failed.slug is not None:
        step = steps[len(applied.copied)]
        failed = ModpackImportFailure(
            **step.model_dump(), code=applied.failed.code, message=applied.failed.message
        )
        not_tried = steps[len(applied.copied) + 1 :]
        # Settings are written only after every mod change (ADR-3 decision 5)
        record.not_tried = list(setting_keys)
    return ModpackImportResult(
        done=done,
        failed=failed,
        not_tried=not_tried,
        settings=_settings_outcome(record),
        pending_restart=applied.pending_restart,
    )


async def import_modpack(
    read: ModpackReadResult,
    choices: ModpackImportChoices,
    *,
    settings: Settings,
    service: ModService,
    other_operation_running: Callable[[], bool],
    record_releases: RecordReleases | None = None,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> ModpackImportResult:
    """Import the chosen parts of `read`'s pack into the active world (see the module).

    `other_operation_running` says whether an update check or update all runs; it is asked
    before anything starts and again just before the changes. `record_releases` stores
    the update record of each mod installed or changed, from the import's own lookup.

    Every error raised means nothing changed. Once changes start the answer says what
    was done, what failed and what was not tried.

    Raises:
        WorldsInvalidError: `worlds.json` cannot be used.
        WorldBusyError: A world is being created from the active world.
        ModsBusyError: Another mod operation, update check or update all runs.
        ModpackChangedError: The fingerprint is not current, or the release the mod
            database offers changed.
        ModpackChoiceError: A choice the preview does not offer.
        ModpackSettingMismatchError, ModpackSettingPathError: A chosen settings file's
            digest or path (`check_settings`).
        ModpackLookupError: The mod database did not answer.
    """
    manifest = read.manifest
    registry = require_registry()
    world_id = registry.active
    if world_id in creation_sources():
        raise WorldBusyError(
            "A world is being created from the active world; try again when it is done"
        )
    if other_operation_running() or service.operation_running:
        raise ModsBusyError()
    mine = active_mods(service)
    if preview_fingerprint(manifest, "active", world_id, mine) != choices.fingerprint:
        raise ModpackChangedError(_CHANGED)
    comparison = compare_pack(manifest, mine)
    chosen = check_choices(comparison.rows, choices.mods)
    check_setting_keys(manifest, choices.settings)
    mod_config = world_for(settings, world_id).data_dir / MOD_CONFIG_DIRNAME
    files: list[tuple[str, ModpackSetting]] = check_settings(
        mod_config, manifest.settings, choices.settings
    )
    setting_keys = [key for key, _ in files]
    logger.info(
        "modpack_import_started",
        pack=manifest.name,
        mods=len(chosen),
        settings=len(files),
    )

    plan = [PlannedChange(c) for c in chosen]
    record = SettingsWriteRecord()
    # The fetched archives stay in the cache until they are copied in: each download's
    # eviction pass would otherwise delete earlier ones past the cache's size limit
    # (Story 34.3 review)
    with service.cache_eviction.pinned() as pins:
        # No await before this: nothing can start between the checks and the hold
        with service.hold_every_mod():
            releases = await look_up_releases(service, chosen, service.game_version())
            for index, planned in enumerate(plan):
                planned.release = releases.get(planned.chosen.row.key)
                if planned.release is None:
                    continue
                try:
                    planned.archive = await service.fetch_release(
                        planned.chosen.row.modid, planned.release.release, pins=pins
                    )
                except FETCH_FAILURES as error:
                    code = next(c for k, c in FETCH_FAILURE_CODES.items() if isinstance(error, k))
                    logger.warning(
                        "modpack_import_download_failed",
                        modid=planned.chosen.row.modid,
                        error_type=type(error).__name__,
                        error=str(error),
                    )
                    failure = ModpackImportFailure(
                        **planned.step().model_dump(), code=code, message=str(error)
                    )
                    return _result(plan, None, (index, failure), record, setting_keys)

        # No await from here to the end: the checks below hold until the changes are made
        if preview_fingerprint(manifest, "active", world_id, active_mods(service)) != (
            choices.fingerprint
        ):
            raise ModpackChangedError(_CHANGED)
        stamp = now()
        applied = service.apply_changes(
            [copy_step(p, stamp) for p in plan],
            operation="modpack_import",
            restart_reason=f"Mods or mod settings were imported from modpack '{manifest.name}'",
            write_settings=(lambda: write_settings(mod_config, files, now=stamp, record=record))
            if files
            else None,
            other_operation_running=other_operation_running(),
        )
        # Read while the archives are still pinned in the cache
        dependencies = missing_dependencies(
            service,
            [
                (p.chosen.row.modid, p.archive)
                for p in plan[: len(applied.copied)]
                if p.archive is not None
            ],
        )
    result = _result(plan, applied, None, record, setting_keys)
    result.missing_dependencies = dependencies
    if record_releases is not None:
        for planned in plan[: len(applied.copied)]:
            if planned.release is not None:
                record_releases(_record_key(planned), planned.release.releases)
    logger.info(
        "modpack_import_complete",
        pack=manifest.name,
        done=len(result.done),
        missing_dependencies=len(result.missing_dependencies),
        failed=result.failed is not None,
        not_tried=len(result.not_tried),
        settings_written=len(result.settings.written),
        settings_failed=result.settings.failed is not None,
        pending_restart=result.pending_restart,
    )
    return result
