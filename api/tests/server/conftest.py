"""Shared fixtures for server tests."""

import shutil
import tempfile
from collections.abc import AsyncGenerator, Generator
from pathlib import Path

import pytest

# pyright: reportPrivateUsage=false
# pyright: reportUnknownParameterType=false
# pyright: reportUnknownVariableType=false
# pyright: reportUnknownMemberType=false
# pyright: reportUnknownArgumentType=false
# pyright: reportUnusedVariable=false
# pyright: reportMissingTypeArgument=false
# Note: Above suppressions are for pytest fixture injection patterns.
# Re-export shared test constants for use by test files in this directory
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY  # type: ignore[import-not-found]

from vintagestory_api.config import Settings
from vintagestory_api.services.server import ServerService

__all__ = ["TEST_ADMIN_KEY", "TEST_MONITOR_KEY"]

# Mock VintageStory API response
MOCK_STABLE_API_RESPONSE = {
    "1.22.6": {
        "linuxserver": {
            "filename": "vs_server_linux-x64_1.22.6.tar.gz",
            "filesize": "40.2 MB",
            "md5": "abc123def456",
            "urls": {
                "cdn": "https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_1.22.6.tar.gz",
                "local": "https://vintagestory.at/api/gamefiles/stable/vs_server_linux-x64_1.22.6.tar.gz",
            },
            "latest": True,
        },
        "windowsserver": {},
    },
    "1.22.5": {
        "linuxserver": {
            "filename": "vs_server_linux-x64_1.22.5.tar.gz",
            "filesize": "40.1 MB",
            "md5": "xyz789abc",
            "urls": {
                "cdn": "https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_1.22.5.tar.gz",
                "local": "https://vintagestory.at/api/gamefiles/stable/vs_server_linux-x64_1.22.5.tar.gz",
            },
            "latest": False,
        },
    },
}

MOCK_UNSTABLE_API_RESPONSE = {
    "1.22.0-pre.1": {
        "linuxserver": {
            "filename": "vs_server_linux-x64_1.22.0-pre.1.tar.gz",
            "filesize": "41.0 MB",
            "md5": "pre123hash",
            "urls": {
                "cdn": "https://cdn.vintagestory.at/gamefiles/unstable/vs_server_linux-x64_1.22.0-pre.1.tar.gz",
                "local": "https://vintagestory.at/api/gamefiles/unstable/vs_server_linux-x64_1.22.0-pre.1.tar.gz",
            },
            "latest": True,
        },
    },
}


async def close_service(service: ServerService) -> None:
    """Close the service and wait for the last write of the player history, however long.

    `close()` waits for it one second at most, so that a slow disk does not hold up the end
    of the container. A test must not delete the data directory while it is written.
    """
    await service.close()
    service._player_history._worker.shutdown(wait=True)


@pytest.fixture
def temp_data_dir() -> Generator[Path]:
    """Create a temporary data directory for tests."""
    temp_dir = tempfile.mkdtemp()
    yield Path(temp_dir)
    shutil.rmtree(temp_dir)


@pytest.fixture
def test_settings(temp_data_dir: Path) -> Settings:
    """Create test settings with temporary data directory."""
    return Settings(
        data_dir=temp_data_dir,
        api_key_admin="test-admin-key",
    )


@pytest.fixture
async def server_service(
    test_settings: Settings,
) -> AsyncGenerator[ServerService]:
    """Create a server service for testing."""
    service = ServerService(test_settings)
    yield service
    await close_service(service)


@pytest.fixture
def installed_settings(temp_data_dir: Path) -> Settings:
    """Create test settings with installed server files."""
    server_dir = temp_data_dir / "server"
    server_dir.mkdir(parents=True, exist_ok=True)
    vsmanager_dir = temp_data_dir / "vsmanager"
    vsmanager_dir.mkdir(parents=True, exist_ok=True)
    serverdata_dir = temp_data_dir / "serverdata"
    serverdata_dir.mkdir(parents=True, exist_ok=True)

    # Create marker files
    (server_dir / "VintagestoryServer.dll").touch()
    (server_dir / "VintagestoryLib.dll").touch()
    (vsmanager_dir / "current_version").write_text("1.22.3")

    return Settings(
        data_dir=temp_data_dir,
        api_key_admin="test-admin-key",
    )


@pytest.fixture
async def installed_service(
    installed_settings: Settings,
) -> AsyncGenerator[ServerService]:
    """Create server service with installed server state."""
    service = ServerService(installed_settings)
    yield service
    await close_service(service)
