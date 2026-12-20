"""The files of a game server installation, and their recovery after an interruption.

An install works in `<data>/.server-staging-XXXX/`: it unpacks the new server to `server`,
writes the version into it (`VERSION_MARKER`), moves the live server to `backup`, moves
`server` into its place and records the version in `vsmanager/current_version`. A manager
killed in between leaves the staging directory, and perhaps no live server or the wrong
version on record; `recover_interrupted_install` puts that right when the API starts.

The marker travels with the files, so it says for certain which version a server is. A
Stratum server also carries `BUILD_MARKER`, written before the version marker, and the build
on record (`vsmanager/server_build.json`) follows the version wherever it is written or
corrected (Epic 33 ADR-3 decision 5). No build marker and no record mean vanilla.
Managers up to 0.3.0-rc.1 wrote none. Their servers are known only by `current_version`,
which describes the live server at the time it was written: if a server was moved to a
`backup` after that, the version belongs to that backup and not to the live server.

Files to delete are first renamed to `.server-discard-XXXX`, so a deletion that is itself
interrupted never leaves half a server that looks whole.
"""

import json
import shutil
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import cast

import structlog

from vintagestory_api.config import Settings
from vintagestory_api.models.server import ServerBuild

logger = structlog.get_logger()

STAGING_PREFIX = ".server-staging-"
"""Prefix of an install's working directory."""

DISCARD_PREFIX = ".server-discard-"
"""Prefix of a working directory that is only waiting to be deleted."""

STAGED_SERVER = "server"
"""The new server in a staging directory, until it is moved into place."""

STAGED_BACKUP = "backup"
"""The previous server in a staging directory, while it is being replaced."""

STAGED_REPLACED = "replaced"
"""What a recovery moved out of the live directory to put a server there."""

VERSION_MARKER = ".vsmanager-version"
"""File in a server directory that holds the version of the files beside it."""

BUILD_MARKER = ".vsmanager-build"
"""File in a Stratum server directory that holds its build, as `server_build.json` does."""

BUILD_RECORD = "server_build.json"
"""The installed build on record, in `vsmanager/`; none for vanilla (ADR-3 decision 5)."""

# Required server files to verify installation
REQUIRED_SERVER_FILES = ["VintagestoryServer.dll", "VintagestoryLib.dll"]


def has_required_server_files(directory: Path) -> bool:
    """Whether a directory holds every required server file."""
    return all((directory / name).exists() for name in REQUIRED_SERVER_FILES)


def _version_file(settings: Settings) -> Path:
    return settings.vsmanager_dir / "current_version"


def read_installed_version(settings: Settings) -> str | None:
    """The version on record as installed, or None."""
    return _read_version(_version_file(settings))


def _read_version(path: Path) -> str | None:
    """The version a file holds. None without one, also for a damaged file that is not text:
    the version is then unknown, and must not stop a recovery at every start."""
    if not path.exists():
        return None
    try:
        return path.read_text(encoding="utf-8").strip() or None
    except UnicodeDecodeError:
        logger.warning("version_file_damaged", file=path.name)
        return None


def save_installed_version(settings: Settings, version: str) -> None:
    """Record the installed version, atomically."""
    _write_atomically(_version_file(settings), version)
    logger.info("version_saved", version=version)


def write_version_marker(server_dir: Path, version: str) -> None:
    """Write the version of a complete server into its directory."""
    _write_atomically(server_dir / VERSION_MARKER, version)


def _read_version_marker(server_dir: Path) -> str | None:
    return _read_version(server_dir / VERSION_MARKER)


def _write_atomically(path: Path, text: str) -> None:
    temp = path.with_name(path.name + ".tmp")
    temp.write_text(text)
    temp.rename(path)


@dataclass(frozen=True)
class InstalledBuild:
    """A server's build and the build's own version (Epic 33 ADR-3 decision 5).

    `version` is Stratum's (`1.22.7-stratum.3`) for Stratum and the game's for vanilla; the
    base game version stays in `current_version` for both.
    """

    build: ServerBuild
    version: str | None

    @property
    def is_stratum(self) -> bool:
        return self.build == ServerBuild.STRATUM


def _build_text(build: InstalledBuild) -> str:
    return json.dumps({"build": build.build.value, "version": build.version})


