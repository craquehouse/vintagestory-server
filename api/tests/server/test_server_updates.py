"""The installed build and its updates in the status (Story 33.5, Epic 33 ADR-4 decisions 2, 3).

Releases come from the version cache; no test reaches GitHub or the vintagestory hosts.
"""

from collections.abc import AsyncGenerator, Generator
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from vintagestory_api.config import Settings
from vintagestory_api.models.server import ServerBuild, ServerState
from vintagestory_api.models.versions import StratumVersionInfo
from vintagestory_api.services.install_recovery import (
    InstalledBuild,
    save_installed_build,
    save_installed_version,
)
from vintagestory_api.services.server import (
    MIN_SUPPORTED_VERSION,
    ServerService,
    get_server_service,
)
from vintagestory_api.services.server_updates import ServerUpdate, server_update
from vintagestory_api.services.stratum_releases import base_version_key, parse_releases
from vintagestory_api.services.stratum_versions import to_version_infos
from vintagestory_api.services.versions_cache import get_versions_cache, reset_versions_cache

from .conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY, close_service
from .stratum_helpers import GITHUB_LIST, listed_release


def supported(base_version: str) -> bool:
    """At least the minimum supported release, compared as numbers (as the service does)."""
    return base_version_key(base_version)[:2] >= MIN_SUPPORTED_VERSION


LISTED = to_version_infos(parse_releases(GITHUB_LIST), is_supported=supported)
"""0 1.22.7-stratum.3, 1 1.22.7-stratum.3-indev.1 (pre), 2 1.22.7-stratum.2-indev.2 (pre),
3 1.22.7-stratum.2, 4 1.22.3-stratum.10, 5 1.22.1-stratum.1 (pre)."""


def stratum(version: str) -> InstalledBuild:
    return InstalledBuild(ServerBuild.STRATUM, version)


def listed(*releases: dict[str, object]) -> list[StratumVersionInfo]:
    return to_version_infos(parse_releases(list(releases)), is_supported=lambda _b: True)


def test_the_listed_releases() -> None:
    assert [(v.version, v.channel) for v in LISTED] == [
        ("1.22.7-stratum.3", "stable"),
        ("1.22.7-stratum.3-indev.1", "unstable"),
        ("1.22.7-stratum.2-indev.2", "unstable"),
        ("1.22.7-stratum.2", "stable"),
        ("1.22.3-stratum.10", "stable"),
        ("1.22.1-stratum.1", "unstable"),
    ]


class TestStratumUpdates:
    @pytest.mark.parametrize(
        ("installed", "versions", "expected"),
        [
            # A newer stable release on the stable channel
            ("1.22.7-stratum.2", LISTED, "1.22.7-stratum.3"),
            ("1.22.3-stratum.10", LISTED, "1.22.7-stratum.3"),
            # Already the newest
            ("1.22.7-stratum.3", LISTED, None),
            # An unstable install is offered a newer stable release
            ("1.22.7-stratum.2-indev.2", LISTED, "1.22.7-stratum.3"),
            ("1.22.1-stratum.1", LISTED, "1.22.7-stratum.3"),
            # ... and a newer prerelease
            ("1.22.7-stratum.2-indev.2", LISTED[1:], "1.22.7-stratum.3-indev.1"),
            ("1.22.7-stratum.3-indev.1", LISTED[1:], None),
            # A stable install is not offered a prerelease
            ("1.22.7-stratum.2", LISTED[1:], None),
            # Installed releases the list no longer holds: by base, then Stratum's numbers
            ("1.22.7-stratum.1", LISTED, "1.22.7-stratum.3"),
            ("1.22.6-stratum.9", LISTED, "1.22.7-stratum.3"),
            ("1.22.8-stratum.1", LISTED, None),
            ("1.22.7-stratum.3.1", LISTED, None),
            ("1.22.7-stratum.2.1", LISTED, "1.22.7-stratum.3"),
            # An unlisted version that is not a Stratum version is never compared
            ("1.22.7-stratum.1\n", LISTED, None),
            # ... where `-indev.` means the unstable channel
            ("1.22.7-stratum.1-indev.1", LISTED[1:], "1.22.7-stratum.3-indev.1"),
            ("1.22.7-stratum.4-indev.1", LISTED, None),
            ("1.22.7-stratum.3-indev.2", LISTED[1:], None),
            # Nothing listed
            ("1.22.7-stratum.2", [], None),
        ],
    )
    def test_update(
        self, installed: str, versions: list[StratumVersionInfo], expected: str | None
    ) -> None:
        update = server_update(stratum(installed), installed.split("-")[0], None, versions)

        assert update.update_version == expected

    def test_a_lower_base_published_later_is_not_newer(self) -> None:
        # GitHub published v1.22.1-stratum.1 after v1.22.3-stratum.10
        versions = listed(
            listed_release("1.22.3-stratum.10", "2026-06-28T00:40:33Z", prerelease=True),
            listed_release("1.22.1-stratum.1", "2026-06-29T00:54:32Z", prerelease=True),
        )

        update = server_update(stratum("1.22.3-stratum.10"), "1.22.3", None, versions)

        assert update.update_version is None

    def test_an_indev_build_after_its_release_is_newer_on_unstable(self) -> None:
        # GitHub published v1.22.7-stratum.2-indev.2 after v1.22.7-stratum.2
        versions = listed(
            listed_release("1.22.7-stratum.2", "2026-09-06T15:32:45Z", prerelease=True),
            listed_release("1.22.7-stratum.2-indev.2", "2026-10-15T14:30:20Z", prerelease=True),
        )

        update = server_update(stratum("1.22.7-stratum.2"), "1.22.7", None, versions)

        assert update.update_version == "1.22.7-stratum.2-indev.2"


