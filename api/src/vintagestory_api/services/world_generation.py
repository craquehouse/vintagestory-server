"""A world's play style and world options, checked and written (Epic 32 ADR-2).

Story 32.2: A New World Takes a Play Style and World Options (FR416, FR417)
Story 33.1: The API Sets a World's Height (FR425, FR426; Epic 33 ADR-1)

`check_world_generation` checks a chosen play style and options against the installed
game's catalogue (ADR-2 decision 2); `resolve_world_generation` reads the catalogue first.
Story 32.3 (reset) checks with the same rules. `apply_world_generation` writes the choice
into a `serverconfig.json` (decisions 4 and 5, as the maintainer decided on 2026-12-18).

What the game does with them (Story 32.1's research, game 1.22.7): when it creates a
save it takes every option's default, then the play style's `worldConfig`, then the
config's `WorldConfiguration` on top, keeping only keys a loaded mod declares. A dropdown
value must be a JSON string (a number is silently replaced by the default); a bool may be
a JSON boolean. An unknown `PlayStyle` stops the game at world creation.

The height (`MapSizeY`) is not a world option, but it is chosen with them and written to
the same file, so it rides on the same checked choice (Story 33.0's research, game 1.22.7):
a non-null `WorldConfig.MapSizeY` replaces the top-level `MapSizeY` at every start, a new
save takes the height once and keeps it, and the server checks nothing but a silent cap at
16384 (300 or 1000 break worldgen, 0 breaks startup). So both keys are written, and only a
multiple of 32 from 32 to 16384 is accepted.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
from typing import cast

from pydantic import JsonValue

from vintagestory_api.config import Settings
from vintagestory_api.services.world_options import (
    PlayStyle,
    WorldOption,
    WorldOptionsCatalogue,
    read_catalogue,
)

BOOL = "bool"
DROPDOWN = "dropdown"

MAP_SIZE_Y_FIELD = "map_size_y"
MAP_SIZE_Y_STEP = 32
"""The chunk size: a height that is not a multiple of it breaks worldgen (Story 33.0)."""
MAP_SIZE_Y_MIN = 32
"""The least height that works (Story 33.0: 32 works, 0 breaks startup)."""
MAP_SIZE_Y_MAX = 16384
"""The game's own cap: a higher value becomes 16384 silently (Story 33.0)."""


class WorldOptionInvalidError(Exception):
    """A play style, option or value the installed game does not offer (decision 2)."""

    def __init__(self, field_name: str, message: str) -> None:
        super().__init__(message)
        self.field = field_name
        """`play_style`, `world_options.<code>` or `map_size_y`."""


class WorldOptionsUnavailableError(Exception):
    """A play style or options were given, but the installed game's are not known."""

    def __init__(self, reason: str | None) -> None:
        super().__init__(
            "The installed game's play styles and world options are not available"
            + (f" ({reason})" if reason else "")
            + "; leave out play_style and world_options"
        )
        self.reason = reason


@dataclass(frozen=True)
class WorldGeneration:
    """A checked choice: the play style, if one was chosen, the option values in the
    form they are written (dropdowns as strings, bools as booleans), and the height, if
    one was chosen."""

    play_style: PlayStyle | None
    world_options: dict[str, str | bool] = field(default_factory=dict[str, str | bool])
    listed_options: frozenset[str] = frozenset()
    """Every option code the game lists: the keys a play style clears (decision 4)."""
    bool_options: frozenset[str] = frozenset()
    """The codes of the `bool` options, whose play style values are written as booleans."""
    map_size_y: int | None = None
    """The world's height, checked (Epic 33 ADR-1 decision 3); None keeps the config's."""


def option_value(option: WorldOption, value: JsonValue) -> str | bool:
    """The value as it is written, or WorldOptionInvalidError.

    Also the check a worldgen mod's recommended value passes before it is served (Story
    33.2), so a recommendation the API answers is one a create or reset accepts.
    """
    field_name = f"world_options.{option.code}"
    if option.data_type == BOOL:
        if isinstance(value, bool):
            return value
        if value in ("true", "false"):
            return value == "true"
        raise WorldOptionInvalidError(
            field_name, f"World option {option.code!r} is true or false, not {value!r}"
        )
    if option.data_type == DROPDOWN and option.values:
        allowed = [v.value for v in option.values]
        if isinstance(value, str) and value in allowed:
            return value
        raise WorldOptionInvalidError(
            field_name,
            f"World option {option.code!r} cannot be {value!r}; it is one of "
            + ", ".join(repr(v) for v in allowed),
        )
    raise WorldOptionInvalidError(
        field_name,
        f"World option {option.code!r} is of type {option.data_type!r}, "
        "which the manager cannot check, so it cannot be set here",
    )


def check_map_size_y(map_size_y: object) -> int:
    """The height, or WorldOptionInvalidError naming `map_size_y` (Epic 33 ADR-1 decision 3).

    Every multiple of 32 from 32 to 16384 is accepted, including heights the game's client
    warns about or does not offer: the web warns, the API refuses only what breaks the game.
    Anything but an `int` is refused, `448.0` and `True` too: the HTTP models are strict,
    but a caller reading JSON (Story 33.2's recommendations) is not.
    """
    # bool is an int in Python, but true is no height
    if not isinstance(map_size_y, int) or isinstance(map_size_y, bool):
        raise WorldOptionInvalidError(
            MAP_SIZE_Y_FIELD,
            f"World height {map_size_y!r} is not allowed; it is a whole number, a multiple "
            f"of {MAP_SIZE_Y_STEP} from {MAP_SIZE_Y_MIN} to {MAP_SIZE_Y_MAX}",
        )
    if (
        map_size_y < MAP_SIZE_Y_MIN
        or map_size_y > MAP_SIZE_Y_MAX
        or map_size_y % MAP_SIZE_Y_STEP != 0
    ):
        raise WorldOptionInvalidError(
            MAP_SIZE_Y_FIELD,
            f"World height {map_size_y} is not allowed; it is a multiple of "
            f"{MAP_SIZE_Y_STEP} from {MAP_SIZE_Y_MIN} to {MAP_SIZE_Y_MAX}",
        )
    return map_size_y


