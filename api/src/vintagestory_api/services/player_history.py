"""Who played and when: player sessions recorded by the manager (Story 30.1, FR389 to FR392).

The player tracker reports joins and leaves as the game logs them (Epic 30 ADR-2).
`PlayerHistory` runs on the event loop: it stamps each report with the manager's UTC clock
and hands it to one worker thread. `PlayerHistoryStore` runs only on that thread: it owns
the recorded data, looks names up in `playerdata.json` and writes
`state_dir/players/history.json`. One thread keeps every write and read in order, and a
slow or failing disk never holds up the event loop.

Time played never grows while nothing runs (ADR-2 decisions 5 and 6): a session ends at the
leave line, when the game ends, or when the manager shuts down. If the manager is killed,
it ends at the last "alive" time saved, about a minute earlier at most.

An open session is kept by name, and its UID is looked up when it closes or is read,
since a new player is not in `playerdata.json` at once and the name may still belong to
another player's old entry (ADR-2 decision 4).

No line logged here holds a player name, a UID, an address or file content (ADR-1
decision 5). The join line's address never reaches this module.
"""

from __future__ import annotations

import asyncio
import os
from collections import deque
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, Literal

import structlog
from pydantic import AfterValidator, AwareDatetime, BaseModel, Field

from vintagestory_api.services.player_access import join_order
from vintagestory_api.services.player_lists import (
    PlayerDataEntry,
    PlayerFileInvalidError,
    PlayerListFile,
)

logger = structlog.get_logger()

PLAYER_RECORDS_DIRNAME = "players"
"""The directory in the manager's state for what it keeps about players (ADR-1)."""
HISTORY_FILENAME = "history.json"

HEARTBEAT_SECONDS = 60.0
"""How often the "last alive" time is saved while sessions are open (ADR-2 decision 6)."""

SESSION_RETENTION = timedelta(days=365)
"""How long a single session is kept; the totals are kept for good (ADR-3 decision 1)."""

SESSIONS_SHOWN = 20
"""How many of a player's newest sessions are returned (ADR-3 decision 2)."""

CLOSE_TIMEOUT_SECONDS = 1.0
"""How long the API's shutdown waits for the last write. With the 8 seconds the game may
take to stop, it stays inside Docker's 10-second stop grace (Epic 22 ADR-16)."""

_DIRECTORY_MODE = 0o700
_FILE_MODE = 0o600


def _utc_now() -> datetime:
    return datetime.now(UTC)


def _to_utc(value: datetime) -> datetime:
    return value.astimezone(UTC)


UtcTime = Annotated[AwareDatetime, AfterValidator(_to_utc)]


class Session(BaseModel):
    """One finished session."""

    joined_at: UtcTime
    left_at: UtcTime

    @property
    def seconds(self) -> int:
        return int((self.left_at - self.joined_at).total_seconds())


class OpenSession(BaseModel):
    """A player who is online now, by the name the game logged."""

    name: str
    joined_at: UtcTime

    def closed(self, at: datetime) -> Session:
        """This session ended at `at`; of zero length if the clock went backwards."""
        return Session(joined_at=self.joined_at, left_at=max(self.joined_at, at))


class PlayerRecord(BaseModel):
    """A player's finished sessions and totals, oldest session first.

    `uid` is None while the player is known by name only.
    """

    uid: str | None
    name: str
    first_seen: UtcTime
    last_seen: UtcTime
    session_count: int = Field(ge=0)
    total_seconds: int = Field(ge=0)
    sessions: list[Session]

    def absorb(self, other: PlayerRecord) -> None:
        """Add another record of the same player; the name seen last wins."""
        if other.last_seen >= self.last_seen:
            self.name = other.name
        self.first_seen = min(self.first_seen, other.first_seen)
        self.last_seen = max(self.last_seen, other.last_seen)
        self.session_count += other.session_count
        self.total_seconds += other.total_seconds
        self.sessions = sorted([*self.sessions, *other.sessions], key=lambda s: s.joined_at)


class History(BaseModel):
    """`history.json`. A file with another `version` is not read (ADR-1 decision 3)."""

    version: Literal[1] = 1
    recording_since: UtcTime | None = None
    alive_at: UtcTime | None = None
    open: list[OpenSession] = Field(default_factory=list[OpenSession])
    players: list[PlayerRecord] = Field(default_factory=list[PlayerRecord])


class SessionView(BaseModel):
    """A session as the API returns it; `left_at` is None while it is open."""

    joined_at: UtcTime
    left_at: UtcTime | None


