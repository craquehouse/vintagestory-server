"""Checking a play style and world options against the game's catalogue (Story 32.2 Task 1).

AC 2: an unknown play style, option or value is refused naming it; options not available
are refused. The catalogue is built from fake assemblies (Story 32.1's helpers).
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from world_options_helpers import CREATIVE, SURVIVAL, fake_assembly, option

from vintagestory_api.config import Settings
from vintagestory_api.services import world_generation
from vintagestory_api.services.world_generation import (
    WorldOptionInvalidError,
    WorldOptionsUnavailableError,
    check_map_size_y,
    check_world_generation,
    resolve_world_generation,
)
from vintagestory_api.services.world_options import (
    NOT_INSTALLED,
    WorldOptionsCatalogue,
    build_catalogue,
    clear_cache,
    merge,
    read_assembly,
)


def catalogue(*configs: dict[str, Any]) -> WorldOptionsCatalogue:
    parsed = [c for config in configs for c in read_assembly(fake_assembly(config))]
    return build_catalogue(merge(parsed), {}, "1.22.7")


GAME = catalogue(SURVIVAL, CREATIVE)
UNAVAILABLE = WorldOptionsCatalogue(
    available=False, reason=NOT_INSTALLED, game_version=None, play_styles=[], categories=[]
)


def test_neither_field_is_no_choice() -> None:
    assert check_world_generation(GAME, None, None) is None
    # Not even asked of an unavailable catalogue: a world needs no game to be created
    assert check_world_generation(UNAVAILABLE, None, None) is None


def test_a_play_style_and_options() -> None:
    generation = check_world_generation(
        GAME, "exploration", {"worldClimate": "patchy", "allowFallingBlocks": False}
    )

    assert generation is not None
    assert generation.play_style is not None
    assert generation.play_style.code == "exploration"
    assert generation.world_options == {"worldClimate": "patchy", "allowFallingBlocks": False}
    assert generation.listed_options == {
        "gameMode",
        "allowFallingBlocks",
        "worldClimate",
        "playerlives",
    }
    assert generation.bool_options == {"allowFallingBlocks"}


def test_options_without_a_play_style() -> None:
    generation = check_world_generation(GAME, None, {"playerlives": "1"})

    assert generation is not None
    assert generation.play_style is None
    assert generation.world_options == {"playerlives": "1"}


def test_an_empty_options_object_is_a_choice() -> None:
    generation = check_world_generation(GAME, None, {})

    assert generation is not None
    assert generation.world_options == {}


@pytest.mark.parametrize(
    ("given", "written"), [(True, True), (False, False), ("true", True), ("false", False)]
)
def test_a_bool_is_written_as_a_boolean(given: Any, written: bool) -> None:
    generation = check_world_generation(GAME, None, {"allowFallingBlocks": given})

    assert generation is not None
    assert generation.world_options == {"allowFallingBlocks": written}


def test_an_unknown_play_style_is_refused_naming_it() -> None:
    with pytest.raises(WorldOptionInvalidError) as caught:
        check_world_generation(GAME, "hardcore", None)

    assert caught.value.field == "play_style"
    assert "'hardcore'" in str(caught.value)
    assert "'surviveandbuild'" in str(caught.value)


def test_an_unknown_option_is_refused_naming_it() -> None:
    with pytest.raises(WorldOptionInvalidError) as caught:
        check_world_generation(GAME, "exploration", {"worldClimate": "patchy", "tides": "on"})

    assert caught.value.field == "world_options.tides"
    assert "'tides'" in str(caught.value)


@pytest.mark.parametrize(
    ("code", "value"),
    [
        ("worldClimate", "tropical"),
        ("playerlives", 1),  # a number for a dropdown: the game would drop it silently
        ("playerlives", None),
        ("allowFallingBlocks", "yes"),
        ("allowFallingBlocks", 1),
        ("allowFallingBlocks", None),
    ],
)
def test_a_value_the_option_does_not_have_is_refused(code: str, value: Any) -> None:
    with pytest.raises(WorldOptionInvalidError) as caught:
        check_world_generation(GAME, None, {code: value})

    assert caught.value.field == f"world_options.{code}"
    assert repr(code) in str(caught.value)


def test_an_option_of_a_type_the_manager_cannot_check_is_refused() -> None:
    game = catalogue(
        {
            "playstyles": [],
            "worldConfigAttributes": [
                {"code": "seaLevel", "category": "worldgen", "dataType": "intinput"},
                option("blockGravity", "worldgen", default="true"),
            ],
        }
    )

    with pytest.raises(WorldOptionInvalidError) as caught:
        check_world_generation(game, None, {"seaLevel": "110"})

    assert caught.value.field == "world_options.seaLevel"
    assert "'intinput'" in str(caught.value)


@pytest.mark.parametrize(
    ("play_style", "world_options"), [("exploration", None), (None, {}), (None, {"x": "1"})]
)
def test_either_field_without_the_catalogue_is_refused(
    play_style: str | None, world_options: dict[str, Any] | None
) -> None:
    with pytest.raises(WorldOptionsUnavailableError) as caught:
        check_world_generation(UNAVAILABLE, play_style, world_options)

    assert caught.value.reason == NOT_INSTALLED
    assert NOT_INSTALLED in str(caught.value)


class TestResolve:
    """The catalogue is read from the installed game, and only when a field is given."""

    @pytest.fixture(autouse=True)
    def fresh_cache(self) -> Any:
        clear_cache()
        yield
        clear_cache()

    async def test_against_the_installed_game(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        mods = settings.server_dir / "Mods"
        mods.mkdir(parents=True)
        (mods / "VSSurvivalMod.dll").write_bytes(fake_assembly(SURVIVAL))

        generation = await resolve_world_generation(settings, "wilderness", None)

        assert generation is not None
        assert generation.play_style is not None
        assert generation.play_style.code == "wilderness"

    async def test_no_game_is_refused_only_when_a_field_is_given(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)

        assert await resolve_world_generation(settings, None, None) is None
        with pytest.raises(WorldOptionsUnavailableError):
            await resolve_world_generation(settings, None, {"gameMode": "creative"})


# A dropdown whose values are "true" and "false" (snowAccum in 1.22.7) is not a bool
TEXT_TRUE = catalogue(
    {"worldConfigAttributes": [option("snowAccum", "worldgen", ["true", "false"], default="true")]}
)


@pytest.mark.parametrize("given", ["true", "false"])
def test_a_true_or_false_dropdown_keeps_its_text(given: str) -> None:
    generation = check_world_generation(TEXT_TRUE, None, {"snowAccum": given})

    assert generation is not None
    assert generation.world_options == {"snowAccum": given}
    assert generation.bool_options == frozenset()


@pytest.mark.parametrize("given", [True, False])
def test_a_true_or_false_dropdown_refuses_a_boolean(given: bool) -> None:
    with pytest.raises(WorldOptionInvalidError) as caught:
        check_world_generation(TEXT_TRUE, None, {"snowAccum": given})

    assert caught.value.field == "world_options.snowAccum"


class TestHeight:
    """Story 33.1 AC 3: the height is a multiple of 32 from 32 to 16384 (Epic 33 ADR-1
    decision 3, Story 33.0's bounds), and needs no catalogue."""

    @pytest.mark.parametrize("height", [32, 128, 256, 448, 2048, 16384])
    def test_a_height_in_the_bounds(self, height: int) -> None:
        generation = check_world_generation(GAME, None, None, height)

        assert generation is not None
        assert generation.map_size_y == height
        assert generation.play_style is None
        assert generation.world_options == {}

    @pytest.mark.parametrize("height", [0, -32, 16, 31, 33, 300, 1000, 16385, 16416, 20000])
    def test_a_height_outside_the_bounds_is_refused_naming_it(self, height: int) -> None:
        with pytest.raises(WorldOptionInvalidError) as caught:
            check_world_generation(GAME, None, None, height)

        assert caught.value.field == "map_size_y"
        assert str(height) in str(caught.value)
        assert "multiple of 32 from 32 to 16384" in str(caught.value)

    @pytest.mark.parametrize("height", [448.0, 448.5, "448", True, False, None, [448]])
    def test_a_height_that_is_not_an_integer_is_refused_naming_it(self, height: object) -> None:
        # The HTTP models are strict; a caller reading JSON (Story 33.2) calls this directly
        with pytest.raises(WorldOptionInvalidError) as caught:
            check_map_size_y(height)

        assert caught.value.field == "map_size_y"
        assert "whole number" in str(caught.value)

    def test_a_height_alone_needs_no_catalogue(self) -> None:
        generation = check_world_generation(UNAVAILABLE, None, None, 448)

        assert generation is not None
        assert generation.map_size_y == 448

    def test_a_bad_height_is_refused_before_the_catalogue_is_asked(self) -> None:
        with pytest.raises(WorldOptionInvalidError) as caught:
            check_world_generation(UNAVAILABLE, "exploration", None, 300)

        assert caught.value.field == "map_size_y"

    def test_a_height_with_a_play_style_and_options(self) -> None:
        generation = check_world_generation(GAME, "exploration", {"worldClimate": "patchy"}, 448)

        assert generation is not None
        assert generation.play_style is not None
        assert generation.play_style.code == "exploration"
        assert generation.world_options == {"worldClimate": "patchy"}
        assert generation.map_size_y == 448

    def test_options_without_a_height_leave_it_out(self) -> None:
        generation = check_world_generation(GAME, None, {"playerlives": "1"})

        assert generation is not None
        assert generation.map_size_y is None

    async def test_resolve_reads_no_game_for_a_height_alone(self, tmp_path: Path) -> None:
        clear_cache()
        settings = Settings(data_dir=tmp_path)

        generation = await resolve_world_generation(settings, None, None, 448)

        assert generation is not None
        assert generation.map_size_y == 448
        with pytest.raises(WorldOptionInvalidError):
            await resolve_world_generation(settings, None, None, 300)
        # Options with a height still need the game
        with pytest.raises(WorldOptionsUnavailableError):
            await resolve_world_generation(settings, None, {"gameMode": "creative"}, 448)
        clear_cache()

    async def test_resolve_refuses_a_bad_height_before_reading_the_game(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # The first read after an install parses about 10 MB of assemblies
        reads: list[Settings] = []
        monkeypatch.setattr(world_generation, "read_catalogue", reads.append)
        settings = Settings(data_dir=tmp_path)

        with pytest.raises(WorldOptionInvalidError) as caught:
            await resolve_world_generation(settings, "exploration", {"worldClimate": "patchy"}, 300)

        assert caught.value.field == "map_size_y"
        assert reads == []
