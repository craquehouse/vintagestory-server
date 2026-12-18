"""The worlds step of the API start (Story 31.2 Task 3, Epic 31 ADR-1)."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from structlog.testing import capture_logs

import vintagestory_api.jobs as jobs_module
import vintagestory_api.main as main_module
import vintagestory_api.services.mods as mods_module
from vintagestory_api.config import Settings
from vintagestory_api.services.worlds import active_world, prepare_worlds, registry_path


async def _start(settings: Settings) -> None:
    with (
        patch("vintagestory_api.main.initialize_debug_state"),
        patch("vintagestory_api.main.SchedulerService", return_value=MagicMock()),
        patch.object(jobs_module, "register_default_jobs"),
        patch("vintagestory_api.services.mods.close_mod_service", new_callable=AsyncMock),
    ):
        async with main_module.lifespan_for(settings)(FastAPI()):
            pass


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(data_dir=tmp_path / "data", api_key_admin="test-admin-key")


@pytest.mark.asyncio
async def test_worlds_are_prepared_before_any_per_world_service(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Before the data directories (only the active world's are made, ADR-2 decision 5) and
    before install recovery, mod files and pending edits, which read the active world."""
    order: list[str] = []

    def record(step: str) -> object:
        def call(*_: object) -> None:
            order.append(step)

        return call

    monkeypatch.setattr(main_module, "prepare_worlds", record("worlds"))
    monkeypatch.setattr(main_module, "recover_interrupted_install", record("install"))
    monkeypatch.setattr(main_module, "prepare_mod_files", record("mods"))
    monkeypatch.setattr(main_module, "reapply_pending_config_edits_at_api_start", record("edits"))
    ensure = Settings.ensure_data_directories

    def ensure_recorded(self: Settings) -> None:
        order.append("directories")
        ensure(self)

    monkeypatch.setattr(Settings, "ensure_data_directories", ensure_recorded)

    await _start(settings)

    assert order == ["worlds", "directories", "install", "mods", "edits"]


@pytest.mark.asyncio
async def test_the_start_uses_the_registry_active_world(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """AC 7: the world active before a restart is active after it."""
    monkeypatch.setattr(main_module, "prepare_worlds", prepare_worlds)
    path = registry_path(settings)
    path.parent.mkdir(parents=True)
    world = {
        "state": "ready",
        "error": None,
        "created_at": "2026-12-18T15:00:00Z",
        "size_bytes": None,
        "size_at": None,
    }
    path.write_text(
        json.dumps(
            {
                "version": 1,
                "active": "test",
                "primary": "main",
                "main_state_moved_at": "2026-12-18T15:00:00Z",
                "retired_ids": [],
                "worlds": [
                    {
                        "id": "main",
                        "name": "Main",
                        "source": {"start_from": "existing", "world_id": None},
                        **world,
                    },
                    {
                        "id": "test",
                        "name": "Test",
                        "source": {"start_from": "blank", "world_id": None},
                        **world,
                    },
                ],
            }
        )
    )

    monkeypatch.setenv("VS_DATA_DIR", str(settings.data_dir))
    monkeypatch.setattr(mods_module, "_mod_service", None)

    await _start(settings)

    assert active_world(settings).id == "test"
    assert (settings.data_dir / "worlds" / "test").is_dir()
    # Only the active world's folder is made (ADR-2 decision 5; review M2)
    assert not (settings.data_dir / "serverdata").exists()
    # The mod service, built after the start, reads the active world's folders
    service = mods_module.get_mod_service()
    assert service.state_manager.mods_dir == settings.data_dir / "worlds" / "test" / "Mods"
    assert service.state_manager.state_dir == settings.vsmanager_dir / "worlds" / "test"


@pytest.mark.asyncio
async def test_a_failure_in_the_worlds_step_does_not_stop_the_start(
    settings: Settings, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The API always starts, with main (Task 3)."""

    def fail(_: Settings) -> None:
        raise RuntimeError("boom")

    monkeypatch.setattr(main_module, "prepare_worlds", fail)

    with capture_logs() as logs:
        await _start(settings)

    assert any(log["event"] == "worlds_startup_failed" for log in logs)
    assert active_world(settings).id == "main"
