"""The RiftLauncher modpack file (Epic 34 ADR-1).

Story 34.1 part A. RiftLauncher (github.com/StratumServer/RiftLauncher, MIT) shares a
mod list as one JSON file, its `ModpackManifestType` (`rift:src/global.d.ts:474-530`).
This module is the manager's model of that file. Its rules are RiftLauncher's reader's,
checked at commit `0938cdb7` (the `v1.7.0-beta.16` tag), so that a file the manager
writes is one RiftLauncher reads and a file RiftLauncher writes is one the manager reads
(ADR-1 decision 1). `rift:` paths below are in RiftLauncher's repository at that commit.

The models check their own fields on construction (strict: no coercion) and normalize
what RiftLauncher normalizes: a bookmark's name and host are trimmed and the host loses
its brackets, as `checkServerBookmark` stores them. Reading a file, with RiftLauncher's
tolerance for bad server rows and settings blocks, and writing one are in
`services/modpack_format.py`.

**Lengths are JavaScript's.** RiftLauncher's limits compare `string.length`, which counts
UTF-16 code units, so a character outside the Basic Multilingual Plane (an emoji) counts
two. `js_length` counts the same way.
"""

import hashlib
import math
import re
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

# --- Limits (rift:src/ipc/handlers/modConfigs.ts:29,38 and the reader's assertString calls)

MAX_MODPACK_BYTES = 8 * 1024 * 1024
"""The largest modpack file, in bytes (`MAX_MODPACK_BYTES`). Reading compares the file's
size; writing compares the UTF-8 bytes of the JSON it writes."""

MAX_MODPACK_ENTRIES = 2000
"""`MAX_MODPACK_ENTRIES`. RiftLauncher's reader refuses a file with more mods than this and
drops a settings block with more keys than this; its writer refuses a pack whose mods,
servers and settings together pass it (`rift:src/ipc/handlers/modsHandlers.ts:70,285`)."""

MAX_PACK_NAME_LENGTH = 256
MAX_GAME_VERSION_LENGTH = 128
MAX_MOD_ID_LENGTH = 256
MAX_MOD_VERSION_LENGTH = 128
MAX_MOD_NAME_LENGTH = 256
"""`MAX_MODPACK_MOD_NAME_LENGTH` (`rift:src/domain/mods/importModpack.ts:60`)."""

MAX_SERVER_BOOKMARKS = 50
MAX_SERVER_ID_LENGTH = 128
MAX_SERVER_NAME_LENGTH = 64
MIN_SERVER_PORT = 1
MAX_SERVER_PORT = 65535
NEVER_LAUNCHED = -1
"""Bookmark limits (`rift:src/domain/servers/bookmarks.ts:31-40,139`)."""

MAX_SETTING_KEY_LENGTH = 512
MAX_SETTING_SEGMENT_LENGTH = 255
MAX_SETTING_TEXT_LENGTH = MAX_MODPACK_BYTES
"""Settings limits (`rift:src/domain/mods/modConfigs.ts:4,46`;
`rift:src/ipc/handlers/modConfigs.ts:86`: the text is bounded by the file limit, counted
in UTF-16 code units as every other length here)."""


# --- JavaScript semantics


def js_length(value: str) -> int:
    """`value.length` in JavaScript: UTF-16 code units, not code points."""
    return len(value.encode("utf-16-le", "surrogatepass")) // 2


_JS_WHITESPACE = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008"
    "\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)
"""What `String.prototype.trim` removes: ECMAScript WhiteSpace (tab, VT, FF, space, NBSP,
ZWNBSP and the `Zs` category) and LineTerminator (LF, CR, LS, PS). Python's `str.strip()`
differs: it also strips U+001C to U+001F and U+0085, and keeps U+FEFF."""


def js_trim(value: str) -> str:
    """`value.trim()` in JavaScript."""
    return value.strip(_JS_WHITESPACE)


def _well_formed(value: str) -> str:
    """The string as JavaScript's UTF-8 encoder sees it: an adjacent high and low surrogate
    joined into one character, and any other surrogate replaced by U+FFFD, as
    `Buffer.from(text, "utf8")` does."""
    return _SURROGATES.sub(_join_or_replace, value)


