"""Tests for install staging safety, lock coordination, and real install state reporting."""

import asyncio
import hashlib
import io
import re
import tarfile
from collections.abc import Generator
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
import respx
from conftest import TEST_ADMIN_KEY  # type: ignore[import-not-found]
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx import Response

from vintagestory_api.config import Settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.responses import DiskSpaceData
from vintagestory_api.models.server import InstallationStage, ServerState
from vintagestory_api.services.server import (
    VS_CDN_BASE,
    VS_STABLE_API,
    VS_UNSTABLE_API,
    ServerService,
    get_server_service,
)
from vintagestory_api.services.versions_cache import get_versions_cache, reset_versions_cache
from vintagestory_api.services.worlds import active_world


def _build_server_tarball(
    *,
    files: dict[str, bytes] | None = None,
) -> tuple[bytes, str]:
    """Create an in-memory .tar.gz archive and its MD5 hex digest."""
    if files is None:
        files = {
            "VintagestoryServer.dll": b"new-server-dll",
            "VintagestoryLib.dll": b"new-lib-dll",
        }
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for name, content in files.items():
            info = tarfile.TarInfo(name=name)
            info.size = len(content)
            tar.addfile(info, io.BytesIO(content))
    data = buf.getvalue()
    return data, hashlib.md5(data).hexdigest()


def _seed_installed_server(
    settings: Settings,
    *,
    version: str = "1.22.3",
    server_dll: bytes = b"old-server-dll",
    lib_dll: bytes = b"old-lib-dll",
    extra_files: dict[str, bytes] | None = None,
) -> None:
    """Create a working server installation on disk."""
    settings.server_dir.mkdir(parents=True, exist_ok=True)
    settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)
    active_world(settings).data_dir.mkdir(parents=True, exist_ok=True)
    (settings.server_dir / "VintagestoryServer.dll").write_bytes(server_dll)
    (settings.server_dir / "VintagestoryLib.dll").write_bytes(lib_dll)
    if extra_files:
        for rel_path, content in extra_files.items():
            target = settings.server_dir / rel_path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
    (settings.vsmanager_dir / "current_version").write_text(version)


def _mock_version_metadata(version: str, md5: str) -> dict[str, object]:
    """Build a minimal VintageStory stable.json payload for one version."""
    return {
        version: {
            "linuxserver": {
                "filename": f"vs_server_linux-x64_{version}.tar.gz",
                "filesize": "40.2 MB",
                "md5": md5,
                "urls": {
                    "cdn": f"{VS_CDN_BASE}/stable/vs_server_linux-x64_{version}.tar.gz",
                    "local": f"https://vintagestory.at/api/gamefiles/stable/{version}.tar.gz",
                },
                "latest": True,
            }
        }
    }


def _staging_dirs(settings: Settings) -> list[Path]:
    """Return any lingering staging directories under data_dir."""
    if not settings.data_dir.exists():
        return []
    return list(settings.data_dir.glob(".server-staging-*"))


def _configure_stream_mocks(process: AsyncMock) -> None:
    process.stdout = AsyncMock()
    process.stdout.readline = AsyncMock(return_value=b"")
    process.stderr = AsyncMock()
    process.stderr.readline = AsyncMock(return_value=b"")


@pytest.fixture
def routed_app(temp_data_dir: Path) -> Generator[tuple[FastAPI, ServerService, Settings]]:
    """App wired to a dedicated temporary ServerService."""
    from vintagestory_api.main import app
    from vintagestory_api.middleware.auth import get_settings

    settings = Settings(
        api_key_admin=TEST_ADMIN_KEY,
        data_dir=temp_data_dir,
    )
    service = ServerService(settings)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_server_service] = lambda: service
    try:
        yield app, service, settings
    finally:
        app.dependency_overrides.clear()


@pytest.fixture(autouse=True)
def _clean_versions_cache() -> Generator[None]:
    reset_versions_cache()
    yield
    reset_versions_cache()


