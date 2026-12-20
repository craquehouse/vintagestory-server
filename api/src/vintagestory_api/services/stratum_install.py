"""Putting a Stratum server together in an install's staging folder (Story 33.4).

Epic 33 ADR-3 decisions 3 and 4: the release's linux-x64 zip is downloaded and checked
against GitHub's sha256 digest, unpacked, and `StratumServer --stratum-prepare-only` is run
in it. Prepare downloads the base game from the vintagestory hosts, lays it out and writes
Stratum's patched files over it, all inside its own folder (Story 33.0). The prepared folder
must hold the game's two required files and a `.stratum-base` naming the base version; then
`.vanilla-cache/` (read only when the base is installed again) and the empty `Data/` the
launcher makes without `--dataPath` are removed. Nothing here touches the live server.
"""

import asyncio
import hashlib
import shutil
import stat
import zipfile
import zlib
from collections.abc import Callable
from pathlib import Path, PurePosixPath
from typing import IO

import httpx
import structlog

from vintagestory_api.config import Settings
from vintagestory_api.services.install_errors import StratumChecksumError, StratumInstallError
from vintagestory_api.services.install_recovery import REQUIRED_SERVER_FILES
from vintagestory_api.services.mod_releases import ReleaseAsset
from vintagestory_api.services.stratum_releases import GITHUB_HEADERS
from vintagestory_api.services.worlds import MAIN_WORLD_ID, WORLDS_DIRNAME, world_for

logger = structlog.get_logger()

STRATUM_LAUNCHER = "StratumServer"
"""Stratum's launcher: a framework-dependent single-file apphost in the server folder."""

STRATUM_BASE_MARKER = ".stratum-base"
"""Written by prepare: the base game version the folder holds."""

VANILLA_CACHE = ".vanilla-cache"
"""Prepare's copy of the base game archive; 369 MB, not needed after prepare."""

DEFAULT_DATA_FOLDER = "Data"
"""The data folder the launcher makes when run without `--dataPath`."""

STRATUM_PREPARE_TIMEOUT_SECONDS = 300.0
"""Prepare took about 24 s in the image (Story 33.0); this leaves room for a slow download."""

PREPARE_ARGUMENTS = ("--stratum-prepare-only", "--stratum-no-banner")

START_ARGUMENTS = ("--stratum-skip-bootstrap", "--stratum-no-banner")
"""Before `--dataPath`: never download, never rewrite the install (ADR-3 decision 6)."""

ASSET_FILE_NAME = "stratum-linux-x64.zip"
"""The download's name in the staging folder; never the name GitHub gives."""

MAX_UNPACKED_BYTES = 1024**3
"""The zip unpacks to about 20 MB; anything near this is not a Stratum release."""

UNPACK_CHUNK_BYTES = 1024 * 1024

SERVER_ROLES_FILE = "serverroles.json"
SERVER_ROLES_BACKUP = "serverroles.json.bak"

STRATUM_WORLD_FILES = frozenset(
    {"stratum.json", "stratum-commands.json", "stratum-performance.json", SERVER_ROLES_FILE}
)
"""What Stratum writes into each world's data folder on its first start (Story 33.0). The
manager writes none of them; whether it should turn off Stratum's anonymous stats reporting
in `stratum.json` is open for the maintainer (ADR-3 decision 6)."""


