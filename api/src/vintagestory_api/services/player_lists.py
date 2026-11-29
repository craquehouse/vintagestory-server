"""The game's player lists, read from its files (Epic 27 ADR-3, ADR-5).

Story 27.2: The Whitelist Can Be Read and Changed Through the API

The game keeps the whitelist and the bans in `serverdata/Playerdata/` as JSON arrays and
overwrites them from memory about a second after each change (ADR-2's findings). The
manager only reads them; changes go through the running game (`PlayerAccessService`).

An entry, as game 1.22.7 writes it:

    {"PlayerUID": "...", "PlayerName": "CraqueHead",
     "UntilDate": "2076-11-29T18:49:19.6517611+00:00", "Reason": null,
     "IssuedByPlayerName": "Console"}

`PlayerName` keeps the case it was typed in; the game matches players by UID.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import TypeVar

import structlog
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, field_validator

logger = structlog.get_logger()

PLAYERDATA_DIRNAME = "Playerdata"
WHITELIST_FILENAME = "playerswhitelisted.json"
BANS_FILENAME = "playersbanned.json"
PLAYERDATA_FILENAME = "playerdata.json"

PERMANENT_AFTER = timedelta(days=36525)
"""An entry ending more than about 100 years ahead is shown as permanent."""


class PlayerListEntry(BaseModel):
    """One entry of the whitelist or the bans; fields the manager does not use are ignored."""

    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    uid: str = Field(alias="PlayerUID")
    name: str = Field(alias="PlayerName")
    until: datetime | None = Field(default=None, alias="UntilDate")
    reason: str | None = Field(default=None, alias="Reason")

    @field_validator("until")
    @classmethod
    def _aware(cls, until: datetime | None) -> datetime | None:
        """The game writes an offset; a date without one (a hand edit) is read as UTC, so
        comparing it never fails (Story 27.4 review M1)."""
        if until is not None and until.tzinfo is None:
            return until.replace(tzinfo=UTC)
        return until

    def permanent(self, now: datetime) -> bool:
        """Whether the entry lasts for good: no end, or one more than 100 years ahead
        (`/hardban` and the manager's permanent ban give 1000 years)."""
        return self.until is None or self.until > now + PERMANENT_AFTER

    def expired(self, now: datetime) -> bool:
        """Whether the entry no longer applies (the game refuses an expired whitelist
        entry: "Your whitelist entry has expired")."""
        return self.until is not None and self.until <= now


_ENTRIES = TypeAdapter(list[PlayerListEntry])

T = TypeVar("T", bound=BaseModel)


class PlayerDataEntry(BaseModel):
    """One player the game knows, from `playerdata.json` (Story 27.5, ADR-8).

    `LastJoinDate` is the game's local time as it writes it (`11/19/2026 17:32`), null
    for a player who was only whitelisted or banned and never joined (ADR-2's findings).
    """

    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    uid: str = Field(alias="PlayerUID")
    name: str | None = Field(default=None, alias="LastKnownPlayername")
    last_joined: str | None = Field(default=None, alias="LastJoinDate")


_PLAYERDATA = TypeAdapter(list[PlayerDataEntry])


class PlayerFileInvalidError(Exception):
    """A player list file could not be read or is not the game's format (502)."""

    def __init__(self, filename: str) -> None:
        super().__init__(f"The game's {filename} could not be read")
        self.filename = filename


def _utc_now() -> datetime:
    return datetime.now(UTC)


class PlayerListFile:
    """One of the game's player list files."""

    def __init__(
        self, playerdata_dir: Path, filename: str, *, now: Callable[[], datetime] = _utc_now
    ) -> None:
        self._path = playerdata_dir / filename
        self._filename = filename
        self._now = now

    @property
    def path(self) -> Path:
        return self._path

    def now(self) -> datetime:
        return self._now()

    def modified(self) -> int | None:
        """The file's modification time in nanoseconds; None when there is no file."""
        try:
            return self._path.stat().st_mtime_ns
        except OSError:
            return None

    def entries(self) -> list[PlayerListEntry]:
        """The entries; none when the file does not exist.

        Raises:
            PlayerFileInvalidError: The file cannot be read or is not a list of entries.
        """
        return self._validated(_ENTRIES)

    def players(self) -> list[PlayerDataEntry]:
        """`playerdata.json`'s players; none when the file does not exist (Story 27.5).

        Raises:
            PlayerFileInvalidError: The file cannot be read or is not a list of players.
        """
        return self._validated(_PLAYERDATA)

    def _validated(self, adapter: TypeAdapter[list[T]]) -> list[T]:
        try:
            return adapter.validate_python(self._load())
        except ValidationError as e:
            logger.warning("player_file_invalid", file=self._filename, error_type=type(e).__name__)
            raise PlayerFileInvalidError(self._filename) from e

    def _load(self) -> object:
        """The file's JSON; an empty list when there is no file."""
        try:
            text = self._path.read_text(encoding="utf-8-sig")
        except FileNotFoundError:
            return []
        except (OSError, UnicodeDecodeError) as e:
            # No str(e): it holds the absolute path (Story 22.4)
            logger.warning(
                "player_file_unreadable", file=self._filename, error_type=type(e).__name__
            )
            raise PlayerFileInvalidError(self._filename) from e
        try:
            return json.loads(text)
        except ValueError as e:
            logger.warning("player_file_invalid", file=self._filename, error_type=type(e).__name__)
            raise PlayerFileInvalidError(self._filename) from e

    def find(self, name: str) -> PlayerListEntry | None:
        """The entry with this name, in any letter case; None when not listed."""
        folded = name.casefold()
        return next((e for e in self.entries() if e.name.casefold() == folded), None)
