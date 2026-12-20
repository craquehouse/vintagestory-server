"""The extras of a modpack export: the server bookmark and the mod config files.

Story 34.1 part B, Task 4 (Epic 34 ADR-2 decision 4, maintainer; FR437, FR438).
"""

from __future__ import annotations

import errno
import hashlib
import json
import os
import shutil
import uuid
from pathlib import Path
from typing import Any, NoReturn

import pytest

from vintagestory_api.config import Settings
from vintagestory_api.models.modpack import MAX_MODPACK_BYTES, ModpackRuleError
from vintagestory_api.services.modpack_export import (
    ModpackBookmarkUnavailableError,
    ModpackConfigError,
    bookmark_id,
    bookmark_name,
    bookmark_status,
    list_configs,
    mod_config_dir,
    read_config,
    read_configs,
    server_bookmark,
)
from vintagestory_api.services.worlds import active_world

HOST = "play.example.org"


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(data_dir=tmp_path)


@pytest.fixture
def mod_config(settings: Settings) -> Path:
    folder = mod_config_dir(settings)
    folder.mkdir(parents=True)
    return folder


def write_server_config(settings: Settings, config: dict[str, object] | str) -> None:
    path = active_world(settings).data_dir / "serverconfig.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(config if isinstance(config, str) else json.dumps(config), encoding="utf-8")


# --- The bookmark (AC 3)


class TestBookmark:
    def test_one_row_from_the_server_name_the_public_host_and_the_port(
        self, settings: Settings
    ) -> None:
        write_server_config(settings, {"ServerName": "Craquehouse", "Port": 42421})

        row = server_bookmark(settings, HOST)

        assert row.name == "Craquehouse"
        assert row.host == HOST
        assert row.port == 42421
        assert row.last_launched == -1
        assert row.id == bookmark_id(HOST, 42421)
        assert uuid.UUID(row.id).version == 5

    def test_the_id_is_stable_and_follows_the_address(self) -> None:
        assert bookmark_id(HOST, 42420) == bookmark_id(HOST.upper(), 42420)
        assert bookmark_id(HOST, 42420) != bookmark_id(HOST, 42421)
        assert bookmark_id(HOST, 42420) != bookmark_id("other.example.org", 42420)
        # Pinned: a change would give every server a new id in players' launchers
        assert bookmark_id(HOST, 42420) == str(
            uuid.uuid5(uuid.UUID("5d0f1c38-34a1-4e0b-9b7e-1f2c3d4e5a61"), f"{HOST}:42420")
        )

    def test_refused_while_the_public_host_is_empty(self, settings: Settings) -> None:
        write_server_config(settings, {"ServerName": "Craquehouse", "Port": 42420})

        with pytest.raises(ModpackBookmarkUnavailableError) as exc_info:
            server_bookmark(settings, "")

        assert exc_info.value.code == "MODPACK_BOOKMARK_UNAVAILABLE"
        assert "public_host" in exc_info.value.message

    def test_a_config_not_written_yet_takes_the_values_it_will_be_written_with(
        self, settings: Settings
    ) -> None:
        row = server_bookmark(settings, HOST)

        assert (row.name, row.port) == ("Vintage Story Server", 42420)

    def test_a_missing_key_takes_the_template_value(self, settings: Settings) -> None:
        write_server_config(settings, {"ServerName": "Craquehouse"})

        assert server_bookmark(settings, HOST).port == 42420

    def test_an_unreadable_config_is_refused(self, settings: Settings) -> None:
        write_server_config(settings, "{not json")

        with pytest.raises(ModpackBookmarkUnavailableError) as exc_info:
            server_bookmark(settings, HOST)

        assert "serverconfig.json" in exc_info.value.message

    @pytest.mark.parametrize(
        ("config", "words"),
        [
            ({"ServerName": "   ", "Port": 42420}, "must not be empty"),
            ({"ServerName": "Bad\u0007name", "Port": 42420}, "control character"),
            ({"ServerName": "Craquehouse", "Port": 0}, "port"),
            ({"ServerName": "Craquehouse", "Port": 70000}, "port"),
        ],
    )
    def test_a_name_or_port_riftlauncher_would_drop_is_refused(
        self, settings: Settings, config: dict[str, object], words: str
    ) -> None:
        write_server_config(settings, config)

        with pytest.raises(ModpackBookmarkUnavailableError) as exc_info:
            server_bookmark(settings, HOST)

        assert words in exc_info.value.message

    def test_status_says_what_the_row_would_be(self, settings: Settings) -> None:
        write_server_config(settings, {"ServerName": "Craquehouse", "Port": 42420})

        available = bookmark_status(settings, HOST)
        unavailable = bookmark_status(settings, "")

        assert available.model_dump() == {
            "available": True,
            "host": HOST,
            "name": "Craquehouse",
            "port": 42420,
            "reason": None,
        }
        assert unavailable.available is False
        assert unavailable.host is None
        assert unavailable.reason is not None
        assert "public_host" in unavailable.reason


