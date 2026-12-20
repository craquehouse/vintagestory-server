"""Copying one world's mod settings (`ModConfig/`) over another's (Story 32.4).

Epic 32 ADR-4 decision 3: the source's files overwrite the target's and none is deleted.
"""

from __future__ import annotations

import os
import shutil
from pathlib import Path

import structlog

logger = structlog.get_logger()

WORKING_SUFFIX = ".vsm-tmp"
"""The working copy's suffix, as the mod file operations use (mod_file_recovery)."""


class ModSettingsWriteError(Exception):
    """Mod settings files could not all be written; `copied` were written before it.

    What `ModService.apply_changes` reports as a settings failure (Story 34.3): a copy of
    another world's `ModConfig` (Story 32.4) or a modpack's chosen settings files.
    """

    def __init__(self, copied: int, message: str) -> None:
        super().__init__(message)
        self.copied = copied


class ModConfigCopyError(ModSettingsWriteError):
    """A mod settings file could not be copied; the files before it were."""

    def __init__(self, copied: int, path: Path, error: OSError) -> None:
        super().__init__(
            copied, f"Could not copy the mod settings file {path.name}: {error.strerror or error}"
        )


def _symlinked_folder(target: Path, into: Path) -> Path | None:
    """The first folder from `target` down to `into` that is a symlink, if any."""
    folder = target
    for part in (None, *into.relative_to(target).parts):
        if part is not None:
            folder = folder / part
        if folder.is_symlink():
            return folder
    return None


def _copy_file(path: Path, working: Path) -> None:
    """Copy `path` to `working`, which is created anew: never written through a symlink.

    A working file left by an earlier copy is removed first; `x` mode (O_EXCL) then
    refuses to open whatever takes its name meanwhile, a symlink included.
    """
    working.unlink(missing_ok=True)
    with path.open("rb") as reader, working.open("xb") as writer:
        shutil.copyfileobj(reader, writer)
    shutil.copystat(path, working)


def copy_mod_config(source: Path, target: Path) -> int:
    """Copy every regular file under `source` to the same path under `target`.

    Each file is written to a working file in its target folder and renamed over the
    target, so a crash never leaves half a file. Files only in `target` are kept.
    Symlinks (files or folders) are skipped and logged, on both sides: nothing outside
    `source` is read and nothing outside `target` is written. A missing `source` copies
    nothing.

    Returns:
        The number of files copied.

    Raises:
        ModConfigCopyError: A file could not be read or written; files copied before it
            stay, and the error says how many.
    """
    if not source.is_dir() or source.is_symlink():
        return 0
    copied = 0
    for folder, dirnames, filenames in os.walk(source):
        here = Path(folder)
        # os.walk does not follow folder symlinks; say that it skipped them
        for name in sorted(dirnames):
            if (here / name).is_symlink():
                logger.warning("mod_config_copy_skipped", path=str(here / name), reason="symlink")
        dirnames.sort()
        into = target / here.relative_to(source)
        for name in sorted(filenames):
            path = here / name
            if path.is_symlink() or not path.is_file():
                logger.warning("mod_config_copy_skipped", path=str(path), reason="not a file")
                continue
            linked = _symlinked_folder(target, into)
            if linked is not None:
                logger.warning(
                    "mod_config_copy_skipped", path=str(path), reason=f"{linked} is a symlink"
                )
                continue
            destination = into / name
            working = destination.with_name(destination.name + WORKING_SUFFIX)
            try:
                into.mkdir(parents=True, exist_ok=True)
                _copy_file(path, working)
                working.replace(destination)
            except OSError as e:
                _remove_working(working)
                raise ModConfigCopyError(copied, path, e) from e
            copied += 1
    logger.info("mod_config_copied", source=str(source), target=str(target), files=copied)
    return copied


def _remove_working(working: Path) -> None:
    """Remove a failed copy's working file; a failure here is logged, never raised.

    The copy's own error is what the caller reports: when the target folder could not
    be made (a file in its place), removing the working file fails too.
    """
    try:
        working.unlink(missing_ok=True)
    except OSError as e:
        logger.warning("mod_config_copy_working_file_left", path=str(working), error=str(e))
