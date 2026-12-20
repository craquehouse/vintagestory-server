"""The installed game's play styles and world options (Epic 32 ADR-1).

Story 32.1: The API Reads the Game's World Options (FR415)

The game keeps them in no asset file. Each of its own mods (`Mods/VSSurvivalMod.dll`,
`Mods/VSCreativeMod.dll`) carries them as a JSON string in the `WorldConfig` property of
its `ModInfo` assembly attribute. In the file that is an ECMA-335 named property argument
(II.23.3): `0x54` (a property), `0x0E` (of type string), the name as a SerString
(`0x0B` and `WorldConfig`), then the value as a SerString: a compressed length (II.23.2)
and that many UTF-8 bytes, or `0xFF` for null. The reader looks for those bytes; no
metadata library is needed (ADR-1 decision 1).

Files are merged as the game merges them: play styles by first code, stably sorted by
`listOrder` (`WorldConfig.LoadPlayStyles`); options by first code, each inserted after
the last option of its category, so categories keep the order they first appear in
(`GuiScreenWorldCustomize`).

`read_catalogue` labels them from the game's `assets/game/lang/en.json` and caches the
result per installed version and files (ADR-1 decisions 2 to 4).
"""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import cast

import structlog
from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError, field_validator

from vintagestory_api.config import Settings
from vintagestory_api.services.config_parse import ConfigParseError, parse_config_text
from vintagestory_api.services.install_recovery import read_installed_version
from vintagestory_api.services.worlds import MAIN_WORLD_ID, current_registry, world_for

logger = structlog.get_logger()

WORLD_CONFIG_PROPERTY = b"\x54\x0e\x0bWorldConfig"
"""A named property argument of type string, called `WorldConfig` (ECMA-335 II.23.3)."""

NULL_STRING = 0xFF
"""The SerString length byte of a null string."""


def _read_compressed_length(data: bytes, pos: int) -> tuple[int, int] | None:
    """The compressed unsigned integer at `pos` (ECMA-335 II.23.2) and the position after it.

    None when the bytes end first or the first byte fits no encoding.
    """
    if pos >= len(data):
        return None
    first = data[pos]
    if first & 0x80 == 0:
        return first, pos + 1
    if first & 0xC0 == 0x80:
        if pos + 2 > len(data):
            return None
        return ((first & 0x3F) << 8) | data[pos + 1], pos + 2
    if first & 0xE0 == 0xC0:
        if pos + 4 > len(data):
            return None
        value = ((first & 0x1F) << 24) | (data[pos + 1] << 16) | (data[pos + 2] << 8)
        return value | data[pos + 3], pos + 4
    return None


def find_world_config_strings(data: bytes) -> list[str]:
    """Every non-null `WorldConfig` string in an assembly's bytes, in file order.

    A hit whose length runs past the end or whose bytes are not UTF-8 is skipped.
    """
    found: list[str] = []
    start = 0
    while (hit := data.find(WORLD_CONFIG_PROPERTY, start)) != -1:
        start = hit + 1
        pos = hit + len(WORLD_CONFIG_PROPERTY)
        if pos < len(data) and data[pos] == NULL_STRING:
            continue
        length = _read_compressed_length(data, pos)
        if length is None:
            continue
        size, begin = length
        if begin + size > len(data):
            continue
        try:
            found.append(data[begin : begin + size].decode("utf-8"))
        except UnicodeDecodeError:
            continue
    return found


def _as_text(value: object) -> object:
    """A scalar as the game's text: `true`/`false` for a boolean, digits for a number."""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int | float):
        return str(value)
    return value


class GamePlayStyle(BaseModel):
    """A play style as the game declares it."""

    model_config = ConfigDict(frozen=True, extra="ignore", populate_by_name=True)

    code: str
    lang_code: str | None = Field(default=None, alias="langCode")
    play_list_code: str | None = Field(default=None, alias="playListCode")
    world_type: str | None = Field(default=None, alias="worldType")
    mods: list[str] = Field(default_factory=list[str])
    list_order: float = Field(default=0, alias="listOrder", allow_inf_nan=False)
    world_config: dict[str, JsonValue] = Field(
        default_factory=dict[str, JsonValue], alias="worldConfig"
    )


