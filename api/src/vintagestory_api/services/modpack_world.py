"""A new world from a RiftLauncher modpack (Story 34.4; Epic 34 ADR-4, FR442).

`POST /worlds` with `start_from: "modpack"` makes a `blank` world, then, inside the same
background creation, installs the chosen mods from the mod database into the new world's
`Mods/` and writes the chosen settings into its `ModConfig`. In two parts:

1. `prepare_modpack_world`, before the world is added (so a refusal makes nothing): the
   choices are checked against an empty world as the preview with `?against=empty` offers
   them (`compare_pack` with no mods, the import's `check_choices` and key checks,
   `check_settings` with no `ModConfig`), and each chosen mod is looked up afresh and
   judged by the preview's logic (`look_up_releases`), as a modpack import does.
2. The returned `NewWorldContents.install`, awaited by the creation with the world's
   `.incoming-<id>` folders: every chosen release is downloaded into the shared cache first
   (pinned until it is copied in), then the mods are installed in mod ID order through
   `ModService.apply_changes` on a service bound to the incoming folders (`for_folders`),
   so `mods.json` matches `Mods/`, then the settings are written (`write_settings`), then
   the dependencies the installed releases lack are read from their archives. Any failure
   raises `WorldContentsError` naming the mod; the creation then removes the incoming
   folders, so nothing is left behind (FR414), and marks the entry `failed`.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from pathlib import Path

import structlog

from vintagestory_api.models.modpack import ModpackReadResult, ModpackSetting
from vintagestory_api.models.modpack_import import ModpackMissingDependency, ModpackModChoice
from vintagestory_api.services.mod_copy import MOD_CONFIG_DIRNAME
from vintagestory_api.services.modpack_import import (
    FETCH_FAILURES,
    PlannedChange,
    check_choices,
    check_setting_keys,
    copy_step,
    look_up_releases,
    missing_dependencies,
)
from vintagestory_api.services.modpack_preview import compare_pack
from vintagestory_api.services.modpack_settings import (
    SettingsWriteRecord,
    check_settings,
    write_settings,
)
from vintagestory_api.services.mods import ModService
from vintagestory_api.services.world_create import NewWorldContents, WorldContentsError

logger = structlog.get_logger()

MOD_DOWNLOAD_FAILED = "mod_download_failed"
"""The creation's `error` when a chosen release could not be downloaded or is not the mod
and version the mod database lists (AC 2)."""
MOD_INSTALL_FAILED = "mod_install_failed"
"""The creation's `error` when a downloaded release could not be put into `Mods/`."""
MOD_SETTINGS_FAILED = "mod_settings_failed"
"""The creation's `error` when a chosen settings file could not be written."""


async def prepare_modpack_world(
    read: ModpackReadResult,
    mods: Sequence[ModpackModChoice],
    setting_keys: Sequence[str],
    *,
    service: ModService,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> NewWorldContents:
    """Check the choices against an empty world and look the mods up; nothing is written.

    `service` is the active world's mod service: its mod database client, download cache
    and game version are shared with the service the creation binds to the new world.

    Raises:
        ModpackChoiceError: A choice the preview against an empty world does not offer,
            or one the mod database no longer allows (400 `VALIDATION_ERROR`).
        ModpackSettingMismatchError, ModpackSettingPathError: A chosen settings file's
            digest or key (422).
        ModpackChangedError: The release the mod database offers is not the one chosen
            (409 `MODS_CHANGED`): preview again.
        ModpackLookupError: The mod database did not answer (502 `EXTERNAL_API_ERROR`).
    """
    manifest = read.manifest
    comparison = compare_pack(manifest, [])
    chosen = check_choices(comparison.rows, mods)
    check_setting_keys(manifest, setting_keys)
    files = check_settings(None, manifest.settings, setting_keys)
    releases = await look_up_releases(service, chosen, service.game_version())
    plan = [PlannedChange(c, releases[c.row.key]) for c in chosen]
    logger.info("modpack_world_prepared", pack=manifest.name, mods=len(plan), settings=len(files))

    async def install(data_dir: Path, state_dir: Path) -> list[ModpackMissingDependency]:
        return await _install(service, manifest.name, plan, files, data_dir, state_dir, now())

    return NewWorldContents(source_name=manifest.name, install=install)


def _version(planned: PlannedChange) -> str:
    assert planned.release is not None
    return planned.release.release.modversion


async def _install(
    service: ModService,
    pack_name: str,
    plan: Sequence[PlannedChange],
    files: Sequence[tuple[str, ModpackSetting]],
    data_dir: Path,
    state_dir: Path,
    stamp: datetime,
) -> list[ModpackMissingDependency]:
    """Download, install and write into the new world's incoming folders (see the module).

    Raises:
        WorldContentsError: A download, an install or a settings file failed; its message
            names the mod (or the file) and the reason.
    """
    bound = service.for_folders(state_dir, data_dir / "Mods")
    bound.state_manager.mods_dir.mkdir(parents=True, exist_ok=True)
    record = SettingsWriteRecord()
    # Pinned from the first download until the archives are copied in and their
    # dependencies read: the downloads' eviction passes, this creation's and the active
    # world's, would otherwise be free to delete them (Story 34.3 review)
    with service.cache_eviction.pinned() as pins:
        for planned in plan:
            assert planned.release is not None
            modid = planned.chosen.row.modid
            try:
                planned.archive = await bound.fetch_release(
                    modid, planned.release.release, pins=pins
                )
            except FETCH_FAILURES as error:
                logger.warning(
                    "modpack_world_download_failed",
                    pack=pack_name,
                    modid=modid,
                    error_type=type(error).__name__,
                    error=str(error),
                )
                raise WorldContentsError(
                    MOD_DOWNLOAD_FAILED,
                    f"Could not download {modid} {_version(planned)} from the mod database: "
                    f"{error}",
                ) from error

        mod_config = data_dir / MOD_CONFIG_DIRNAME
        applied = bound.apply_changes(
            [copy_step(p, stamp) for p in plan],
            operation="modpack_world",
            restart_reason=f"A world was made from modpack '{pack_name}'",
            write_settings=(lambda: write_settings(mod_config, files, now=stamp, record=record))
            if files
            else None,
        )
        failed = applied.failed
        if failed is not None and failed.slug is not None:
            planned = plan[len(applied.copied)]
            raise WorldContentsError(
                MOD_INSTALL_FAILED,
                f"Could not install {planned.chosen.row.modid} {_version(planned)}: "
                f"{failed.message}",
            )
        if failed is not None:
            # The settings writer's message names the file: "Could not write the
            # settings file ModConfig/<key>: <reason>"
            raise WorldContentsError(MOD_SETTINGS_FAILED, failed.message)
        # Read while the archives are still pinned in the cache
        report = missing_dependencies(
            bound, [(p.chosen.row.modid, p.archive) for p in plan if p.archive is not None]
        )
    logger.info(
        "modpack_world_installed",
        pack=pack_name,
        mods=len(applied.copied),
        settings_written=len(record.written),
        missing_dependencies=len(report),
    )
    return report
