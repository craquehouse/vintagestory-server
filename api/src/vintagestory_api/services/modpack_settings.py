"""Writing a modpack's chosen settings files under a world's `ModConfig` (Story 34.3).

Epic 34 ADR-3 decision 6 (FR441): each chosen file is written only after its sha256
matches its text and its key is confined to `ModConfig`; the path is built from the key's
segments only; nothing is read or written through a symlink; each file is written
atomically; an overwritten file is first copied under
`ModConfig/.modpack-backup-<UTC timestamp>/`, keeping its relative path; nothing is
deleted.

Two parts, so that an import refuses before anything changes:

- `check_settings` runs before the import changes anything, mods included: a digest that
  does not match (`MODPACK_SETTING_MISMATCH`) or a path that cannot be written safely
  (`MODPACK_SETTING_PATH`) refuses the whole import.
- `write_settings` runs after the mod changes. It opens every folder one segment at a
  time, relative to its parent's open descriptor and with `O_NOFOLLOW`, so a folder
  swapped for a symlink after the checks cannot redirect a write or a backup; it creates
  the working file with `O_CREAT | O_EXCL | O_NOFOLLOW` and renames it over the target
  within the same folder descriptor.

Both take a `ModConfig` path, not the active world: Story 34.4 writes a new world's.
As RiftLauncher's apply (`rift:src/ipc/handlers/modConfigs.ts`), a file that already holds
the pack's bytes is left as it is, and the backup folder is made only when a file is
really overwritten, with each copy checked against the bytes it replaces.
"""

from __future__ import annotations

import hashlib
import os
import stat
from collections.abc import Generator, Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path

import structlog

from vintagestory_api.models.modpack import (
    ModpackRuleError,
    ModpackSetting,
    check_setting_key,
    text_utf8_bytes,
)
from vintagestory_api.services.mod_config_copy import WORKING_SUFFIX, ModSettingsWriteError
from vintagestory_api.services.modpack_format import (
    ModpackSettingMismatchError,
    ModpackSettingPathError,
)

logger = structlog.get_logger()

BACKUP_PREFIX = ".modpack-backup-"
"""The backup folder's name before its UTC timestamp, inside `ModConfig` (ADR-3 d. 6)."""

BACKUP_TIMESTAMP = "%Y%m%dT%H%M%SZ"
"""The timestamp's form: no colon, so the name is valid on every file system."""

_CHUNK = 1024 * 1024
_FOLDER_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
_READ_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC
_CREATE_FLAGS = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC


def _field(key: str) -> str:
    return f'settings["{key}"]'


def _shown(mod_config: Path, key_or_parts: str | Sequence[str]) -> str:
    """A path as the admin knows it: `ModConfig/...`."""
    parts = key_or_parts.split("/") if isinstance(key_or_parts, str) else key_or_parts
    return "/".join((mod_config.name, *parts))


# --- Before anything changes


def _check_path(mod_config: Path, key: str) -> None:
    """Refuse a key whose file cannot be written safely under `mod_config` now.

    Raises:
        ModpackSettingPathError: `ModConfig` or a folder on the way is a symlink or not a
            folder, or the file's place holds a symlink, a folder or another non-file.
    """
    segments = key.split("/")
    for depth in range(len(segments)):
        folder = mod_config.joinpath(*segments[:depth])
        if folder.is_symlink():
            raise ModpackSettingPathError(
                f"{_shown(mod_config, segments[:depth])} is a symlink, so the settings file "
                f"{key} would be written outside ModConfig",
                field=_field(key),
            )
        if not folder.exists():
            return
        if not folder.is_dir():
            raise ModpackSettingPathError(
                f"{_shown(mod_config, segments[:depth])} is not a folder, so the settings "
                f"file {key} cannot be written",
                field=_field(key),
            )
    target = mod_config.joinpath(*segments)
    try:
        info = target.lstat()
    except FileNotFoundError:
        return
    except OSError as error:
        raise ModpackSettingPathError(
            f"{_shown(mod_config, key)} cannot be read: {error.strerror or error}",
            field=_field(key),
        ) from error
    if stat.S_ISLNK(info.st_mode):
        raise ModpackSettingPathError(
            f"{_shown(mod_config, key)} is a symlink; it is not written through",
            field=_field(key),
        )
    if not stat.S_ISREG(info.st_mode):
        kind = "a folder" if stat.S_ISDIR(info.st_mode) else "not a regular file"
        raise ModpackSettingPathError(
            f"{_shown(mod_config, key)} is {kind}, so the settings file cannot be written",
            field=_field(key),
        )


