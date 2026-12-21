"""Reading and writing RiftLauncher modpack files (Epic 34 ADR-1).

Story 34.1 part A. The model and its rules are in `models/modpack.py`; this module reads a
file with RiftLauncher's tolerance and writes one as RiftLauncher writes it. RiftLauncher
paths (`rift:`) are at commit `0938cdb7`, the `v1.7.0-beta.16` tag.

**Reading** (`read_modpack` for a file's bytes, `parse_modpack` for parsed JSON) follows
`parseModpackManifestWithReport` (`rift:src/ipc/handlers/modsHandlers.ts:69-98`) and the
`IMPORT_MODPACK` handler around it (`:350-355`):

- a file over 8 MiB, or with more than 2000 mods, is refused: `ModpackTooLargeError`
  (`MODPACK_TOO_LARGE`);
- bytes that are not JSON, a document that is not an object, `mods` that is not a list, or
  a bad required field refuse the file: `ModpackInvalidError` (`MODPACK_INVALID`), naming
  the field, in the order RiftLauncher checks them (the pack's `name`, `gameVersion`, then
  each mod's `modid`, `version` and `name`);
- bad server rows are dropped one by one, and a bad settings block is dropped whole, each
  reported (`ModpackReadReport`); the mods are still read;
- fields the model does not know are ignored (ADR-1 decision 4).

**Writing** (`build_modpack_json`) checks the manifest again, refuses what RiftLauncher's
export refuses (more than 2000 entries counting mods, servers and settings, or more than
8 MiB) and a settings digest that does not match its text, and writes the file as
RiftLauncher's `EXPORT_MODPACK` does (`:249-326`): the keys in its order, optional fields
left out when empty, 2-space indent, no trailing newline.
"""

import json
import re
from typing import Literal, cast

from pydantic import ValidationError

from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.modpack import (
    MAX_GAME_VERSION_LENGTH,
    MAX_MOD_ID_LENGTH,
    MAX_MOD_NAME_LENGTH,
    MAX_MOD_VERSION_LENGTH,
    MAX_MODPACK_BYTES,
    MAX_MODPACK_ENTRIES,
    MAX_PACK_NAME_LENGTH,
    MAX_REPORTED_SERVER_DROPS,
    MAX_SERVER_BOOKMARKS,
    MAX_SETTING_TEXT_LENGTH,
    ModpackManifest,
    ModpackMod,
    ModpackReadReport,
    ModpackReadResult,
    ModpackRuleError,
    ModpackServer,
    ModpackServerDrop,
    ModpackSetting,
    ModpackSettingsRefusal,
    ServerDropReason,
    check_bounded_string,
    check_required_string,
    check_server_id,
    check_server_port,
    check_setting_key,
    check_sha256,
    js_length,
    normalize_server_host,
    normalize_server_name,
    read_last_launched,
)

# --- Errors


