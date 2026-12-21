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
`open_folder_at` and `open_file_at` do the same below a folder the caller already holds
open, such as a world's `ModConfig` or a folder `os.fwalk` yields (the Story 34.1
export's reads and listing, joined with Story 34.2's).
"""

from __future__ import annotations

import errno
import os
import stat
from collections.abc import Generator, Iterable, Sequence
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
    """A regular file opened by `open_file_under` or `open_file_at`."""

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


def _close_all(fds: Iterable[int]) -> None:
    """Close each descriptor, also after one fails to close; the first failure is
    raised once all were tried."""
    failure: OSError | None = None
    for fd in fds:
        try:
            os.close(fd)
        except OSError as error:
            failure = failure or error
    if failure is not None:
        raise failure


def _open_root(root: Path, *, create: bool) -> int | None:
    """The trusted root, opened by its path; None when it is missing and nothing is to
    be made under it (a missing root is never made)."""
    try:
        return os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    except FileNotFoundError as error:
        if create:
            raise _failed(root.name, error) from error
        return None
    except OSError as error:
        raise _failed(root.name, error) from error


@contextmanager
def open_folder_at(
    folder_fd: int, segments: Sequence[str], *, create: bool = False
) -> Generator[int | None]:
    """The folder `segments[0]/.../segments[-1]` below the open folder `folder_fd`,
    opened one segment at a time, as `open_folder_under` opens them below its root.

    For a caller that already holds a folder opened safely (such as a world's
    `ModConfig`, opened by `open_folder_under`, or a folder `os.fwalk` yields).
    `folder_fd` stays the caller's: it is yielded as is when there are no segments, and
    never closed here; every descriptor opened here is closed when the block ends.

    Error paths (`SafeOpenError.path`) are relative to `folder_fd`: `sub/deeper`.

    Raises:
        SafeOpenError: A segment is a symlink or not a folder, or a folder could not
            be opened or made.
        ValueError: A segment is not a single path segment.
    """
    _check_segments(segments)
    opened: list[int] = []
    try:
        parent = folder_fd
        for index, part in enumerate(segments):
            fd = _open_folder_at(parent, part, "/".join(segments[: index + 1]), create=create)
            if fd is None:
                break
            opened.append(fd)
            parent = fd
        else:
            yield parent
            return
        yield None
    finally:
        _close_all(reversed(opened))


@contextmanager
def open_folder_under(
    root: Path, segments: Sequence[str], *, create: bool = False
) -> Generator[int | None]:
    """The folder `root/segments[0]/.../segments[-1]`, opened one segment at a time.

    `root` is opened by its path; each segment is opened relative to the folder before
    it with `O_DIRECTORY | O_NOFOLLOW`, so no segment is followed through a symlink. With
    no segments, the root itself is yielded. Every descriptor is closed when the block
    ends, the yielded one included (do not close it), also when one fails to close.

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
    root_fd = _open_root(root, create=create)
    if root_fd is None:
        yield None
        return
    try:
        with open_folder_at(root_fd, segments, create=create) as folder_fd:
            yield folder_fd
    finally:
        os.close(root_fd)


def _file_error(shown: str, error: OSError) -> SafeOpenError:
    if error.errno == errno.ELOOP:
        return SafeOpenError(shown, IS_SYMLINK)
    if error.errno == errno.EISDIR:
        return SafeOpenError(shown, IS_A_FOLDER)
    if error.errno == errno.ENXIO:
        # A FIFO opened for writing with O_NONBLOCK and no reader
        return SafeOpenError(shown, IS_NOT_A_REGULAR_FILE)
    return _failed(shown, error)


def _kind_error(shown: str, mode: int) -> SafeOpenError | None:
    """The refusal of an entry that is not a regular file, from its mode; None for one."""
    if stat.S_ISREG(mode):
        return None
    if stat.S_ISLNK(mode):
        return SafeOpenError(shown, IS_SYMLINK)
    if stat.S_ISDIR(mode):
        return SafeOpenError(shown, IS_A_FOLDER)
    return SafeOpenError(shown, IS_NOT_A_REGULAR_FILE)


