"""Writing a modpack's chosen settings files under `ModConfig` (Story 34.3 Task 2).

AC 3 (FR441; Epic 34 ADR-3 decision 6): checked before anything changes (digest, path),
written atomically, an overwritten file backed up under
`ModConfig/.modpack-backup-<timestamp>/`, nothing written through a symlink, nothing
deleted.
"""

from __future__ import annotations

import hashlib
import os
from datetime import UTC, datetime
from pathlib import Path

import pytest

from vintagestory_api.models.modpack import ModpackSetting
from vintagestory_api.services.mod_config_copy import ModSettingsWriteError
from vintagestory_api.services.modpack_format import (
    ModpackSettingMismatchError,
    ModpackSettingPathError,
)
from vintagestory_api.services.modpack_settings import (
    SettingsWriteRecord,
    check_settings,
    write_settings,
)

NOW = datetime(2026, 12, 20, 21, 30, 5, tzinfo=UTC)
BACKUP = ".modpack-backup-20261220T213005Z"


def setting(text: str) -> ModpackSetting:
    return ModpackSetting.for_text(text)


@pytest.fixture
def mod_config(tmp_path: Path) -> Path:
    folder = tmp_path / "world" / "ModConfig"
    folder.mkdir(parents=True)
    return folder


def write(
    mod_config: Path, settings: dict[str, ModpackSetting], now: datetime = NOW
) -> tuple[int, SettingsWriteRecord]:
    files = check_settings(mod_config, settings, list(settings))
    record = SettingsWriteRecord()
    return write_settings(mod_config, files, now=now, record=record), record


def tree(folder: Path) -> dict[str, str]:
    return {
        p.relative_to(folder).as_posix(): p.read_text(encoding="utf-8")
        for p in sorted(folder.rglob("*"))
        if p.is_file()
    }


class TestCheck:
    """Refused before anything changes (AC 3)."""

    def test_a_digest_mismatch_is_refused(self, mod_config: Path) -> None:
        bad = ModpackSetting(sha256="0" * 64, text="{}")

        with pytest.raises(ModpackSettingMismatchError) as caught:
            check_settings(mod_config, {"a.json": bad}, ["a.json"])

        assert caught.value.code == "MODPACK_SETTING_MISMATCH"
        assert caught.value.field == 'settings["a.json"]'

    @pytest.mark.parametrize("key", ["../a.json", "/a.json", "a/../b.json", "a//b.json", "a.txt"])
    def test_a_key_outside_mod_config_is_refused(self, mod_config: Path, key: str) -> None:
        with pytest.raises(ModpackSettingPathError) as caught:
            check_settings(mod_config, {key: setting("{}")}, [key])

        assert caught.value.code == "MODPACK_SETTING_PATH"

    def test_a_symlinked_mod_config_is_refused(self, tmp_path: Path) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        link = tmp_path / "ModConfig"
        link.symlink_to(outside)

        with pytest.raises(ModpackSettingPathError, match="ModConfig is a symlink"):
            check_settings(link, {"a.json": setting("{}")}, ["a.json"])

    def test_a_symlinked_folder_on_the_way_is_refused(
        self, mod_config: Path, tmp_path: Path
    ) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (mod_config / "mod").symlink_to(outside)

        with pytest.raises(ModpackSettingPathError, match="ModConfig/mod is a symlink"):
            check_settings(mod_config, {"mod/a.json": setting("{}")}, ["mod/a.json"])

    def test_a_file_on_the_way_is_refused(self, mod_config: Path) -> None:
        (mod_config / "mod").write_text("x")

        with pytest.raises(ModpackSettingPathError, match="ModConfig/mod is not a folder"):
            check_settings(mod_config, {"mod/a.json": setting("{}")}, ["mod/a.json"])

    def test_a_symlinked_file_is_refused(self, mod_config: Path, tmp_path: Path) -> None:
        target = tmp_path / "secret.json"
        target.write_text("{}")
        (mod_config / "a.json").symlink_to(target)

        with pytest.raises(ModpackSettingPathError, match="symlink"):
            check_settings(mod_config, {"a.json": setting("{}")}, ["a.json"])

    def test_a_folder_in_the_files_place_is_refused(self, mod_config: Path) -> None:
        (mod_config / "a.json").mkdir()

        with pytest.raises(ModpackSettingPathError, match="is a folder"):
            check_settings(mod_config, {"a.json": setting("{}")}, ["a.json"])

    def test_missing_folders_and_mod_config_are_fine(self, tmp_path: Path) -> None:
        mod_config = tmp_path / "ModConfig"
        settings = {"b/c/d.json": setting("{}"), "a.json": setting("[]")}

        files = check_settings(mod_config, settings, list(settings))

        assert [key for key, _ in files] == ["a.json", "b/c/d.json"]
        assert not mod_config.exists()