class TestNewerGameVersion:
    @pytest.mark.parametrize(
        ("latest_stable", "versions", "expected"),
        [
            ("1.22.8", LISTED, "1.22.8"),
            ("1.23.0", LISTED, "1.23.0"),
            ("1.22.7", LISTED, None),
            ("1.22.6", LISTED, None),
            (None, LISTED, None),
            ("1.22.8", [], None),
        ],
    )
    def test_information_not_an_update(
        self,
        latest_stable: str | None,
        versions: list[StratumVersionInfo],
        expected: str | None,
    ) -> None:
        update = server_update(stratum("1.22.7-stratum.3"), "1.22.7", latest_stable, versions)

        assert update.newer_game_version == expected
        assert update.update_version is None

    def test_compared_with_the_newest_base_on_the_channel(self) -> None:
        # A stable install on 1.22.7-stratum.2 with only a 1.22.8 prerelease out: the stable
        # channel's newest base is 1.22.7, so a stable 1.22.8 is news
        versions = listed(
            listed_release("1.22.8-stratum.1-indev.1", "2026-12-19T00:00:00Z", prerelease=True),
            listed_release("1.22.7-stratum.2", "2026-09-06T15:32:45Z"),
        )

        update = server_update(stratum("1.22.7-stratum.2"), "1.22.7", "1.22.8", versions)

        assert update == ServerUpdate(update_version=None, newer_game_version="1.22.8")


class TestVanillaUpdates:
    @pytest.mark.parametrize(
        ("installed", "latest_stable", "expected"),
        [
            ("1.22.6", "1.22.7", "1.22.7"),
            ("1.22.7-pre.1", "1.22.7", "1.22.7"),
            ("1.22.7", "1.22.7", None),
            ("1.23.0-pre.1", "1.22.7", None),
            ("1.22.6", None, None),
            # Numeric, not text, comparison: 10 is newer than 9
            ("1.21.9", "1.21.10", "1.21.10"),
            # An installed version that cannot be read gets no update offer
            ("unknown", "1.21.9", None),
            ("beta", "1.21.9", None),
            ("", "1.21.9", None),
        ],
    )
    def test_update(self, installed: str, latest_stable: str | None, expected: str | None) -> None:
        update = server_update(
            InstalledBuild(ServerBuild.VANILLA, installed), installed, latest_stable, LISTED
        )

        assert update == ServerUpdate(update_version=expected, newer_game_version=None)

    def test_nothing_installed(self) -> None:
        assert server_update(None, None, "1.22.7", LISTED) == ServerUpdate()


# ---------------------------------------------------------------- GET /server/status


@pytest.fixture(autouse=True)
def fresh_cache() -> Generator[None]:
    reset_versions_cache()
    yield
    reset_versions_cache()


@pytest.fixture
async def service(tmp_path: Path) -> AsyncGenerator[ServerService]:
    settings = Settings(
        api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY, data_dir=tmp_path
    )
    settings.ensure_data_directories()
    service = ServerService(settings)
    yield service
    await close_service(service)


