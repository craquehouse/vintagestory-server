"""With Stratum installed, compatibility reads the base game version (Story 33.5, Epic 33
ADR-4 decision 4).

Stratum's install records its own version in `server_build.json` and keeps the base game
version in `current_version` (Story 33.4, ADR-3 decision 5), so mod compatibility, the world
option catalogue and the start's version floor read `1.22.7`, never `1.22.7-stratum.3`.
"""

from collections.abc import AsyncGenerator, Generator
from pathlib import Path

import pytest

from vintagestory_api.config import Settings
from vintagestory_api.models.mod_updates import StoredRelease
from vintagestory_api.models.server import ServerBuild
from vintagestory_api.services import world_options
from vintagestory_api.services.install_recovery import (
    InstalledBuild,
    read_installed_build,
    save_installed_build,
    save_installed_version,
)
from vintagestory_api.services.mod_updates import evaluate_update, installed_game_version
from vintagestory_api.services.server import ServerService

from .conftest import TEST_ADMIN_KEY, close_service
from .stratum_helpers import BASE_VERSION, STRATUM_VERSION


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    settings = Settings(api_key_admin=TEST_ADMIN_KEY, data_dir=tmp_path)
    settings.ensure_data_directories()
    server_dir = settings.server_dir
    server_dir.mkdir(parents=True, exist_ok=True)
    (server_dir / "VintagestoryServer.dll").touch()
    (server_dir / "VintagestoryLib.dll").touch()
    (server_dir / "StratumServer").touch()
    save_installed_version(settings, BASE_VERSION)
    save_installed_build(settings, InstalledBuild(ServerBuild.STRATUM, STRATUM_VERSION))
    return settings


@pytest.fixture
async def service(settings: Settings) -> AsyncGenerator[ServerService]:
    service = ServerService(settings)
    yield service
    await close_service(service)


@pytest.fixture
def fresh_catalogue() -> Generator[None]:
    world_options.clear_cache()
    yield
    world_options.clear_cache()


def test_stratum_is_on_record(settings: Settings) -> None:
    assert read_installed_build(settings) == InstalledBuild(ServerBuild.STRATUM, STRATUM_VERSION)


def test_mod_compatibility_reads_the_base_version(
    service: ServerService, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("vintagestory_api.services.server.get_server_service", lambda: service)

    game_version = installed_game_version()
    assert game_version == BASE_VERSION
    releases = [
        StoredRelease(modversion="1.1.0", modidstr="demo", tags=["1.22.7"], fileid=2),
        StoredRelease(modversion="1.0.0", modidstr="demo", tags=["1.22.6"], fileid=1),
    ]
    result = evaluate_update("demo", "1.0.0", releases, game_version)

    assert result.status == "update_available"
    assert result.offered is not None and result.offered.modversion == "1.1.0"
    assert result.offered_compatibility == "compatible"


@pytest.mark.usefixtures("fresh_catalogue")
def test_world_options_read_the_base_version(settings: Settings) -> None:
    catalogue = world_options.read_catalogue(settings)

    assert catalogue.game_version == BASE_VERSION


def test_the_start_version_floor_reads_the_base_version(service: ServerService) -> None:
    version = service.get_installed_version()

    assert version == BASE_VERSION
    assert service.is_version_supported(version)
    build = service.get_installed_build()
    assert build is not None and build.version == STRATUM_VERSION
