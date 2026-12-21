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
from contextlib import ExitStack, contextmanager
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
    IS_A_FOLDER,
    IS_NOT_A_REGULAR_FILE,
    IS_SYMLINK,
    OpenedFile,
    SafeOpenError,
    open_file_at,
    open_file_under,
    open_folder_at,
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


def is_backup_folder(name: str) -> bool:
    """Whether a folder directly in `ModConfig` named `name` is a recovery backup folder
    (`.modpack-backup-*`, compared ignoring case as a case-insensitive file system would)."""
    return name.casefold().startswith(BACKUP_PREFIX)


def backup_key_reason(key: str) -> str | None:
    """Why the settings key `key` is never written: it is inside a recovery backup folder
    (`ModConfig/.modpack-backup-*`, compared ignoring case as a case-insensitive file
    system would), so an import could overwrite the copies kept there (Story 34.3
    review), or it is a file directly in `ModConfig` named as one; None for any other
    key. The preview blocks such a file and the import refuses it."""
    first, _, rest = key.partition("/")
    if not is_backup_folder(first):
        return None
    if rest:
        return (
            f"{first} is a recovery backup folder ({BACKUP_PREFIX}<timestamp>), which an "
            "import never writes into"
        )
    # Epic 34 join: a file, not a folder, but under a name the backups use
    return (
        f"{first} is named as a recovery backup folder ({BACKUP_PREFIX}<timestamp>), "
        "a name an import never writes"
    )


# --- Before anything changes


