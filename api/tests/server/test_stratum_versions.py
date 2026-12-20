"""Stratum's version list in the version cache (Story 33.5, Epic 33 ADR-4 decision 1).

GitHub's answers are served by respx: no test reaches GitHub.
"""

import asyncio
import time
from collections.abc import Generator
from contextlib import contextmanager
from unittest.mock import AsyncMock, patch

import httpx
import pytest
import respx
import structlog.testing

from vintagestory_api.jobs.server_versions import check_server_versions
from vintagestory_api.models.server import VersionInfo
from vintagestory_api.services.install_errors import DownloadServerError
from vintagestory_api.services.server import ServerService
from vintagestory_api.services.stratum_releases import (
    STRATUM_RELEASES_API,
    VERSION_LIST_PAGE_SIZE,
    list_stratum_releases,
    parse_releases,
)
from vintagestory_api.services.stratum_versions import (
    STRATUM_REFRESH_MIN_SECONDS,
    refresh_stratum_versions,
    to_version_infos,
)
from vintagestory_api.services.versions_cache import get_versions_cache, reset_versions_cache

from .stratum_helpers import GITHUB_LIST, listed_release

LIST_URL = f"{STRATUM_RELEASES_API}?per_page={VERSION_LIST_PAGE_SIZE}"

LISTED = [
    "1.22.7-stratum.3",
    "1.22.7-stratum.3-indev.1",
    "1.22.7-stratum.2-indev.2",
    "1.22.7-stratum.2",
    "1.22.3-stratum.10",
    "1.22.1-stratum.1",
]
"""`GITHUB_LIST` as listed: base then date, without 1.21.6, the draft, and the release
without a linux-x64 asset."""


@pytest.fixture(autouse=True)
def fresh_cache(real_stratum_refresh: None) -> Generator[None]:
    reset_versions_cache()
    yield
    reset_versions_cache()


def allow_next_read() -> None:
    """Make the last read look older than the throttle."""
    get_versions_cache().mark_stratum_attempt(time.monotonic() - STRATUM_REFRESH_MIN_SECONDS - 1)


class TestTheList:
    @respx.mock
    async def test_one_request_reads_every_release(self) -> None:
        route = respx.get(LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))

        async with httpx.AsyncClient() as client:
            releases = await list_stratum_releases(client)

        assert route.call_count == 1
        assert [r.version for r in releases] == [
            "1.22.7-stratum.3",
            "1.22.7-stratum.3-indev.1",
            "1.22.7-stratum.2-indev.2",
            "1.22.7-stratum.2",
            "1.22.3-stratum.10",
            "1.22.3-stratum.5",
            "1.22.1-stratum.1",
            "1.21.6-stratum.1",
        ]

    def test_order_is_base_then_date(self) -> None:
        # 1.22.1-stratum.1 was published after 1.22.3-stratum.10, and stratum.2-indev.2
        # after stratum.2: the base decides first, then the date
        releases = parse_releases(
            [
                listed_release("1.22.3-stratum.10", "2026-06-28T00:40:33Z"),
                listed_release("1.22.1-stratum.1", "2026-06-29T00:54:32Z", prerelease=True),
                listed_release("1.22.7-stratum.2", "2026-09-06T15:32:45Z"),
                listed_release("1.22.7-stratum.2-indev.2", "2026-10-15T14:30:20Z"),
                listed_release("1.22.7-stratum.4", None),
            ]
        )

        assert [r.version for r in releases] == [
            "1.22.7-stratum.2-indev.2",
            "1.22.7-stratum.2",
            "1.22.3-stratum.10",
            "1.22.1-stratum.1",
            "1.22.7-stratum.4",
        ]

    @respx.mock
    @pytest.mark.parametrize(
        "answer",
        [
            httpx.Response(403),
            httpx.Response(429),
            httpx.Response(500),
            httpx.Response(404),
            httpx.Response(200, text="not json"),
            httpx.Response(200, json={"message": "not a list"}),
        ],
    )
    async def test_no_usable_answer_raises(self, answer: httpx.Response) -> None:
        respx.get(LIST_URL).mock(return_value=answer)

        async with httpx.AsyncClient() as client:
            with pytest.raises(DownloadServerError):
                await list_stratum_releases(client)

    def test_entries_only_for_installable_releases(self) -> None:
        versions = to_version_infos(
            parse_releases(GITHUB_LIST),
            is_supported=lambda base: base.startswith("1.22."),
        )

        assert [v.version for v in versions] == LISTED
        first = versions[0]
        assert first.base_version == "1.22.7"
        assert not first.prerelease
        assert first.channel == "stable"
        assert first.published_at is not None and first.published_at.isoformat() == (
            "2026-11-21T11:13:03+00:00"
        )
        assert [v.version for v in versions if v.is_latest] == [
            "1.22.7-stratum.3",
            "1.22.7-stratum.3-indev.1",
        ]
        assert {v.version: v.channel for v in versions}["1.22.1-stratum.1"] == "unstable"


