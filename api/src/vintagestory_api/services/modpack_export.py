"""Exporting the active world's mods as a RiftLauncher modpack (Story 34.1, Epic 34 ADR-2).

`GET /mods/modpack` answers the file `export_modpack` builds; `GET /mods/modpack/preview-export`
answers what `preview_export` sees, so the web's dialog can show the mods included and
left out, the mod config files it may offer and whether a bookmark can be added, before
anything is downloaded.

- **Which mods (ADR-2 decision 2, maintainer).** `all`: the active world's enabled mods.
  `server`: those whose side is not Client; a mod whose side is unknown counts as server,
  as RiftLauncher's "Export server modpack" does (`rift:.../ManageModsActionBar.tsx:77-84`).
- **Mods RiftLauncher cannot fetch (decision 3).** A mod whose `source` is not `moddb` is
  left out and named, so a pack never lists a mod an importer cannot download.
- **Extras (decision 4, maintainer), each opt-in.** A bookmark of this server, from the
  `public_host` API setting and the world's `serverconfig.json`; and named files from the
  world's `ModConfig`, each read as UTF-8 text with its digest. Anything that cannot go
  in the pack as asked refuses the export, naming it, so a pack never silently loses one.
- **Limits (decision 5).** The writer (`build_modpack_json`) refuses more than 2000
  entries or 8 MiB.

The file itself is written by part A's `build_modpack_json`, so every export passes
RiftLauncher's reader (ADR-1 decision 1).
"""

from __future__ import annotations

import os
import stat
import unicodedata
import uuid
from collections.abc import Generator, Sequence
from contextlib import ExitStack, contextmanager
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Literal
from urllib.parse import quote

import structlog
from pydantic import BaseModel, ConfigDict, ValidationError

from vintagestory_api.config import Settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.modpack import (
    MAX_GAME_VERSION_LENGTH,
    MAX_MOD_ID_LENGTH,
    MAX_MOD_VERSION_LENGTH,
    MAX_MODPACK_BYTES,
    MAX_MODPACK_ENTRIES,
    MAX_PACK_NAME_LENGTH,
    MAX_SERVER_NAME_LENGTH,
    NEVER_LAUNCHED,
    ModpackManifest,
    ModpackMod,
    ModpackRuleError,
    ModpackServer,
    ModpackSetting,
    check_required_string,
    check_server_port,
    check_setting_key,
    find_case_collision,
    js_length,
    js_trim,
    normalize_server_name,
)
from vintagestory_api.models.mods import ModSource, ModState
from vintagestory_api.services.config_init_service import ConfigInitService
from vintagestory_api.services.game_config import GameConfigService, ServerConfigInvalidError
from vintagestory_api.services.modpack_format import (
    ModpackError,
    ModpackInvalidError,
    ModpackTooLargeError,
    SettingNotTextError,
    build_modpack_json,
    clamp_modpack_mod_name,
    setting_from_bytes,
    validate_setting_bytes,
)
from vintagestory_api.services.modpack_settings import is_backup_folder
from vintagestory_api.services.mods import ModService
from vintagestory_api.services.safe_open import (
    IS_A_FOLDER,
    IS_NOT_A_FOLDER,
    IS_NOT_A_REGULAR_FILE,
    IS_SYMLINK,
    SafeOpenError,
    open_file_at,
    open_folder_under,
)
from vintagestory_api.services.worlds import active_world

logger = structlog.get_logger()

ModpackVariant = Literal["all", "server"]
"""`all`: every enabled mod; `server`: the enabled mods whose side is not Client."""

SERVER_VARIANT_SUFFIX = " (Server)"
"""Added to the server variant's name, as RiftLauncher names its server modpack."""

MOD_CONFIG_DIRNAME = "ModConfig"

BOOKMARK_NAMESPACE = uuid.UUID("5d0f1c38-34a1-4e0b-9b7e-1f2c3d4e5a61")
"""The namespace of bookmark ids (uuid5), fixed so that every export of one server gives
its bookmark the same id."""