class TestStageThenSwapSafety:
    """Tests for stage-then-swap installation and failed-upgrade rollback."""

    @respx.mock
    @pytest.mark.asyncio
    async def test_failed_upgrade_on_download_http_error_preserves_live_server(
        self, test_settings: Settings
    ) -> None:
        """Download HTTP 500 during upgrade leaves prior DLLs, version, and status intact."""
        _seed_installed_server(test_settings, version="1.22.3")
        respx.head(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200)
        )
        respx.get(VS_STABLE_API).mock(return_value=Response(200, json={}))
        respx.get(VS_UNSTABLE_API).mock(return_value=Response(200, json={}))
        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(500)
        )

        service = ServerService(test_settings)
        progress = await service.install_server("1.22.6", force=True)
        await service.close()

        assert progress.state == ServerState.ERROR
        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert progress.version == "1.22.6"
        assert (test_settings.server_dir / "VintagestoryServer.dll").read_bytes() == (
            b"old-server-dll"
        )
        assert (test_settings.server_dir / "VintagestoryLib.dll").read_bytes() == b"old-lib-dll"
        assert service.get_installed_version() == "1.22.3"
        assert service.get_server_status().state == ServerState.INSTALLED
        assert service.get_server_status().version == "1.22.3"
        assert _staging_dirs(test_settings) == []

    @respx.mock
    @pytest.mark.asyncio
    async def test_failed_upgrade_on_network_error_preserves_live_server(
        self, test_settings: Settings
    ) -> None:
        """Network exception during upgrade download leaves prior DLLs and status intact."""
        _seed_installed_server(test_settings, version="1.22.3")
        respx.head(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200)
        )
        respx.get(VS_STABLE_API).mock(return_value=Response(200, json={}))
        respx.get(VS_UNSTABLE_API).mock(return_value=Response(200, json={}))
        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            side_effect=httpx.ConnectError("network down")
        )

        service = ServerService(test_settings)
        progress = await service.install_server("1.22.6", force=True)
        await service.close()

        assert progress.state == ServerState.ERROR
        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert (test_settings.server_dir / "VintagestoryServer.dll").read_bytes() == (
            b"old-server-dll"
        )
        assert (test_settings.server_dir / "VintagestoryLib.dll").read_bytes() == b"old-lib-dll"
        assert service.get_installed_version() == "1.22.3"
        assert service.get_server_status().state == ServerState.INSTALLED
        assert _staging_dirs(test_settings) == []

    @respx.mock
    @pytest.mark.asyncio
    async def test_failed_upgrade_on_checksum_mismatch_preserves_live_server(
        self, test_settings: Settings
    ) -> None:
        """Checksum mismatch aborts before extraction and preserves existing live DLLs."""
        _seed_installed_server(test_settings, version="1.22.3")
        tarball_bytes, _ = _build_server_tarball()
        respx.head(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200)
        )
        respx.get(VS_STABLE_API).mock(
            return_value=Response(200, json=_mock_version_metadata("1.22.6", "deadbeef0000"))
        )
        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(
                200,
                content=tarball_bytes,
                headers={"content-length": str(len(tarball_bytes))},
            )
        )

        service = ServerService(test_settings)
        progress = await service.install_server("1.22.6", force=True)
        await service.close()

        assert progress.state == ServerState.ERROR
        assert progress.error_code == ErrorCode.CHECKSUM_MISMATCH
        assert progress.version == "1.22.6"
        assert (test_settings.server_dir / "VintagestoryServer.dll").read_bytes() == (
            b"old-server-dll"
        )
        assert (test_settings.server_dir / "VintagestoryLib.dll").read_bytes() == b"old-lib-dll"
        assert service.get_installed_version() == "1.22.3"
        assert service.get_server_status().state == ServerState.INSTALLED
        assert _staging_dirs(test_settings) == []

    @respx.mock
    @pytest.mark.asyncio
    async def test_failed_upgrade_on_corrupt_tarball_preserves_live_server(
        self, test_settings: Settings
    ) -> None:
        """Corrupt archive fails during staged extraction without touching live DLLs."""
        _seed_installed_server(test_settings, version="1.22.3")
        respx.head(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200)
        )
        respx.get(VS_STABLE_API).mock(return_value=Response(200, json={}))
        respx.get(VS_UNSTABLE_API).mock(return_value=Response(200, json={}))
        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200, content=b"not-a-tarball", headers={"content-length": "13"})
        )

        service = ServerService(test_settings)
        progress = await service.install_server("1.22.6", force=True)
        await service.close()

        assert progress.state == ServerState.ERROR
        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert (test_settings.server_dir / "VintagestoryServer.dll").read_bytes() == (
            b"old-server-dll"
        )
        assert (test_settings.server_dir / "VintagestoryLib.dll").read_bytes() == b"old-lib-dll"
        assert service.get_installed_version() == "1.22.3"
        assert _staging_dirs(test_settings) == []

    @respx.mock
    @pytest.mark.asyncio
    async def test_failed_upgrade_on_missing_required_files_preserves_live_server(
        self, test_settings: Settings
    ) -> None:
        """Archive missing required DLLs fails verification in staging, keeping live intact."""
        _seed_installed_server(test_settings, version="1.22.3")
        incomplete_tarball, md5 = _build_server_tarball(files={"README.txt": b"incomplete"})
        respx.head(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200)
        )
        respx.get(VS_STABLE_API).mock(
            return_value=Response(200, json=_mock_version_metadata("1.22.6", md5))
        )
        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(
                200,
                content=incomplete_tarball,
                headers={"content-length": str(len(incomplete_tarball))},
            )
        )

        service = ServerService(test_settings)
        progress = await service.install_server("1.22.6", force=True)
        await service.close()

        assert progress.state == ServerState.ERROR
        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert (test_settings.server_dir / "VintagestoryServer.dll").read_bytes() == (
            b"old-server-dll"
        )
        assert (test_settings.server_dir / "VintagestoryLib.dll").read_bytes() == b"old-lib-dll"
        assert service.get_installed_version() == "1.22.3"
        assert service.get_server_status().state == ServerState.INSTALLED
        assert _staging_dirs(test_settings) == []

    @respx.mock
    @pytest.mark.asyncio
    async def test_swap_failure_after_backup_rolls_back_live_server(
        self, test_settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Failure moving staged dir into live dir restores the backed-up prior server."""
        _seed_installed_server(test_settings, version="1.22.3")
        tarball_bytes, md5 = _build_server_tarball()
        respx.head(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200)
        )
        respx.get(VS_STABLE_API).mock(
            return_value=Response(200, json=_mock_version_metadata("1.22.6", md5))
        )
        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(
                200,
                content=tarball_bytes,
                headers={"content-length": str(len(tarball_bytes))},
            )
        )

        original_rename = Path.rename

        def fail_staged_swap(self_path: Path, target: Path) -> Path:
            if self_path.name == "server" and self_path.parent.name.startswith(".server-staging-"):
                raise OSError("Simulated swap failure")
            return original_rename(self_path, target)

        monkeypatch.setattr(Path, "rename", fail_staged_swap)

        service = ServerService(test_settings)
        progress = await service.install_server("1.22.6", force=True)
        await service.close()

        assert progress.state == ServerState.ERROR
        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert (test_settings.server_dir / "VintagestoryServer.dll").read_bytes() == (
            b"old-server-dll"
        )
        assert (test_settings.server_dir / "VintagestoryLib.dll").read_bytes() == b"old-lib-dll"
        assert service.get_installed_version() == "1.22.3"
        assert _staging_dirs(test_settings) == []

    @respx.mock
    @pytest.mark.asyncio
    async def test_version_save_failure_after_swap_rolls_back_live_server(
        self, test_settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Failure persisting current_version after swap restores backup and old version."""
        _seed_installed_server(test_settings, version="1.22.3")
        tarball_bytes, md5 = _build_server_tarball()
        respx.head(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200)
        )
        respx.get(VS_STABLE_API).mock(
            return_value=Response(200, json=_mock_version_metadata("1.22.6", md5))
        )
        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(
                200,
                content=tarball_bytes,
                headers={"content-length": str(len(tarball_bytes))},
            )
        )

        service = ServerService(test_settings)

        def fail_save_version(_version: str) -> None:
            raise OSError("Simulated version write failure")

        monkeypatch.setattr(service, "_save_installed_version", fail_save_version)

        progress = await service.install_server("1.22.6", force=True)
        await service.close()

        assert progress.state == ServerState.ERROR
        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert (test_settings.server_dir / "VintagestoryServer.dll").read_bytes() == (
            b"old-server-dll"
        )
        assert (test_settings.server_dir / "VintagestoryLib.dll").read_bytes() == b"old-lib-dll"
        assert service.get_installed_version() == "1.22.3"
        assert _staging_dirs(test_settings) == []

    @respx.mock
    @pytest.mark.asyncio
    async def test_successful_upgrade_swaps_cleanly_and_preserves_serverdata(
        self, test_settings: Settings
    ) -> None:
        """Successful upgrade replaces old server files, preserves serverdata, cleans staging."""
        _seed_installed_server(
            test_settings,
            version="1.22.3",
            extra_files={"obsolete.dll": b"remove-me"},
        )
        config_path = active_world(test_settings).data_dir / "serverconfig.json"
        config_path.write_text('{"ServerName": "Test"}')

        tarball_bytes, md5 = _build_server_tarball(
            files={
                "VintagestoryServer.dll": b"v1.22.6-server",
                "VintagestoryLib.dll": b"v1.22.6-lib",
            }
        )
        respx.head(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200)
        )
        respx.get(VS_STABLE_API).mock(
            return_value=Response(200, json=_mock_version_metadata("1.22.6", md5))
        )
        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(
                200,
                content=tarball_bytes,
                headers={"content-length": str(len(tarball_bytes))},
            )
        )

        service = ServerService(test_settings)
        progress = await service.install_server("1.22.6", force=True)
        await service.close()

        assert progress.state == ServerState.INSTALLED
        assert progress.version == "1.22.6"
        assert (test_settings.server_dir / "VintagestoryServer.dll").read_bytes() == (
            b"v1.22.6-server"
        )
        assert (test_settings.server_dir / "VintagestoryLib.dll").read_bytes() == b"v1.22.6-lib"
        assert not (test_settings.server_dir / "obsolete.dll").exists()
        assert service.get_installed_version() == "1.22.6"
        assert config_path.read_text() == '{"ServerName": "Test"}'
        assert _staging_dirs(test_settings) == []