async def download_asset(
    client: httpx.AsyncClient,
    asset: ReleaseAsset,
    dest_dir: Path,
    timeout: httpx.Timeout,
    on_progress: Callable[[int], None],
) -> tuple[Path, str]:
    """Stream the asset into `dest_dir`, hashing it as it arrives.

    Returns:
        The file and its sha256 in hex.

    Raises:
        httpx.HTTPError: The download failed or stalled.
    """
    path = dest_dir / ASSET_FILE_NAME
    sha256 = hashlib.sha256()
    logger.info("downloading_stratum", asset=asset.name, url=asset.download_url)
    async with client.stream(
        "GET", asset.download_url, headers=GITHUB_HEADERS, timeout=timeout, follow_redirects=True
    ) as response:
        response.raise_for_status()
        # A missing or malformed length only means the progress is unknown
        declared = response.headers.get("content-length", "")
        total = int(declared) if declared.isascii() and declared.isdigit() else 0
        downloaded = 0
        with path.open("wb") as f:
            async for chunk in response.aiter_bytes(chunk_size=65536):
                f.write(chunk)
                sha256.update(chunk)
                downloaded += len(chunk)
                if total > 0:
                    on_progress(min(downloaded * 100 // total, 100))
    logger.info("stratum_download_complete", size=downloaded)
    return path, sha256.hexdigest()


def verify_digest(actual_sha256: str, digest: str | None) -> None:
    """Check the download against GitHub's `sha256:<hex>` digest (ADR-3 decision 3).

    Raises:
        StratumChecksumError: No digest, another algorithm, or a mismatch.
    """
    if digest is None:
        raise StratumChecksumError(
            "The Stratum release publishes no checksum for its download, so it was not installed."
        )
    algorithm, _, expected = digest.partition(":")
    if algorithm.lower() != "sha256" or not expected:
        raise StratumChecksumError(
            f"The Stratum release's checksum is not a sha256 ({algorithm}), so the download "
            "could not be checked."
        )
    if expected.lower() != actual_sha256:
        logger.warning("stratum_checksum_mismatch", expected=expected, actual=actual_sha256)
        raise StratumChecksumError("Downloaded Stratum file checksum verification failed")
    logger.info("stratum_checksum_verified")


def unpack(zip_path: Path, server_dir: Path) -> None:
    """Unpack the zip into `server_dir`, member by member, and make the launcher runnable.

    Refuses absolute names, `..`, links, encrypted members and a zip that unpacks to more
    than MAX_UNPACKED_BYTES: the sizes the zip declares are checked first, and the bytes
    actually written are counted as well, so a zip that lies about its sizes is stopped
    too. The zip is deleted afterwards.

    Raises:
        StratumInstallError: The zip is damaged or unsafe, or holds no launcher.
    """
    damaged = StratumInstallError("The downloaded Stratum archive is damaged. Try again.")
    server_dir.mkdir(parents=True, exist_ok=True)
    root = server_dir.resolve()
    written = 0
    try:
        with zipfile.ZipFile(zip_path) as archive:
            members = archive.infolist()
            if sum(m.file_size for m in members) > MAX_UNPACKED_BYTES:
                logger.warning("stratum_archive_too_large", declared=True)
                raise damaged
            for member in members:
                target = _member_target(member, root)
                if target is None:
                    logger.warning("stratum_archive_member_refused", member=member.filename)
                    raise damaged
                if member.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                    continue
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(member) as source, target.open("wb") as out:
                    written += copy_bounded(source, out, MAX_UNPACKED_BYTES - written)
                if written > MAX_UNPACKED_BYTES:
                    logger.warning("stratum_archive_too_large", declared=False)
                    raise damaged
    # RuntimeError: an encrypted member; zlib.error: a damaged compressed stream
    except (zipfile.BadZipFile, zipfile.LargeZipFile, EOFError, RuntimeError, zlib.error) as e:
        logger.warning("stratum_archive_damaged", error_type=type(e).__name__, error=str(e))
        raise damaged from e
    zip_path.unlink()
    launcher = server_dir / STRATUM_LAUNCHER
    if not launcher.is_file():
        raise StratumInstallError(
            f"The Stratum download holds no {STRATUM_LAUNCHER}, so it cannot be installed."
        )
    launcher.chmod(launcher.stat().st_mode | stat.S_IXUSR)


def copy_bounded(source: IO[bytes], out: IO[bytes], limit: int) -> int:
    """Copy `source` to `out` in chunks, writing at most `limit` bytes.

    Returns:
        The bytes read: above `limit` when the copy stopped because there was more.
    """
    copied = 0
    while chunk := source.read(UNPACK_CHUNK_BYTES):
        copied += len(chunk)
        if copied > limit:
            break
        out.write(chunk)
    return copied


def _member_target(member: zipfile.ZipInfo, root: Path) -> Path | None:
    """Where a zip member goes inside `root`; None for a name or kind that is refused."""
    name = PurePosixPath(member.filename.replace("\\", "/"))
    mode = member.external_attr >> 16
    if name.is_absolute() or ".." in name.parts or not name.parts or stat.S_ISLNK(mode):
        return None
    target = (root / name).resolve()
    if target == root or not target.is_relative_to(root):
        return None
    return target


async def prepare(server_dir: Path, base_version: str, timeout: float) -> None:
    """Run prepare in `server_dir`, then check and tidy what it made (ADR-3 decision 4).

    Its output goes into the manager's log line by line.

    Raises:
        StratumInstallError: It could not run, exited non-zero, took longer than `timeout`,
            or left the folder without a required file or with another base version.
    """
    launcher = server_dir / STRATUM_LAUNCHER
    logger.info("preparing_stratum", base_version=base_version, timeout=timeout)
    try:
        process = await asyncio.create_subprocess_exec(
            str(launcher),
            *PREPARE_ARGUMENTS,
            cwd=str(server_dir),
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            limit=1024 * 1024,
        )
    except OSError as e:
        logger.error("stratum_prepare_not_run", error_type=type(e).__name__, error=str(e))
        raise StratumInstallError(
            "Stratum could not be run to prepare the server. See the manager's log."
        ) from e

    async def log_output() -> None:
        assert process.stdout is not None
        async for line in process.stdout:
            logger.info("stratum_prepare_output", line=line.decode(errors="replace").rstrip())

    try:
        await asyncio.wait_for(asyncio.gather(log_output(), process.wait()), timeout)
    except TimeoutError:
        process.kill()
        await process.wait()
        raise StratumInstallError(
            f"Preparing Stratum took longer than {int(timeout)} seconds, so it was stopped. "
            "Check the network connection and try again."
        ) from None
    except ValueError as e:
        # A line longer than the reader's limit
        process.kill()
        await process.wait()
        raise StratumInstallError(
            "Preparing Stratum printed output that could not be read. See the manager's log."
        ) from e

    if process.returncode != 0:
        logger.error("stratum_prepare_failed", returncode=process.returncode)
        raise StratumInstallError(
            f"Preparing Stratum failed (exit code {process.returncode}). See the manager's log."
        )
    _check_prepared(server_dir, base_version)
    logger.info("stratum_prepared", base_version=base_version)


def _check_prepared(server_dir: Path, base_version: str) -> None:
    missing = [name for name in REQUIRED_SERVER_FILES if not (server_dir / name).is_file()]
    if missing:
        raise StratumInstallError(
            f"Preparing Stratum left out {', '.join(missing)}, so it was not installed."
        )
    try:
        prepared_base = (server_dir / STRATUM_BASE_MARKER).read_text(encoding="utf-8").strip()
    except OSError, UnicodeDecodeError:
        prepared_base = None
    if prepared_base != base_version:
        logger.error("stratum_prepare_wrong_base", expected=base_version, found=prepared_base)
        raise StratumInstallError(
            f"Preparing Stratum did not install Vintage Story {base_version}, so it was not "
            "installed."
        )


def tidy(server_dir: Path) -> None:
    """Remove `.vanilla-cache/` and an empty `Data/` from a prepared folder."""
    cache = server_dir / VANILLA_CACHE
    if cache.is_symlink() or cache.is_file():
        cache.unlink()
    elif cache.is_dir():
        shutil.rmtree(cache)
    data = server_dir / DEFAULT_DATA_FOLDER
    if data.is_dir() and not data.is_symlink():
        try:
            data.rmdir()
        except OSError:
            logger.warning("stratum_data_folder_kept", reason="not_empty")


def world_data_dirs(settings: Settings) -> list[Path]:
    """Every world's data folder on disk: `serverdata`, then each folder in `worlds/`.

    Read from the disk rather than the registry, so a world is not missed while
    `worlds.json` cannot be used; folders being created (`.incoming-*`) are left out.
    """
    folders = [world_for(settings, MAIN_WORLD_ID).data_dir]
    worlds = settings.data_dir / WORLDS_DIRNAME
    if worlds.is_dir():
        folders += sorted(
            entry
            for entry in worlds.iterdir()
            if entry.is_dir() and not entry.is_symlink() and not entry.name.startswith(".")
        )
    return folders


def set_aside_server_roles(settings: Settings) -> list[Path]:
    """Rename each world's `serverroles.json` to `serverroles.json.bak` (ADR-3 decision 8).

    For a switch from vanilla to Stratum only: Stratum's `serverroles.json` wins over the
    roles in `serverconfig.json`, so one left from an earlier Stratum install would undo
    roles changed under vanilla since. Without it Stratum rebuilds the file from
    `serverconfig.json`. An older `.bak` is replaced.

    Returns:
        The files renamed, as their new paths.

    Raises:
        OSError: A rename failed; those before it are done, which vanilla does not mind.
    """
    renamed: list[Path] = []
    for folder in world_data_dirs(settings):
        roles = folder / SERVER_ROLES_FILE
        if not roles.is_file() or roles.is_symlink():
            continue
        backup = folder / SERVER_ROLES_BACKUP
        roles.replace(backup)
        renamed.append(backup)
        logger.info("server_roles_set_aside", world_folder=folder.name)
    return renamed
