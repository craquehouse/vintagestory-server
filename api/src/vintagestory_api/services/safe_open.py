"""Opening a path under a trusted folder without following a symlink on the way.

Story 34.2 review: a settings file under a world's `ModConfig` is read (Story 34.2's
preview) and written (Story 34.3's import) only through folders that are not symlinks
(Epic 34 ADR-3 decision 6, as `copy_mod_config` refuses symlinked folders). Checking each
folder by path and then opening the file leaves a gap in which a folder can be swapped
for a symlink. Here each segment is opened relative to the folder opened before it, with
`O_NOFOLLOW`, so what is checked is what is used: a folder swapped afterwards changes
nothing for the open file descriptors.

The root folder itself is trusted (a world's data folder from the settings) and opened
by its path; every segment below it is opened one at a time with `dir_fd`.
"""

from __future__ import annotations

import errno
import os
import stat
from collections.abc import Generator, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

_FOLDER_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
_FOLDER_MODE = 0o755

IS_SYMLINK = "is a symlink"
IS_NOT_A_FOLDER = "is not a folder"
IS_A_FOLDER = "is a folder"
IS_NOT_A_REGULAR_FILE = "is not a regular file"


class SafeOpenError(Exception):
    """A path under the root cannot be opened safely, or cannot be opened at all.

    Attributes:
        path: The path as the admin knows it: the segments up to the one that failed,
            joined by `/` (`ModConfig/sub`); the root's name when the root failed.
        reason: `IS_SYMLINK`, `IS_NOT_A_FOLDER`, `IS_A_FOLDER`, `IS_NOT_A_REGULAR_FILE`,
            or `could not be opened: <the OS's reason>`.
        error: The OS error behind a `could not be opened` reason; None for the others.
    """

    def __init__(self, path: str, reason: str, error: OSError | None = None) -> None:
        self.path = path
        self.reason = reason
        self.error = error
        super().__init__(f"{path} {reason}")


@dataclass(frozen=True)
class OpenedFile:
    """A regular file opened by `open_file_under`."""

    fd: int
    """Closed when the `with` block ends: do not close it, and wrap it only with
    `os.fdopen(fd, ..., closefd=False)`."""
    info: os.stat_result
    """`os.fstat` of the open file, taken once it was opened."""


def _check_segments(segments: Sequence[str]) -> None:
    for part in segments:
        if part in ("", ".", "..") or "/" in part or "\0" in part:
            raise ValueError(f"Not a single path segment: {part!r}")


def _failed(shown: str, error: OSError) -> SafeOpenError:
    return SafeOpenError(shown, f"could not be opened: {error.strerror or error}", error)


def _folder_error(parent_fd: int, name: str, shown: str, error: OSError) -> SafeOpenError:
    """What a failed folder open means, from its errno.

    A symlink is `ELOOP` on macOS but `ENOTDIR` on Linux (`O_DIRECTORY` is checked before
    `O_NOFOLLOW`), where a file is `ENOTDIR` too; those two are told apart by the entry's
    own `lstat` relative to the open parent, never by a path.
    """
    if error.errno == errno.ELOOP:
        return SafeOpenError(shown, IS_SYMLINK)
    if error.errno == errno.ENOTDIR:
        try:
            info = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
        except OSError:
            return SafeOpenError(shown, IS_NOT_A_FOLDER)
        return SafeOpenError(shown, IS_SYMLINK if stat.S_ISLNK(info.st_mode) else IS_NOT_A_FOLDER)
    return _failed(shown, error)


def _open_folder_at(parent_fd: int, name: str, shown: str, *, create: bool) -> int | None:
    """The folder `name` of the open folder, opened without following a symlink; None
    when it is missing and `create` is false."""
    try:
        return os.open(name, _FOLDER_FLAGS, dir_fd=parent_fd)
    except FileNotFoundError:
        if not create:
            return None
    except OSError as error:
        raise _folder_error(parent_fd, name, shown, error) from error
    try:
        os.mkdir(name, _FOLDER_MODE, dir_fd=parent_fd)
    except FileExistsError:
        pass  # Made meanwhile: the open below checks what it is
    except OSError as error:
        raise _failed(shown, error) from error
    try:
        return os.open(name, _FOLDER_FLAGS, dir_fd=parent_fd)
    except OSError as error:
        raise _folder_error(parent_fd, name, shown, error) from error


