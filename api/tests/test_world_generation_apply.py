"""Writing a play style and world options into a config (Story 32.2 Task 2).

AC 1 (ADR-2 decisions 4 and 5 as the maintainer decided on 2026-12-18) and AC 3 (keys the
game does not list are kept, FR417).
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast

from world_options_helpers import CREATIVE, SURVIVAL, fake_assembly, option, play_style

from vintagestory_api.config import Settings
from vintagestory_api.services.world_create import build_new_config
from vintagestory_api.services.world_generation import (
    WorldGeneration,
    apply_world_generation,
    check_world_generation,
)
from vintagestory_api.services.world_options import (
    WorldOptionsCatalogue,
    build_catalogue,
    merge,
    read_assembly,
)
from vintagestory_api.services.world_registry import new_registry
from vintagestory_api.services.worlds import world_for

T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)

WIDE = {
    "playstyles": [
        play_style(
            "wide",
            1,
            langCode=None,
            worldType=None,
            worldConfig={"worldWidth": "2048", "snowAccum": "false"},
        ),
        play_style("narrow", 2, langCode="preset-narrow", worldType="superflat", worldConfig={}),
    ],
    "worldConfigAttributes": [
        option("worldWidth", "worldgen", ["1024", "2048", "1024000"], default="1024000"),
        option("worldLength", "worldgen", ["1024", "2048", "1024000"], default="1024000"),
        option("snowAccum", "worldgen", default="true"),
        option("playerlives", "spawnndeath", ["1", "3", "-1"], default="-1"),
    ],
}


def catalogue(*configs: dict[str, Any]) -> WorldOptionsCatalogue:
    parsed = [c for config in configs for c in read_assembly(fake_assembly(config))]
    return build_catalogue(merge(parsed), {}, "1.22.7")


GAME = catalogue(SURVIVAL, CREATIVE)


def choose(
    play_style: str | None,
    world_options: dict[str, Any] | None = None,
    game: WorldOptionsCatalogue = GAME,
) -> WorldGeneration:
    generation = check_world_generation(game, play_style, world_options)
    assert generation is not None
    return generation


def primary_config(world_configuration: object = None, **world: object) -> dict[str, object]:
    return {
        "ServerName": "Craque",
        "MapSizeX": 2048000,
        "MapSizeZ": 2048000,
        "WorldConfig": {
            "WorldName": "Spring",
            "PlayStyle": "surviveandbuild",
            "PlayStyleLangCode": "surviveandbuild-bands",
            "WorldType": "standard",
            "MapSizeY": 256,
            "WorldConfiguration": world_configuration,
            **world,
        },
    }


def world_of(config: dict[str, object]) -> dict[str, object]:
    return cast(dict[str, object], config["WorldConfig"])


class TestPlayStyle:
    def test_sets_the_play_style_as_the_game_does(self) -> None:
        config = primary_config()

        apply_world_generation(config, choose("creativebuilding"))

        world = world_of(config)
        assert world["PlayStyle"] == "creativebuilding"
        assert world["PlayStyleLangCode"] == "creativebuilding"
        assert world["WorldType"] == "superflat"
        assert world["WorldConfiguration"] == {"gameMode": "survival"}

    def test_clears_listed_keys_it_does_not_set_and_keeps_unlisted_ones(self) -> None:
        """Decision 4: a primary's `playerlives` would override the play style's default."""
        config = primary_config(
            {"playerlives": "1", "worldClimate": "patchy", "gameMode": "creative", "mymod": 5}
        )

        apply_world_generation(config, choose("exploration"))

        world = world_of(config)
        assert world["PlayStyle"] == "exploration"
        assert world["PlayStyleLangCode"] == "preset-exploration"
        # Its own value written, the listed keys it does not set gone, the mod's kept
        assert world["WorldConfiguration"] == {"gameMode": "survival", "mymod": 5}

    def test_options_go_on_top_of_the_play_style(self) -> None:
        config = primary_config({"mymod": "on"})

        apply_world_generation(
            config, choose("surviveandbuild", {"worldClimate": "patchy", "playerlives": "1"})
        )

        assert world_of(config)["WorldConfiguration"] == {
            "worldClimate": "patchy",
            "playerlives": "1",
            "mymod": "on",
        }

    def test_a_bool_value_of_the_play_style_is_written_as_a_boolean(self) -> None:
        config = primary_config()

        apply_world_generation(config, choose("wide", game=catalogue(WIDE)))

        world = world_of(config)
        assert world["WorldConfiguration"] == {"worldWidth": "2048", "snowAccum": False}
        # No langCode: the code; no world type: the primary's is kept
        assert world["PlayStyleLangCode"] == "wide"
        assert world["WorldType"] == "standard"

    def test_a_true_or_false_dropdown_of_the_play_style_stays_text(self) -> None:
        game = catalogue(
            {
                "playstyles": [play_style("snowy", 1, worldConfig={"snowAccum": "false"})],
                "worldConfigAttributes": [
                    option("snowAccum", "worldgen", ["true", "false"], default="true")
                ],
            }
        )
        config = primary_config()

        apply_world_generation(config, choose("snowy", game=game))

        assert world_of(config)["WorldConfiguration"] == {"snowAccum": "false"}

    def test_a_play_style_that_sets_nothing_clears_every_listed_key(self) -> None:
        config = primary_config({"worldWidth": "1024", "playerlives": "3", "mymod": True})

        apply_world_generation(config, choose("narrow", game=catalogue(WIDE)))

        assert world_of(config)["WorldConfiguration"] == {"mymod": True}


class TestOptionsOnly:
    def test_go_on_top_of_the_primary_and_remove_nothing(self) -> None:
        config = primary_config({"playerlives": "3", "worldClimate": "patchy", "mymod": 1})

        apply_world_generation(config, choose(None, {"worldClimate": "realistic"}))

        world = world_of(config)
        assert world["WorldConfiguration"] == {
            "playerlives": "3",
            "worldClimate": "realistic",
            "mymod": 1,
        }
        assert world["PlayStyle"] == "surviveandbuild"
        assert world["PlayStyleLangCode"] == "surviveandbuild-bands"

    def test_into_a_null_configuration(self) -> None:
        config = primary_config(None)

        apply_world_generation(config, choose(None, {"allowFallingBlocks": "false"}))

        assert world_of(config)["WorldConfiguration"] == {"allowFallingBlocks": False}

    def test_an_empty_choice_leaves_a_null_configuration_null(self) -> None:
        config = primary_config(None)

        apply_world_generation(config, choose(None, {}))

        assert world_of(config)["WorldConfiguration"] is None

    def test_a_configuration_that_is_not_an_object_is_replaced(self) -> None:
        config = primary_config("odd")

        apply_world_generation(config, choose(None, {"playerlives": "1"}))

        assert world_of(config)["WorldConfiguration"] == {"playerlives": "1"}

    def test_no_world_config_at_all(self) -> None:
        config: dict[str, object] = {"ServerName": "x"}

        apply_world_generation(config, choose("exploration"))

        assert world_of(config)["PlayStyle"] == "exploration"


def test_the_size_is_set_only_through_world_width_and_length() -> None:
    """Decision 5: `MapSizeX`/`MapSizeZ` stay as the primary has them."""
    config = primary_config()

    apply_world_generation(
        config, choose(None, {"worldWidth": "1024", "worldLength": "2048"}, catalogue(WIDE))
    )

    assert world_of(config)["WorldConfiguration"] == {"worldWidth": "1024", "worldLength": "2048"}
    assert config["MapSizeX"] == 2048000
    assert config["MapSizeZ"] == 2048000
    assert world_of(config)["MapSizeY"] == 256


class TestBuildNewConfig:
    """`build_new_config` applies the choice; without one the config is as Epic 31 makes it."""

    def _write_primary(self, settings: Settings, config: dict[str, object]) -> None:
        folder = world_for(settings, "main").data_dir
        folder.mkdir(parents=True)
        (folder / "serverconfig.json").write_text(json.dumps(config))

    def test_with_a_play_style_and_options(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        self._write_primary(settings, primary_config({"playerlives": "1", "mymod": "x"}))

        config = build_new_config(
            settings,
            new_registry(T0),
            "test",
            "Test",
            "42",
            choose("exploration", {"worldClimate": "patchy"}),
        )

        assert config["ServerName"] == "Craque - Test"
        assert config["MapSizeX"] == 2048000
        assert world_of(config) == {
            "WorldName": "Test",
            "Seed": "42",
            "SaveFileLocation": None,
            "PlayStyle": "exploration",
            "PlayStyleLangCode": "preset-exploration",
            "WorldType": "standard",
            "MapSizeY": 256,
            "WorldConfiguration": {"gameMode": "survival", "worldClimate": "patchy", "mymod": "x"},
        }

    def test_without_a_choice_the_configuration_is_the_primarys(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        self._write_primary(settings, primary_config({"playerlives": "1"}))

        config = build_new_config(settings, new_registry(T0), "test", "Test", None)

        world = world_of(config)
        assert world["PlayStyle"] == "surviveandbuild"
        assert world["PlayStyleLangCode"] == "surviveandbuild-bands"
        assert world["WorldConfiguration"] == {"playerlives": "1"}


class TestHeight:
    """Story 33.1: a height goes into both `MapSizeY` keys (Epic 33 ADR-1 decision 2)."""

    def test_both_keys_take_the_height(self) -> None:
        # A non-null WorldConfig.MapSizeY wins at the game's start, so it must change too
        config = primary_config()
        config["MapSizeY"] = 256

        apply_world_generation(config, WorldGeneration(play_style=None, map_size_y=448))

        assert config["MapSizeY"] == 448
        assert world_of(config)["MapSizeY"] == 448

    def test_a_null_or_missing_world_key_is_set(self) -> None:
        # Vanilla writes null; Stratum leaves null keys out (Epic 33 ADR-3 decision 10)
        nulled: dict[str, object] = {
            "MapSizeY": 256,
            "WorldConfig": {"MapSizeY": None, "Seed": "1"},
        }
        missing: dict[str, object] = {"MapSizeY": 256, "WorldConfig": {"Seed": "1"}}

        for config in (nulled, missing):
            apply_world_generation(config, WorldGeneration(play_style=None, map_size_y=512))

            assert config == {"MapSizeY": 512, "WorldConfig": {"MapSizeY": 512, "Seed": "1"}}

    def test_a_config_without_world_config_gets_one(self) -> None:
        config: dict[str, object] = {"ServerName": "Craque"}

        apply_world_generation(config, WorldGeneration(play_style=None, map_size_y=384))

        assert config == {"ServerName": "Craque", "MapSizeY": 384, "WorldConfig": {"MapSizeY": 384}}

    def test_no_height_touches_neither_key(self) -> None:
        config = primary_config({"playerlives": "1"})
        config["MapSizeY"] = 320

        apply_world_generation(config, choose(None, {"playerlives": "-1"}))

        assert config["MapSizeY"] == 320
        assert world_of(config)["MapSizeY"] == 256

    def test_with_a_play_style_and_options(self) -> None:
        config = primary_config({"mymod": 5})
        generation = check_world_generation(GAME, "exploration", {"worldClimate": "patchy"}, 448)
        assert generation is not None

        apply_world_generation(config, generation)

        world = world_of(config)
        assert config["MapSizeY"] == 448
        assert world["MapSizeY"] == 448
        assert world["PlayStyle"] == "exploration"
        assert world["WorldConfiguration"] == {
            "gameMode": "survival",
            "worldClimate": "patchy",
            "mymod": 5,
        }
