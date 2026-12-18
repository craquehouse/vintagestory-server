"""Game configuration service for VintageStory server settings.

This service provides read and update operations for game server settings
via console commands (live updates) or file updates (restart-required settings).

Story 6.2: Game Settings API
Story 17.5: secret settings (Password) are withheld from every role but Admin (FR186)
Story 17.6: a setting whose game default is known carries it (FR188)
Story 25.1: serverconfig.json is read through one typed model (FR344, FR345)
Story 25.3: Entity Spawning is read from and set on the running game (FR349 to FR353)
"""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, Literal, TypeGuard
from urllib.parse import urlsplit

import structlog

from vintagestory_api.config import Settings
from vintagestory_api.middleware.auth import UserRole
from vintagestory_api.models.server import ServerState
from vintagestory_api.models.server_config import ServerConfigFile
from vintagestory_api.services.config_init import ENV_VAR_MAP, parse_env_value
from vintagestory_api.services.config_parse import (
    ConfigParseError,
    ParseErrorInfo,
    parse_config_text,
)
from vintagestory_api.services.console_replies import Reply, echo_of
from vintagestory_api.services.mod_update_alerts import DISCORD_HOSTS
from vintagestory_api.services.worlds import active_world

if TYPE_CHECKING:
    from vintagestory_api.services.pending_restart import PendingRestartState
    from vintagestory_api.services.server import ServerService

logger = structlog.get_logger()

# Type alias for value types
ValueType = Literal["string", "int", "bool", "float", "choice"]


# Type alias for bool format
BoolFormat = Literal["true_false", "0_1"]

# Where a setting's value lives (Story 25.3, Epic 25 ADR-6 decision 1): serverconfig.json,
# or the running game (the world save), read and set through the console only
SettingLocation = Literal["file", "game"]

# Where a game setting's value came from (ADR-5 decision 2)
GameValueSource = Literal["game", "last_seen", "unknown"]


@dataclass(frozen=True)
class SettingChoice:
    """One value of a choice setting (Story 27.3): the word the API and the console
    use, the number serverconfig.json stores, and what it means."""

    value: str
    stored: int
    description: str


class ServerSetting:
    """Definition of a server setting with update behavior."""

    key: str
    value_type: ValueType
    console_command: str | None
    requires_restart: bool
    live_update: bool
    bool_format: BoolFormat
    nullable: bool
    clear_command: str | None
    secret: bool
    default: bool | str | None
    location: SettingLocation
    choices: tuple[SettingChoice, ...]
    reply: re.Pattern[str] | None

    def __init__(
        self,
        key: str,
        value_type: ValueType,
        console_command: str | None = None,
        requires_restart: bool = False,
        live_update: bool = True,
        bool_format: BoolFormat = "true_false",
        nullable: bool = False,
        clear_command: str | None = None,
        secret: bool = False,
        default: bool | str | None = None,
        location: SettingLocation = "file",
        choices: tuple[SettingChoice, ...] = (),
        reply: re.Pattern[str] | None = None,
    ) -> None:
        """Initialize a server setting definition.

        Args:
            key: The setting key in serverconfig.json.
            value_type: The data type for this setting.
            console_command: Template with {value} placeholder for live updates.
            requires_restart: Whether this setting requires server restart.
            live_update: Whether this setting can be updated while server is running.
            bool_format: Format for boolean values in console commands.
            nullable: Whether the setting can have no value (null). Story 16.8: only
                settings whose VintageStory default is null; a blank string is stored
                as null.
            clear_command: Console command (no {value}) that clears the setting while
                the server runs. Without one, clearing a live setting writes the file
                and requires a restart.
            secret: The value is a secret: only the Admin role receives it (Story 17.5,
                FR186).
            default: The value VintageStory uses when `serverconfig.json` has no value
                for the setting; None when the manager does not know it. Story 17.6.
                This table is the one place defaults live.
            location: "file" (serverconfig.json) or "game": the value lives in the world
                save and is read and set through the console only (Story 25.3).
            choices: For a "choice" setting, its values (Story 27.3).
            reply: The game's confirmation of a console change, with a `value` group;
                when set, a console change waits for it (Story 27.3). None: the
                command is sent without waiting, as before.
        """
        self.key = key
        self.value_type = value_type
        self.console_command = console_command
        self.requires_restart = requires_restart
        self.live_update = live_update
        self.bool_format = bool_format
        self.nullable = nullable
        self.clear_command = clear_command
        self.secret = secret
        self.default = default
        self.location = location
        self.choices = choices
        self.reply = reply

    def choice_for_word(self, word: str) -> SettingChoice | None:
        """The choice named `word`, in any letter case."""
        folded = word.casefold()
        return next((c for c in self.choices if c.value == folded), None)

    def choice_for_stored(self, stored: object) -> SettingChoice | None:
        """The choice serverconfig.json stores as `stored`; None for any other value."""
        if isinstance(stored, bool) or not isinstance(stored, int):
            return None
        return next((c for c in self.choices if c.stored == stored), None)


