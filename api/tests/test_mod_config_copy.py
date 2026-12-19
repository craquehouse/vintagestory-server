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


def test_a_file_in_place_of_a_target_folder_is_the_error_reported(
    folders: tuple[Path, Path],
) -> None:
    """Review (2026-12-18) M1: removing the working file must not hide the copy's error."""
    source, target = folders
    (source / "sub").mkdir()
    (source / "sub" / "a.json").write_text("a")
    target.mkdir(parents=True)
    (target / "sub").write_text("a file where the folder goes")

    with pytest.raises(ModConfigCopyError) as raised:
        copy_mod_config(source, target)

    assert raised.value.copied == 0
    assert "a.json" in str(raised.value)


def test_never_writes_through_a_symlinked_target_folder(
    folders: tuple[Path, Path], tmp_path: Path
) -> None:
    """Review (2026-12-18) L6: a symlinked folder in the active world's ModConfig."""
    source, target = folders
    (source / "sub").mkdir()
    (source / "sub" / "a.json").write_text("a")
    (source / "b.json").write_text("b")
    outside = tmp_path / "outside"
    outside.mkdir()
    target.mkdir(parents=True)
    os.symlink(outside, target / "sub")

    assert copy_mod_config(source, target) == 1
    assert list(outside.iterdir()) == []
    assert (target / "b.json").read_text() == "b"


def test_never_writes_through_a_symlinked_target(
    folders: tuple[Path, Path], tmp_path: Path
) -> None:
    """Review (2026-12-18) L6: the active world's ModConfig itself is a symlink."""
    source, target = folders
    (source / "a.json").write_text("a")
    outside = tmp_path / "outside"
    outside.mkdir()
    target.parent.mkdir(parents=True)
    os.symlink(outside, target)

    assert copy_mod_config(source, target) == 0
    assert list(outside.iterdir()) == []


def test_never_writes_through_a_left_over_working_file(
    folders: tuple[Path, Path], tmp_path: Path
) -> None:
    """Review (2026-12-18) L6: a symlink left under the working file's name."""
    source, target = folders
    (source / "a.json").write_text("new")
    outside = tmp_path / "outside.json"
    outside.write_text("outside")
    target.mkdir(parents=True)
    os.symlink(outside, target / "a.json.vsm-tmp")

    assert copy_mod_config(source, target) == 1
    assert outside.read_text() == "outside"
    assert not (target / "a.json").is_symlink()
    assert (target / "a.json").read_text() == "new"
    assert not (target / "a.json.vsm-tmp").exists()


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

    def test_a_file_in_place_of_a_target_folder_is_a_failure_not_an_error(
        self, service: ModService, folders: tuple[Path, Path]
    ) -> None:
        """Review (2026-12-18) M1: answered in the result, not raised."""
        source, target = folders
        (source / "sub").mkdir()
        (source / "sub" / "a.json").write_text("a")
        target.mkdir(parents=True)
        (target / "sub").write_text("a file")

        result = service.copy_from([], from_world="test", mod_config=(source, target))

        assert result.failed is not None
        assert result.failed.code == "MOD_FILE_WRITE_FAILED"
        assert result.mod_config_files == 0