def _read_build(path: Path) -> InstalledBuild | None:
    """The Stratum build a file holds; None without one. A damaged file is logged and read
    as none, so it never stops a start or a recovery."""
    try:
        data: object = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, UnicodeDecodeError, ValueError) as e:
        logger.warning("build_file_damaged", file=path.name, error_type=type(e).__name__)
        return None
    if isinstance(data, dict):
        record = cast(dict[str, object], data)
        build, version = record.get("build"), record.get("version")
        if build == ServerBuild.STRATUM.value and isinstance(version, str) and version:
            return InstalledBuild(ServerBuild.STRATUM, version)
        if build == ServerBuild.VANILLA.value:
            return None
    logger.warning("build_file_damaged", file=path.name, error_type="unexpected_content")
    return None


def _write_build(path: Path, build: InstalledBuild | None) -> None:
    """Write a Stratum build to `path`, or remove `path` for vanilla."""
    if build is None or not build.is_stratum:
        path.unlink(missing_ok=True)
    else:
        _write_atomically(path, _build_text(build))


def write_build_marker(server_dir: Path, build: InstalledBuild | None) -> None:
    """Write the build of a complete server into its directory, before its version marker."""
    _write_build(server_dir / BUILD_MARKER, build)


def read_build_marker(server_dir: Path) -> InstalledBuild | None:
    """The Stratum build a server directory says it is; None for vanilla."""
    return _read_build(server_dir / BUILD_MARKER)


def _build_file(settings: Settings) -> Path:
    return settings.vsmanager_dir / BUILD_RECORD


def read_build_record(settings: Settings) -> InstalledBuild | None:
    """The Stratum build on record; None for vanilla."""
    return _read_build(_build_file(settings))


def save_installed_build(settings: Settings, build: InstalledBuild | None) -> None:
    """Record the installed build, atomically; vanilla removes the record."""
    _write_build(_build_file(settings), build)
    logger.info(
        "build_saved",
        build=(build.build if build is not None else ServerBuild.VANILLA).value,
        build_version=build.version if build is not None else None,
    )


def read_installed_build(settings: Settings) -> InstalledBuild:
    """The installed build: Stratum's record, else vanilla at the recorded version."""
    record = read_build_record(settings)
    if record is not None:
        return record
    return InstalledBuild(ServerBuild.VANILLA, read_installed_version(settings))


def _record_build_of(settings: Settings, server_dir: Path) -> None:
    """Put the build of the server in `server_dir` on record, when the record differs."""
    build = read_build_marker(server_dir)
    if build != read_build_record(settings):
        save_installed_build(settings, build)
        logger.warning(
            "install_recovery_build_corrected",
            build=(build.build if build is not None else ServerBuild.VANILLA).value,
        )


def discard_staging(staging: Path) -> None:
    """Delete a staging directory that is not needed any more. Never raises OSError."""
    if not staging.exists():
        return
    discard = staging.with_name(DISCARD_PREFIX + staging.name.removeprefix(STAGING_PREFIX))
    try:
        staging.rename(discard)
    except OSError as e:
        logger.warning("install_leftover_kept", directory=staging.name, error=str(e))
        return
    _delete(discard)


def discard_failed_staging(staging: Path) -> None:
    """Delete a failed install's staging directory, unless it still holds the old server."""
    if (staging / STAGED_BACKUP).exists():
        logger.error(
            "install_backup_kept",
            directory=staging.name,
            hint="The previous server could not be put back. The next start tries again",
        )
        return
    discard_staging(staging)


def discard_leftovers(settings: Settings) -> None:
    """Delete what earlier installs left. Only call this with a working server in place."""
    try:
        for staging in _directories(settings, STAGING_PREFIX):
            discard_staging(staging)
        _finish_discards(settings)
    except OSError as e:
        logger.warning("install_leftovers_kept", error=str(e))


def _finish_discards(settings: Settings) -> None:
    for discard in _directories(settings, DISCARD_PREFIX):
        _delete(discard)


def _delete(directory: Path) -> None:
    shutil.rmtree(directory, ignore_errors=True)
    if directory.exists():
        logger.warning("install_leftover_kept", directory=directory.name)
    else:
        logger.info("install_leftover_removed", directory=directory.name)


def _directories(settings: Settings, prefix: str) -> list[Path]:
    """The data directory's own directories with this prefix, least recently changed first."""
    found = [
        path
        for path in settings.data_dir.glob(f"{prefix}*")
        if path.is_dir() and not path.is_symlink()
    ]
    return sorted(found, key=lambda path: path.stat().st_mtime_ns)