LEFT_OUT_HEADER = "X-Modpack-Left-Out"
LEFT_OUT_COUNT_HEADER = "X-Modpack-Left-Out-Count"
LEFT_OUT_HEADER_BUDGET = 4096
"""The most bytes `X-Modpack-Left-Out` holds: proxies commonly refuse headers past 8 KiB.
Mod IDs past it are not listed; `X-Modpack-Left-Out-Count` always gives the total."""

MAX_FILE_NAME_LENGTH = 100
"""The longest download file name stem, in characters."""

_FILE_NAME_FORBIDDEN = frozenset('\\/:*?"<>|')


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


class GameNotInstalledError(Exception):
    """No game server is installed, so the pack has no game version."""

    def __init__(self) -> None:
        super().__init__("No game server is installed, so a modpack has no game version yet")


# --- Mods


class ExportedMod(BaseModel):
    """A mod as the pack lists it: `name` is the one written (clamped), or None."""

    model_config = ConfigDict(frozen=True)

    slug: str
    version: str
    name: str | None


class LeftOutMod(BaseModel):
    """An enabled mod the pack does not list, with its display name and source."""

    model_config = ConfigDict(frozen=True)

    slug: str
    version: str
    name: str
    source: ModSource


@dataclass(frozen=True)
class ModSelection:
    """The mods of one variant."""

    mods: list[ModpackMod]
    included: list[ExportedMod]
    left_out: list[LeftOutMod]
    """Mods the variant takes whose source is not the mod database (ADR-2 decision 3)."""
    client_only: list[LeftOutMod]
    """Enabled mods the server variant does not take, because their side is Client."""


def _by_slug(state: ModState) -> tuple[str, str]:
    return (state.slug.casefold(), state.slug)


def select_mods(service: ModService, variant: ModpackVariant) -> ModSelection:
    """The active world's enabled mods for `variant`, ordered by mod ID.

    Raises:
        ModpackInvalidError: a mod's ID or version breaks RiftLauncher's rules.
    """
    mods: list[ModpackMod] = []
    included: list[ExportedMod] = []
    left_out: list[LeftOutMod] = []
    client_only: list[LeftOutMod] = []
    manager = service.state_manager
    for state in sorted(manager.list_mods(), key=_by_slug):
        if not state.enabled:
            continue
        metadata = manager.get_cached_metadata(state.slug, state.version)
        display_name = metadata.name if metadata is not None else state.slug
        side = metadata.side if metadata is not None else None
        if variant == "server" and side == "Client":
            client_only.append(_left_out(state, display_name))
            continue
        if state.source != "moddb":
            left_out.append(_left_out(state, display_name))
            continue
        mod = _pack_mod(state, metadata.name if metadata is not None else None, len(mods))
        mods.append(mod)
        included.append(ExportedMod(slug=mod.modid, version=mod.version, name=mod.name))
    return ModSelection(mods=mods, included=included, left_out=left_out, client_only=client_only)


def _left_out(state: ModState, name: str) -> LeftOutMod:
    return LeftOutMod(slug=state.slug, version=state.version, name=name, source=state.source)


def _pack_mod(state: ModState, name: str | None, index: int) -> ModpackMod:
    """The pack's entry for an installed mod. The name is the installed `modinfo.json`'s,
    clamped as RiftLauncher clamps it; a name the reader would refuse (a NUL) is left
    out rather than refusing the export, since the name is optional."""
    try:
        modid = check_required_string(state.slug, "mod ID", MAX_MOD_ID_LENGTH)
        version = check_required_string(state.version, "mod version", MAX_MOD_VERSION_LENGTH)
    except ModpackRuleError as e:
        raise ModpackInvalidError(
            f"Mod {state.slug!r} cannot be listed in a modpack: {e.message}",
            field=f"mods[{index}]",
        ) from None
    clamped = clamp_modpack_mod_name(name) if name else None
    if not clamped or "\0" in clamped:
        clamped = None
    return ModpackMod(modid=modid, version=version, name=clamped)


def pack_name(world_name: str, variant: ModpackVariant) -> str:
    """The world's display name, plus ` (Server)` for the server variant (ADR-2 decision 2)."""
    return world_name + SERVER_VARIANT_SUFFIX if variant == "server" else world_name