class TestWrite:
    """Written atomically, backed up, nothing deleted (AC 3)."""

    def test_new_files_and_their_folders_are_written(self, mod_config: Path) -> None:
        count, record = write(mod_config, {"a.json": setting("{}"), "m/n/b.json": setting("[1]")})

        assert count == 2
        assert record.written == ["a.json", "m/n/b.json"]
        assert record.backup_folder is None
        assert tree(mod_config) == {"a.json": "{}", "m/n/b.json": "[1]"}

    def test_mod_config_is_made_when_missing(self, tmp_path: Path) -> None:
        mod_config = tmp_path / "ModConfig"

        count, _ = write(mod_config, {"a.json": setting("{}")})

        assert count == 1
        assert (mod_config / "a.json").read_text() == "{}"

    def test_an_overwritten_file_is_backed_up_with_its_relative_path(
        self, mod_config: Path
    ) -> None:
        (mod_config / "m").mkdir()
        (mod_config / "m" / "b.json").write_text("old")
        (mod_config / "m" / "b.json").chmod(0o640)
        (mod_config / "keep.json").write_text("mine")

        count, record = write(mod_config, {"m/b.json": setting("new")})

        assert count == 1
        assert record.backup_folder == f"ModConfig/{BACKUP}"
        assert tree(mod_config) == {
            "keep.json": "mine",
            "m/b.json": "new",
            f"{BACKUP}/m/b.json": "old",
        }
        assert (mod_config / "m" / "b.json").stat().st_mode & 0o777 == 0o640

    def test_a_file_with_the_packs_bytes_is_left_alone(self, mod_config: Path) -> None:
        (mod_config / "a.json").write_text("same")
        before = (mod_config / "a.json").stat().st_ino

        count, record = write(mod_config, {"a.json": setting("same")})

        assert count == 0
        assert record.unchanged == ["a.json"]
        assert record.backup_folder is None
        assert (mod_config / "a.json").stat().st_ino == before
        assert tree(mod_config) == {"a.json": "same"}

    def test_the_text_is_written_as_its_digested_utf8_bytes(self, mod_config: Path) -> None:
        text = '﻿// BOM\r\n{ "é": "😀" }\r\n'

        write(mod_config, {"a.json": setting(text)})

        data = (mod_config / "a.json").read_bytes()
        assert data == text.encode()
        assert hashlib.sha256(data).hexdigest() == setting(text).sha256

    def test_two_imports_in_one_second_keep_two_backups(self, mod_config: Path) -> None:
        (mod_config / "a.json").write_text("one")
        write(mod_config, {"a.json": setting("two")})

        _, record = write(mod_config, {"a.json": setting("three")})

        assert record.backup_folder == f"ModConfig/{BACKUP}-2"
        assert tree(mod_config) == {
            "a.json": "three",
            f"{BACKUP}/a.json": "one",
            f"{BACKUP}-2/a.json": "two",
        }

    def test_no_working_file_is_left(self, mod_config: Path) -> None:
        (mod_config / "a.json.vsm-tmp").write_text("left by a crash")

        write(mod_config, {"a.json": setting("{}")})

        assert tree(mod_config) == {"a.json": "{}"}


class TestSwappedPaths:
    """A folder swapped for a symlink after the checks cannot redirect a write (AC 3)."""

    def test_a_folder_swapped_for_a_symlink_is_not_written_through(
        self, mod_config: Path, tmp_path: Path
    ) -> None:
        (mod_config / "m").mkdir()
        settings = {"a.json": setting("{}"), "m/b.json": setting("[]"), "z.json": setting("1")}
        files = check_settings(mod_config, settings, list(settings))
        outside = tmp_path / "outside"
        outside.mkdir()
        (mod_config / "m").rmdir()
        (mod_config / "m").symlink_to(outside)
        record = SettingsWriteRecord()

        with pytest.raises(ModSettingsWriteError) as caught:
            write_settings(mod_config, files, now=NOW, record=record)

        assert caught.value.copied == 1
        assert list(outside.iterdir()) == []
        assert record.written == ["a.json"]
        assert record.failed is not None
        assert record.failed.key == "m/b.json"
        assert "ModConfig/m/b.json" in record.failed.message
        assert "symlink" in record.failed.message
        assert record.not_tried == ["z.json"]

    def test_a_file_swapped_for_a_symlink_is_not_written_through(
        self, mod_config: Path, tmp_path: Path
    ) -> None:
        (mod_config / "a.json").write_text("old")
        files = check_settings(mod_config, {"a.json": setting("new")}, ["a.json"])
        secret = tmp_path / "secret.json"
        secret.write_text("secret")
        (mod_config / "a.json").unlink()
        (mod_config / "a.json").symlink_to(secret)

        with pytest.raises(ModSettingsWriteError):
            write_settings(mod_config, files, now=NOW, record=SettingsWriteRecord())

        assert secret.read_text() == "secret"
        assert (mod_config / "a.json").is_symlink()

    def test_a_symlinked_mod_config_is_not_written_through(self, tmp_path: Path) -> None:
        mod_config = tmp_path / "ModConfig"
        mod_config.mkdir()
        files = check_settings(mod_config, {"a.json": setting("{}")}, ["a.json"])
        outside = tmp_path / "outside"
        outside.mkdir()
        mod_config.rmdir()
        mod_config.symlink_to(outside)

        with pytest.raises(ModSettingsWriteError):
            write_settings(mod_config, files, now=NOW, record=SettingsWriteRecord())

        assert list(outside.iterdir()) == []

    def test_a_failure_part_way_keeps_the_files_before_it(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        settings = {"a.json": setting("{}"), "b.json": setting("[]")}
        files = check_settings(mod_config, settings, list(settings))
        real_replace = os.replace

        def replace(src: str, dst: str, **kwargs: int) -> None:
            if dst == "b.json":
                raise OSError(28, "No space left on device")
            real_replace(src, dst, **kwargs)

        monkeypatch.setattr(os, "replace", replace)
        record = SettingsWriteRecord()

        with pytest.raises(ModSettingsWriteError, match="No space left on device"):
            write_settings(mod_config, files, now=NOW, record=record)

        assert record.written == ["a.json"]
        assert record.failed is not None and record.failed.key == "b.json"
        assert tree(mod_config) == {"a.json": "{}"}
