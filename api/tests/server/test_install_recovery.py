"""Recovery of an interrupted server installation at the start of the API (VSS-rx8q).

Each test builds the files a kill leaves, runs the recovery and checks the installed server,
its version and what is left over. A server's files hold its real version, so a wrong version
on record shows.
"""

import os
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from conftest import (  # type: ignore[import-not-found]
    PrepareModFilesRecorder,
    ReapplyAtApiStartRecorder,
    RecoverInterruptedInstallRecorder,
)
from fastapi.testclient import TestClient
from structlog.testing import capture_logs

from vintagestory_api import main as main_module
from vintagestory_api.config import Settings
from vintagestory_api.services.install_recovery import (
    REQUIRED_SERVER_FILES,
    VERSION_MARKER,
    discard_failed_staging,
    discard_leftovers,
    recover_interrupted_install,
    write_version_marker,
)
from vintagestory_api.services.server import ServerService
from vintagestory_api.services.worlds import active_world

OLD = "1.22.6"
NEW = "1.22.7"

HOUR_NS = 3600 * 10**9


def make_server(directory: Path, version: str, *, marked: bool) -> Path:
    """A complete server. Managers up to 0.3.0-rc.1 wrote no marker."""
    directory.mkdir(parents=True, exist_ok=True)
    for name in REQUIRED_SERVER_FILES:
        (directory / name).write_text(version)
    (directory / "assets").mkdir()
    (directory / "assets" / "game.json").write_text(version)
    if marked:
        write_version_marker(directory, version)
    return directory


def record_version(settings: Settings, version: str, *, hours_ago: float = 10) -> None:
    path = settings.vsmanager_dir / "current_version"
    path.write_text(version)
    set_age(path, hours_ago)


def set_age(path: Path, hours_ago: float) -> None:
    """Set when a file or directory last changed, so no test depends on the clock's steps."""
    at = path.parent.stat().st_mtime_ns - int(hours_ago * HOUR_NS)
    os.utime(path, ns=(at, at))


def staging(settings: Settings, name: str = "aaaa") -> Path:
    path = settings.data_dir / f".server-staging-{name}"
    path.mkdir()
    return path


def leftovers(settings: Settings) -> list[str]:
    return sorted(p.name for p in settings.data_dir.iterdir() if p.name.startswith("."))


def assert_installed(settings: Settings, version: str) -> None:
    """The version is on record, and it is the version of the files."""
    service = ServerService(settings)
    assert service.is_installed()
    assert service.get_installed_version() == version
    for name in [*REQUIRED_SERVER_FILES, "assets/game.json"]:
        assert (settings.server_dir / name).read_text() == version


def assert_not_installed(settings: Settings) -> None:
    assert not ServerService(settings).is_installed()


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    """The data directory after `ensure_data_directories`, with a world to leave alone."""
    settings = Settings(data_dir=tmp_path / "data", api_key_admin="test-admin-key")
    settings.ensure_data_directories()
    (active_world(settings).data_dir / "Saves").mkdir()
    (active_world(settings).data_dir / "Saves" / "default.vcdbs").write_text("world")
    return settings


@pytest.fixture(autouse=True)
def serverdata_is_untouched(settings: Settings) -> Any:
    yield
    assert (active_world(settings).data_dir / "Saves" / "default.vcdbs").read_text() == "world"


class TestNothingInterrupted:
    @pytest.mark.parametrize("marked", [True, False])
    def test_an_installed_server_is_left_alone(self, settings: Settings, marked: bool) -> None:
        make_server(settings.server_dir, OLD, marked=marked)
        record_version(settings, OLD)

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)

    def test_a_marker_changes_no_version_without_leftovers(self, settings: Settings) -> None:
        make_server(settings.server_dir, OLD, marked=True)
        record_version(settings, NEW)

        recover_interrupted_install(settings)

        assert ServerService(settings).get_installed_version() == NEW

    def test_a_missing_data_directory_is_no_error(self, tmp_path: Path) -> None:
        recover_interrupted_install(Settings(data_dir=tmp_path / "no", api_key_admin="k"))


