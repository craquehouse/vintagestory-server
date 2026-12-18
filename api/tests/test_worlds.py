"""Tests for services/worlds.py: the folders of each world and the active world (Story 31.1)."""

from pathlib import Path

from vintagestory_api.config import Settings
from vintagestory_api.services.worlds import (
    MAIN_WORLD_ID,
    World,
    active_world,
    active_world_id,
    set_active_world_id,
    world_for,
)


def _settings(data_dir: Path) -> Settings:
    return Settings(data_dir=data_dir, api_key_admin="test-key")


class TestWorldFor:
    """The folder layout of Epic 31 ADR-1 decision 3."""

    def test_main_keeps_its_game_data_and_has_its_own_state(self, tmp_path: Path) -> None:
        """Main's game data stays serverdata/; its state is vsmanager/worlds/main (31.2)."""
        settings = _settings(tmp_path)

        assert world_for(settings, MAIN_WORLD_ID) == World(
            id="main",
            name="main",
            data_dir=tmp_path / "serverdata",
            state_dir=tmp_path / "vsmanager" / "worlds" / "main",
        )

    def test_another_world_has_its_own_folders(self, tmp_path: Path) -> None:
        """Any other id: worlds/<id> for game data, vsmanager/worlds/<id> for state."""
        settings = _settings(tmp_path)

        world = world_for(settings, "spring-test")

        assert world.id == "spring-test"
        assert world.data_dir == tmp_path / "worlds" / "spring-test"
        assert world.state_dir == tmp_path / "vsmanager" / "worlds" / "spring-test"

    def test_no_world_shares_a_folder_with_global_state(self, tmp_path: Path) -> None:
        """Another world's state is never the global state folder or main's data folder."""
        settings = _settings(tmp_path)
        world = world_for(settings, "x")

        assert world.state_dir != settings.state_dir
        assert world.data_dir != world_for(settings, MAIN_WORLD_ID).data_dir


class TestActiveWorld:
    """Which world is active, with paths from the settings given."""

    def test_main_is_active_by_default(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)

        assert active_world_id() == MAIN_WORLD_ID
        assert active_world(settings) == world_for(settings, MAIN_WORLD_ID)

    def test_follows_the_active_id(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)

        set_active_world_id("test")

        assert active_world_id() == "test"
        assert active_world(settings).data_dir == tmp_path / "worlds" / "test"

    def test_paths_follow_the_settings_given(self, tmp_path: Path) -> None:
        """Two settings with different data directories give two sets of paths."""
        first = active_world(_settings(tmp_path / "a"))
        second = active_world(_settings(tmp_path / "b"))

        assert first.data_dir == tmp_path / "a" / "serverdata"
        assert second.data_dir == tmp_path / "b" / "serverdata"
