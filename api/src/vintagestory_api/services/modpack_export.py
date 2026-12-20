"""The extras of a RiftLauncher modpack export (Story 34.1, Epic 34 ADR-2 decision 4).

Both are opt-in (maintainer, 2026-12-20): a bookmark of this server, from the
`public_host` API setting and the world's `serverconfig.json`; and named files from the
world's `ModConfig`, each read as UTF-8 text with its digest. Anything that cannot go in
the pack as asked refuses the export, naming it, so a pack never silently loses one.
"""

from __future__ import annotations

import os
import stat
import uuid
from pathlib import Path

import structlog
from pydantic import BaseModel, ConfigDict, ValidationError

from vintagestory_api.config import Settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.modpack import (
    MAX_MODPACK_BYTES,
    MAX_MODPACK_ENTRIES,
    MAX_SERVER_NAME_LENGTH,
    NEVER_LAUNCHED,
    ModpackRuleError,
    ModpackServer,
    ModpackSetting,
    check_server_port,
    check_setting_key,
    find_case_collision,
    js_trim,
    normalize_server_name,
)
from vintagestory_api.services.config_init_service import ConfigInitService
from vintagestory_api.services.game_config import GameConfigService, ServerConfigInvalidError
from vintagestory_api.services.modpack_format import (
    ModpackError,
    SettingNotTextError,
    setting_from_bytes,
)
from vintagestory_api.services.worlds import active_world

logger = structlog.get_logger()

MOD_CONFIG_DIRNAME = "ModConfig"

BOOKMARK_NAMESPACE = uuid.UUID("5d0f1c38-34a1-4e0b-9b7e-1f2c3d4e5a61")
"""The namespace of bookmark ids (uuid5), fixed so that every export of one server gives
its bookmark the same id."""


class ModpackConfigError(ModpackError):
    """A named `ModConfig` file cannot go in the pack (`MODPACK_CONFIG_INVALID`): missing,
    not UTF-8 text, a symlink (or under one), not a regular file, or a key that breaks
    ADR-1's rules. The message names the key."""

    code = ErrorCode.MODPACK_CONFIG_INVALID

    def __init__(self, key: str, reason: str) -> None:
        super().__init__(f"Mod config file {key!r}: {reason}", field=f"configs[{key!r}]")
        self.key = key
        self.reason = reason


class ModpackBookmarkUnavailableError(ModpackError):
    """The server cannot be added as a bookmark (`MODPACK_BOOKMARK_UNAVAILABLE`): no
    `public_host` is set, or the world's `serverconfig.json` gives no usable name or port."""

    code = ErrorCode.MODPACK_BOOKMARK_UNAVAILABLE

    def __init__(self, reason: str) -> None:
        super().__init__(f"This server cannot be added as a bookmark: {reason}")
        self.reason = reason


# --- Mod config files


class ConfigFileEntry(BaseModel):
    """A `ModConfig` file the export can include."""

    model_config = ConfigDict(frozen=True)

    key: str
    """Its path relative to `ModConfig`, with `/` separators: the `configs=` value."""
    size: int
    """Its size in bytes."""


class SkippedConfigFile(BaseModel):
    """A `.json` file (or a folder) under `ModConfig` the export cannot include, and why."""

    model_config = ConfigDict(frozen=True)

    path: str
    reason: str


class ConfigListing(BaseModel):
    """The `ModConfig` files of the active world, as the export dialog offers them."""

    model_config = ConfigDict(frozen=True)

    files: list[ConfigFileEntry]
    skipped: list[SkippedConfigFile]
    truncated: bool
    """True when there were more than `MAX_MODPACK_ENTRIES` files: only the first are listed."""


def mod_config_dir(settings: Settings) -> Path:
    """The active world's `ModConfig` folder."""
    return active_world(settings).data_dir / MOD_CONFIG_DIRNAME


class _ConfigRefused(Exception):
    """A config file the pack cannot carry; the reason is said to the user."""


def _read_config_bytes(path: Path) -> bytes:
    """A regular file's bytes, at most `MAX_MODPACK_BYTES`. A symlink is never read
    through, and a FIFO or device never opened for reading (as `worldgen_recommendations`
    reads the operator's file).

    Raises:
        FileNotFoundError: there is no file.
        _ConfigRefused: a symlink, not a regular file, or too large.
        OSError: it cannot be read.
    """
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode):
        raise _ConfigRefused("is a symlink")
    if not stat.S_ISREG(info.st_mode):
        raise _ConfigRefused("is not a regular file")
    too_large = f"is larger than {MAX_MODPACK_BYTES >> 20} MiB, more than a modpack holds"
    if info.st_size > MAX_MODPACK_BYTES:
        raise _ConfigRefused(too_large)
    # It may change between the check and the read: no following a symlink put there
    # since, no waiting on a FIFO, and no more than the limit read
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
            raise _ConfigRefused("is not a regular file")
        data = f.read(MAX_MODPACK_BYTES + 1)
    if len(data) > MAX_MODPACK_BYTES:
        raise _ConfigRefused(too_large)
    return data


