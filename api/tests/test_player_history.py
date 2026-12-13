"""Player sessions recorded by the manager (Story 30.1, FR389 to FR392, Epic 30 ADR-1 to ADR-3).

Names, UIDs and addresses are placeholders (RFC 5737 addresses).
"""

import asyncio
import json
import os
import stat
import subprocess
import sys
import threading
from collections.abc import AsyncIterator, Iterator, Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient
from structlog.testing import capture_logs

from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.routers.players import get_player_history
from vintagestory_api.services.player_history import (
    PlayerHistory,
    PlayerHistoryEntry,
    PlayerHistoryStore,
    Report,
)
from vintagestory_api.services.player_lists import PLAYERDATA_FILENAME, PlayerListFile
from vintagestory_api.services.players import PlayerTracker

START = datetime(2026, 12, 13, 15, 0, 0, tzinfo=UTC)
ALICE = "Alice"
ALICE_UID = "qX/7+alice=="
BOB = "Bob"
BOB_UID = "zz/9+bob=="
ADDRESS = "203.0.113.5:42420"


def at(minutes: float) -> datetime:
    return START + timedelta(minutes=minutes)


class Clock:
    """The manager's clock, set by the test."""

    def __init__(self) -> None:
        self.now = START

    def __call__(self) -> datetime:
        return self.now

    def forward(self, minutes: float) -> None:
        self.now += timedelta(minutes=minutes)


class Files:
    """The manager's state directory and the game's playerdata.json."""

    def __init__(self, root: Path) -> None:
        self.directory = root / "state" / "players"
        self.history = self.directory / "history.json"
        self.playerdata_dir = root / "Playerdata"
        self.playerdata_dir.mkdir()

    def store(self) -> PlayerHistoryStore:
        return PlayerHistoryStore(
            self.directory, PlayerListFile(self.playerdata_dir, PLAYERDATA_FILENAME)
        )

    def know(self, *players: tuple[str, str, str | None]) -> None:
        """Write playerdata.json: name, UID and last join date of each player."""
        (self.playerdata_dir / PLAYERDATA_FILENAME).write_text(
            json.dumps(
                [
                    {"PlayerUID": uid, "LastKnownPlayername": name, "LastJoinDate": joined}
                    for name, uid, joined in players
                ]
            )
        )

    def saved(self) -> dict[str, Any]:
        return json.loads(self.history.read_text())

    def set_aside(self) -> list[Path]:
        return sorted(self.directory.glob("history.unreadable-*.json"))


@pytest.fixture
def files(tmp_path: Path) -> Files:
    files = Files(tmp_path)
    files.know((ALICE, ALICE_UID, "12/13/2026 10:00"), (BOB, BOB_UID, "12/13/2026 10:00"))
    return files


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
async def history(files: Files, clock: Clock) -> AsyncIterator[PlayerHistory]:
    """A recorder for a game that runs."""
    recorder = PlayerHistory(files.store(), is_running=lambda: True, now=clock)
    yield recorder
    await recorder.close()


async def players(history: PlayerHistory) -> list[PlayerHistoryEntry]:
    return (await history.read()).players


async def only(history: PlayerHistory) -> PlayerHistoryEntry:
    [player] = await players(history)
    return player


def spans(player: PlayerHistoryEntry) -> list[tuple[datetime, datetime | None]]:
    return [(s.joined_at, s.left_at) for s in player.sessions]


def session(store: PlayerHistoryStore, name: str, joined: datetime, left: datetime) -> None:
    store.apply([Report("joined", joined, name), Report("left", left, name)], left)


