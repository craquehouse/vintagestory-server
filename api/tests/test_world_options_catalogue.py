"""The labelled catalogue of the installed game, cached per version (Story 32.1 Task 3).

AC 2 (labels and order), AC 3 (not available, not an error), AC 4 (read again after an
install or update), AC 5 (a fake game folder; the assemblies are bytes built here).
"""

from __future__ import annotations

import json
import os
from collections.abc import Generator
from pathlib import Path
from typing import Any

import pytest
from structlog.testing import capture_logs
from world_options_helpers import CREATIVE, SURVIVAL, fake_assembly, option, play_style

from vintagestory_api.config import Settings
from vintagestory_api.services import world_options
from vintagestory_api.services.install_recovery import save_installed_version
from vintagestory_api.services.world_options import (
    NO_OPTIONS,
    NOT_INSTALLED,
    clear_cache,
    read_catalogue,
)

LABELS = {
    "playstyle-preset-surviveandbuild": "Standard",
    "playstyle-desc-preset-surviveandbuild": "The default survival experience.",
    "playstyle-creativebuilding": "Creative Building",
    "worldconfig-category-spawnndeath": "Player spawn and death",
    "worldconfig-category-worldgen": "World generation",
    "worldattribute-gameMode": "Game mode",
    "worldattribute-gameMode-desc": "Creative or survival.",
    "worldattribute-worldClimate": "Climate distribution",
    "worldconfig-gameMode-Survival": "Survival (label)",
    "worldconfig-worldClimate-Realistic": "Realistic climate",
}


@pytest.fixture(autouse=True)
def fresh_cache() -> Generator[None]:
    clear_cache()
    yield
    clear_cache()


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(data_dir=tmp_path)


def _install(
    settings: Settings,
    assemblies: dict[str, bytes],
    labels: dict[str, Any] | str | None = None,
    version: str | None = "1.22.7",
) -> None:
    """A fake game: assemblies in `server/Mods`, `en.json`, the version on record."""
    mods = settings.server_dir / "Mods"
    mods.mkdir(parents=True, exist_ok=True)
    for name, data in assemblies.items():
        (mods / name).write_bytes(data)
    if labels is not None:
        lang = settings.server_dir / "assets" / "game" / "lang"
        lang.mkdir(parents=True, exist_ok=True)
        text = labels if isinstance(labels, str) else json.dumps(labels)
        (lang / "en.json").write_text(text, encoding="utf-8")
    if version is not None:
        settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)
        save_installed_version(settings, version)


def _game(settings: Settings, labels: dict[str, Any] | str | None = None) -> None:
    _install(
        settings,
        {
            "VSCreativeMod.dll": fake_assembly(CREATIVE),
            "VSEssentials.dll": fake_assembly(),
            "VSSurvivalMod.dll": fake_assembly(SURVIVAL),
            "notes.txt": fake_assembly(SURVIVAL),
        },
        LABELS if labels is None else labels,
    )