def _setting_from(path: Path) -> ModpackSetting:
    """The settings entry for a file, the reason as `_ConfigRefused` otherwise."""
    try:
        return setting_from_bytes(_read_config_bytes(path))
    except SettingNotTextError as e:
        raise _ConfigRefused(e.message[0].lower() + e.message[1:]) from None
    except FileNotFoundError:
        raise _ConfigRefused("the world's ModConfig folder has no such file") from None
    except OSError as e:
        raise _ConfigRefused(f"cannot be read ({e.strerror or type(e).__name__})") from None


def read_config(mod_config: Path, key: str) -> ModpackSetting:
    """The named file under `mod_config` as a settings entry (ADR-2 decision 4).

    The key must pass ADR-1's rules (`check_setting_key`), so it has no `..`, backslash,
    absolute path or empty segment and the path is built from its segments only, as
    Story 34.3 writes them. `ModConfig` itself and every folder on the way must be real
    folders, not symlinks, as `copy_mod_config` requires; the file must be a regular file
    that is UTF-8 text with no NUL.

    Raises:
        ModpackConfigError: any of these does not hold; the message names the key.
    """
    try:
        check_setting_key(key)
    except ModpackRuleError as e:
        raise ModpackConfigError(key, e.message) from None
    if mod_config.is_symlink():
        raise ModpackConfigError(key, "the world's ModConfig folder is a symlink")
    if not mod_config.is_dir():
        raise ModpackConfigError(key, "the world has no ModConfig folder")
    *folders, file_name = key.split("/")
    path = mod_config
    for folder in folders:
        path = path / folder
        if path.is_symlink():
            raise ModpackConfigError(key, f"the folder {folder!r} on its path is a symlink")
        if not path.is_dir():
            raise ModpackConfigError(key, "the world's ModConfig folder has no such file")
    try:
        return _setting_from(path / file_name)
    except _ConfigRefused as e:
        raise ModpackConfigError(key, str(e)) from None


def read_configs(mod_config: Path, keys: list[str]) -> dict[str, ModpackSetting]:
    """Each named file, in the order given; a key given twice is read once.

    Raises:
        ModpackConfigError: a file cannot be included, or two keys differ only in case
            (one file on Windows and macOS, which RiftLauncher refuses).
    """
    unique = list(dict.fromkeys(keys))
    collision = find_case_collision(unique)
    if collision is not None:
        raise ModpackConfigError(
            collision, "another chosen file differs from it only in letter case"
        )
    return {key: read_config(mod_config, key) for key in unique}


def list_configs(mod_config: Path) -> ConfigListing:
    """The `.json` files under `mod_config` the export can include, and those it cannot.

    Folders are walked without following symlinks; a symlinked folder or file is listed
    as skipped. Files whose name does not end in `.json` are not settings files and are
    not mentioned. Each file is read once to check it is UTF-8 text, so what is listed
    is what `read_config` accepts.
    """
    files: list[ConfigFileEntry] = []
    skipped: list[SkippedConfigFile] = []
    truncated = False
    if mod_config.is_symlink() or not mod_config.is_dir():
        return ConfigListing(files=files, skipped=skipped, truncated=truncated)
    for folder, dirnames, filenames in os.walk(mod_config):
        here = Path(folder)
        for name in sorted(dirnames):
            if (here / name).is_symlink():
                key = (here / name).relative_to(mod_config).as_posix()
                skipped.append(SkippedConfigFile(path=key, reason="is a symlinked folder"))
        dirnames.sort()
        for name in sorted(filenames):
            if not name.casefold().endswith(".json"):
                continue
            path = here / name
            key = path.relative_to(mod_config).as_posix()
            if len(files) >= MAX_MODPACK_ENTRIES:
                truncated = True
                break
            try:
                check_setting_key(key)
            except ModpackRuleError as e:
                skipped.append(SkippedConfigFile(path=key, reason=e.message))
                continue
            try:
                setting = _setting_from(path)
            except _ConfigRefused as e:
                skipped.append(SkippedConfigFile(path=key, reason=str(e)))
                continue
            size = len(setting.text.encode("utf-8", "surrogatepass"))
            files.append(ConfigFileEntry(key=key, size=size))
        if truncated:
            break
    files.sort(key=lambda entry: (entry.key.casefold(), entry.key))
    skipped.sort(key=lambda entry: (entry.path.casefold(), entry.path))
    return ConfigListing(files=files, skipped=skipped, truncated=truncated)