class TestSessions:
    async def test_a_session_survives_a_restart_of_the_manager(
        self, history: PlayerHistory, files: Files, clock: Clock
    ) -> None:
        """AC 1."""
        history.joined(ALICE)
        clock.forward(30)
        history.left(ALICE)
        await history.close()

        clock.forward(60 * 24)
        after = PlayerHistory(files.store(), is_running=lambda: False, now=clock)
        view = await after.read()

        assert view.recording_since == START
        [alice] = view.players
        assert (alice.uid, alice.name) == (ALICE_UID, ALICE)
        assert (alice.online, alice.online_since) == (False, None)
        assert (alice.first_seen, alice.last_seen) == (START, at(30))
        assert (alice.session_count, alice.total_seconds) == (1, 1800)
        assert spans(alice) == [(START, at(30))]

    async def test_an_open_session_counts_up_to_now(
        self, history: PlayerHistory, clock: Clock
    ) -> None:
        history.joined(ALICE)
        clock.forward(10)
        history.left(ALICE)
        clock.forward(10)
        history.joined(ALICE)
        clock.forward(5)

        alice = await only(history)

        assert (alice.online, alice.online_since, alice.last_seen) == (True, at(20), at(25))
        assert (alice.session_count, alice.total_seconds) == (2, 15 * 60)
        assert spans(alice) == [(at(20), None), (START, at(10))]
        # Reading counts nothing twice
        assert await only(history) == alice

    async def test_a_repeated_join_changes_nothing(
        self, history: PlayerHistory, clock: Clock
    ) -> None:
        """AC 4, with the tracker: `joins.` again and `joined again` continue the session."""
        tracker = PlayerTracker(history)
        tracker.observe(f"13.12.2026 10:00:00 [Server Event] {ALICE} {ADDRESS} joins.")
        clock.forward(5)
        tracker.observe(f"13.12.2026 10:05:00 [Server Event] {ALICE} {ADDRESS} joins.")
        tracker.observe(
            f"13.12.2026 10:05:00 [Server Event] {ALICE} joined again, killing previous client."
        )
        clock.forward(5)
        tracker.observe(f"13.12.2026 10:10:00 [Server Event] Player {ALICE} left.")

        alice = await only(history)

        assert spans(alice) == [(START, at(10))]
        assert (alice.session_count, alice.total_seconds) == (1, 600)

    async def test_a_leave_without_a_join_records_nothing(
        self, history: PlayerHistory, files: Files
    ) -> None:
        history.left(ALICE)

        assert await players(history) == []
        assert not files.directory.exists()

    async def test_all_left_closes_every_session(
        self, history: PlayerHistory, clock: Clock
    ) -> None:
        """AC 2."""
        history.joined(ALICE)
        history.joined(BOB)
        clock.forward(7)
        history.all_left()
        clock.forward(60)

        assert [(p.online, p.total_seconds) for p in await players(history)] == [
            (False, 420),
            (False, 420),
        ]

    async def test_a_join_read_after_the_game_ended_opens_nothing(
        self, files: Files, clock: Clock
    ) -> None:
        """The reader can still drain lines after the exit has closed every session."""
        running = True
        history = PlayerHistory(files.store(), is_running=lambda: running, now=clock)
        history.joined(ALICE)
        clock.forward(1)
        running = False
        history.all_left()
        history.joined(ALICE)
        history.joined(BOB)
        clock.forward(60)

        alice = await only(history)

        assert (alice.online, alice.total_seconds) == (False, 60)

    async def test_a_clock_that_goes_backwards_gives_zero_length(
        self, history: PlayerHistory, clock: Clock
    ) -> None:
        """ADR-2 decision 7."""
        history.joined(ALICE)
        clock.forward(-30)

        assert (await only(history)).total_seconds == 0

        history.left(ALICE)
        alice = await only(history)

        assert spans(alice) == [(START, START)]
        assert (alice.session_count, alice.total_seconds) == (1, 0)

    async def test_the_total_is_the_sum_of_the_sessions_shown(
        self, history: PlayerHistory, clock: Clock
    ) -> None:
        """Times are whole seconds, so no fraction is lost between the two."""
        for _ in range(5):
            history.joined(ALICE)
            clock.now += timedelta(seconds=1.7)
            history.left(ALICE)
            clock.now += timedelta(seconds=0.4)

        alice = await only(history)

        shown = [s.left_at - s.joined_at for s in alice.sessions if s.left_at is not None]
        assert len(shown) == 5
        assert alice.total_seconds == sum(shown, timedelta()).total_seconds()

    async def test_online_first_then_last_seen_and_twenty_sessions(
        self, history: PlayerHistory, clock: Clock
    ) -> None:
        """ADR-3 decision 2."""
        history.joined(BOB)
        for _ in range(25):
            history.joined(ALICE)
            clock.forward(1)
            history.left(ALICE)
            clock.forward(1)

        bob, alice = await players(history)

        assert (bob.name, bob.online) == (BOB, True)
        assert (alice.name, alice.session_count, alice.total_seconds) == (ALICE, 25, 25 * 60)
        assert [s.joined_at for s in alice.sessions] == [at(2 * n) for n in range(24, 4, -1)]


