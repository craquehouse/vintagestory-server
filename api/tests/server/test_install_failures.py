"""What a failed server installation says and keeps (VSS-rx8q)."""

import asyncio
import errno
import io
import os
import tarfile
import zlib
from collections.abc import AsyncGenerator, Awaitable, Callable, Generator
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from vintagestory_api.config import Settings
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.server import InstallProgress, ServerState
from vintagestory_api.services import server as server_module
from vintagestory_api.services.install_errors import (
    DownloadServerError,
    InstallRecordsMismatchError,
    ServerNotPutBackError,
    install_failure_reason,
)
from vintagestory_api.services.install_recovery import (
    REQUIRED_SERVER_FILES,
    recover_interrupted_install,
    write_version_marker,
)
from vintagestory_api.services.server import (
    VS_CDN_BASE,
    VS_STABLE_API,
    VS_UNSTABLE_API,
    ServerService,
    get_server_service,
)

OLD = "1.22.3"
NEW = "1.22.6"
STABLE_FILE = f"{VS_CDN_BASE}/stable/vs_server_linux-x64_{NEW}.tar.gz"
UNSTABLE_FILE = f"{VS_CDN_BASE}/unstable/vs_server_linux-x64_{NEW}.tar.gz"


def server_archive() -> bytes:
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
        for name in REQUIRED_SERVER_FILES:
            info = tarfile.TarInfo(name)
            info.size = len(NEW)
            tar.addfile(info, io.BytesIO(NEW.encode()))
    return buffer.getvalue()


def version_list(*versions: str) -> dict[str, object]:
    return {
        version: {
            "linuxserver": {
                "filename": f"{version}.tar.gz",
                "filesize": "40 MB",
                "md5": "",
                "urls": {"cdn": "https://cdn.example", "local": "https://local.example"},
            }
        }
        for version in versions
    }


def make_server(directory: Path, version: str) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    for name in REQUIRED_SERVER_FILES:
        (directory / name).write_text(version)


def staging_dirs(settings: Settings) -> list[str]:
    return sorted(p.name for p in settings.data_dir.iterdir() if p.name.startswith("."))


def assert_readable(progress: InstallProgress, settings: Settings) -> str:
    """The failure has a reason, and it names no internal path."""
    assert progress.state == ServerState.ERROR
    assert progress.error
    assert str(settings.data_dir) not in progress.error
    assert "server-staging" not in progress.error
    return progress.error


@pytest.fixture
def service(installed_settings: Settings) -> ServerService:
    """A stopped server of version 1.22.3."""
    make_server(installed_settings.server_dir, OLD)
    return ServerService(installed_settings)


@pytest.fixture
def mocked_servers() -> Generator[respx.MockRouter]:
    """The VintageStory servers, with a good archive of 1.22.6."""
    with respx.mock(assert_all_called=False) as mock:
        mock.head(STABLE_FILE).respond(200)
        mock.get(STABLE_FILE).respond(200, content=server_archive())
        mock.get(VS_STABLE_API).respond(200, json={})
        mock.get(VS_UNSTABLE_API).respond(200, json={})
        yield mock


