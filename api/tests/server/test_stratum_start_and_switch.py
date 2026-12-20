"""Starting Stratum, and switching between builds (Story 33.4, Epic 33 ADR-3 decisions 6 to 8).

The fake `StratumServer` (`stratum_helpers`) runs as a real process here: it prints the
lines Stratum prints (Story 33.0) and answers console commands, so readiness, the console,
player tracking, stop and restart are seen working on it.
"""

import asyncio
import json
import re
from collections.abc import AsyncGenerator
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
import respx

from vintagestory_api.config import Settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.server import ServerBuild, ServerState
from vintagestory_api.services.install_recovery import InstalledBuild, write_version_marker
from vintagestory_api.services.server import (
    VS_CDN_BASE,
    VS_STABLE_API,
    VS_UNSTABLE_API,
    ServerService,
)

from .conftest import close_service
from .stratum_helpers import BASE_VERSION, STRATUM_VERSION, serve_release
from .test_install import create_mock_server_tarball

STRATUM = InstalledBuild(ServerBuild.STRATUM, STRATUM_VERSION)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    settings = Settings(data_dir=tmp_path / "data", api_key_admin="test-admin-key")
    settings.ensure_data_directories()
    return settings


@pytest.fixture
async def service(settings: Settings) -> AsyncGenerator[ServerService]:
    service = ServerService(settings)
    yield service
    if service.game_server_pid is not None:
        await service.stop_server(timeout=5)
    await close_service(service)


def install_vanilla_files(settings: Settings, version: str = "1.22.6") -> None:
    settings.server_dir.mkdir(parents=True, exist_ok=True)
    for name in ("VintagestoryServer.dll", "VintagestoryLib.dll"):
        (settings.server_dir / name).write_text(f"vanilla {version}")
    write_version_marker(settings.server_dir, version)
    (settings.vsmanager_dir / "current_version").write_text(version)


def serve_vanilla() -> None:
    """A vanilla 1.22.8 on the (mocked) vintagestory hosts; no checksum is listed."""
    tarball, _ = create_mock_server_tarball(Path("/tmp"))
    respx.head(re.compile(rf"{re.escape(VS_CDN_BASE)}/stable/.*")).mock(
        return_value=httpx.Response(200)
    )
    respx.get(re.compile(rf"{re.escape(VS_CDN_BASE)}/stable/.*")).mock(
        return_value=httpx.Response(200, content=tarball)
    )
    respx.get(VS_STABLE_API).mock(return_value=httpx.Response(200, json={}))
    respx.get(VS_UNSTABLE_API).mock(return_value=httpx.Response(200, json={}))


def world_folders(settings: Settings) -> list[Path]:
    """`serverdata` and two other worlds, each with what a world holds after Stratum ran."""
    folders = [settings.data_dir / "serverdata"]
    folders += [settings.data_dir / "worlds" / name for name in ("second", "third")]
    for folder in folders:
        (folder / "Saves").mkdir(parents=True, exist_ok=True)
        (folder / "Saves" / "default.vcdbs").write_text(f"save of {folder.name}")
        (folder / "Mods").mkdir(exist_ok=True)
        (folder / "Mods" / "mod.zip").write_text("mod")
        (folder / "serverconfig.json").write_text('{"Roles": []}')
        (folder / "serverroles.json").write_text(f"roles of {folder.name}")
        (folder / "stratum.json").write_text("{}")
    (settings.data_dir / "worlds" / ".incoming-fourth").mkdir()
    (settings.data_dir / "worlds" / ".incoming-fourth" / "serverroles.json").write_text("x")
    return folders


def assert_worlds_kept(folders: list[Path]) -> None:
    for folder in folders:
        assert (folder / "Saves" / "default.vcdbs").read_text() == f"save of {folder.name}"
        assert (folder / "Mods" / "mod.zip").read_text() == "mod"
        assert (folder / "serverconfig.json").read_text() == '{"Roles": []}'
        assert (folder / "stratum.json").read_text() == "{}"


class TestStartCommand:
    async def _command(self, service: ServerService) -> tuple[list[str], dict[str, object]]:
        with patch("asyncio.create_subprocess_exec") as spawn:
            process = MagicMock()
            process.pid = 4242
            process.returncode = None
            process.wait = AsyncMock(return_value=0)
            process.stdout = None
            process.stderr = None
            spawn.return_value = process
            await service.start_server()
            return list(spawn.call_args.args), dict(spawn.call_args.kwargs)

    async def test_stratum_runs_its_launcher(
        self, settings: Settings, service: ServerService
    ) -> None:
        install_vanilla_files(settings, BASE_VERSION)
        (settings.vsmanager_dir / "server_build.json").write_text(
            json.dumps({"build": "stratum", "version": STRATUM_VERSION})
        )

        args, kwargs = await self._command(service)

        assert args == [
            str(settings.server_dir / "StratumServer"),
            "--stratum-skip-bootstrap",
            "--stratum-no-banner",
            "--dataPath",
            "serverdata",
        ]
        assert kwargs["cwd"] == str(settings.data_dir)

    async def test_vanilla_runs_as_before(self, settings: Settings, service: ServerService) -> None:
        install_vanilla_files(settings)

        args, kwargs = await self._command(service)

        assert args == [
            "dotnet",
            str(settings.server_dir / "VintagestoryServer.dll"),
            "--dataPath",
            "serverdata",
        ]
        assert kwargs["cwd"] == str(settings.data_dir)