class TestUid:
    """ADR-2 decision 4."""

    async def test_a_player_not_in_playerdata_yet(
        self, history: PlayerHistory, files: Files, clock: Clock
    ) -> None:
        files.know()
        history.joined("Newbie")
        assert ((await only(history)).uid, (await only(history)).name) == (None, "Newbie")

        files.know(("Newbie", "new-uid", "12/13/2026 10:00"))
        clock.forward(3)
        history.left("Newbie")

        newbie = await only(history)
        assert (newbie.uid, newbie.total_seconds) == ("new-uid", 180)
        assert files.saved()["players"][0]["uid"] == "new-uid"

    async def test_a_session_closed_without_a_uid_gets_it_at_the_next_read(
        self, history: PlayerHistory, files: Files, clock: Clock
    ) -> None:
        """Kept and shown by name, then added to the player's other sessions."""
        history.joined(ALICE)
        clock.forward(1)
        history.left(ALICE)
        await history.read()
        files.know((BOB, BOB_UID, None))
        for _ in range(2):
            history.joined("ALICE")
            clock.forward(1)
            history.left("ALICE")
        by_uid = {p.uid: p for p in await players(history)}
        assert by_uid[None].session_count == 2
        assert by_uid[ALICE_UID].session_count == 1

        files.know((ALICE, ALICE_UID, "12/13/2026 10:00"))

        alice = await only(history)
        assert (alice.uid, alice.name) == (ALICE_UID, "ALICE")
        assert (alice.session_count, alice.total_seconds) == (3, 180)
        assert [s.joined_at for s in alice.sessions] == [at(2), at(1), at(0)]

    async def test_an_unreadable_playerdata_keeps_the_session_by_name(
        self, history: PlayerHistory, files: Files, clock: Clock
    ) -> None:
        (files.playerdata_dir / PLAYERDATA_FILENAME).write_text("{")
        history.joined(ALICE)
        clock.forward(1)
        history.left(ALICE)

        alice = await only(history)

        assert (alice.uid, alice.name, alice.total_seconds) == (None, ALICE, 60)

    async def test_two_entries_with_one_name_the_latest_join_wins(
        self, history: PlayerHistory, files: Files
    ) -> None:
        """AC 4. December 2026 is later than November, and a date beats none."""
        files.know(
            (BOB, "never-joined", None),
            (BOB, "older", "12/01/2025 09:00"),
            ("bob", "newer", "11/30/2026 08:00"),
        )
        history.joined(BOB)

        assert (await only(history)).uid == "newer"

    async def test_a_name_taken_over_is_settled_when_the_session_closes(
        self, history: PlayerHistory, files: Files, clock: Clock
    ) -> None:
        """At the join the file can still hold only the name's earlier owner."""
        files.know((BOB, "earlier-owner", "01/01/2026 10:00"))
        history.joined(BOB)
        await history.read()
        files.know(
            (BOB, "earlier-owner", "01/01/2026 10:00"), (BOB, "new-owner", "12/13/2026 10:00")
        )
        clock.forward(1)
        history.left(BOB)

        assert (await only(history)).uid == "new-owner"

    async def test_a_renamed_player_keeps_one_record(
        self, history: PlayerHistory, files: Files, clock: Clock
    ) -> None:
        history.joined(ALICE)
        clock.forward(1)
        history.left(ALICE)
        await history.read()
        files.know(("Alicia", ALICE_UID, "12/13/2026 10:00"))
        history.joined("Alicia")

        alice = await only(history)

        assert (alice.uid, alice.name, alice.session_count) == (ALICE_UID, "Alicia", 2)