class TestBookmarkName:
    def test_trimmed(self) -> None:
        assert bookmark_name("  Craquehouse \n") == "Craquehouse"

    def test_cut_to_64_utf16_units(self) -> None:
        assert bookmark_name("x" * 64) == "x" * 64
        assert bookmark_name("x" * 65) == "x" * 64

    def test_never_splits_a_surrogate_pair(self) -> None:
        # 63 units, then an emoji of 2 units: the 64th unit would be half of it
        assert bookmark_name("x" * 63 + "😀") == "x" * 63

    def test_trimmed_again_after_the_cut(self) -> None:
        assert bookmark_name("x" * 63 + " tail") == "x" * 63

    def test_empty_is_refused(self) -> None:
        with pytest.raises(ModpackRuleError):
            bookmark_name(" \t ")

    @pytest.mark.parametrize(
        "name",
        ["Craque\ud83d", "x" * 63 + "\ud83d", "\ud83d", "Craque\udc00house"],
    )
    def test_a_name_within_64_units_is_kept_whole(self, name: str) -> None:
        # RiftLauncher's checkServerBookmark keeps a lone surrogate (not \p{Cc}) and cuts
        # nothing: only a name past 64 units is cut, so only then is a half pair dropped
        assert bookmark_name(name) == name

    def test_a_lone_high_surrogate_at_the_cut_is_dropped(self) -> None:
        assert bookmark_name("x" * 63 + "\ud83d" + "tail") == "x" * 63

    @pytest.mark.parametrize("control", ["\x00", "\x07", "\x1b", "\x7f", "\x85", "\x9f"])
    def test_a_control_character_is_refused_not_dropped_by_riftlauncher(self, control: str) -> None:
        # checkServerBookmark drops a row whose trimmed name matches \p{Cc} (Cc is
        # U+0000-U+001F and U+007F-U+009F); refusing it means no pack holds such a row
        with pytest.raises(ModpackRuleError) as exc_info:
            bookmark_name(f"Craque{control}house")

        assert exc_info.value.reason == "control-character"

    def test_a_control_character_past_the_cut_is_cut_away(self) -> None:
        assert bookmark_name("x" * 64 + "\x07") == "x" * 64


# --- The config files (AC 4)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def swap_before_open(monkeypatch: pytest.MonkeyPatch, name: str, path: Path, target: Path) -> None:
    """Replace `path` by a symlink to `target` just before the export opens `name`, as a
    local user racing the export could: whatever was checked before is now stale."""
    real_open = os.open
    swapped = False

    def racing_open(file: Any, flags: int, *args: Any, **kwargs: Any) -> int:
        nonlocal swapped
        if file == name and not swapped:
            swapped = True
            path.rename(path.with_name(path.name + ".moved"))
            path.symlink_to(target, target_is_directory=target.is_dir())
        return real_open(file, flags, *args, **kwargs)

    monkeypatch.setattr(os, "open", racing_open)


