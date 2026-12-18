"""A new world's id, config and paths (Story 31.3 Task 1, Epic 31 ADR-1 dec. 2, ADR-4 dec. 5-6)."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast

import pytest

from vintagestory_api.config import Settings
from vintagestory_api.services.world_create import (
    WorldSaveOutsideError,
    build_copy_config,
    build_new_config,
    check_new_config,
    new_world_id,
    rewrite_paths,
    write_config,
)
from vintagestory_api.services.world_registry import (
    WorldEntry,
    WorldSource,
    WorldsRegistry,
    new_registry,
)
from vintagestory_api.services.worlds import world_for

T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)
DATA = Path("/data")


def _entry(world_id: str, name: str) -> WorldEntry:
    return WorldEntry(
        id=world_id,
        name=name,
        state="ready",
        error=None,
        created_at=T0,
        source=WorldSource(start_from="blank", world_id=None),
        size_bytes=None,
        size_at=None,
    )


def _registry(*extra: str, **changes: Any) -> WorldsRegistry:
    registry = new_registry(T0)
    worlds = [*registry.worlds, *(_entry(i, i.capitalize()) for i in extra)]
    return registry.model_copy(update={"worlds": worlds, **changes})


class TestNewWorldId:
    @pytest.mark.parametrize(
        ("name", "expected"),
        [
            ("Spring Test", "spring-test"),
            ("  Été 2026!! ", "ete-2026"),
            ("a--b__c", "a-b-c"),
            ("!!!", "world"),
            ("日本", "world"),
            ("x" * 40, "x" * 32),
            ("abc " * 10, "abc-abc-abc-abc-abc-abc-abc-abc"),
        ],
    )
    def test_the_id_is_made_from_the_name(self, tmp_path: Path, name: str, expected: str) -> None:
        settings = Settings(data_dir=tmp_path)

        assert new_world_id(name, _registry(), settings) == expected

    def test_a_taken_id_gets_a_number(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)

        assert new_world_id("Test", _registry("test", "test-2"), settings) == "test-3"

    def test_main_and_retired_ids_are_never_given(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        registry = _registry(retired_ids=["old"])

        assert new_world_id("Main", registry, settings) == "main-2"
        assert new_world_id("Old", registry, settings) == "old-2"

    def test_a_folder_made_by_hand_is_taken(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        (tmp_path / "worlds" / "test").mkdir(parents=True)
        (settings.vsmanager_dir / "worlds" / "test-2").mkdir(parents=True)

        assert new_world_id("Test", _registry(), settings) == "test-3"

    @pytest.mark.parametrize("leftover", [".deleting-test", ".incoming-test"])
    def test_a_leftover_of_the_id_is_taken(self, tmp_path: Path, leftover: str) -> None:
        """Review H1: recovery must never take a live world for one being deleted."""
        settings = Settings(data_dir=tmp_path)
        (settings.vsmanager_dir / "worlds" / leftover).mkdir(parents=True)

        assert new_world_id("Test", _registry(), settings) == "test-2"

    def test_a_dangling_link_is_taken(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        (tmp_path / "worlds").mkdir()
        (tmp_path / "worlds" / "test").symlink_to(tmp_path / "nowhere")

        assert new_world_id("Test", _registry(), settings) == "test-2"

    def test_a_long_taken_id_stays_within_32_characters(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        long = "a" * 32

        found = new_world_id(long, _registry(long), settings)

        assert found == "a" * 30 + "-2"


def _write(settings: Settings, world_id: str, config: object) -> None:
    folder = world_for(settings, world_id).data_dir
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "serverconfig.json").write_text(json.dumps(config))


class TestBuildNewConfig:
    """ADR-4 decision 5; AC 1 and 5."""

    def test_from_the_primary(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        main_mods = str(tmp_path / "serverdata" / "Mods")
        _write(
            settings,
            "main",
            {
                "ServerName": "Craque",
                "Port": 42420,
                "Password": "secret",
                "WhitelistMode": 1,
                "ModPaths": ["Mods", main_mods],
                "WorldConfig": {"WorldName": "Spring", "Seed": "123", "SaveFileLocation": None},
            },
        )

        config = build_new_config(settings, _registry(), "test", "Test world", "42")

        assert config["ServerName"] == "Craque - Test world"
        assert config["Port"] == 42420
        assert config["Password"] == "secret"
        assert config["WhitelistMode"] == 2
        assert config["ModPaths"] == ["Mods", str(tmp_path / "worlds" / "test" / "Mods")]
        assert config["WorldConfig"] == {
            "WorldName": "Test world",
            "Seed": "42",
            "SaveFileLocation": None,
        }

    def test_no_seed_is_null(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        _write(settings, "main", {"WorldConfig": {"Seed": "123"}})

        config = build_new_config(settings, _registry(), "test", "Test", None)

        assert cast(dict[str, object], config["WorldConfig"])["Seed"] is None

    def test_from_another_primary(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        _write(settings, "main", {"ServerName": "Main server"})
        _write(
            settings,
            "spring",
            {"ServerName": "Spring server", "ModPaths": [str(tmp_path / "worlds/spring/Mods")]},
        )

        config = build_new_config(
            settings, _registry("spring", primary="spring"), "test", "Test", None
        )

        assert config["ServerName"] == "Spring server - Test"
        assert config["ModPaths"] == [str(tmp_path / "worlds" / "test" / "Mods")]

    @pytest.mark.parametrize("primary_config", [None, "not json", "[1, 2]"])
    def test_from_the_template_when_the_primary_has_none(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, primary_config: str | None
    ) -> None:
        monkeypatch.setenv("VS_CFG_SERVER_NAME", "From env")
        settings = Settings(data_dir=tmp_path)
        if primary_config is not None:
            folder = world_for(settings, "main").data_dir
            folder.mkdir(parents=True)
            (folder / "serverconfig.json").write_text(primary_config)

        config = build_new_config(settings, _registry(), "test", "Test", None)

        assert config["ServerName"] == "From env - Test"
        assert config["WhitelistMode"] == 2
        assert "Mods" in cast(list[str], config["ModPaths"])
        assert cast(dict[str, object], config["WorldConfig"])["WorldName"] == "Test"

    def test_the_template_entry_for_main_is_rewritten(self) -> None:
        """The template names /data/serverdata/Mods: main's folder in production."""
        settings = Settings(data_dir=DATA)
        config: dict[str, object] = {"ModPaths": ["Mods", "/data/serverdata/Mods"]}

        rewrite_paths(config, settings, _registry(), "main", "test", kind="blank")

        assert config["ModPaths"] == ["Mods", "/data/worlds/test/Mods"]


