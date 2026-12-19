"""A world's play style and world options, checked and written (Epic 32 ADR-2).

Story 32.2: A New World Takes a Play Style and World Options (FR416, FR417)

`check_world_generation` checks a chosen play style and options against the installed
game's catalogue (ADR-2 decision 2); `resolve_world_generation` reads the catalogue first.
Story 32.3 (reset) checks with the same rules. `apply_world_generation` writes the choice
into a `serverconfig.json` (decisions 4 and 5, as the maintainer decided on 2026-12-18).

What the game does with them (Story 32.1's research, game 1.22.7): when it creates a
save it takes every option's default, then the play style's `worldConfig`, then the
config's `WorldConfiguration` on top, keeping only keys a loaded mod declares. A dropdown
value must be a JSON string (a number is silently replaced by the default); a bool may be
a JSON boolean. An unknown `PlayStyle` stops the game at world creation.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field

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


class WorldOptionInvalidError(Exception):
    """A play style, option or value the installed game does not offer (decision 2)."""

    def __init__(self, field_name: str, message: str) -> None:
        super().__init__(message)
        self.field = field_name
        """`play_style` or `world_options.<code>`."""


class WorldOptionsUnavailableError(Exception):
    """A play style or options were given, but the installed game's are not known."""

    def __init__(self, reason: str | None) -> None:
        super().__init__(
            "The installed game's play styles and world options are not available"
            + (f" ({reason})" if reason else "")
            + "; create the world without play_style and world_options"
        )
        self.reason = reason


@dataclass(frozen=True)
class WorldGeneration:
    """A checked choice: the play style, if one was chosen, and the option values in the
    form they are written (dropdowns as strings, bools as booleans)."""

    play_style: PlayStyle | None
    world_options: dict[str, str | bool] = field(default_factory=dict[str, str | bool])
    listed_options: frozenset[str] = frozenset()
    """Every option code the game lists: the keys a play style clears (decision 4)."""
    bool_options: frozenset[str] = frozenset()
    """The codes of the `bool` options, whose play style values are written as booleans."""


def _option_value(option: WorldOption, value: JsonValue) -> str | bool:
    """The value as it is written, or WorldOptionInvalidError."""
    field_name = f"world_options.{option.code}"
    if option.data_type == BOOL:
        if isinstance(value, bool):
            return value
        if value in ("true", "false"):
            return value == "true"
        raise WorldOptionInvalidError(
            field_name, f"World option {option.code!r} is true or false, not {value!r}"
        )
    if option.data_type == DROPDOWN and option.values is not None:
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


def check_world_generation(
    catalogue: WorldOptionsCatalogue,
    play_style: str | None,
    world_options: dict[str, JsonValue] | None,
) -> WorldGeneration | None:
    """The checked choice, or None when neither field is given (ADR-2 decision 2).

    Raises:
        WorldOptionsUnavailableError: A field is given and the catalogue is not available.
        WorldOptionInvalidError: A play style, option code or value the game does not
            offer; its `field` names it.
    """
    if play_style is None and world_options is None:
        return None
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
        values[code] = _option_value(option, value)
    return WorldGeneration(
        play_style=chosen,
        world_options=values,
        listed_options=frozenset(options),
        bool_options=frozenset(c for c, o in options.items() if o.data_type == BOOL),
    )


async def resolve_world_generation(
    settings: Settings,
    play_style: str | None,
    world_options: dict[str, JsonValue] | None,
) -> WorldGeneration | None:
    """`check_world_generation` against the installed game's catalogue.

    The catalogue is read only when a field is given, in a worker thread (the first read
    after an install parses about 10 MB of assemblies), so a world made without either
    field needs no game installed.

    Raises:
        WorldOptionsUnavailableError, WorldOptionInvalidError.
    """
    if play_style is None and world_options is None:
        return None
    catalogue = await asyncio.to_thread(read_catalogue, settings)
    return check_world_generation(catalogue, play_style, world_options)