class TestTheCatalogue:
    def test_play_styles_and_options_in_the_games_order(self, settings: Settings) -> None:
        _game(settings)

        catalogue = read_catalogue(settings)

        assert catalogue.available is True
        assert catalogue.reason is None
        assert catalogue.game_version == "1.22.7"
        assert [s.code for s in catalogue.play_styles] == [
            "surviveandbuild",
            "exploration",
            "wilderness",
            "creativebuilding",
        ]
        assert [c.code for c in catalogue.categories] == [
            "spawnndeath",
            "survivalchallenges",
            "worldgen",
        ]
        assert [o.code for o in catalogue.options()] == [
            "gameMode",
            "playerlives",
            "allowFallingBlocks",
            "worldClimate",
        ]

    def test_labels_from_en_json(self, settings: Settings) -> None:
        _game(settings)

        catalogue = read_catalogue(settings)

        standard = catalogue.play_styles[0]
        assert standard.label == "Standard"
        assert standard.description == "The default survival experience."
        assert standard.lang_code == "preset-surviveandbuild"
        assert standard.world_type == "standard"
        assert standard.world_config == {"worldClimate": "realistic"}
        assert catalogue.play_styles[3].label == "Creative Building"
        assert catalogue.play_styles[3].world_type == "superflat"
        assert catalogue.categories[0].label == "Player spawn and death"
        game_mode = catalogue.categories[0].options[0]
        assert game_mode.label == "Game mode"
        assert game_mode.description == "Creative or survival."
        assert game_mode.data_type == "dropdown"
        assert game_mode.default == "survival"
        assert game_mode.values is not None
        assert [(v.value, v.label) for v in game_mode.values] == [
            ("survival", "Survival (label)"),
            ("creative", "Creative"),
        ]
        climate = catalogue.options()[3]
        assert climate.only_during_world_create is True
        assert climate.values is not None
        assert climate.values[0].label == "Realistic climate"
        falling = catalogue.options()[2]
        assert falling.data_type == "bool"
        assert falling.values is None
        assert falling.default == "true"

    def test_a_missing_label_falls_back_to_the_code(self, settings: Settings) -> None:
        _game(settings)

        catalogue = read_catalogue(settings)

        exploration = catalogue.play_styles[1]
        assert exploration.label == "exploration"
        assert exploration.description is None
        assert catalogue.categories[1].label == "survivalchallenges"
        lives = catalogue.options()[1]
        assert lives.label == "playerlives"
        assert lives.description is None
        assert lives.values is not None
        # No label in en.json: the display name the assembly gives
        assert [v.label for v in lives.values] == ["1", "infinite"]

    def test_a_value_without_a_display_name_is_labelled_by_itself(self, settings: Settings) -> None:
        config = {
            "worldConfigAttributes": [
                option("size", "worldgen", ["32", "64"], names=["Tiny"]),
            ]
        }
        _install(settings, {"Mod.dll": fake_assembly(config)}, {})

        values = read_catalogue(settings).options()[0].values

        assert values is not None
        assert [(v.value, v.label) for v in values] == [("32", "Tiny"), ("64", "64")]

    def test_an_empty_label_falls_back_to_the_code(self, settings: Settings) -> None:
        _game(
            settings,
            {
                "playstyle-preset-surviveandbuild": "",
                "worldattribute-gameMode": "",
                "worldconfig-category-spawnndeath": "",
            },
        )

        catalogue = read_catalogue(settings)

        assert catalogue.play_styles[0].label == "surviveandbuild"
        assert catalogue.options()[0].label == "gameMode"
        assert catalogue.categories[0].label == "spawnndeath"

    def test_an_unreadable_en_json_is_logged_and_gives_code_labels(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        _game(settings)
        real_read_text = Path.read_text

        def read_text(path: Path, *args: Any, **kwargs: Any) -> str:
            if path.name == "en.json":
                raise PermissionError(13, "denied")
            return real_read_text(path, *args, **kwargs)

        monkeypatch.setattr(Path, "read_text", read_text)

        with capture_logs() as logs:
            catalogue = read_catalogue(settings)

        assert catalogue.play_styles[0].label == "surviveandbuild"
        assert any(log["event"] == "world_options_labels_unreadable" for log in logs)

    def test_a_play_style_without_a_lang_code_is_labelled_by_its_code(
        self, settings: Settings
    ) -> None:
        style = play_style("plain", 1)
        del style["langCode"]
        _install(
            settings,
            {"Mod.dll": fake_assembly({"playstyles": [style]})},
            {"playstyle-plain": "Plain"},
        )

        catalogue = read_catalogue(settings)

        assert catalogue.available is True
        assert catalogue.play_styles[0].label == "Plain"
        assert catalogue.categories == []

    @pytest.mark.parametrize("labels", ["{not json", "[1, 2]", '{"a": 1, "b": "B"}'])
    def test_an_odd_en_json_gives_code_labels(self, settings: Settings, labels: str) -> None:
        _game(settings, labels)

        catalogue = read_catalogue(settings)

        assert catalogue.available is True
        assert catalogue.play_styles[0].label == "surviveandbuild"
        assert catalogue.options()[0].label == "gameMode"

    def test_no_en_json_gives_code_labels(self, settings: Settings) -> None:
        _install(settings, {"VSSurvivalMod.dll": fake_assembly(SURVIVAL)})

        catalogue = read_catalogue(settings)

        assert catalogue.available is True
        assert catalogue.categories[0].label == "spawnndeath"


class TestNotAvailable:
    """AC 3: an answer that says why, never an error."""

    def test_no_game_installed(self, settings: Settings) -> None:
        catalogue = read_catalogue(settings)

        assert catalogue.available is False
        assert catalogue.reason == NOT_INSTALLED
        assert catalogue.game_version is None
        assert catalogue.play_styles == []
        assert catalogue.categories == []

    def test_a_mods_folder_without_assemblies(self, settings: Settings) -> None:
        _install(settings, {"readme.txt": b"text"})

        catalogue = read_catalogue(settings)

        assert catalogue.available is False
        assert catalogue.reason == NOT_INSTALLED
        assert catalogue.game_version == "1.22.7"

    def test_assemblies_without_world_options(self, settings: Settings) -> None:
        _install(settings, {"VSEssentials.dll": fake_assembly(), "Broken.dll": b"\x00" * 10})

        catalogue = read_catalogue(settings)

        assert catalogue.available is False
        assert catalogue.reason == NO_OPTIONS

    def test_world_configs_with_empty_lists(self, settings: Settings) -> None:
        empty: dict[str, Any] = {"playstyles": [], "worldConfigAttributes": []}
        _install(settings, {"Mod.dll": fake_assembly(empty)})

        catalogue = read_catalogue(settings)

        assert catalogue.available is False
        assert catalogue.reason == NO_OPTIONS

    def test_an_unreadable_version_file_answers_without_a_version(self, settings: Settings) -> None:
        _game(settings)
        version_file = settings.vsmanager_dir / "current_version"
        version_file.unlink()
        version_file.mkdir()

        catalogue = read_catalogue(settings)

        assert catalogue.available is True
        assert catalogue.game_version is None

    def test_an_unreadable_assembly_is_skipped(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        _game(settings)
        real_read_bytes = Path.read_bytes

        def read_bytes(path: Path) -> bytes:
            if path.name == "VSSurvivalMod.dll":
                raise PermissionError(13, "denied")
            return real_read_bytes(path)

        monkeypatch.setattr(Path, "read_bytes", read_bytes)

        catalogue = read_catalogue(settings)

        assert [s.code for s in catalogue.play_styles] == ["creativebuilding"]
        assert catalogue.categories == []


class TestTheCache:
    """AC 4: read once per installed game, again after an install or update."""

    def _count_reads(self, monkeypatch: pytest.MonkeyPatch) -> list[int]:
        reads: list[int] = []
        real = world_options.read_assembly

        def counting(data: bytes) -> list[world_options.GameWorldConfig]:
            reads.append(len(data))
            return real(data)

        monkeypatch.setattr(world_options, "read_assembly", counting)
        return reads

    def test_a_second_answer_reads_nothing(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        _game(settings)
        reads = self._count_reads(monkeypatch)

        first = read_catalogue(settings)
        second = read_catalogue(settings)

        assert second is first
        assert len(reads) == 3

    def test_a_new_version_is_read_again(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        _game(settings)
        read_catalogue(settings)
        reads = self._count_reads(monkeypatch)

        save_installed_version(settings, "1.22.8")
        catalogue = read_catalogue(settings)

        assert len(reads) == 3
        assert catalogue.game_version == "1.22.8"

    def test_changed_assemblies_are_read_again_even_with_the_same_version(
        self, settings: Settings
    ) -> None:
        _game(settings)
        assert len(read_catalogue(settings).play_styles) == 4

        newer = {**SURVIVAL, "playstyles": [play_style("newstyle", 1)]}
        path = settings.server_dir / "Mods" / "VSSurvivalMod.dll"
        path.write_bytes(fake_assembly(newer))
        os.utime(path, ns=(1, 1))

        catalogue = read_catalogue(settings)

        assert [s.code for s in catalogue.play_styles] == ["newstyle", "creativebuilding"]

    def test_a_changed_en_json_is_read_again(self, settings: Settings) -> None:
        _game(settings)
        assert read_catalogue(settings).play_styles[0].label == "Standard"

        lang = settings.server_dir / "assets" / "game" / "lang" / "en.json"
        lang.write_text(json.dumps({"playstyle-preset-surviveandbuild": "Normal"}))
        os.utime(lang, ns=(1, 1))

        assert read_catalogue(settings).play_styles[0].label == "Normal"

    def test_an_uninstall_answers_not_available(self, settings: Settings) -> None:
        _game(settings)
        assert read_catalogue(settings).available is True

        for path in (settings.server_dir / "Mods").iterdir():
            path.unlink()
        (settings.vsmanager_dir / "current_version").unlink()

        catalogue = read_catalogue(settings)

        assert catalogue.available is False
        assert catalogue.reason == NOT_INSTALLED
        assert catalogue.game_version is None