async def wait_for(condition: object, what: str, seconds: float = 10) -> None:
    for _ in range(int(seconds / 0.05)):
        if callable(condition) and condition():
            return
        await asyncio.sleep(0.05)
    pytest.fail(f"timed out waiting for {what}")


def console_has(service: ServerService, text: str) -> bool:
    return any(text in line for line in service.console_buffer.get_history())


class TestStratumRuns:
    """AC 4 on a fake launcher that prints Stratum's lines."""

    @respx.mock
    async def test_start_console_players_stop_and_restart(
        self, settings: Settings, service: ServerService
    ) -> None:
        serve_release()
        installed = await service.install_server(STRATUM_VERSION, build=ServerBuild.STRATUM)
        assert installed.state == ServerState.INSTALLED, installed.error

        await service.start_server()
        await wait_for(lambda: service.game_ready, "the ready line")
        started_with = (settings.data_dir / ".stratum-started-with").read_text().split()
        assert started_with == [
            "--stratum-skip-bootstrap",
            "--stratum-no-banner",
            "--dataPath",
            "serverdata",
        ]
        await wait_for(lambda: service.players_online == 1, "the join line")

        assert await service.send_command("/stratum")
        await wait_for(
            lambda: console_has(service, f"Stratum {STRATUM_VERSION} (Vintage Story"),
            "the /stratum reply",
        )
        assert await service.send_command("/leave")
        await wait_for(lambda: service.players_online == 0, "the leave line")

        stopped = await service.stop_server(timeout=5)
        assert stopped.new_state == ServerState.INSTALLED
        assert service.game_server_pid is None

        await service.start_server()
        await wait_for(lambda: service.game_ready, "the ready line after a start")
        restarted = await service.restart_server(timeout=5)
        assert restarted.new_state == ServerState.RUNNING
        await wait_for(lambda: service.game_ready, "the ready line after a restart")


class TestSwitching:
    """AC 5: worlds are kept either way; `serverroles.json` is set aside only on a switch
    from vanilla (or nothing) to Stratum."""

    @respx.mock
    async def test_vanilla_to_stratum_sets_roles_aside_in_every_world(
        self, settings: Settings, service: ServerService
    ) -> None:
        install_vanilla_files(settings)
        folders = world_folders(settings)
        (folders[1] / "serverroles.json.bak").write_text("older backup")
        serve_release()

        progress = await service.install_server(
            STRATUM_VERSION, build=ServerBuild.STRATUM, force=True
        )

        assert progress.state == ServerState.INSTALLED, progress.error
        for folder in folders:
            assert not (folder / "serverroles.json").exists()
            assert (folder / "serverroles.json.bak").read_text() == f"roles of {folder.name}"
        incoming = settings.data_dir / "worlds" / ".incoming-fourth" / "serverroles.json"
        assert incoming.exists()
        assert_worlds_kept(folders)

    @respx.mock
    async def test_a_first_install_of_stratum_sets_leftover_roles_aside(
        self, settings: Settings, service: ServerService
    ) -> None:
        folders = world_folders(settings)
        serve_release()

        progress = await service.install_server(STRATUM_VERSION, build=ServerBuild.STRATUM)

        assert progress.state == ServerState.INSTALLED, progress.error
        assert all(not (f / "serverroles.json").exists() for f in folders)

    @respx.mock
    async def test_stratum_to_stratum_keeps_the_roles(
        self, settings: Settings, service: ServerService
    ) -> None:
        serve_release()
        await service.install_server(STRATUM_VERSION, build=ServerBuild.STRATUM)
        folders = world_folders(settings)

        progress = await service.install_server(
            STRATUM_VERSION, build=ServerBuild.STRATUM, force=True
        )

        assert progress.state == ServerState.INSTALLED, progress.error
        for folder in folders:
            assert (folder / "serverroles.json").read_text() == f"roles of {folder.name}"
            assert not (folder / "serverroles.json.bak").exists()

    @respx.mock
    async def test_stratum_to_vanilla_keeps_everything(
        self, settings: Settings, service: ServerService
    ) -> None:
        serve_release()
        await service.install_server(STRATUM_VERSION, build=ServerBuild.STRATUM)
        folders = world_folders(settings)
        serve_vanilla()

        progress = await service.install_server("1.22.8", force=True)

        assert progress.state == ServerState.INSTALLED, progress.error
        assert service.get_installed_build() == InstalledBuild(ServerBuild.VANILLA, "1.22.8")
        assert not (settings.server_dir / "StratumServer").exists()
        assert_worlds_kept(folders)
        for folder in folders:
            assert (folder / "serverroles.json").read_text() == f"roles of {folder.name}"

    @respx.mock
    async def test_a_failed_rename_fails_the_install_and_keeps_vanilla(
        self, settings: Settings, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        install_vanilla_files(settings)
        world_folders(settings)
        serve_release()

        def refuse(settings: Settings) -> list[Path]:
            raise PermissionError(13, "Permission denied")

        monkeypatch.setattr("vintagestory_api.services.server.set_aside_server_roles", refuse)

        progress = await service.install_server(
            STRATUM_VERSION, build=ServerBuild.STRATUM, force=True
        )

        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert progress.error is not None and "not allowed to write" in progress.error
        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == "vanilla 1.22.6"
        assert service.get_installed_build() == InstalledBuild(ServerBuild.VANILLA, "1.22.6")
        assert not [p for p in settings.data_dir.iterdir() if p.name.startswith(".server")]
