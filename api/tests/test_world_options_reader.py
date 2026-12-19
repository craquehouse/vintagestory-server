"""Reading the `WorldConfig` JSON out of an assembly's bytes (Story 32.1 Task 2, AC 2, 5).

The assemblies are bytes built in the test (`world_options_helpers`), never the game's.
"""

from __future__ import annotations

import json

import pytest
from world_options_helpers import (
    CREATIVE,
    PROPERTY,
    SURVIVAL,
    compressed_length,
    fake_assembly,
    option,
    play_style,
)

from vintagestory_api.services.world_options import (
    find_world_config_strings,
    merge,
    parse_world_config,
    read_assembly,
)


class TestFindWorldConfigStrings:
    def test_finds_the_string_between_junk(self) -> None:
        data = fake_assembly('{"playstyles": []}')

        assert find_world_config_strings(data) == ['{"playstyles": []}']

    def test_a_long_string_has_a_two_byte_length(self) -> None:
        text = json.dumps({"playstyles": [], "pad": "x" * 300})
        assert len(compressed_length(len(text))) == 2

        assert find_world_config_strings(fake_assembly(text)) == [text]

    def test_a_very_long_string_has_a_four_byte_length(self) -> None:
        text = json.dumps({"playstyles": [], "pad": "é" * 9000})
        assert len(compressed_length(len(text.encode()))) == 4

        assert find_world_config_strings(fake_assembly(text)) == [text]

    def test_utf8_text_is_decoded(self) -> None:
        text = '{"names": ["Hot (28-32°C)"]}'

        assert find_world_config_strings(fake_assembly(text)) == [text]

    def test_no_property_finds_nothing(self) -> None:
        assert find_world_config_strings(b"MZ" + b"WorldConfig" * 5 + b"\x00" * 50) == []

    def test_a_null_string_is_skipped(self) -> None:
        assert find_world_config_strings(b"junk" + PROPERTY + b"\xff" + b"junk") == []

    def test_a_length_past_the_end_is_skipped(self) -> None:
        assert find_world_config_strings(b"junk" + PROPERTY + b"\x50" + b"{}") == []

    def test_a_property_at_the_very_end_is_skipped(self) -> None:
        assert find_world_config_strings(b"junk" + PROPERTY) == []
        assert find_world_config_strings(b"junk" + PROPERTY + b"\x81") == []
        assert find_world_config_strings(b"junk" + PROPERTY + b"\xc0\x00") == []
        assert find_world_config_strings(b"junk" + PROPERTY + b"\xc0\x00\x00") == []

    def test_a_first_byte_of_no_encoding_is_skipped(self) -> None:
        assert find_world_config_strings(b"junk" + PROPERTY + b"\xe0abc") == []

    def test_bytes_that_are_not_utf8_are_skipped(self) -> None:
        assert find_world_config_strings(b"junk" + PROPERTY + b"\x02\xff\xfe") == []

    def test_every_hit_in_file_order(self) -> None:
        data = fake_assembly('{"a": 1}', '{"b": 2}')

        assert find_world_config_strings(data) == ['{"a": 1}', '{"b": 2}']