_SURROGATES = re.compile(r"[\ud800-\udbff][\udc00-\udfff]|[\ud800-\udfff]")


def _join_or_replace(match: re.Match[str]) -> str:
    pair = match.group(0)
    if len(pair) == 2:
        return pair.encode("utf-16-le", "surrogatepass").decode("utf-16-le")
    return "\ufffd"


def text_utf8_bytes(text: str) -> bytes:
    """The bytes RiftLauncher digests for a setting's text (`Buffer.from(text, "utf8")`)."""
    return _well_formed(text).encode("utf-8")


def sha256_of_text(text: str) -> str:
    """The digest a settings entry carries for `text`: lowercase hex sha256 over its UTF-8
    bytes (`rift:src/ipc/handlers/modConfigs.ts:167-169`; the apply compares it at
    `:678`)."""
    return hashlib.sha256(text_utf8_bytes(text)).hexdigest()


# --- Rules


class ModpackRuleError(ValueError):
    """A value that breaks one of RiftLauncher's rules.

    `reason` is a stable code for the rule (for a bookmark, RiftLauncher's own
    `ServerBookmarkProblem` names where it has one); the message says it in words.
    """

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message


def check_required_string(value: object, what: str, max_length: int) -> str:
    """`assertString` (`rift:src/ipc/validation.ts:159-165`): a string, not empty, at most
    `max_length` UTF-16 code units, with no NUL."""
    if not isinstance(value, str):
        raise ModpackRuleError("not-a-string", f"The {what} must be a string")
    if value == "":
        raise ModpackRuleError("empty", f"The {what} must not be empty")
    if js_length(value) > max_length:
        raise ModpackRuleError("too-long", f"The {what} is longer than {max_length} characters")
    if "\0" in value:
        raise ModpackRuleError("nul-character", f"The {what} must not contain a NUL character")
    return value


def check_bounded_string(value: object, what: str, max_length: int) -> str:
    """`assertBoundedString` (`rift:src/ipc/validation.ts:177-180`): as
    `check_required_string`, but an empty string is a value."""
    if value == "":
        return ""
    return check_required_string(value, what, max_length)


# Bookmarks (rift:src/domain/servers/bookmarks.ts)

_HOST_NAME = re.compile(r"(?![-.])(?!.*\.\.)[A-Za-z0-9.-]{1,253}(?<![-.])")
"""`HOST_NAME_PATTERN` (`:47`): a hostname or IPv4 literal (labels of letters, digits and
hyphens, single dots, no leading or trailing dot or hyphen)."""

_IPV6 = re.compile(r"[0-9A-Fa-f:]{2,45}")
"""`IPV6_PATTERN` (`:50`), with at least two colons (`isIpv6Literal`, `:59-61`), so a
`host:port` is refused rather than read as an address."""

_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")
"""`\\p{Cc}` (`:52`)."""


def is_valid_server_host(host: str) -> bool:
    """`isValidServerHost` (`:64-66`), for a host already trimmed and unbracketed."""
    return _HOST_NAME.fullmatch(host) is not None or (
        _IPV6.fullmatch(host) is not None and host.count(":") >= 2
    )


def normalize_server_name(name: str) -> str:
    """A bookmark's name as `checkServerBookmark` stores it (`:76-79`): trimmed, not empty,
    at most 64 characters, no control character (checked after the trim, so a trailing
    newline is trimmed away and one inside the name is refused)."""
    trimmed = js_trim(name)
    if not trimmed:
        raise ModpackRuleError("empty-name", "The server name must not be empty")
    if js_length(trimmed) > MAX_SERVER_NAME_LENGTH:
        raise ModpackRuleError(
            "name-too-long", f"The server name is longer than {MAX_SERVER_NAME_LENGTH} characters"
        )
    if _CONTROL.search(trimmed):
        raise ModpackRuleError(
            "control-character", "The server name must not contain a control character"
        )
    return trimmed


def normalize_server_host(host: str) -> str:
    """A bookmark's host as `checkServerBookmark` stores it (`:81-82`): trimmed, brackets
    around an IPv6 literal removed (`unbracket`, `:55-57`), then a hostname, IPv4 or IPv6
    literal."""
    trimmed = js_trim(host)
    if trimmed.startswith("[") and trimmed.endswith("]"):
        trimmed = trimmed[1:-1]
    if not is_valid_server_host(trimmed):
        raise ModpackRuleError(
            "invalid-host", "The server host must be a host name, an IPv4 or an IPv6 address"
        )
    return trimmed


