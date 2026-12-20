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
- `write_settings` runs after the mod changes. Every folder is opened one segment at a
  time relative to the folder before it, with `O_NOFOLLOW` (`services/safe_open.py`, the
  helper the preview reads with), so a folder swapped for a symlink after the checks
  cannot redirect a write or a backup; the working file is created with
  `O_CREAT | O_EXCL | O_NOFOLLOW` and renamed over the target within that folder's
  descriptor.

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
from vintagestory_api.services.safe_open import (
    OpenedFile,
    SafeOpenError,
    open_file_at,
    open_file_under,
    open_folder_under,
)

logger = structlog.get_logger()

BACKUP_PREFIX = ".modpack-backup-"
"""The backup folder's name before its UTC timestamp, inside `ModConfig` (ADR-3 d. 6)."""

BACKUP_TIMESTAMP = "%Y%m%dT%H%M%SZ"
"""The timestamp's form: no colon, so the name is valid on every file system."""

_CHUNK = 1024 * 1024
_CREATE = os.O_WRONLY | os.O_CREAT | os.O_EXCL


def _field(key: str) -> str:
    return f'settings["{key}"]'


# --- Before anything changes


def check_settings(
    mod_config: Path, settings: Mapping[str, ModpackSetting], keys: Sequence[str]
) -> list[tuple[str, ModpackSetting]]:
    """The chosen settings files, sorted by key, once each is safe to write.

    The keys must be in `settings` (the caller refuses others). Each key is checked again
    with RiftLauncher's key rules (relative, `/`-separated, no `.`, `..` or empty segment,
    a `.json` file), its digest against its text, and its path under `mod_config` as the
    preview reads it (`safe_open`: no symlink or non-folder on the way, no symlink, folder
    or other non-file in the file's place). Changes nothing.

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
        try:
            with open_file_under(mod_config.parent, [mod_config.name, *key.split("/")]):
                pass
        except SafeOpenError as error:
            raise ModpackSettingPathError(
                f"{error}, so the settings file {key} cannot be written inside ModConfig",
                field=_field(key),
            ) from error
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


class _NotLanded(Exception):
    """A backup copy is not the bytes of the file it replaces."""


def _digest(fd: int) -> str:
    digest = hashlib.sha256()
    while chunk := os.read(fd, _CHUNK):
        digest.update(chunk)
    return digest.hexdigest()


def _write_all(fd: int, data: bytes) -> None:
    view = memoryview(data)
    while view:
        view = view[os.write(fd, view) :]


@contextmanager
def _open_in(
    folder: int, name: str, shown: str, flags: int = os.O_RDONLY, *, mode: int = 0o644
) -> Generator[OpenedFile | None]:
    """`open_file_at` for the file `name` in the open folder `folder`, its errors naming
    `shown` (the path as the admin knows it) instead of the bare name."""
    try:
        with open_file_at(folder, [name], flags, mode=mode) as opened:
            yield opened
    except SafeOpenError as error:
        if error.path != name:
            raise
        raise SafeOpenError(shown, error.reason, error.error) from error


class _Writer:
    """Writes files under one `ModConfig`, with one backup folder made on demand."""

    def __init__(self, mod_config: Path, now: datetime) -> None:
        self._world = mod_config.parent
        self._mod_config = mod_config.name
        self._stamp = now.strftime(BACKUP_TIMESTAMP)
        self.backup: str | None = None

    def _backup_name(self) -> str:
        """The backup folder, made the first time a file is overwritten."""
        if self.backup is None:
            base = f"{BACKUP_PREFIX}{self._stamp}"
            with open_folder_under(self._world, [self._mod_config]) as root:
                assert root is not None
                for counter in range(1, 1000):
                    name = base if counter == 1 else f"{base}-{counter}"
                    try:
                        os.mkdir(name, 0o755, dir_fd=root)
                    except FileExistsError:
                        continue
                    self.backup = name
                    break
                else:
                    raise FileExistsError(f"{self._mod_config}/{base}")
        assert self.backup is not None
        return self.backup

    def _save_backup(self, segments: Sequence[str], source: int, digest: str) -> None:
        """Copy the open file `source` to the same path in the backup folder, and check
        the copy against `digest`, the bytes it replaces.

        Raises:
            SafeOpenError, OSError, _NotLanded: No good copy could be made.
        """
        folders = [self._mod_config, self._backup_name(), *segments[:-1]]
        shown = "/".join([*folders, segments[-1]])
        with open_folder_under(self._world, folders, create=True) as folder:
            assert folder is not None
            os.lseek(source, 0, os.SEEK_SET)
            with _open_in(folder, segments[-1], shown, _CREATE, mode=0o600) as copy:
                assert copy is not None
                while chunk := os.read(source, _CHUNK):
                    _write_all(copy.fd, chunk)
                os.fsync(copy.fd)
            with _open_in(folder, segments[-1], shown) as check:
                if check is None or _digest(check.fd) != digest:
                    raise _NotLanded(f"{shown} is not a copy of the file it replaces")

    def write(self, key: str, setting: ModpackSetting) -> bool:
        """Write one file; False when it already held the pack's bytes.

        Raises:
            SafeOpenError, OSError, _NotLanded: It could not be written; the file on disk
                is as it was.
        """
        segments = key.split("/")
        name = segments[-1]
        shown = f"{self._mod_config}/{key}"
        data = text_utf8_bytes(setting.text)
        wanted = hashlib.sha256(data).hexdigest()
        folders = [self._mod_config, *segments[:-1]]
        with open_folder_under(self._world, folders, create=True) as folder:
            assert folder is not None
            mode = 0o644
            with _open_in(folder, name, shown) as existing:
                if existing is not None:
                    current = _digest(existing.fd)
                    if current == wanted:
                        return False
                    mode = stat.S_IMODE(existing.info.st_mode)
                    self._save_backup(segments, existing.fd, current)
            working = name + WORKING_SUFFIX
            try:
                os.unlink(working, dir_fd=folder)
            except FileNotFoundError:
                pass
            try:
                with _open_in(folder, working, shown, _CREATE, mode=mode) as out:
                    assert out is not None
                    _write_all(out.fd, data)
                    os.fsync(out.fd)
                os.replace(working, name, src_dir_fd=folder, dst_dir_fd=folder)
            except OSError, SafeOpenError:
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

    `ModConfig` and missing folders are made (its parent, the world's data folder, must
    exist). Files are written in order; `record` says what happened to each. A file that
    already holds the pack's bytes is left as it is. Before a file is overwritten its
    bytes are copied to the same relative path under
    `ModConfig/.modpack-backup-<now, UTC>/` (a `-2`, `-3` … suffix when that folder
    exists), and the new file keeps the old one's mode. Nothing is deleted.

    Returns:
        The number of files written (created or overwritten).

    Raises:
        ModSettingsWriteError: A file could not be written (a symlink or a non-folder
            found on the way, or a file system error); the files before it stay written,
            the file itself is as it was, and the rest are not tried.
    """
    record.not_tried = [key for key, _ in files]
    writer = _Writer(mod_config, now)
    for key, setting in files:
        try:
            changed = writer.write(key, setting)
        except (OSError, SafeOpenError, _NotLanded) as error:
            _note_backup(record, mod_config, writer)
            return _fail(record, mod_config, key, error)
        record.not_tried.remove(key)
        (record.written if changed else record.unchanged).append(key)
    _note_backup(record, mod_config, writer)
    logger.info(
        "modpack_settings_written",
        written=len(record.written),
        unchanged=len(record.unchanged),
        backup=record.backup_folder,
    )
    return len(record.written)


def _note_backup(record: SettingsWriteRecord, mod_config: Path, writer: _Writer) -> None:
    if writer.backup is not None:
        record.backup_folder = f"{mod_config.name}/{writer.backup}"


def _fail(
    record: SettingsWriteRecord,
    mod_config: Path,
    key: str,
    error: OSError | SafeOpenError | _NotLanded,
) -> int:
    reason = (error.strerror or str(error)) if isinstance(error, OSError) else str(error)
    message = f"Could not write the settings file {mod_config.name}/{key}: {reason}"
    record.failed = SettingFailure(key=key, message=message)
    record.not_tried.remove(key)
    logger.warning(
        "modpack_setting_write_failed",
        key=key,
        written=len(record.written),
        error_type=type(error).__name__,
    )
    raise ModSettingsWriteError(len(record.written), message) from error
