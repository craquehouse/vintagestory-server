"""Durable file writes: a temporary file, fsync, replace, fsync of the directory.

Shared by the config history (Story 23.6) and the worlds registry (Story 31.2). Files are
created with mode 0600: what they hold is for the manager only.
"""

from __future__ import annotations

import os
import secrets
from pathlib import Path

import structlog

logger = structlog.get_logger()

FILE_MODE = 0o600
"""Readable by the manager only (Story 23.6 review M2)."""


def create_file(path: Path, data: bytes) -> None:
    """Create `path` exclusively with mode 0600 and write `data` durably."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, FILE_MODE)
    try:
        view = memoryview(data)
        while view:
            view = view[os.write(fd, view) :]
        os.fsync(fd)
    finally:
        os.close(fd)


def sync_directory(directory: Path, *, event: str) -> None:
    """Make a create, replace or delete in `directory` durable.

    A failure is logged as `event` and not raised: the change is in place by then, so it
    is no reason to report it as failed.
    """
    try:
        fd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError as e:
        logger.warning(event, errno=e.errno)


def write_atomically(path: Path, data: bytes, *, event: str) -> None:
    """Write through a temporary file in the same directory, then replace.

    Args:
        path: The file to replace.
        data: Its new content.
        event: The log event if the directory cannot be synced afterwards.

    Raises:
        OSError: The file could not be written; it is unchanged and no temporary is left.
    """
    temp = path.parent / f".{path.name}.{secrets.token_hex(6)}.tmp"
    try:
        create_file(temp, data)
        os.replace(temp, path)
    except OSError:
        temp.unlink(missing_ok=True)
        raise
    sync_directory(path.parent, event=event)