def check_settings(
    mod_config: Path, settings: Mapping[str, ModpackSetting], keys: Sequence[str]
) -> list[tuple[str, ModpackSetting]]:
    """The chosen settings files, sorted by key, once each is safe to write.

    The keys must be in `settings` (the caller refuses others). Each key is checked again
    with RiftLauncher's key rules (relative, `/`-separated, no `.`, `..` or empty segment,
    a `.json` file), its digest against its text, and its path under `mod_config` (as
    the preview reads it: no symlink or non-folder on the way, no symlink or folder in
    the file's place). Changes nothing.

    Raises:
        ModpackSettingMismatchError: A digest is not that of its text's UTF-8 bytes.
        ModpackSettingPathError: A key would leave `ModConfig`, or cannot be written
            safely.
    """
    chosen: list[tuple[str, ModpackSetting]] = []
    for key in sorted(keys):
        setting = settings[key]
        try:
            check_setting_key(key)
        except ModpackRuleError as error:
            raise ModpackSettingPathError(
                f"The settings key {key!r} is not a path inside ModConfig: {error.message}",
                field=_field(key),
            ) from error
        if not setting.digest_matches():
            raise ModpackSettingMismatchError(
                f"The sha256 of the settings file {key} is not the digest of its text",
                field=_field(key),
            )
        _check_path(mod_config, key)
        chosen.append((key, setting))
    return chosen


# --- Writing


@dataclass(frozen=True)
class SettingFailure:
    key: str
    message: str


@dataclass
class SettingsWriteRecord:
    """What `write_settings` did, filled in as it goes (so a failure keeps what was done)."""

    written: list[str] = field(default_factory=lambda: list[str]())
    """Keys whose file was created or overwritten, in order."""
    unchanged: list[str] = field(default_factory=lambda: list[str]())
    """Keys whose file already held the pack's bytes; left as they were."""
    failed: SettingFailure | None = None
    not_tried: list[str] = field(default_factory=lambda: list[str]())
    """Keys not reached: after a failure, or all of them when the mods failed first."""
    backup_folder: str | None = None
    """`ModConfig/.modpack-backup-<timestamp>` when a file was overwritten."""


class _Unsafe(Exception):
    """A path on the way is a symlink or not what it must be."""


@contextmanager
def _closing(fd: int) -> Generator[int]:
    try:
        yield fd
    finally:
        os.close(fd)


def _open_folder(parent: int, name: str, *, create: bool) -> int:
    """Open the folder `name` in the folder `parent` without following a symlink,
    creating it first when missing and `create`.

    Raises:
        _Unsafe: It is a symlink or not a folder.
        OSError: It cannot be made or opened.
    """
    for attempt in range(2):
        try:
            return os.open(name, _FOLDER_FLAGS, dir_fd=parent)
        except FileNotFoundError:
            if not create or attempt:
                raise
            try:
                os.mkdir(name, 0o755, dir_fd=parent)
            except FileExistsError:
                pass
        except OSError as error:
            info = _lstat(parent, name)
            if info is not None and stat.S_ISLNK(info.st_mode):
                raise _Unsafe(f"{name} is a symlink") from error
            if info is not None and not stat.S_ISDIR(info.st_mode):
                raise _Unsafe(f"{name} is not a folder") from error
            raise
    raise FileNotFoundError(name)


def _lstat(parent: int, name: str) -> os.stat_result | None:
    try:
        return os.stat(name, dir_fd=parent, follow_symlinks=False)
    except OSError:
        return None


def _open_folders(root: int, parts: Sequence[str]) -> int:
    """Open (creating) each folder of `parts` below `root`; the caller closes the result."""
    fd = os.dup(root)
    for part in parts:
        with _closing(fd):
            fd = _open_folder(fd, part, create=True)
    return fd


def _digest(fd: int) -> str:
    digest = hashlib.sha256()
    while chunk := os.read(fd, _CHUNK):
        digest.update(chunk)
    return digest.hexdigest()


def _write_all(fd: int, data: bytes) -> None:
    view = memoryview(data)
    while view:
        view = view[os.write(fd, view) :]


class _Backup:
    """The backup folder, made on the first overwritten file (ADR-3 decision 6)."""

    def __init__(self, mod_config_fd: int, now: datetime) -> None:
        self._root = mod_config_fd
        self._stamp = now.strftime(BACKUP_TIMESTAMP)
        self.name: str | None = None

    def _folder(self) -> int:
        if self.name is None:
            base = f"{BACKUP_PREFIX}{self._stamp}"
            for counter in range(1, 1000):
                name = base if counter == 1 else f"{base}-{counter}"
                try:
                    os.mkdir(name, 0o755, dir_fd=self._root)
                except FileExistsError:
                    continue
                self.name = name
                break
            else:
                raise FileExistsError(base)
        assert self.name is not None
        return _open_folder(self._root, self.name, create=False)

    def save(self, segments: Sequence[str], source: int, digest: str) -> None:
        """Copy the open file `source` to the same path in the backup folder, and check
        the copy's digest against `digest` (the bytes it replaces).

        Raises:
            OSError, _Unsafe: The copy could not be made, or is not those bytes.
        """
        with _closing(self._folder()) as backup:
            with _closing(_open_folders(backup, segments[:-1])) as folder:
                name = segments[-1]
                os.lseek(source, 0, os.SEEK_SET)
                with _closing(os.open(name, _CREATE_FLAGS, 0o600, dir_fd=folder)) as copy:
                    while chunk := os.read(source, _CHUNK):
                        _write_all(copy, chunk)
                    os.fsync(copy)
                with _closing(os.open(name, _READ_FLAGS, dir_fd=folder)) as check:
                    if _digest(check) != digest:
                        raise _Unsafe("the backup copy is not the file it replaces")