def check_pack_identity(name: str, game_version: str | None) -> None:
    """The pack's name and game version checked by the rule functions `ModpackManifest`
    runs on them, so the preview refuses what the export would (a world name past 256
    UTF-16 code units once ` (Server)` is added, a game version past 128). A game version
    of None (no game server installed) is not checked: the export answers 409 for it.

    Raises:
        ModpackInvalidError: either breaks RiftLauncher's rules; the message names it.
    """
    checks = [(name, "modpack name", MAX_PACK_NAME_LENGTH, "name")]
    if game_version is not None:
        checks.append(
            (game_version, "modpack game version", MAX_GAME_VERSION_LENGTH, "gameVersion")
        )
    for value, what, max_length, field in checks:
        try:
            check_required_string(value, what, max_length)
        except ModpackRuleError as e:
            raise ModpackInvalidError(f"{e.message} ({field})", field=field) from None


def installed_game_version(service: ModService) -> str:
    """The installed base game version, the pack's `gameVersion`.

    Raises:
        GameNotInstalledError: no game server is installed.
    """
    version = service.game_version()
    if not version:
        raise GameNotInstalledError()
    return version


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
    """True when more than `MAX_MODPACK_ENTRIES` files could be listed: only the first are."""


def mod_config_dir(settings: Settings) -> Path:
    """The active world's `ModConfig` folder."""
    return active_world(settings).data_dir / MOD_CONFIG_DIRNAME


class _ConfigRefused(Exception):
    """A config file the pack cannot carry; the reason is said to the user."""


NO_MOD_CONFIG = "the world has no ModConfig folder"
NO_SUCH_FILE = "the world's ModConfig folder has no such file"
MOD_CONFIG_IS_SYMLINK = "the world's ModConfig folder is a symlink"
IS_SYMLINKED_FOLDER = "is a symlinked folder"
BACKUP_FOLDER_REASON = (
    "is in a recovery backup folder a modpack import made (.modpack-backup-<timestamp>), "
    "whose copies an import of the pack would refuse"
)
"""Story 34.4: a key whose first segment is `.modpack-backup-*` (any case)."""
BACKUP_NAME_REASON = (
    "is named as a recovery backup folder (.modpack-backup-<timestamp>), so an import of "
    "the pack would refuse it"
)
"""Story 34.4: a file directly in `ModConfig` named `.modpack-backup-*`: an import refuses
its key as it refuses the backup folders' (`modpack_settings.backup_key_reason`)."""


def _unreadable(error: OSError) -> _ConfigRefused:
    return _ConfigRefused(f"cannot be read ({error.strerror or type(error).__name__})")


def _cannot_open(error: SafeOpenError) -> _ConfigRefused:
    """A part of the path that could not be opened, as the export says it."""
    if error.error is not None:
        return _unreadable(error.error)
    return _ConfigRefused(error.reason)


class _NoModConfig(_ConfigRefused):
    """The world has no `ModConfig` folder: a refusal for a read, an empty listing."""

    def __init__(self) -> None:
        super().__init__(NO_MOD_CONFIG)


@contextmanager
def _open_mod_config(mod_config: Path) -> Generator[int]:
    """The world's `ModConfig` folder, opened from the world's folder without following
    a symlink (`safe_open.open_folder_under`), for the reads and the listing below it.

    Raises:
        _NoModConfig: no such folder (also when the world has no folder yet), or not a
            folder.
        _ConfigRefused: a symlink, or a folder that cannot be opened.
    """
    with ExitStack() as stack:
        try:
            folder_fd = stack.enter_context(open_folder_under(mod_config.parent, [mod_config.name]))
        except SafeOpenError as error:
            if error.reason == IS_SYMLINK:
                raise _ConfigRefused(MOD_CONFIG_IS_SYMLINK) from None
            if error.reason == IS_NOT_A_FOLDER:
                raise _NoModConfig() from None
            raise _cannot_open(error) from None
        if folder_fd is None:
            raise _NoModConfig()
        yield folder_fd


