"""The installed build on record and in the server's files (Story 33.4, Epic 33 ADR-3 decision 5).

`current_version` and `.vsmanager-version` keep the base game version; a Stratum server also
has `.vsmanager-build` in its directory and `vsmanager/server_build.json`. No file means
vanilla. The record follows the server through installs, failures, recovery and uninstall.
"""

import json
import os
import shutil
from collections.abc import Callable
from pathlib import Path

import pytest

from vintagestory_api.config import Settings
from vintagestory_api.models.server import ServerBuild
from vintagestory_api.services.install_errors import (
    InstallRecordsMismatchError,
    ServerNotPutBackError,
    install_failure_reason,
)
from vintagestory_api.services.install_recovery import (
    BUILD_MARKER,
    BUILD_RECORD,
    REQUIRED_SERVER_FILES,
    InstalledBuild,
    discard_leftovers,
    read_build_marker,
    read_build_record,
    read_installed_build,
    recover_interrupted_install,
    save_installed_build,
    write_build_marker,
    write_version_marker,
)
from vintagestory_api.services.server import ServerService

from .conftest import close_service
from .test_install_recovery import run_killed

BASE = "1.22.7"
STRATUM = InstalledBuild(ServerBuild.STRATUM, "1.22.7-stratum.3")
OLD_STRATUM = InstalledBuild(ServerBuild.STRATUM, "1.22.6-stratum.1")


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    settings = Settings(data_dir=tmp_path / "data", api_key_admin="test-admin-key")
    settings.ensure_data_directories()
    return settings


def make_server(directory: Path, version: str, build: InstalledBuild | None) -> Path:
    """A complete, marked server; the build marker first, as an install writes it."""
    directory.mkdir(parents=True, exist_ok=True)
    for name in REQUIRED_SERVER_FILES:
        (directory / name).write_text(version)
    write_build_marker(directory, build)
    write_version_marker(directory, version)
    return directory


def record(settings: Settings, version: str, build: InstalledBuild | None) -> None:
    (settings.vsmanager_dir / "current_version").write_text(version)
    save_installed_build(settings, build)


def leftovers(settings: Settings) -> list[str]:
    return sorted(p.name for p in settings.data_dir.iterdir() if p.name.startswith("."))


class TestRecordAndMarker:
    def test_a_stratum_build_round_trips(self, settings: Settings, tmp_path: Path) -> None:
        save_installed_build(settings, STRATUM)
        write_build_marker(tmp_path, STRATUM)

        assert read_build_record(settings) == STRATUM
        assert read_build_marker(tmp_path) == STRATUM
        expected = {"build": "stratum", "version": "1.22.7-stratum.3"}
        assert json.loads((settings.vsmanager_dir / BUILD_RECORD).read_text()) == expected
        assert json.loads((tmp_path / BUILD_MARKER).read_text()) == expected

    def test_vanilla_writes_no_file_and_removes_one(
        self, settings: Settings, tmp_path: Path
    ) -> None:
        save_installed_build(settings, STRATUM)
        write_build_marker(tmp_path, STRATUM)

        save_installed_build(settings, InstalledBuild(ServerBuild.VANILLA, BASE))
        write_build_marker(tmp_path, None)

        assert not (settings.vsmanager_dir / BUILD_RECORD).exists()
        assert not (tmp_path / BUILD_MARKER).exists()
        assert read_build_record(settings) is None

    def test_no_record_reads_as_vanilla_at_the_recorded_version(self, settings: Settings) -> None:
        (settings.vsmanager_dir / "current_version").write_text(BASE)

        assert read_installed_build(settings) == InstalledBuild(ServerBuild.VANILLA, BASE)

    def test_a_stratum_record_reads_as_stratum(self, settings: Settings) -> None:
        record(settings, BASE, STRATUM)

        assert read_installed_build(settings) == STRATUM

    @pytest.mark.parametrize(
        "content",
        [
            b"not json",
            b"\xff\xfe",
            b"[]",
            b'{"build": "stratum"}',
            b'{"build": "stratum", "version": ""}',
            b'{"build": "forge", "version": "1"}',
        ],
    )
    def test_a_damaged_record_reads_as_vanilla(self, settings: Settings, content: bytes) -> None:
        (settings.vsmanager_dir / "current_version").write_text(BASE)
        (settings.vsmanager_dir / BUILD_RECORD).write_bytes(content)

        assert read_installed_build(settings) == InstalledBuild(ServerBuild.VANILLA, BASE)

    def test_a_vanilla_record_written_by_hand_reads_as_vanilla(self, settings: Settings) -> None:
        (settings.vsmanager_dir / "current_version").write_text(BASE)
        (settings.vsmanager_dir / BUILD_RECORD).write_text('{"build": "vanilla", "version": "x"}')

        assert read_installed_build(settings) == InstalledBuild(ServerBuild.VANILLA, BASE)