SETTING_REPLY_TIMEOUT_SECONDS = 5.0
"""How long a setting with a `reply` waits for the game to confirm it (Epic 27 ADR-1)."""

# Story 27.3 (Epic 27 ADR-6): the game's reply, recorded on 1.22.7 (ADR-2)
WHITELIST_MODE_SET = re.compile(
    r"^[^\[]*\[Server Notification\] WhitelistMode set to (?P<value>Default|Off|On)$"
)

WHITELIST_MODE_CHOICES = (
    SettingChoice(
        "default",
        0,
        "The game's default: on for a dedicated server, so only whitelisted players can join",
    ),
    SettingChoice("off", 1, "Anyone with the address (and the password, if set) can join"),
    SettingChoice("on", 2, "Only whitelisted players can join"),
)


# Settings that support live updates via console commands
LIVE_SETTINGS: dict[str, ServerSetting] = {
    "ServerName": ServerSetting(
        key="ServerName",
        value_type="string",
        console_command="/serverconfig name {value}",
        live_update=True,
    ),
    "ServerDescription": ServerSetting(
        key="ServerDescription",
        value_type="string",
        console_command="/serverconfig description {value}",
        live_update=True,
        nullable=True,
    ),
    "WelcomeMessage": ServerSetting(
        key="WelcomeMessage",
        value_type="string",
        console_command="/serverconfig motd {value}",
        live_update=True,
    ),
    "MaxClients": ServerSetting(
        key="MaxClients",
        value_type="int",
        console_command="/serverconfig maxclients {value}",
        live_update=True,
    ),
    "MaxChunkRadius": ServerSetting(
        key="MaxChunkRadius",
        value_type="int",
        console_command="/serverconfig maxchunkradius {value}",
        live_update=True,
    ),
    "Password": ServerSetting(
        key="Password",
        value_type="string",
        console_command="/serverconfig password {value}",
        live_update=True,
        nullable=True,
        clear_command="/serverconfig nopassword",
        secret=True,
    ),
    "AllowPvP": ServerSetting(
        key="AllowPvP",
        value_type="bool",
        console_command="/serverconfig allowpvp {value}",
        live_update=True,
        bool_format="true_false",
    ),
    "AllowFireSpread": ServerSetting(
        key="AllowFireSpread",
        value_type="bool",
        console_command="/serverconfig allowfirespread {value}",
        live_update=True,
        bool_format="true_false",
    ),
    "AllowFallingBlocks": ServerSetting(
        key="AllowFallingBlocks",
        value_type="bool",
        console_command="/serverconfig allowfallingblocks {value}",
        live_update=True,
        bool_format="true_false",
    ),
    "EntitySpawning": ServerSetting(
        key="EntitySpawning",
        value_type="bool",
        console_command="/serverconfig entityspawning {value}",
        live_update=True,
        bool_format="true_false",
        # Story 25.3: the game keeps it in the world save and never in serverconfig.json
        # (Epic 25 ADR-6); the value comes from the game's console replies
        location="game",
    ),
    "WhitelistMode": ServerSetting(
        key="WhitelistMode",
        value_type="choice",
        console_command="/serverconfig whitelistmode {value}",
        live_update=True,
        default="default",
        choices=WHITELIST_MODE_CHOICES,
        reply=WHITELIST_MODE_SET,
    ),
    "PassTimeWhenEmpty": ServerSetting(
        key="PassTimeWhenEmpty",
        value_type="bool",
        console_command="/serverconfig passtimewhenempty {value}",
        live_update=True,
        bool_format="true_false",
    ),
    "Upnp": ServerSetting(
        key="Upnp",
        value_type="bool",
        console_command="/serverconfig upnp {value}",
        live_update=True,
        bool_format="0_1",  # uses 0/1
    ),
    "AdvertiseServer": ServerSetting(
        key="AdvertiseServer",
        value_type="bool",
        console_command="/serverconfig advertise {value}",
        live_update=True,
        bool_format="0_1",  # uses 0/1
    ),
    # Restart-required settings (no console_command)
    "Port": ServerSetting(
        key="Port",
        value_type="int",
        console_command=None,
        requires_restart=True,
        live_update=False,
    ),
    "Ip": ServerSetting(
        key="Ip",
        value_type="string",
        console_command=None,
        requires_restart=True,
        live_update=False,
        nullable=True,
    ),
}

REDACTED = "[redacted]"
"""What a role other than Admin receives in place of a secret value in a config file (FR186)."""

SECRET_SETTING_KEYS: frozenset[str] = frozenset(
    key for key, setting in LIVE_SETTINGS.items() if setting.secret
)
"""Keys of serverconfig.json whose values only the Admin role receives (Story 17.5)."""

UNMANAGED_SECRET_KEYS: frozenset[str] = frozenset({"StartupCommands"})
"""serverconfig.json keys that are not managed settings and hold secrets (Epic 19 ADR-2)."""