class PlayerHistoryEntry(BaseModel):
    """A player as the API returns them (ADR-3 decision 2)."""

    uid: str | None
    name: str
    online: bool
    online_since: UtcTime | None
    first_seen: UtcTime
    last_seen: UtcTime
    session_count: int
    total_seconds: int
    sessions: list[SessionView]


class HistoryView(BaseModel):
    """Everything recorded, as the API returns it: online first, then last seen first."""

    recording_since: UtcTime | None
    players: list[PlayerHistoryEntry]


@dataclass(frozen=True)
class Report:
    """Something the recorder was told, with the time it was told."""

    kind: Literal["joined", "left", "all_left", "alive"]
    at: datetime
    name: str = ""


def _same_name(one: str, other: str) -> bool:
    return one.casefold() == other.casefold()


class PlayerHistoryStore:
    """The recorded data and its file. Synchronous; used by one thread at a time."""

    def __init__(self, directory: Path, playerdata: PlayerListFile) -> None:
        self._directory = directory
        self._path = directory / HISTORY_FILENAME
        self._playerdata = playerdata
        self._loaded: History | None = None
        self._unsaved = False
        # An unreadable file still under the real name; never written over
        self._bad_file_in_place = False
        self._save_failing = False

    def apply(self, reports: Sequence[Report], now: datetime) -> None:
        """Record the reports in order and save; a failed save is tried again next time."""
        history = self._history(now)
        for report in reports:
            self._apply_one(history, report)
        self._settle(history, {} if self._all_known(history) else self._uids(), now)

    def view(self, now: datetime) -> HistoryView:
        """Everything recorded, an open session counted up to `now`."""
        history = self._history(now)
        needs_uids = bool(history.open) or not self._all_known(history)
        uids = self._uids() if needs_uids else {}
        self._settle(history, uids, now)

        entries = {id(record): _entry(record) for record in history.players}
        for session in history.open:
            uid = uids.get(session.name.casefold())
            so_far = _record(session.name, session.closed(now))
            so_far.uid = uid
            so_far.sessions = []  # Listed as the open one
            record = _find(history.players, uid, session.name)
            if record is None:
                entries[id(session)] = _entry(so_far, session)
            else:
                total = record.model_copy()
                total.absorb(so_far)
                entries[id(record)] = _entry(total, session)
        players = sorted(entries.values(), key=lambda p: p.name.casefold())
        players.sort(key=lambda p: (p.online, p.last_seen), reverse=True)
        return HistoryView(recording_since=history.recording_since, players=players)

    def _apply_one(self, history: History, report: Report) -> None:
        match report.kind:
            case "joined":
                if any(_same_name(s.name, report.name) for s in history.open):
                    return
                history.open.append(OpenSession(name=report.name, joined_at=report.at))
                history.recording_since = history.recording_since or report.at
            case "left":
                ended = [s for s in history.open if _same_name(s.name, report.name)]
                self._close(history, ended, report.at)
            case "all_left":
                self._close(history, list(history.open), report.at)
            case "alive":
                if not history.open:
                    return
        history.alive_at = report.at
        self._unsaved = True

    def _close(self, history: History, ended: Sequence[OpenSession], at: datetime) -> None:
        """Move open sessions to their players' records, by name; `_settle` finds the UID."""
        for session in ended:
            history.open.remove(session)
            _add(history.players, _record(session.name, session.closed(at)))
            self._unsaved = True

    def _settle(self, history: History, uids: dict[str, str], now: datetime) -> None:
        """Give records their UID where it is known now, prune, and save what changed."""
        for record in [r for r in history.players if r.uid is None]:
            uid = uids.get(record.name.casefold())
            if uid is not None:
                history.players.remove(record)
                record.uid = uid
                _add(history.players, record)
                self._unsaved = True
        oldest = now - SESSION_RETENTION
        for record in history.players:
            kept = [s for s in record.sessions if s.left_at >= oldest]
            if len(kept) != len(record.sessions):
                record.sessions = kept
                self._unsaved = True
        if self._unsaved:
            self._save(history, now)

    @staticmethod
    def _all_known(history: History) -> bool:
        return all(record.uid is not None for record in history.players)

    def _uids(self) -> dict[str, str]:
        """UIDs by case-folded last known name, from `playerdata.json`; none if unreadable.

        Of two players with one last known name, the one who joined last (ADR-2 decision 4).
        """
        try:
            players = self._playerdata.players()
        except PlayerFileInvalidError:
            return {}  # Logged by PlayerListFile; the sessions stay by name
        latest: dict[str, PlayerDataEntry] = {}
        for player in players:
            if not player.name or not player.uid:
                continue
            key = player.name.casefold()
            other = latest.get(key)
            if other is None or _joined(player) > _joined(other):
                latest[key] = player
        return {key: player.uid for key, player in latest.items()}

    def _history(self, now: datetime) -> History:
        """The data, read from the file on first use.

        A session still open in the file was left by a manager that was killed: it ends at
        the last saved "alive" time (ADR-2 decision 6).
        """
        if self._loaded is None:
            history = self._read(now)
            for session in list(history.open):
                self._close(history, [session], history.alive_at or session.joined_at)
            self._loaded = history
        return self._loaded

    def _read(self, now: datetime) -> History:
        try:
            return History.model_validate_json(self._path.read_bytes())
        except FileNotFoundError:
            return History()
        except (OSError, ValueError, OverflowError) as e:
            # Only the type: a validation error's text quotes the file
            logger.warning("player_history_unreadable", error_type=type(e).__name__)
        self._bad_file_in_place = True
        try:
            self._set_bad_file_aside(now)
        except OSError as e:
            logger.warning("player_history_not_set_aside", errno=e.errno)
        return History()

    def _set_bad_file_aside(self, now: datetime) -> None:
        stem = f"history.unreadable-{now:%Y%m%dT%H%M%SZ}"
        target, suffix = self._directory / f"{stem}.json", 1
        while target.exists():
            suffix += 1
            target = self._directory / f"{stem}-{suffix}.json"
        try:
            self._path.rename(target)
        except FileNotFoundError:
            pass  # Someone moved it already
        else:
            logger.warning("player_history_set_aside", file=target.name)
        self._bad_file_in_place = False

    def _save(self, history: History, now: datetime) -> None:
        try:
            if self._bad_file_in_place:
                self._set_bad_file_aside(now)
            self._directory.mkdir(parents=True, exist_ok=True, mode=_DIRECTORY_MODE)
            self._write(history.model_dump_json().encode("utf-8"))
        except OSError as e:
            # Once, not every minute; no str(e), which holds the path (Story 22.4)
            if not self._save_failing:
                logger.error(
                    "player_history_save_failed", error_type=type(e).__name__, errno=e.errno
                )
            self._save_failing = True
            return
        if self._save_failing:
            logger.info("player_history_save_recovered")
        self._save_failing = False
        self._unsaved = False

    def _write(self, data: bytes) -> None:
        """Write durably through a temporary file, then replace (as `config_history`).

        Its name is fixed, as there is one writer: a file left by a kill is reused, so
        no copies of player data pile up.
        """
        temp = self._directory / f".{HISTORY_FILENAME}.tmp"
        try:
            fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, _FILE_MODE)
            try:
                view = memoryview(data)
                while view:
                    view = view[os.write(fd, view) :]
                os.fsync(fd)
            finally:
                os.close(fd)
            os.replace(temp, self._path)
        except OSError:
            temp.unlink(missing_ok=True)
            raise
        try:
            directory = os.open(self._directory, os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        except OSError as e:
            # The file is in place; some network file systems cannot sync a directory
            logger.debug("player_history_directory_not_synced", errno=e.errno)


def _joined(player: PlayerDataEntry) -> tuple[int, str]:
    return join_order(player.last_joined or "")


def _record(name: str, session: Session) -> PlayerRecord:
    """A record of one session, by name."""
    return PlayerRecord(
        uid=None,
        name=name,
        first_seen=session.joined_at,
        last_seen=session.left_at,
        session_count=1,
        total_seconds=session.seconds,
        sessions=[session],
    )


def _find(players: Sequence[PlayerRecord], uid: str | None, name: str) -> PlayerRecord | None:
    """The player's record: by UID, or by name among those without one."""
    for record in players:
        if record.uid == uid and (uid is not None or _same_name(record.name, name)):
            return record
    return None


def _add(players: list[PlayerRecord], record: PlayerRecord) -> None:
    known = _find(players, record.uid, record.name)
    if known is None:
        players.append(record)
    else:
        known.absorb(record)


def _entry(record: PlayerRecord, current: OpenSession | None = None) -> PlayerHistoryEntry:
    """A record as returned, with the open session, if any, as its newest."""
    online_since = None if current is None else current.joined_at
    finished = sorted(record.sessions, key=lambda s: s.joined_at, reverse=True)
    sessions = [SessionView(joined_at=s.joined_at, left_at=s.left_at) for s in finished]
    if online_since is not None:
        sessions.insert(0, SessionView(joined_at=online_since, left_at=None))
    return PlayerHistoryEntry(
        uid=record.uid,
        name=record.name,
        online=online_since is not None,
        online_since=online_since,
        first_seen=record.first_seen,
        last_seen=record.last_seen,
        session_count=record.session_count,
        total_seconds=record.total_seconds,
        sessions=sessions[:SESSIONS_SHOWN],
    )


class PlayerHistory:
    """Records the sessions the player tracker reports and reads them back.

    A `SessionRecorder` for the tracker. `joined`, `left` and `all_left` run on the event
    loop and only queue work; a fault on the worker thread is logged and goes no further.
    """

    def __init__(
        self,
        store: PlayerHistoryStore,
        *,
        is_running: Callable[[], bool],
        now: Callable[[], datetime] = _utc_now,
        heartbeat: float = HEARTBEAT_SECONDS,
    ) -> None:
        self._store = store
        self._is_running = is_running
        self._now = now
        self._heartbeat = heartbeat
        # The thread starts with the first report or read, and ends with this object
        self._worker = ThreadPoolExecutor(max_workers=1, thread_name_prefix="player-history")
        self._reports: deque[Report] = deque()
        self._online: set[str] = set()
        self._next_beat: asyncio.TimerHandle | None = None
        self._used = False
        self._closed = False

    def joined(self, name: str) -> None:
        """A player joined. Nothing while they are online, or once the game has ended:
        its last lines can still be read after its exit closed every session, and nothing
        would close a session opened then."""
        key = name.casefold()
        if self._closed or key in self._online or not self._is_running():
            return
        self._online.add(key)
        self._report("joined", name)
        self._schedule_beat()

    def left(self, name: str) -> None:
        """A player left."""
        key = name.casefold()
        if key not in self._online:
            return
        self._online.discard(key)
        self._report("left", name)

    def all_left(self) -> None:
        """The game stopped, exited, crashed or is about to start: nobody is online."""
        if not self._online:
            return
        self._online.clear()
        self._report("all_left")

    async def read(self) -> HistoryView:
        """Everything recorded, including what was reported before this call."""
        self._used = True
        now = self._stamp()
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(self._worker, self._view, now)

    async def close(self, timeout: float = CLOSE_TIMEOUT_SECONDS) -> None:
        """End every open session and wait, at most `timeout` seconds, for the last write.

        Nothing is recorded afterwards. Never raises for a failed or slow write: the last
        "alive" time in the file then ends the sessions at the next start.
        """
        self.all_left()
        self._closed = True
        if self._next_beat is not None:
            self._next_beat.cancel()
            self._next_beat = None
        if not self._used:
            return
        # wait, not wait_for: a timeout must not cancel the write
        last = asyncio.wrap_future(self._worker.submit(self._drain))
        _, late = await asyncio.wait([last], timeout=timeout)
        if late:
            logger.warning("player_history_close_timed_out", timeout=timeout)

    def _stamp(self) -> datetime:
        """Now, in whole seconds, so that a total is the sum of the sessions shown."""
        return self._now().replace(microsecond=0)

    def _report(self, kind: Literal["joined", "left", "all_left", "alive"], name: str = "") -> None:
        self._used = True
        self._reports.append(Report(kind=kind, at=self._stamp(), name=name))
        self._worker.submit(self._drain)

    def _schedule_beat(self) -> None:
        if self._next_beat is None:
            loop = asyncio.get_running_loop()
            self._next_beat = loop.call_later(self._heartbeat, self._beat)

    def _beat(self) -> None:
        """Save that the manager is alive, as long as someone is online."""
        self._next_beat = None
        if self._online:
            self._schedule_beat()
            self._report("alive")

    def _drain(self) -> None:
        """On the worker thread: record everything reported so far, with one save."""
        reports: list[Report] = []
        while self._reports:
            reports.append(self._reports.popleft())
        try:
            self._store.apply(reports, reports[-1].at if reports else self._stamp())
        except Exception as e:
            # Only the type: the text could quote a name (ADR-1 decision 5)
            logger.error("player_history_error", error_type=type(e).__name__)

    def _view(self, now: datetime) -> HistoryView:
        self._drain()
        return self._store.view(now)
