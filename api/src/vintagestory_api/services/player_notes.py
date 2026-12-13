"""One private note per player, in the manager's own state (Epic 30 ADR-1, ADR-4).

Story 30.2: The API Keeps a Private Note per Player (FR393 to FR395)

The notes are in `vsmanager/state/players/notes.json`, keyed by player UID, so a note does
not depend on any list of the game. A file this version does not understand (damaged, or
from a newer manager) is never overwritten: reading and writing fail until it is repaired.

A note can hold a real name. No log line and no error message here holds a note's text, a
player's name or a UID. Validation errors repeat their input, so none is logged or chained.

The methods block on the disk: call them in a thread.
"""

from __future__ import annotations

import os
import threading
import unicodedata
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

import structlog
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

logger = structlog.get_logger()

PLAYERS_DIRNAME = "players"
NOTES_FILENAME = "notes.json"

NOTE_TEXT_MAX = 2000
"""The longest note, in characters (code points), counted after `\\r\\n` became `\\n`."""

IDENTITY_MAX = 100
"""The longest UID or name taken; the game's own are 24 and 16 characters."""

_ALLOWED_CONTROLS = frozenset({"\n", "\t"})
_FILE_MODE = 0o600
_DIRECTORY_MODE = 0o700

_WRITE_LOCK = threading.Lock()
"""Held for the whole of a change, read included, so no change is lost. A thread lock, not
an asyncio one: a request that is cancelled leaves its thread running, and the next change
must wait for that thread (ADR-1 decision 2)."""


class PlayerNoteInvalidError(Exception):
    """The note is not accepted; the message never repeats what was sent (422)."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class PlayerRecordsInvalidError(Exception):
    """The notes file cannot be read, or a newer manager wrote it; it is not touched (502)."""

    def __init__(self) -> None:
        self.message = (
            "The manager's player notes (vsmanager/state/players/notes.json) cannot be read. "
            "The file was not changed; repair it or move it away"
        )
        super().__init__(self.message)


class PlayerRecordsWriteError(Exception):
    """The change could not be saved; the notes are as they were (500)."""

    def __init__(self) -> None:
        self.message = "The player note could not be saved; the notes are unchanged"
        super().__init__(self.message)


class PlayerNote(BaseModel):
    """A player's note, with the name the player had when it was saved."""

    uid: str
    name: str
    text: str
    updated_at: datetime


class _StoredNote(BaseModel):
    """A note as stored; a field this version does not know makes the file unreadable,
    since rewriting the file would lose it."""

    model_config = ConfigDict(extra="forbid")

    name: str
    text: str
    updated_at: AwareDatetime


class _NotesFile(BaseModel):
    """The shape of `notes.json`: the notes by player UID."""

    model_config = ConfigDict(extra="forbid")

    version: Literal[1]
    notes: dict[str, _StoredNote] = Field(default_factory=dict[str, _StoredNote])


def _utc_now() -> datetime:
    return datetime.now(UTC)