class TestLockCoordinationAndConflictEnforcement:
    """Tests for lock coordination and 409 conflict enforcement."""

    @pytest.mark.parametrize(
        "active_state", [ServerState.RUNNING, ServerState.STARTING, ServerState.STOPPING]
    )
    @pytest.mark.parametrize("force", [True, False])
    def test_post_install_while_server_active_returns_409_server_running(
        self,
        routed_app: tuple[FastAPI, ServerService, Settings],
        active_state: ServerState,
        force: bool,
    ) -> None:
        """POST /server/install rejects with 409 SERVER_RUNNING when server is active."""
        app, service, settings = routed_app
        _seed_installed_server(settings, version="1.22.3")
        service._server_state = active_state
        if active_state == ServerState.RUNNING:
            proc = MagicMock()
            proc.returncode = None
            service._process = proc

        client = TestClient(app)
        response = client.post(
            "/api/v1alpha1/server/install",
            json={"version": "1.22.6", "force": force},
            headers={"X-API-Key": TEST_ADMIN_KEY},
        )

        assert response.status_code == 409
        detail = response.json()["detail"]
        assert detail["code"] == ErrorCode.SERVER_RUNNING

    @pytest.mark.parametrize(
        "active_state", [ServerState.RUNNING, ServerState.STARTING, ServerState.STOPPING]
    )
    @pytest.mark.asyncio
    async def test_service_install_while_server_active_returns_server_running_error(
        self, test_settings: Settings, active_state: ServerState
    ) -> None:
        """ServerService.install_server returns SERVER_RUNNING without network/disk changes."""
        _seed_installed_server(test_settings, version="1.22.3")
        service = ServerService(test_settings)
        service._server_state = active_state
        if active_state == ServerState.RUNNING:
            proc = MagicMock()
            proc.returncode = None
            service._process = proc

        progress = await service.install_server("1.22.6", force=True)
        await service.close()

        assert progress.state == ServerState.ERROR
        assert progress.error_code == ErrorCode.SERVER_RUNNING
        assert (test_settings.server_dir / "VintagestoryServer.dll").read_bytes() == (
            b"old-server-dll"
        )
        assert service.get_installed_version() == "1.22.3"

    def test_start_restart_uninstall_return_409_while_installing_state(
        self, routed_app: tuple[FastAPI, ServerService, Settings]
    ) -> None:
        """start/restart/uninstall return 409 INSTALLATION_IN_PROGRESS during install."""
        app, service, settings = routed_app
        _seed_installed_server(settings, version="1.22.3")
        service._install_state = ServerState.INSTALLING
        service._installing_version = "1.22.6"

        client = TestClient(app)
        for method, path in [
            ("POST", "/api/v1alpha1/server/start"),
            ("POST", "/api/v1alpha1/server/restart"),
            ("DELETE", "/api/v1alpha1/server"),
        ]:
            response = client.request(method, path, headers={"X-API-Key": TEST_ADMIN_KEY})
            assert response.status_code == 409, f"{method} {path} returned {response.status_code}"
            assert response.json()["detail"]["code"] == ErrorCode.INSTALLATION_IN_PROGRESS

    @pytest.mark.asyncio
    async def test_start_restart_uninstall_rejected_when_install_lock_held(
        self, installed_service: ServerService
    ) -> None:
        """Lifecycle operations immediately fail with INSTALLATION_IN_PROGRESS if lock is held."""
        async with installed_service._install_lock:
            for coro in (
                installed_service.start_server(),
                installed_service.restart_server(),
                installed_service.uninstall_server(),
            ):
                with pytest.raises(RuntimeError) as exc_info:
                    await coro
                assert str(exc_info.value) == ErrorCode.INSTALLATION_IN_PROGRESS

    def test_install_without_force_during_upgrade_returns_installation_in_progress(
        self, routed_app: tuple[FastAPI, ServerService, Settings]
    ) -> None:
        """POST /server/install without force during upgrade returns INSTALLATION_IN_PROGRESS."""
        app, service, settings = routed_app
        _seed_installed_server(settings, version="1.22.3")
        service._install_state = ServerState.INSTALLING
        service._installing_version = "1.22.6"

        client = TestClient(app)
        response = client.post(
            "/api/v1alpha1/server/install",
            json={"version": "1.22.6", "force": False},
            headers={"X-API-Key": TEST_ADMIN_KEY},
        )

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == ErrorCode.INSTALLATION_IN_PROGRESS

    @respx.mock
    @pytest.mark.asyncio
    async def test_concurrent_lifecycle_during_download_does_not_deadlock(
        self, test_settings: Settings
    ) -> None:
        """Paused install exposes INSTALLING and rejects lifecycle calls without deadlock."""
        _seed_installed_server(test_settings, version="1.22.3")
        tarball_bytes, md5 = _build_server_tarball()
        respx.head(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200)
        )
        respx.get(VS_STABLE_API).mock(
            return_value=Response(200, json=_mock_version_metadata("1.22.6", md5))
        )
        respx.get(VS_UNSTABLE_API).mock(return_value=Response(200, json={}))

        download_started = asyncio.Event()
        allow_finish = asyncio.Event()
        service = ServerService(test_settings)
        original_download = service.download_server

        async def paused_download(
            version: str,
            channel: str,
            progress_callback: object = None,
            *,
            dest_dir: Path | None = None,
        ) -> Path:
            del progress_callback
            download_started.set()
            await allow_finish.wait()
            return await original_download(version, channel, dest_dir=dest_dir)

        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(
                200,
                content=tarball_bytes,
                headers={"content-length": str(len(tarball_bytes))},
            )
        )

        with patch.object(service, "download_server", side_effect=paused_download):
            install_task = asyncio.create_task(service.install_server("1.22.6", force=True))
            await asyncio.wait_for(download_started.wait(), timeout=2.0)

            assert service.get_server_status().state == ServerState.INSTALLING
            assert service.get_server_status().version == "1.22.3"

            for coro in (
                service.start_server(),
                service.restart_server(),
                service.uninstall_server(),
            ):
                with pytest.raises(RuntimeError) as exc_info:
                    await asyncio.wait_for(coro, timeout=1.0)
                assert str(exc_info.value) == ErrorCode.INSTALLATION_IN_PROGRESS

            allow_finish.set()
            progress = await asyncio.wait_for(install_task, timeout=2.0)

        assert progress.state == ServerState.INSTALLED
        assert progress.version == "1.22.6"

        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 4321
            process.returncode = None
            process.send_signal = MagicMock()
            process.kill = MagicMock()
            _configure_stream_mocks(process)
            process.wait = AsyncMock(return_value=0)
            mock_exec.return_value = process

            start_resp = await service.start_server()
            assert start_resp.new_state == ServerState.RUNNING
            await service._cancel_background_tasks()

        await service.close()

    @pytest.mark.asyncio
    async def test_concurrent_install_while_start_holds_lifecycle_lock(
        self, test_settings: Settings
    ) -> None:
        """Install called while start_server is spawning rejects cleanly with SERVER_RUNNING."""
        _seed_installed_server(test_settings, version="1.22.3")
        service = ServerService(test_settings)

        spawn_started = asyncio.Event()
        allow_spawn = asyncio.Event()

        async def slow_spawn(*_args: object, **_kwargs: object) -> AsyncMock:
            spawn_started.set()
            await allow_spawn.wait()
            process = AsyncMock()
            process.pid = 9876
            process.returncode = None
            process.send_signal = MagicMock()
            process.kill = MagicMock()
            _configure_stream_mocks(process)
            process.wait = AsyncMock(return_value=0)
            return process

        with patch("asyncio.create_subprocess_exec", side_effect=slow_spawn):
            start_task = asyncio.create_task(service.start_server())
            await asyncio.wait_for(spawn_started.wait(), timeout=2.0)

            install_progress = await asyncio.wait_for(
                service.install_server("1.22.6", force=True), timeout=1.0
            )
            assert install_progress.state == ServerState.ERROR
            assert install_progress.error_code == ErrorCode.SERVER_RUNNING

            allow_spawn.set()
            start_resp = await asyncio.wait_for(start_task, timeout=2.0)
            assert start_resp.new_state == ServerState.RUNNING
            await service._cancel_background_tasks()

        await service.close()


