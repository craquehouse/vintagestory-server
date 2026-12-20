"""`POST /server/install` with `build` (Story 33.4, Epic 33 ADR-3 decision 2).

TestClient runs the background install after the answer, so the end-to-end test installs the
fake release (`stratum_helpers`) for real. No test reaches GitHub.
"""

from collections.abc import Generator
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from vintagestory_api.config import Settings
from vintagestory_api.models.server import ServerBuild, ServerState
from vintagestory_api.services.install_recovery import InstalledBuild
from vintagestory_api.services.server import ServerService, get_server_service
from vintagestory_api.services.stratum_releases import STRATUM_RELEASES_API

from .conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from .stratum_helpers import BASE_VERSION, STRATUM_VERSION, github_release, serve_release

URL = "/api/v1alpha1/server/install"
ADMIN = {"X-API-Key": TEST_ADMIN_KEY}


@pytest.fixture
def service(tmp_path: Path) -> ServerService:
    settings = Settings(
        api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY, data_dir=tmp_path
    )
    settings.ensure_data_directories()
    return ServerService(settings)


@pytest.fixture
def client(service: ServerService) -> Generator[TestClient]:
    from vintagestory_api.main import app
    from vintagestory_api.middleware.auth import get_settings

    app.dependency_overrides[get_settings] = lambda: service.settings
    app.dependency_overrides[get_server_service] = lambda: service
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def installs(service: ServerService, monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """The background installs started, in place of running them."""
    calls: list[dict[str, Any]] = []

    async def record(version: str, **kwargs: Any) -> None:
        calls.append({"version": version, **kwargs})

    monkeypatch.setattr(service, "install_server", record)
    return calls


def install_files(service: ServerService) -> None:
    settings = service.settings
    settings.server_dir.mkdir(parents=True, exist_ok=True)
    for name in ("VintagestoryServer.dll", "VintagestoryLib.dll"):
        (settings.server_dir / name).write_text("x")
    (settings.vsmanager_dir / "current_version").write_text("1.22.6")


class TestStratumInstall:
    @respx.mock
    def test_end_to_end(self, client: TestClient, service: ServerService) -> None:
        serve_release()

        response = client.post(
            URL, json={"version": STRATUM_VERSION, "build": "stratum"}, headers=ADMIN
        )

        assert response.status_code == 200
        data = response.json()["data"]
        assert data["state"] == "installing"
        assert data["version"] == STRATUM_VERSION
        assert data["build"] == "stratum"
        # The background install has run
        assert service.get_installed_build() == InstalledBuild(ServerBuild.STRATUM, STRATUM_VERSION)
        status = client.get(f"{URL}/status", headers=ADMIN).json()["data"]
        assert status["state"] == "installed"
        assert status["version"] == BASE_VERSION

    @pytest.mark.parametrize("alias", ["stable", "unstable"])
    @respx.mock
    def test_an_alias_installs_the_release_it_names(
        self, client: TestClient, installs: list[dict[str, Any]], alias: str
    ) -> None:
        serve_release()

        response = client.post(URL, json={"version": alias, "build": "stratum"}, headers=ADMIN)

        assert response.status_code == 200
        assert response.json()["data"]["version"] == STRATUM_VERSION
        assert installs == [
            {"version": STRATUM_VERSION, "force": False, "build": ServerBuild.STRATUM}
        ]

    @respx.mock
    def test_a_switch_needs_force(
        self, client: TestClient, service: ServerService, installs: list[dict[str, Any]]
    ) -> None:
        install_files(service)
        serve_release()

        refused = client.post(
            URL, json={"version": STRATUM_VERSION, "build": "stratum"}, headers=ADMIN
        )
        forced = client.post(
            URL,
            json={"version": STRATUM_VERSION, "build": "stratum", "force": True},
            headers=ADMIN,
        )

        assert refused.status_code == 409
        assert refused.json()["detail"]["code"] == "SERVER_ALREADY_INSTALLED"
        assert forced.status_code == 200
        assert installs == [
            {"version": STRATUM_VERSION, "force": True, "build": ServerBuild.STRATUM}
        ]

    @pytest.mark.parametrize("version", ["1.22.7", "1.22.7-pre.1"])
    @respx.mock
    def test_a_version_that_is_not_stratums_is_422(
        self, client: TestClient, installs: list[dict[str, Any]], version: str
    ) -> None:
        response = client.post(URL, json={"version": version, "build": "stratum"}, headers=ADMIN)

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "INVALID_VERSION"
        assert len(respx.calls) == 0
        assert installs == []

    @respx.mock
    def test_an_unknown_release_is_404(
        self, client: TestClient, installs: list[dict[str, Any]]
    ) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/tags/v1.22.7-stratum.99").mock(
            return_value=httpx.Response(404)
        )

        response = client.post(
            URL, json={"version": "1.22.7-stratum.99", "build": "stratum"}, headers=ADMIN
        )

        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "VERSION_NOT_FOUND"
        assert installs == []

    @respx.mock
    def test_a_release_without_a_linux_download_is_404(
        self, client: TestClient, installs: list[dict[str, Any]]
    ) -> None:
        release = github_release()
        release["assets"] = []
        respx.get(f"{STRATUM_RELEASES_API}/latest").mock(
            return_value=httpx.Response(200, json=release)
        )

        response = client.post(URL, json={"version": "stable", "build": "stratum"}, headers=ADMIN)

        assert response.status_code == 404
        assert "linux-x64" in response.json()["detail"]["message"]

    @respx.mock
    def test_github_unreachable_is_502(
        self, client: TestClient, installs: list[dict[str, Any]]
    ) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/latest").mock(side_effect=httpx.ConnectError("down"))

        response = client.post(URL, json={"version": "stable", "build": "stratum"}, headers=ADMIN)

        assert response.status_code == 502
        assert response.json()["detail"]["code"] == "EXTERNAL_API_ERROR"
        assert installs == []

    @respx.mock
    def test_a_base_version_below_the_floor_is_422(
        self, client: TestClient, installs: list[dict[str, Any]]
    ) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/tags/v1.21.6-stratum.1").mock(
            return_value=httpx.Response(200, json=github_release("1.21.6-stratum.1"))
        )

        response = client.post(
            URL, json={"version": "1.21.6-stratum.1", "build": "stratum"}, headers=ADMIN
        )

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "VERSION_NOT_SUPPORTED"

    def test_an_unknown_build_is_422(self, client: TestClient) -> None:
        response = client.post(URL, json={"version": "stable", "build": "forge"}, headers=ADMIN)

        assert response.status_code == 422

    def test_while_installing_is_409(
        self, client: TestClient, service: ServerService, installs: list[dict[str, Any]]
    ) -> None:
        service._install_state = ServerState.INSTALLING

        response = client.post(URL, json={"version": "stable", "build": "stratum"}, headers=ADMIN)

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "INSTALLATION_IN_PROGRESS"

    def test_monitor_is_403_and_no_key_is_401(self, client: TestClient) -> None:
        body = {"version": STRATUM_VERSION, "build": "stratum"}

        monitor = client.post(URL, json=body, headers={"X-API-Key": TEST_MONITOR_KEY})
        anonymous = client.post(URL, json=body)

        assert monitor.status_code == 403
        assert anonymous.status_code == 401


class TestVanillaUnchanged:
    @respx.mock
    def test_without_build_the_install_is_vanilla(
        self, client: TestClient, installs: list[dict[str, Any]]
    ) -> None:
        respx.head(
            "https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_1.22.7.tar.gz"
        ).mock(return_value=httpx.Response(200))

        response = client.post(URL, json={"version": "1.22.7"}, headers=ADMIN)

        assert response.status_code == 200
        assert response.json()["data"]["build"] == "vanilla"
        assert installs == [{"version": "1.22.7", "force": False}]