class TestParseWorldConfig:
    def test_reads_play_styles_and_options(self) -> None:
        config = parse_world_config(json.dumps(SURVIVAL))

        assert config is not None
        assert [s.code for s in config.play_styles] == [
            "surviveandbuild",
            "exploration",
            "wilderness",
        ]
        first = config.play_styles[0]
        assert first.lang_code == "preset-surviveandbuild"
        assert first.world_type == "standard"
        assert first.play_list_code == "survival"
        assert first.mods == ["game", "survival"]
        assert first.list_order == 5
        assert first.world_config == {"worldClimate": "realistic"}
        climate = config.options[2]
        assert climate.code == "worldClimate"
        assert climate.data_type == "dropdown"
        assert climate.values == ["realistic", "patchy"]
        assert climate.names == ["Realistic", "Patchy"]
        assert climate.default == "realistic"
        assert climate.only_during_world_create is True
        assert config.options[1].values is None
        assert config.options[1].only_during_world_create is False

    def test_text_that_is_not_json_gives_none(self) -> None:
        assert parse_world_config("{not json") is None

    def test_json_that_is_not_an_object_gives_none(self) -> None:
        assert parse_world_config("[1, 2]") is None
        assert parse_world_config('"text"') is None

    def test_an_object_without_either_list_gives_none(self) -> None:
        assert parse_world_config('{"something": []}') is None

    @pytest.mark.parametrize("constant", ["NaN", "Infinity", "-Infinity"])
    def test_a_constant_that_is_not_json_gives_none(self, constant: str) -> None:
        # Python's json would read them, but a response could not carry them
        assert (
            parse_world_config(f'{{"playstyles": [{{"code": "a", "listOrder": {constant}}}]}}')
            is None
        )

    def test_a_missing_display_name_keeps_the_option(self) -> None:
        text = json.dumps(
            {"worldConfigAttributes": [option("size", "worldgen", ["1", "2"], names=["One", None])]}
        )

        config = parse_world_config(text)

        assert config is not None
        assert config.options[0].names == ["One", None]

    def test_lists_that_are_not_lists_give_empty_lists(self) -> None:
        config = parse_world_config('{"playstyles": {}, "worldConfigAttributes": 3}')

        assert config is not None
        assert config.play_styles == []
        assert config.options == []

    def test_an_item_the_model_refuses_is_dropped_and_the_others_kept(self) -> None:
        text = json.dumps(
            {
                "playstyles": [{"langCode": "no-code"}, play_style("ok", 1), "text"],
                "worldConfigAttributes": [
                    {"code": "nocategory", "dataType": "bool"},
                    option("good", "worldgen"),
                ],
            }
        )

        config = parse_world_config(text)

        assert config is not None
        assert [s.code for s in config.play_styles] == ["ok"]
        assert [o.code for o in config.options] == ["good"]

    def test_scalars_become_the_games_text(self) -> None:
        text = json.dumps(
            {
                "worldConfigAttributes": [
                    {"code": "b", "category": "c", "dataType": "bool", "default": True},
                    {
                        "code": "n",
                        "category": "c",
                        "dataType": "dropdown",
                        "default": 5,
                        "values": [5, 1.5, False],
                        "names": ["five", "one and a half", "no"],
                    },
                ]
            }
        )

        config = parse_world_config(text)

        assert config is not None
        assert config.options[0].default == "true"
        assert config.options[1].default == "5"
        assert config.options[1].values == ["5", "1.5", "false"]


class TestReadAssembly:
    def test_an_assembly_with_none_gives_nothing(self) -> None:
        assert read_assembly(b"MZ" * 100) == []

    def test_a_hit_that_does_not_parse_is_skipped(self) -> None:
        configs = read_assembly(fake_assembly("not json", SURVIVAL))

        assert len(configs) == 1
        assert len(configs[0].options) == 4


class TestMerge:
    def test_play_styles_sorted_by_list_order_and_options_grouped_by_category(self) -> None:
        creative = parse_world_config(json.dumps(CREATIVE))
        survival = parse_world_config(json.dumps(SURVIVAL))
        assert creative is not None and survival is not None

        merged = merge([creative, survival])

        assert [s.code for s in merged.play_styles] == [
            "surviveandbuild",
            "exploration",
            "wilderness",
            "creativebuilding",
        ]
        # playerlives joins the other spawnndeath option, before survivalchallenges
        assert [(o.category, o.code) for o in merged.options] == [
            ("spawnndeath", "gameMode"),
            ("spawnndeath", "playerlives"),
            ("survivalchallenges", "allowFallingBlocks"),
            ("worldgen", "worldClimate"),
        ]

    def test_the_first_code_wins_and_a_tie_keeps_file_order(self) -> None:
        first = parse_world_config(
            json.dumps(
                {
                    "playstyles": [play_style("b", 7), play_style("a", 7, langCode="first")],
                    "worldConfigAttributes": [option("x", "one", default="first")],
                }
            )
        )
        second = parse_world_config(
            json.dumps(
                {
                    "playstyles": [play_style("a", 1, langCode="second"), play_style("c", 7)],
                    "worldConfigAttributes": [
                        option("x", "one", default="second"),
                        option("y", "two"),
                        option("z", "one"),
                    ],
                }
            )
        )
        assert first is not None and second is not None

        merged = merge([first, second])

        assert [(s.code, s.lang_code) for s in merged.play_styles] == [
            ("b", "preset-b"),
            ("a", "first"),
            ("c", "preset-c"),
        ]
        assert [(o.code, o.default) for o in merged.options] == [
            ("x", "first"),
            ("z", "a"),
            ("y", "a"),
        ]

    def test_nothing_merges_to_nothing(self) -> None:
        merged = merge([])

        assert merged.play_styles == []
        assert merged.options == []