@pytest.fixture
def client(service: ServerService) -> Generator[TestClient]:
    from vintagestory_api.main import app
    from vintagestory_api.middleware.auth import get_settings

    app.dependency_overrides[get_settings] = lambda: service.settings
    app.dependency_overrides[get_server_service] = lambda: service
    yield TestClient(app)
    app.dependency_overrides.clear()


def install(service: ServerService, version: str, build: InstalledBuild | None) -> None:
    """Put a server on record as an install leaves it (Story 33.4's records)."""
    server_dir = service.settings.server_dir
    server_dir.mkdir(parents=True, exist_ok=True)
    (server_dir / "VintagestoryServer.dll").touch()
    (server_dir / "VintagestoryLib.dll").touch()
    save_installed_version(service.settings, version)
    save_installed_build(service.settings, build)


def cache_versions(stable: str, stratum_versions: list[StratumVersionInfo]) -> None:
    cache = get_versions_cache()
    cache.set_latest_versions(stable=stable, unstable="1.23.0-pre.1")
    cache.set_stratum_versions(stratum_versions)


class TestStatus:
    def test_stratum_installed(self, service: ServerService, client: TestClient) -> None:
        install(service, "1.22.7", stratum("1.22.7-stratum.2"))
        cache_versions("1.22.8", LISTED)

        data = client.get(
            "/api/v1alpha1/server/status", headers={"X-API-Key": TEST_MONITOR_KEY}
        ).json()["data"]

        assert data["state"] == ServerState.INSTALLED.value
        assert data["version"] == "1.22.7"
        assert data["build"] == "stratum"
        assert data["build_version"] == "1.22.7-stratum.2"
        assert data["update_version"] == "1.22.7-stratum.3"
        assert data["newer_game_version"] == "1.22.8"
        assert data["available_stable_version"] == "1.22.8"

    def test_stratum_up_to_date(self, service: ServerService, client: TestClient) -> None:
        install(service, "1.22.7", stratum("1.22.7-stratum.3"))
        cache_versions("1.22.7", LISTED)

        data = client.get(
            "/api/v1alpha1/server/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        ).json()["data"]

        assert (data["build"], data["build_version"]) == ("stratum", "1.22.7-stratum.3")
        assert data["update_version"] is None
        assert data["newer_game_version"] is None

    def test_vanilla_installed(self, service: ServerService, client: TestClient) -> None:
        install(service, "1.22.6", None)
        cache_versions("1.22.7", LISTED)

        data = client.get(
            "/api/v1alpha1/server/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        ).json()["data"]

        assert data["version"] == "1.22.6"
        assert data["build"] == "vanilla"
        assert data["build_version"] == "1.22.6"
        assert data["update_version"] == "1.22.7"
        assert data["newer_game_version"] is None

    def test_nothing_installed(self, client: TestClient) -> None:
        cache_versions("1.22.7", LISTED)

        data = client.get(
            "/api/v1alpha1/server/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        ).json()["data"]

        assert data["state"] == "not_installed"
        for field in ("version", "build", "build_version", "update_version"):
            assert data[field] is None
        assert data["newer_game_version"] is None

    def test_while_installing_over_stratum(
        self, service: ServerService, client: TestClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        install(service, "1.22.7", stratum("1.22.7-stratum.2"))
        cache_versions("1.22.7", LISTED)
        monkeypatch.setattr(service, "_install_state", ServerState.INSTALLING)

        data = client.get(
            "/api/v1alpha1/server/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        ).json()["data"]

        assert data["state"] == "installing"
        assert (data["version"], data["build"], data["build_version"]) == (
            "1.22.7",
            "stratum",
            "1.22.7-stratum.2",
        )

    def test_before_the_stratum_list_is_read(
        self, service: ServerService, client: TestClient
    ) -> None:
        install(service, "1.22.7", stratum("1.22.7-stratum.2"))
        get_versions_cache().set_latest_versions(stable="1.22.8")

        data = client.get(
            "/api/v1alpha1/server/status", headers={"X-API-Key": TEST_ADMIN_KEY}
        ).json()["data"]

        assert data["build_version"] == "1.22.7-stratum.2"
        assert data["update_version"] is None
        assert data["newer_game_version"] is None


def test_published_dates_are_aware() -> None:
    assert LISTED[0].published_at == datetime(2026, 11, 21, 11, 13, 3, tzinfo=UTC)