def check_server_port(port: object) -> int:
    """`checkServerBookmark`'s port rule (`:84-85`): an integer from 1 to 65535. A JSON
    `42420.0` is the integer 42420 to JavaScript, so an integral float is accepted and
    returned as an int; a boolean is not a number."""
    if isinstance(port, bool) or not isinstance(port, int | float):
        raise ModpackRuleError("invalid-port", "The server port must be a number")
    if isinstance(port, float):
        if not port.is_integer():
            raise ModpackRuleError("invalid-port", "The server port must be a whole number")
        port = int(port)
    if not MIN_SERVER_PORT <= port <= MAX_SERVER_PORT:
        raise ModpackRuleError(
            "invalid-port", f"The server port must be from {MIN_SERVER_PORT} to {MAX_SERVER_PORT}"
        )
    return port


def check_server_id(value: object) -> str:
    """`normalizeServerBookmarks`' id rule (`:138-139`): a string of 1 to 128 characters."""
    if not isinstance(value, str) or value == "" or js_length(value) > MAX_SERVER_ID_LENGTH:
        raise ModpackRuleError(
            "bad-id", f"The server id must be a string of 1 to {MAX_SERVER_ID_LENGTH} characters"
        )
    return value


def as_js_number(value: int | float) -> int | float:
    """A JSON number as JavaScript holds it, a double: an int too large for a double
    becomes infinite, and an integral value within 2**53 is returned as an int so it is
    written back without a decimal point, as `JSON.stringify` writes it."""
    try:
        number = float(value)
    except OverflowError:
        return math.inf if value > 0 else -math.inf
    if math.isfinite(number) and number.is_integer() and abs(number) <= 2**53:
        return int(number)
    return number


def read_last_launched(value: object) -> int | float:
    """`lastLaunched` as `normalizeServerBookmarks` reads it (`:150`): a finite number is
    kept, anything else is -1."""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return NEVER_LAUNCHED
    number = as_js_number(value)
    return number if math.isfinite(number) else NEVER_LAUNCHED


# Settings keys (rift:src/domain/mods/modConfigs.ts)

_WINDOWS_RESERVED_BASE_NAME = re.compile(
    r"(con|prn|aux|nul|clock\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])(\.[^\n\r\u2028\u2029]*)?",
    re.IGNORECASE | re.ASCII,
)
"""`WINDOWS_RESERVED_BASE_NAME` (`:11`). JavaScript's `/i` without the `u` flag folds only
ASCII letters (so the Kelvin sign is not a `k`), hence `re.ASCII`; its `.` does not match
the four line terminators."""

_WINDOWS_FORBIDDEN_CHARACTER = re.compile(r'[?*<>|":\x00-\x1f\x7f]')
"""`WINDOWS_FORBIDDEN_CHARACTER` (`:20`)."""

_HIDDEN_RANGES = (
    (0x00AD, 0x00AD),
    (0x034F, 0x034F),
    (0x0600, 0x0605),
    (0x061C, 0x061C),
    (0x06DD, 0x06DD),
    (0x070F, 0x070F),
    (0x0890, 0x0891),
    (0x08E2, 0x08E2),
    (0x115F, 0x1160),
    (0x17B4, 0x17B5),
    (0x180B, 0x180F),
    (0x200B, 0x200F),
    (0x202A, 0x202E),
    (0x2060, 0x206F),
    (0x3164, 0x3164),
    (0xFE00, 0xFE0F),
    (0xFEFF, 0xFEFF),
    (0xFFA0, 0xFFA0),
    (0xFFF0, 0xFFFB),
    (0x110BD, 0x110BD),
    (0x110CD, 0x110CD),
    (0x13430, 0x1343F),
    (0x1BCA0, 0x1BCA3),
    (0x1D173, 0x1D17A),
    (0xE0000, 0xE0FFF),
)
_HIDDEN_CHARACTER = re.compile(
    "[" + "".join(f"\\U{low:08x}-\\U{high:08x}" for low, high in _HIDDEN_RANGES) + "]"
)
"""`HIDDEN_UNICODE_NAME_CHARACTER` (`:28`): `[\\p{Cf}\\p{Default_Ignorable_Code_Point}]`.
Python's `unicodedata` has no Default_Ignorable property, so the ranges are listed: they
were generated by testing every code point against that regex in Node 26.14 (V8, ICU
78.3, Unicode 17.0) on 2026-12-20."""


