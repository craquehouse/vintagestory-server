"""Players online, counted from the game's join and leave lines (Epic 22 ADR-1)."""

import re
from collections.abc import Callable
from typing import Protocol

import structlog

logger = structlog.get_logger()

# The game's Logger.Event lines, from the maintainer's v1.22.7 sample (Story 22.1, Task 6.4):
# the console (stdout, which the tracker reads) tags them "[Server Event]", server-main.log
# tags them "[Event]"; both are accepted. Nothing but a timestamp (no "[") comes before the
# tag. A chat line carries its own tag first, so it never matches.
_EVENT_PREFIX = re.compile(r"^[^\[]*\[(?:Server )?Event\] (?P<message>.+)$")

# The VintagestoryLib.dll v1.22.7 literals, anchored at the end of the message.
_JOIN = re.compile(r"^(?P<name>.+) \S+ joins\.$")  # '{0} {1} joins.'
_LEAVE = re.compile(r"^Player (?P<name>.+) left\.$")  # 'Player {0} left.'
_REJOIN = re.compile(r"^(?P<name>.+) joined again, killing previous client\.$")


class SessionRecorder(Protocol):
    """Told who joins and leaves (Story 30.1, Epic 30 ADR-2). Never given an address."""

    def joined(self, name: str) -> None: ...

    def left(self, name: str) -> None: ...

    def all_left(self) -> None: ...


class PlayerTracker:
    """The set of player names online. Names leave this class only for the recorder.

    Logging carries counts only: no line at any level holds a player name, a player
    address or the game line (Story 22.1, "What is logged").
    """

    def __init__(self, recorder: SessionRecorder | None = None) -> None:
        self._online: set[str] = set()
        self._recorder = recorder

    @property
    def count(self) -> int:
        """The number of names in the set, whatever the game state."""
        return len(self._online)

    def observe(self, line: str) -> None:
        """Update the set from one game output line; any other line changes nothing."""
        prefixed = _EVENT_PREFIX.match(line)
        if prefixed is None:
            return
        message = prefixed.group("message")

        rejoined = _REJOIN.match(message)
        if rejoined is not None:
            self._join(rejoined.group("name"))
            return

        joined = _JOIN.match(message)
        if joined is not None:
            self._join(joined.group("name"))
            return

        left = _LEAVE.match(message)
        if left is not None:
            self._leave(left.group("name"))

    def is_online(self, name: str) -> bool:
        """Whether a player of this name is online, in any letter case (Story 27.5).

        The answer only, not the set.
        """
        folded = name.casefold()
        return any(online.casefold() == folded for online in self._online)

    def reset(self) -> None:
        """Empty the set: the game started, stopped or exited."""
        previous_count = len(self._online)
        self._online.clear()
        if self._recorder is not None:
            self._tell(self._recorder.all_left)
        logger.debug("players_reset", previous_count=previous_count)

    def _join(self, name: str) -> None:
        if name in self._online:
            logger.debug("player_join_ignored", reason="already_online", count=self.count)
            return
        self._online.add(name)
        logger.debug("player_joined", count=self.count)
        if self._recorder is not None:
            self._tell(self._recorder.joined, name)

    def _leave(self, name: str) -> None:
        if name not in self._online:
            logger.debug("player_leave_ignored", reason="not_online", count=self.count)
            return
        self._online.discard(name)
        logger.debug("player_left", count=self.count)
        if self._recorder is not None:
            self._tell(self._recorder.left, name)

    def _tell[*Args](self, report: Callable[[*Args], None], *args: *Args) -> None:
        """Report to the recorder; its fault never reaches the count, the console capture
        or the stop and start that call `reset` (Epic 30 ADR-2 decision 1)."""
        try:
            report(*args)
        except Exception as e:
            logger.warning("player_recorder_error", error_type=type(e).__name__)