def _config_bytes(folder_fd: int, segments: Sequence[str]) -> bytes:
    """The bytes of the regular file at `segments` below the open folder, at most
    `MAX_MODPACK_BYTES`, opened by `safe_open.open_file_at`: no folder on the way or the
    file itself followed through a symlink, a FIFO or device never opened (as
    `worldgen_recommendations` reads the operator's file), and no more than the limit
    read, since the file can grow after its size was checked.

    Raises:
        _ConfigRefused: missing, a symlink or under one, not a regular file, too large
            or unreadable.
    """
    shown = "/".join(segments)
    too_large = f"is larger than {MAX_MODPACK_BYTES >> 20} MiB, more than a modpack holds"
    try:
        with open_file_at(folder_fd, segments) as opened:
            if opened is None:
                raise _ConfigRefused(NO_SUCH_FILE)
            if opened.info.st_size > MAX_MODPACK_BYTES:
                raise _ConfigRefused(too_large)
            with os.fdopen(opened.fd, "rb", closefd=False) as handle:
                data = handle.read(MAX_MODPACK_BYTES + 1)
    except SafeOpenError as error:
        if error.path != shown:
            # A folder on the way
            folder = error.path.rsplit("/", 1)[-1]
            if error.reason == IS_SYMLINK:
                raise _ConfigRefused(f"the folder {folder!r} on its path is a symlink") from None
            if error.reason == IS_NOT_A_FOLDER:
                raise _ConfigRefused(NO_SUCH_FILE) from None
            raise _cannot_open(error) from None
        if error.reason == IS_SYMLINK:
            raise _ConfigRefused("is a symlink") from None
        if error.reason in (IS_A_FOLDER, IS_NOT_A_REGULAR_FILE):
            raise _ConfigRefused("is not a regular file") from None
        raise _cannot_open(error) from None
    except OSError as error:
        raise _unreadable(error) from None
    if len(data) > MAX_MODPACK_BYTES:
        raise _ConfigRefused(too_large)
    return data


def _not_text(error: SettingNotTextError) -> _ConfigRefused:
    return _ConfigRefused(error.message[0].lower() + error.message[1:])


def read_config(mod_config: Path, key: str) -> ModpackSetting:
    """The named file under `mod_config` as a settings entry (ADR-2 decision 4).

    The key must pass ADR-1's rules (`check_setting_key`), so it has no `..`, backslash,
    absolute path or empty segment and the path is built from its segments only, as
    Story 34.3 writes them. `ModConfig` itself and every folder on the way must be real
    folders, not symlinks, as `copy_mod_config` requires; the file must be a regular file
    that is UTF-8 text with no NUL. The path is opened one segment at a time from the
    world's folder, each relative to the last with `O_NOFOLLOW` (`safe_open`, shared with
    Story 34.2's preview), so a folder swapped for a symlink while it is read is refused
    rather than followed.

    Raises:
        ModpackConfigError: any of these does not hold; the message names the key.
    """
    try:
        check_setting_key(key)
    except ModpackRuleError as e:
        raise ModpackConfigError(key, e.message) from None
    if is_backup_folder(key.split("/", 1)[0]):
        raise ModpackConfigError(key, BACKUP_FOLDER_REASON if "/" in key else BACKUP_NAME_REASON)
    try:
        with _open_mod_config(mod_config) as folder_fd:
            data = _config_bytes(folder_fd, key.split("/"))
        return setting_from_bytes(data)
    except SettingNotTextError as e:
        raise ModpackConfigError(key, str(_not_text(e))) from None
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


def _size_at(folder_fd: int, name: str) -> int:
    """The size of a file `read_config` accepts, without computing its digest (the
    preview lists files, it does not carry them); the reason as `_ConfigRefused`."""
    try:
        return validate_setting_bytes(_config_bytes(folder_fd, [name]))
    except SettingNotTextError as e:
        raise _not_text(e) from None


def _is_symlink_at(folder_fd: int, name: str) -> bool:
    """Whether `name` in the open folder is a symlink (for the listing's report only:
    `os.fwalk` never descends into one)."""
    try:
        return stat.S_ISLNK(os.stat(name, dir_fd=folder_fd, follow_symlinks=False).st_mode)
    except OSError:
        return False


