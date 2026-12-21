"""Opening a path under a trusted folder one segment at a time (Story 34.2 review).

`services/safe_open.py`: each segment is opened relative to the folder before it with
`O_NOFOLLOW`, so a folder swapped for a symlink between a check and an open cannot send
a read or a write outside the root; a FIFO is refused without waiting; every descriptor
is closed.
"""

from __future__ import annotations

import errno
import os
import signal
import stat
import time
from collections.abc import Callable, Generator
from contextlib import contextmanager
from pathlib import Path
from types import FrameType
from typing import Any

import pytest

import vintagestory_api.services.safe_open as safe_open_module
from vintagestory_api.services.safe_open import (
    IS_A_FOLDER,
    IS_NOT_A_FOLDER,
    IS_NOT_A_REGULAR_FILE,
    IS_SYMLINK,
    SafeOpenError,
    open_file_at,
    open_file_under,
    open_folder_at,
    open_folder_under,
)


@contextmanager
def within_seconds(seconds: float) -> Generator[None]:
    """Fail instead of hanging when the block blocks (a FIFO opened without O_NONBLOCK).

    The timer and handler in place before (pytest-timeout's, which also uses SIGALRM and
    `ITIMER_REAL`) are put back afterwards, the timer with the time it had left, so the
    rest of the test is still timed."""

    def expired(signum: int, frame: FrameType | None) -> None:
        raise TimeoutError("blocked")

    previous = signal.signal(signal.SIGALRM, expired)
    started = time.monotonic()
    previous_delay, previous_interval = signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)
        if previous_delay > 0:
            # Already past it: fire at once, as it would have
            left = max(previous_delay - (time.monotonic() - started), 1e-6)
            signal.setitimer(signal.ITIMER_REAL, left, previous_interval)


def open_fds() -> int:
    """How many descriptors this process has open."""
    return len(os.listdir("/dev/fd"))


def fail_open_of(
    monkeypatch: pytest.MonkeyPatch, name: str, error: OSError | Callable[[], None]
) -> None:
    """Make `os.open` of the entry `name` (relative to a folder) fail with `error`, or run
    `error()` first and then open it."""
    real_open = os.open

    def fake_open(path: Any, flags: int, mode: int = 0o777, *, dir_fd: int | None = None) -> int:
        if path == name and dir_fd is not None:
            if isinstance(error, OSError):
                raise error
            error()
        return real_open(path, flags, mode, dir_fd=dir_fd)

    monkeypatch.setattr(safe_open_module.os, "open", fake_open)


@pytest.fixture
def root(tmp_path: Path) -> Path:
    """A world folder with `ModConfig/sub/c.json`."""
    folder = tmp_path / "world"
    (folder / "ModConfig" / "sub").mkdir(parents=True)
    (folder / "ModConfig" / "sub" / "c.json").write_text('{"c": 1}')
    return folder


def read_under(root: Path, *segments: str) -> bytes | None:
    with open_file_under(root, segments) as opened:
        if opened is None:
            return None
        with os.fdopen(opened.fd, "rb", closefd=False) as handle:
            return handle.read()


def refusal(root: Path, *segments: str, flags: int = os.O_RDONLY) -> SafeOpenError:
    with pytest.raises(SafeOpenError) as caught, open_file_under(root, segments, flags):
        pass
    return caught.value


class TestReading:
    def test_reads_a_file_through_its_folders(self, root: Path) -> None:
        with open_file_under(root, ["ModConfig", "sub", "c.json"]) as opened:
            assert opened is not None
            assert stat.S_ISREG(opened.info.st_mode)
            assert opened.info.st_size == 8
            assert os.read(opened.fd, 100) == b'{"c": 1}'

    def test_every_descriptor_is_closed(self, root: Path) -> None:
        before = open_fds()
        with open_file_under(root, ["ModConfig", "sub", "c.json"]) as opened:
            assert opened is not None
            assert open_fds() == before + 4  # world, ModConfig, sub, c.json
            fd = opened.fd
        assert open_fds() == before
        with pytest.raises(OSError) as caught:
            os.fstat(fd)
        assert caught.value.errno == errno.EBADF

    @pytest.mark.parametrize(
        "segments",
        [
            ("ModConfig", "sub", "missing.json"),
            ("ModConfig", "nofolder", "c.json"),
            ("Nothing", "sub", "c.json"),
        ],
    )
    def test_a_missing_file_or_folder_is_none(self, root: Path, segments: tuple[str, ...]) -> None:
        before = open_fds()

        assert read_under(root, *segments) is None
        assert open_fds() == before

    def test_a_missing_root_is_none(self, tmp_path: Path) -> None:
        assert read_under(tmp_path / "absent", "ModConfig", "a.json") is None

    def test_the_root_itself_may_be_a_symlink(self, root: Path, tmp_path: Path) -> None:
        link = tmp_path / "link"
        link.symlink_to(root, target_is_directory=True)

        assert read_under(link, "ModConfig", "sub", "c.json") == b'{"c": 1}'


