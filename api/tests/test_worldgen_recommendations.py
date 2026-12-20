"""The recommendations' schema and the shipped file (Story 33.2; Epic 33 ADR-2)."""

from __future__ import annotations

import json
from typing import Any, cast

import pytest
from pydantic import ValidationError

from vintagestory_api.services.worldgen_recommendations import (
    SHIPPED_PATH,
    RecommendationEntry,
    load_shipped,
    parse_entries,
)


def _entry(**changes: Any) -> dict[str, Any]:
    entry: dict[str, Any] = {
        "name": "Some Mod",
        "source_url": "https://mods.vintagestory.at/somemod",
        "checked_version": "1.0.0",
        "map_size_y": 384,
        "world_options": {"landformScale": "2"},
    }
    entry.update(changes)
    return {k: v for k, v in entry.items() if v is not None}


class TestShippedFile:
    def test_every_entry_fits_the_schema(self) -> None:
        data: object = json.loads(SHIPPED_PATH.read_text(encoding="utf-8"))

        assert isinstance(data, dict)
        for modid, entry in cast(dict[str, object], data).items():
            assert modid, "an empty modid"
            RecommendationEntry.model_validate(entry)

    def test_terra_prety_as_adr_2_shows_it(self) -> None:
        entry = load_shipped()["terraprety"]

        assert entry.name == "Terra Prety"
        assert entry.source_url == "https://mods.vintagestory.at/terraprety"
        assert entry.checked_version == "7.11.2-pre.1"
        assert entry.map_size_y == 448
        assert entry.world_options == {"landformScale": "3", "upheavelCommonness": "0"}
        assert entry.note is not None and "ignore" in entry.note

    def test_option_values_are_strings_as_the_game_writes_them(self) -> None:
        data = json.loads(SHIPPED_PATH.read_text(encoding="utf-8"))

        values = data["terraprety"]["world_options"].values()
        assert all(isinstance(v, str) for v in values)

    def test_the_file_is_in_the_package_beside_the_config_template(self) -> None:
        assert SHIPPED_PATH.parent.name == "templates"
        assert (SHIPPED_PATH.parent / "serverconfig-template.json").is_file()


class TestSchema:
    def test_a_full_entry(self) -> None:
        entry = RecommendationEntry.model_validate(_entry(note="A note"))

        assert entry.map_size_y == 384
        assert entry.world_options == {"landformScale": "2"}

    def test_a_height_alone_or_options_alone(self) -> None:
        assert RecommendationEntry.model_validate(_entry(world_options={})).map_size_y == 384
        assert RecommendationEntry.model_validate(_entry(map_size_y=None)).map_size_y is None

    def test_a_bool_option_may_be_a_boolean(self) -> None:
        entry = RecommendationEntry.model_validate(_entry(world_options={"temporalStorms": False}))

        assert entry.world_options == {"temporalStorms": False}

    @pytest.mark.parametrize(
        "changes",
        [
            {"name": ""},
            {"checked_version": ""},
            {"surprise": True},
            {"source_url": "javascript:alert(1)"},
            {"source_url": "ftp://mods.vintagestory.at/x"},
            {"source_url": "https://"},
            {"map_size_y": "448"},
            {"map_size_y": True},
            {"world_options": {"landformScale": 3}},
            {"world_options": {"landformScale": None}},
        ],
    )
    def test_a_bad_entry_is_refused(self, changes: dict[str, Any]) -> None:
        with pytest.raises(ValidationError):
            RecommendationEntry.model_validate({**_entry(), **changes})

    @pytest.mark.parametrize("field", ["name", "checked_version"])
    @pytest.mark.parametrize("blank", [" ", "\t\n", "\u3000"])
    def test_a_blank_name_or_version_is_refused(self, field: str, blank: str) -> None:
        with pytest.raises(ValidationError, match="must not be empty or blank"):
            RecommendationEntry.model_validate(_entry(**{field: blank}))

    @pytest.mark.parametrize(
        "url",
        [
            # `urlsplit` would drop these and pass the URL, served as written
            "https://example.com\nfoo",
            "https://example.com/\r\nSet-Cookie: x",
            "https://exa\tmple.com",
            "https://example.com/a b",
            " https://example.com",
            "https://example.com/\x00",
            "https://example.com/\x7f",
            "https://example.com/\u200b",
        ],
    )
    def test_a_url_with_whitespace_or_a_control_character_is_refused(self, url: str) -> None:
        with pytest.raises(ValidationError, match="whitespace or control characters"):
            RecommendationEntry.model_validate(_entry(source_url=url))

    @pytest.mark.parametrize(
        "url",
        [
            "https://user:secret@example.com/mod",
            "https://user@example.com/mod",
            "https://:secret@example.com/mod",
            "https://@example.com/mod",
        ],
    )
    def test_a_url_with_credentials_is_refused(self, url: str) -> None:
        with pytest.raises(ValidationError, match="user name or password"):
            RecommendationEntry.model_validate(_entry(source_url=url))

    @pytest.mark.parametrize(
        "url",
        [
            "http://mods.vintagestory.at/terraprety",
            "https://mods.vintagestory.at/show/mod/123?tab=description#top",
            "https://exämple.com/mod",
        ],
    )
    def test_a_plain_web_url_is_kept_as_written(self, url: str) -> None:
        assert RecommendationEntry.model_validate(_entry(source_url=url)).source_url == url

    @pytest.mark.parametrize("missing", ["name", "source_url", "checked_version"])
    def test_a_required_field_is_missing(self, missing: str) -> None:
        entry = _entry()
        del entry[missing]

        with pytest.raises(ValidationError):
            RecommendationEntry.model_validate(entry)

    def test_an_entry_that_recommends_nothing(self) -> None:
        with pytest.raises(ValidationError, match="recommends"):
            RecommendationEntry.model_validate(_entry(map_size_y=None, world_options={}))

    def test_a_file_that_is_not_an_object(self) -> None:
        with pytest.raises(ValueError, match="not a JSON object"):
            parse_entries([_entry()])