def _check_setting_segment(segment: str, tail: str) -> None:
    """One `/` segment of a settings key (`assertSafeFileName` at `:45-53`, then
    `:91-101`). `tail` is the part Windows looks at for a trailing dot or space: the
    segment, or for the file name the part before `.json`."""
    if (
        segment == ""
        or js_length(segment) > MAX_SETTING_SEGMENT_LENGTH
        or "\0" in segment
        or segment in (".", "..")
        or "\\" in segment
    ):
        raise ModpackRuleError("bad-segment", "Each part of the path must be a safe file name")
    if _WINDOWS_FORBIDDEN_CHARACTER.search(segment):
        raise ModpackRuleError(
            "forbidden-character", "The path holds a character Windows does not allow in a name"
        )
    if _HIDDEN_CHARACTER.search(segment):
        raise ModpackRuleError(
            "hidden-character", "The path holds an invisible or direction-changing character"
        )
    if _WINDOWS_RESERVED_BASE_NAME.fullmatch(segment):
        raise ModpackRuleError("reserved-name", "The path uses a name Windows reserves for devices")
    if tail.endswith((".", " ")):
        raise ModpackRuleError("trailing-dot-or-space", "A name in the path ends in a dot or space")


def check_setting_key(key: object) -> str:
    """`assertModConfigKey` (`rift:src/domain/mods/modConfigs.ts:70-105`): a path relative to
    `ModConfig` with `/` separators, at most 512 characters, whose last segment ends in
    `.json` (any case) and whose every segment is a safe file name Windows accepts.

    Only the key's own rules: two keys that differ only in case are refused by the
    manifest (`find_case_collision`)."""
    if (
        not isinstance(key, str)
        or key == ""
        or js_length(key) > MAX_SETTING_KEY_LENGTH
        or "\0" in key
    ):
        raise ModpackRuleError(
            "bad-key", f"The settings path must be 1 to {MAX_SETTING_KEY_LENGTH} characters"
        )
    segments = key.split("/")
    file_name = segments[-1]
    if not file_name.lower().endswith(".json"):
        raise ModpackRuleError("not-json", "The settings path must name a .json file")
    stem = file_name[: -len(".json")]
    for index, segment in enumerate(segments):
        _check_setting_segment(segment, stem if index == len(segments) - 1 else segment)
    return key


def find_case_collision(keys: list[str]) -> str | None:
    """The first key whose lower-cased spelling an earlier key already has, or None.

    Two such keys are one file on Windows and macOS, so RiftLauncher refuses the block
    (`rift:src/ipc/handlers/modConfigs.ts:107-122`). Python's `str.lower` and JavaScript's
    `toLowerCase` both apply Unicode's full lower-case mapping."""
    folded: set[str] = set()
    for key in keys:
        lower = key.lower()
        if lower in folded:
            return key
        folded.add(lower)
    return None


_SHA256 = re.compile("[0-9a-f]{64}")


def check_sha256(value: object) -> str:
    """`parseModConfigEntry`'s digest rule (`rift:src/ipc/handlers/modConfigs.ts:77-78`):
    64 lowercase hex characters. Only the shape: whether it matches the text is checked
    when a file is written (`ModpackSetting.digest_matches`)."""
    digest = check_required_string(value, "settings digest", 64)
    if _SHA256.fullmatch(digest) is None:
        raise ModpackRuleError(
            "bad-digest", "The settings digest must be 64 lowercase hex characters"
        )
    return digest


# --- Models


_MODEL_CONFIG = ConfigDict(
    strict=True,
    frozen=True,
    extra="forbid",
)
"""Strict: a value of the wrong type is refused, never coerced. `extra="forbid"` because
the reader passes only the fields it knows (unknown fields in a file are ignored there,
ADR-1 decision 4); building a model with an unknown field is a programming error. Fields
are snake_case in Python and in API responses; the file's camelCase names are their
serialization aliases (`model_dump(by_alias=True)`), and the writer
(`services/modpack_format.py`) writes those."""


