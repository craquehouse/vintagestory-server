"""The worlds registry and the one-time move of main's state (Story 31.2, Epic 31 ADR-1)."""

from __future__ import annotations

import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from structlog.testing import capture_logs

from vintagestory_api.config import Settings
from vintagestory_api.services import world_registry
from vintagestory_api.services.world_registry import (
    MAIN_STATE_ITEMS,
    RegistryInvalidError,
    WorldNameInvalidError,
    check_name,
    move_main_state,
    new_registry,
    read_registry,
    write_registry,
)
from vintagestory_api.services.worlds import (
    MAIN_WORLD_ID,
    active_world,
    current_registry,
    main_world_name,
    prepare_worlds,
    registry_invalid_reason,
    registry_path,
)

T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)
T1 = datetime(2026, 12, 18, 16, 0, tzinfo=UTC)


def _settings(tmp_path: Path) -> Settings:
    return Settings(data_dir=tmp_path)


def _world(world_id: str, name: str, **changes: Any) -> dict[str, Any]:
    world: dict[str, Any] = {
        "id": world_id,
        "name": name,
        "state": "ready",
        "error": None,
        "created_at": "2026-12-18T15:00:00Z",
        "source": {"start_from": "blank", "world_id": None},
        "size_bytes": None,
        "size_at": None,
    }
    world.update(changes)
    return world


def _registry_json(**changes: Any) -> dict[str, Any]:
    raw: dict[str, Any] = {
        "version": 1,
        "active": "main",
        "primary": "main",
        "main_state_moved_at": "2026-12-18T15:00:00Z",
        "retired_ids": [],
        "worlds": [
            _world("main", "Main", source={"start_from": "existing", "world_id": None}),
            _world("test", "Test world"),
        ],
    }
    raw.update(changes)
    return raw


def _write_json(path: Path, raw: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(raw))


class TestCheckName:
    """ADR-1 decision 2: 1 to 64 characters, no control characters."""

    def test_a_name_is_stripped(self) -> None:
        assert check_name("  Spring 2026 ") == "Spring 2026"

    @pytest.mark.parametrize("name", ["", "   ", "x" * 65, "bad\nname", "tab\there", "\x00"])
    def test_a_bad_name_is_refused(self, name: str) -> None:
        with pytest.raises(WorldNameInvalidError):
            check_name(name)

    def test_sixty_four_characters_and_unicode_are_fine(self) -> None:
        assert check_name("é" * 64) == "é" * 64