def _refuse_non_file_at(folder_fd: int, name: str, shown: str) -> None:
    """Refuse an entry that is there and is not a regular file before it is opened, so a
    FIFO or a device is never opened at all (Story 34.1 never opened one, as
    `worldgen_recommendations` reads the operator's file). Only a first check: what is
    opened afterwards is checked again by `fstat`, since the entry can change between.
    An entry that cannot be looked at is left to the open to report."""
    try:
        info = os.stat(name, dir_fd=folder_fd, follow_symlinks=False)
    except OSError:
        return
    refusal = _kind_error(shown, info.st_mode)
    if refusal is not None:
        raise refusal


@contextmanager
def open_file_at(
    folder_fd: int,
    segments: Sequence[str],
    flags: int = os.O_RDONLY,
    *,
    mode: int = 0o644,
    create_folders: bool = False,
) -> Generator[OpenedFile | None]:
    """The regular file `segments[0]/.../segments[-1]` below the open folder
    `folder_fd`, opened as `open_file_under` opens it below its root.

    `folder_fd` stays the caller's and is never closed here. Error paths
    (`SafeOpenError.path`) are relative to it: `sub/a.json`. As there, with `O_CREAT |
    O_EXCL` an entry put there after the first check (even a symlink, a folder or a FIFO)
    is never opened: `os.open` fails with `EEXIST`, a `SafeOpenError` whose `error` is
    that `FileExistsError` and whose reason is "could not be opened: File exists", not
    the entry's kind.

    Raises:
        SafeOpenError: A symlink, a folder or another non-file at the path or on the
            way, or a part of it that could not be opened.
        ValueError: A segment is not a single path segment, or there are none.
    """
    if not segments:
        raise ValueError("No file name")
    _check_segments(segments)
    shown = "/".join(segments)
    with open_folder_at(folder_fd, segments[:-1], create=create_folders) as parent_fd:
        if parent_fd is None:
            yield None
            return
        name = segments[-1]
        _refuse_non_file_at(parent_fd, name, shown)
        try:
            fd = os.open(name, flags | os.O_NOFOLLOW | os.O_NONBLOCK, mode, dir_fd=parent_fd)
        except FileNotFoundError as error:
            if flags & os.O_CREAT:
                raise _failed(shown, error) from error
            fd = None
        except OSError as error:
            raise _file_error(shown, error) from error
        if fd is None:
            yield None
            return
        try:
            try:
                info = os.fstat(fd)
            except OSError as error:
                raise _failed(shown, error) from error
            refusal = _kind_error(shown, info.st_mode)
            if refusal is not None:
                raise refusal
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

    Its folders are opened as `open_folder_under` opens them. An entry already there
    that is not a regular file (a symlink, a folder, a FIFO, a device) is refused
    without being opened; otherwise the file is opened relative to the last folder with
    `flags | O_NOFOLLOW | O_NONBLOCK` (no following a symlink, no waiting on a FIFO put
    there since), then refused unless `fstat` says it is a regular file. The descriptor
    is closed when the block ends.

    With `O_CREAT | O_EXCL` (a working file), any entry at the path refuses the open,
    whatever its kind: one already there is refused by the first check with its kind, but
    one put there after that check (a symlink, a folder, a FIFO raced in) makes `os.open`
    fail with `EEXIST`, which is a `SafeOpenError` whose `error` is the
    `FileExistsError` and whose reason is "could not be opened: File exists", not the
    entry's kind.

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
    root_fd = _open_root(root, create=create_folders)
    if root_fd is None:
        yield None
        return
    try:
        with open_file_at(
            root_fd, segments, flags, mode=mode, create_folders=create_folders
        ) as opened:
            yield opened
    finally:
        os.close(root_fd)