class TestRefusals:
    def test_a_symlinked_file(self, root: Path, tmp_path: Path) -> None:
        (tmp_path / "secret.json").write_text("secret")
        (root / "ModConfig" / "a.json").symlink_to(tmp_path / "secret.json")

        error = refusal(root, "ModConfig", "a.json")

        assert (str(error), error.error) == ("ModConfig/a.json is a symlink", None)

    def test_a_dangling_symlink(self, root: Path, tmp_path: Path) -> None:
        (root / "ModConfig" / "a.json").symlink_to(tmp_path / "missing.json")

        assert refusal(root, "ModConfig", "a.json").reason == IS_SYMLINK

    def test_a_symlinked_folder(self, root: Path, tmp_path: Path) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "c.json").write_text("secret")
        (root / "ModConfig" / "other").symlink_to(outside, target_is_directory=True)

        assert str(refusal(root, "ModConfig", "other", "c.json")) == "ModConfig/other is a symlink"

    def test_a_symlinked_first_segment(self, tmp_path: Path) -> None:
        world = tmp_path / "world"
        world.mkdir()
        (tmp_path / "real").mkdir()
        (world / "ModConfig").symlink_to(tmp_path / "real", target_is_directory=True)

        assert str(refusal(world, "ModConfig", "a.json")) == "ModConfig is a symlink"

    def test_a_file_in_a_folders_place(self, root: Path) -> None:
        (root / "ModConfig" / "flat").write_text("{}")

        error = refusal(root, "ModConfig", "flat", "c.json")

        assert (error.path, error.reason) == ("ModConfig/flat", IS_NOT_A_FOLDER)

    def test_a_folder_in_the_files_place(self, root: Path) -> None:
        assert str(refusal(root, "ModConfig", "sub")) == "ModConfig/sub is a folder"
        assert refusal(root, "ModConfig", "sub", flags=os.O_WRONLY).reason == IS_A_FOLDER

    def test_a_fifo_is_refused_without_being_opened(
        self, root: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # Story 34.1 never opened a FIFO or a device: opening one can have effects
        os.mkfifo(root / "ModConfig" / "pipe.json")
        real_open = os.open
        opened: list[Any] = []

        def recording_open(path: Any, flags: int, *args: Any, **kwargs: Any) -> int:
            opened.append(path)
            return real_open(path, flags, *args, **kwargs)

        monkeypatch.setattr(safe_open_module.os, "open", recording_open)

        with within_seconds(5):
            assert refusal(root, "ModConfig", "pipe.json").reason == IS_NOT_A_REGULAR_FILE
            error = refusal(root, "ModConfig", "pipe.json", flags=os.O_WRONLY)
        assert error.reason == IS_NOT_A_REGULAR_FILE
        assert "pipe.json" not in opened

    def hide_from_the_check(self, monkeypatch: pytest.MonkeyPatch, name: str) -> None:
        """The entry `name` appears only after the first check (`lstat`), as if made in
        between: what the open finds is then judged by the open and `fstat` alone."""
        real_stat = os.stat

        def late_stat(path: Any, *args: Any, **kwargs: Any) -> os.stat_result:
            if path == name and kwargs.get("dir_fd") is not None:
                raise FileNotFoundError(errno.ENOENT, "No such file or directory")
            return real_stat(path, *args, **kwargs)

        monkeypatch.setattr(safe_open_module.os, "stat", late_stat)

    def test_a_fifo_put_there_after_the_check_is_refused_without_waiting(
        self, root: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        os.mkfifo(root / "ModConfig" / "pipe.json")
        self.hide_from_the_check(monkeypatch, "pipe.json")

        with within_seconds(5):
            # Opened with O_NONBLOCK, then refused by fstat
            assert refusal(root, "ModConfig", "pipe.json").reason == IS_NOT_A_REGULAR_FILE
            # For writing with no reader: ENXIO
            error = refusal(root, "ModConfig", "pipe.json", flags=os.O_WRONLY)
        assert error.reason == IS_NOT_A_REGULAR_FILE

    def test_a_folder_put_there_after_the_check_is_refused(
        self, root: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        self.hide_from_the_check(monkeypatch, "sub")

        # Read: refused by fstat; written: the OS refuses it (EISDIR)
        assert refusal(root, "ModConfig", "sub").reason == IS_A_FOLDER
        assert refusal(root, "ModConfig", "sub", flags=os.O_WRONLY).reason == IS_A_FOLDER

    def test_a_symlink_put_there_after_the_check_is_not_followed(
        self, root: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        (tmp_path / "secret.json").write_text("secret")
        (root / "ModConfig" / "a.json").symlink_to(tmp_path / "secret.json")
        self.hide_from_the_check(monkeypatch, "a.json")

        assert refusal(root, "ModConfig", "a.json").reason == IS_SYMLINK

    def test_a_folder_swapped_for_a_symlink_during_the_walk_is_refused(
        self, root: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "c.json").write_text("secret")

        def swap() -> None:
            # After ModConfig was opened, before sub is: a path check made earlier
            # would have passed
            (root / "ModConfig" / "sub").rename(tmp_path / "moved")
            (root / "ModConfig" / "sub").symlink_to(outside, target_is_directory=True)

        fail_open_of(monkeypatch, "sub", swap)
        before = open_fds()

        error = refusal(root, "ModConfig", "sub", "c.json")

        assert str(error) == "ModConfig/sub is a symlink"
        assert open_fds() == before

    def test_a_folder_swapped_after_it_was_opened_changes_nothing(
        self, root: Path, tmp_path: Path
    ) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "c.json").write_text("secret")

        with open_folder_under(root, ["ModConfig", "sub"]) as folder_fd:
            assert folder_fd is not None
            (root / "ModConfig" / "sub").rename(tmp_path / "moved")
            (root / "ModConfig" / "sub").symlink_to(outside, target_is_directory=True)
            fd = os.open("c.json", os.O_RDONLY, dir_fd=folder_fd)
            try:
                assert os.read(fd, 100) == b'{"c": 1}'
            finally:
                os.close(fd)

    def test_an_unreadable_folder_names_the_os_error(
        self, root: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # As `chmod 000` would, also when the tests run as root
        fail_open_of(monkeypatch, "sub", PermissionError(errno.EACCES, "Permission denied"))
        before = open_fds()

        error = refusal(root, "ModConfig", "sub", "c.json")

        assert str(error) == "ModConfig/sub could not be opened: Permission denied"
        assert isinstance(error.error, PermissionError)
        assert open_fds() == before

    def test_a_failed_fstat_closes_the_file(
        self, root: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        real_fstat = os.fstat
        target = (root / "ModConfig" / "sub" / "c.json").stat().st_ino

        def broken(fd: int) -> os.stat_result:
            # Only for the file: pytest's own capture calls fstat too
            info = real_fstat(fd)
            if info.st_ino == target:
                raise OSError(errno.EIO, "Input/output error")
            return info

        monkeypatch.setattr(safe_open_module.os, "fstat", broken)
        before = open_fds()

        error = refusal(root, "ModConfig", "sub", "c.json")

        assert str(error) == "ModConfig/sub/c.json could not be opened: Input/output error"
        assert open_fds() == before

    def test_an_unreadable_root(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        real_open = os.open
        world = tmp_path / "world"
        world.mkdir()

        def fake_open(
            path: Any, flags: int, mode: int = 0o777, *, dir_fd: int | None = None
        ) -> int:
            if path == world:
                raise PermissionError(errno.EACCES, "Permission denied")
            return real_open(path, flags, mode, dir_fd=dir_fd)

        monkeypatch.setattr(safe_open_module.os, "open", fake_open)

        assert str(refusal(world, "ModConfig", "a.json")) == (
            "world could not be opened: Permission denied"
        )

    @pytest.mark.parametrize("segment", ["", ".", "..", "a/b", "a\0b"])
    def test_a_segment_must_be_one_name(self, root: Path, segment: str) -> None:
        with pytest.raises(ValueError), open_file_under(root, ["ModConfig", segment]):
            pass

    def test_a_file_needs_a_name(self, root: Path) -> None:
        with pytest.raises(ValueError), open_file_under(root, []):
            pass


class TestFromAnOpenFolder:
    """`open_folder_at` and `open_file_at`: below a folder the caller holds open."""

    def test_reads_a_file_below_an_open_folder(self, root: Path) -> None:
        with open_folder_under(root, ["ModConfig"]) as mod_config_fd:
            assert mod_config_fd is not None
            with open_file_at(mod_config_fd, ["sub", "c.json"]) as opened:
                assert opened is not None
                assert os.read(opened.fd, 100) == b'{"c": 1}'

    def test_the_callers_folder_is_never_closed(self, root: Path) -> None:
        folder_fd = os.open(root / "ModConfig", os.O_RDONLY | os.O_DIRECTORY)
        try:
            before = open_fds()
            with open_folder_at(folder_fd, []) as same:
                assert same == folder_fd
            with open_folder_at(folder_fd, ["sub"]) as sub_fd:
                assert sub_fd is not None
                assert open_fds() == before + 1
            with open_file_at(folder_fd, ["sub", "c.json"]) as opened:
                assert opened is not None
            with open_file_at(folder_fd, ["sub", "missing.json"]) as opened:
                assert opened is None
            assert open_fds() == before
            os.fstat(folder_fd)
        finally:
            os.close(folder_fd)

    def test_paths_in_errors_are_relative_to_the_folder(self, root: Path, tmp_path: Path) -> None:
        (tmp_path / "outside").mkdir()
        (root / "ModConfig" / "sub" / "linked").symlink_to(
            tmp_path / "outside", target_is_directory=True
        )
        with open_folder_under(root, ["ModConfig"]) as mod_config_fd:
            assert mod_config_fd is not None
            with (
                pytest.raises(SafeOpenError) as caught,
                open_file_at(mod_config_fd, ["sub", "linked", "a.json"]),
            ):
                pass

        assert (caught.value.path, caught.value.reason) == ("sub/linked", IS_SYMLINK)

    def test_a_missing_folder_on_the_way_is_none(self, root: Path) -> None:
        with open_folder_under(root, ["ModConfig"]) as mod_config_fd:
            assert mod_config_fd is not None
            with open_folder_at(mod_config_fd, ["nowhere", "deeper"]) as folder_fd:
                assert folder_fd is None


class TestWithinSeconds:
    def test_puts_back_the_timer_and_handler_it_replaced(self) -> None:
        # As pytest-timeout arms them around each test
        def outer(signum: int, frame: FrameType | None) -> None:
            raise AssertionError("the outer timer fired")

        previous = signal.signal(signal.SIGALRM, outer)
        previous_timer = signal.setitimer(signal.ITIMER_REAL, 60)
        try:
            with within_seconds(5):
                pass

            delay, _interval = signal.getitimer(signal.ITIMER_REAL)
            assert 55 < delay <= 60
            assert signal.getsignal(signal.SIGALRM) is outer
        finally:
            signal.setitimer(signal.ITIMER_REAL, *previous_timer)
            signal.signal(signal.SIGALRM, previous)


class TestClosing:
    def test_a_failed_close_does_not_leave_the_others_open(
        self, root: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        real_close = os.close
        failed: list[int] = []

        def close_failing_once(fd: int) -> None:
            real_close(fd)
            if not failed:
                failed.append(fd)
                raise OSError(errno.EIO, "Input/output error")

        monkeypatch.setattr(safe_open_module.os, "close", close_failing_once)
        before = open_fds()

        with (
            pytest.raises(OSError, match="Input/output error"),
            open_folder_under(root, ["ModConfig", "sub"]) as folder_fd,
        ):
            assert folder_fd is not None
            assert open_fds() == before + 3  # world, ModConfig, sub

        # The deepest folder failed to close first; its parents were still closed
        assert len(failed) == 1
        assert open_fds() == before


class TestCreating:
    def test_makes_the_missing_folders_and_the_file(self, root: Path) -> None:
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
        segments = ["ModConfig", "new", "deeper", "a.json"]
        with open_file_under(root, segments, flags, create_folders=True) as opened:
            assert opened is not None
            os.write(opened.fd, b"{}")

        assert (root / "ModConfig" / "new" / "deeper" / "a.json").read_bytes() == b"{}"

    def test_without_create_folders_a_missing_folder_is_none(self, root: Path) -> None:
        flags = os.O_WRONLY | os.O_CREAT
        with open_file_under(root, ["ModConfig", "new", "a.json"], flags) as opened:
            assert opened is None
        assert not (root / "ModConfig" / "new").exists()

    def test_creating_still_refuses_a_symlinked_folder(self, root: Path, tmp_path: Path) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (root / "ModConfig" / "other").symlink_to(outside, target_is_directory=True)
        flags = os.O_WRONLY | os.O_CREAT

        with (
            pytest.raises(SafeOpenError, match="ModConfig/other is a symlink"),
            open_file_under(root, ["ModConfig", "other", "a.json"], flags, create_folders=True),
        ):
            pass
        assert not any(outside.iterdir())

    def test_a_missing_root_is_not_made(self, tmp_path: Path) -> None:
        with (
            pytest.raises(SafeOpenError, match="absent could not be opened"),
            open_folder_under(tmp_path / "absent", ["ModConfig"], create=True),
        ):
            pass

    def test_with_no_segments_the_root_is_yielded(self, root: Path) -> None:
        with open_folder_under(root, []) as folder_fd:
            assert folder_fd is not None
            assert "ModConfig" in os.listdir(folder_fd)