class TestReadAndWrite:
    """ADR-1 decisions 1 and 6."""

    def test_no_file_is_none(self, tmp_path: Path) -> None:
        assert read_registry(tmp_path / "worlds.json") is None

    def test_a_written_registry_reads_back(self, tmp_path: Path) -> None:
        path = tmp_path / "worlds.json"
        registry = new_registry(T0)

        write_registry(path, registry)

        assert read_registry(path) == registry
        assert path.stat().st_mode & 0o777 == 0o600
        assert json.loads(path.read_text())["worlds"][0]["created_at"] == "2026-12-18T15:00:00Z"

    def test_a_new_registry_has_main_active_and_primary(self) -> None:
        registry = new_registry(T0)

        assert registry.active == registry.primary == MAIN_WORLD_ID
        assert [(w.id, w.name, w.state) for w in registry.worlds] == [("main", "Main", "ready")]
        assert registry.worlds[0].source.start_from == "existing"
        assert registry.main_state_moved_at is None
        assert registry.retired_ids == []

    @pytest.mark.parametrize(
        ("changes", "reason"),
        [
            ({"version": 2}, "newer version 2"),
            ({"version": 3, "worlds": "a later shape"}, "newer version 3"),
            ({"active": "nowhere"}, "active world not listed"),
            ({"primary": "nowhere"}, "primary world not listed"),
            ({"worlds": []}, "no worlds"),
            ({"retired_ids": ["test"]}, "retired id in use"),
            ({"extra": True}, "does not parse"),
        ],
    )
    def test_a_broken_registry_is_invalid(
        self, tmp_path: Path, changes: dict[str, Any], reason: str
    ) -> None:
        path = tmp_path / "worlds.json"
        _write_json(path, _registry_json(**changes))

        with pytest.raises(RegistryInvalidError) as caught:
            read_registry(path)

        assert caught.value.reason.startswith(reason)

    @pytest.mark.parametrize(
        ("worlds", "reason"),
        [
            ([_world("main", "Main"), _world("main", "Other")], "duplicate world id"),
            ([_world("main", "Main"), _world("Test", "Other")], "bad world id"),
            ([_world("main", "Main"), _world("../x", "Other")], "bad world id"),
            ([_world("main", "Main"), _world("test\n", "Other")], "bad world id"),
            ([_world("main", "Main"), _world("t", "main")], "duplicate world name"),
            ([_world("main", "Main"), _world("t", " padded")], "bad world name"),
            ([_world("main", "Main"), _world("t", "")], "bad world name"),
            (
                [
                    _world("main", "Main"),
                    _world("t", "T", source={"start_from": "existing", "world_id": None}),
                ],
                "only main is an existing world",
            ),
            ([_world("main", "Main", state="creating")], "active world not ready"),
        ],
    )
    def test_a_registry_that_breaks_a_rule_is_invalid(
        self, tmp_path: Path, worlds: list[dict[str, Any]], reason: str
    ) -> None:
        path = tmp_path / "worlds.json"
        _write_json(path, _registry_json(worlds=worlds))

        with pytest.raises(RegistryInvalidError) as caught:
            read_registry(path)

        assert caught.value.reason == reason

    def test_bad_json_is_invalid_and_its_text_is_not_in_the_reason(self, tmp_path: Path) -> None:
        path = tmp_path / "worlds.json"
        path.write_text('{"version": 1, "secret-looking text"')

        with pytest.raises(RegistryInvalidError) as caught:
            read_registry(path)

        assert "secret" not in caught.value.reason

    def test_a_failed_write_leaves_the_old_file(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        path = tmp_path / "worlds.json"
        write_registry(path, new_registry(T0))
        before = path.read_bytes()

        def fail(*_: object) -> None:
            raise OSError(28, "No space left on device")

        monkeypatch.setattr(os, "replace", fail)
        with pytest.raises(OSError):
            write_registry(path, new_registry(T1))

        assert path.read_bytes() == before
        assert sorted(p.name for p in tmp_path.iterdir()) == ["worlds.json"]

    def test_a_registry_that_breaks_a_rule_is_not_written(self, tmp_path: Path) -> None:
        path = tmp_path / "worlds.json"
        registry = new_registry(T0).model_copy(update={"active": "nowhere"})

        with pytest.raises(RegistryInvalidError):
            write_registry(path, registry)

        assert not path.exists()


def _fill_main_state(state_dir: Path) -> None:
    """Main's per-world state as a manager from before worlds left it, and the global files."""
    state_dir.mkdir(parents=True, exist_ok=True)
    (state_dir / "mods.json").write_text("{}")
    (state_dir / "mods" / "slug" / "1.0").mkdir(parents=True)
    (state_dir / "mods" / "slug" / "1.0" / "modinfo.json").write_text("{}")
    (state_dir / "mod-updates.json").write_text("{}")
    (state_dir / "config-history" / "serverconfig.json").mkdir(parents=True)
    (state_dir / "pending-config-edits.json").write_text("{}")
    (state_dir / "entity_spawning.json").write_text("{}")
    (state_dir / "players").mkdir()
    (state_dir / "players" / "history.json").write_text("{}")
    (state_dir / "players" / "notes.json").write_text("notes")
    (state_dir / "players" / "history.unreadable-1.json").write_text("old")
    (state_dir / "api-settings.json").write_text("{}")


class TestMoveMainState:
    """ADR-1 decision 5."""

    def test_every_per_world_item_moves_and_shared_files_stay(self, tmp_path: Path) -> None:
        state_dir, main_dir = tmp_path / "state", tmp_path / "worlds" / "main"
        _fill_main_state(state_dir)
        inode = (state_dir / "mods.json").stat().st_ino

        assert move_main_state(state_dir, main_dir) is True

        for item in MAIN_STATE_ITEMS:
            assert (main_dir / item).exists(), item
            assert not (state_dir / item).exists(), item
        # A rename, not a copy
        assert (main_dir / "mods.json").stat().st_ino == inode
        assert (main_dir / "mods" / "slug" / "1.0" / "modinfo.json").exists()
        assert (state_dir / "api-settings.json").exists()
        assert (state_dir / "players" / "notes.json").read_text() == "notes"
        assert (state_dir / "players" / "history.unreadable-1.json").exists()

    def test_missing_items_are_skipped(self, tmp_path: Path) -> None:
        state_dir, main_dir = tmp_path / "state", tmp_path / "worlds" / "main"
        state_dir.mkdir()
        (state_dir / "mods.json").write_text("{}")

        assert move_main_state(state_dir, main_dir) is True

        assert sorted(p.name for p in main_dir.iterdir()) == ["mods.json"]

    def test_when_both_exist_neither_is_touched(self, tmp_path: Path) -> None:
        state_dir, main_dir = tmp_path / "state", tmp_path / "worlds" / "main"
        _fill_main_state(state_dir)
        main_dir.mkdir(parents=True)
        (main_dir / "mods.json").write_text("newer")

        with capture_logs() as logs:
            done = move_main_state(state_dir, main_dir)

        assert done is False
        assert (state_dir / "mods.json").read_text() == "{}"
        assert (main_dir / "mods.json").read_text() == "newer"
        conflict = {"event": "worlds_state_move_conflict", "item": "mods.json"}
        assert any(log["log_level"] == "error" and conflict.items() <= log.items() for log in logs)
        # The other items still move
        assert (main_dir / "entity_spawning.json").exists()

    def test_an_interrupted_move_finishes_on_the_next_run(self, tmp_path: Path) -> None:
        state_dir, main_dir = tmp_path / "state", tmp_path / "worlds" / "main"
        _fill_main_state(state_dir)
        # Interrupted after the first two renames
        for item in MAIN_STATE_ITEMS[:2]:
            (main_dir / item).parent.mkdir(parents=True, exist_ok=True)
            (state_dir / item).rename(main_dir / item)

        assert move_main_state(state_dir, main_dir) is True

        for item in MAIN_STATE_ITEMS:
            assert (main_dir / item).exists(), item
            assert not (state_dir / item).exists(), item

    def test_a_second_run_moves_nothing(self, tmp_path: Path) -> None:
        state_dir, main_dir = tmp_path / "state", tmp_path / "worlds" / "main"
        _fill_main_state(state_dir)
        move_main_state(state_dir, main_dir)

        with capture_logs() as logs:
            assert move_main_state(state_dir, main_dir) is True

        assert [log for log in logs if log["event"].startswith("worlds_state")] == []


class TestPrepareWorlds:
    """Start-up: ADR-1 decisions 1, 5 and 6; AC 1, 7, 8."""

    def test_the_first_start_creates_the_registry_and_moves_main_state(
        self, tmp_path: Path
    ) -> None:
        settings = _settings(tmp_path)
        _fill_main_state(settings.state_dir)

        prepare_worlds(settings, now=lambda: T0)

        registry = read_registry(registry_path(settings))
        assert registry is not None
        assert registry.active == registry.primary == "main"
        assert registry.main_state_moved_at == T0
        main_state = tmp_path / "vsmanager" / "worlds" / "main"
        assert active_world(settings).state_dir == main_state
        assert (main_state / "mods.json").exists()
        assert (main_state / "players" / "history.json").exists()
        assert (settings.state_dir / "players" / "notes.json").exists()
        assert (settings.state_dir / "api-settings.json").exists()
        assert current_registry() == registry

    def test_a_start_interrupted_before_recording_finishes_the_move(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        _fill_main_state(settings.state_dir)
        # The registry was written, then the start stopped before the move
        write_registry(registry_path(settings), new_registry(T0))

        prepare_worlds(settings, now=lambda: T1)

        registry = read_registry(registry_path(settings))
        assert registry is not None
        assert registry.main_state_moved_at == T1
        assert not (settings.state_dir / "mods.json").exists()

    def test_a_recorded_move_is_not_run_again(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        prepare_worlds(settings, now=lambda: T0)
        # An older manager wrote main's mods.json in the old place afterwards
        (settings.state_dir / "mods.json").write_text("{}")

        prepare_worlds(settings, now=lambda: T1)

        assert (settings.state_dir / "mods.json").exists()
        registry = read_registry(registry_path(settings))
        assert registry is not None
        assert registry.main_state_moved_at == T0

    def test_a_move_with_a_conflict_is_not_recorded(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        _fill_main_state(settings.state_dir)
        main_state = active_world(settings).state_dir
        main_state.mkdir(parents=True)
        (main_state / "mods.json").write_text("newer")

        prepare_worlds(settings, now=lambda: T0)

        registry = read_registry(registry_path(settings))
        assert registry is not None
        assert registry.main_state_moved_at is None

    def test_a_restart_keeps_the_active_and_primary_worlds(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        _write_json(registry_path(settings), _registry_json(active="test", primary="test"))

        prepare_worlds(settings, now=lambda: T1)

        world = active_world(settings)
        assert world.id == "test"
        assert world.name == "Test world"
        assert world.data_dir == tmp_path / "worlds" / "test"
        assert world.data_dir.is_dir()
        registry = current_registry()
        assert registry is not None
        assert registry.primary == "test"

    @pytest.mark.parametrize(
        "text",
        [
            "not json",
            json.dumps(_registry_json(version=2)),
            json.dumps(_registry_json(active="nowhere")),
        ],
    )
    def test_an_invalid_registry_is_kept_and_main_runs(self, tmp_path: Path, text: str) -> None:
        settings = _settings(tmp_path)
        path = registry_path(settings)
        path.parent.mkdir(parents=True)
        path.write_text(text)
        os.utime(path, (1_000_000, 1_000_000))
        _fill_main_state(settings.state_dir)

        with capture_logs() as logs:
            prepare_worlds(settings, now=lambda: T0)

        assert path.read_text() == text
        assert path.stat().st_mtime == 1_000_000
        assert active_world(settings).id == MAIN_WORLD_ID
        assert current_registry() is None
        assert registry_invalid_reason() is not None
        assert any(
            log["event"] == "worlds_registry_invalid" and log["log_level"] == "error"
            for log in logs
        )
        # The move still runs; each rename is safe on its own
        assert (active_world(settings).state_dir / "mods.json").exists()

    def test_a_registry_that_cannot_be_written_still_starts_main(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        settings = _settings(tmp_path)

        def fail(*_: object, **__: object) -> None:
            raise OSError(30, "Read-only file system")

        monkeypatch.setattr(world_registry, "write_atomically", fail)
        with capture_logs() as logs:
            prepare_worlds(settings, now=lambda: T0)

        assert active_world(settings).id == MAIN_WORLD_ID
        assert not registry_path(settings).exists()
        assert any(log["event"] == "worlds_registry_write_failed" for log in logs)
        assert not any(log["event"] == "worlds_registry_created" for log in logs)


class TestMainWorldName:
    """Main's first name is the game's WorldName (maintainer, 2026-12-18), else Main."""

    def _write_config(self, settings: Settings, text: str) -> None:
        data_dir = settings.data_dir / "serverdata"
        data_dir.mkdir(parents=True, exist_ok=True)
        (data_dir / "serverconfig.json").write_text(text)

    def test_the_first_registry_names_main_after_world_name(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        self._write_config(settings, json.dumps({"WorldConfig": {"WorldName": " Spring 2026 "}}))

        prepare_worlds(settings, now=lambda: T0)

        registry = read_registry(registry_path(settings))
        assert registry is not None
        main = registry.get("main")
        assert main is not None
        assert main.name == "Spring 2026"
        assert active_world(settings).name == "Spring 2026"

    def test_json5_with_comments_is_read(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        self._write_config(
            settings, '{\n // the game\'s file\n WorldConfig: {WorldName: "Old",},\n}'
        )

        assert main_world_name(settings) == "Old"

    @pytest.mark.parametrize(
        "text",
        [
            None,
            "not json",
            json.dumps(["a list"]),
            json.dumps({}),
            json.dumps({"WorldConfig": None}),
            json.dumps({"WorldConfig": {"WorldName": None}}),
            json.dumps({"WorldConfig": {"WorldName": 7}}),
            json.dumps({"WorldConfig": {"WorldName": "   "}}),
            json.dumps({"WorldConfig": {"WorldName": "x" * 65}}),
            json.dumps({"WorldConfig": {"WorldName": "bad\nname"}}),
        ],
    )
    def test_otherwise_main_is_named_main(self, tmp_path: Path, text: str | None) -> None:
        settings = _settings(tmp_path)
        if text is not None:
            self._write_config(settings, text)

        assert main_world_name(settings) == "Main"

    def test_an_existing_registry_keeps_its_name(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        prepare_worlds(settings, now=lambda: T0)
        self._write_config(settings, json.dumps({"WorldConfig": {"WorldName": "Renamed in game"}}))

        prepare_worlds(settings, now=lambda: T1)

        registry = read_registry(registry_path(settings))
        assert registry is not None
        main = registry.get("main")
        assert main is not None
        assert main.name == "Main"


class TestRecoveryAtStart:
    """Story 31.3 Task 4 (ADR-4 decision 4, ADR-5 decision 5; AC 6 and 7)."""

    def _registry_with(self, settings: Settings, *worlds: dict[str, Any], **changes: Any) -> None:
        raw = _registry_json(**changes)
        raw["worlds"] = [raw["worlds"][0], *worlds]
        _write_json(registry_path(settings), raw)

    def test_leftovers_are_cleaned_and_a_creating_world_fails(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        self._registry_with(
            settings,
            _world("new", "New", state="creating"),
            _world("gone", "Gone"),
            _world("kept", "Kept"),
        )
        data_worlds = tmp_path / "worlds"
        state_worlds = settings.vsmanager_dir / "worlds"
        for parent in (data_worlds, state_worlds):
            (parent / ".incoming-new" / "Mods").mkdir(parents=True)
            (parent / ".deleting-gone").mkdir(parents=True)
            (parent / "kept").mkdir(parents=True)
        # A world made by hand that is not listed: never touched
        (data_worlds / "handmade").mkdir()

        prepare_worlds(settings, now=lambda: T1)

        for parent in (data_worlds, state_worlds):
            assert not any(
                p.name.startswith((".incoming-", ".deleting-")) for p in parent.iterdir()
            )
            assert (parent / "kept").is_dir()
        assert (data_worlds / "handmade").is_dir()
        stored = read_registry(registry_path(settings))
        assert stored is not None
        assert [w.id for w in stored.worlds] == ["main", "new", "kept"]
        new = stored.get("new")
        assert new is not None
        assert (new.state, new.error) == ("failed", "interrupted")

    def test_a_deleted_main_is_retired(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        self._registry_with(settings, _world("test", "Test"), active="test", primary="test")
        (tmp_path / "worlds" / ".deleting-main").mkdir(parents=True)

        prepare_worlds(settings, now=lambda: T1)

        stored = read_registry(registry_path(settings))
        assert stored is not None
        assert [w.id for w in stored.worlds] == ["test"]
        assert stored.retired_ids == ["main"]

    def test_nothing_is_removed_with_an_invalid_registry(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        registry_path(settings).parent.mkdir(parents=True)
        registry_path(settings).write_text("not json")
        leftover = tmp_path / "worlds" / ".incoming-new"
        leftover.mkdir(parents=True)

        prepare_worlds(settings, now=lambda: T1)

        assert leftover.is_dir()
        assert registry_path(settings).read_text() == "not json"

    def test_a_clean_start_writes_nothing(self, tmp_path: Path) -> None:
        settings = _settings(tmp_path)
        self._registry_with(settings, _world("test", "Test"))
        os.utime(registry_path(settings), (1_000_000, 1_000_000))

        prepare_worlds(settings, now=lambda: T1)

        assert registry_path(settings).stat().st_mtime == 1_000_000

    def test_a_live_world_with_the_id_of_one_being_deleted_stays(self, tmp_path: Path) -> None:
        """Review H1: a newer world of the same id is not dropped."""
        settings = _settings(tmp_path)
        self._registry_with(settings, _world("test", "Test"))
        (tmp_path / "worlds" / "test").mkdir(parents=True)
        (tmp_path / "worlds" / ".deleting-test").mkdir()

        prepare_worlds(settings, now=lambda: T1)

        stored = read_registry(registry_path(settings))
        assert stored is not None
        assert [w.id for w in stored.worlds] == ["main", "test"]
        assert (tmp_path / "worlds" / "test").is_dir()
        assert not (tmp_path / "worlds" / ".deleting-test").exists()

    def test_a_failed_write_keeps_the_folders_of_a_listed_world(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Review M4: the registry is written before the folders go."""
        settings = _settings(tmp_path)
        self._registry_with(settings, _world("gone", "Gone"))
        deleting = tmp_path / "worlds" / ".deleting-gone"
        deleting.mkdir(parents=True)

        def fail(*_: object, **__: object) -> None:
            raise OSError(28, "No space left on device")

        monkeypatch.setattr(world_registry, "write_atomically", fail)
        prepare_worlds(settings, now=lambda: T1)

        assert deleting.is_dir()
        stored = read_registry(registry_path(settings))
        assert stored is not None
        assert stored.get("gone") is not None