class GameOption(BaseModel):
    """A world option as the game declares it (`WorldConfigurationAttribute`)."""

    model_config = ConfigDict(frozen=True, extra="ignore", populate_by_name=True)

    code: str
    category: str
    data_type: str = Field(alias="dataType")
    default: str | None = None
    values: list[str] | None = None
    names: list[str | None] | None = None
    only_during_world_create: bool = Field(default=False, alias="onlyDuringWorldCreate")

    @field_validator("default", mode="before")
    @classmethod
    def _default_as_text(cls, value: object) -> object:
        return _as_text(value)

    @field_validator("values", "names", mode="before")
    @classmethod
    def _items_as_text(cls, value: object) -> object:
        if isinstance(value, list):
            return [_as_text(item) for item in cast(list[object], value)]
        return value


class GameWorldConfig(BaseModel):
    """What one assembly declares: its play styles and options, in its order."""

    model_config = ConfigDict(frozen=True)

    play_styles: list[GamePlayStyle]
    options: list[GameOption]


def _valid_items[T: BaseModel](items: object, model: type[T]) -> list[T]:
    """The items of a JSON list that `model` accepts; the others are dropped."""
    if not isinstance(items, list):
        return []
    valid: list[T] = []
    for item in cast(list[object], items):
        try:
            valid.append(model.model_validate(item))
        except ValidationError:
            continue
    return valid


def _refuse_constant(name: str) -> object:
    """`NaN` and `Infinity` are not JSON, and a response could not carry them."""
    raise ValueError(f"not a JSON value: {name}")


def parse_world_config(text: str) -> GameWorldConfig | None:
    """One `WorldConfig` string; None when it is not a JSON object with either list."""
    try:
        parsed: object = json.loads(text, parse_constant=_refuse_constant)
    except ValueError:
        return None
    if not isinstance(parsed, dict):
        return None
    data = cast(dict[str, object], parsed)
    if "playstyles" not in data and "worldConfigAttributes" not in data:
        return None
    return GameWorldConfig(
        play_styles=_valid_items(data.get("playstyles"), GamePlayStyle),
        options=_valid_items(data.get("worldConfigAttributes"), GameOption),
    )


def read_assembly(data: bytes) -> list[GameWorldConfig]:
    """The world configs an assembly's bytes declare (normally none or one)."""
    configs: list[GameWorldConfig] = []
    for text in find_world_config_strings(data):
        config = parse_world_config(text)
        if config is not None:
            configs.append(config)
    return configs


def merge(configs: list[GameWorldConfig]) -> GameWorldConfig:
    """The play styles and options of several assemblies, merged as the game does."""
    play_styles: list[GamePlayStyle] = []
    seen_styles: set[str] = set()
    options: list[GameOption] = []
    seen_options: set[str] = set()
    for config in configs:
        for style in config.play_styles:
            if style.code not in seen_styles:
                seen_styles.add(style.code)
                play_styles.append(style)
        for option in config.options:
            if option.code in seen_options:
                continue
            seen_options.add(option.code)
            last = max(
                (i for i, o in enumerate(options) if o.category == option.category), default=-1
            )
            options.insert(last + 1 if last >= 0 else len(options), option)
    play_styles.sort(key=lambda style: style.list_order)
    return GameWorldConfig(play_styles=play_styles, options=options)


# --- The catalogue: labelled, cached per installed game (Task 3) ---

LANG_FILE = ("assets", "game", "lang", "en.json")
"""The game's English labels, under its folder."""

NOT_INSTALLED = "The game is not installed"
NO_OPTIONS = "The installed game's mod assemblies hold no world options"


class OptionValue(BaseModel):
    """One value of a dropdown option, with its English label."""

    model_config = ConfigDict(frozen=True)

    value: str
    label: str


class WorldOption(BaseModel):
    """A world option as the API answers it."""

    model_config = ConfigDict(frozen=True)

    code: str
    label: str
    description: str | None
    category: str
    data_type: str
    default: str | None
    values: list[OptionValue] | None
    only_during_world_create: bool


class OptionCategory(BaseModel):
    """A category of options, in the game's order."""

    model_config = ConfigDict(frozen=True)

    code: str
    label: str
    options: list[WorldOption]


class PlayStyle(BaseModel):
    """A play style as the API answers it."""

    model_config = ConfigDict(frozen=True)

    code: str
    label: str
    description: str | None
    lang_code: str | None
    world_type: str | None
    play_list_code: str | None
    mods: list[str]
    list_order: float
    world_config: dict[str, JsonValue]


class WorldOptionsCatalogue(BaseModel):
    """The installed game's play styles and options, or why there are none (ADR-1)."""

    model_config = ConfigDict(frozen=True)

    available: bool
    reason: str | None
    game_version: str | None
    play_styles: list[PlayStyle]
    categories: list[OptionCategory]

    def options(self) -> list[WorldOption]:
        """Every option, in the game's order."""
        return [o for category in self.categories for o in category.options]


