"""One private note per player, in the manager's own state (Story 30.2)."""

import asyncio
import json
import logging
import os
import stat
import threading
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient
from structlog.testing import capture_logs
from test_players_bans import BANNED, UNBANNED, ban_entry, write_bans
from test_players_whitelist import REMOVED, FakeGame, entry, write_whitelist

from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.routers.players import get_player_access
from vintagestory_api.services import player_notes
from vintagestory_api.services.console_replies import ConsoleReplyWatcher
from vintagestory_api.services.player_access import PlayerAccessService
from vintagestory_api.services.player_notes import (
    NOTE_TEXT_MAX,
    PlayerNoteInvalidError,
    PlayerNotes,
    PlayerRecordsInvalidError,
    PlayerRecordsWriteError,
)

UID = "HomHcj0+AX3S1TMF/raEwlLD"
NAME = "Secretname"
TEXT = "Real name: Jo Doe.\nBanned for griefing <b>twice</b>."
START = datetime(2026, 12, 13, 15, 0, 0, 123456, tzinfo=UTC)

UNREADABLE = {
    "not JSON": b"{nope",
    "empty": b"",
    "cut short": b'{"version": 1, "notes": {"' + UID.encode(),
    "another shape": b"[]",
    "no version": b'{"notes": {}}',
    "newer version": b'{"version": 2, "notes": {}}',
    "not UTF-8": b'{"version": 1, "notes": {"\xff": null}}',
    "a field of a later version": json.dumps(
        {
            "version": 1,
            "notes": {
                UID: {
                    "name": NAME,
                    "text": TEXT,
                    "updated_at": "2026-12-13T15:00:00Z",
                    "author": "x",
                }
            },
        }
    ).encode(),
}


class Clock:
    def __init__(self) -> None:
        self.time = START

    def __call__(self) -> datetime:
        return self.time


@pytest.fixture
def state_dir(tmp_path: Path) -> Path:
    directory = tmp_path / "vsmanager" / "state"
    directory.mkdir(parents=True)
    return directory


@pytest.fixture
def path(state_dir: Path) -> Path:
    return state_dir / "players" / "notes.json"


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def notes(state_dir: Path, clock: Clock) -> PlayerNotes:
    return PlayerNotes(state_dir, now=clock)


def write_file(path: Path, data: bytes) -> None:
    path.parent.mkdir(exist_ok=True)
    path.write_bytes(data)


def fail_replace(*_: object) -> None:
    raise OSError(28, "No space left on device")


class TestSaving:
    def test_no_file_is_no_notes(self, notes: PlayerNotes, path: Path) -> None:
        assert notes.all() == []
        assert not path.parent.exists()

    def test_a_note_is_kept(self, notes: PlayerNotes, state_dir: Path) -> None:
        saved = notes.save(UID, NAME, TEXT)

        assert saved is not None
        assert (saved.uid, saved.name, saved.text) == (UID, NAME, TEXT)
        assert saved.updated_at == START.replace(microsecond=0)
        # Another store reads it from the disk, as after a restart of the manager
        assert PlayerNotes(state_dir).all() == [saved]

    def test_only_the_manager_can_read_the_file(self, notes: PlayerNotes, path: Path) -> None:
        notes.save(UID, NAME, TEXT)
        notes.save(UID, NAME, "again")

        assert stat.S_IMODE(path.stat().st_mode) == 0o600
        assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700
        assert [p.name for p in path.parent.iterdir()] == ["notes.json"]

    def test_a_change_replaces_text_name_and_time(self, notes: PlayerNotes, clock: Clock) -> None:
        notes.save(UID, "old", "old")
        clock.time += timedelta(hours=1)
        changed = notes.save(UID, "new", "new")

        assert notes.all() == [changed]
        assert changed is not None
        assert (changed.name, changed.text) == ("new", "new")
        assert changed.updated_at == START.replace(microsecond=0) + timedelta(hours=1)

    def test_the_same_text_keeps_its_time(self, notes: PlayerNotes, clock: Clock) -> None:
        first = notes.save(UID, "old", TEXT)
        clock.time += timedelta(hours=1)
        renamed = notes.save(UID, "new", TEXT)

        assert first is not None and renamed is not None
        assert renamed.updated_at == first.updated_at
        assert notes.all() == [renamed]
        assert renamed.name == "new"

    @pytest.mark.parametrize("text", ["", "  \n\t\r\n "])
    def test_an_empty_text_removes_only_this_note(self, notes: PlayerNotes, text: str) -> None:
        notes.save(UID, NAME, TEXT)
        other = notes.save("other", "other", "kept")

        assert notes.save(UID, NAME, text) is None
        assert notes.all() == [other]

    def test_removing_no_note_writes_nothing(self, notes: PlayerNotes, path: Path) -> None:
        assert notes.save(UID, NAME, "") is None
        assert not path.exists()

    def test_notes_are_listed_by_name(self, notes: PlayerNotes) -> None:
        for uid, name in (("1", "zed"), ("2", "Bob"), ("3", "alice")):
            notes.save(uid, name, "x")

        assert [n.name for n in notes.all()] == ["alice", "Bob", "zed"]