class TestRefresh:
    @respx.mock
    async def test_reads_into_the_cache(self, server_service: ServerService) -> None:
        respx.get(LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))

        assert await refresh_stratum_versions(server_service)

        cache = get_versions_cache()
        assert [v.version for v in cache.get_stratum_versions()] == LISTED
        assert cache.stratum_cached_at is not None

    @respx.mock
    async def test_throttled_to_one_read_in_five_minutes(
        self, server_service: ServerService
    ) -> None:
        route = respx.get(LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))

        assert await refresh_stratum_versions(server_service)
        assert not await refresh_stratum_versions(server_service)
        assert route.call_count == 1

        allow_next_read()
        assert await refresh_stratum_versions(server_service)
        assert route.call_count == 2

    @respx.mock
    async def test_a_failed_read_counts_for_the_throttle(
        self, server_service: ServerService
    ) -> None:
        route = respx.get(LIST_URL).mock(return_value=httpx.Response(403))

        assert not await refresh_stratum_versions(server_service)
        assert not await refresh_stratum_versions(server_service)
        assert route.call_count == 1

    @respx.mock
    @pytest.mark.parametrize(
        ("answer", "expected"),
        [(httpx.Response(200, json=GITHUB_LIST), True), (httpx.Response(403), False)],
    )
    async def test_a_caller_arriving_during_a_read_waits_for_it(
        self, server_service: ServerService, answer: httpx.Response, expected: bool
    ) -> None:
        github_asked, may_answer = asyncio.Event(), asyncio.Event()

        async def github(_request: httpx.Request) -> httpx.Response:
            github_asked.set()
            await may_answer.wait()
            return answer

        route = respx.get(LIST_URL).mock(side_effect=github)

        async def second_caller() -> bool:
            # GitHub answers only once this caller is inside the refresh
            may_answer.set()
            return await refresh_stratum_versions(server_service)

        first = asyncio.create_task(refresh_stratum_versions(server_service))
        await github_asked.wait()
        with structlog.testing.capture_logs() as logs:
            results = await asyncio.gather(first, second_caller())

        assert results == [expected, expected]
        assert route.call_count == 1
        assert any(e["event"] == "stratum_versions_refresh_joined" for e in logs)
        errors = [e for e in logs if e["event"] == "stratum_versions_api_error"]
        assert len(errors) == (0 if expected else 1)

    @respx.mock
    async def test_a_cancelled_caller_leaves_the_read_to_the_others(
        self, server_service: ServerService
    ) -> None:
        github_asked, may_answer = asyncio.Event(), asyncio.Event()

        async def github(_request: httpx.Request) -> httpx.Response:
            github_asked.set()
            await may_answer.wait()
            return httpx.Response(200, json=GITHUB_LIST)

        route = respx.get(LIST_URL).mock(side_effect=github)
        first = asyncio.create_task(refresh_stratum_versions(server_service))
        await github_asked.wait()
        second = asyncio.create_task(refresh_stratum_versions(server_service))
        await asyncio.sleep(0)  # the second caller joins the read
        first.cancel()
        may_answer.set()

        assert await second
        with pytest.raises(asyncio.CancelledError):
            await first
        assert route.call_count == 1
        assert [v.version for v in get_versions_cache().get_stratum_versions()] == LISTED

    @respx.mock
    @pytest.mark.parametrize(
        "failure",
        [
            httpx.Response(403),
            httpx.Response(429),
            httpx.Response(502),
            httpx.Response(200, text="<html>"),
            httpx.Response(200, json={}),
            httpx.ConnectError("no route"),
            httpx.ReadTimeout("slow"),
        ],
    )
    async def test_a_failure_is_logged_and_keeps_the_last_list(
        self, server_service: ServerService, failure: httpx.Response | Exception
    ) -> None:
        respx.get(LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))
        await refresh_stratum_versions(server_service)
        cache = get_versions_cache()
        read_at = cache.stratum_cached_at

        allow_next_read()
        if isinstance(failure, Exception):
            respx.get(LIST_URL).mock(side_effect=failure)
        else:
            respx.get(LIST_URL).mock(return_value=failure)
        with structlog.testing.capture_logs() as logs:
            assert not await refresh_stratum_versions(server_service)

        assert [v.version for v in cache.get_stratum_versions()] == LISTED
        assert cache.stratum_cached_at == read_at
        assert any(
            e["event"] == "stratum_versions_api_error" and e["log_level"] == "warning" for e in logs
        )

    @respx.mock
    async def test_a_new_release_is_logged(self, server_service: ServerService) -> None:
        respx.get(LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST[3:]))
        await refresh_stratum_versions(server_service)

        allow_next_read()
        respx.get(LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))
        with structlog.testing.capture_logs() as logs:
            await refresh_stratum_versions(server_service)

        detected = {
            (e["channel"], e["old_version"], e["new_version"])
            for e in logs
            if e["event"] == "new_stratum_version_detected"
        }
        assert detected == {
            ("stable", "1.22.7-stratum.2", "1.22.7-stratum.3"),
            ("unstable", "1.22.1-stratum.1", "1.22.7-stratum.3-indev.1"),
        }