class TestAliveTime:
    """AC 3, FR390: the manager is killed with sessions open."""

    async def test_the_heartbeat_saves_while_someone_is_online(
        self, files: Files, clock: Clock
    ) -> None:
        history = PlayerHistory(files.store(), is_running=lambda: True, now=clock, heartbeat=0.01)
        history.joined(ALICE)
        clock.forward(42)
        async with asyncio.timeout(5):
            while not files.history.exists() or files.saved()["alive_at"] != "2026-12-13T15:42:00Z":
                await asyncio.sleep(0.01)

        history.left(ALICE)
        await history.read()
        await asyncio.sleep(0.05)
        saved = files.history.stat().st_mtime_ns
        await asyncio.sleep(0.05)

        assert files.history.stat().st_mtime_ns == saved
        await history.close()

    async def test_an_open_session_ends_at_the_last_alive_time(
        self, files: Files, clock: Clock
    ) -> None:
        killed = files.store()
        killed.apply([Report("joined", START, ALICE)], START)
        killed.apply([Report("alive", at(5))], at(5))

        clock.forward(60 * 24 * 30)
        history = PlayerHistory(files.store(), is_running=lambda: False, now=clock)
        alice = await only(history)

        assert (alice.online, alice.last_seen) == (False, at(5))
        assert spans(alice) == [(START, at(5))]
        assert files.saved()["open"] == []

    async def test_it_ends_before_the_player_joins_again(self, files: Files, clock: Clock) -> None:
        files.store().apply([Report("joined", START, ALICE), Report("alive", at(5))], at(5))
        clock.forward(60)
        history = PlayerHistory(files.store(), is_running=lambda: True, now=clock)
        history.joined(ALICE)
        clock.forward(1)

        alice = await only(history)

        assert spans(alice) == [(at(60), None), (START, at(5))]
        assert alice.total_seconds == 6 * 60
        await history.close()

    async def test_a_manager_killed_with_sigkill(self, files: Files) -> None:
        """A real process: its file is read by the next manager a year of nothing later."""
        script = f"""
import asyncio, sys
from pathlib import Path
from vintagestory_api.services.player_history import PlayerHistory, PlayerHistoryStore
from vintagestory_api.services.player_lists import PlayerListFile

async def main():
    playerdata = PlayerListFile(Path({str(files.playerdata_dir)!r}), "playerdata.json")
    store = PlayerHistoryStore(Path({str(files.directory)!r}), playerdata)
    history = PlayerHistory(store, is_running=lambda: True, heartbeat=0.05)
    history.joined({ALICE!r})
    await history.read()
    print("recorded", flush=True)
    await asyncio.sleep(60)

asyncio.run(main())
"""
        manager = await asyncio.create_subprocess_exec(
            sys.executable, "-c", script, stdout=subprocess.PIPE
        )
        assert manager.stdout is not None
        assert await manager.stdout.readline() == b"recorded\n"
        manager.kill()
        assert await manager.wait() == -9
        assert [s["name"] for s in files.saved()["open"]] == [ALICE]

        later = datetime.now(UTC) + timedelta(days=300)
        history = PlayerHistory(files.store(), is_running=lambda: False, now=lambda: later)
        alice = await only(history)

        assert (alice.uid, alice.online, alice.session_count) == (ALICE_UID, False, 1)
        assert alice.total_seconds < 10


