"""Installing Stratum (Story 33.4, Epic 33 ADR-3 decisions 2 to 5).

A fake release (`stratum_helpers`): a zip built here whose `StratumServer` is a shell script
that prepares as Stratum does, served by respx. No test reaches GitHub or the vintagestory
hosts.
"""

import errno
import json
import os
from collections.abc import AsyncGenerator, Callable
from pathlib import Path

import httpx
import pytest
import respx

from vintagestory_api.config import Settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.server import InstallationStage, ServerBuild, ServerState
from vintagestory_api.services.install_recovery import (
    BUILD_MARKER,
    BUILD_RECORD,
    VERSION_MARKER,
    InstalledBuild,
    recover_interrupted_install,
    write_version_marker,
)
from vintagestory_api.services.mod_releases import ReleaseAsset
from vintagestory_api.services.server import ServerService
from vintagestory_api.services.stratum_releases import STRATUM_RELEASES_API

from .conftest import close_service
from .stratum_helpers import (
    BASE_VERSION,
    PREPARE_OK,
    STRATUM_VERSION,
    build_zip,
    github_release,
    launcher_script,
    serve_release,
)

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
    await close_service(service)


def install_vanilla(settings: Settings, version: str = "1.22.6") -> None:
    """An installed vanilla server, as a vanilla install leaves it."""
    settings.server_dir.mkdir(parents=True, exist_ok=True)
    for name in ("VintagestoryServer.dll", "VintagestoryLib.dll"):
        (settings.server_dir / name).write_text(f"vanilla {version}")
    write_version_marker(settings.server_dir, version)
    (settings.vsmanager_dir / "current_version").write_text(version)


def staging_left(settings: Settings) -> list[str]:
    return sorted(p.name for p in settings.data_dir.iterdir() if p.name.startswith("."))


def assert_vanilla_untouched(settings: Settings, service: ServerService) -> None:
    assert (settings.server_dir / "VintagestoryLib.dll").read_text() == "vanilla 1.22.6"
    assert service.get_installed_version() == "1.22.6"
    assert service.get_installed_build() == InstalledBuild(ServerBuild.VANILLA, "1.22.6")
    assert not (settings.vsmanager_dir / BUILD_RECORD).exists()
    assert staging_left(settings) == []