def check_settings(
    mod_config: Path | None, settings: Mapping[str, ModpackSetting], keys: Sequence[str]
) -> list[tuple[str, ModpackSetting]]:
    """The chosen settings files, sorted by key, once each is safe to write.

    `mod_config` None checks them for an empty world, as the preview against an empty
    world reads none (Story 34.4): the key rules, the backup folders and the digests, and
    nothing on disk.

    The keys must be in `settings` (the caller refuses others). Each key is checked again
    with RiftLauncher's key rules (relative, `/`-separated, no `.`, `..` or empty segment,
    a `.json` file) and refused inside a recovery backup folder (`backup_key_reason`),
    its digest against its text, and its path under `mod_config` as the
    preview reads it (`safe_open`: no symlink or non-folder on the way, no symlink, folder
    or other non-file in the file's place). Changes nothing.

    Raises:
        ModpackSettingMismatchError: A digest is not that of its text's UTF-8 bytes.
        ModpackSettingPathError: A key would leave `ModConfig`, is inside a recovery
            backup folder, or cannot be written safely.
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
        reason = backup_key_reason(key)
        if reason is not None:
            raise ModpackSettingPathError(
                f"The settings file {key} cannot be written: {reason}", field=_field(key)
            )
        if not setting.digest_matches():
            raise ModpackSettingMismatchError(
                f"The sha256 of the settings file {key} is not the digest of its text",
                field=_field(key),
            )
        if mod_config is None:
            chosen.append((key, setting))
            continue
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


def _sync_folder(fd: int) -> None:
    """Make a new or renamed entry of the open folder durable, as
    `durable_files.sync_directory` does: a failure is logged, not raised, since the
    change is in place by then."""
    try:
        os.fsync(fd)
    except OSError as error:
        logger.warning("modpack_settings_folder_not_synced", errno=error.errno)


def _clear_working(folder: int, working: str) -> None:
    """Remove a working file a crash left (whatever it is: unlinking never follows a
    symlink); a folder there fails the write."""
    try:
        os.unlink(working, dir_fd=folder)
    except FileNotFoundError:
        pass


def _identity(info: os.stat_result) -> tuple[int, int]:
    return info.st_dev, info.st_ino


def _remove_own(folder: int, working: str, created: tuple[int, int]) -> None:
    """Remove the working file this write created, and nothing else put there since."""
    try:
        info = os.stat(working, dir_fd=folder, follow_symlinks=False)
        if _identity(info) == created:
            os.unlink(working, dir_fd=folder)
    except OSError:
        pass


def _check_unchanged(folder: int, name: str, shown: str, replaced: tuple[int, int] | None) -> None:
    """Refuse to rename over `name` unless it is still what this write checked: the file
    it backed up (`replaced`), or nothing when there was none.

    `renameat` replaces a symlink rather than failing, and would overwrite a file put
    there after the backup without a copy of it (Story 34.3 review). What remains is the
    moment between this check and the rename, which no portable call closes.

    Raises:
        SafeOpenError: A symlink, a folder or another non-file is there now, or another
            file than the one backed up, or a file where there was none, or none where
            the backed-up file was.
    """
    try:
        info = os.stat(name, dir_fd=folder, follow_symlinks=False)
    except FileNotFoundError:
        if replaced is not None:
            raise SafeOpenError(shown, "was removed while it was being written") from None
        return
    if stat.S_ISLNK(info.st_mode):
        raise SafeOpenError(shown, IS_SYMLINK)
    if stat.S_ISDIR(info.st_mode):
        raise SafeOpenError(shown, IS_A_FOLDER)
    if not stat.S_ISREG(info.st_mode):
        raise SafeOpenError(shown, IS_NOT_A_REGULAR_FILE)
    if replaced is None:
        raise SafeOpenError(shown, "was created while it was being written")
    if _identity(info) != replaced:
        raise SafeOpenError(shown, "was replaced while it was being written")


class _Writer:
    """Writes files under one open `ModConfig`, with one backup folder made on demand.

    Every folder and file is opened below the `ModConfig` descriptor `write_settings`
    opened once (Story 34.3 review), so a `ModConfig` swapped for another folder part way
    cannot split a backup from the file it backs up, or one file from the next.
    """

    def __init__(self, mod_config_fd: int, mod_config_name: str, now: datetime) -> None:
        self._fd = mod_config_fd
        self._name = mod_config_name
        self._stamp = now.strftime(BACKUP_TIMESTAMP)
        self.backup: str | None = None

    @contextmanager
    def _folder(self, segments: Sequence[str]) -> Generator[int]:
        """The folder `segments` below `ModConfig`, made when missing; errors name its
        path from `ModConfig`."""
        with ExitStack() as stack:
            try:
                fd = stack.enter_context(open_folder_at(self._fd, segments, create=True))
            except SafeOpenError as error:
                raise SafeOpenError(
                    f"{self._name}/{error.path}", error.reason, error.error
                ) from error
            assert fd is not None  # made when missing
            yield fd

    @staticmethod
    @contextmanager
    def _file(
        folder: int, name: str, shown: str, flags: int = os.O_RDONLY, *, mode: int = 0o644
    ) -> Generator[OpenedFile | None]:
        """`open_file_at` for the file `name` of the open folder; errors name `shown`."""
        with ExitStack() as stack:
            try:
                opened = stack.enter_context(open_file_at(folder, [name], flags, mode=mode))
            except SafeOpenError as error:
                raise SafeOpenError(shown, error.reason, error.error) from error
            yield opened

    def _backup_name(self) -> str:
        """The backup folder, made in `ModConfig` the first time a file is overwritten."""
        if self.backup is None:
            base = f"{BACKUP_PREFIX}{self._stamp}"
            for counter in range(1, 1000):
                name = base if counter == 1 else f"{base}-{counter}"
                try:
                    os.mkdir(name, 0o755, dir_fd=self._fd)
                except FileExistsError:
                    continue
                self.backup = name
                _sync_folder(self._fd)
                break
            else:
                raise FileExistsError(f"{self._name}/{base}")
        assert self.backup is not None
        return self.backup

    def _save_backup(self, segments: Sequence[str], source: int, digest: str) -> None:
        """Copy the open file `source` to the same path in the backup folder, and check
        the copy against `digest`, the bytes it replaces.

        Raises:
            SafeOpenError, OSError, _NotLanded: No good copy could be made.
        """
        backup = self._backup_name()
        shown = "/".join([self._name, backup, *segments])
        with self._folder([backup, *segments[:-1]]) as folder:
            os.lseek(source, 0, os.SEEK_SET)
            with self._file(folder, segments[-1], shown, _CREATE, mode=0o600) as copy:
                assert copy is not None
                while chunk := os.read(source, _CHUNK):
                    _write_all(copy.fd, chunk)
                os.fsync(copy.fd)
            _sync_folder(folder)
            with self._file(folder, segments[-1], shown) as check:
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
        shown = f"{self._name}/{key}"
        data = text_utf8_bytes(setting.text)
        wanted = hashlib.sha256(data).hexdigest()
        with self._folder(segments[:-1]) as folder:
            mode = 0o644
            replaced: tuple[int, int] | None = None
            with self._file(folder, name, shown) as existing:
                if existing is not None:
                    current = _digest(existing.fd)
                    if current == wanted:
                        return False
                    mode = stat.S_IMODE(existing.info.st_mode)
                    self._save_backup(segments, existing.fd, current)
                    replaced = _identity(existing.info)
            working = name + WORKING_SUFFIX
            _clear_working(folder, working)
            created: tuple[int, int] | None = None
            try:
                with self._file(folder, working, shown, _CREATE, mode=mode) as out:
                    assert out is not None
                    created = _identity(out.info)
                    _write_all(out.fd, data)
                    os.fsync(out.fd)
                _check_unchanged(folder, name, shown, replaced)
                os.replace(working, name, src_dir_fd=folder, dst_dir_fd=folder)
            except OSError, SafeOpenError:
                # Only what this write made: a file that was there first is not ours
                if created is not None:
                    _remove_own(folder, working, created)
                raise
            _sync_folder(folder)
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
    exist); `ModConfig` is opened once and every file written below that descriptor.
    Files are written in order; `record` says what happened to each. A file that
    already holds the pack's bytes is left as it is. Before a file is overwritten its
    bytes are copied to the same relative path under
    `ModConfig/.modpack-backup-<now, UTC>/` (a `-2`, `-3` … suffix when that folder
    exists), and the new file keeps the old one's mode. The file is renamed into place
    only while it is still the one backed up (or still absent); each folder that gains
    an entry is fsynced. Nothing is deleted.

    Returns:
        The number of files written (created or overwritten).

    Raises:
        ModSettingsWriteError: A file could not be written (a symlink or a non-folder
            found on the way, a file changed meanwhile, or a file system error); the
            files before it stay written, the file itself is as it was, and the rest are
            not tried.
    """
    record.not_tried = [key for key, _ in files]
    if not files:
        return 0
    writer: _Writer | None = None
    try:
        with open_folder_under(mod_config.parent, [mod_config.name], create=True) as root:
            assert root is not None  # made when missing
            writer = _Writer(root, mod_config.name, now)
            for key, setting in files:
                try:
                    changed = writer.write(key, setting)
                except (OSError, SafeOpenError, _NotLanded) as error:
                    _note_backup(record, mod_config, writer)
                    return _fail(record, mod_config, key, error)
                record.not_tried.remove(key)
                (record.written if changed else record.unchanged).append(key)
    except (OSError, SafeOpenError) as error:
        # Opening ModConfig failed, or closing it did once every file was written
        if writer is not None:
            _note_backup(record, mod_config, writer)
        if record.not_tried:
            return _fail(record, mod_config, record.not_tried[0], error)
        logger.warning("modpack_settings_folder_not_closed", error_type=type(error).__name__)
    if writer is not None:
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