@contextmanager
def open_folder_under(
    root: Path, segments: Sequence[str], *, create: bool = False
) -> Generator[int | None]:
    """The folder `root/segments[0]/.../segments[-1]`, opened one segment at a time.

    `root` is opened by its path; each segment is opened relative to the folder before
    it with `O_DIRECTORY | O_NOFOLLOW`, so no segment is followed through a symlink. With
    no segments, the root itself is yielded. Every descriptor is closed when the block
    ends, the yielded one included (do not close it).

    Args:
        root: The trusted folder, such as a world's data folder.
        segments: Folder names below it, such as `["ModConfig", "carryon"]`.
        create: Make each missing folder (mode 0o755 before the umask) instead of
            yielding None.

    Yields:
        The open folder's descriptor, for `dir_fd=` calls; None when the root or a
        segment is missing and `create` is false.

    Raises:
        SafeOpenError: A segment is a symlink or not a folder, or a folder could not
            be opened or made.
        ValueError: A segment is not a single path segment (empty, `.`, `..`, or has
            `/` or NUL).
    """
    _check_segments(segments)
    opened: list[int] = []
    try:
        try:
            opened.append(os.open(root, os.O_RDONLY | os.O_DIRECTORY))
        except FileNotFoundError as error:
            if create:
                raise _failed(root.name, error) from error
            yield None
            return
        except OSError as error:
            raise _failed(root.name, error) from error
        for index, part in enumerate(segments):
            fd = _open_folder_at(opened[-1], part, "/".join(segments[: index + 1]), create=create)
            if fd is None:
                yield None
                return
            opened.append(fd)
        yield opened[-1]
    finally:
        for fd in reversed(opened):
            os.close(fd)


def _file_error(shown: str, error: OSError) -> SafeOpenError:
    if error.errno == errno.ELOOP:
        return SafeOpenError(shown, IS_SYMLINK)
    if error.errno == errno.EISDIR:
        return SafeOpenError(shown, IS_A_FOLDER)
    if error.errno == errno.ENXIO:
        # A FIFO opened for writing with O_NONBLOCK and no reader
        return SafeOpenError(shown, IS_NOT_A_REGULAR_FILE)
    return _failed(shown, error)


@contextmanager
def open_file_at(
    folder_fd: int, name: str, shown: str, flags: int = os.O_RDONLY, *, mode: int = 0o644
) -> Generator[OpenedFile | None]:
    """The regular file `name` in the open folder `folder_fd`, opened with
    `flags | O_NOFOLLOW | O_NONBLOCK` (no following a symlink, no waiting on a FIFO), then
    refused unless `fstat` says it is a regular file. The descriptor is closed when the
    block ends. `shown` is the path as the admin knows it, for errors.

    Story 34.3 opens a settings file's old copy and its working file with it, in the folder
    `open_folder_under` opened, so both are in the folder that was checked.

    Yields:
        The open file and its `fstat`; None when it is missing and `flags` has no
        `O_CREAT`.

    Raises:
        SafeOpenError: A symlink, a folder or another non-file at the name, or it could
            not be opened.
    """
    try:
        fd = os.open(name, flags | os.O_NOFOLLOW | os.O_NONBLOCK, mode, dir_fd=folder_fd)
    except FileNotFoundError as error:
        if flags & os.O_CREAT:
            raise _failed(shown, error) from error
        yield None
        return
    except OSError as error:
        raise _file_error(shown, error) from error
    try:
        try:
            info = os.fstat(fd)
        except OSError as error:
            raise _failed(shown, error) from error
        if not stat.S_ISREG(info.st_mode):
            kind = IS_A_FOLDER if stat.S_ISDIR(info.st_mode) else IS_NOT_A_REGULAR_FILE
            raise SafeOpenError(shown, kind)
        yield OpenedFile(fd=fd, info=info)
    finally:
        os.close(fd)


@contextmanager
def open_file_under(
    root: Path,
    segments: Sequence[str],
    flags: int = os.O_RDONLY,
    *,
    mode: int = 0o644,
    create_folders: bool = False,
) -> Generator[OpenedFile | None]:
    """The regular file `root/segments[0]/.../segments[-1]`, opened safely.

    Its folders are opened as `open_folder_under` opens them; the file is opened
    relative to the last with `flags | O_NOFOLLOW | O_NONBLOCK` (no following a symlink,
    no waiting on a FIFO), then refused unless `fstat` says it is a regular file. The
    descriptor is closed when the block ends.

    Args:
        root: The trusted folder, such as a world's data folder.
        segments: The folders below it and the file's name last, such as
            `["ModConfig", "carryon", "config.json"]`.
        flags: `os.open` flags, such as `os.O_RDONLY` or
            `os.O_WRONLY | os.O_CREAT | os.O_EXCL`.
        mode: The new file's mode with `O_CREAT`, before the umask.
        create_folders: Make the missing folders on the way.

    Yields:
        The open file and its `fstat`; None when it (or a folder on the way) is missing
        and neither `O_CREAT` nor `create_folders` makes it.

    Raises:
        SafeOpenError: A symlink, a folder or another non-file at the path or on the
            way, or a part of it that could not be opened.
        ValueError: A segment is not a single path segment, or there are none.
    """
    if not segments:
        raise ValueError("No file name")
    _check_segments(segments)
    shown = "/".join(segments)
    with open_folder_under(root, segments[:-1], create=create_folders) as folder_fd:
        if folder_fd is None:
            yield None
            return
        with open_file_at(folder_fd, segments[-1], shown, flags, mode=mode) as opened:
            yield opened