class ModpackMod(BaseModel):
    """One mod: its mod ID, the version to install and, when the pack has one, its
    display name (`ModpackModEntryType`; the name is optional since RiftLauncher #379)."""

    model_config = _MODEL_CONFIG

    modid: str
    version: str
    name: str | None = None

    @field_validator("modid")
    @classmethod
    def _modid(cls, value: str) -> str:
        return check_required_string(value, "mod id", MAX_MOD_ID_LENGTH)

    @field_validator("version")
    @classmethod
    def _version(cls, value: str) -> str:
        return check_required_string(value, "mod version", MAX_MOD_VERSION_LENGTH)

    @field_validator("name")
    @classmethod
    def _name(cls, value: str | None) -> str | None:
        return (
            None if value is None else check_required_string(value, "mod name", MAX_MOD_NAME_LENGTH)
        )


class ModpackServer(BaseModel):
    """One server bookmark (`ServerBookmarkType`, RiftLauncher #460). The name and host are
    stored as RiftLauncher stores them: trimmed, and the host without brackets."""

    model_config = _MODEL_CONFIG

    id: str
    name: str
    host: str
    port: int
    last_launched: int | float = Field(default=NEVER_LAUNCHED, serialization_alias="lastLaunched")

    @field_validator("id")
    @classmethod
    def _id(cls, value: str) -> str:
        return check_server_id(value)

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        return normalize_server_name(value)

    @field_validator("host")
    @classmethod
    def _host(cls, value: str) -> str:
        return normalize_server_host(value)

    @field_validator("port")
    @classmethod
    def _port(cls, value: int) -> int:
        return check_server_port(value)

    @field_validator("last_launched")
    @classmethod
    def _last_launched(cls, value: int | float) -> int | float:
        number = as_js_number(value)
        if not math.isfinite(number):
            raise ModpackRuleError("bad-last-launched", "lastLaunched must be a finite number")
        return number


class ModpackSetting(BaseModel):
    """One mod config file a pack carries (`ModConfigEntry`, RiftLauncher #363): its exact
    text and the sha256 of that text's UTF-8 bytes."""

    model_config = _MODEL_CONFIG

    sha256: str
    text: str

    @field_validator("sha256")
    @classmethod
    def _sha256(cls, value: str) -> str:
        return check_sha256(value)

    @field_validator("text")
    @classmethod
    def _text(cls, value: str) -> str:
        return check_bounded_string(value, "settings text", MAX_SETTING_TEXT_LENGTH)

    @classmethod
    def for_text(cls, text: str) -> Self:
        """The entry for `text`, with its digest computed."""
        return cls(sha256=sha256_of_text(text), text=text)

    def digest_matches(self) -> bool:
        """Whether `sha256` is the digest of `text`. RiftLauncher checks this only when it
        writes the file (`rift:src/ipc/handlers/modConfigs.ts:678`), so a pack whose entry
        was edited by hand still reads; the writer and an import refuse a mismatch."""
        return sha256_of_text(self.text) == self.sha256