class PlayerNotes:
    """The notes store (ADR-4)."""

    def __init__(self, state_dir: Path, *, now: Callable[[], datetime] = _utc_now) -> None:
        self._path = state_dir / PLAYERS_DIRNAME / NOTES_FILENAME
        self._now = now

    def all(self) -> list[PlayerNote]:
        """Every note, by name; none when the file does not exist.

        Raises:
            PlayerRecordsInvalidError: The file cannot be read.
        """
        notes = [_note(uid, stored) for uid, stored in self._load().notes.items()]
        return sorted(notes, key=lambda n: (n.name.casefold(), n.uid))

    def save(self, uid: str, name: str, text: str) -> PlayerNote | None:
        """Keep `text` as the player's note; an empty or blank text removes the note.

        Saving the text a note already has keeps its time of last change.

        Returns:
            The note as saved, or None when the player has none now.

        Raises:
            PlayerNoteInvalidError: The UID, the name or the text is not accepted.
            PlayerRecordsInvalidError: The file cannot be read; it is not changed.
            PlayerRecordsWriteError: The file could not be written; it is not changed.
        """
        _check_identity(uid, name)
        text = _note_text(text)
        with _WRITE_LOCK:
            file = self._load()
            before = file.notes.get(uid)
            if text.strip() == "":
                if before is None:
                    return None
                del file.notes[uid]
                self._write(file)
                logger.info("player_note_removed")
                return None
            if before is not None and before.text == text:
                after = _StoredNote(name=name, text=text, updated_at=before.updated_at)
            else:
                after = _StoredNote(
                    name=name,
                    text=text,
                    updated_at=self._now().astimezone(UTC).replace(microsecond=0),
                )
            if after != before:
                file.notes[uid] = after
                self._write(file)
                logger.info("player_note_saved")
            return _note(uid, after)

    def _load(self) -> _NotesFile:
        try:
            data = self._path.read_bytes()
        except FileNotFoundError:
            return _NotesFile(version=1)
        except OSError as e:
            # No str(e): it holds the absolute path
            logger.warning("player_notes_unreadable", error_type=type(e).__name__, errno=e.errno)
            raise PlayerRecordsInvalidError() from None
        try:
            return _NotesFile.model_validate_json(data)
        except ValidationError as e:
            logger.warning("player_notes_unreadable", error_type=type(e).__name__)
        # Outside the handler: the ValidationError repeats the file's text, so it is not chained
        raise PlayerRecordsInvalidError()

    def _write(self, file: _NotesFile) -> None:
        """Replace the notes file, durably; call with `_WRITE_LOCK` held."""
        directory = self._path.parent
        data = file.model_dump_json(indent=2).encode("utf-8")
        try:
            created = not directory.is_dir()
            directory.mkdir(parents=True, exist_ok=True, mode=_DIRECTORY_MODE)
            _replace_file(self._path, data)
        except OSError as e:
            logger.error("player_notes_write_failed", error_type=type(e).__name__, errno=e.errno)
            raise PlayerRecordsWriteError() from None
        _sync_directory(directory)
        if created:
            _sync_directory(directory.parent)


def _note(uid: str, stored: _StoredNote) -> PlayerNote:
    return PlayerNote(uid=uid, name=stored.name, text=stored.text, updated_at=stored.updated_at)


def _check_identity(uid: str, name: str) -> None:
    """A UID is one word and a name is not blank, both printable and of sane length."""
    if not 1 <= len(uid) <= IDENTITY_MAX or not uid.isprintable() or " " in uid:
        raise PlayerNoteInvalidError(
            f"A player UID has 1 to {IDENTITY_MAX} printable characters without spaces"
        )
    if len(name) > IDENTITY_MAX or not name.isprintable() or name.strip() == "":
        raise PlayerNoteInvalidError(
            f"A player name has 1 to {IDENTITY_MAX} printable characters and is not blank"
        )


def _note_text(text: str) -> str:
    """The text to keep: as typed, with `\\r\\n` as `\\n`."""
    text = text.replace("\r\n", "\n")
    if len(text) > NOTE_TEXT_MAX:
        raise PlayerNoteInvalidError(f"A player note has at most {NOTE_TEXT_MAX} characters")
    # Cs: half of a surrogate pair, which is no character and cannot be stored as UTF-8
    if any(unicodedata.category(c) in ("Cc", "Cs") and c not in _ALLOWED_CONTROLS for c in text):
        raise PlayerNoteInvalidError(
            "A player note is plain text: no control characters except line breaks and tabs"
        )
    return text


def _replace_file(path: Path, data: bytes) -> None:
    """Write through a temporary file in the same directory, then replace.

    The temporary name is fixed, as there is one writer: what a crash leaves behind holds
    private text, and the next write removes it.
    """
    temp = path.with_name(f".{path.name}.tmp")
    try:
        temp.unlink(missing_ok=True)
        fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, _FILE_MODE)
        with open(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
    except OSError:
        temp.unlink(missing_ok=True)
        raise


def _sync_directory(directory: Path) -> None:
    """Make a create or replace in `directory` durable; a failure is logged.

    The new file is in place by then, so it is no reason to report the change as failed.
    """
    try:
        fd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    except OSError as e:
        logger.warning("player_notes_directory_not_synced", errno=e.errno)
