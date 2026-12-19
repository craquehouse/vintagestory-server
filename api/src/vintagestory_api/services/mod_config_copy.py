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


class ModConfigCopyError(Exception):
    """A mod settings file could not be copied; the files before it were."""

    def __init__(self, copied: int, path: Path, error: OSError) -> None:
        super().__init__(
            f"Could not copy the mod settings file {path.name}: {error.strerror or error}"
        )
        self.copied = copied


def copy_mod_config(source: Path, target: Path) -> int:
    """Copy every regular file under `source` to the same path under `target`.

    Each file is written to a working file in its target folder and renamed over the
    target, so a crash never leaves half a file. Files only in `target` are kept.
    Symlinks (files or folders) are skipped and logged, so nothing outside `source` is
    read. A missing `source` copies nothing.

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
            destination = into / name
            working = destination.with_name(destination.name + WORKING_SUFFIX)
            try:
                into.mkdir(parents=True, exist_ok=True)
                shutil.copy2(path, working)
                working.replace(destination)
            except OSError as e:
                working.unlink(missing_ok=True)
                raise ModConfigCopyError(copied, path, e) from e
            copied += 1
    logger.info("mod_config_copied", source=str(source), target=str(target), files=copied)
    return copied
