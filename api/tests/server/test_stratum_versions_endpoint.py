"""`GET /versions?build=stratum` (Story 33.5, Epic 33 ADR-4 decision 1).

Served from the version cache; GitHub's answers come from respx. No test reaches GitHub.
"""

import asyncio
from collections.abc import AsyncGenerator, Generator
from pathlib import Path
from typing import Any, Protocol
from unittest.mock import AsyncMock

import httpx
import pytest
import respx
from fastapi.testclient import TestClient

from vintagestory_api.config import Settings
from vintagestory_api.models.server import VersionInfo
from vintagestory_api.services.server import ServerService
from vintagestory_api.services.stratum_releases import RELEASES_LIST_URL
from vintagestory_api.services.stratum_versions import refresh_stratum_versions
from vintagestory_api.services.versions_cache import get_versions_cache, reset_versions_cache

from .conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY, close_service
from .stratum_helpers import GITHUB_LIST
from .test_stratum_versions import LISTED, allow_next_read

URL = "/api/v1alpha1/versions"
LIST_URL = RELEASES_LIST_URL
ADMIN = {"X-API-Key": TEST_ADMIN_KEY}


@pytest.fixture(autouse=True)
def fresh_cache(real_stratum_refresh: None) -> Generator[None]:
    reset_versions_cache()
    yield
    reset_versions_cache()


@pytest.fixture
async def service(tmp_path: Path) -> AsyncGenerator[ServerService]:
    settings = Settings(
        api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY, data_dir=tmp_path
    )
    service = ServerService(settings)
    yield service
    await close_service(service)


@pytest.fixture
def client(service: ServerService, monkeypatch: pytest.MonkeyPatch) -> Generator[TestClient]:
    from vintagestory_api.main import app
    from vintagestory_api.middleware.auth import get_settings

    monkeypatch.setattr("vintagestory_api.routers.versions.get_server_service", lambda: service)
    app.dependency_overrides[get_settings] = lambda: service.settings
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
async def async_client(
    service: ServerService, monkeypatch: pytest.MonkeyPatch
) -> AsyncGenerator[httpx.AsyncClient]:
    """A client whose requests run concurrently in the test's event loop."""
    from vintagestory_api.main import app
    from vintagestory_api.middleware.auth import get_settings

    monkeypatch.setattr("vintagestory_api.routers.versions.get_server_service", lambda: service)
    app.dependency_overrides[get_settings] = lambda: service.settings
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        yield client
    app.dependency_overrides.clear()


async def fill_cache(service: ServerService) -> None:
    with respx.mock:
        respx.get(LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))
        assert await refresh_stratum_versions(service)


class JsonAnswer(Protocol):
    """A test client's answer (TestClient's own response type)."""

    def json(self) -> Any: ...


def versions(answer: JsonAnswer) -> list[str]:
    data: dict[str, Any] = answer.json()["data"]
    return [v["version"] for v in data["versions"]]


class TestFromTheCache:
    """Every request runs under respx.mock: one that asked GitHub would fail the test."""

    async def test_lists_newest_first_with_the_fields(
        self, service: ServerService, client: TestClient
    ) -> None:
        await fill_cache(service)

        with respx.mock:
            answer = client.get(URL, params={"build": "stratum"}, headers=ADMIN)

        assert answer.status_code == 200
        data = answer.json()["data"]
        assert data["build"] == "stratum"
        assert data["total"] == len(LISTED)
        assert data["cached"] is True
        assert data["cached_at"] is not None
        assert versions(answer) == LISTED
        assert data["versions"][0] == {
            "version": "1.22.7-stratum.3",
            "base_version": "1.22.7",
            "prerelease": False,
            "published_at": "2026-11-21T11:13:03Z",
            "channel": "stable",
            "is_latest": True,
        }

    async def test_bases_below_the_minimum_and_releases_without_linux_left_out(
        self, service: ServerService, client: TestClient
    ) -> None:
        await fill_cache(service)

        with respx.mock:
            listed = versions(client.get(URL, params={"build": "stratum"}, headers=ADMIN))

        assert "1.21.6-stratum.1" not in listed
        assert "1.22.3-stratum.5" not in listed

    @pytest.mark.parametrize(
        ("channel", "expected"),
        [
            (
                "stable",
                ["1.22.7-stratum.3", "1.22.7-stratum.2", "1.22.3-stratum.10"],
            ),
            (
                "unstable",
                [
                    "1.22.7-stratum.3-indev.1",
                    "1.22.7-stratum.2-indev.2",
                    "1.22.1-stratum.1",
                ],
            ),
        ],
    )
    async def test_channel_filter(
        self, service: ServerService, client: TestClient, channel: str, expected: list[str]
    ) -> None:
        await fill_cache(service)

        with respx.mock:
            answer = client.get(URL, params={"build": "stratum", "channel": channel}, headers=ADMIN)

        assert versions(answer) == expected
        assert answer.json()["data"]["total"] == len(expected)

    async def test_monitor_reads_it(self, service: ServerService, client: TestClient) -> None:
        await fill_cache(service)

        with respx.mock:
            answer = client.get(
                URL, params={"build": "stratum"}, headers={"X-API-Key": TEST_MONITOR_KEY}
            )

        assert answer.status_code == 200

    @respx.mock
    def test_no_key_401(self, client: TestClient) -> None:
        assert client.get(URL, params={"build": "stratum"}).status_code == 401

    @respx.mock
    def test_unknown_build_422(self, client: TestClient) -> None:
        assert client.get(URL, params={"build": "forge"}, headers=ADMIN).status_code == 422


