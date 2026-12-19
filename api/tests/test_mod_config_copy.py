"""Copying another world's mod settings (Story 32.4 Task 4; Epic 32 ADR-4 decision 3; AC 3)."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from vintagestory_api.services.mod_config_copy import ModConfigCopyError, copy_mod_config
from vintagestory_api.services.mods import ModCopyStep, ModService
from vintagestory_api.services.pending_restart import PendingRestartState


@pytest.fixture
def folders(tmp_path: Path) -> tuple[Path, Path]:
    source, target = tmp_path / "from" / "ModConfig", tmp_path / "active" / "ModConfig"
    source.mkdir(parents=True)
    return source, target


def test_overwrites_and_adds_and_deletes_none(folders: tuple[Path, Path]) -> None:
    source, target = folders
    (source / "carryon.json").write_text('{"new": true}')
    (source / "nested" / "deep").mkdir(parents=True)
    (source / "nested" / "deep" / "x.json").write_text("{}")
    target.mkdir(parents=True)
    (target / "carryon.json").write_text('{"old": true}')
    (target / "mine.json").write_text("{}")

    copied = copy_mod_config(source, target)

    assert copied == 2
    assert (target / "carryon.json").read_text() == '{"new": true}'
    assert (target / "nested" / "deep" / "x.json").read_text() == "{}"
    assert (target / "mine.json").exists()
    assert not list(target.rglob("*.vsm-tmp"))


def test_skips_symlinks(folders: tuple[Path, Path], tmp_path: Path) -> None:
    source, target = folders
    secret = tmp_path / "secret.json"
    secret.write_text("secret")
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "y.json").write_text("y")
    os.symlink(secret, source / "link.json")
    os.symlink(outside, source / "linked")
    (source / "real.json").write_text("{}")

    assert copy_mod_config(source, target) == 1
    assert sorted(p.name for p in target.rglob("*")) == ["real.json"]


def test_a_missing_source_copies_nothing(tmp_path: Path) -> None:
    assert copy_mod_config(tmp_path / "none", tmp_path / "target") == 0
    assert not (tmp_path / "target").exists()


def test_a_failure_says_how_many_were_copied(folders: tuple[Path, Path]) -> None:
    source, target = folders
    (source / "a.json").write_text("a")
    (source / "b.json").write_text("b")
    target.mkdir(parents=True)
    (target / "b.json").mkdir()  # a folder in the way of b.json

    with pytest.raises(ModConfigCopyError) as raised:
        copy_mod_config(source, target)

    assert raised.value.copied == 1
    assert "b.json" in str(raised.value)
    assert (target / "a.json").read_text() == "a"


class TestThroughTheCopy:
    @pytest.fixture
    def service(self, tmp_path: Path) -> ModService:
        svc = ModService(
            state_dir=tmp_path / "state",
            mods_dir=tmp_path / "mods",
            restart_state=PendingRestartState(),
            cache_dir=tmp_path / "cache",
            game_version_provider=lambda: "1.22.7",
        )
        svc.state_manager.mods_dir.mkdir(parents=True)
        return svc

    def test_copied_after_the_mod_changes(
        self, service: ModService, folders: tuple[Path, Path]
    ) -> None:
        source, target = folders
        (source / "a.json").write_text("a")
        service.set_server_running(True)

        result = service.copy_from([], from_world="test", mod_config=(source, target))

        assert result.failed is None
        assert result.mod_config_files == 1
        assert result.pending_restart is True
        assert (target / "a.json").read_text() == "a"

    def test_not_copied_when_a_mod_change_failed(
        self, service: ModService, folders: tuple[Path, Path]
    ) -> None:
        source, target = folders
        (source / "a.json").write_text("a")

        result = service.copy_from(
            [ModCopyStep("ghost", "removed")], from_world="test", mod_config=(source, target)
        )

        assert result.failed is not None
        assert result.mod_config_files == 0
        assert not target.exists()

    def test_a_settings_failure_has_no_slug(
        self, service: ModService, folders: tuple[Path, Path]
    ) -> None:
        source, target = folders
        (source / "a.json").write_text("a")
        target.mkdir(parents=True)
        (target / "a.json").mkdir()

        result = service.copy_from([], from_world="test", mod_config=(source, target))

        assert result.failed is not None
        assert (result.failed.slug, result.failed.change) == (None, None)
        assert result.failed.code == "MOD_FILE_WRITE_FAILED"
