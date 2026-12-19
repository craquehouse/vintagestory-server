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
"""

from __future__ import annotations

import json
from typing import cast

import structlog
from pydantic import BaseModel, ConfigDict, Field, JsonValue, ValidationError, field_validator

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
    list_order: float = Field(default=0, alias="listOrder")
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
    names: list[str] | None = None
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


def parse_world_config(text: str) -> GameWorldConfig | None:
    """One `WorldConfig` string; None when it is not a JSON object with either list."""
    try:
        parsed: object = json.loads(text)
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
