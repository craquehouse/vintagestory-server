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
"""

import json
from typing import cast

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
    """`parseModpackSettings` (`rift:src/ipc/handlers/modConfigs.ts:100-132` in the file's
    numbering): the whole block or none of it, refused at its first bad key or value."""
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


__all__ = [
    "ModpackError",
    "ModpackInvalidError",
    "ModpackTooLargeError",
    "parse_modpack",
    "read_modpack",
]
