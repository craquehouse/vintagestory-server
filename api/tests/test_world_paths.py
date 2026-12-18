"""Config files and the file manager work inside the active world only (Story 31.1, AC 4).

Epic 31 ADR-2 decision 4: with another world active, the config file listing, reads and
saves see that world's data folder, and no path reaches main's or another world's.
"""

import json
from pathlib import Path

import pytest

from vintagestory_api.config import Settings
from vintagestory_api.services.config_files import (
    ConfigFileNotFoundError,
    ConfigFilesService,
    ConfigPathInvalidError,
)
from vintagestory_api.services.config_history import ConfigHistory
from vintagestory_api.services.worlds import set_active_world_id


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(data_dir=tmp_path, api_key_admin="test-key")


@pytest.fixture
def worlds(tmp_path: Path) -> tuple[Path, Path, Path]:
    """Main's data folder, the active test world's and a third world's, each with files."""
    main = tmp_path / "serverdata"
    test = tmp_path / "worlds" / "test"
    other = tmp_path / "worlds" / "other"
    for folder, name in ((main, "main"), (test, "test"), (other, "other")):
        (folder / "ModConfig").mkdir(parents=True)
        (folder / "serverconfig.json").write_text(json.dumps({"ServerName": name}))
        (folder / f"only-{name}.json").write_text("{}")
        (folder / "ModConfig" / f"{name}-mod.json").write_text("{}")
    set_active_world_id("test")
    return main, test, other


class TestConfigFilesFollowTheActiveWorld:
    def test_listings_show_the_active_world_only(
        self, settings: Settings, worlds: tuple[Path, Path, Path]
    ) -> None:
        service = ConfigFilesService(settings=settings)

        assert service.list_files() == ["only-test.json", "serverconfig.json"]
        assert service.list_files("ModConfig") == ["test-mod.json"]
        assert service.list_directories() == ["ModConfig"]

    def test_a_read_is_of_the_active_worlds_file(
        self, settings: Settings, worlds: tuple[Path, Path, Path]
    ) -> None:
        service = ConfigFilesService(settings=settings)

        result = service.read_file("serverconfig.json", role="admin")

        assert result["content"] == {"ServerName": "test"}

    @pytest.mark.parametrize(
        "path",
        [
            "../../serverdata/serverconfig.json",
            "../other/serverconfig.json",
            "../../worlds/other/only-other.json",
        ],
    )
    def test_no_path_reaches_another_world(
        self, settings: Settings, worlds: tuple[Path, Path, Path], path: str
    ) -> None:
        service = ConfigFilesService(settings=settings)

        with pytest.raises(ConfigPathInvalidError):
            service.read_file(path, role="admin")

    def test_an_absolute_path_to_main_is_not_read(
        self, settings: Settings, worlds: tuple[Path, Path, Path]
    ) -> None:
        main, _, _ = worlds
        service = ConfigFilesService(settings=settings)

        with pytest.raises((ConfigPathInvalidError, ConfigFileNotFoundError)):
            service.read_file(str(main / "serverconfig.json"), role="admin")

    def test_a_save_changes_the_active_world_only(
        self, settings: Settings, worlds: tuple[Path, Path, Path], tmp_path: Path
    ) -> None:
        main, test, _ = worlds
        service = ConfigFilesService(
            settings=settings,
            history=ConfigHistory(tmp_path / "history"),
            history_limits=lambda: (20, 0),
        )
        version = service.read_file("serverconfig.json", role="admin")["version"]
        assert isinstance(version, str)

        service.save_file("serverconfig.json", '{"ServerName": "saved"}', version)

        assert json.loads((test / "serverconfig.json").read_text()) == {"ServerName": "saved"}
        assert json.loads((main / "serverconfig.json").read_text()) == {"ServerName": "main"}