class ModpackError(Exception):
    """A modpack the manager will not read or write.

    `code` is the `ErrorCode` a route answers with (422); `field` names the field that
    caused it, as a path into the file (`mods[3].modid`, `settings["a.json"]`), when one
    did.
    """

    code: str = ErrorCode.MODPACK_INVALID

    def __init__(self, message: str, *, field: str | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.field = field

    def detail(self) -> dict[str, str]:
        """The `detail` of an error response: `{"code", "message"}`."""
        return {"code": self.code, "message": self.message}


class ModpackInvalidError(ModpackError):
    """A file RiftLauncher would refuse, or a manifest the writer cannot write
    (`MODPACK_INVALID`)."""

    code = ErrorCode.MODPACK_INVALID


class ModpackTooLargeError(ModpackError):
    """Over 8 MiB, or over 2000 entries (`MODPACK_TOO_LARGE`)."""

    code = ErrorCode.MODPACK_TOO_LARGE


class ModpackSettingMismatchError(ModpackError):
    """A settings entry whose sha256 is not the digest of its text
    (`MODPACK_SETTING_MISMATCH`)."""

    code = ErrorCode.MODPACK_SETTING_MISMATCH


class ModpackSettingPathError(ModpackError):
    """A settings key whose file cannot be written safely inside `ModConfig`: a symlink
    or something other than a folder on the way, or a symlink or folder in the file's
    place (`MODPACK_SETTING_PATH`, Story 34.3)."""

    code = ErrorCode.MODPACK_SETTING_PATH


# --- Reading


def _reject_constant(name: str) -> object:
    """`JSON.parse` refuses `NaN` and `Infinity`; Python's `json` takes them unless told."""
    raise ValueError(f"{name} is not JSON")


def _parse_int(digits: str) -> int | float:
    """A JSON integer as JavaScript reads it: past Python's own digit limit (4300) it is a
    double, which may be infinite, instead of a refused file."""
    return int(digits) if len(digits) <= 4000 else float(digits)


def _load_json(text: str) -> object:
    return cast(
        object,
        json.loads(text, parse_constant=_reject_constant, parse_int=_parse_int),
    )


def load_json(text: str) -> object:
    """JSON as JavaScript's `JSON.parse` reads it: `NaN` and `Infinity` refused, an
    integer past Python's digit limit read as a double (Story 34.3 reads its request with
    it, so the pack inside is read as the file would be).

    Raises:
        ValueError, RecursionError: Not JSON, or nested too deeply.
    """
    return _load_json(text)


def read_modpack(raw: bytes) -> ModpackReadResult:
    """Read a modpack file's bytes as RiftLauncher's `IMPORT_MODPACK` does.

    The size is checked first (more than `MAX_MODPACK_BYTES` bytes: `ModpackTooLargeError`).
    The bytes are decoded as UTF-8 with invalid sequences replaced, as Node's
    `readFile(path, "utf-8")` does, so a byte order mark is not skipped and refuses the
    file as `JSON.parse` does. Then `parse_modpack`.

    Raises:
        ModpackTooLargeError: over 8 MiB, or more than 2000 mods.
        ModpackInvalidError: not JSON, or a file RiftLauncher refuses (its `field` names
            the field).
    """
    if len(raw) > MAX_MODPACK_BYTES:
        raise ModpackTooLargeError(
            f"The modpack file is larger than {MAX_MODPACK_BYTES // (1024 * 1024)} MiB"
        )
    text = raw.decode("utf-8", errors="replace")
    try:
        value = _load_json(text)
    except (ValueError, RecursionError) as error:
        raise ModpackInvalidError(f"The modpack file is not valid JSON: {error}") from error
    return parse_modpack(value)


def parse_modpack(value: object) -> ModpackReadResult:
    """Read parsed JSON as `parseModpackManifestWithReport` does.

    Raises:
        ModpackTooLargeError: more than 2000 mods.
        ModpackInvalidError: not an object, `mods` not a list, or a bad required field,
            with `field` naming it.
    """
    if not isinstance(value, dict):
        raise ModpackInvalidError("The modpack file must be a JSON object")
    document = cast(dict[str, object], value)
    raw_mods = document.get("mods")
    if not isinstance(raw_mods, list):
        raise ModpackInvalidError("The modpack has no list of mods", field="mods")
    mods_list = cast(list[object], raw_mods)
    if len(mods_list) > MAX_MODPACK_ENTRIES:
        raise ModpackTooLargeError(
            f"The modpack lists more than {MAX_MODPACK_ENTRIES} mods", field="mods"
        )

    # Tolerant parts first, as RiftLauncher reads them (modsHandlers.ts:76-77); neither
    # can refuse the file.
    servers, report = _read_servers(document)
    settings, refusal = _read_settings(document)
    if refusal is not None:
        report = report.model_copy(update={"settings_refused": refusal})

    name = _required(document.get("name"), "name", "modpack name", MAX_PACK_NAME_LENGTH)
    game_version = _required(
        document.get("gameVersion"), "gameVersion", "modpack game version", MAX_GAME_VERSION_LENGTH
    )
    mods = [_read_mod(entry, index) for index, entry in enumerate(mods_list)]

    manifest = ModpackManifest(
        name=name, game_version=game_version, mods=mods, servers=servers, settings=settings
    )
    return ModpackReadResult(manifest=manifest, report=report)


def _required(value: object, field: str, what: str, max_length: int) -> str:
    try:
        return check_required_string(value, what, max_length)
    except ModpackRuleError as error:
        raise ModpackInvalidError(f"{error.message} ({field})", field=field) from error


def _read_mod(entry: object, index: int) -> ModpackMod:
    """One mod entry (modsHandlers.ts:87-94). A name is read when the key is there: a
    `null` name is a wrong type, and refuses the file as RiftLauncher's reader does."""
    path = f"mods[{index}]"
    if not isinstance(entry, dict):
        raise ModpackInvalidError(f"Mod entry {index} is not an object ({path})", field=path)
    record = cast(dict[str, object], entry)
    modid = _required(record.get("modid"), f"{path}.modid", "mod id", MAX_MOD_ID_LENGTH)
    version = _required(
        record.get("version"), f"{path}.version", "mod version", MAX_MOD_VERSION_LENGTH
    )
    if "name" not in record:
        return ModpackMod(modid=modid, version=version)
    name = _required(record["name"], f"{path}.name", "mod name", MAX_MOD_NAME_LENGTH)
    return ModpackMod(modid=modid, version=version, name=name)


def _read_servers(document: dict[str, object]) -> tuple[list[ModpackServer], ModpackReadReport]:
    """`normalizeServerBookmarks` (`rift:src/domain/servers/bookmarks.ts:130-155`): each row
    checked in its order, a bad row dropped, reading stopped once 50 are kept."""
    if "servers" not in document:
        return [], ModpackReadReport()
    raw = document["servers"]
    if not isinstance(raw, list):
        return [], ModpackReadReport(servers_ignored=True)
    rows = cast(list[object], raw)

    kept: list[ModpackServer] = []
    drops: list[ModpackServerDrop] = []
    drop_count = 0
    past_limit = 0
    for index, row in enumerate(rows):
        if len(kept) >= MAX_SERVER_BOOKMARKS:
            past_limit = len(rows) - index
            break
        server_or_drop = _read_server(row, index, kept)
        if isinstance(server_or_drop, ModpackServer):
            kept.append(server_or_drop)
            continue
        drop_count += 1
        if len(drops) < MAX_REPORTED_SERVER_DROPS:
            drops.append(server_or_drop)

    report = ModpackReadReport(
        dropped_servers=drops, dropped_server_count=drop_count, servers_past_limit=past_limit
    )
    return kept, report


def _read_server(
    row: object, index: int, kept: list[ModpackServer]
) -> ModpackServer | ModpackServerDrop:
    def drop(
        reason: ServerDropReason, message: str, row_id: str | None = None
    ) -> ModpackServerDrop:
        return ModpackServerDrop(index=index, id=row_id, reason=reason, message=message)

    # RiftLauncher's `typeof entry !== "object"` lets an array through, and then finds no
    # id in it; either way the row is dropped.
    if not isinstance(row, dict):
        return drop("not-an-object", "The server entry is not an object")
    record = cast(dict[str, object], row)
    raw_id = record.get("id")
    try:
        row_id = check_server_id(raw_id)
    except ModpackRuleError as error:
        return drop("bad-id", error.message, raw_id if isinstance(raw_id, str) else None)
    if any(server.id == row_id for server in kept):
        return drop("duplicate-id", "Another server entry already has this id", row_id)

    name, host, port = record.get("name"), record.get("host"), record.get("port")
    if (
        not isinstance(name, str)
        or not isinstance(host, str)
        or isinstance(port, bool)
        or not isinstance(port, int | float)
    ):
        return drop(
            "bad-field-type",
            "The server's name and host must be strings and its port a number",
            row_id,
        )

    # checkServerBookmark's order (bookmarks.ts:76-88): name, host, port, duplicate.
    try:
        clean_name = normalize_server_name(name)
        clean_host = normalize_server_host(host)
        clean_port = check_server_port(port)
    except ModpackRuleError as error:
        return drop(cast(ServerDropReason, error.reason), error.message, row_id)
    if any(
        server.host.lower() == clean_host.lower() and server.port == clean_port for server in kept
    ):
        return drop("duplicate", "Another server entry has the same host and port", row_id)

    return ModpackServer(
        id=row_id,
        name=clean_name,
        host=clean_host,
        port=clean_port,
        last_launched=read_last_launched(record.get("lastLaunched")),
    )


def _read_settings(
    document: dict[str, object],
) -> tuple[dict[str, ModpackSetting], ModpackSettingsRefusal | None]:
    """`parseModpackSettings` (`rift:src/ipc/handlers/modConfigs.ts:100-132`): the
    whole block or none of it, refused at its first bad key or value."""
    if "settings" not in document:
        return {}, None
    raw = document["settings"]
    if not isinstance(raw, dict):
        return {}, ModpackSettingsRefusal(
            reason="bad-value", message="The settings field is not an object"
        )
    block = cast(dict[str, object], raw)
    if len(block) > MAX_MODPACK_ENTRIES:
        return {}, ModpackSettingsRefusal(
            reason="too-many",
            message=f"The pack carries more than {MAX_MODPACK_ENTRIES} settings files",
        )

    folded: set[str] = set()
    settings: dict[str, ModpackSetting] = {}
    for key, entry in block.items():
        try:
            check_setting_key(key)
        except ModpackRuleError as error:
            return {}, ModpackSettingsRefusal(reason="bad-key", key=key, message=error.message)
        lower = key.lower()
        if lower in folded:
            return {}, ModpackSettingsRefusal(
                reason="bad-key",
                key=key,
                message="Another settings path differs from this one only in letter case",
            )
        folded.add(lower)
        try:
            settings[key] = _read_setting(entry)
        except ModpackRuleError as error:
            return {}, ModpackSettingsRefusal(reason="bad-value", key=key, message=error.message)
    return settings, None


def _read_setting(entry: object) -> ModpackSetting:
    """`parseModConfigEntry` (modConfigs.ts:74-87): the digest's shape, then the text."""
    if not isinstance(entry, dict):
        raise ModpackRuleError("not-an-object", "The settings entry is not an object")
    record = cast(dict[str, object], entry)
    sha256 = check_sha256(record.get("sha256"))
    text = check_bounded_string(record.get("text"), "settings text", MAX_SETTING_TEXT_LENGTH)
    return ModpackSetting(sha256=sha256, text=text)


# --- Writing


def clamp_modpack_mod_name(name: str) -> str:
    """A mod's display name cut to the 256 UTF-16 code units the reader accepts, never
    splitting a surrogate pair (`clampModpackModName`,
    `rift:src/domain/mods/importModpack.ts:72-76`). An empty result has no name to write:
    pass None instead."""
    if js_length(name) <= MAX_MOD_NAME_LENGTH:
        return name
    units = name.encode("utf-16-le", "surrogatepass")[: MAX_MOD_NAME_LENGTH * 2]
    if 0xD800 <= int.from_bytes(units[-2:], "little") <= 0xDBFF:
        units = units[:-2]
    return units.decode("utf-16-le", "surrogatepass")


SettingBytesProblem = Literal["not-utf8", "nul-character", "too-long"]


class SettingNotTextError(ValueError):
    """A config file a pack cannot carry as text (`collectModConfigs`,
    `rift:src/ipc/handlers/modConfigs.ts:312-319`): not UTF-8, or holding a NUL, which
    RiftLauncher's reader refuses (and with it the pack's whole settings block)."""

    def __init__(self, problem: SettingBytesProblem, message: str) -> None:
        super().__init__(message)
        self.problem: SettingBytesProblem = problem
        self.message = message


def setting_from_bytes(raw: bytes) -> ModpackSetting:
    """A settings entry for a config file's bytes: the bytes as UTF-8 text, and the digest
    of exactly those bytes (`collectModConfigs`, modConfigs.ts:318-322). Strict UTF-8, so
    a byte order mark stays part of the text, as RiftLauncher carries it.

    Raises:
        SettingNotTextError: the bytes are not UTF-8, hold a NUL, or decode to more text
            than a settings entry may hold.
    """
    return ModpackSetting.for_text(_setting_text(raw))


def validate_setting_bytes(raw: bytes) -> int:
    """Check that `setting_from_bytes` would accept a config file's bytes, without
    computing the digest; the file's size in bytes. For listing files that may be
    offered, where the text and digest are not kept.

    Raises:
        SettingNotTextError: as `setting_from_bytes` raises it.
    """
    _setting_text(raw)
    return len(raw)


def _setting_text(raw: bytes) -> str:
    """The checks `setting_from_bytes` and `validate_setting_bytes` share, so the two
    cannot drift: the text of `raw`, or `SettingNotTextError`."""
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError as error:
        raise SettingNotTextError("not-utf8", "The file is not UTF-8 text") from error
    if "\0" in text:
        raise SettingNotTextError("nul-character", "The file holds a NUL character")
    if js_length(text) > MAX_SETTING_TEXT_LENGTH:
        raise SettingNotTextError("too-long", "The file is larger than a modpack may carry")
    return text


def build_modpack_json(manifest: ModpackManifest) -> str:
    """The text of the modpack file for `manifest`, as RiftLauncher writes it.

    The layout is `EXPORT_MODPACK`'s (`rift:src/ipc/handlers/modsHandlers.ts:259-296`):
    `name`, `gameVersion`, `servers` (left out when empty), `mods`, `settings` (left out
    when empty; RiftLauncher appends it after reading the rest); each mod `modid`,
    `version`, then `name` only when it has one; each server `id`, `name`, `host`,
    `port`, `lastLaunched`; each setting `sha256`, `text`; `JSON.stringify(manifest,
    undefined, 2)` with no trailing newline. Encode it as UTF-8 to write it.

    Raises:
        ModpackInvalidError: the manifest breaks a rule (built without validation).
        ModpackTooLargeError: more than 2000 entries counting mods, servers and settings,
            or more than 8 MiB written.
        ModpackSettingMismatchError: a setting's sha256 is not its text's digest.
    """
    manifest = _revalidated(manifest)
    if manifest.entry_count > MAX_MODPACK_ENTRIES:
        raise ModpackTooLargeError(
            f"A modpack holds at most {MAX_MODPACK_ENTRIES} mods, servers and settings files"
        )
    for key, setting in manifest.settings.items():
        if not setting.digest_matches():
            raise ModpackSettingMismatchError(
                f"The sha256 of settings file {key!r} does not match its text",
                field=f"settings[{json.dumps(key)}]",
            )

    document: dict[str, object] = {"name": manifest.name, "gameVersion": manifest.game_version}
    if manifest.servers:
        document["servers"] = [
            {
                "id": server.id,
                "name": server.name,
                "host": server.host,
                "port": server.port,
                "lastLaunched": server.last_launched,
            }
            for server in manifest.servers
        ]
    document["mods"] = [_mod_document(mod) for mod in manifest.mods]
    if manifest.settings:
        document["settings"] = {
            key: {"sha256": setting.sha256, "text": setting.text}
            for key, setting in manifest.settings.items()
        }

    text = _js_stringify(document)
    if len(text.encode("utf-8")) > MAX_MODPACK_BYTES:
        raise ModpackTooLargeError(
            f"The modpack would be larger than {MAX_MODPACK_BYTES // (1024 * 1024)} MiB"
        )
    return text


def _mod_document(mod: ModpackMod) -> dict[str, str]:
    document = {"modid": mod.modid, "version": mod.version}
    if mod.name is not None:
        document["name"] = mod.name
    return document


def _revalidated(manifest: ModpackManifest) -> ModpackManifest:
    """The manifest checked again, so one built with `model_construct` (or holding such a
    part) cannot be written past the rules."""
    try:
        return ModpackManifest.model_validate(_as_plain(manifest))
    except ValidationError as error:
        first = error.errors()[0]
        field = _error_path(first["loc"])
        raise ModpackInvalidError(f"{first['msg']} ({field})", field=field) from error


def _as_plain(manifest: ModpackManifest) -> dict[str, object]:
    return {
        "name": manifest.name,
        "game_version": manifest.game_version,
        "mods": [
            {"modid": mod.modid, "version": mod.version, "name": mod.name} for mod in manifest.mods
        ],
        "servers": [
            {
                "id": server.id,
                "name": server.name,
                "host": server.host,
                "port": server.port,
                "last_launched": server.last_launched,
            }
            for server in manifest.servers
        ],
        "settings": {
            key: {"sha256": setting.sha256, "text": setting.text}
            for key, setting in manifest.settings.items()
        },
    }


_FILE_NAMES = {"game_version": "gameVersion", "last_launched": "lastLaunched"}


def _error_path(loc: tuple[int | str, ...]) -> str:
    """A Pydantic error location as a path into the file: `mods[3].modid`."""
    path = ""
    for part in loc:
        if isinstance(part, int):
            path += f"[{part}]"
        elif path.endswith("settings"):
            path += f"[{json.dumps(part)}]"
        else:
            name = _FILE_NAMES.get(part, part)
            path = f"{path}.{name}" if path else name
    return path or "(manifest)"


# JSON.stringify


_LONE_OR_PAIRED_SURROGATE = re.compile(r"[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]")


def _escape_surrogate(match: re.Match[str]) -> str:
    """`JSON.stringify` writes a valid surrogate pair as its character and escapes a lone
    surrogate as `\\udxxx` (well-formed JSON.stringify, ES2019)."""
    found = match.group(0)
    if len(found) == 2:
        return found.encode("utf-16-le", "surrogatepass").decode("utf-16-le")
    return f"\\u{ord(found):04x}"


def _js_stringify(document: dict[str, object]) -> str:
    """`JSON.stringify(document, undefined, 2)`.

    Python's `json.dumps(indent=2, ensure_ascii=False)` matches it for strings (the same
    short escapes and lowercase `\\u00XX` for other control characters, nothing else
    escaped), objects, lists and integers. Two differences are handled: a lone surrogate
    (escaped here as JavaScript does) and a non-integral or very large number, which only
    `lastLaunched` can hold and which `as_js_number` already brought to JavaScript's
    double; such a float may be written in another notation than JavaScript's, with the
    same value.
    """
    text = json.dumps(document, indent=2, ensure_ascii=False, default=_refuse, allow_nan=False)
    return _LONE_OR_PAIRED_SURROGATE.sub(_escape_surrogate, text)


def _refuse(value: object) -> object:
    raise TypeError(f"{type(value).__name__} is not JSON")


__all__ = [
    "ModpackError",
    "ModpackInvalidError",
    "ModpackSettingMismatchError",
    "ModpackTooLargeError",
    "SettingBytesProblem",
    "SettingNotTextError",
    "build_modpack_json",
    "clamp_modpack_mod_name",
    "parse_modpack",
    "read_modpack",
    "setting_from_bytes",
    "validate_setting_bytes",
]