def _read_labels(path: Path) -> dict[str, str]:
    """The game's English labels; empty when the file is missing or unreadable."""
    try:
        parsed: object = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, UnicodeDecodeError, ValueError) as e:
        if not isinstance(e, FileNotFoundError):
            logger.warning("world_options_labels_unreadable", error_type=type(e).__name__)
        return {}
    if not isinstance(parsed, dict):
        return {}
    labels = cast(dict[object, object], parsed)
    return {k: v for k, v in labels.items() if isinstance(k, str) and isinstance(v, str)}


def _values(option: GameOption, labels: dict[str, str]) -> list[OptionValue] | None:
    """A dropdown's values, labelled by their display names (`worldconfig-<code>-<name>`)."""
    if option.values is None:
        return None
    names = option.names or []
    result: list[OptionValue] = []
    for i, value in enumerate(option.values):
        name = names[i] if i < len(names) else None
        label = labels.get(f"worldconfig-{option.code}-{name}") if name is not None else None
        result.append(OptionValue(value=value, label=label or name or value))
    return result


def build_catalogue(
    config: GameWorldConfig, labels: dict[str, str], game_version: str | None
) -> WorldOptionsCatalogue:
    """The labelled catalogue of merged play styles and options; a label falls back to
    the code (ADR-1 decision 2)."""
    play_styles = [
        PlayStyle(
            code=s.code,
            label=labels.get(f"playstyle-{s.lang_code or s.code}") or s.code,
            description=labels.get(f"playstyle-desc-{s.lang_code or s.code}"),
            lang_code=s.lang_code,
            world_type=s.world_type,
            play_list_code=s.play_list_code,
            mods=s.mods,
            list_order=s.list_order,
            world_config=s.world_config,
        )
        for s in config.play_styles
    ]
    grouped: dict[str, list[WorldOption]] = {}
    for o in config.options:
        grouped.setdefault(o.category, []).append(
            WorldOption(
                code=o.code,
                label=labels.get(f"worldattribute-{o.code}") or o.code,
                description=labels.get(f"worldattribute-{o.code}-desc"),
                category=o.category,
                data_type=o.data_type,
                default=o.default,
                values=_values(o, labels),
                only_during_world_create=o.only_during_world_create,
            )
        )
    categories = [
        OptionCategory(
            code=code, label=labels.get(f"worldconfig-category-{code}") or code, options=options
        )
        for code, options in grouped.items()
    ]
    available = bool(play_styles or categories)
    return WorldOptionsCatalogue(
        available=available,
        reason=None if available else NO_OPTIONS,
        game_version=game_version,
        play_styles=play_styles,
        categories=categories,
    )


def _unavailable(reason: str, game_version: str | None) -> WorldOptionsCatalogue:
    return WorldOptionsCatalogue(
        available=False, reason=reason, game_version=game_version, play_styles=[], categories=[]
    )


type _FileStamp = tuple[str, int, int]
type _CacheKey = tuple[str, str | None, tuple[_FileStamp, ...], _FileStamp | None]


def _stamp(path: Path) -> _FileStamp | None:
    try:
        stat = path.stat()
    except OSError:
        return None
    return (path.name, stat.st_size, stat.st_mtime_ns)


def _assemblies(server_dir: Path) -> list[Path]:
    mods = server_dir / "Mods"
    try:
        return sorted(p for p in mods.iterdir() if p.suffix.lower() == ".dll" and p.is_file())
    except OSError:
        return []


_cache: tuple[_CacheKey, WorldOptionsCatalogue] | None = None
_cache_lock = threading.Lock()


def clear_cache() -> None:
    """Forget the cached catalogue (tests)."""
    global _cache
    with _cache_lock:
        _cache = None


def _installed_version(settings: Settings) -> str | None:
    """The version on record, None when its file cannot be read (it is only part of the
    cache key and the answer, so it must not make the route fail)."""
    try:
        return read_installed_version(settings)
    except OSError as e:
        logger.warning("world_options_version_unreadable", error_type=type(e).__name__)
        return None