def list_configs(mod_config: Path) -> ConfigListing:
    """The `.json` files under `mod_config` the export can include, and those it cannot.

    `ModConfig` is opened as `read_config` opens it (`safe_open`): when it is missing
    (also when removed while the dialog opens), or not a folder, nothing is listed; when
    it is a symlink or cannot be opened, it is listed as skipped with the path `.` and
    the reason `read_config` gives. Below it, folders are walked from the open folder
    without following symlinks (`os.fwalk`, which checks each folder it opens is the one
    it listed); a symlinked folder or file is listed as skipped, and a symlinked folder
    is pruned from the walk, so it is never opened. Files whose name does
    not end in `.json` are not settings files and are not mentioned. Each file is read
    once and checked as `read_config` checks it, without computing its digest, so what
    is listed is what `read_config` accepts. At most `MAX_MODPACK_ENTRIES` files are
    listed; `truncated` says a further one that would have been listed was left out.
    """
    files: list[ConfigFileEntry] = []
    skipped: list[SkippedConfigFile] = []
    truncated = False
    try:
        with _open_mod_config(mod_config) as mod_config_fd:
            # Breaking out of the loop releases the walk, which closes its descriptors
            for folder, dirnames, filenames, dir_fd in os.fwalk(".", dir_fd=mod_config_fd):
                here = PurePosixPath(folder)
                linked = {name for name in dirnames if _is_symlink_at(dir_fd, name)}
                for name in linked:
                    key = (here / name).as_posix()
                    skipped.append(SkippedConfigFile(path=key, reason=IS_SYMLINKED_FOLDER))
                # A recovery backup folder an import made (Story 34.4): its copies are not
                # settings files, and an import of the pack would refuse them
                backups = (
                    {name for name in dirnames if is_backup_folder(name)} - linked
                    if folder == "."
                    else set[str]()
                )
                for name in backups:
                    key = (here / name).as_posix()
                    skipped.append(SkippedConfigFile(path=key, reason=BACKUP_FOLDER_REASON))
                # Pruned in place, so the walk never opens a folder reported as skipped
                dirnames[:] = sorted(
                    name for name in dirnames if name not in linked and name not in backups
                )
                for name in sorted(filenames):
                    if not name.casefold().endswith(".json"):
                        continue
                    key = (here / name).as_posix()
                    try:
                        check_setting_key(key)
                    except ModpackRuleError as e:
                        skipped.append(SkippedConfigFile(path=key, reason=e.message))
                        continue
                    if folder == "." and is_backup_folder(name):
                        skipped.append(SkippedConfigFile(path=key, reason=BACKUP_NAME_REASON))
                        continue
                    try:
                        size = _size_at(dir_fd, name)
                    except _ConfigRefused as e:
                        skipped.append(SkippedConfigFile(path=key, reason=str(e)))
                        continue
                    # Only a file that would have been listed makes the listing truncated
                    if len(files) >= MAX_MODPACK_ENTRIES:
                        truncated = True
                        break
                    files.append(ConfigFileEntry(key=key, size=size))
                if truncated:
                    break
    except _NoModConfig:
        pass
    except _ConfigRefused as e:
        skipped.append(SkippedConfigFile(path=".", reason=str(e)))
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
    """The bookmark's name: `ServerName`, trimmed, and cut to 64 UTF-16 code units when
    longer (`bookmark_name`)."""
    port: int | None
    reason: str | None
    """Why it is not available, or None."""


def bookmark_id(host: str, port: int) -> str:
    """A uuid derived from the address players join, so every export of one server gives
    its bookmark the same id (ADR-2 decision 4). The host is compared in any case, as
    RiftLauncher compares bookmarks."""
    return str(uuid.uuid5(BOOKMARK_NAMESPACE, f"{host.lower()}:{port}"))