VANILLA = {
    "1.22.7": VersionInfo(
        version="1.22.7",
        filename="vs_server_linux-x64_1.22.7.tar.gz",
        filesize="40 MB",
        md5="abc",
        cdn_url="https://cdn.vintagestory.at/gamefiles/stable/vs_server_linux-x64_1.22.7.tar.gz",
        local_url="https://vintagestory.at/stable/1.22.7",
        is_latest=True,
        channel="stable",
    )
}


def vanilla_lists(channel: str) -> dict[str, VersionInfo]:
    return VANILLA if channel == "stable" else {}


@contextmanager
def job_service(service: ServerService, vanilla: AsyncMock) -> Generator[None]:
    """The job runs with `service`, whose vanilla lists come from `vanilla`."""
    with (
        patch.object(service, "get_available_versions", vanilla),
        patch("vintagestory_api.jobs.server_versions.get_server_service", return_value=service),
    ):
        yield


class TestTheJob:
    @respx.mock
    async def test_the_job_reads_both_lists(self, server_service: ServerService) -> None:
        respx.get(LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))
        with job_service(server_service, AsyncMock(side_effect=vanilla_lists)):
            await check_server_versions()

        cache = get_versions_cache()
        assert cache.get_latest_versions().stable_version == "1.22.7"
        assert [v.version for v in cache.get_stratum_versions()] == LISTED

    @respx.mock
    async def test_github_down_leaves_the_vanilla_cache_updated(
        self, server_service: ServerService
    ) -> None:
        respx.get(LIST_URL).mock(return_value=httpx.Response(429))
        with (
            job_service(server_service, AsyncMock(side_effect=vanilla_lists)),
            structlog.testing.capture_logs() as logs,
        ):
            await check_server_versions()

        cache = get_versions_cache()
        assert cache.get_latest_versions().stable_version == "1.22.7"
        assert cache.get_stratum_versions() == []
        summary = next(e for e in logs if e["event"] == "version_check_summary")
        assert summary["stratum_read"] is False
        assert summary["stratum"] is None

    @respx.mock
    async def test_vanilla_down_still_reads_stratum(self, server_service: ServerService) -> None:
        respx.get(LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))
        with job_service(server_service, AsyncMock(side_effect=httpx.ConnectError("down"))):
            await check_server_versions()

        cache = get_versions_cache()
        assert cache.get_latest_versions().stable_version is None
        assert [v.version for v in cache.get_stratum_versions()] == LISTED