@pytest.mark.parametrize("marked", [True, False], ids=["marked", "from-rc.1"])
class TestKilledDuringAnUpdate:
    """`marked`: whether the installed server came from a manager that writes markers."""

    @pytest.fixture(autouse=True)
    def installed(self, settings: Settings, marked: bool) -> None:
        make_server(settings.server_dir, OLD, marked=marked)
        record_version(settings, OLD)

    def test_during_the_download(self, settings: Settings) -> None:
        (staging(settings) / "vs_server_linux-x64_1.22.7.tar.gz").write_bytes(b"part")

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    def test_during_the_extraction(self, settings: Settings) -> None:
        """Both required files are there, but the rest may not be: no marker, not used."""
        make_server(staging(settings) / "server", NEW, marked=False)

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    def test_before_the_swap(self, settings: Settings) -> None:
        make_server(staging(settings) / "server", NEW, marked=True)

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    @pytest.mark.parametrize("new_marked", [True, False])
    @pytest.mark.parametrize("empty_server_dir", [True, False])
    def test_between_the_renames(
        self, settings: Settings, new_marked: bool, empty_server_dir: bool
    ) -> None:
        """Case 1. A start creates an empty `server` before the recovery runs."""
        path = staging(settings)
        make_server(path / "server", NEW, marked=new_marked)
        settings.server_dir.rename(path / "backup")
        if empty_server_dir:
            settings.server_dir.mkdir()

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    def test_between_the_renames_with_an_incomplete_server_in_the_way(
        self, settings: Settings
    ) -> None:
        path = staging(settings)
        make_server(path / "server", NEW, marked=True)
        settings.server_dir.rename(path / "backup")
        settings.server_dir.mkdir()
        (settings.server_dir / "VintagestoryLib.dll").write_text("half")

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    def test_before_the_version_was_written(self, settings: Settings) -> None:
        path = staging(settings)
        make_server(path / "server", NEW, marked=True)
        settings.server_dir.rename(path / "backup")
        (path / "server").rename(settings.server_dir)

        recover_interrupted_install(settings)

        assert_installed(settings, NEW)
        assert leftovers(settings) == []

    def test_before_the_version_was_written_by_rc_1(self, settings: Settings) -> None:
        """The new files say no version; the record is older than the swap, so it is the
        backup's."""
        path = staging(settings)
        make_server(path / "server", NEW, marked=False)
        settings.server_dir.rename(path / "backup")
        (path / "server").rename(settings.server_dir)

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    @pytest.mark.parametrize("new_marked", [True, False])
    def test_during_the_final_cleanup(self, settings: Settings, new_marked: bool) -> None:
        path = staging(settings)
        make_server(path / "server", NEW, marked=new_marked)
        settings.server_dir.rename(path / "backup")
        (path / "server").rename(settings.server_dir)
        set_age(path, 1)
        record_version(settings, NEW, hours_ago=0)
        (path / "backup" / "VintagestoryLib.dll").unlink()

        recover_interrupted_install(settings)

        assert_installed(settings, NEW)
        assert leftovers(settings) == []

    def test_while_deleting_a_discarded_directory(self, settings: Settings) -> None:
        make_server(settings.data_dir / ".server-discard-aaaa" / "backup", "1.22.0", marked=True)

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []


class TestKilledDuringAFirstInstall:
    def test_during_the_download(self, settings: Settings) -> None:
        """Nothing is installed, so nothing is deleted; the next install does that."""
        (staging(settings) / "vs_server_linux-x64_1.22.7.tar.gz").write_bytes(b"part")

        recover_interrupted_install(settings)

        assert_not_installed(settings)
        assert leftovers(settings) == [".server-staging-aaaa"]

    def test_during_the_extraction(self, settings: Settings) -> None:
        """The files may be incomplete: not used, whatever is there."""
        make_server(staging(settings) / "server", NEW, marked=False)

        with capture_logs() as logs:
            recover_interrupted_install(settings)

        assert_not_installed(settings)
        assert ServerService(settings).get_installed_version() is None
        assert leftovers(settings) == [".server-staging-aaaa"]
        [entry] = [e for e in logs if e["event"] == "install_recovery_incomplete"]
        assert entry["reason"]

    @pytest.mark.parametrize("empty_backup", [True, False])
    def test_before_the_new_server_was_in_place(
        self, settings: Settings, empty_backup: bool
    ) -> None:
        path = staging(settings)
        make_server(path / "server", NEW, marked=True)
        if empty_backup:
            settings.server_dir.rename(path / "backup")

        recover_interrupted_install(settings)

        assert_installed(settings, NEW)
        assert leftovers(settings) == []

    def test_before_the_version_was_written(self, settings: Settings) -> None:
        path = staging(settings)
        settings.server_dir.rename(path / "backup")
        make_server(settings.server_dir, NEW, marked=True)

        recover_interrupted_install(settings)

        assert_installed(settings, NEW)
        assert leftovers(settings) == []

    def test_before_the_version_was_written_by_rc_1(self, settings: Settings) -> None:
        """No file says which version this is: it stays, and no version is made up."""
        path = staging(settings)
        settings.server_dir.rename(path / "backup")
        make_server(settings.server_dir, NEW, marked=False)

        recover_interrupted_install(settings)

        service = ServerService(settings)
        assert service.is_installed()
        assert service.get_installed_version() is None
        assert leftovers(settings) == [".server-staging-aaaa"]