SECRET_KEY_FRAGMENTS: tuple[str, ...] = (
    "password",
    "passwd",
    "secret",
    "token",
    "apikey",
    "privatekey",
    "accesskey",
    "credential",
    "webhook",
    "authorization",
)
"""A key that contains one of these, after normalising, is a secret (Epic 19 ADR-2)."""


def _normalise_key(key: str) -> str:
    """casefold() and remove "_", "-", "." and spaces."""
    folded = key.casefold()
    for separator in ("_", "-", ".", " "):
        folded = folded.replace(separator, "")
    return folded


_SECRET_KEYS_NORMALISED = frozenset(
    _normalise_key(key) for key in SECRET_SETTING_KEYS | UNMANAGED_SECRET_KEYS
)


def _is_json_object(value: object) -> TypeGuard[dict[str, Any]]:
    """Whether parsed JSON is an object. `json.loads` only builds dicts with string keys."""
    return isinstance(value, dict)


def _is_json_array(value: object) -> TypeGuard[list[Any]]:
    """Whether parsed JSON is an array."""
    return isinstance(value, list)


def is_secret_key(key: str) -> bool:
    """Whether a config key names a secret (Epic 19 ADR-2).

    A secret setting (Password), an unmanaged secret key (StartupCommands), or a key
    containing one of SECRET_KEY_FRAGMENTS, all compared after _normalise_key (letter
    case, "_", "-", "." and spaces ignored).
    """
    normalised = _normalise_key(key)
    if normalised in _SECRET_KEYS_NORMALISED:
        return True
    return any(fragment in normalised for fragment in SECRET_KEY_FRAGMENTS)


def is_secret_value(value: str) -> bool:
    """Whether a string is a URL with user info or a Discord webhook URL (Epic 19 ADR-2 decision 4).

    User info counts with or without a password. A Discord webhook URL is one on a
    host in mod_update_alerts.DISCORD_HOSTS (discord.com, discordapp.com,
    ptb.discord.com, canary.discord.com) whose path starts with /api/webhooks/.
    """
    try:
        parts = urlsplit(value)
        if not (parts.scheme and parts.netloc):
            return False
        if parts.username is not None:
            return True
        hostname = parts.hostname
    except ValueError:
        return False
    return (
        hostname is not None
        and hostname.lower() in DISCORD_HOSTS
        and parts.path.startswith("/api/webhooks/")
    )


def has_secret_value(value: object) -> bool:
    """Whether a secret is set: anything but null and the empty string."""
    return value is not None and value != ""


def _redact(value: object) -> object:
    """The walk behind redact_secrets: a new value, the argument unchanged."""
    if _is_json_object(value):
        return {
            key: REDACTED if is_secret_key(key) and has_secret_value(item) else _redact(item)
            for key, item in value.items()
        }
    if _is_json_array(value):
        return [_redact(item) for item in value]
    if isinstance(value, str) and is_secret_value(value):
        return REDACTED
    return value


def redact_secrets(content: object) -> object:
    """Parsed JSON with every secret replaced by REDACTED, at every depth (Epic 19 ADR-2).

    A secret key's (is_secret_key) whole value, of any type, is replaced unless it is
    null or "" (has_secret_value); any other string is replaced when is_secret_value
    (a URL with user info or a Discord webhook URL), under any key name. Fails closed:
    if the walk hits the recursion limit the whole content is REDACTED. The argument
    is not changed.
    """
    try:
        return _redact(content)
    except RecursionError:
        return REDACTED


class SettingInfo:
    """Information about a single server setting."""

    def __init__(
        self,
        key: str,
        value: Any,
        value_type: ValueType,
        live_update: bool,
        requires_restart: bool,
        env_managed: bool,
        env_var: str | None = None,
        secret: bool = False,
        configured: bool | None = None,
        default: bool | str | None = None,
        source: GameValueSource | None = None,
        observed_at: datetime | None = None,
        choices: tuple[SettingChoice, ...] = (),
    ) -> None:
        """Initialize setting info.

        Args:
            key: The setting key.
            value: Current value from serverconfig.json.
            value_type: The data type for this setting.
            live_update: Whether this setting can be updated while server is running.
            requires_restart: Whether this setting requires server restart.
            env_managed: Whether this setting is managed by an environment variable.
            env_var: The environment variable name if env_managed is True.
            secret: Whether the value is a secret that only the Admin role receives
                (Story 17.5).
            configured: Set only when a secret value was withheld: whether the secret
                is set. None when the value is included.
            default: The game's value when `value` is None, if the manager knows it
                (Story 17.6). None when unknown.
            source: For a game setting, where `value` came from (Story 25.3): "game"
                (reported since this start), "last_seen" or "unknown".
            observed_at: For a game setting, when the game reported `value`.
            choices: For a choice setting, its values and their meaning (Story 27.3).
        """
        self.key = key
        self.value = value
        self.type = value_type
        self.live_update = live_update
        self.requires_restart = requires_restart
        self.env_managed = env_managed
        self.env_var = env_var
        self.secret = secret
        self.configured = configured
        self.default = default
        self.source = source
        self.observed_at = observed_at
        self.choices = choices

    def to_dict(self) -> dict[str, Any]:
        """Convert to dictionary for API response."""
        result = {
            "key": self.key,
            "value": self.value,
            "type": self.type,
            "live_update": self.live_update,
            "env_managed": self.env_managed,
        }
        if self.requires_restart:
            result["requires_restart"] = True
        if self.env_var:
            result["env_var"] = self.env_var
        if self.secret:
            result["secret"] = True
        if self.configured is not None:
            result["configured"] = self.configured
        if self.default is not None:
            result["default"] = self.default
        if self.source is not None:
            result["source"] = self.source
        if self.observed_at is not None:
            result["observed_at"] = self.observed_at.isoformat()
        if self.choices:
            result["choices"] = [
                {"value": c.value, "description": c.description} for c in self.choices
            ]
        return result


