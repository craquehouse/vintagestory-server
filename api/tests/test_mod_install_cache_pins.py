"""A single install or version change keeps its own download from cache eviction until it
is copied in (Story 34.4 epic follow-up, after the Story 34.3 review's cache pins).

Each download runs the cache's eviction pass. With a small limit (or a release larger than
the limit) that pass could delete the archive just downloaded before the install or the
version change copied it into the mods folder. The mod database is mocked with `respx`.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from pathlib import Path

import pytest
import respx
from test_modpack_import_router import DOWNLOAD, MOD_API, ModDb, install

from vintagestory_api.services.mods import ModService
from vintagestory_api.services.pending_restart import PendingRestartState

LARGE = 1536 * 1024
"""Larger than the whole 1 MB cache limit, so the download's eviction pass picks it."""


@pytest.fixture
def moddb() -> Iterator[ModDb]:
    db = ModDb()
    with respx.mock:
        respx.get(url__regex=re.escape(MOD_API) + r".+").mock(side_effect=db.lookup)
        respx.get(url__startswith=DOWNLOAD).mock(side_effect=db.download)
        yield db


@pytest.fixture
def service(tmp_path: Path) -> ModService:
    svc = ModService(
        state_dir=tmp_path / "state",
        mods_dir=tmp_path / "data" / "Mods",
        restart_state=PendingRestartState(),
        cache_dir=tmp_path / "cache",
        game_version_provider=lambda: "1.22.7",
        mod_cache_max_size_mb=1,
    )
    svc.state_manager.mods_dir.mkdir(parents=True)
    return svc


async def test_an_install_larger_than_the_cache_limit_is_installed(
    service: ModService, moddb: ModDb
) -> None:
    moddb.serve("big", "1.0.0", padding=LARGE)

    result = await service.install_mod("big")

    assert result.success
    assert (service.state_manager.mods_dir / "big_1.0.0.zip").is_file()
    assert service.cache_eviction.pinned_files == {}
    # Released afterwards: the cache is brought back under its limit
    assert service.cache_eviction.get_cache_size() <= 1024 * 1024


async def test_a_version_change_larger_than_the_cache_limit_is_made(
    service: ModService, moddb: ModDb
) -> None:
    moddb.serve("big", "1.0.0", "2.0.0", padding=LARGE)
    install(service, "big", "1.0.0")

    result = await service.change_version("big", "2.0.0", confirm=True)

    assert result.changed
    assert sorted(p.name for p in service.state_manager.mods_dir.iterdir()) == ["big_2.0.0.zip"]
    assert service.cache_eviction.pinned_files == {}
    assert service.cache_eviction.get_cache_size() <= 1024 * 1024