class TestRetention:
    def test_old_sessions_go_and_the_totals_stay(self, files: Files) -> None:
        """AC 6."""
        store = files.store()
        session(store, ALICE, START, at(10))
        session(store, ALICE, at(60), at(70))
        session(store, BOB, START, at(10))

        just_kept = at(70) + timedelta(days=365)
        [alice, bob] = store.view(just_kept).players

        assert spans(alice) == [(at(60), at(70))]
        assert (alice.session_count, alice.total_seconds) == (2, 1200)
        assert (alice.first_seen, alice.last_seen) == (START, at(70))
        assert (bob.sessions, bob.session_count, bob.total_seconds) == ([], 1, 600)
        assert [len(p["sessions"]) for p in files.saved()["players"]] == [1, 0]

        [alice, _] = files.store().view(just_kept + timedelta(days=1)).players
        assert (alice.sessions, alice.total_seconds) == ([], 1200)


class TestFile:
    def test_private_modes_and_no_leftovers(self, files: Files) -> None:
        """ADR-1 decisions 1 and 2."""
        session(files.store(), ALICE, START, at(1))

        assert stat.S_IMODE(files.directory.stat().st_mode) == 0o700
        assert stat.S_IMODE(files.history.stat().st_mode) == 0o600
        assert [p.name for p in files.directory.iterdir()] == ["history.json"]

    async def test_reading_nothing_writes_nothing(
        self, history: PlayerHistory, files: Files
    ) -> None:
        view = await history.read()

        assert (view.recording_since, view.players) == (None, [])
        assert not files.directory.exists()

    @pytest.mark.parametrize(
        "content",
        [
            b"",
            b"{",
            b"[]",
            b"\xff\xfe",
            b'{"version": 2, "players": []}',
            b'{"version": 1, "alive_at": "2026-12-13T15:00:00"}',
            b'{"version": 1, "alive_at": "0001-01-01T00:00:00+14:00"}',
        ],
    )
    async def test_a_bad_file_is_kept_and_recording_starts_again(
        self, history: PlayerHistory, files: Files, clock: Clock, content: bytes
    ) -> None:
        """AC 7: invalid, newer or with a time that is not one."""
        files.directory.mkdir(parents=True)
        files.history.write_bytes(content)

        with capture_logs() as logs:
            history.joined(ALICE)
            clock.forward(1)
            alice = await only(history)

        assert (alice.online, alice.total_seconds) == (True, 60)
        [kept] = files.set_aside()
        assert kept.read_bytes() == content
        assert [log["event"] for log in logs if log["log_level"] == "warning"] == [
            "player_history_unreadable",
            "player_history_set_aside",
        ]

    def test_a_second_bad_file_does_not_replace_the_first(self, files: Files) -> None:
        files.directory.mkdir(parents=True)
        for content in (b"one", b"two"):
            files.history.write_bytes(content)
            files.store().view(START)

        assert sorted(p.read_bytes() for p in files.set_aside()) == [b"one", b"two"]

    def test_a_bad_file_that_cannot_be_moved_is_not_written_over(
        self, files: Files, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        files.directory.mkdir(parents=True)
        files.history.write_bytes(b"broken")
        store = files.store()

        def refuse(self: Path, target: Path) -> Path:
            raise PermissionError(13, "Permission denied")

        with monkeypatch.context() as patched:
            patched.setattr(Path, "rename", refuse)
            session(store, ALICE, START, at(1))
            assert files.history.read_bytes() == b"broken"
            assert store.view(at(1)).players[0].total_seconds == 60

        store.apply([], at(2))

        assert [p.read_bytes() for p in files.set_aside()] == [b"broken"]
        assert files.saved()["players"][0]["total_seconds"] == 60

    def test_a_failing_disk_keeps_the_data_and_is_logged_once(
        self, files: Files, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """AC 7."""
        store = files.store()
        session(store, ALICE, START, at(1))
        before = files.history.read_bytes()

        def full(source: object, target: object) -> None:
            raise OSError(28, "No space left on device", str(target))

        with capture_logs() as logs:
            with monkeypatch.context() as patched:
                patched.setattr(os, "replace", full)
                session(store, ALICE, at(2), at(3))
                session(store, ALICE, at(4), at(5))
            assert files.history.read_bytes() == before
            assert [p.name for p in files.directory.iterdir()] == ["history.json"]
            assert store.view(at(5)).players[0].total_seconds == 180

        assert [(log["event"], log.get("errno")) for log in logs] == [
            ("player_history_save_failed", 28),
            ("player_history_save_recovered", None),
        ]
        assert files.saved()["players"][0]["total_seconds"] == 180


class SlowStore(PlayerHistoryStore):
    """A disk that does not answer until `answer` is set."""

    def __init__(self, files: Files) -> None:
        super().__init__(files.directory, PlayerListFile(files.playerdata_dir, PLAYERDATA_FILENAME))
        self.answer = threading.Event()

    def apply(self, reports: Sequence[Report], now: datetime) -> None:
        self.answer.wait(5)
        super().apply(reports, now)


class TestIsolation:
    """The recorder never disturbs the count, the console capture or a shutdown."""

    async def test_a_slow_disk_does_not_hold_up_the_event_loop(
        self, files: Files, clock: Clock
    ) -> None:
        store = SlowStore(files)
        history = PlayerHistory(store, is_running=lambda: True, now=clock)
        loop = asyncio.get_running_loop()
        started = loop.time()
        history.joined(ALICE)
        clock.forward(1)
        history.left(ALICE)
        with capture_logs() as logs:
            await history.close(timeout=0.05)
        assert loop.time() - started < 1
        assert [log["event"] for log in logs] == ["player_history_close_timed_out"]

        # The write was not cancelled, and keeps its order and its times
        store.answer.set()
        assert (await only(history)).total_seconds == 60

    async def test_closing_ends_sessions_and_records_nothing_more(
        self, history: PlayerHistory, files: Files, clock: Clock
    ) -> None:
        """AC 2: the manager shuts down; a game it could not stop may still write lines."""
        history.joined(ALICE)
        clock.forward(2)
        await history.close()
        assert files.saved()["open"] == []
        assert files.saved()["players"][0]["total_seconds"] == 120

        history.joined(BOB)
        clock.forward(60)
        await history.close()

        assert (await only(history)).name == ALICE

    async def test_a_fault_in_the_store_is_logged_by_type_only(self, files: Files) -> None:
        class Broken(PlayerHistoryStore):
            def apply(self, reports: Sequence[Report], now: datetime) -> None:
                raise KeyError(reports[0].name)

        store = Broken(files.directory, PlayerListFile(files.playerdata_dir, PLAYERDATA_FILENAME))
        history = PlayerHistory(store, is_running=lambda: True)
        with capture_logs() as logs:
            history.joined(ALICE)
            await history.close()

        assert {log["event"] for log in logs} == {"player_history_error"}
        assert ALICE not in repr(logs)

    def test_a_fault_in_the_recorder_does_not_reach_the_tracker(self) -> None:
        class Broken:
            def joined(self, name: str) -> None:
                raise KeyError(name)

            def left(self, name: str) -> None:
                raise KeyError(name)

            def all_left(self) -> None:
                raise RuntimeError(ALICE)

        tracker = PlayerTracker(Broken())
        with capture_logs() as logs:
            tracker.observe(f"13.12.2026 10:00:00 [Server Event] {ALICE} {ADDRESS} joins.")
            assert tracker.count == 1
            tracker.observe(f"13.12.2026 10:05:00 [Server Event] Player {ALICE} left.")
            assert tracker.count == 0
            tracker.observe(f"13.12.2026 10:00:00 [Server Event] {BOB} {ADDRESS} joins.")
            tracker.reset()
            assert tracker.count == 0

        assert len([log for log in logs if log["event"] == "player_recorder_error"]) == 4
        assert ALICE not in repr(logs) and BOB not in repr(logs)


class TestPrivacy:
    async def test_no_name_uid_or_address_is_logged_and_no_address_is_stored(
        self, files: Files, clock: Clock, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """AC 8, through every path that logs: a bad file, a full disk, a bad playerdata."""
        files.directory.mkdir(parents=True)
        files.history.write_text(
            json.dumps({"version": 1, "open": [{"name": ALICE, "uid": ALICE_UID, "at": ADDRESS}]})
        )
        (files.playerdata_dir / PLAYERDATA_FILENAME).write_text(
            json.dumps([{"LastKnownPlayername": ALICE, "PlayerUID": 7, "x": ALICE_UID}])
        )
        history = PlayerHistory(files.store(), is_running=lambda: True, now=clock)
        tracker = PlayerTracker(history)

        def full(source: object, target: object) -> None:
            raise OSError(28, f"No space for {ALICE}", str(target))

        with capture_logs() as logs:
            with monkeypatch.context() as patched:
                patched.setattr(os, "replace", full)
                tracker.observe(f"13.12.2026 10:00:00 [Server Event] {ALICE} {ADDRESS} joins.")
                tracker.observe(f"13.12.2026 10:00:00 [Server Event] {BOB} [::1]:4242 joins.")
                tracker.observe(f"13.12.2026 10:05:00 [Server Event] Player {ALICE} left.")
                await history.read()
            files.know((ALICE, ALICE_UID, "12/13/2026 10:00"))
            tracker.reset()
            await history.read()
            await history.close()

        logged = {log["event"] for log in logs}
        assert logged >= {
            "player_history_unreadable",
            "player_history_set_aside",
            "player_history_save_failed",
            "player_file_invalid",
            "player_history_save_recovered",
        }
        for secret in (ALICE, BOB, ALICE_UID, ADDRESS, "203.0.113", "::1", str(files.directory)):
            assert secret not in repr(logs)
        stored = files.history.read_text()
        assert ALICE in stored and BOB in stored
        assert "203.0.113" not in stored and "::1" not in stored and "4242" not in stored


URL = "/api/v1alpha1/players/history"


@pytest.fixture
def client(files: Files, tmp_path: Path, clock: Clock) -> Iterator[TestClient]:
    """The app with a recorder whose file holds Alice's finished and Bob's open session."""
    store = files.store()
    session(store, ALICE, START, at(10))
    store.apply([Report("joined", at(20), BOB)], at(20))
    clock.now = at(30)
    history = PlayerHistory(store, is_running=lambda: True, now=clock)
    settings = Settings(
        api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY, data_dir=tmp_path
    )
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_player_history] = lambda: history
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


class TestRoute:
    @pytest.mark.parametrize("key", [TEST_ADMIN_KEY, TEST_MONITOR_KEY])
    def test_any_role_reads(self, client: TestClient, key: str) -> None:
        """AC 5: the shape of ADR-3 decision 2."""
        response = client.get(URL, headers={"X-API-Key": key})

        assert response.status_code == 200
        assert response.json() == {
            "status": "ok",
            "data": {
                "recording_since": "2026-12-13T15:00:00Z",
                "players": [
                    {
                        "uid": BOB_UID,
                        "name": BOB,
                        "online": True,
                        "online_since": "2026-12-13T15:20:00Z",
                        "first_seen": "2026-12-13T15:20:00Z",
                        "last_seen": "2026-12-13T15:30:00Z",
                        "session_count": 1,
                        "total_seconds": 600,
                        "sessions": [{"joined_at": "2026-12-13T15:20:00Z", "left_at": None}],
                    },
                    {
                        "uid": ALICE_UID,
                        "name": ALICE,
                        "online": False,
                        "online_since": None,
                        "first_seen": "2026-12-13T15:00:00Z",
                        "last_seen": "2026-12-13T15:10:00Z",
                        "session_count": 1,
                        "total_seconds": 600,
                        "sessions": [
                            {
                                "joined_at": "2026-12-13T15:00:00Z",
                                "left_at": "2026-12-13T15:10:00Z",
                            }
                        ],
                    },
                ],
            },
        }

    def test_needs_a_key(self, client: TestClient) -> None:
        assert client.get(URL).status_code == 401