class TestRewritePaths:
    """ADR-4 decision 6; AC 4."""

    @pytest.mark.parametrize(
        ("given", "expected"),
        [
            # Inside the source: the same place in the new world, absolute
            ("/data/serverdata/Mods", ["/data/worlds/new/Mods"]),
            ("../serverdata/Mods", ["/data/worlds/new/Mods"]),
            ("/data/serverdata/Mods/../ModsExtra", ["/data/worlds/new/ModsExtra"]),
            # The game's own folder and a custom folder: kept, shared
            ("Mods", ["Mods"]),
            ("/opt/shared-mods", ["/opt/shared-mods"]),
            # Inside another world: dropped
            ("/data/worlds/other/Mods", []),
            ("/data/worlds/unlisted/Mods", []),
        ],
    )
    def test_mod_paths(self, given: str, expected: list[str]) -> None:
        config: dict[str, object] = {"ModPaths": [given]}

        rewrite_paths(
            config, Settings(data_dir=DATA), _registry("other"), "main", "new", kind="blank"
        )

        assert config["ModPaths"] == expected

    def test_a_source_other_than_main_drops_main(self) -> None:
        config: dict[str, object] = {
            "ModPaths": ["/data/serverdata/Mods", "/data/worlds/other/Mods"]
        }

        rewrite_paths(
            config, Settings(data_dir=DATA), _registry("other"), "other", "new", kind="copy"
        )

        assert config["ModPaths"] == ["/data/worlds/new/Mods"]

    @pytest.mark.parametrize(
        ("save", "expected"),
        [
            ("serverdata/Saves/spring.vcdbs", "worlds/new/Saves/spring.vcdbs"),
            ("/data/serverdata/Saves/spring.vcdbs", "worlds/new/Saves/spring.vcdbs"),
        ],
    )
    def test_a_save_inside_the_source_moves_with_it(self, save: str, expected: str) -> None:
        config: dict[str, object] = {"WorldConfig": {"SaveFileLocation": save}}

        rewrite_paths(config, Settings(data_dir=DATA), _registry(), "main", "new", kind="copy")

        assert cast(dict[str, object], config["WorldConfig"])["SaveFileLocation"] == expected

    @pytest.mark.parametrize(
        "save", ["/srv/saves/spring.vcdbs", "worlds/other/Saves/x.vcdbs", "Saves/x.vcdbs"]
    )
    def test_a_copy_with_a_save_outside_the_source_is_refused(self, save: str) -> None:
        config: dict[str, object] = {"WorldConfig": {"SaveFileLocation": save}}

        with pytest.raises(WorldSaveOutsideError):
            rewrite_paths(
                config, Settings(data_dir=DATA), _registry("other"), "main", "new", kind="copy"
            )

    def test_the_default_save_is_kept(self) -> None:
        config: dict[str, object] = {"WorldConfig": {"SaveFileLocation": None}}

        rewrite_paths(config, Settings(data_dir=DATA), _registry(), "main", "new", kind="copy")

        assert cast(dict[str, object], config["WorldConfig"])["SaveFileLocation"] is None

    def test_a_link_into_the_source_is_rewritten(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        (tmp_path / "serverdata" / "Mods").mkdir(parents=True)
        link = tmp_path / "elsewhere"
        link.symlink_to(tmp_path / "serverdata")
        config: dict[str, object] = {"ModPaths": [str(link / "Mods")]}

        rewrite_paths(config, settings, _registry(), "main", "new", kind="blank")

        assert config["ModPaths"] == [str(tmp_path / "worlds" / "new" / "Mods")]

    def test_no_new_config_names_another_world(self) -> None:
        settings = Settings(data_dir=DATA)
        registry = _registry("other")
        config: dict[str, object] = {
            "ModPaths": ["Mods", "/data/serverdata/Mods", "/data/worlds/other/Mods"],
            "WorldConfig": {"SaveFileLocation": "serverdata/Saves/a.vcdbs"},
        }

        rewrite_paths(config, settings, registry, "main", "new", kind="copy")

        assert check_new_config(config, settings, registry, "new") is None


class TestCopyConfig:
    def test_a_copy_keeps_the_source_and_changes_only_three_things(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        _write(
            settings,
            "main",
            {
                "ServerName": "Craque",
                "WhitelistMode": 1,
                "MaxClients": 8,
                "ModPaths": ["Mods", str(tmp_path / "serverdata" / "Mods")],
                "WorldConfig": {"WorldName": "Spring", "Seed": "123", "SaveFileLocation": None},
            },
        )

        config = build_copy_config(settings, _registry(), "main", "copy", "Copy")

        assert config == {
            "ServerName": "Craque - Copy",
            "WhitelistMode": 2,
            "MaxClients": 8,
            "ModPaths": ["Mods", str(tmp_path / "worlds" / "copy" / "Mods")],
            "WorldConfig": {"WorldName": "Spring", "Seed": "123", "SaveFileLocation": None},
        }


def test_the_config_is_written_as_json(tmp_path: Path) -> None:
    path = tmp_path / "serverconfig.json"

    write_config(path, {"ServerName": "Été"})

    assert json.loads(path.read_text(encoding="utf-8")) == {"ServerName": "Été"}
    assert path.stat().st_mode & 0o777 == 0o600


def test_a_file_gone_since_it_was_listed_counts_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Review L6: a mod removed between `is_file()` and `stat()` is no 500."""
    from vintagestory_api.services.world_service import folder_size

    (tmp_path / "kept.zip").write_bytes(b"x" * 10)
    gone = tmp_path / "gone.zip"
    is_file = Path.is_file

    # It was a file when listed, and is gone when measured
    def listed_as_file(self: Path) -> bool:
        return self == gone or is_file(self)

    monkeypatch.setattr(Path, "is_file", listed_as_file)

    assert folder_size([tmp_path / "kept.zip", gone]) == 10
