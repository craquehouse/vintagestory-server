"""What a reset needs from other services (Story 32.3 Task 1, Epic 32 ADR-3 decisions 5, 6).

The world record's `reset_at`, a config save into another world than the active one (so
config history records the reset's change in that world), and forgetting the Entity
Spawning record.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path

from vintagestory_api.config import Settings
from vintagestory_api.services.config_files import ConfigFilesService, content_version
from vintagestory_api.services.entity_spawning import (
    ENTITY_SPAWNING_FILENAME,
    EntitySpawningStore,
    EntitySpawningWatcher,
)
from vintagestory_api.services.world_registry import (
    WorldEntry,
    WorldSource,
    new_registry,
    read_registry,
    write_registry,
)
from vintagestory_api.services.world_service import list_worlds
from vintagestory_api.services.worlds import set_registry, world_for

T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)
T1 = datetime(2026, 12, 18, 23, 30, tzinfo=UTC)


def _test_world(**changes: object) -> WorldEntry:
    return WorldEntry.model_validate(
        {
            "id": "test",
            "name": "Test",
            "state": "ready",
            "error": None,
            "created_at": T0,
            "source": WorldSource(start_from="blank", world_id=None),
            "size_bytes": None,
            "size_at": None,
            **changes,
        }
    )


class TestResetAt:
    def test_left_out_of_the_file_while_none(self, tmp_path: Path) -> None:
        registry = new_registry(T0)
        registry = registry.model_copy(update={"worlds": [*registry.worlds, _test_world()]})
        path = tmp_path / "worlds.json"

        write_registry(path, registry)

        raw = json.loads(path.read_text())
        assert all("reset_at" not in w for w in raw["worlds"])
        assert all("size_at" in w for w in raw["worlds"])
        stored = read_registry(path)
        assert stored is not None and stored.get("test") == _test_world()

    def test_written_and_read_back(self, tmp_path: Path) -> None:
        registry = new_registry(T0)
        registry = registry.model_copy(
            update={"worlds": [*registry.worlds, _test_world(reset_at=T1)]}
        )
        path = tmp_path / "worlds.json"

        write_registry(path, registry)

        raw = json.loads(path.read_text())
        assert raw["worlds"][1]["reset_at"] == "2026-12-18T23:30:00Z"
        stored = read_registry(path)
        assert stored is not None
        entry = stored.get("test")
        assert entry is not None and entry.reset_at == T1

    def test_listed(self) -> None:
        registry = new_registry(T0)
        set_registry(
            registry.model_copy(update={"worlds": [*registry.worlds, _test_world(reset_at=T1)]})
        )
        try:
            view = list_worlds()
        finally:
            set_registry(None)

        assert [w.reset_at for w in view.worlds] == [None, T1]


class TestConfigSaveIntoAnotherWorld:
    def test_the_revision_is_kept_in_that_worlds_history(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        set_registry(
            new_registry(T0).model_copy(
                update={"worlds": [*new_registry(T0).worlds, _test_world()]}
            )
        )
        try:
            main, test = world_for(settings, "main"), world_for(settings, "test")
            for world in (main, test):
                world.data_dir.mkdir(parents=True)
                (world.data_dir / "serverconfig.json").write_text('{"Seed": "old"}')
            old = (test.data_dir / "serverconfig.json").read_bytes()

            service = ConfigFilesService(settings, history_limits=lambda: (20, 0), world=test)
            saved = service.save_file("serverconfig.json", '{"Seed": "new"}', content_version(old))
        finally:
            set_registry(None)

        assert saved.is_root_serverconfig
        assert (test.data_dir / "serverconfig.json").read_text() == '{"Seed": "new"}'
        assert (main.data_dir / "serverconfig.json").read_text() == '{"Seed": "old"}'
        revisions = service.history.list("serverconfig.json")
        assert len(revisions) == 1
        assert service.history.read("serverconfig.json", revisions[0].id)[1] == old
        assert (test.state_dir / "config-history" / "serverconfig.json").is_dir()
        assert not (main.state_dir / "config-history").exists()

    def test_without_a_world_the_active_one(self, tmp_path: Path) -> None:
        settings = Settings(data_dir=tmp_path)
        service = ConfigFilesService(settings)

        assert service.relative_path((tmp_path / "serverdata" / "a.json").resolve()) == "a.json"


class TestForget:
    def test_the_store_forgets_file_and_record(self, tmp_path: Path) -> None:
        EntitySpawningStore(tmp_path, now=lambda: T0).observe(True, "query")
        store = EntitySpawningStore(tmp_path)
        assert store.record is not None

        store.forget()

        assert store.record is None
        assert not (tmp_path / ENTITY_SPAWNING_FILENAME).exists()
        assert EntitySpawningStore(tmp_path).record is None

    def test_no_file_is_fine(self, tmp_path: Path) -> None:
        store = EntitySpawningStore(tmp_path)

        store.forget()

        assert store.record is None

    def test_the_watcher_forgets(self, tmp_path: Path) -> None:
        async def send(_: str) -> bool:
            return True

        EntitySpawningStore(tmp_path, now=lambda: T0).observe(False, "console")
        watcher = EntitySpawningWatcher(tmp_path, send)
        assert watcher.record is not None

        watcher.forget()

        assert watcher.record is None
        assert not (tmp_path / ENTITY_SPAWNING_FILENAME).exists()