class SettingsResponse:
    """Response containing all settings with metadata."""

    def __init__(
        self,
        settings: list[SettingInfo],
        source_file: str,
        last_modified: datetime,
    ) -> None:
        """Initialize settings response.

        Args:
            settings: List of setting info objects.
            source_file: Name of the source file.
            last_modified: Last modification time of the file.
        """
        self.settings = settings
        self.source_file = source_file
        self.last_modified = last_modified

    def to_dict(self) -> dict[str, Any]:
        """Convert to dictionary for API response."""
        return {
            "settings": [s.to_dict() for s in self.settings],
            "source_file": self.source_file,
            "last_modified": self.last_modified.isoformat(),
        }


class UpdateResult:
    """Result of a setting update operation."""

    def __init__(
        self,
        key: str,
        value: Any,
        method: Literal["console_command", "file_update"],
        pending_restart: bool,
    ) -> None:
        """Initialize update result.

        Args:
            key: The setting key that was updated.
            value: The new value.
            method: How the update was applied.
            pending_restart: Whether a restart is now pending.
        """
        self.key = key
        self.value = value
        self.method = method
        self.pending_restart = pending_restart

    def to_dict(self) -> dict[str, Any]:
        """Convert to dictionary for API response."""
        return {
            "key": self.key,
            "value": self.value,
            "method": self.method,
            "pending_restart": self.pending_restart,
        }


class GameConfigError(Exception):
    """Base exception for game configuration errors."""

    def __init__(self, message: str, code: str) -> None:
        """Initialize error with message and code.

        Args:
            message: Human-readable error message.
            code: Machine-readable error code.
        """
        super().__init__(message)
        self.message = message
        self.code = code


class SettingUnknownError(GameConfigError):
    """Raised when attempting to access an unknown setting."""

    def __init__(self, key: str) -> None:
        super().__init__(
            message=f"Unknown setting: '{key}'",
            code="SETTING_UNKNOWN",
        )


class SettingEnvManagedError(GameConfigError):
    """Raised when attempting to update an env-managed setting."""

    def __init__(self, key: str, env_var: str) -> None:
        super().__init__(
            message=f"Setting '{key}' is managed by environment variable {env_var}",
            code="SETTING_ENV_MANAGED",
        )
        self.env_var = env_var


class SettingUpdateFailedError(GameConfigError):
    """Raised when a setting update fails."""

    def __init__(self, key: str, reason: str) -> None:
        super().__init__(
            message=f"Failed to update setting '{key}': {reason}",
            code="SETTING_UPDATE_FAILED",
        )


class ServerConfigInvalidError(Exception):
    """serverconfig.json is not valid JSON or not a JSON object (Story 25.1, FR345).

    `info` is the `parse_error` of the 422 CONFIG_FILE_INVALID response.
    """

    def __init__(self, info: ParseErrorInfo) -> None:
        super().__init__(info.message)
        self.info = info
        self.message = f"serverconfig.json could not be read: {info.message}"


NOT_AN_OBJECT_MESSAGE = "The file is not a JSON object"


@dataclass(frozen=True)
class LoadedServerConfig:
    """serverconfig.json as parsed (`raw`, the one that is written) and as typed (`model`)."""

    raw: dict[str, Any]
    model: ServerConfigFile
    invalid_keys: tuple[str, ...] = ()
    """Named keys read as missing because of their type (dotted, e.g. "ModPaths")."""


class SettingNeedsRunningServerError(GameConfigError):
    """A game setting changes only while the game runs and is ready (Story 25.3, 409)."""

    def __init__(self, key: str) -> None:
        super().__init__(
            message=(
                f"Setting '{key}' is kept by the running game and changes only after the "
                "manager has seen the game server start and become ready"
            ),
            code="SETTING_NEEDS_RUNNING_SERVER",
        )


class SettingNoReplyError(GameConfigError):
    """The game did not confirm a change in time (Story 25.3, 502)."""

    def __init__(self, key: str) -> None:
        super().__init__(
            message=f"Failed to update setting '{key}': the game server did not confirm it",
            code="SETTING_UPDATE_FAILED",
        )