def read_catalogue(settings: Settings) -> WorldOptionsCatalogue:
    """The installed game's catalogue, read once per installed version and files.

    The cache key is the version on record (`vsmanager/current_version`) and each
    assembly's and `en.json`'s size and modification time, so an install, an update or a
    reinstall of the same version is read again (ADR-1 decision 3). Nothing is stored
    on disk. Never raises for a missing or odd game: the answer says why (decision 4).
    """
    global _cache
    server_dir = settings.server_dir
    lang = server_dir.joinpath(*LANG_FILE)
    with _cache_lock:
        # The key is read under the lock, so a request that waited on another cannot
        # store files read after an update under the version it saw before it.
        game_version = _installed_version(settings)
        assemblies = _assemblies(server_dir)
        stamps = tuple(s for s in (_stamp(p) for p in assemblies) if s is not None)
        key: _CacheKey = (str(server_dir), game_version, stamps, _stamp(lang))
        if _cache is not None and _cache[0] == key:
            return _cache[1]
        catalogue = _read(assemblies, lang, game_version)
        _cache = (key, catalogue)
        logger.info(
            "world_options_read",
            game_version=game_version,
            available=catalogue.available,
            play_styles=len(catalogue.play_styles),
            options=len(catalogue.options()),
        )
        return catalogue


def _read(assemblies: list[Path], lang: Path, game_version: str | None) -> WorldOptionsCatalogue:
    if not assemblies:
        return _unavailable(NOT_INSTALLED, game_version)
    configs: list[GameWorldConfig] = []
    for path in assemblies:
        try:
            data = path.read_bytes()
        except OSError as e:
            logger.warning("world_options_assembly_unreadable", file=path.name, errno=e.errno)
            continue
        configs.extend(read_assembly(data))
    if not configs:
        return _unavailable(NO_OPTIONS, game_version)
    return build_catalogue(merge(configs), _read_labels(lang), game_version)


# --- A world's current values (Task 4, ADR-1 decision 6; `?world`, Story 32.5) ---


class WorldValues(BaseModel):
    """What a world's `serverconfig.json` says now, for the web to prefill.

    These are the config's values. The game reads `WorldConfiguration` and the height
    only when it makes a new save and keeps the result in the save, so a world that runs
    may differ.
    """

    model_config = ConfigDict(frozen=True)

    world_id: str
    play_style: str | None
    play_style_lang_code: str | None
    world_type: str | None
    world_configuration: dict[str, JsonValue] | None
    map_size_y: int | None
    """The height the world's next new save takes (Story 33.1, Epic 33 ADR-1 decision 4)."""


def _text(value: object) -> str | None:
    return value if isinstance(value, str) else None


def _integer(value: object) -> int | None:
    # bool is an int in Python, but true is no height
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def map_size_y(config: dict[str, object], world_config: dict[str, object]) -> int | None:
    """The height a new save takes, as the game decides it (Story 33.0's research): a
    non-null `WorldConfig.MapSizeY` replaces the top-level `MapSizeY` at start, so it wins;
    otherwise the top-level key. A missing key reads as null (Stratum leaves null keys out,
    Epic 33 ADR-3 decision 10), as does a value that is not an integer."""
    world = _integer(world_config.get("MapSizeY"))
    return world if world is not None else _integer(config.get("MapSizeY"))


def world_values(settings: Settings, world_id: str) -> WorldValues:
    """The world's `PlayStyle`, `PlayStyleLangCode`, `WorldType`, `WorldConfiguration` and
    height (`map_size_y`), read leniently; nulls when the file is missing or odd.
    `world_id` must be a known world (see `known_world`): it names a folder."""
    path = world_for(settings, world_id).data_dir / "serverconfig.json"
    try:
        parsed = parse_config_text(path.read_text(encoding="utf-8-sig"))
    except OSError, UnicodeDecodeError, ConfigParseError:
        parsed = None
    config = cast(dict[str, object], parsed) if isinstance(parsed, dict) else {}
    world = config.get("WorldConfig")
    world_config = cast(dict[str, object], world) if isinstance(world, dict) else {}
    configuration = world_config.get("WorldConfiguration")
    return WorldValues(
        world_id=world_id,
        play_style=_text(world_config.get("PlayStyle")),
        play_style_lang_code=_text(world_config.get("PlayStyleLangCode")),
        world_type=_text(world_config.get("WorldType")),
        world_configuration=(
            cast(dict[str, JsonValue], configuration) if isinstance(configuration, dict) else None
        ),
        map_size_y=map_size_y(config, world_config),
    )


def primary_world_values(settings: Settings) -> WorldValues:
    """The primary world's values (`main` without a usable registry)."""
    registry = current_registry()
    return world_values(settings, registry.primary if registry is not None else MAIN_WORLD_ID)


def known_world(world_id: str) -> bool:
    """Whether the registry lists `world_id`; without a usable registry only `main` runs,
    so only it is known (as `primary_world_values` falls back to it)."""
    registry = current_registry()
    if registry is None:
        return world_id == MAIN_WORLD_ID
    return registry.get(world_id) is not None