def recover_interrupted_install(settings: Settings) -> None:
    """Put a working server with the right version in place after an interrupted install.

    Runs once when the API starts, before anything reads the installed version. Decides
    only from the files: without a leftover staging directory nothing was interrupted and
    nothing is touched. The leftovers are deleted once a working server is in place;
    otherwise they stay, with the reason in the log. Never touches `serverdata`.
    """
    try:
        _finish_discards(settings)
        leftovers = _directories(settings, STAGING_PREFIX)
        if not leftovers:
            return
        logger.warning("interrupted_install_found", directories=[p.name for p in leftovers])
        if _ensure_working_server(settings, leftovers):
            discard_leftovers(settings)
    except OSError as e:
        logger.error(
            "install_recovery_failed",
            error_type=type(e).__name__,
            error=str(e),
            hint="Nothing was deleted. The next start tries again",
        )


def _ensure_working_server(settings: Settings, leftovers: list[Path]) -> bool:
    """Make the live server a complete one of known version. False if none can be found."""
    live = settings.server_dir
    recorded = read_installed_version(settings)
    # The servers moved away since the version was recorded, the first one first
    moved = [
        staging / STAGED_BACKUP
        for staging in leftovers
        if (staging / STAGED_BACKUP).is_dir()
        and (recorded is None or _changed_after_version_was_recorded(settings, staging))
    ]

    if has_required_server_files(live):
        version = _read_version_marker(live)
        if version is not None:
            if version != recorded:
                save_installed_version(settings, version)
                logger.warning("install_recovery_version_corrected", version=version, was=recorded)
            _record_build_of(settings, live)
            return True
        if not moved:
            # Nothing replaced this server since its version was recorded. It has no version
            # marker, so no build marker either: it is vanilla
            _record_build_of(settings, live)
            return True

    for source, version in _servers_of_known_version(leftovers, moved, recorded):
        _put_in_place(settings, source, version)
        logger.warning("install_recovery_server_restored", version=version, source=source.name)
        return True

    logger.warning(
        "install_recovery_incomplete",
        installed=has_required_server_files(live),
        reason="no complete server whose version is known was found",
        hint="The files are kept. Installing a version replaces them",
    )
    return False


def _changed_after_version_was_recorded(settings: Settings, staging: Path) -> bool:
    """Whether a server was moved in or out of `staging` since the version was recorded.

    A rename changes the time of the directory it moves from and to.
    """
    return staging.stat().st_mtime_ns > _version_file(settings).stat().st_mtime_ns


def _servers_of_known_version(
    leftovers: list[Path], moved: list[Path], recorded: str | None
) -> Iterator[tuple[Path, str]]:
    """The complete servers in the leftovers whose version is certain, the best one first.

    The server that ran before the install comes first, then one that was ready to be moved
    into place (the marker is written only once it is complete and verified).
    """
    newest_first = leftovers[::-1]
    for staging in newest_first:
        yield from _marked(staging / STAGED_BACKUP)
    # The recorded version describes the first server moved away after it was recorded
    if recorded is not None and moved and has_required_server_files(moved[0]):
        yield moved[0], recorded
    for staging in newest_first:
        yield from _marked(staging / STAGED_SERVER)


def _marked(server: Path) -> Iterator[tuple[Path, str]]:
    version = _read_version_marker(server)
    if version is not None and has_required_server_files(server):
        yield server, version


def _put_in_place(settings: Settings, source: Path, version: str) -> None:
    """Make `source` the live server and record its version.

    The marker is written first and the version and build last, so a kill at any point leaves
    files the next start can decide from. An incomplete or unknown live server is moved into the
    staging directory, which is deleted only after everything here worked.
    """
    live = settings.server_dir
    if _read_version_marker(source) != version:
        write_version_marker(source, version)
    replaced: Path | None = None
    if live.exists():
        try:
            live.rmdir()
        except OSError:  # Not empty
            replaced = source.with_name(STAGED_REPLACED)
            live.rename(replaced)
    try:
        source.rename(live)
    except OSError:
        if replaced is not None:
            replaced.rename(live)
        raise
    save_installed_version(settings, version)
    _record_build_of(settings, live)