class ModpackManifest(BaseModel):
    """A whole modpack (`ModpackManifestType`).

    `servers` and `settings` are empty when the pack has none; the writer leaves an empty
    one out of the file (ADR-1). The cross-row rules hold here: at most 50 servers, no id
    twice, no host (any case) and port twice, every settings key valid and no two keys
    that differ only in case. The entry and byte limits are the reader's and the
    writer's (`services/modpack_format.py`), because RiftLauncher applies them
    differently on each side.
    """

    model_config = _MODEL_CONFIG

    name: str
    game_version: str = Field(serialization_alias="gameVersion")
    mods: list[ModpackMod]
    servers: list[ModpackServer] = Field(default_factory=list[ModpackServer])
    settings: dict[str, ModpackSetting] = Field(default_factory=dict[str, ModpackSetting])

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        return check_required_string(value, "modpack name", MAX_PACK_NAME_LENGTH)

    @field_validator("game_version")
    @classmethod
    def _game_version(cls, value: str) -> str:
        return check_required_string(value, "modpack game version", MAX_GAME_VERSION_LENGTH)

    @field_validator("settings")
    @classmethod
    def _settings(cls, value: dict[str, ModpackSetting]) -> dict[str, ModpackSetting]:
        for key in value:
            check_setting_key(key)
        collision = find_case_collision(list(value))
        if collision is not None:
            raise ModpackRuleError(
                "case-collision",
                f"Settings path {collision!r} differs from another only in letter case",
            )
        return value

    @model_validator(mode="after")
    def _servers(self) -> Self:
        if len(self.servers) > MAX_SERVER_BOOKMARKS:
            raise ModpackRuleError(
                "too-many-servers", f"A modpack holds at most {MAX_SERVER_BOOKMARKS} servers"
            )
        ids: set[str] = set()
        addresses: set[tuple[str, int]] = set()
        for server in self.servers:
            if server.id in ids:
                raise ModpackRuleError("duplicate-id", f"Server id {server.id!r} is used twice")
            address = (server.host.lower(), server.port)
            if address in addresses:
                raise ModpackRuleError(
                    "duplicate", f"Server {server.host}:{server.port} is listed twice"
                )
            ids.add(server.id)
            addresses.add(address)
        return self

    @property
    def entry_count(self) -> int:
        """Mods, servers and settings together, the count `MAX_MODPACK_ENTRIES` bounds on
        export."""
        return len(self.mods) + len(self.servers) + len(self.settings)


# --- What a read dropped (ADR-1 decision 2)

ServerDropReason = Literal[
    "not-an-object",
    "bad-id",
    "duplicate-id",
    "bad-field-type",
    "empty-name",
    "name-too-long",
    "control-character",
    "invalid-host",
    "invalid-port",
    "duplicate",
]
"""Why one server row was dropped. The last six are RiftLauncher's own
`ServerBookmarkProblem` values (`rift:src/domain/servers/bookmarks.ts:42`); the first four
name the checks `normalizeServerBookmarks` makes before it (`:136-145`)."""

SettingsRefusalReason = Literal["bad-value", "bad-key", "too-many"]
"""RiftLauncher's `SettingsRefused.reason` (`rift:src/global.d.ts:507-510`)."""

MAX_REPORTED_SERVER_DROPS = 100
"""How many dropped rows the report lists one by one; `dropped_server_count` counts them
all. A file can hold many thousands of rows, and a report is meant to be read."""


class ModpackServerDrop(BaseModel):
    """One server row the reader dropped."""

    model_config = ConfigDict(frozen=True)

    index: int = Field(description="The row's position in the file's servers list, from 0")
    id: str | None = Field(description="The row's id, when it had a string one")
    reason: ServerDropReason
    message: str


class ModpackSettingsRefusal(BaseModel):
    """Why the settings block was dropped whole, and the key that caused it when one did."""

    model_config = ConfigDict(frozen=True)

    reason: SettingsRefusalReason
    key: str | None = None
    message: str


class ModpackReadReport(BaseModel):
    """What a read left out of the file, and why (ADR-1 decision 2).

    - `servers_ignored`: the file has a `servers` field that is not a list, so no row
      was read.
    - `dropped_servers`: the rows dropped one by one, at most
      `MAX_REPORTED_SERVER_DROPS` of them; `dropped_server_count` counts them all.
    - `servers_past_limit`: rows not read because 50 were already kept (RiftLauncher
      stops reading there).
    - `settings_refused`: why the settings block was dropped, or None.
    """

    model_config = ConfigDict(frozen=True)

    servers_ignored: bool = False
    dropped_servers: list[ModpackServerDrop] = Field(default_factory=list[ModpackServerDrop])
    dropped_server_count: int = 0
    servers_past_limit: int = 0
    settings_refused: ModpackSettingsRefusal | None = None

    @property
    def dropped_anything(self) -> bool:
        """Whether the read left anything out."""
        return (
            self.servers_ignored
            or self.dropped_server_count > 0
            or self.servers_past_limit > 0
            or self.settings_refused is not None
        )


class ModpackReadResult(BaseModel):
    """A file read as RiftLauncher reads it: the manifest and what was dropped."""

    model_config = ConfigDict(frozen=True)

    manifest: ModpackManifest
    report: ModpackReadReport