def bookmark_name(server_name: str) -> str:
    """`ServerName` as a bookmark's name: trimmed (JavaScript's `trim`), and when longer
    than the 64 UTF-16 code units RiftLauncher allows, cut to them without splitting a
    surrogate pair (as `clamp_modpack_mod_name` cuts a mod's name); then checked and
    trimmed again as RiftLauncher checks it (`normalize_server_name`, `checkServerBookmark`
    in `rift:src/domain/servers/bookmarks.ts:76-79`), so the name written is exactly the
    one RiftLauncher keeps.

    Raises:
        ModpackRuleError: the name is empty or holds a control character, a row
            RiftLauncher's reader would drop.
    """
    trimmed = js_trim(server_name)
    if js_length(trimmed) > MAX_SERVER_NAME_LENGTH:
        units = trimmed.encode("utf-16-le", "surrogatepass")[: MAX_SERVER_NAME_LENGTH * 2]
        if 0xD800 <= int.from_bytes(units[-2:], "little") <= 0xDBFF:
            units = units[:-2]
        trimmed = units.decode("utf-16-le", "surrogatepass")
    return normalize_server_name(trimmed)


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
    """This server as one bookmark row (ADR-2 decision 4): a stable id, `ServerName` as
    `bookmark_name` gives it (cut to 64 UTF-16 code units only when longer), the
    `public_host` setting and the config's `Port`, never launched.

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


# --- The download


def file_stem(name: str) -> str:
    """A file name for the pack's name: characters Windows forbids and control or format
    characters replaced by `_`, leading and trailing dots and spaces removed, at most
    100 characters; `modpack` when nothing is left."""
    cleaned = "".join(
        "_" if ch in _FILE_NAME_FORBIDDEN or unicodedata.category(ch)[0] == "C" else ch
        for ch in name
    )
    cleaned = cleaned[:MAX_FILE_NAME_LENGTH].strip(" .")
    return cleaned or "modpack"


def content_disposition(name: str) -> str:
    """`attachment; filename="<name>.json"` with an ASCII-only `filename` (other characters
    replaced by `_`) and, when the name is not ASCII, the UTF-8 name as `filename*`
    (RFC 6266), so a browser saves `Café.json` and an old client still a safe name."""
    stem = file_stem(name)
    ascii_stem = "".join(ch if " " <= ch <= "~" else "_" for ch in stem)
    header = f'attachment; filename="{ascii_stem}.json"'
    if ascii_stem != stem:
        header += f"; filename*=UTF-8''{quote(stem + '.json', safe='')}"
    return header


def left_out_headers(left_out: list[LeftOutMod]) -> dict[str, str]:
    """`X-Modpack-Left-Out-Count` (always) and `X-Modpack-Left-Out` (when any).

    `X-Modpack-Left-Out` is the left-out mods' IDs, each percent-encoded as UTF-8 (every
    byte but `A-Z a-z 0-9 - . _ ~`, as JavaScript's `encodeURIComponent` leaves those
    alone; so a comma, a space or any other character in an ID is encoded), joined by
    `,`. It holds at most `LEFT_OUT_HEADER_BUDGET` bytes; IDs past it are not listed, and
    the count says how many there are. Their names and sources are in
    `GET /mods/modpack/preview-export`.
    """
    headers = {LEFT_OUT_COUNT_HEADER: str(len(left_out))}
    listed: list[str] = []
    length = 0
    for mod in left_out:
        encoded = quote(mod.slug, safe="")
        added = len(encoded) + (1 if listed else 0)
        if length + added > LEFT_OUT_HEADER_BUDGET:
            break
        listed.append(encoded)
        length += added
    if listed:
        headers[LEFT_OUT_HEADER] = ",".join(listed)
    return headers


@dataclass(frozen=True)
class ModpackExport:
    """An exported pack: its text (write it as UTF-8), name and the mods left out."""

    text: str
    name: str
    left_out: list[LeftOutMod]


def export_modpack(
    settings: Settings,
    service: ModService,
    public_host: str,
    *,
    variant: ModpackVariant = "all",
    configs: list[str] | None = None,
    bookmark: bool = False,
) -> ModpackExport:
    """The active world's mods as a RiftLauncher modpack (ADR-2).

    Raises:
        GameNotInstalledError: no game server is installed (no game version).
        ModpackInvalidError: a mod's ID or version, the pack's name or the game version
            breaks RiftLauncher's rules.
        ModpackBookmarkUnavailableError: `bookmark` with no usable public host, name or port.
        ModpackConfigError: a named config file cannot be included.
        ModpackTooLargeError: more than 2000 entries or 8 MiB.
    """
    keys = list(dict.fromkeys(configs or []))
    game_version = installed_game_version(service)
    selection = select_mods(service, variant)
    servers = [server_bookmark(settings, public_host)] if bookmark else []
    # Refuse before reading any file when the count alone is past the limit
    if len(selection.mods) + len(servers) + len(keys) > MAX_MODPACK_ENTRIES:
        raise ModpackTooLargeError(
            f"A modpack holds at most {MAX_MODPACK_ENTRIES} mods, servers and settings files"
        )
    name = pack_name(active_world(settings).name, variant)
    check_pack_identity(name, game_version)
    settings_entries = read_configs(mod_config_dir(settings), keys)
    try:
        manifest = ModpackManifest(
            name=name,
            game_version=game_version,
            mods=selection.mods,
            servers=servers,
            settings=settings_entries,
        )
    except ValidationError as e:
        # Each part was checked above, so this is not expected; refuse rather than fail
        first = e.errors()[0]
        raise ModpackInvalidError(
            f"{first['msg']} ({'.'.join(str(part) for part in first['loc'])})"
        ) from None
    text = build_modpack_json(manifest)
    logger.info(
        "modpack_exported",
        variant=variant,
        mods=len(selection.mods),
        left_out=len(selection.left_out),
        configs=len(settings_entries),
        bookmark=bookmark,
        size=len(text.encode("utf-8")),
    )
    return ModpackExport(text=text, name=name, left_out=selection.left_out)


# --- The preview


class ModpackExportPreview(BaseModel):
    """`GET /mods/modpack/preview-export` (ADR-2 decision 3, ADR-5 decision 1)."""

    model_config = ConfigDict(frozen=True)

    variant: ModpackVariant
    name: str
    """The pack's name: the world's, plus ` (Server)` for the server variant."""
    file_name: str
    """The name the download is saved as."""
    game_version: str | None
    """The installed base game version; None when no game server is installed, and the
    export then answers 409 SERVER_NOT_INSTALLED."""
    mods: list[ExportedMod]
    """The mods the pack lists, as it lists them."""
    left_out: list[LeftOutMod]
    """Mods the variant takes that are not from the mod database: left out."""
    client_only: list[LeftOutMod]
    """Enabled mods the server variant does not take (side Client); empty for `all`."""
    config_files: list[ConfigFileEntry]
    """`ModConfig` files the export can include."""
    config_files_skipped: list[SkippedConfigFile]
    """`.json` files (and symlinked folders) under `ModConfig` it cannot, and why."""
    config_files_truncated: bool
    can_include_configs: bool
    """Whether the caller may include config files: Admin only, since they can hold
    passwords or keys the file viewer redacts for other roles."""
    bookmark: BookmarkStatus


def preview_export(
    settings: Settings,
    service: ModService,
    public_host: str,
    *,
    variant: ModpackVariant = "all",
    can_include_configs: bool,
) -> ModpackExportPreview:
    """What `export_modpack` would export for `variant`, and the extras it can add.

    Raises:
        ModpackInvalidError: what `export_modpack` refuses as such: a mod's ID or
            version, the pack's name or the installed game version breaks RiftLauncher's
            rules.
    """
    selection = select_mods(service, variant)
    name = pack_name(active_world(settings).name, variant)
    game_version = service.game_version() or None
    check_pack_identity(name, game_version)
    listing = list_configs(mod_config_dir(settings))
    return ModpackExportPreview(
        variant=variant,
        name=name,
        file_name=file_stem(name) + ".json",
        game_version=game_version,
        mods=selection.included,
        left_out=selection.left_out,
        client_only=selection.client_only,
        config_files=listing.files,
        config_files_skipped=listing.skipped,
        config_files_truncated=listing.truncated,
        can_include_configs=can_include_configs,
        bookmark=bookmark_status(settings, public_host),
    )