class TestLimits:
    @pytest.mark.parametrize(
        "text",
        [
            "a" * NOTE_TEXT_MAX,
            "é" * NOTE_TEXT_MAX,
            "\N{GRINNING FACE}" * NOTE_TEXT_MAX,
            "a\r\n" * (NOTE_TEXT_MAX // 2),
        ],
        ids=["ascii", "two bytes", "four bytes", "line endings count once"],
    )
    def test_characters_are_counted(self, notes: PlayerNotes, text: str) -> None:
        saved = notes.save(UID, NAME, text)

        assert saved is not None
        assert saved.text == text.replace("\r\n", "\n")
        assert len(saved.text) == NOTE_TEXT_MAX
        assert notes.all() == [saved]

    def test_one_character_more_is_refused(self, notes: PlayerNotes, path: Path) -> None:
        with pytest.raises(PlayerNoteInvalidError, match="at most 2000 characters"):
            notes.save(UID, NAME, "a" * (NOTE_TEXT_MAX + 1))
        assert not path.exists()

    @pytest.mark.parametrize(
        "character", ["\x00", "\x07", "\x1b", "\x1f", "\x7f", "\x85", "\x0b", "\r", "\ud83d"]
    )
    def test_control_characters_are_refused(self, notes: PlayerNotes, character: str) -> None:
        # Also alone: Python counts some control characters as white space, so as blank
        for text in (f"a{character}b", character):
            with pytest.raises(PlayerNoteInvalidError, match="no control characters"):
                notes.save(UID, NAME, text)
        assert notes.all() == []

    @pytest.mark.parametrize(
        "text",
        [
            "  indented\n\n\tby a tab  \n",
            '<script>alert(1)</script> **bold** & "quoted" \\n',
            "family: \U0001f468‍\U0001f469‍\U0001f467, می‌خواهم",
        ],
        ids=["white space", "markup", "joiners"],
    )
    def test_text_comes_back_as_typed(self, notes: PlayerNotes, text: str) -> None:
        notes.save(UID, NAME, text)

        assert [n.text for n in notes.all()] == [text]

    @pytest.mark.parametrize(
        ("uid", "name"),
        [
            ("", NAME),
            ("a b", NAME),
            ("a\n", NAME),
            ("\ud83d", NAME),
            ("a" * 101, NAME),
            (UID, ""),
            (UID, "  "),
            (UID, "a\x00"),
            (UID, "a" * 101),
        ],
    )
    def test_uid_and_name_are_checked(self, notes: PlayerNotes, uid: str, name: str) -> None:
        with pytest.raises(PlayerNoteInvalidError):
            notes.save(uid, name, TEXT)
        assert notes.all() == []


class TestUnreadableFile:
    @pytest.mark.parametrize("data", UNREADABLE.values(), ids=UNREADABLE.keys())
    @pytest.mark.parametrize("text", [TEXT, ""], ids=["save", "remove"])
    def test_it_is_never_overwritten(
        self, notes: PlayerNotes, path: Path, data: bytes, text: str
    ) -> None:
        write_file(path, data)

        with pytest.raises(PlayerRecordsInvalidError):
            notes.all()
        with pytest.raises(PlayerRecordsInvalidError):
            notes.save(UID, NAME, text)

        assert path.read_bytes() == data
        assert [p.name for p in path.parent.iterdir()] == ["notes.json"]

    def test_a_file_that_cannot_be_opened(self, notes: PlayerNotes, path: Path) -> None:
        path.mkdir(parents=True)

        with pytest.raises(PlayerRecordsInvalidError):
            notes.all()
        with pytest.raises(PlayerRecordsInvalidError):
            notes.save(UID, NAME, TEXT)
        assert path.is_dir()

    def test_a_repaired_file_works_again(self, notes: PlayerNotes, path: Path) -> None:
        write_file(path, b"{nope")
        with pytest.raises(PlayerRecordsInvalidError):
            notes.save(UID, NAME, TEXT)

        path.write_bytes(b'{"version": 1, "notes": {}}')

        assert notes.save(UID, NAME, TEXT) is not None

    def test_the_error_does_not_carry_the_files_text(self, notes: PlayerNotes, path: Path) -> None:
        write_file(path, UNREADABLE["a field of a later version"])

        with pytest.raises(PlayerRecordsInvalidError) as caught:
            notes.all()

        assert caught.value.__cause__ is None and caught.value.__context__ is None


class TestWriting:
    @pytest.mark.parametrize("step", ["open", "fsync", "replace"])
    def test_a_failed_write_changes_nothing(
        self, notes: PlayerNotes, path: Path, monkeypatch: pytest.MonkeyPatch, step: str
    ) -> None:
        first = notes.save(UID, NAME, TEXT)
        before = path.read_bytes()

        with monkeypatch.context() as patch:
            patch.setattr(os, step, fail_replace)
            for text in ("new", ""):
                with pytest.raises(PlayerRecordsWriteError):
                    notes.save(UID, NAME, text)

        assert path.read_bytes() == before
        assert notes.all() == [first]
        assert [p.name for p in path.parent.iterdir()] == ["notes.json"]

    def test_what_a_crash_left_is_replaced(self, notes: PlayerNotes, path: Path) -> None:
        write_file(path.with_name(".notes.json.tmp"), b"half a note")

        saved = notes.save(UID, NAME, TEXT)

        assert notes.all() == [saved]
        assert [p.name for p in path.parent.iterdir()] == ["notes.json"]

    def test_concurrent_changes_are_all_kept(self, state_dir: Path) -> None:
        """Each request has a store of its own, so the lock is not the instance's."""

        def save(i: int) -> None:
            PlayerNotes(state_dir).save(f"u{i}", f"n{i}", "x")

        with ThreadPoolExecutor(8) as pool:
            list(pool.map(save, range(40)))

        assert {n.uid for n in PlayerNotes(state_dir).all()} == {f"u{i}" for i in range(40)}

    async def test_a_cancelled_request_still_holds_the_next_one_back(
        self, state_dir: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        started, go_on = threading.Event(), threading.Event()
        replace = os.replace

        def slow_replace(source: Path, target: Path) -> None:
            if not started.is_set():
                started.set()
                go_on.wait(5)
            replace(source, target)

        monkeypatch.setattr(os, "replace", slow_replace)
        first = asyncio.create_task(asyncio.to_thread(PlayerNotes(state_dir).save, "1", "a", "x"))
        assert await asyncio.to_thread(started.wait, 5)
        first.cancel()
        with pytest.raises(asyncio.CancelledError):
            await first
        second = asyncio.create_task(asyncio.to_thread(PlayerNotes(state_dir).save, "2", "b", "y"))
        await asyncio.sleep(0.05)
        assert not second.done()
        go_on.set()
        await second

        assert [n.uid for n in PlayerNotes(state_dir).all()] == ["1", "2"]


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    settings = Settings(
        api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY, data_dir=tmp_path
    )
    app.dependency_overrides[get_settings] = lambda: settings
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


ADMIN = {"X-API-Key": TEST_ADMIN_KEY}
MONITOR = {"X-API-Key": TEST_MONITOR_KEY}
URL = "/api/v1alpha1/players/notes"


def body(**changes: Any) -> dict[str, Any]:
    return {"uid": UID, "name": NAME, "text": TEXT, **changes}


def private(text: str) -> bool:
    return not any(part in text for part in (UID, NAME, "Jo Doe", "griefing"))


class TestRoutes:
    def test_save_read_and_remove(self, client: TestClient) -> None:
        """No game process exists in this test: notes need none (FR393)."""
        saved = client.put(URL, headers=ADMIN, json=body(text="one\r\ntwo"))

        assert saved.status_code == 200
        note = saved.json()["data"]["note"]
        assert {**note, "updated_at": None} == {
            "uid": UID,
            "name": NAME,
            "text": "one\ntwo",
            "updated_at": None,
        }
        assert note["updated_at"].endswith("Z")
        assert datetime.fromisoformat(note["updated_at"]).utcoffset() == timedelta(0)

        listed = client.get(URL, headers=ADMIN)
        assert listed.status_code == 200
        assert listed.json() == {"status": "ok", "data": {"notes": [note]}}

        removed = client.put(URL, headers=ADMIN, json=body(text=" "))
        assert removed.status_code == 200
        assert removed.json() == {"status": "ok", "data": {"note": None}}
        assert client.get(URL, headers=ADMIN).json()["data"] == {"notes": []}

        for response in (saved, listed, removed):
            assert response.headers["cache-control"] == "no-store"

    @pytest.mark.parametrize(("headers", "status"), [(MONITOR, 403), ({}, 401)])
    def test_only_an_admin(
        self, client: TestClient, path: Path, headers: dict[str, str], status: int
    ) -> None:
        client.put(URL, headers=ADMIN, json=body())
        before = path.read_bytes()

        for response in (
            client.get(URL, headers=headers),
            client.put(URL, headers=headers, json=body(text="changed")),
            client.put(URL, headers=headers, json=body(text="")),
            # Refused for the key, not for a body the caller may not send anyway
            client.put(URL, headers=headers, content=b"{nope"),
            client.put(URL, headers=headers, json={}),
        ):
            assert response.status_code == status
            assert private(response.text)
        assert path.read_bytes() == before

    @pytest.mark.parametrize(
        "content",
        [
            json.dumps(body(text=TEXT * 100)),
            json.dumps(body(text=TEXT + "\x00")),
            json.dumps(body(text=TEXT + "\ud83d")),
            json.dumps(body(text=[TEXT])),
            json.dumps(body(text={"a": TEXT})),
            json.dumps(body(text=None)),
            json.dumps(body(uid=[UID])),
            json.dumps(body(uid=UID * 10)),
            json.dumps(body(name={"a": NAME})),
            json.dumps(body(name=NAME + "\n")),
            json.dumps({"uid": UID, "name": NAME, "note": TEXT}),
            json.dumps({"name": NAME, "text": TEXT}),
            json.dumps([body()]),
            json.dumps(TEXT),
            json.dumps(body())[:-5],
            json.dumps(body()).encode("utf-16"),
            b"",
        ],
        ids=[
            "too long",
            "control character",
            "half a surrogate pair",
            "text in a list",
            "text in an object",
            "null text",
            "uid in a list",
            "uid too long",
            "name in an object",
            "name with a line break",
            "misspelled field",
            "no uid",
            "a list",
            "a string",
            "cut short",
            "not UTF-8",
            "no body",
        ],
    )
    def test_a_refusal_repeats_nothing(
        self,
        client: TestClient,
        path: Path,
        capsys: pytest.CaptureFixture[str],
        caplog: pytest.LogCaptureFixture,
        content: str | bytes,
    ) -> None:
        caplog.set_level(logging.DEBUG)

        response = client.put(
            URL, headers={**ADMIN, "Content-Type": "application/json"}, content=content
        )

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "PLAYER_NOTE_INVALID"
        assert response.headers["cache-control"] == "no-store"
        output = capsys.readouterr()
        for text in (response.text, output.out, output.err, caplog.text):
            assert private(text)
        assert not path.exists()

    @pytest.mark.parametrize("data", UNREADABLE.values(), ids=UNREADABLE.keys())
    def test_an_unreadable_file(self, client: TestClient, path: Path, data: bytes) -> None:
        write_file(path, data)

        for response in (
            client.get(URL, headers=ADMIN),
            client.put(URL, headers=ADMIN, json=body()),
        ):
            assert response.status_code == 502
            assert response.json()["detail"]["code"] == "PLAYER_RECORDS_INVALID"
            assert private(response.text)
            assert str(path) not in response.text
        assert path.read_bytes() == data

    def test_a_failed_write(
        self, client: TestClient, path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        client.put(URL, headers=ADMIN, json=body())
        before = path.read_bytes()
        monkeypatch.setattr(os, "replace", fail_replace)

        response = client.put(URL, headers=ADMIN, json=body(text="changed"))

        assert response.status_code == 500
        assert response.json()["detail"]["code"] == "PLAYER_RECORDS_WRITE_FAILED"
        assert private(response.text)
        assert path.read_bytes() == before

    def test_the_note_survives_a_ban_and_an_unban(self, client: TestClient, tmp_path: Path) -> None:
        """Through the same routes the web UI uses (FR394)."""
        playerdata = tmp_path / "serverdata" / "Playerdata"
        write_bans(playerdata, [])
        game = FakeGame(ConsoleReplyWatcher(), playerdata / "playersbanned.json")
        access = PlayerAccessService(
            game.replies,
            game.send,
            playerdata_dir=playerdata,
            is_ready=lambda: True,
            timeout=0.5,
            file_wait=0.5,
        )
        app.dependency_overrides[get_player_access] = lambda: access
        saved = client.put(URL, headers=ADMIN, json=body()).json()["data"]["note"]

        game.reply, game.writes = BANNED, [ban_entry(NAME)]
        bans = URL.replace("notes", "bans")
        assert client.post(bans, headers=ADMIN, json={"name": NAME}).status_code == 200
        game.reply, game.writes = UNBANNED, []
        assert client.delete(f"{bans}/{NAME}", headers=ADMIN).json()["data"]["changed"] is True

        assert client.get(URL, headers=ADMIN).json()["data"] == {"notes": [saved]}
        assert not any("Jo Doe" in command for command in game.sent)

    def test_the_note_survives_a_removal_from_the_whitelist(
        self, client: TestClient, tmp_path: Path
    ) -> None:
        playerdata = tmp_path / "serverdata" / "Playerdata"
        write_whitelist(playerdata, [entry(NAME)])
        game = FakeGame(ConsoleReplyWatcher(), playerdata / "playerswhitelisted.json")
        access = PlayerAccessService(
            game.replies,
            game.send,
            playerdata_dir=playerdata,
            is_ready=lambda: True,
            timeout=0.5,
            file_wait=0.5,
        )
        app.dependency_overrides[get_player_access] = lambda: access
        saved = client.put(URL, headers=ADMIN, json=body()).json()["data"]["note"]

        game.reply, game.writes = REMOVED, []
        whitelist = URL.replace("notes", "whitelist")
        removed = client.delete(f"{whitelist}/{NAME}", headers=ADMIN)
        assert removed.json()["data"]["changed"] is True

        assert client.get(URL, headers=ADMIN).json()["data"] == {"notes": [saved]}

    def test_the_schema_describes_the_body(self) -> None:
        operation = app.openapi()["paths"][URL]["put"]

        schema = operation["requestBody"]["content"]["application/json"]["schema"]
        assert set(schema["required"]) == {"uid", "name", "text"}


class TestLogging:
    def test_no_note_name_or_uid_is_logged(
        self,
        client: TestClient,
        path: Path,
        monkeypatch: pytest.MonkeyPatch,
        caplog: pytest.LogCaptureFixture,
    ) -> None:
        """Every outcome, at every level, from structlog and from the standard library."""
        caplog.set_level(logging.DEBUG)
        headers = {**ADMIN, "Origin": "http://localhost:5173"}  # also the CORS log lines
        with capture_logs() as logs:
            client.put(URL, headers=headers, json=body())
            client.get(URL, headers=headers)
            client.put(URL, headers=headers, json=body(text=TEXT * 100))
            client.put(URL, headers=MONITOR, json=body())
            client.put(URL, json=body())
            with monkeypatch.context() as patch:
                patch.setattr(os, "replace", fail_replace)
                client.put(URL, headers=headers, json=body(text=TEXT + "!"))
            client.put(URL, headers=headers, json=body(text=""))
            path.write_bytes(UNREADABLE["a field of a later version"])
            client.get(URL, headers=headers)
            client.put(URL, headers=headers, json=body())

        assert {
            "player_note_saved",
            "player_note_removed",
            "player_notes_write_failed",
            "player_notes_unreadable",
        } <= {line["event"] for line in logs}
        assert private(repr(logs))
        assert private(caplog.text)

    def test_a_directory_that_cannot_be_synced_is_no_failure(
        self, notes: PlayerNotes, path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The new file is in place by then; only its durability is in doubt."""
        open_file = os.open

        def open_no_directory(target: Path, flags: int, mode: int = 0o777) -> int:
            if Path(target).is_dir():
                raise OSError(22, "Invalid argument")
            return open_file(target, flags, mode)

        monkeypatch.setattr(player_notes.os, "open", open_no_directory)
        with capture_logs() as logs:
            saved = notes.save(UID, NAME, TEXT)

        assert notes.all() == [saved]
        assert "player_notes_directory_not_synced" in {line["event"] for line in logs}
        assert str(path.parent) not in repr(logs)