class TestTwoInterruptedInstalls:
    def test_two_downloads(self, settings: Settings) -> None:
        make_server(settings.server_dir, OLD, marked=False)
        record_version(settings, OLD)
        for name in ("aaaa", "bbbb"):
            (staging(settings, name) / "part.tar.gz").write_bytes(b"part")

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    def test_a_download_after_a_kill_between_the_renames(self, settings: Settings) -> None:
        record_version(settings, OLD)
        first = staging(settings, "aaaa")
        make_server(first / "backup", OLD, marked=False)
        make_server(first / "server", NEW, marked=False)
        (staging(settings, "bbbb") / "part.tar.gz").write_bytes(b"part")

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    def test_a_lost_server_then_an_update_killed_between_the_renames(
        self, settings: Settings
    ) -> None:
        """Two servers without a marker: the record was written after the first was moved
        away, so it is the second one's."""
        first, second = staging(settings, "aaaa"), staging(settings, "bbbb")
        make_server(first / "backup", "1.22.0", marked=False)
        make_server(first / "server", "1.22.1", marked=False)
        make_server(second / "backup", OLD, marked=False)
        make_server(second / "server", NEW, marked=False)
        set_age(first, 20)
        record_version(settings, OLD, hours_ago=10)
        set_age(second, 5)

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    def test_two_swaps_without_a_version_written(self, settings: Settings) -> None:
        """The record describes the server that was moved away first."""
        first, second = staging(settings, "aaaa"), staging(settings, "bbbb")
        make_server(first / "backup", OLD, marked=False)
        make_server(second / "backup", "1.22.1", marked=False)
        make_server(settings.server_dir, NEW, marked=False)
        record_version(settings, OLD, hours_ago=20)
        set_age(first, 10)
        set_age(second, 5)

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    def test_a_record_newer_than_the_only_backup_is_not_its_version(
        self, settings: Settings
    ) -> None:
        """The server the record describes is gone. The backup is another, unknown version:
        it stays, and is not given a wrong one."""
        path = staging(settings)
        make_server(path / "backup", "1.22.0", marked=False)
        set_age(path, 20)
        record_version(settings, OLD, hours_ago=10)

        recover_interrupted_install(settings)

        assert_not_installed(settings)
        assert (path / "backup" / "VintagestoryLib.dll").read_text() == "1.22.0"


class Killed(BaseException):
    """Stands in for SIGKILL: not an Exception, so no handler of the code under test runs."""