# --- The bookmark


class BookmarkStatus(BaseModel):
    """Whether this server can be added as a bookmark, and the row it would add."""

    model_config = ConfigDict(frozen=True)

    available: bool
    host: str | None
    """The `public_host` setting, or None while it is empty."""
    name: str | None
    """The bookmark's name: `ServerName`, trimmed and cut to 64 characters."""
    port: int | None
    reason: str | None
    """Why it is not available, or None."""


def bookmark_id(host: str, port: int) -> str:
    """A uuid derived from the address players join, so every export of one server gives
    its bookmark the same id (ADR-2 decision 4). The host is compared in any case, as
    RiftLauncher compares bookmarks."""
    return str(uuid.uuid5(BOOKMARK_NAMESPACE, f"{host.lower()}:{port}"))


def bookmark_name(server_name: str) -> str:
    """`ServerName` as a bookmark's name: trimmed (JavaScript's `trim`), cut to the 64
    UTF-16 code units RiftLauncher allows without splitting a surrogate pair, trimmed
    again, then checked as RiftLauncher checks it (`normalize_server_name`).

    Raises:
        ModpackRuleError: the name is empty or holds a control character.
    """
    units = js_trim(server_name).encode("utf-16-le", "surrogatepass")[: MAX_SERVER_NAME_LENGTH * 2]
    if len(units) >= 2 and 0xD800 <= int.from_bytes(units[-2:], "little") <= 0xDBFF:
        units = units[:-2]
    return normalize_server_name(units.decode("utf-16-le", "surrogatepass"))


def _server_name_and_port(settings: Settings) -> tuple[object, object]:
    """`ServerName` and `Port` from the active world's `serverconfig.json`. A key the file
    does not have (or a file not yet written, before the first start) takes the value the
    manager writes it with: the template with the `VS_CFG_*` overrides.

    Raises:
        ModpackBookmarkUnavailableError: the file cannot be read or parsed.
    """
    name: object = None
    port: object = None
    try:
        loaded = GameConfigService(settings=settings).read_config(log_invalid=False)
        name, port = loaded.model.server_name, loaded.model.port
    except FileNotFoundError:
        pass
    except ServerConfigInvalidError as e:
        raise ModpackBookmarkUnavailableError(e.message) from None
    except (OSError, UnicodeDecodeError) as e:
        raise ModpackBookmarkUnavailableError(
            f"serverconfig.json cannot be read ({type(e).__name__})"
        ) from None
    if name is None or port is None:
        try:
            defaults = ConfigInitService(settings).build_config()
        except OSError, ValueError:
            defaults = {}
        name = defaults.get("ServerName") if name is None else name
        port = defaults.get("Port") if port is None else port
    return name, port


def server_bookmark(settings: Settings, public_host: str) -> ModpackServer:
    """This server as one bookmark row (ADR-2 decision 4): a stable id, `ServerName` cut to
    64, the `public_host` setting and the config's `Port`, never launched.

    Raises:
        ModpackBookmarkUnavailableError: `public_host` is empty, or `serverconfig.json`
            gives no usable name or port.
    """
    if not public_host:
        raise ModpackBookmarkUnavailableError(
            "set the server's public address (the public_host setting) first"
        )
    name, port = _server_name_and_port(settings)
    if not isinstance(name, str):
        raise ModpackBookmarkUnavailableError("serverconfig.json has no ServerName")
    try:
        checked_name = bookmark_name(name)
        checked_port = check_server_port(port)
        return ModpackServer(
            id=bookmark_id(public_host, checked_port),
            name=checked_name,
            host=public_host,
            port=checked_port,
            last_launched=NEVER_LAUNCHED,
        )
    except ModpackRuleError as e:
        raise ModpackBookmarkUnavailableError(e.message) from None
    except ValidationError as e:
        raise ModpackBookmarkUnavailableError(str(e.errors()[0]["msg"])) from None


def bookmark_status(settings: Settings, public_host: str) -> BookmarkStatus:
    """What `server_bookmark` would give, for the preview."""
    try:
        row = server_bookmark(settings, public_host)
    except ModpackBookmarkUnavailableError as e:
        return BookmarkStatus(
            available=False, host=public_host or None, name=None, port=None, reason=e.reason
        )
    return BookmarkStatus(available=True, host=row.host, name=row.name, port=row.port, reason=None)