class TestInstall:
    @pytest.mark.parametrize("version", [STRATUM_VERSION, "stable", "unstable"])
    @respx.mock
    async def test_a_version_or_alias_is_installed(
        self, settings: Settings, service: ServerService, version: str
    ) -> None:
        release = serve_release()

        progress = await service.install_server(version, build=ServerBuild.STRATUM)

        assert progress.state == ServerState.INSTALLED, progress.error
        assert progress.version == BASE_VERSION
        assert release.zip_route.called
        server = settings.server_dir
        # Prepared in its own folder, with the flags ADR-3 decision 4 names
        assert (server / ".prepared-with").read_text().split() == [
            "--stratum-prepare-only",
            "--stratum-no-banner",
        ]
        assert Path((server / ".prepared-in").read_text().strip()).name == "server"
        assert (server / "StratumServer").stat().st_mode & 0o100
        # Tidied: the cache and the empty Data/ are gone; the rest is kept
        assert not (server / ".vanilla-cache").exists()
        assert not (server / "Data").exists()
        assert (server / "Mods").is_dir()
        assert (server / "LICENSE").is_file()
        assert not list(server.glob("*.zip"))
        # Recorded: the base version as the version, the build beside it
        assert (server / VERSION_MARKER).read_text() == BASE_VERSION
        assert json.loads((server / BUILD_MARKER).read_text()) == {
            "build": "stratum",
            "version": STRATUM_VERSION,
        }
        assert (settings.vsmanager_dir / "current_version").read_text() == BASE_VERSION
        assert service.get_installed_build() == STRATUM
        assert staging_left(settings) == []

    @respx.mock
    async def test_the_stages(
        self, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        serve_release()
        seen: list[InstallationStage | None] = []
        import vintagestory_api.services.server as server_module

        real_download = server_module.download_asset
        real_prepare, real_unpack = server_module.prepare, server_module.unpack

        async def download_asset(
            client: httpx.AsyncClient,
            asset: ReleaseAsset,
            dest_dir: Path,
            timeout: httpx.Timeout,
            on_progress: Callable[[int], None],
        ) -> tuple[Path, str]:
            seen.append(service.get_install_progress().stage)
            return await real_download(client, asset, dest_dir, timeout, on_progress)

        async def prepare(server_dir: Path, base_version: str, timeout: float) -> None:
            seen.append(service.get_install_progress().stage)
            await real_prepare(server_dir, base_version, timeout)

        def unpack(zip_path: Path, server_dir: Path) -> None:
            seen.append(service._install_stage)
            real_unpack(zip_path, server_dir)

        monkeypatch.setattr(server_module, "download_asset", download_asset)
        monkeypatch.setattr(server_module, "prepare", prepare)
        monkeypatch.setattr(server_module, "unpack", unpack)

        await service.install_server(STRATUM_VERSION, build=ServerBuild.STRATUM)

        assert seen == [
            InstallationStage.DOWNLOADING,
            InstallationStage.EXTRACTING,
            InstallationStage.PREPARING,
        ]

    @respx.mock
    async def test_a_data_folder_with_files_is_kept(
        self, settings: Settings, service: ServerService
    ) -> None:
        prepare = PREPARE_OK.replace("exit 0", "echo x > Data/kept\nexit 0")
        serve_release(build_zip(launcher_script(prepare)))

        progress = await service.install_server(STRATUM_VERSION, build=ServerBuild.STRATUM)

        assert progress.state == ServerState.INSTALLED, progress.error
        assert (settings.server_dir / "Data" / "kept").is_file()

    @respx.mock
    async def test_a_reinstall_over_stratum_needs_force(self, service: ServerService) -> None:
        serve_release()
        await service.install_server(STRATUM_VERSION, build=ServerBuild.STRATUM)

        refused = await service.install_server(STRATUM_VERSION, build=ServerBuild.STRATUM)
        again = await service.install_server(STRATUM_VERSION, build=ServerBuild.STRATUM, force=True)

        assert refused.error_code == ErrorCode.SERVER_ALREADY_INSTALLED
        assert again.state == ServerState.INSTALLED, again.error
        assert service.get_installed_build() == STRATUM

    @respx.mock
    async def test_a_switch_from_vanilla_with_force(
        self, settings: Settings, service: ServerService
    ) -> None:
        install_vanilla(settings)
        serve_release()

        progress = await service.install_server(
            STRATUM_VERSION, build=ServerBuild.STRATUM, force=True
        )

        assert progress.state == ServerState.INSTALLED, progress.error
        assert service.get_installed_build() == STRATUM
        assert service.get_installed_version() == BASE_VERSION


class TestRefusedBeforeTheInstallBegins:
    @respx.mock
    async def test_a_version_that_is_not_stratums(self, service: ServerService) -> None:
        progress = await service.install_server("1.22.7", build=ServerBuild.STRATUM)

        assert progress.error_code == ErrorCode.INVALID_VERSION
        assert len(respx.calls) == 0

    @respx.mock
    async def test_an_unknown_release(self, service: ServerService) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/tags/v1.22.7-stratum.99").mock(
            return_value=httpx.Response(404)
        )

        progress = await service.install_server("1.22.7-stratum.99", build=ServerBuild.STRATUM)

        assert progress.error_code == ErrorCode.VERSION_NOT_FOUND

    @respx.mock
    async def test_github_unreachable(self, service: ServerService) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/latest").mock(side_effect=httpx.ConnectError("down"))

        progress = await service.install_server("stable", build=ServerBuild.STRATUM)

        assert progress.error_code == ErrorCode.EXTERNAL_API_ERROR
        assert progress.error is not None and "GitHub" in progress.error

    @respx.mock
    async def test_a_base_version_below_the_floor(self, service: ServerService) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/tags/v1.21.6-stratum.1").mock(
            return_value=httpx.Response(200, json=github_release("1.21.6-stratum.1"))
        )

        progress = await service.install_server("1.21.6-stratum.1", build=ServerBuild.STRATUM)

        assert progress.error_code == ErrorCode.VERSION_NOT_SUPPORTED

    @respx.mock
    async def test_a_release_without_a_linux_download(self, service: ServerService) -> None:
        release = github_release()
        release["assets"] = []
        respx.get(f"{STRATUM_RELEASES_API}/tags/v{STRATUM_VERSION}").mock(
            return_value=httpx.Response(200, json=release)
        )

        progress = await service.install_server(STRATUM_VERSION, build=ServerBuild.STRATUM)

        assert progress.error_code == ErrorCode.VERSION_NOT_FOUND