class KillAt:
    """Raises Killed in place of the n-th operation that changes the disk, counted from 0."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, at: int | None) -> None:
        self.count = 0
        self._at = at
        for owner, name in [(os, "rename"), (os, "unlink"), (os, "rmdir")]:
            monkeypatch.setattr(owner, name, self._counted(getattr(owner, name)))
        write_text = Path.write_text

        def write(path: Path, text: str) -> int:
            # A kill during a write leaves an empty file
            self._step(lambda: write_text(path, ""))
            return write_text(path, text)

        monkeypatch.setattr(Path, "write_text", write)

    def _step(self, on_kill: Callable[[], object] = lambda: None) -> None:
        if self.count == self._at:
            on_kill()
            raise Killed
        self.count += 1

    def _counted(self, operation: Callable[..., Any]) -> Callable[..., Any]:
        def run(*args: Any, **kwargs: Any) -> Any:
            self._step()
            return operation(*args, **kwargs)

        return run


def run_killed(action: Callable[[], object], at: int) -> bool:
    """Run `action` and kill it at operation `at`. False when it ended before that."""
    with pytest.MonkeyPatch.context() as patch:
        KillAt(patch, at)
        try:
            action()
        except Killed:
            return True
        return False


class TestEveryKillPoint:
    """Kill the last part of an install at each operation, then the recovery at each of its
    own, and run it again."""

    @pytest.mark.parametrize("before", ["marked", "from-rc.1", "nothing"])
    def test_a_working_server_with_its_own_version_is_in_place(
        self, tmp_path: Path, before: str
    ) -> None:
        states = 0
        versions: set[str | None] = set()
        for install_kill in range(100):
            killed = True
            for recovery_kill in range(100):
                data = tmp_path / f"{install_kill}-{recovery_kill}"
                settings = Settings(data_dir=data, api_key_admin="k")
                for path in (settings.server_dir, settings.vsmanager_dir):
                    path.mkdir(parents=True)
                if before != "nothing":
                    make_server(settings.server_dir, OLD, marked=before == "marked")
                    record_version(settings, OLD)
                killed = run_killed(lambda s=settings: self._finish_install(s), install_kill)
                # As `ensure_data_directories` at each start
                settings.server_dir.mkdir(exist_ok=True)
                recovery_killed = run_killed(
                    lambda s=settings: recover_interrupted_install(s), recovery_kill
                )
                settings.server_dir.mkdir(exist_ok=True)
                recover_interrupted_install(settings)
                states += 1

                state = f"install killed at {install_kill}, recovery at {recovery_kill}"
                service = ServerService(settings)
                version = service.get_installed_version()
                versions.add(version)
                if before == "nothing" and install_kill < 2:
                    # The marker was not there yet, so nothing says the files are complete
                    assert not service.is_installed(), state
                    assert version is None, state
                    assert leftovers(settings) == [".server-staging-aaaa"], state
                else:
                    assert version in (OLD, NEW), state
                    assert_installed(settings, version)
                    assert leftovers(settings) == [], state
                shutil.rmtree(data)
                if not recovery_killed:
                    break
            if not killed:
                break
        else:
            pytest.fail("the install never ran to its end")
        assert versions == ({None, NEW} if before == "nothing" else {OLD, NEW})
        assert states > 20

    def test_two_swaps_by_rc_1_and_a_recovery_killed_anywhere(self, tmp_path: Path) -> None:
        """Once the first backup is back, the second must not be taken for the version on
        record: the recovery marks what it puts in place."""
        for kill in range(100):
            settings = Settings(data_dir=tmp_path / str(kill), api_key_admin="k")
            settings.ensure_data_directories()
            first, second = staging(settings, "aaaa"), staging(settings, "bbbb")
            make_server(first / "backup", OLD, marked=False)
            make_server(second / "backup", "1.22.1", marked=False)
            make_server(settings.server_dir, NEW, marked=False)
            record_version(settings, OLD, hours_ago=20)
            set_age(first, 10)
            set_age(second, 5)

            killed = run_killed(lambda s=settings: recover_interrupted_install(s), kill)
            settings.server_dir.mkdir(exist_ok=True)
            recover_interrupted_install(settings)

            assert_installed(settings, OLD)
            assert leftovers(settings) == []
            if not killed:
                assert kill > 5
                return
        pytest.fail("the recovery never ran to its end")

    def test_a_first_install_that_failed_and_was_killed_while_cleaning_up(
        self, tmp_path: Path
    ) -> None:
        """A half deleted server may still have its marker and required files. It must not be
        put in place."""
        for kill in range(100):
            settings = Settings(data_dir=tmp_path / str(kill), api_key_admin="k")
            settings.ensure_data_directories()
            path = staging(settings)
            make_server(path / "server", NEW, marked=True)

            killed = run_killed(lambda p=path: discard_failed_staging(p), kill)
            recover_interrupted_install(settings)

            assert leftovers(settings) == []
            if kill == 0:
                assert_installed(settings, NEW)
            else:
                assert_not_installed(settings)
            if not killed:
                assert kill > 3
                return
        pytest.fail("the cleanup never ran to its end")

    @staticmethod
    def _finish_install(settings: Settings) -> None:
        """What `install_server` does once the new server is unpacked and verified."""
        path = staging(settings)
        with pytest.MonkeyPatch.context() as patch:
            # Building the new server is not part of what is killed
            patch.setattr(os, "rename", _REAL_RENAME)
            patch.setattr(Path, "write_text", _REAL_WRITE_TEXT)
            new = make_server(path / "server", NEW, marked=False)
        write_version_marker(new, NEW)
        ServerService(settings)._swap_and_record_version(new, path / "backup", NEW)
        discard_leftovers(settings)


_REAL_RENAME = os.rename
_REAL_WRITE_TEXT = Path.write_text


class TestRecoveryThatCannotFinish:
    def _between_the_renames(self, settings: Settings) -> Path:
        record_version(settings, OLD)
        path = staging(settings)
        make_server(path / "backup", OLD, marked=False)
        make_server(path / "server", NEW, marked=True)
        return path

    def test_it_logs_why_keeps_the_files_and_works_the_next_time(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        path = self._between_the_renames(settings)

        def refuse(*_args: object, **_kwargs: object) -> None:
            raise PermissionError(13, "Permission denied")

        with monkeypatch.context() as patch, capture_logs() as logs:
            patch.setattr(os, "rename", refuse)
            recover_interrupted_install(settings)

        [entry] = [e for e in logs if e["event"] == "install_recovery_failed"]
        assert entry["log_level"] == "error"
        assert "Permission denied" in entry["error"]
        assert (path / "backup" / "VintagestoryLib.dll").read_text() == OLD
        assert (path / "server" / "VintagestoryLib.dll").read_text() == NEW

        recover_interrupted_install(settings)
        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    def test_what_was_in_the_way_is_put_back(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        path = self._between_the_renames(settings)
        (settings.server_dir / "VintagestoryLib.dll").write_text("half")
        rename = os.rename

        def refuse_backup(source: Path, target: Path) -> None:
            if Path(source).name == "backup":
                raise OSError(5, "Input/output error")
            rename(source, target)

        monkeypatch.setattr(os, "rename", refuse_backup)
        recover_interrupted_install(settings)

        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == "half"
        assert (path / "backup" / "VintagestoryLib.dll").read_text() == OLD

    def test_a_link_to_a_directory_elsewhere_is_not_followed(
        self, settings: Settings, tmp_path: Path
    ) -> None:
        make_server(settings.server_dir, OLD, marked=True)
        record_version(settings, OLD)
        elsewhere = make_server(tmp_path / "elsewhere", NEW, marked=True)
        (settings.data_dir / ".server-staging-link").symlink_to(elsewhere)
        (settings.data_dir / ".server-discard-link").symlink_to(elsewhere)

        recover_interrupted_install(settings)

        assert (elsewhere / VERSION_MARKER).exists()


class TestDamagedVersionFile:
    """A version file that is not text means an unknown version (PR #287 review)."""

    def damage(self, settings: Settings) -> None:
        (settings.vsmanager_dir / "current_version").write_bytes(b"\xff\xfe\x00")

    def test_the_marker_of_a_lost_server_still_brings_it_back(self, settings: Settings) -> None:
        self.damage(settings)
        make_server(staging(settings) / "backup", OLD, marked=True)

        recover_interrupted_install(settings)

        assert_installed(settings, OLD)
        assert leftovers(settings) == []

    def test_a_lost_server_of_unknown_version_is_kept(self, settings: Settings) -> None:
        self.damage(settings)
        backup = make_server(staging(settings) / "backup", OLD, marked=False)

        recover_interrupted_install(settings)

        assert (backup / "VintagestoryLib.dll").read_text() == OLD
        assert ServerService(settings).get_installed_version() is None


class TestAtApiStart:
    """The step in the lifespan."""

    def test_it_runs_first(
        self,
        settings: Settings,
        recover_interrupted_install_recorder: RecoverInterruptedInstallRecorder,
        prepare_mod_files_recorder: PrepareModFilesRecorder,
        reapply_at_api_start_recorder: ReapplyAtApiStartRecorder,
    ) -> None:
        calls: list[str] = []
        recover_interrupted_install_recorder.calls = calls
        prepare_mod_files_recorder.calls = calls
        reapply_at_api_start_recorder.calls = calls

        with TestClient(main_module.create_app(settings)):
            pass

        assert calls == [
            "recover_interrupted_install",
            "prepare_mod_files",
            "reapply_pending_config_edits_at_api_start",
        ]
        assert recover_interrupted_install_recorder.settings == [settings]

    def test_the_api_starts_when_it_fails(
        self,
        settings: Settings,
        recover_interrupted_install_recorder: RecoverInterruptedInstallRecorder,
    ) -> None:
        recover_interrupted_install_recorder.error = UnicodeDecodeError("utf-8", b"", 0, 1, "bad")

        with TestClient(main_module.create_app(settings)) as client:
            assert client.get("/healthz").status_code == 200

    def test_the_lost_server_is_back_once_the_api_has_started(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(main_module, "recover_interrupted_install", recover_interrupted_install)
        settings.server_dir.rmdir()
        record_version(settings, OLD)
        make_server(staging(settings) / "backup", OLD, marked=False)

        with TestClient(main_module.create_app(settings)):
            assert_installed(settings, OLD)
        assert leftovers(settings) == []
