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
from dataclasses import dataclass
from pathlib import Path
from typing import Literal
from urllib.parse import quote

import structlog
from pydantic import BaseModel, ConfigDict, ValidationError

from vintagestory_api.config import Settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.modpack import (
    MAX_MOD_ID_LENGTH,
    MAX_MOD_VERSION_LENGTH,
    MAX_MODPACK_BYTES,
    MAX_MODPACK_ENTRIES,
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
)
from vintagestory_api.services.mods import ModService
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
        ModpackInvalidError: a mod's ID or version breaks RiftLauncher's rules.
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
    settings_entries = read_configs(mod_config_dir(settings), keys)
    name = pack_name(active_world(settings).name, variant)
    try:
        manifest = ModpackManifest(
            name=name,
            game_version=game_version,
            mods=selection.mods,
            servers=servers,
            settings=settings_entries,
        )
    except ValidationError as e:
        # Each part was checked above; what is left is the name or the game version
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
    """What `export_modpack` would export for `variant`, and the extras it can add."""
    selection = select_mods(service, variant)
    name = pack_name(active_world(settings).name, variant)
    listing = list_configs(mod_config_dir(settings))
    return ModpackExportPreview(
        variant=variant,
        name=name,
        file_name=file_stem(name) + ".json",
        game_version=service.game_version() or None,
        mods=selection.included,
        left_out=selection.left_out,
        client_only=selection.client_only,
        config_files=listing.files,
        config_files_skipped=listing.skipped,
        config_files_truncated=listing.truncated,
        can_include_configs=can_include_configs,
        bookmark=bookmark_status(settings, public_host),
    )