class TestService:
    async def test_not_installed_has_no_build(self, settings: Settings) -> None:
        service = ServerService(settings)
        try:
            assert service.get_installed_build() is None
        finally:
            await close_service(service)

    async def test_the_build_and_the_base_version(self, settings: Settings) -> None:
        make_server(settings.server_dir, BASE, STRATUM)
        record(settings, BASE, STRATUM)
        service = ServerService(settings)
        try:
            assert service.get_installed_build() == STRATUM
            assert service.get_installed_version() == BASE
        finally:
            await close_service(service)

    def test_a_swap_records_the_build(self, settings: Settings) -> None:
        make_server(settings.server_dir, "1.22.6", None)
        record(settings, "1.22.6", None)
        staging = settings.data_dir / ".server-staging-aaaa"
        new = make_server(staging / "server", BASE, STRATUM)

        ServerService(settings)._swap_and_record_version(new, staging / "backup", BASE, STRATUM)

        assert read_installed_build(settings) == STRATUM
        assert ServerService(settings).get_installed_version() == BASE
        assert read_build_marker(settings.server_dir) == STRATUM

    def test_a_vanilla_swap_over_stratum_records_vanilla(self, settings: Settings) -> None:
        make_server(settings.server_dir, BASE, STRATUM)
        record(settings, BASE, STRATUM)
        staging = settings.data_dir / ".server-staging-aaaa"
        new = make_server(staging / "server", "1.22.8", None)

        ServerService(settings)._swap_and_record_version(new, staging / "backup", "1.22.8")

        assert read_installed_build(settings) == InstalledBuild(ServerBuild.VANILLA, "1.22.8")
        assert not (settings.vsmanager_dir / BUILD_RECORD).exists()

    def test_a_failed_build_record_puts_back_the_files_and_the_version(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        make_server(settings.server_dir, "1.22.6", OLD_STRATUM)
        record(settings, "1.22.6", OLD_STRATUM)
        staging = settings.data_dir / ".server-staging-aaaa"
        new = make_server(staging / "server", BASE, STRATUM)
        monkeypatch.setattr("vintagestory_api.services.server.save_installed_build", _disk_full)

        with pytest.raises(OSError) as raised:
            ServerService(settings)._swap_and_record_version(new, staging / "backup", BASE, STRATUM)

        assert type(raised.value) is OSError
        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == "1.22.6"
        assert ServerService(settings).get_installed_version() == "1.22.6"
        # Written last and atomically, the build record was never changed
        assert read_installed_build(settings) == OLD_STRATUM
        assert (new / "VintagestoryLib.dll").read_text() == BASE

    def test_a_failed_swap_of_a_first_install_leaves_no_version(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        shutil.rmtree(settings.server_dir)
        staging = settings.data_dir / ".server-staging-aaaa"
        new = make_server(staging / "server", BASE, STRATUM)

        def fail(s: Settings, build: InstalledBuild | None) -> None:
            raise OSError(28, "No space left on device")

        monkeypatch.setattr("vintagestory_api.services.server.save_installed_build", fail)

        with pytest.raises(OSError):
            ServerService(settings)._swap_and_record_version(new, staging / "backup", BASE, STRATUM)

        assert not (settings.vsmanager_dir / "current_version").exists()
        assert not ServerService(settings).is_installed()

    def test_a_version_that_cannot_be_put_back_says_so_and_is_recovered(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The previous server is back, so this is no ServerNotPutBackError; the version on
        record still names the new one until the next start corrects it from the files."""
        make_server(settings.server_dir, "1.22.6", OLD_STRATUM)
        record(settings, "1.22.6", OLD_STRATUM)
        staging = settings.data_dir / ".server-staging-aaaa"
        new = make_server(staging / "server", BASE, STRATUM)
        monkeypatch.setattr("vintagestory_api.services.server.save_installed_build", _disk_full)
        _refuse_renames_onto_the_version_after(monkeypatch, settings, 1)

        with pytest.raises(InstallRecordsMismatchError):
            ServerService(settings)._swap_and_record_version(new, staging / "backup", BASE, STRATUM)

        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == "1.22.6"
        assert not (staging / "backup").exists()
        assert ServerService(settings).get_installed_version() == BASE

        monkeypatch.undo()
        recover_interrupted_install(settings)

        assert ServerService(settings).get_installed_version() == "1.22.6"
        assert read_installed_build(settings) == OLD_STRATUM
        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == "1.22.6"
        assert leftovers(settings) == []

    def test_a_backup_that_cannot_be_moved_back_is_not_put_back(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        make_server(settings.server_dir, "1.22.6", OLD_STRATUM)
        record(settings, "1.22.6", OLD_STRATUM)
        staging = settings.data_dir / ".server-staging-aaaa"
        new = make_server(staging / "server", BASE, STRATUM)
        monkeypatch.setattr("vintagestory_api.services.server.save_installed_build", _disk_full)
        _refuse_renames(monkeypatch, lambda source, _target: Path(source).name == "backup")

        with pytest.raises(ServerNotPutBackError):
            ServerService(settings)._swap_and_record_version(new, staging / "backup", BASE, STRATUM)

        assert (staging / "backup" / "VintagestoryLib.dll").read_text() == "1.22.6"
        assert (new / "VintagestoryLib.dll").read_text() == BASE

        monkeypatch.undo()
        recover_interrupted_install(settings)

        assert ServerService(settings).get_installed_version() == "1.22.6"
        assert read_installed_build(settings) == OLD_STRATUM
        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == "1.22.6"

    def test_a_new_server_that_cannot_be_moved_out_leaves_the_backup_where_it_is(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        make_server(settings.server_dir, "1.22.6", OLD_STRATUM)
        record(settings, "1.22.6", OLD_STRATUM)
        staging = settings.data_dir / ".server-staging-aaaa"
        new = make_server(staging / "server", BASE, STRATUM)
        monkeypatch.setattr("vintagestory_api.services.server.save_installed_build", _disk_full)
        _refuse_renames(monkeypatch, lambda _source, target: Path(target) == new)

        with pytest.raises(ServerNotPutBackError):
            ServerService(settings)._swap_and_record_version(new, staging / "backup", BASE, STRATUM)

        assert (staging / "backup" / "VintagestoryLib.dll").read_text() == "1.22.6"
        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == BASE

    def test_a_first_install_that_cannot_be_moved_out_is_recorded_at_the_next_start(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        shutil.rmtree(settings.server_dir)
        staging = settings.data_dir / ".server-staging-aaaa"
        new = make_server(staging / "server", BASE, STRATUM)
        monkeypatch.setattr("vintagestory_api.services.server.save_installed_build", _disk_full)
        _refuse_renames(monkeypatch, lambda _source, target: Path(target) == new)

        with pytest.raises(InstallRecordsMismatchError):
            ServerService(settings)._swap_and_record_version(new, staging / "backup", BASE, STRATUM)

        assert read_build_marker(settings.server_dir) == STRATUM
        assert read_build_record(settings) is None

        monkeypatch.undo()
        recover_interrupted_install(settings)

        assert ServerService(settings).get_installed_version() == BASE
        assert read_installed_build(settings) == STRATUM
        assert leftovers(settings) == []

    async def test_an_install_whose_version_cannot_be_put_back_keeps_its_staging(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Through `_put_staged_in_place`, as both install paths reach it: the staging
        directory is kept for the recovery, and the reason says to restart."""
        make_server(settings.server_dir, "1.22.6", OLD_STRATUM)
        record(settings, "1.22.6", OLD_STRATUM)
        staging = settings.data_dir / ".server-staging-aaaa"
        new = make_server(staging / "server", BASE, STRATUM)
        monkeypatch.setattr("vintagestory_api.services.server.save_installed_build", _disk_full)
        _refuse_renames_onto_the_version_after(monkeypatch, settings, 1)
        service = ServerService(settings)
        try:
            with pytest.raises(InstallRecordsMismatchError) as raised:
                await service._put_staged_in_place(staging, new, BASE, STRATUM)
        finally:
            await close_service(service)

        assert "Restart the manager" in install_failure_reason(raised.value)
        assert leftovers(settings) == [staging.name]

    async def test_uninstall_removes_the_build_record(self, settings: Settings) -> None:
        make_server(settings.server_dir, BASE, STRATUM)
        record(settings, BASE, STRATUM)
        service = ServerService(settings)
        try:
            assert await service.uninstall_server()
        finally:
            await close_service(service)

        assert not (settings.vsmanager_dir / BUILD_RECORD).exists()
        assert not (settings.vsmanager_dir / "current_version").exists()


class TestRecovery:
    """A kill at each step of a Stratum install over vanilla, then the recovery at start."""

    @pytest.fixture(autouse=True)
    def vanilla_installed(self, settings: Settings) -> None:
        make_server(settings.server_dir, "1.22.6", None)
        record(settings, "1.22.6", None)
        # The record is older than any staging directory made below
        path = settings.vsmanager_dir / "current_version"
        at = path.stat().st_mtime_ns - 3600 * 10**9
        os.utime(path, ns=(at, at))

    def _staged(self, settings: Settings) -> Path:
        return make_server(settings.data_dir / ".server-staging-aaaa" / "server", BASE, STRATUM)

    def test_killed_before_the_swap(self, settings: Settings) -> None:
        self._staged(settings)

        recover_interrupted_install(settings)

        assert read_installed_build(settings) == InstalledBuild(ServerBuild.VANILLA, "1.22.6")
        assert leftovers(settings) == []

    def test_killed_between_the_renames(self, settings: Settings) -> None:
        self._staged(settings)
        settings.server_dir.rename(settings.data_dir / ".server-staging-aaaa" / "backup")

        recover_interrupted_install(settings)

        assert ServerService(settings).get_installed_version() == "1.22.6"
        assert read_installed_build(settings) == InstalledBuild(ServerBuild.VANILLA, "1.22.6")
        assert leftovers(settings) == []

    def test_killed_before_the_version_was_written(self, settings: Settings) -> None:
        staged = self._staged(settings)
        settings.server_dir.rename(staged.parent / "backup")
        staged.rename(settings.server_dir)

        recover_interrupted_install(settings)

        assert ServerService(settings).get_installed_version() == BASE
        assert read_installed_build(settings) == STRATUM
        assert leftovers(settings) == []

    def test_killed_after_the_version_before_the_build(self, settings: Settings) -> None:
        staged = self._staged(settings)
        settings.server_dir.rename(staged.parent / "backup")
        staged.rename(settings.server_dir)
        (settings.vsmanager_dir / "current_version").write_text(BASE)

        recover_interrupted_install(settings)

        assert read_installed_build(settings) == STRATUM
        assert leftovers(settings) == []

    def test_killed_before_the_build_record_of_a_switch_back_to_vanilla(
        self, settings: Settings
    ) -> None:
        """The record says Stratum, the live files are vanilla: the files win."""
        save_installed_build(settings, STRATUM)
        staging = settings.data_dir / ".server-staging-aaaa"
        make_server(staging / "backup", BASE, STRATUM)

        recover_interrupted_install(settings)

        assert read_installed_build(settings) == InstalledBuild(ServerBuild.VANILLA, "1.22.6")

    def test_a_restored_stratum_backup_brings_its_build_back(self, settings: Settings) -> None:
        """Stratum was being replaced by vanilla; the live directory was lost."""
        shutil.rmtree(settings.server_dir)
        record(settings, BASE, STRATUM)
        staging = settings.data_dir / ".server-staging-aaaa"
        make_server(staging / "backup", BASE, STRATUM)

        recover_interrupted_install(settings)

        assert read_installed_build(settings) == STRATUM
        assert read_build_marker(settings.server_dir) == STRATUM
        assert leftovers(settings) == []

    def test_a_server_from_before_story_33_4_stays_vanilla(self, settings: Settings) -> None:
        """No build marker and no record, as every manager before this story left it."""
        (settings.server_dir / ".vsmanager-version").unlink()
        (settings.data_dir / ".server-staging-aaaa").mkdir()

        recover_interrupted_install(settings)

        assert read_installed_build(settings) == InstalledBuild(ServerBuild.VANILLA, "1.22.6")
        assert not (settings.vsmanager_dir / BUILD_RECORD).exists()

    def test_a_finished_install_leaves_nothing_to_recover(self, settings: Settings) -> None:
        staged = self._staged(settings)
        ServerService(settings)._swap_and_record_version(
            staged, staged.parent / "backup", BASE, STRATUM
        )
        discard_leftovers(settings)

        recover_interrupted_install(settings)

        assert read_installed_build(settings) == STRATUM
        assert leftovers(settings) == []


class TestEveryKillPoint:
    """A Stratum install over vanilla killed at each operation, then the recovery killed at
    each of its own and run again: the version and build on record always match the files."""

    def test_the_build_on_record_is_the_live_servers(self, tmp_path: Path) -> None:
        builds: set[ServerBuild] = set()
        for install_kill in range(100):
            killed = True
            for recovery_kill in range(100):
                data = tmp_path / f"{install_kill}-{recovery_kill}"
                settings = Settings(data_dir=data, api_key_admin="k")
                settings.ensure_data_directories()
                make_server(settings.server_dir, "1.22.6", None)
                record(settings, "1.22.6", None)
                killed = run_killed(lambda s=settings: self._finish_install(s), install_kill)
                settings.server_dir.mkdir(exist_ok=True)
                recovery_killed = run_killed(
                    lambda s=settings: recover_interrupted_install(s), recovery_kill
                )
                settings.server_dir.mkdir(exist_ok=True)
                recover_interrupted_install(settings)

                state = f"install killed at {install_kill}, recovery at {recovery_kill}"
                build = read_installed_build(settings)
                builds.add(build.build)
                live = settings.server_dir
                assert build.build == (
                    ServerBuild.STRATUM
                    if (live / "VintagestoryLib.dll").read_text() == BASE
                    else ServerBuild.VANILLA
                ), state
                assert read_build_marker(live) == read_build_record(settings), state
                assert leftovers(settings) == [], state
                shutil.rmtree(data)
                if not recovery_killed:
                    break
            if not killed:
                break
        else:
            pytest.fail("the install never ran to its end")
        assert builds == {ServerBuild.VANILLA, ServerBuild.STRATUM}

    @staticmethod
    def _finish_install(settings: Settings) -> None:
        """What `install_server` does once the new Stratum server is prepared and verified."""
        staging = settings.data_dir / ".server-staging-aaaa"
        with pytest.MonkeyPatch.context() as patch:
            patch.setattr(os, "rename", _REAL_RENAME)
            patch.setattr(Path, "write_text", _REAL_WRITE_TEXT)
            staging.mkdir()
            new = staging / "server"
            new.mkdir()
            for name in REQUIRED_SERVER_FILES:
                (new / name).write_text(BASE)
        write_build_marker(new, STRATUM)
        write_version_marker(new, BASE)
        ServerService(settings)._swap_and_record_version(new, staging / "backup", BASE, STRATUM)
        discard_leftovers(settings)


_REAL_RENAME = os.rename
_REAL_WRITE_TEXT = Path.write_text


def _disk_full(_settings: Settings, _build: InstalledBuild | None) -> None:
    raise OSError(28, "No space left on device")


type _PathArg = str | os.PathLike[str]


def _refuse_renames(
    monkeypatch: pytest.MonkeyPatch, refused: Callable[[_PathArg, _PathArg], bool]
) -> None:
    real_rename = os.rename

    def rename(source: _PathArg, target: _PathArg) -> None:
        if refused(source, target):
            raise OSError(5, "Input/output error")
        real_rename(source, target)

    monkeypatch.setattr(os, "rename", rename)


def _refuse_renames_onto_the_version_after(
    monkeypatch: pytest.MonkeyPatch, settings: Settings, allowed: int
) -> None:
    """Let the first `allowed` writes of `current_version` through, then refuse them."""
    version_file = settings.vsmanager_dir / "current_version"
    seen: list[_PathArg] = []

    def refused(_source: _PathArg, target: _PathArg) -> bool:
        if Path(target) != version_file:
            return False
        seen.append(target)
        return len(seen) > allowed

    _refuse_renames(monkeypatch, refused)