def _height_only(map_size_y: int | None) -> WorldGeneration | None:
    """The choice when neither a play style nor options are given: the height or nothing.

    Raises:
        WorldOptionInvalidError: The height is outside the bounds.
    """
    if map_size_y is None:
        return None
    return WorldGeneration(play_style=None, map_size_y=check_map_size_y(map_size_y))


def check_world_generation(
    catalogue: WorldOptionsCatalogue,
    play_style: str | None,
    world_options: dict[str, JsonValue] | None,
    map_size_y: int | None = None,
) -> WorldGeneration | None:
    """The checked choice, or None when no field is given (ADR-2 decision 2).

    The height is checked first and needs no catalogue: it is not a world option, so a
    height alone is accepted when the game's options are not known.

    Raises:
        WorldOptionsUnavailableError: A play style or options are given and the catalogue
            is not available.
        WorldOptionInvalidError: A play style, option code or value the game does not
            offer, or a height outside the bounds; its `field` names it.
    """
    if play_style is None and world_options is None:
        return _height_only(map_size_y)
    height = check_map_size_y(map_size_y) if map_size_y is not None else None
    if not catalogue.available:
        raise WorldOptionsUnavailableError(catalogue.reason)
    chosen: PlayStyle | None = None
    if play_style is not None:
        chosen = next((s for s in catalogue.play_styles if s.code == play_style), None)
        if chosen is None:
            raise WorldOptionInvalidError(
                "play_style",
                f"Play style {play_style!r} is not one the installed game offers: "
                + ", ".join(repr(s.code) for s in catalogue.play_styles),
            )
    options = {o.code: o for o in catalogue.options()}
    values: dict[str, str | bool] = {}
    for code, value in (world_options or {}).items():
        option = options.get(code)
        if option is None:
            raise WorldOptionInvalidError(
                f"world_options.{code}",
                f"World option {code!r} is not one the installed game offers",
            )
        values[code] = option_value(option, value)
    return WorldGeneration(
        play_style=chosen,
        world_options=values,
        listed_options=frozenset(options),
        bool_options=frozenset(c for c, o in options.items() if o.data_type == BOOL),
        map_size_y=height,
    )


async def resolve_world_generation(
    settings: Settings,
    play_style: str | None,
    world_options: dict[str, JsonValue] | None,
    map_size_y: int | None = None,
) -> WorldGeneration | None:
    """`check_world_generation` against the installed game's catalogue.

    The catalogue is read only when a play style or options are given, in a worker thread
    (the first read after an install parses about 10 MB of assemblies), so a world made
    without either, with or without a height, needs no game installed. A bad height is
    refused before the catalogue is read in every case.

    Raises:
        WorldOptionsUnavailableError, WorldOptionInvalidError.
    """
    if play_style is None and world_options is None:
        return _height_only(map_size_y)
    if map_size_y is not None:
        check_map_size_y(map_size_y)
    catalogue = await asyncio.to_thread(read_catalogue, settings)
    return check_world_generation(catalogue, play_style, world_options, map_size_y)


def _written(code: str, value: JsonValue, bool_options: frozenset[str]) -> JsonValue:
    """A play style's value as it is written: a `bool` option's text as a boolean."""
    if code in bool_options and value in ("true", "false"):
        return value == "true"
    return value


def apply_world_generation(config: dict[str, object], generation: WorldGeneration) -> None:
    """Write the choice into a `serverconfig.json` (ADR-2 decisions 4 and 5).

    A play style sets `PlayStyle`, `PlayStyleLangCode` (its `langCode`) and `WorldType`
    (its `worldType`), removes from `WorldConfiguration` every key the game lists that the
    play style does not set, and writes its own values. The options go on top. Keys the
    game does not list (a mod's options) are kept (FR417). The world's size is set only
    through `worldWidth`/`worldLength`; `MapSizeX`/`MapSizeZ` are not touched.

    A height sets the top-level `MapSizeY` and `WorldConfig.MapSizeY` to the same value,
    so neither can disagree with the other (Epic 33 ADR-1 decision 2): a non-null
    `WorldConfig.MapSizeY` wins at the game's start, so writing only the top-level key
    could leave an old one deciding.
    """
    world_config = config.get("WorldConfig")
    if not isinstance(world_config, dict):
        world_config = {}
        config["WorldConfig"] = world_config
    world = cast(dict[str, object], world_config)
    if generation.map_size_y is not None:
        config["MapSizeY"] = generation.map_size_y
        world["MapSizeY"] = generation.map_size_y
    current = world.get("WorldConfiguration")
    values: dict[str, object] = (
        dict(cast(dict[str, object], current)) if isinstance(current, dict) else {}
    )
    style = generation.play_style
    if style is not None:
        world["PlayStyle"] = style.code
        world["PlayStyleLangCode"] = style.lang_code or style.code
        if style.world_type is not None:
            world["WorldType"] = style.world_type
        # Listed keys left from the primary would override the play style's defaults,
        # since the game puts WorldConfiguration on top of the play style
        values = {k: v for k, v in values.items() if k not in generation.listed_options}
        for code, value in style.world_config.items():
            values[code] = _written(code, value, generation.bool_options)
    values.update(generation.world_options)
    if style is not None or generation.world_options or isinstance(current, dict):
        world["WorldConfiguration"] = values