class TestAnEmptyCache:
    @respx.mock
    def test_filled_once(self, client: TestClient) -> None:
        route = respx.get(LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))

        first = client.get(URL, params={"build": "stratum"}, headers=ADMIN)
        second = client.get(URL, params={"build": "stratum"}, headers=ADMIN)

        assert versions(first) == LISTED
        assert versions(second) == LISTED
        assert route.call_count == 1

    @respx.mock
    @pytest.mark.parametrize("status", [403, 429, 500])
    def test_github_failing_answers_503_and_waits(self, client: TestClient, status: int) -> None:
        route = respx.get(LIST_URL).mock(return_value=httpx.Response(status))

        first = client.get(URL, params={"build": "stratum"}, headers=ADMIN)
        second = client.get(URL, params={"build": "stratum"}, headers=ADMIN)

        assert first.status_code == 503
        assert first.json()["detail"]["code"] == "EXTERNAL_API_ERROR"
        assert "5 minutes" in first.json()["detail"]["message"]
        assert second.status_code == 503
        assert route.call_count == 1

    @respx.mock
    def test_after_the_throttle_github_is_asked_again(self, client: TestClient) -> None:
        route = respx.get(LIST_URL).mock(return_value=httpx.Response(429))
        assert client.get(URL, params={"build": "stratum"}, headers=ADMIN).status_code == 503

        allow_next_read()
        route.mock(return_value=httpx.Response(200, json=GITHUB_LIST))
        answer = client.get(URL, params={"build": "stratum"}, headers=ADMIN)

        assert versions(answer) == LISTED
        assert route.call_count == 2

    @respx.mock
    @pytest.mark.parametrize(("answer", "status"), [(200, 200), (403, 503), (500, 503)])
    async def test_requests_at_once_share_one_read(
        self,
        async_client: httpx.AsyncClient,
        monkeypatch: pytest.MonkeyPatch,
        answer: int,
        status: int,
    ) -> None:
        may_answer = asyncio.Event()

        async def github(_request: httpx.Request) -> httpx.Response:
            await may_answer.wait()
            if answer == 200:
                return httpx.Response(200, json=GITHUB_LIST)
            return httpx.Response(answer)

        route = respx.get(LIST_URL).mock(side_effect=github)
        callers = 0

        async def refresh(service: ServerService) -> bool:
            # GitHub answers only once the second request is inside the refresh
            nonlocal callers
            callers += 1
            if callers == 2:
                may_answer.set()
            return await refresh_stratum_versions(service)

        monkeypatch.setattr("vintagestory_api.routers.versions.refresh_stratum_versions", refresh)

        first, second = await asyncio.gather(
            async_client.get(URL, params={"build": "stratum"}, headers=ADMIN),
            async_client.get(URL, params={"build": "stratum"}, headers=ADMIN),
        )

        assert (first.status_code, second.status_code) == (status, status)
        assert route.call_count == 1
        if status == 200:
            assert versions(first) == versions(second) == LISTED
        else:
            assert first.json() == second.json()
            assert first.json()["detail"]["code"] == "EXTERNAL_API_ERROR"

    async def test_a_kept_list_is_served_while_github_fails(
        self, service: ServerService, client: TestClient
    ) -> None:
        await fill_cache(service)
        allow_next_read()
        with respx.mock:
            respx.get(LIST_URL).mock(return_value=httpx.Response(403))
            assert not await refresh_stratum_versions(service)

            answer = client.get(URL, params={"build": "stratum"}, headers=ADMIN)

        assert versions(answer) == LISTED


VANILLA = VersionInfo(
    version="1.22.7",
    filename="vs_server_linux-x64_1.22.7.tar.gz",
    filesize="40 MB",
    md5="abc",
    cdn_url="https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_1.22.7.tar.gz",
    local_url="https://vintagestory.at/stable/1.22.7",
    is_latest=True,
    channel="stable",
)


def vanilla_lists(channel: str) -> dict[str, VersionInfo]:
    return {"1.22.7": VANILLA} if channel == "stable" else {}


class TestVanillaUnchanged:
    @pytest.mark.parametrize("params", [{}, {"build": "vanilla"}])
    def test_vanilla_list(
        self,
        service: ServerService,
        client: TestClient,
        monkeypatch: pytest.MonkeyPatch,
        params: dict[str, str],
    ) -> None:
        monkeypatch.setattr(
            service,
            "get_available_versions",
            AsyncMock(side_effect=vanilla_lists),
        )

        with respx.mock:
            answer = client.get(URL, params=params, headers=ADMIN)

        assert answer.status_code == 200
        data = answer.json()["data"]
        assert data["build"] == "vanilla"
        assert data["cached"] is False
        assert data["versions"] == [VANILLA.model_dump()]
        assert get_versions_cache().stratum_attempted_at is None