class SettingValueInvalidError(GameConfigError):
    """Raised when a setting value fails validation."""

    def __init__(self, key: str, reason: str) -> None:
        super().__init__(
            message=f"Invalid value for setting '{key}': {reason}",
            code="SETTING_VALUE_INVALID",
        )


class GameConfigService:
    """Service for reading and updating game server settings.

    This service provides:
    - Reading all settings with metadata (type, live_update, env_managed)
    - Updating settings via console commands (live) or file updates (restart-required)
    - Detection of env-managed settings (VS_CFG_* environment variables)

    Update strategy:
    1. If server is running AND setting supports live_update → console command
    2. If server is stopped OR setting requires restart → file update
    """

    def __init__(
        self,
        settings: Settings | None = None,
        server_service: ServerService | None = None,
        pending_restart_state: PendingRestartState | None = None,
        block_env_managed_settings: bool = True,
    ) -> None:
        """Initialize the game config service.

        Args:
            settings: Application settings. If None, creates new Settings instance.
            server_service: ServerService for checking state and sending commands.
            pending_restart_state: PendingRestartState for tracking restart requirements.
            block_env_managed_settings: Whether to block updates to env-managed settings.
        """
        self._settings = settings or Settings()
        self._server_service = server_service
        self._pending_restart_state = pending_restart_state
        self._block_env_managed = block_env_managed_settings

    @property
    def config_path(self) -> Path:
        """Path to serverconfig.json."""
        return active_world(self._settings).data_dir / "serverconfig.json"

    def _get_env_var_for_setting(self, key: str) -> str | None:
        """Get the env var name that manages this setting, if any.

        Args:
            key: The setting key to check.

        Returns:
            The environment variable name if this setting is env-managed, None otherwise.
        """
        for env_var, (config_key, _) in ENV_VAR_MAP.items():
            if config_key == key and env_var in os.environ:
                return env_var
        return None

    def is_server_running(self) -> bool:
        """Check if the game server is currently running.

        Returns:
            True if server is running, False otherwise.
        """
        if self._server_service is None:
            return False
        status = self._server_service.get_server_status()
        return status.state == ServerState.RUNNING

    def read_config(self, *, log_invalid: bool = True) -> LoadedServerConfig:
        """Read serverconfig.json through the typed model (Story 25.1, Epic 25 ADR-1).

        The text is parsed as strict JSON (Epic 23 ADR-1). A named key whose value has the
        wrong type is read as missing and, when `log_invalid`, logged with its name only
        (ADR-1 decision 3). The Prometheus scrape reads without logging, so a scrape every
        few seconds does not repeat the warning (Story 22.2's no-warning rule).

        Raises:
            FileNotFoundError: If the file does not exist.
            ServerConfigInvalidError: If it is not valid JSON or not a JSON object.
            OSError: If it cannot be read.
        """
        if not self.config_path.exists():
            raise FileNotFoundError(f"Config file not found: {self.config_path}")
        text = self.config_path.read_text(encoding="utf-8")
        try:
            parsed = parse_config_text(text, strict=True)
        except ConfigParseError as e:
            raise ServerConfigInvalidError(e.info) from None
        if not _is_json_object(parsed):
            raise ServerConfigInvalidError(ParseErrorInfo(NOT_AN_OBJECT_MESSAGE, None, None))
        read = ServerConfigFile.from_raw(parsed)
        for key in read.invalid_keys if log_invalid else ():
            logger.warning("serverconfig_field_invalid", key=key)
        return LoadedServerConfig(raw=parsed, model=read.model, invalid_keys=read.invalid_keys)

    def _get_config_mtime(self) -> datetime:
        """Get the last modification time of serverconfig.json.

        Returns:
            Last modification time as UTC datetime.
        """
        stat = self.config_path.stat()
        return datetime.fromtimestamp(stat.st_mtime, tz=UTC)

    def get_settings(self, role: str | None = None) -> SettingsResponse:
        """Get all managed settings with metadata.

        Secret settings (Story 17.5, FR186) are redacted unless the Admin role is
        passed (Epic 17 ADR-4 decision 4): their value is None and `configured` says
        whether the secret is set. The Admin role receives the value.

        Args:
            role: The caller's role. Only UserRole.ADMIN receives secret values; any
                other value, None included, receives the redacted form.

        Returns:
            SettingsResponse containing all settings with type, live_update, and env_managed info.

        Raises:
            FileNotFoundError: If serverconfig.json does not exist.
            ServerConfigInvalidError: If it is not valid JSON or not an object (Story 25.1).
        """
        loaded = self.read_config()
        config = loaded.raw
        last_modified = self._get_config_mtime()

        reveal_secrets = role == UserRole.ADMIN
        settings_list: list[SettingInfo] = []

        for key, setting_def in LIVE_SETTINGS.items():
            if setting_def.location == "game":
                settings_list.append(self._game_setting_info(key, setting_def))
                continue
            value = loaded.model.value_of(key)
            if setting_def.value_type == "choice":
                # The file stores a number; an unknown one reads as no value (Story 27.3)
                choice = setting_def.choice_for_stored(value)
                value = None if choice is None else choice.value
            configured: bool | None = None
            if setting_def.secret and not reveal_secrets:
                folded = key.casefold()
                configured = any(
                    has_secret_value(v) for k, v in config.items() if k.casefold() == folded
                )
                value = None
            env_var = self._get_env_var_for_setting(key)

            setting_info = SettingInfo(
                key=key,
                value=value,
                value_type=setting_def.value_type,
                live_update=setting_def.live_update,
                requires_restart=setting_def.requires_restart,
                env_managed=env_var is not None,
                env_var=env_var,
                secret=setting_def.secret,
                configured=configured,
                default=setting_def.default,
                choices=setting_def.choices,
            )
            settings_list.append(setting_info)

        logger.debug(
            "settings_retrieved",
            count=len(settings_list),
            source_file=self.config_path.name,
        )

        return SettingsResponse(
            settings=settings_list,
            source_file=self.config_path.name,
            last_modified=last_modified,
        )

    def _game_setting_info(self, key: str, setting_def: ServerSetting) -> SettingInfo:
        """A setting the game keeps, from its last console reply (Story 25.3, ADR-5)."""
        value: bool | None = None
        source: GameValueSource = "unknown"
        observed_at: datetime | None = None
        if self._server_service is not None:
            watcher = self._server_service.entity_spawning
            record = watcher.record
            if record is not None:
                value = record.value
                observed_at = record.observed_at
                running = self._server_service.game_server_pid is not None
                source = "game" if running and watcher.seen_since_start else "last_seen"
        env_var = self._get_env_var_for_setting(key)
        return SettingInfo(
            key=key,
            value=value,
            value_type=setting_def.value_type,
            live_update=setting_def.live_update,
            requires_restart=setting_def.requires_restart,
            env_managed=env_var is not None,
            env_var=env_var,
            source=source,
            observed_at=observed_at,
        )

    def get_max_clients(self) -> int | None:
        """MaxClients from serverconfig.json (Epic 22 ADR-4).

        None when the file does not exist yet or the value is not a whole number.
        Raises when the file exists but cannot be read, or ServerConfigInvalidError when it
        is not valid JSON (the metrics collector logs and skips a failing source).
        """
        if not self.config_path.exists():
            return None
        return self.read_config(log_invalid=False).model.max_clients

    def _validate_value(
        self, key: str, value: Any, value_type: ValueType, nullable: bool = False
    ) -> Any:
        """Validate and coerce a value to the expected type.

        Story 16.8: a nullable setting accepts None, and a blank string (empty or only
        whitespace) for it becomes None. None for any other setting is rejected instead
        of being stored as the text "None".

        Args:
            key: The setting key (for error messages).
            value: The value to validate.
            value_type: The expected type.
            nullable: Whether the setting accepts no value (null).

        Returns:
            The validated and coerced value, or None for a cleared nullable setting.

        Raises:
            SettingValueInvalidError: If the value cannot be coerced to the expected type.
        """
        if value is None:
            if nullable:
                return None
            raise SettingValueInvalidError(key, "This setting cannot be empty (null)")
        if nullable and isinstance(value, str) and value.strip() == "":
            return None

        try:
            # If already correct type, return as-is
            if value_type == "string" and isinstance(value, str):
                return value
            if value_type == "int" and isinstance(value, int) and not isinstance(value, bool):
                return value
            if value_type == "bool" and isinstance(value, bool):
                return value
            if value_type == "float":
                if isinstance(value, (int, float)) and not isinstance(value, bool):
                    return float(value)

            if value_type == "choice":
                # Choices are checked by _validate_choice before any coercion
                raise ValueError("choice")
            # Try to coerce using parse_env_value
            str_value = str(value)
            return parse_env_value(str_value, value_type)

        except ValueError as e:
            raise SettingValueInvalidError(
                key,
                f"Expected {value_type}, got {type(value).__name__}: {value}",
            ) from e

    def _validate_choice(self, key: str, value: Any, setting_def: ServerSetting) -> str:
        """A listed word of a choice setting, in lower case (Story 27.3)."""
        choice = setting_def.choice_for_word(value) if isinstance(value, str) else None
        if choice is None:
            words = ", ".join(c.value for c in setting_def.choices)
            raise SettingValueInvalidError(key, f"Expected one of: {words}")
        return choice.value

    def _sanitize_string_for_console(self, key: str, value: str) -> str:
        """Sanitize a string value for safe use in console commands.

        Prevents command injection by rejecting strings with dangerous characters.
        Console commands use double quotes for strings, so embedded quotes could
        break out of the string context.

        Args:
            key: The setting key (for error messages).
            value: The string value to sanitize.

        Returns:
            The sanitized string (unchanged if valid).

        Raises:
            SettingValueInvalidError: If the string contains dangerous characters.
        """
        # Reject strings containing double quotes - these could break command syntax
        # Example attack: 'Test"; /stop' would become '/serverconfig name "Test"; /stop"'
        if '"' in value:
            raise SettingValueInvalidError(
                key,
                "String values cannot contain double quotes",
            )

        # Also reject backslashes as they could be used for escape sequences
        if "\\" in value:
            raise SettingValueInvalidError(
                key,
                "String values cannot contain backslashes",
            )

        # Reject newlines/carriage returns which could inject additional commands
        if "\n" in value or "\r" in value:
            raise SettingValueInvalidError(
                key,
                "String values cannot contain newlines",
            )

        return value

    async def update_setting(self, key: str, value: Any) -> UpdateResult:
        """Update a server setting.

        Uses console command for live updates when server is running,
        or file update when server is stopped or setting requires restart.

        Args:
            key: The setting key to update.
            value: The new value to set.

        Returns:
            UpdateResult containing the update method and pending_restart status.

        Raises:
            SettingUnknownError: If the setting key is not recognized.
            SettingEnvManagedError: If the setting is managed by an env var.
            SettingValueInvalidError: If the value fails validation.
            SettingUpdateFailedError: If the update fails.
        """
        # Validate setting exists
        if key not in LIVE_SETTINGS:
            raise SettingUnknownError(key)

        setting_def = LIVE_SETTINGS[key]

        # Validate and coerce value type
        if setting_def.value_type == "choice":
            validated_value = self._validate_choice(key, value, setting_def)
        else:
            validated_value = self._validate_value(
                key, value, setting_def.value_type, setting_def.nullable
            )

        # Sanitize string values for command injection prevention
        if setting_def.value_type == "string" and isinstance(validated_value, str):
            validated_value = self._sanitize_string_for_console(key, validated_value)

        # Check if env-managed
        if self._block_env_managed:
            env_var = self._get_env_var_for_setting(key)
            if env_var is not None:
                raise SettingEnvManagedError(key, env_var)

        if setting_def.location == "game":
            result = await self._update_game_setting(key, validated_value)
            self._track_pending_edit(key, result)
            return result

        # Determine update method
        server_running = self.is_server_running()
        use_console = server_running and setting_def.live_update

        if use_console and validated_value is None:
            # Story 16.8: clear with the setting's own command; without one (Description)
            # write the file and require a restart, like restart-required settings.
            if setting_def.clear_command is not None:
                result = await self._execute_console_command(key, None, setting_def)
            else:
                result = await self._update_config_file(
                    key, None, setting_def, requires_restart=True
                )
        elif use_console:
            result = await self._execute_console_command(key, validated_value, setting_def)
        else:
            result = await self._update_config_file(key, validated_value, setting_def)

        # Only after a successful update: a refused or failed one changes no pending edit
        self._track_pending_edit(key, result)
        return result

    async def _update_game_setting(self, key: str, value: Any) -> UpdateResult:
        """Set a setting the game keeps, through the console (Story 25.3, ADR-6 decision 2).

        Only while the game runs and has logged that it is ready; the result carries the
        value the game reported. serverconfig.json is never touched.

        Raises:
            SettingNeedsRunningServerError: The game is stopped or not ready yet.
            SettingNoReplyError: The game did not confirm the change in time.
        """
        service = self._server_service
        if service is None or not self.is_server_running() or not service.entity_spawning.is_ready:
            raise SettingNeedsRunningServerError(key)
        if not isinstance(value, bool):
            raise SettingValueInvalidError(key, "Expected bool")
        reported = await service.entity_spawning.set(value)
        if reported is None:
            raise SettingNoReplyError(key)
        logger.info("setting_updated", key=key, method="console_command", value=reported)
        return UpdateResult(
            key=key, value=reported, method="console_command", pending_restart=False
        )

    def _track_pending_edit(self, key: str, result: UpdateResult) -> None:
        """Record or drop the key's pending edit (Story 22.7, ADR-15 decisions 1 and 4).

        A restart-required file write while a game process lives is recorded, because the
        game can rewrite serverconfig.json with its own value before the next start. Any
        other successful update is newer than the key's edit and drops it.
        """
        if self._server_service is None:
            return
        store = self._server_service.pending_config_edits
        if (
            result.method == "file_update"
            and result.pending_restart
            and self._server_service.game_server_pid is not None
        ):
            store.record(key, result.value)
        else:
            store.drop([key], reason="changed_again")

    def _format_bool_for_console(self, value: bool, bool_format: BoolFormat) -> str:
        """Format a boolean value for a console command.

        Args:
            value: The boolean value.
            bool_format: The format to use.

        Returns:
            Formatted string representation.
        """
        if bool_format == "0_1":
            return "1" if value else "0"
        return "true" if value else "false"

    async def _execute_console_command(
        self, key: str, value: Any, setting_def: ServerSetting
    ) -> UpdateResult:
        """Execute a console command to update a setting.

        Args:
            key: The setting key.
            value: The value to set.
            setting_def: The setting definition.

        Returns:
            UpdateResult for the update.

        Raises:
            SettingUpdateFailedError: If the console command fails.
        """
        if self._server_service is None:
            raise SettingUpdateFailedError(key, "ServerService not available")

        if value is None:
            # Story 16.8: clearing uses the setting's clear command (no value)
            if setting_def.clear_command is None:
                raise SettingUpdateFailedError(key, "No console command clears this setting")
            formatted_value = ""
            command = setting_def.clear_command
        else:
            if setting_def.console_command is None:
                raise SettingUpdateFailedError(key, "No console command available")

            # Format value for console command
            if setting_def.value_type == "bool":
                formatted_value = self._format_bool_for_console(value, setting_def.bool_format)
            else:
                formatted_value = str(value)

            # Build command
            command = setting_def.console_command.format(value=formatted_value)

        # Execute command
        # Don't log secret values (Story 17.5: follows the secret flag)
        if setting_def.secret:
            logger.info("executing_console_command", key=key, value="***")
        else:
            logger.info("executing_console_command", key=key, value=formatted_value)

        if setting_def.reply is not None:
            # Story 27.3: wait for the game's confirmation, which only a ready game sends
            if not self._server_service.game_ready:
                raise SettingNeedsRunningServerError(key)
            value = await self._confirmed(key, command, setting_def.reply)
        elif not await self._server_service.send_command(command):
            raise SettingUpdateFailedError(key, "Console command failed")

        logger.info(
            "setting_updated",
            key=key,
            method="console_command",
            pending_restart=False,
        )

        return UpdateResult(
            key=key,
            value=value,
            method="console_command",
            pending_restart=False,
        )

    async def _confirmed(self, key: str, command: str, reply: re.Pattern[str]) -> str:
        """Send a command and return the value the game confirmed, in lower case.

        Raises:
            SettingNoReplyError: No confirmation in time, or the game stopped meanwhile.
            SettingUpdateFailedError: The game is not running.
        """
        service = self._server_service
        if service is None:
            raise SettingUpdateFailedError(key, "ServerService not available")
        answer = await service.console_replies.expect(
            [reply],
            lambda: service.send_command(command),
            SETTING_REPLY_TIMEOUT_SECONDS,
            after=echo_of(command),
        )
        if answer == "not_sent":
            raise SettingUpdateFailedError(key, "Console command failed")
        if not isinstance(answer, Reply):
            logger.warning("setting_reply_timeout", key=key, outcome=answer)
            raise SettingNoReplyError(key)
        return answer.match.group("value").casefold()

    async def _update_config_file(
        self,
        key: str,
        value: Any,
        setting_def: ServerSetting,
        requires_restart: bool | None = None,
    ) -> UpdateResult:
        """Update a setting in the config file.

        Args:
            key: The setting key.
            value: The value to set (None is written as JSON null).
            setting_def: The setting definition.
            requires_restart: Override for whether the change needs a restart;
                defaults to the setting definition's requires_restart.

        Returns:
            UpdateResult for the update.

        Raises:
            ServerConfigInvalidError: If serverconfig.json is not valid JSON (Story 25.1);
                the file is not touched.
            SettingUpdateFailedError: If the file update fails.
        """
        try:
            config = self.read_config().raw
            choice = setting_def.choice_for_word(value) if isinstance(value, str) else None
            # A choice setting stores its number (Story 27.3)
            config[key] = choice.stored if setting_def.value_type == "choice" and choice else value

            # Atomic write using temp file + rename
            temp_path = self.config_path.with_suffix(".tmp")
            temp_path.write_text(json.dumps(config, indent=2))
            temp_path.rename(self.config_path)

            # Only a live game waits for a restart; a stopped one loads the file at its
            # next start
            game_lives = (
                self._server_service is not None
                and self._server_service.game_server_pid is not None
            )
            pending_restart = game_lives and (
                setting_def.requires_restart if requires_restart is None else requires_restart
            )
            if pending_restart and self._pending_restart_state is not None:
                self._pending_restart_state.require_restart(
                    f"Setting '{key}' changed - requires server restart"
                )

            # Don't log secret values (Story 17.5: follows the secret flag)
            if setting_def.secret:
                logger.info(
                    "setting_updated",
                    key=key,
                    method="file_update",
                    pending_restart=pending_restart,
                    value="***",
                )
            else:
                logger.info(
                    "setting_updated",
                    key=key,
                    method="file_update",
                    pending_restart=pending_restart,
                    value=value,
                )

            return UpdateResult(
                key=key,
                value=value,
                method="file_update",
                pending_restart=pending_restart,
            )

        except ServerConfigInvalidError:
            raise
        except Exception as e:
            logger.error("config_file_update_failed", key=key, error=str(e))
            raise SettingUpdateFailedError(key, str(e)) from e