class TestReadConfig:
    def test_utf8_text_with_the_digest_of_its_bytes(self, mod_config: Path) -> None:
        data = '{"Café": "😀"}\n'.encode()
        (mod_config / "carryon.json").write_bytes(data)

        setting = read_config(mod_config, "carryon.json")

        assert setting.text == data.decode()
        assert setting.sha256 == digest(data)

    def test_a_file_in_a_subfolder(self, mod_config: Path) -> None:
        (mod_config / "sub" / "deeper").mkdir(parents=True)
        (mod_config / "sub" / "deeper" / "a.json").write_text("{}")

        assert read_config(mod_config, "sub/deeper/a.json").text == "{}"

    def test_a_byte_order_mark_stays_in_the_text(self, mod_config: Path) -> None:
        data = b"\xef\xbb\xbf{}"
        (mod_config / "bom.json").write_bytes(data)

        setting = read_config(mod_config, "bom.json")

        assert setting.text == "﻿{}"
        assert setting.sha256 == digest(data)

    def test_an_empty_file(self, mod_config: Path) -> None:
        (mod_config / "empty.json").write_bytes(b"")

        assert read_config(mod_config, "empty.json").text == ""

    def refused(self, mod_config: Path, key: str) -> ModpackConfigError:
        with pytest.raises(ModpackConfigError) as exc_info:
            read_config(mod_config, key)
        error = exc_info.value
        assert error.code == "MODPACK_CONFIG_INVALID"
        assert error.key == key
        assert repr(key) in error.message
        return error

    def test_a_missing_file(self, mod_config: Path) -> None:
        assert "no such file" in self.refused(mod_config, "missing.json").reason

    def test_a_missing_folder(self, mod_config: Path) -> None:
        assert "no such file" in self.refused(mod_config, "nowhere/a.json").reason

    def test_a_world_without_mod_config(self, settings: Settings) -> None:
        error = self.refused(mod_config_dir(settings), "a.json")

        assert "no ModConfig folder" in error.reason

    def test_a_file_that_is_not_utf8(self, mod_config: Path) -> None:
        (mod_config / "latin1.json").write_bytes('{"name": "Café"}'.encode("latin-1"))

        assert "not UTF-8" in self.refused(mod_config, "latin1.json").reason

    def test_a_file_with_a_nul(self, mod_config: Path) -> None:
        (mod_config / "zero.json").write_bytes(b'{"a": "\x00"}')

        assert "NUL" in self.refused(mod_config, "zero.json").reason

    @pytest.mark.parametrize(
        "key",
        [
            ".modpack-backup-20261220T220230Z/carryon.json",
            ".MODPACK-BACKUP-20261220T220230Z-2/sub/a.json",
        ],
    )
    def test_a_file_in_a_recovery_backup_folder(self, mod_config: Path, key: str) -> None:
        # Story 34.4: an import refuses such keys and the preview blocks them, so a pack
        # never carries one
        (mod_config / key).parent.mkdir(parents=True)
        (mod_config / key).write_text("{}")

        assert "recovery backup folder" in self.refused(mod_config, key).reason

    def test_a_folder_named_as_a_backup_deeper_down_is_included(self, mod_config: Path) -> None:
        (mod_config / "sub" / ".modpack-backup-x").mkdir(parents=True)
        (mod_config / "sub" / ".modpack-backup-x" / "a.json").write_text("{}")

        assert read_config(mod_config, "sub/.modpack-backup-x/a.json").text == "{}"

    def test_a_symlinked_file(self, mod_config: Path, tmp_path: Path) -> None:
        outside = tmp_path / "secret.json"
        outside.write_text('{"password": "hunter2"}')
        (mod_config / "link.json").symlink_to(outside)

        assert "symlink" in self.refused(mod_config, "link.json").reason

    def test_a_symlinked_folder_on_the_way(self, mod_config: Path, tmp_path: Path) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "a.json").write_text("{}")
        (mod_config / "linked").symlink_to(outside, target_is_directory=True)

        assert "symlink" in self.refused(mod_config, "linked/a.json").reason

    def test_a_symlinked_mod_config_folder(self, settings: Settings, tmp_path: Path) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "a.json").write_text("{}")
        folder = mod_config_dir(settings)
        folder.parent.mkdir(parents=True)
        folder.symlink_to(outside, target_is_directory=True)

        assert "symlink" in self.refused(folder, "a.json").reason

    def test_a_folder_named_as_a_file(self, mod_config: Path) -> None:
        (mod_config / "folder.json").mkdir()

        assert "not a regular file" in self.refused(mod_config, "folder.json").reason

    def test_a_fifo_is_never_opened(self, mod_config: Path) -> None:
        os.mkfifo(mod_config / "fifo.json")

        assert "not a regular file" in self.refused(mod_config, "fifo.json").reason

    def test_a_file_past_8_mib(self, mod_config: Path) -> None:
        with (mod_config / "big.json").open("wb") as f:
            f.truncate(MAX_MODPACK_BYTES + 1)

        assert "larger than 8 MiB" in self.refused(mod_config, "big.json").reason

    @pytest.mark.parametrize("folder", ["ModConfig", "sub"])
    def test_a_folder_swapped_for_a_symlink_while_it_is_read_is_not_followed(
        self, mod_config: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch, folder: str
    ) -> None:
        # The folder is real when the export starts and a symlink by the time it is opened
        (mod_config / "sub").mkdir()
        (mod_config / "sub" / "a.json").write_text("{}")
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "a.json").write_text('{"password": "hunter2"}')
        (outside / "sub").mkdir()
        (outside / "sub" / "a.json").write_text('{"password": "hunter2"}')
        path = mod_config if folder == "ModConfig" else mod_config / folder
        swap_before_open(monkeypatch, folder, path, outside)

        reason = self.refused(mod_config, "sub/a.json").reason

        assert "symlink" in reason

    def test_a_file_swapped_for_a_symlink_after_its_check_is_not_followed(
        self, mod_config: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        (mod_config / "a.json").write_text("{}")
        outside = tmp_path / "secret.json"
        outside.write_text('{"password": "hunter2"}')
        swap_before_open(monkeypatch, "a.json", mod_config / "a.json", outside)

        assert self.refused(mod_config, "a.json").reason == "is a symlink"

    def test_every_descriptor_is_closed(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        (mod_config / "sub").mkdir()
        (mod_config / "sub" / "a.json").write_text("{}")
        (mod_config / "sub" / "zero.json").write_bytes(b"\x00")
        opened: list[int] = []
        real_open = os.open

        def tracking_open(*args: Any, **kwargs: Any) -> int:
            fd = real_open(*args, **kwargs)
            opened.append(fd)
            return fd

        monkeypatch.setattr(os, "open", tracking_open)

        read_config(mod_config, "sub/a.json")
        self.refused(mod_config, "sub/zero.json")
        self.refused(mod_config, "sub/missing.json")
        self.refused(mod_config, "nowhere/a.json")

        assert opened
        for fd in opened:
            with pytest.raises(OSError):
                os.fstat(fd)

    @pytest.mark.parametrize(
        "key",
        [
            "../serverconfig.json",
            "sub/../../serverconfig.json",
            "/etc/passwd.json",
            "sub\\a.json",
            "a.txt",
            "",
            "sub//a.json",
            "./a.json",
            "CON.json",
            "a .json",
            "a​.json",
            "a" * 509 + ".json",
        ],
    )
    def test_a_key_that_breaks_adr1s_rules(self, mod_config: Path, key: str) -> None:
        (mod_config.parent / "serverconfig.json").write_text("{}")

        self.refused(mod_config, key)


class TestReadConfigs:
    def test_each_named_file_in_order_once(self, mod_config: Path) -> None:
        (mod_config / "b.json").write_text('{"b": 1}')
        (mod_config / "a.json").write_text('{"a": 1}')

        settings = read_configs(mod_config, ["b.json", "a.json", "b.json"])

        assert list(settings) == ["b.json", "a.json"]

    def test_keys_that_differ_only_in_case_are_refused(self, mod_config: Path) -> None:
        # Checked before any file is read, so it holds on any file system
        with pytest.raises(ModpackConfigError) as exc_info:
            read_configs(mod_config, ["a.json", "A.json"])

        assert exc_info.value.key == "A.json"
        assert "letter case" in exc_info.value.message

    def test_nothing_named_reads_nothing(self, settings: Settings) -> None:
        assert read_configs(mod_config_dir(settings), []) == {}


class TestListConfigs:
    def test_lists_what_the_export_can_include_and_what_it_cannot(
        self, mod_config: Path, tmp_path: Path
    ) -> None:
        (mod_config / "b.json").write_text('{"b": 1}')
        (mod_config / "A.JSON").write_text("{}")
        (mod_config / "notes.txt").write_text("not a settings file")
        (mod_config / "sub").mkdir()
        (mod_config / "sub" / "c.json").write_text("{}")
        (mod_config / "latin1.json").write_bytes("Café".encode("latin-1"))
        (mod_config / "CON.json").write_text("{}")
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "x.json").write_text("{}")
        (mod_config / "link.json").symlink_to(outside / "x.json")
        (mod_config / "linked").symlink_to(outside, target_is_directory=True)

        listing = list_configs(mod_config)

        assert [(f.key, f.size) for f in listing.files] == [
            ("A.JSON", 2),
            ("b.json", 8),
            ("sub/c.json", 2),
        ]
        assert [(s.path, s.reason) for s in listing.skipped] == [
            ("CON.json", "The path uses a name Windows reserves for devices"),
            ("latin1.json", "the file is not UTF-8 text"),
            ("link.json", "is a symlink"),
            ("linked", "is a symlinked folder"),
        ]
        assert listing.truncated is False
        # Each listed file is one read_config accepts
        for entry in listing.files:
            read_config(mod_config, entry.key)

    def test_recovery_backup_folders_are_reported_and_never_opened(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # Story 34.4: the copies an import kept are not offered for export
        backup = mod_config / ".modpack-backup-20261220T220230Z"
        (backup / "sub").mkdir(parents=True)
        (backup / "carryon.json").write_text("{}")
        (backup / "sub" / "a.json").write_text("{}")
        (mod_config / ".Modpack-Backup-20261221T080000Z").mkdir()
        (mod_config / "sub" / ".modpack-backup-x").mkdir(parents=True)
        (mod_config / "sub" / ".modpack-backup-x" / "b.json").write_text("{}")
        (mod_config / ".modpack-backup-notes.json").write_text("{}")
        (mod_config / "carryon.json").write_text("{}")
        real_open = os.open
        opened: list[Any] = []

        def recording_open(file: Any, flags: int, *args: Any, **kwargs: Any) -> int:
            opened.append(file)
            return real_open(file, flags, *args, **kwargs)

        monkeypatch.setattr(os, "open", recording_open)

        listing = list_configs(mod_config)

        # A folder of that name deeper down is an ordinary folder, as the import treats it
        assert [f.key for f in listing.files] == ["carryon.json", "sub/.modpack-backup-x/b.json"]
        assert [s.path for s in listing.skipped] == [
            ".modpack-backup-20261220T220230Z",
            ".Modpack-Backup-20261221T080000Z",
            ".modpack-backup-notes.json",
        ]
        assert all("recovery backup folder" in s.reason for s in listing.skipped)
        assert backup.name not in opened
        # The listing offers nothing read_config refuses
        for skipped in listing.skipped[2:]:
            with pytest.raises(ModpackConfigError) as exc_info:
                read_config(mod_config, skipped.path)
            assert exc_info.value.reason == skipped.reason

    def test_no_mod_config_folder(self, settings: Settings) -> None:
        listing = list_configs(mod_config_dir(settings))

        assert (listing.files, listing.skipped, listing.truncated) == ([], [], False)

    def test_a_symlinked_mod_config_folder_is_reported(
        self, settings: Settings, tmp_path: Path
    ) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "a.json").write_text("{}")
        folder = mod_config_dir(settings)
        folder.parent.mkdir(parents=True)
        folder.symlink_to(outside, target_is_directory=True)

        listing = list_configs(folder)

        assert listing.files == []
        assert [(s.path, s.reason) for s in listing.skipped] == [
            (".", "the world's ModConfig folder is a symlink")
        ]
        # The reason is the one read_config gives for the same folder
        with pytest.raises(ModpackConfigError) as exc_info:
            read_config(folder, "a.json")
        assert exc_info.value.reason == listing.skipped[0].reason

    def test_a_symlinked_folder_is_reported_and_never_opened(
        self, mod_config: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "secret.json").write_text('{"password": "hunter2"}')
        (mod_config / "sub").mkdir()
        (mod_config / "sub" / "linked").symlink_to(outside, target_is_directory=True)
        (mod_config / "sub" / "a.json").write_text("{}")
        real_open = os.open
        opened: list[Any] = []

        def recording_open(file: Any, flags: int, *args: Any, **kwargs: Any) -> int:
            opened.append(file)
            return real_open(file, flags, *args, **kwargs)

        monkeypatch.setattr(os, "open", recording_open)

        listing = list_configs(mod_config)

        assert [f.key for f in listing.files] == ["sub/a.json"]
        assert [(s.path, s.reason) for s in listing.skipped] == [
            ("sub/linked", "is a symlinked folder")
        ]
        assert "sub" in opened
        assert "linked" not in opened

    def test_a_mod_config_folder_removed_as_it_is_listed_lists_nothing(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # Story 34.1 review: the folder is not checked by path before it is opened, so
        # removing it in between is no FileNotFoundError (a 500), only an empty listing
        (mod_config / "a.json").write_text("{}")
        real_open = os.open

        def removing_open(file: Any, flags: int, *args: Any, **kwargs: Any) -> int:
            # By name (opened below the world's folder) or by path, so the test still
            # removes it if the listing ever went back to a path-based os.fwalk
            if file in (mod_config.name, str(mod_config)) and mod_config.exists():
                shutil.rmtree(mod_config)
            return real_open(file, flags, *args, **kwargs)

        monkeypatch.setattr(os, "open", removing_open)

        listing = list_configs(mod_config)

        assert (listing.files, listing.skipped, listing.truncated) == ([], [], False)

    def test_a_mod_config_file_in_the_folders_place_lists_nothing(self, settings: Settings) -> None:
        folder = mod_config_dir(settings)
        folder.parent.mkdir(parents=True)
        folder.write_text("{}")

        listing = list_configs(folder)

        assert (listing.files, listing.skipped, listing.truncated) == ([], [], False)

    def test_an_unreadable_mod_config_folder_is_reported(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # As `chmod 000` would, also when the tests run as root
        real_open = os.open

        def refusing_open(file: Any, flags: int, *args: Any, **kwargs: Any) -> int:
            if file == mod_config.name:
                raise PermissionError(errno.EACCES, "Permission denied")
            return real_open(file, flags, *args, **kwargs)

        monkeypatch.setattr(os, "open", refusing_open)

        listing = list_configs(mod_config)

        assert listing.files == []
        assert [(s.path, s.reason) for s in listing.skipped] == [
            (".", "cannot be read (Permission denied)")
        ]

    def test_past_the_entry_limit_it_is_truncated(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr("vintagestory_api.services.modpack_export.MAX_MODPACK_ENTRIES", 3)
        for index in range(5):
            (mod_config / f"{index}.json").write_text("{}")

        listing = list_configs(mod_config)

        assert len(listing.files) == 3
        assert listing.truncated is True

    def test_a_further_file_that_would_be_skipped_does_not_truncate(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr("vintagestory_api.services.modpack_export.MAX_MODPACK_ENTRIES", 3)
        for index in range(3):
            (mod_config / f"{index}.json").write_text("{}")
        (mod_config / "9.json").write_bytes("Café".encode("latin-1"))

        listing = list_configs(mod_config)

        assert [f.key for f in listing.files] == ["0.json", "1.json", "2.json"]
        assert [s.path for s in listing.skipped] == ["9.json"]
        assert listing.truncated is False

    def test_exactly_the_limit_is_not_truncated(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr("vintagestory_api.services.modpack_export.MAX_MODPACK_ENTRIES", 3)
        for index in range(3):
            (mod_config / f"{index}.json").write_text("{}")

        assert list_configs(mod_config).truncated is False

    def test_files_are_checked_without_computing_a_digest(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # The preview reads every file to check it; it keeps neither the text nor a digest
        def no_digest(*_args: object) -> NoReturn:
            raise AssertionError("list_configs computed a settings entry")

        monkeypatch.setattr(
            "vintagestory_api.services.modpack_export.setting_from_bytes", no_digest
        )
        monkeypatch.setattr("vintagestory_api.models.modpack.sha256_of_text", no_digest)
        data = '{"Café": "😀"}'.encode()
        (mod_config / "a.json").write_bytes(data)
        (mod_config / "bom.json").write_bytes(b"\xef\xbb\xbf{}")

        listing = list_configs(mod_config)

        assert [(f.key, f.size) for f in listing.files] == [
            ("a.json", len(data)),
            ("bom.json", 5),
        ]

    def test_a_folder_swapped_for_a_symlink_while_it_is_walked_is_not_followed(
        self, mod_config: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        (mod_config / "sub").mkdir()
        (mod_config / "sub" / "a.json").write_text("{}")
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "secret.json").write_text('{"password": "hunter2"}')
        swap_before_open(monkeypatch, "sub", mod_config / "sub", outside)

        listing = list_configs(mod_config)

        assert "sub/secret.json" not in [f.key for f in listing.files]
        assert listing.files == []