class TestStalledDownload:
    """Against a real socket: the limit is for a wait without data, not for the whole time."""

    STALL_SECONDS = 0.5

    @asynccontextmanager
    async def _download_server(
        self,
        monkeypatch: pytest.MonkeyPatch,
        send_body: Callable[[asyncio.StreamWriter, bytes], Awaitable[None]],
    ) -> AsyncGenerator[None]:
        body = server_archive()

        async def handle(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
            request = await reader.readuntil(b"\r\n\r\n")
            found = b".tar.gz" in request
            status = "200 OK" if found else "404 Not Found"
            length = len(body) if found else 0
            writer.write(
                f"HTTP/1.1 {status}\r\nContent-Length: {length}\r\n"
                "Connection: close\r\n\r\n".encode()
            )
            await writer.drain()
            if found and request.startswith(b"GET"):
                await send_body(writer, body)
            writer.close()

        listener = await asyncio.start_server(handle, "127.0.0.1", 0)
        base = f"http://127.0.0.1:{listener.sockets[0].getsockname()[1]}"
        for name in ("VS_CDN_BASE", "VS_STABLE_API", "VS_UNSTABLE_API"):
            monkeypatch.setattr(server_module, name, base)
        monkeypatch.setattr(server_module, "DOWNLOAD_STALL_SECONDS", self.STALL_SECONDS)
        try:
            yield
        finally:
            listener.close()

    async def test_a_stalled_download_fails_with_a_reason(
        self, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        stalled = asyncio.Event()

        async def half_then_nothing(writer: asyncio.StreamWriter, body: bytes) -> None:
            writer.write(body[: len(body) // 2])
            await writer.drain()
            await stalled.wait()

        async with self._download_server(monkeypatch, half_then_nothing):
            progress = await asyncio.wait_for(service.install_server(NEW, force=True), 5)
            stalled.set()
            await service.close()

        assert "stopped sending data" in assert_readable(progress, service.settings)
        assert progress.error_code == ErrorCode.INSTALLATION_FAILED
        assert progress.version == NEW
        assert service.get_installed_version() == OLD
        assert staging_dirs(service.settings) == []

    async def test_a_slow_download_that_keeps_moving_succeeds(
        self, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        pieces = 15

        async def slowly(writer: asyncio.StreamWriter, body: bytes) -> None:
            size = len(body) // pieces + 1
            for start in range(0, len(body), size):
                await asyncio.sleep(0.1)
                writer.write(body[start : start + size])
                await writer.drain()

        async with self._download_server(monkeypatch, slowly):
            loop = asyncio.get_running_loop()
            started = loop.time()
            progress = await service.install_server(NEW, force=True)
            took = loop.time() - started
            await service.close()

        assert took > 2 * self.STALL_SECONDS
        assert progress.state == ServerState.INSTALLED
        assert service.get_installed_version() == NEW

    def test_the_limit_is_about_a_minute(self) -> None:
        assert 30 <= server_module.DOWNLOAD_STALL_SECONDS <= 60


class TestFailureReasons:
    PATH = "/data/.server-staging-abcd/server/VintagestoryLib.dll"

    @pytest.mark.parametrize(
        ("error", "expected"),
        [
            (httpx.ReadTimeout(""), "stopped sending data"),
            (httpx.ConnectTimeout(""), "could not be reached"),
            (httpx.ConnectError("[Errno -2] Name or service not known"), "could not be reached"),
            (httpx.RemoteProtocolError(""), "connection to the download server was lost"),
            (
                httpx.HTTPStatusError(
                    "long text",
                    request=httpx.Request("GET", "https://cdn.example"),
                    response=httpx.Response(503),
                ),
                "answered with HTTP 503",
            ),
            (tarfile.ReadError(PATH), "archive is damaged"),
            (EOFError(), "archive is damaged"),
            (zlib.error(), "archive is damaged"),
            (OSError(errno.ENOSPC, "No space left on device", PATH), "not enough free disk space"),
            (PermissionError(errno.EACCES, "Permission denied", PATH), "not allowed to write"),
            (OSError(errno.EROFS, "Read-only file system", PATH), "not allowed to write"),
            (OSError(errno.EIO, "Input/output error", PATH), "(Input/output error)"),
            (OSError(), "(OSError)"),
            (ServerNotPutBackError(), "restart the manager"),
            (InstallRecordsMismatchError(), "Restart the manager to correct it"),
            (DownloadServerError("Told."), "Told."),
            (ValueError(PATH), "(ValueError)"),
            (KeyError(), "(KeyError)"),
        ],
    )
    def test_each_reason_is_readable_and_names_no_path(
        self, error: Exception, expected: str
    ) -> None:
        reason = install_failure_reason(error)

        assert expected in reason
        assert "/data" not in reason

    @pytest.mark.usefixtures("mocked_servers")
    async def test_a_data_directory_that_is_not_writable(
        self, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Cases 7 and 8: another install's directory may hold the only old server."""
        kept = service.settings.data_dir / ".server-staging-other"
        make_server(kept / "backup", "1.22.0")

        def refuse(**_kwargs: object) -> str:
            path = f"{service.settings.data_dir}/.server-staging-x"
            raise PermissionError(errno.EACCES, "Permission denied", path)

        monkeypatch.setattr(server_module.tempfile, "mkdtemp", refuse)
        progress = await service.install_server(NEW, force=True)
        await service.close()

        assert "not allowed to write" in assert_readable(progress, service.settings)
        assert (kept / "backup" / "VintagestoryLib.dll").read_text() == "1.22.0"
        assert service.get_installed_version() == OLD

    @pytest.mark.usefixtures("mocked_servers")
    async def test_a_tarball_that_cannot_be_removed_does_not_hide_the_failure(
        self, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        (service.settings.server_dir / "old.tar.gz").write_bytes(b"x")

        def refuse(*_args: object, **_kwargs: object) -> None:
            raise PermissionError(errno.EACCES, "Permission denied")

        monkeypatch.setattr(Path, "unlink", refuse)
        progress = await service.install_server(NEW, force=True)
        await service.close()

        assert "not allowed to write" in assert_readable(progress, service.settings)


@pytest.mark.usefixtures("mocked_servers")
class TestLeftoversOfOtherInstalls:
    async def _install_that_cannot_be_rolled_back(
        self, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> InstallProgress:
        """The old server is moved away; then neither server can be moved into place."""
        live, rename = service.settings.server_dir, os.rename

        def refuse_into_place(source: Path, target: Path) -> None:
            if Path(target) == live:
                raise OSError(errno.EIO, "Input/output error", str(source))
            rename(source, target)

        with monkeypatch.context() as patch:
            patch.setattr(os, "rename", refuse_into_place)
            return await service.install_server(NEW, force=True)

    async def test_a_backup_that_could_not_be_put_back_is_kept_and_recovered(
        self, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Case 4."""
        settings = service.settings
        progress = await self._install_that_cannot_be_rolled_back(service, monkeypatch)
        await service.close()

        assert "restart the manager" in assert_readable(progress, settings)
        [name] = staging_dirs(settings)
        assert (settings.data_dir / name / "backup" / "VintagestoryLib.dll").read_text() == OLD

        recover_interrupted_install(settings)

        restarted = ServerService(settings)
        assert restarted.is_installed()
        assert restarted.get_installed_version() == OLD
        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == OLD
        assert staging_dirs(settings) == []

    async def test_the_kept_backup_survives_another_failed_install(
        self,
        service: ServerService,
        monkeypatch: pytest.MonkeyPatch,
        mocked_servers: respx.MockRouter,
    ) -> None:
        await self._install_that_cannot_be_rolled_back(service, monkeypatch)
        [name] = staging_dirs(service.settings)

        mocked_servers.get(STABLE_FILE).respond(500)
        progress = await service.install_server(NEW)
        await service.close()

        assert_readable(progress, service.settings)
        assert staging_dirs(service.settings) == [name]

    async def test_a_version_that_cannot_be_recorded_and_files_that_cannot_be_moved_back(
        self, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The new server stays in place, the old one is kept, and the next start records
        the version of the files that are there."""
        settings, rename = service.settings, os.rename

        def refuse(source: Path, target: Path) -> None:
            if Path(source) == settings.server_dir and Path(target).name == "server":
                raise OSError(errno.EIO, "Input/output error")
            if Path(target).name == "current_version":
                raise OSError(errno.EIO, "Input/output error")
            rename(source, target)

        with monkeypatch.context() as patch:
            patch.setattr(os, "rename", refuse)
            progress = await service.install_server(NEW, force=True)
        await service.close()

        assert_readable(progress, settings)
        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == NEW

        recover_interrupted_install(settings)

        assert ServerService(settings).get_installed_version() == NEW
        assert staging_dirs(settings) == []

    async def test_a_version_that_cannot_be_put_back_on_record_keeps_the_staging(
        self, service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """The build record fails, the old server is moved back, and then the old version
        cannot be written again: the reason says so (the old server is not lost), and the
        next start puts the version of the files back on record."""
        settings, rename = service.settings, os.rename
        write_version_marker(settings.server_dir, OLD)
        version_file = settings.vsmanager_dir / "current_version"
        writes: list[Path] = []

        def refuse_second_version_write(source: Path, target: Path) -> None:
            if Path(target) == version_file:
                writes.append(Path(target))
                if len(writes) > 1:
                    raise OSError(errno.EIO, "Input/output error")
            rename(source, target)

        def disk_full(*_args: object) -> None:
            raise OSError(errno.ENOSPC, "No space left on device")

        with monkeypatch.context() as patch:
            patch.setattr(os, "rename", refuse_second_version_write)
            patch.setattr(server_module, "save_installed_build", disk_full)
            progress = await service.install_server(NEW, force=True)
        await service.close()

        reason = assert_readable(progress, settings)
        assert "Restart the manager" in reason
        assert "previous server could not be put back" not in reason
        assert (settings.server_dir / "VintagestoryLib.dll").read_text() == OLD
        [name] = staging_dirs(settings)
        assert not (settings.data_dir / name / "backup").exists()
        assert ServerService(settings).get_installed_version() == NEW

        recover_interrupted_install(settings)

        assert ServerService(settings).get_installed_version() == OLD
        assert staging_dirs(settings) == []

    async def test_a_successful_install_removes_what_earlier_ones_left(
        self, service: ServerService
    ) -> None:
        """Case 2."""
        for name in (".server-staging-one", ".server-staging-two", ".server-discard-three"):
            make_server(service.settings.data_dir / name / "server", "1.22.0")

        progress = await service.install_server(NEW, force=True)
        await service.close()

        assert progress.state == ServerState.INSTALLED
        assert staging_dirs(service.settings) == []

    async def test_a_failed_install_leaves_them(
        self, service: ServerService, mocked_servers: respx.MockRouter
    ) -> None:
        make_server(service.settings.data_dir / ".server-staging-one" / "backup", "1.22.0")
        mocked_servers.get(STABLE_FILE).respond(500)

        await service.install_server(NEW, force=True)
        await service.close()

        assert staging_dirs(service.settings) == [".server-staging-one"]

    async def test_a_removed_server_does_not_come_back_at_the_next_start(
        self, service: ServerService
    ) -> None:
        path = service.settings.data_dir / ".server-staging-one"
        make_server(path / "server", NEW)
        (path / "server" / ".vsmanager-version").write_text(NEW)

        await service.uninstall_server()
        recover_interrupted_install(service.settings)

        assert not service.is_installed()
        assert staging_dirs(service.settings) == []


class TestVersionThatCannotBeChecked:
    """Case 6: only a version the servers do not have is "not found"."""

    @pytest.fixture
    def client(self, service: ServerService) -> Generator[TestClient]:
        from vintagestory_api.main import app

        app.dependency_overrides[get_settings] = lambda: service.settings
        app.dependency_overrides[get_server_service] = lambda: service
        try:
            yield TestClient(app, headers={"X-API-Key": service.settings.api_key_admin})
        finally:
            app.dependency_overrides.clear()

    @staticmethod
    def _install(client: TestClient, version: str = NEW) -> tuple[int, str, str]:
        response = client.post(
            "/api/v1alpha1/server/install", json={"version": version, "force": True}
        )
        detail = response.json()["detail"]
        return response.status_code, detail["code"], detail["message"]

    @respx.mock
    def test_an_unreachable_download_server(self, client: TestClient) -> None:
        respx.head(STABLE_FILE).mock(side_effect=httpx.ConnectError("refused"))
        respx.head(UNSTABLE_FILE).mock(side_effect=httpx.ConnectTimeout(""))
        respx.get(VS_STABLE_API).respond(200, json=version_list(NEW))

        status, code, message = self._install(client)

        assert (status, code) == (502, ErrorCode.EXTERNAL_API_ERROR)
        assert "could not be reached" in message
        assert NEW in message

    @respx.mock
    def test_nothing_can_be_reached(self, client: TestClient) -> None:
        respx.route().mock(side_effect=httpx.ConnectError("refused"))

        assert self._install(client)[:2] == (502, ErrorCode.EXTERNAL_API_ERROR)

    @respx.mock
    def test_a_download_server_with_a_fault(self, client: TestClient) -> None:
        respx.head(STABLE_FILE).respond(503)
        respx.head(UNSTABLE_FILE).respond(404)
        respx.get(VS_STABLE_API).respond(200, json=version_list(NEW))

        status, code, message = self._install(client)

        assert (status, code) == (502, ErrorCode.EXTERNAL_API_ERROR)
        assert "HTTP 503" in message

    @respx.mock
    def test_unreachable_but_missing_from_both_lists(self, client: TestClient) -> None:
        respx.head(STABLE_FILE).mock(side_effect=httpx.ConnectError("refused"))
        respx.head(UNSTABLE_FILE).mock(side_effect=httpx.ConnectError("refused"))
        respx.get(VS_STABLE_API).respond(200, json=version_list("1.22.5"))
        respx.get(VS_UNSTABLE_API).respond(200, json={})

        assert self._install(client)[:2] == (404, ErrorCode.VERSION_NOT_FOUND)

    @respx.mock
    def test_the_download_server_says_404(self, client: TestClient) -> None:
        respx.head(STABLE_FILE).respond(404)
        respx.head(UNSTABLE_FILE).respond(404)

        assert self._install(client)[:2] == (404, ErrorCode.VERSION_NOT_FOUND)

    @respx.mock
    def test_an_alias_when_the_list_cannot_be_read(self, client: TestClient) -> None:
        respx.get(VS_STABLE_API).mock(side_effect=httpx.ConnectError("refused"))

        status, code, message = self._install(client, "stable")

        assert (status, code) == (502, ErrorCode.EXTERNAL_API_ERROR)
        assert "version list could not be read" in message

    @respx.mock
    @pytest.mark.parametrize("version", [NEW, "stable"])
    async def test_the_network_fails_after_the_request_was_accepted(
        self, service: ServerService, version: str
    ) -> None:
        respx.route().mock(side_effect=httpx.ConnectError("refused"))

        progress = await service.install_server(version, force=True)
        await service.close()

        assert_readable(progress, service.settings)
        assert progress.error_code == ErrorCode.EXTERNAL_API_ERROR
        assert service.get_installed_version() == OLD
