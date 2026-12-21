"""`import_modpack` while it awaits the mod database (Story 34.3 Task 3; AC 2, 4).

The route tests (`test_modpack_import_router.py`) cover each change, refusal and failure;
these cover what only the service shows: every mod is held across the lookups and
downloads, and the checks made before them still hold when the changes start.
"""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from httpx import Response
from test_modpack_import_router import (
    DOWNLOAD,
    MOD_API,
    ModDb,
    files,
    install,
    pack,
)

from vintagestory_api.config import Settings
from vintagestory_api.models.modpack_import import ModpackImportChoices, ModpackModChoice
from vintagestory_api.services.cache_eviction import CachePins
from vintagestory_api.services.mod_copy import active_mods
from vintagestory_api.services.modpack_format import parse_modpack
from vintagestory_api.services.modpack_import import ModpackChangedError, import_modpack
from vintagestory_api.services.modpack_preview import preview_fingerprint
from vintagestory_api.services.mods import (
    ModOperationInProgressError,
    ModsBusyError,
    ModService,
)
from vintagestory_api.services.pending_restart import PendingRestartState
from vintagestory_api.services.world_registry import new_registry
from vintagestory_api.services.worlds import set_registry, world_for

T0 = datetime(2026, 12, 20, 15, 0, tzinfo=UTC)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(data_dir=tmp_path)


@pytest.fixture
def service(settings: Settings) -> ModService:
    set_registry(new_registry(T0))
    main = world_for(settings, "main")
    svc = ModService(
        state_dir=main.state_dir,
        mods_dir=main.data_dir / "Mods",
        restart_state=PendingRestartState(),
        cache_dir=settings.cache_dir,
        game_version_provider=lambda: "1.22.7",
    )
    svc.state_manager.mods_dir.mkdir(parents=True)
    return svc


def choices(service: ModService, document: dict[str, Any], *mods: str) -> ModpackImportChoices:
    manifest = parse_modpack(document).manifest
    fingerprint = preview_fingerprint(manifest, "active", "main", active_mods(service))
    return ModpackImportChoices(
        fingerprint=fingerprint, mods=[ModpackModChoice(modid=m) for m in mods]
    )


async def test_every_mod_is_held_while_it_awaits_the_mod_database(
    settings: Settings, service: ModService
) -> None:
    install(service, "other", "1.0.0", enabled=False)
    db = ModDb()
    db.serve("new", "1.0.0")
    seen: list[str] = []

    def lookup(request: httpx.Request) -> Response:
        seen.append(f"lookup held={service.operation_running}")
        with pytest.raises(ModOperationInProgressError):
            service.enable_mod("other")
        return db.lookup(request)

    def download(request: httpx.Request) -> Response:
        seen.append(f"download held={service.operation_running}")
        return db.download(request)

    document = pack(("new", "1.0.0"))
    with respx.mock:
        respx.get(url__startswith=MOD_API).mock(side_effect=lookup)
        respx.get(url__startswith=DOWNLOAD).mock(side_effect=download)
        result = await import_modpack(
            parse_modpack(document),
            choices(service, document, "new"),
            settings=settings,
            service=service,
            other_operation_running=lambda: False,
        )

    assert seen == ["lookup held=True", "download held=True"]
    assert [s.modid for s in result.done] == ["new"]
    assert service.operation_running is False


async def test_an_update_started_meanwhile_refuses_the_changes(
    settings: Settings, service: ModService
) -> None:
    db = ModDb()
    db.serve("new", "1.0.0")
    answers = iter([False, True])
    document = pack(("new", "1.0.0"))
    with respx.mock:
        respx.get(url__startswith=MOD_API).mock(side_effect=db.lookup)
        respx.get(url__startswith=DOWNLOAD).mock(side_effect=db.download)
        with pytest.raises(ModsBusyError):
            await import_modpack(
                parse_modpack(document),
                choices(service, document, "new"),
                settings=settings,
                service=service,
                other_operation_running=lambda: next(answers),
            )

    assert files(service) == []
    assert service.operation_running is False


async def test_a_list_changed_meanwhile_refuses_the_changes(
    settings: Settings, service: ModService, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Nothing the manager does can change the list while every mod is held; a hand edit
    of `mods.json` the state picks up still refuses the changes."""
    db = ModDb()
    db.serve("new", "1.0.0")
    document = pack(("new", "1.0.0"))
    real_fetch = service.fetch_release

    async def fetch(slug: str, release: Any, *, pins: CachePins | None = None) -> Path:
        path = await real_fetch(slug, release, pins=pins)
        install(service, "sneaky", "1.0.0")
        return path

    monkeypatch.setattr(service, "fetch_release", fetch)
    with respx.mock:
        respx.get(url__startswith=MOD_API).mock(side_effect=db.lookup)
        respx.get(url__startswith=DOWNLOAD).mock(side_effect=db.download)
        with pytest.raises(ModpackChangedError):
            await import_modpack(
                parse_modpack(document),
                choices(service, document, "new"),
                settings=settings,
                service=service,
                other_operation_running=lambda: False,
            )

    assert files(service) == ["sneaky_1.0.0.zip"]