class TestFailuresLeaveTheInstalledServer:
    """AC 2: each failure answers its code and leaves vanilla 1.22.6 and its records."""

    @pytest.fixture(autouse=True)
    def vanilla(self, settings: Settings) -> None:
        install_vanilla(settings)

    @pytest.mark.parametrize(
        "digest", [None, "sha256:" + "0" * 64, "md5:abc"], ids=["missing", "wrong", "md5"]
    )
    @respx.mock
    async def test_a_digest_that_does_not_check(
        self, settings: Settings, service: ServerService, digest: str | None
    ) -> None:
        serve_release(digest=digest)

        progress = await service.install_server(
            STRATUM_VERSION, build=ServerBuild.STRATUM, force=True
        )

        assert progress.state == ServerState.ERROR
        assert progress.error_code == ErrorCode.CHECKSUM_MISMATCH
        assert progress.version == STRATUM_VERSION
        assert_vanilla_untouched(settings, service)

    @pytest.mark.parametrize(
        ("prepare", "words"),
        [
            ("echo 'Stratum: download failed'\nexit 1", "exit code 1"),
            (PREPARE_OK.replace("echo lib > VintagestoryLib.dll", ""), "VintagestoryLib.dll"),
            (PREPARE_OK.replace("printf '{base}'", "printf '1.22.6'"), "Vintage Story 1.22.7"),
            (PREPARE_OK.replace("printf '{base}' > .stratum-base", ""), "Vintage Story 1.22.7"),
        ],
        ids=["exit-1", "missing-dll", "other-base", "no-base"],
    )
    @respx.mock
    async def test_a_prepare_that_fails(
        self, settings: Settings, service: ServerService, prepare: str, words: str
    ) -> None:
        serve_release(build_zip(launcher_script(prepare)))

        progress = await service.install_server(
            STRATUM_VERSION, build=ServerBuild.STRATUM, force=True
        )

        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert progress.error is not None and words in progress.error
        assert_vanilla_untouched(settings, service)

    @respx.mock
    async def test_a_prepare_that_times_out_is_killed(
        self,
        settings: Settings,
        service: ServerService,
        monkeypatch: pytest.MonkeyPatch,
        tmp_path: Path,
    ) -> None:
        monkeypatch.setattr("vintagestory_api.services.server.STRATUM_PREPARE_TIMEOUT_SECONDS", 0.5)
        # Outside the staging folder, which the failure deletes; `exec` keeps the PID
        pid_file = tmp_path / "prepare.pid"
        serve_release(build_zip(launcher_script(f"echo $$ > '{pid_file}'\nexec sleep 30")))

        progress = await service.install_server(
            STRATUM_VERSION, build=ServerBuild.STRATUM, force=True
        )

        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert progress.error is not None and "took longer than" in progress.error
        assert_vanilla_untouched(settings, service)
        pid = int(pid_file.read_text())
        with pytest.raises(ProcessLookupError):
            os.kill(pid, 0)

    @pytest.mark.parametrize(
        "zip_bytes",
        [
            build_zip(None),
            build_zip(launcher_script(), {"../escape.txt": b"x"}),
            build_zip(launcher_script(), {"/abs.txt": b"x"}),
            build_zip(launcher_script(), link="Mods/link"),
            b"not a zip",
        ],
        ids=["no-launcher", "dot-dot", "absolute", "link", "not-a-zip"],
    )
    @respx.mock
    async def test_a_bad_archive(
        self, settings: Settings, service: ServerService, zip_bytes: bytes
    ) -> None:
        serve_release(zip_bytes)

        progress = await service.install_server(
            STRATUM_VERSION, build=ServerBuild.STRATUM, force=True
        )

        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert not (settings.data_dir / "escape.txt").exists()
        assert_vanilla_untouched(settings, service)

    @respx.mock
    async def test_a_download_that_fails(self, settings: Settings, service: ServerService) -> None:
        release = serve_release()
        release.zip_route.mock(return_value=httpx.Response(502))

        progress = await service.install_server(
            STRATUM_VERSION, build=ServerBuild.STRATUM, force=True
        )

        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert progress.error is not None and "HTTP 502" in progress.error
        assert_vanilla_untouched(settings, service)

    @respx.mock
    async def test_a_version_that_cannot_be_put_back_on_record(
        self, settings: Settings, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The build record fails after the version was written, vanilla is moved back, and
        the old version cannot be written again: the staging folder is kept, and the next
        start puts vanilla's version and build back on record from its markers."""
        serve_release()
        version_file = settings.vsmanager_dir / "current_version"
        real_rename = os.rename
        writes: list[Path] = []

        def refuse_second_version_write(source: Path, target: Path) -> None:
            if Path(target) == version_file:
                writes.append(Path(target))
                if len(writes) > 1:
                    raise OSError(errno.EIO, "Input/output error")
            real_rename(source, target)

        def disk_full(*_args: object) -> None:
            raise OSError(errno.ENOSPC, "No space left on device")

        with monkeypatch.context() as patch:
            patch.setattr(os, "rename", refuse_second_version_write)
            patch.setattr("vintagestory_api.services.server.save_installed_build", disk_full)
            progress = await service.install_server(
                STRATUM_VERSION, build=ServerBuild.STRATUM, force=True
            )

        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert progress.error is not None and "Restart the manager" in progress.error
        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == "vanilla 1.22.6"
        assert len(staging_left(settings)) == 1
        assert service.get_installed_version() == BASE_VERSION

        recover_interrupted_install(settings)

        assert_vanilla_untouched(settings, service)


class TestVanillaIsUnchanged:
    async def test_the_default_build_is_vanilla(
        self, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        called: list[str] = []

        async def vanilla(version: str, *, force: bool = False) -> object:
            called.append(version)
            return service.get_install_progress()

        monkeypatch.setattr(service, "_install_server_locked", vanilla)

        await service.install_server("1.22.7")

        assert called == ["1.22.7"]