class TestRealInstallStateAndApiContracts:
    """Tests for real install state reporting in /server/status and /server/install/status."""

    def test_status_reports_installing_during_fresh_install_and_preserves_fields(
        self, routed_app: tuple[FastAPI, ServerService, Settings], monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """GET /server/status returns state=installing with version=None during fresh install."""
        app, service, _settings = routed_app
        cache = get_versions_cache()
        cache.set_latest_versions(stable="1.22.6", unstable="1.23.0-pre.1")
        fake_disk = DiskSpaceData(
            total_gb=100.0, used_gb=25.0, available_gb=75.0, usage_percent=25.0, warning=False
        )
        monkeypatch.setattr(
            "vintagestory_api.routers.health.get_disk_space_data", lambda: fake_disk
        )

        service._install_state = ServerState.INSTALLING
        service._install_stage = InstallationStage.DOWNLOADING
        service._install_percentage = 42
        service._installing_version = "1.22.6"

        client = TestClient(app)
        status_resp = client.get(
            "/api/v1alpha1/server/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        )
        install_resp = client.get(
            "/api/v1alpha1/server/install/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        )

        assert status_resp.status_code == 200
        status_data = status_resp.json()["data"]
        assert set(status_data.keys()) == {
            "state",
            "version",
            "build",
            "build_version",
            "update_version",
            "newer_game_version",
            "uptime_seconds",
            "last_exit_code",
            "available_stable_version",
            "available_unstable_version",
            "version_last_checked",
            "disk_space",
        }
        assert status_data["state"] == "installing"
        assert status_data["version"] is None
        assert status_data["build"] is None
        assert status_data["build_version"] is None
        assert status_data["update_version"] is None
        assert status_data["uptime_seconds"] is None
        assert status_data["last_exit_code"] is None
        assert status_data["available_stable_version"] == "1.22.6"
        assert status_data["available_unstable_version"] == "1.23.0-pre.1"
        assert status_data["version_last_checked"] is not None
        assert status_data["disk_space"] == fake_disk.model_dump()

        assert install_resp.status_code == 200
        install_data = install_resp.json()["data"]
        assert set(install_data.keys()) == {
            "state",
            "stage",
            "percentage",
            "version",
            "error",
            "error_code",
            "message",
        }
        assert install_data["state"] == "installing"
        assert install_data["stage"] == "downloading"
        assert install_data["percentage"] == 42
        assert install_data["version"] == "1.22.6"

    def test_status_reports_installing_with_prior_version_during_upgrade(
        self, routed_app: tuple[FastAPI, ServerService, Settings], monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """GET /server/status returns state=installing with installed version during upgrade."""
        app, service, settings = routed_app
        _seed_installed_server(settings, version="1.22.3")
        cache = get_versions_cache()
        cache.set_latest_versions(stable="1.22.6")
        fake_disk = DiskSpaceData(
            total_gb=100.0, used_gb=30.0, available_gb=70.0, usage_percent=30.0, warning=False
        )
        monkeypatch.setattr(
            "vintagestory_api.routers.health.get_disk_space_data", lambda: fake_disk
        )

        service._install_state = ServerState.INSTALLING
        service._install_stage = InstallationStage.EXTRACTING
        service._installing_version = "1.22.6"

        client = TestClient(app)
        status_resp = client.get(
            "/api/v1alpha1/server/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        )
        install_resp = client.get(
            "/api/v1alpha1/server/install/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        )

        assert status_resp.status_code == 200
        status_data = status_resp.json()["data"]
        assert status_data["state"] == "installing"
        assert status_data["version"] == "1.22.3"
        assert status_data["available_stable_version"] == "1.22.6"
        assert status_data["disk_space"] == fake_disk.model_dump()

        assert install_resp.status_code == 200
        install_data = install_resp.json()["data"]
        assert install_data["state"] == "installing"
        assert install_data["stage"] == "extracting"
        assert install_data["version"] == "1.22.6"

    @respx.mock
    def test_status_reports_error_after_failed_fresh_install_and_allows_retry(
        self, routed_app: tuple[FastAPI, ServerService, Settings], monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Failed fresh install reports state=error and retry succeeds without force."""
        app, service, _settings = routed_app
        cache = get_versions_cache()
        cache.set_latest_versions(stable="1.22.6")
        fake_disk = DiskSpaceData(
            total_gb=100.0, used_gb=20.0, available_gb=80.0, usage_percent=20.0, warning=False
        )
        monkeypatch.setattr(
            "vintagestory_api.routers.health.get_disk_space_data", lambda: fake_disk
        )

        respx.head(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(200)
        )
        respx.get(VS_STABLE_API).mock(return_value=Response(200, json={}))
        respx.get(VS_UNSTABLE_API).mock(return_value=Response(200, json={}))
        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(500)
        )

        client = TestClient(app)
        start_resp = client.post(
            "/api/v1alpha1/server/install",
            json={"version": "1.22.6"},
            headers={"X-API-Key": TEST_ADMIN_KEY},
        )
        assert start_resp.status_code == 200

        status_resp = client.get(
            "/api/v1alpha1/server/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        )
        install_resp = client.get(
            "/api/v1alpha1/server/install/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        )

        status_data = status_resp.json()["data"]
        assert status_data["state"] == "error"
        assert status_data["version"] is None
        assert status_data["available_stable_version"] == "1.22.6"
        assert status_data["disk_space"] == fake_disk.model_dump()

        install_data = install_resp.json()["data"]
        assert install_data["state"] == "error"
        assert install_data["version"] == "1.22.6"
        assert install_data["error_code"] == ErrorCode.INSTALLATION_FAILED
        assert install_data["stage"] is None
        assert install_data["percentage"] is None

        # Retry without force=True succeeds
        tarball_bytes, md5 = _build_server_tarball()
        respx.get(VS_STABLE_API).mock(
            return_value=Response(200, json=_mock_version_metadata("1.22.6", md5))
        )
        respx.get(f"{VS_CDN_BASE}/stable/vs_server_linux-x64_1.22.6.tar.gz").mock(
            return_value=Response(
                200,
                content=tarball_bytes,
                headers={"content-length": str(len(tarball_bytes))},
            )
        )

        retry_resp = client.post(
            "/api/v1alpha1/server/install",
            json={"version": "1.22.6"},
            headers={"X-API-Key": TEST_ADMIN_KEY},
        )
        assert retry_resp.status_code == 200
        assert service.is_installed()
        assert (
            client.get("/api/v1alpha1/server/status", headers={"X-API-Key": TEST_ADMIN_KEY}).json()[
                "data"
            ]["state"]
            == "installed"
        )

    @respx.mock
    def test_status_reports_intact_installed_server_after_failed_upgrade(
        self, routed_app: tuple[FastAPI, ServerService, Settings]
    ) -> None:
        """Failed upgrade keeps /server/status=installed and /install/status=error."""
        app, _service, settings = routed_app
        _seed_installed_server(settings, version="1.22.3")

        respx.head(re.compile(r".*/stable/.*")).mock(return_value=Response(200))
        respx.get(VS_STABLE_API).mock(return_value=Response(200, json={}))
        respx.get(VS_UNSTABLE_API).mock(return_value=Response(200, json={}))
        respx.get(re.compile(r".*/stable/.*\.tar\.gz")).mock(return_value=Response(500))

        client = TestClient(app)
        resp = client.post(
            "/api/v1alpha1/server/install",
            json={"version": "1.22.6", "force": True},
            headers={"X-API-Key": TEST_ADMIN_KEY},
        )
        assert resp.status_code == 200

        status_data = client.get(
            "/api/v1alpha1/server/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        ).json()["data"]
        install_data = client.get(
            "/api/v1alpha1/server/install/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        ).json()["data"]

        assert status_data["state"] == "installed"
        assert status_data["version"] == "1.22.3"
        assert install_data["state"] == "error"
        assert install_data["version"] == "1.22.6"
        assert install_data["error_code"] == ErrorCode.INSTALLATION_FAILED
        assert install_data["stage"] is None
        assert install_data["percentage"] is None
        assert set(install_data.keys()) == {
            "state",
            "stage",
            "percentage",
            "version",
            "error",
            "error_code",
            "message",
        }