def _write_one(mod_config_fd: int, key: str, setting: ModpackSetting, backup: _Backup) -> bool:
    """Write one file; False when it already held the pack's bytes.

    Raises:
        OSError, _Unsafe: It could not be written; the file on disk is as it was.
    """
    segments = key.split("/")
    name = segments[-1]
    data = text_utf8_bytes(setting.text)
    wanted = hashlib.sha256(data).hexdigest()
    with _closing(_open_folders(mod_config_fd, segments[:-1])) as folder:
        mode = 0o644
        try:
            existing = os.open(name, _READ_FLAGS, dir_fd=folder)
        except FileNotFoundError:
            existing = None
        except OSError as error:
            info = _lstat(folder, name)
            if info is not None and stat.S_ISLNK(info.st_mode):
                raise _Unsafe(f"{name} is a symlink") from error
            raise
        if existing is not None:
            with _closing(existing):
                info = os.fstat(existing)
                if not stat.S_ISREG(info.st_mode):
                    raise _Unsafe(
                        f"{name} is a folder"
                        if stat.S_ISDIR(info.st_mode)
                        else f"{name} is not a file"
                    )
                current = _digest(existing)
                if current == wanted:
                    return False
                mode = stat.S_IMODE(info.st_mode)
                backup.save(segments, existing, current)

        working = name + WORKING_SUFFIX
        try:
            os.unlink(working, dir_fd=folder)
        except FileNotFoundError:
            pass
        try:
            with _closing(os.open(working, _CREATE_FLAGS, mode, dir_fd=folder)) as out:
                _write_all(out, data)
                os.fsync(out)
            os.replace(working, name, src_dir_fd=folder, dst_dir_fd=folder)
        except OSError:
            try:
                os.unlink(working, dir_fd=folder)
            except OSError:
                pass
            raise
    return True


def write_settings(
    mod_config: Path,
    files: Sequence[tuple[str, ModpackSetting]],
    *,
    now: datetime,
    record: SettingsWriteRecord,
) -> int:
    """Write `files` (as `check_settings` returned them) under `mod_config`.

    `ModConfig` is made when missing (its parent, the world's data folder, must exist).
    Files are written in order; `record` says what happened to each. A file that already
    holds the pack's bytes is left as it is. Before a file is overwritten its bytes are
    copied to the same relative path under `ModConfig/.modpack-backup-<now, UTC>/` (a
    `-2`, `-3` … suffix when that folder exists). Nothing is deleted.

    Returns:
        The number of files written (created or overwritten).

    Raises:
        ModSettingsWriteError: A file could not be written (a symlink or a non-folder
            found on the way, or a file system error); the files before it stay written,
            the file itself is as it was, and the rest are not tried.
    """
    record.not_tried = [key for key, _ in files]
    try:
        parent = os.open(mod_config.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    except OSError as error:
        return _fail(record, mod_config, files[0][0] if files else "", error)
    with _closing(parent):
        try:
            root = _open_folder(parent, mod_config.name, create=bool(files))
        except FileNotFoundError:
            return 0
        except (OSError, _Unsafe) as error:
            return _fail(record, mod_config, files[0][0] if files else "", error)
        with _closing(root):
            backup = _Backup(root, now)
            for key, setting in files:
                try:
                    changed = _write_one(root, key, setting, backup)
                except (OSError, _Unsafe) as error:
                    _note_backup(record, mod_config, backup)
                    return _fail(record, mod_config, key, error)
                record.not_tried.remove(key)
                (record.written if changed else record.unchanged).append(key)
            _note_backup(record, mod_config, backup)
    logger.info(
        "modpack_settings_written",
        written=len(record.written),
        unchanged=len(record.unchanged),
        backup=record.backup_folder,
    )
    return len(record.written)


def _note_backup(record: SettingsWriteRecord, mod_config: Path, backup: _Backup) -> None:
    if backup.name is not None:
        record.backup_folder = _shown(mod_config, [backup.name])


def _fail(record: SettingsWriteRecord, mod_config: Path, key: str, error: OSError | _Unsafe) -> int:
    reason = error.strerror or str(error) if isinstance(error, OSError) else str(error)
    message = f"Could not write the settings file {_shown(mod_config, key)}: {reason}"
    record.failed = SettingFailure(key=key, message=message)
    if key in record.not_tried:
        record.not_tried.remove(key)
    logger.warning(
        "modpack_setting_write_failed",
        key=key,
        written=len(record.written),
        error_type=type(error).__name__,
    )
    raise ModSettingsWriteError(len(record.written), message) from error
