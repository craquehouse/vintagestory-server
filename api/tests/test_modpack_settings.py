"""Writing a modpack's chosen settings files under `ModConfig` (Story 34.3 Task 2).

AC 3 (FR441; Epic 34 ADR-3 decision 6): checked before anything changes (digest, path),
written atomically, an overwritten file backed up under
`ModConfig/.modpack-backup-<timestamp>/`, nothing written through a symlink, nothing
deleted.
"""

from __future__ import annotations

import hashlib
import os
import stat
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import pytest

from vintagestory_api.models.modpack import ModpackSetting
from vintagestory_api.services import modpack_settings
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


class TestCheckForAnEmptyWorld:
    """Story 34.4: a new world from a modpack has no `ModConfig` yet; its settings are
    checked as the preview against an empty world reads them, touching no disk."""

    def test_keys_are_sorted_and_nothing_is_read(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def no_open(*args: object, **kwargs: object) -> int:
            raise AssertionError("opened a file")

        monkeypatch.setattr(os, "open", no_open)

        chosen = check_settings(
            None, {"b.json": setting("1"), "a/c.json": setting("2")}, ["b.json", "a/c.json"]
        )

        assert [key for key, _ in chosen] == ["a/c.json", "b.json"]

    def test_a_digest_mismatch_is_refused(self) -> None:
        bad = ModpackSetting(sha256="0" * 64, text="{}")

        with pytest.raises(ModpackSettingMismatchError):
            check_settings(None, {"a.json": bad}, ["a.json"])

    @pytest.mark.parametrize(
        "key", ["../a.json", "a//b.json", ".modpack-backup-20261220T220230Z/carryon.json"]
    )
    def test_a_key_outside_mod_config_or_in_a_backup_folder_is_refused(self, key: str) -> None:
        with pytest.raises(ModpackSettingPathError):
            check_settings(None, {key: setting("{}")}, [key])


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

    @pytest.mark.parametrize(
        "key",
        [
            ".modpack-backup-20261220T220230Z/carryon.json",
            ".MODPACK-BACKUP-20261220T220230Z/carryon.json",
            ".modpack-backup-x.json",
        ],
    )
    def test_a_key_in_a_recovery_backup_folder_is_refused(self, mod_config: Path, key: str) -> None:
        """Story 34.3 review: an import could otherwise overwrite the copies kept there."""
        with pytest.raises(ModpackSettingPathError) as caught:
            check_settings(mod_config, {key: setting("{}")}, [key])

        assert caught.value.code == "MODPACK_SETTING_PATH"
        assert caught.value.field == f'settings["{key}"]'
        assert "recovery backup folder" in str(caught.value)
        assert list(mod_config.iterdir()) == []

    @pytest.mark.parametrize(
        ("key", "reason"),
        [
            (
                ".modpack-backup-x/a.json",
                ".modpack-backup-x is a recovery backup folder (.modpack-backup-<timestamp>), "
                "which an import never writes into",
            ),
            (
                ".modpack-backup-x.json",
                ".modpack-backup-x.json is named as a recovery backup folder "
                "(.modpack-backup-<timestamp>), a name an import never writes",
            ),
        ],
    )
    def test_the_backup_reason_calls_a_file_a_file(self, key: str, reason: str) -> None:
        """Epic 34 join: a top-level file is not called a folder."""
        assert modpack_settings.backup_key_reason(key) == reason

    def test_a_folder_deeper_down_named_as_a_backup_is_fine(self, mod_config: Path) -> None:
        key = "sub/.modpack-backup-x/a.json"

        assert [k for k, _ in check_settings(mod_config, {key: setting("{}")}, [key])] == [key]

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


class TestReviewFollowUps:
    """Story 34.3 review: the rename re-checks its target, only the write's own working
    file is removed, `ModConfig` is opened once, and new entries are fsynced."""

    @staticmethod
    def swap_after_writing(
        monkeypatch: pytest.MonkeyPatch, new: bytes, swap: Callable[[], object]
    ) -> None:
        """Run `swap` once the working file holds `new`, before it is renamed."""
        real = modpack_settings._write_all

        def write_all(fd: int, data: bytes) -> None:
            real(fd, data)
            if data == new:
                swap()

        monkeypatch.setattr(modpack_settings, "_write_all", write_all)

    def test_a_symlink_put_in_the_files_place_is_not_replaced(
        self, mod_config: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        target = mod_config / "a.json"
        target.write_text("old")
        files = check_settings(mod_config, {"a.json": setting("new")}, ["a.json"])
        secret = tmp_path / "secret.json"
        secret.write_text("secret")

        def swap() -> None:
            target.unlink()
            target.symlink_to(secret)

        self.swap_after_writing(monkeypatch, b"new", swap)
        record = SettingsWriteRecord()

        with pytest.raises(ModSettingsWriteError, match="ModConfig/a.json is a symlink"):
            write_settings(mod_config, files, now=NOW, record=record)

        assert target.is_symlink()
        assert secret.read_text() == "secret"
        assert not (mod_config / "a.json.vsm-tmp").exists()
        assert record.written == []

    def test_a_file_swapped_in_after_the_backup_is_not_overwritten(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        target = mod_config / "a.json"
        target.write_text("old")
        files = check_settings(mod_config, {"a.json": setting("new")}, ["a.json"])

        def swap() -> None:
            other = mod_config / "other"
            other.write_text("written meanwhile")
            os.replace(other, target)

        self.swap_after_writing(monkeypatch, b"new", swap)

        with pytest.raises(ModSettingsWriteError, match="was replaced while it was being written"):
            write_settings(mod_config, files, now=NOW, record=SettingsWriteRecord())

        assert tree(mod_config) == {"a.json": "written meanwhile", f"{BACKUP}/a.json": "old"}

    def test_a_file_created_where_there_was_none_is_not_overwritten(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        files = check_settings(mod_config, {"a.json": setting("new")}, ["a.json"])
        self.swap_after_writing(
            monkeypatch, b"new", lambda: (mod_config / "a.json").write_text("made meanwhile")
        )

        with pytest.raises(ModSettingsWriteError, match="was created while it was being written"):
            write_settings(mod_config, files, now=NOW, record=SettingsWriteRecord())

        assert tree(mod_config) == {"a.json": "made meanwhile"}

    def test_a_backed_up_file_removed_meanwhile_is_not_recreated(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        target = mod_config / "a.json"
        target.write_text("old")
        files = check_settings(mod_config, {"a.json": setting("new")}, ["a.json"])
        self.swap_after_writing(monkeypatch, b"new", target.unlink)

        with pytest.raises(ModSettingsWriteError, match="was removed while it was being written"):
            write_settings(mod_config, files, now=NOW, record=SettingsWriteRecord())

        assert tree(mod_config) == {f"{BACKUP}/a.json": "old"}

    def test_a_working_file_that_was_not_this_writes_is_left(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        files = check_settings(mod_config, {"a.json": setting("new")}, ["a.json"])
        real = modpack_settings._clear_working

        def clear_then_race(folder: int, working: str) -> None:
            real(folder, working)
            # Something else makes the working file after it was cleared
            (mod_config / working).write_text("not ours")

        monkeypatch.setattr(modpack_settings, "_clear_working", clear_then_race)

        with pytest.raises(ModSettingsWriteError, match="ModConfig/a.json"):
            write_settings(mod_config, files, now=NOW, record=SettingsWriteRecord())

        assert tree(mod_config) == {"a.json.vsm-tmp": "not ours"}

    def test_a_working_file_swapped_after_this_write_made_it_is_left(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # Epic 34 join: `_remove_own` removes the working file only while it is still the
        # one this write created; one swapped in after it was made is someone else's
        files = check_settings(mod_config, {"a.json": setting("new")}, ["a.json"])
        working = mod_config / "a.json.vsm-tmp"

        def swap() -> None:
            other = mod_config / "other"
            other.write_text("swapped in")
            os.replace(other, working)
            # And make the rename's re-check fail, so the write cleans up
            (mod_config / "a.json").write_text("made meanwhile")

        self.swap_after_writing(monkeypatch, b"new", swap)

        with pytest.raises(ModSettingsWriteError, match="was created while it was being written"):
            write_settings(mod_config, files, now=NOW, record=SettingsWriteRecord())

        assert tree(mod_config) == {"a.json": "made meanwhile", "a.json.vsm-tmp": "swapped in"}

    def test_a_mod_config_swapped_part_way_keeps_backup_and_file_together(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        (mod_config / "a.json").write_text("old")
        settings = {"a.json": setting("new"), "b.json": setting("b")}
        files = check_settings(mod_config, settings, list(settings))
        moved = mod_config.parent / "ModConfig-moved"
        real = modpack_settings._digest
        swapped: list[bool] = []

        def digest(fd: int) -> str:
            if not swapped:
                # Another real folder takes ModConfig's place while a.json is written
                swapped.append(True)
                mod_config.rename(moved)
                mod_config.mkdir()
            return real(fd)

        monkeypatch.setattr(modpack_settings, "_digest", digest)

        write_settings(mod_config, files, now=NOW, record=SettingsWriteRecord())

        assert tree(moved) == {"a.json": "new", f"{BACKUP}/a.json": "old", "b.json": "b"}
        assert tree(mod_config) == {}

    def test_each_folder_that_gains_an_entry_is_synced(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        (mod_config / "a.json").write_text("old")
        files = check_settings(mod_config, {"a.json": setting("new")}, ["a.json"])
        real = os.fsync
        folders: list[tuple[int, int]] = []

        def fsync(fd: int) -> None:
            info = os.fstat(fd)
            if stat.S_ISDIR(info.st_mode):
                folders.append((info.st_dev, info.st_ino))
            real(fd)

        monkeypatch.setattr(os, "fsync", fsync)

        write_settings(mod_config, files, now=NOW, record=SettingsWriteRecord())

        def identity(path: Path) -> tuple[int, int]:
            info = path.stat()
            return info.st_dev, info.st_ino

        # ModConfig for the new backup folder and for the renamed file, and the backup folder
        assert folders.count(identity(mod_config)) == 2
        assert folders.count(identity(mod_config / BACKUP)) == 1
