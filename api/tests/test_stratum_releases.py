"""Reading Stratum's releases from GitHub (Story 33.4, Epic 33 ADR-3 decisions 2 and 3).

Every answer is GitHub's shape, served by respx: no test reaches GitHub.
"""

from collections.abc import AsyncGenerator
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
import respx
import structlog.testing

from vintagestory_api.services.install_errors import DownloadServerError
from vintagestory_api.services.mod_releases import parse_assets
from vintagestory_api.services.stratum_releases import (
    RELEASES_LIST_URL,
    RELEASES_PAGE_SIZE,
    STRATUM_RELEASES_API,
    STRATUM_VERSION_PATTERN,
    is_stratum_version,
    list_stratum_releases,
    parse_release,
    parse_releases,
    resolve_stratum_release,
    stratum_base_version,
)

DIGEST = "sha256:32dcfac5cca391f3faf927472cca9a3e8f3d8939ab5b935d6f0f535b7158d0f0"


def github_release(
    tag: str,
    *,
    prerelease: bool = False,
    draft: bool = False,
    published_at: str | None = "2026-11-21T11:13:00Z",
    assets: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """A release as GitHub's REST API answers it (the fields read, and a few others)."""
    version = tag.removeprefix("v")
    if assets is None:
        assets = [
            {
                "name": f"stratum-{version}-{platform}.zip",
                "browser_download_url": (
                    "https://github.com/StratumServer/Stratum/releases/download/"
                    f"{tag}/stratum-{version}-{platform}.zip"
                ),
                "digest": DIGEST if platform == "linux-x64" else "sha256:00",
                "size": 10893304,
            }
            for platform in ("linux-arm64", "linux-x64", "win-x64")
        ]
    return {
        "tag_name": tag,
        "name": tag,
        "draft": draft,
        "prerelease": prerelease,
        "published_at": published_at,
        "assets": assets,
    }


@pytest.fixture
async def client() -> AsyncGenerator[httpx.AsyncClient]:
    async with httpx.AsyncClient() as c:
        yield c


class TestVersions:
    @pytest.mark.parametrize(
        ("version", "base"),
        [
            ("1.22.7-stratum.3", "1.22.7"),
            ("1.22.7-stratum.3.1", "1.22.7"),
            ("1.22.7-stratum.4-indev.2", "1.22.7"),
            ("1.23.0-stratum.1.2-indev.1", "1.23.0"),
        ],
    )
    def test_stratum_versions(self, version: str, base: str) -> None:
        assert is_stratum_version(version)
        assert stratum_base_version(version) == base

    @pytest.mark.parametrize(
        ("version", "parts"),
        [
            ("1.22.7-stratum.3", ("1.22.7", "3", None, None)),
            ("1.22.7-stratum.3.1", ("1.22.7", "3", "1", None)),
            ("1.22.7-stratum.4-indev.2", ("1.22.7", "4", None, "2")),
            ("1.23.0-stratum.1.2-indev.1", ("1.23.0", "1", "2", "1")),
        ],
    )
    def test_the_pattern_names_the_parts(self, version: str, parts: tuple[str | None, ...]) -> None:
        # Story 33.5: update detection reads Stratum's numbers from the same pattern
        match = STRATUM_VERSION_PATTERN.fullmatch(version)

        assert match is not None
        assert match.group("base", "rev", "sub", "indev") == parts

    @pytest.mark.parametrize(
        "version",
        [
            "1.22.7",
            "v1.22.7-stratum.3",
            "1.22.7-stratum",
            "1.22-stratum.3",
            "stable",
            "",
            "1.22.7-stratum.3\n",
            "1.22.7-stratum.3 ",
            " 1.22.7-stratum.3",
            "1.22.7-stratum.3-indev.1\n",
        ],
    )
    def test_other_versions(self, version: str) -> None:
        assert not is_stratum_version(version)
        assert stratum_base_version(version) is None


class TestParse:
    def test_a_release(self) -> None:
        release = parse_release(github_release("v1.22.7-stratum.3"))

        assert release is not None
        assert release.version == "1.22.7-stratum.3"
        assert release.base_version == "1.22.7"
        assert not release.prerelease
        assert release.published_at == datetime(2026, 11, 21, 11, 13, tzinfo=UTC)
        assert release.asset is not None
        assert release.asset.name == "stratum-1.22.7-stratum.3-linux-x64.zip"
        assert release.asset.digest == DIGEST

    def test_an_asset_without_a_digest(self) -> None:
        asset = {"name": "stratum-1.22.7-stratum.3-linux-x64.zip", "browser_download_url": "u"}
        release = parse_release(github_release("v1.22.7-stratum.3", assets=[asset]))

        assert release is not None and release.asset is not None
        assert release.asset.digest is None

    @pytest.mark.parametrize(
        "assets",
        [
            [],
            [{"name": "stratum-1.22.7-stratum.3-win-x64.zip", "browser_download_url": "u"}],
            [
                {"name": "a-linux-x64.zip", "browser_download_url": "u"},
                {"name": "b-linux-x64.zip", "browser_download_url": "u"},
            ],
        ],
    )
    def test_no_single_linux_asset(self, assets: list[dict[str, Any]]) -> None:
        release = parse_release(github_release("v1.22.7-stratum.3", assets=assets))

        assert release is not None
        assert release.asset is None

    @pytest.mark.parametrize(
        "data",
        [github_release("v1.22.7-stratum.3", draft=True), github_release("v2.0.0"), [], None],
    )
    def test_not_a_stratum_release(self, data: object) -> None:
        assert parse_release(data) is None

    def test_a_list_newest_first(self) -> None:
        releases = parse_releases(
            [
                github_release("v1.22.7-stratum.2", published_at="2026-11-01T00:00:00Z"),
                github_release("v1.22.7-stratum.3", published_at="2026-11-21T00:00:00Z"),
                github_release("v1.22.7-stratum.4-indev.1", draft=True),
                github_release("nightly"),
                github_release("v1.22.6-stratum.9", published_at=None),
            ]
        )

        assert [r.version for r in releases] == [
            "1.22.7-stratum.3",
            "1.22.7-stratum.2",
            "1.22.6-stratum.9",
        ]

    def test_times_with_and_without_a_zone_sort_together(self) -> None:
        releases = parse_releases(
            [
                github_release("v1.22.7-stratum.1", published_at="2026-11-01T00:00:00"),
                github_release("v1.22.7-stratum.2", published_at="2026-11-10T12:00:00+05:00"),
                github_release("v1.22.7-stratum.3", published_at="2026-11-21T00:00:00Z"),
                github_release("v1.22.6-stratum.9", published_at="not a time"),
            ]
        )

        assert [r.version for r in releases] == [
            "1.22.7-stratum.3",
            "1.22.7-stratum.2",
            "1.22.7-stratum.1",
            "1.22.6-stratum.9",
        ]
        assert releases[1].published_at == datetime(2026, 11, 10, 7, 0, tzinfo=UTC)
        assert releases[2].published_at == datetime(2026, 11, 1, tzinfo=UTC)
        assert releases[3].published_at is None

    def test_assets_of_a_mod_release_are_read_as_before(self) -> None:
        assets = parse_assets(
            [
                {"name": "demo.zip", "browser_download_url": "https://x/demo.zip"},
                {"name": 3, "browser_download_url": "u"},
                "junk",
            ]
        )

        assert [(a.name, a.download_url, a.digest) for a in assets] == [
            ("demo.zip", "https://x/demo.zip", None)
        ]


class TestResolve:
    @respx.mock
    async def test_a_version_reads_its_tag(self, client: httpx.AsyncClient) -> None:
        route = respx.get(f"{STRATUM_RELEASES_API}/tags/v1.22.7-stratum.3").mock(
            return_value=httpx.Response(200, json=github_release("v1.22.7-stratum.3"))
        )

        release = await resolve_stratum_release(client, "1.22.7-stratum.3")

        assert release is not None and release.version == "1.22.7-stratum.3"
        assert route.calls.last.request.headers["accept"] == "application/vnd.github+json"

    @respx.mock
    async def test_an_unknown_version(self, client: httpx.AsyncClient) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/tags/v1.22.7-stratum.99").mock(
            return_value=httpx.Response(404, json={"message": "Not Found"})
        )

        assert await resolve_stratum_release(client, "1.22.7-stratum.99") is None

    @pytest.mark.parametrize("version", ["1.22.7", "1.22.7-stratum.3\n"])
    @respx.mock
    async def test_a_version_that_is_not_stratums_asks_nothing(
        self, client: httpx.AsyncClient, version: str
    ) -> None:
        assert await resolve_stratum_release(client, version) is None
        assert len(respx.calls) == 0

    @respx.mock
    async def test_stable_is_githubs_latest(self, client: httpx.AsyncClient) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/latest").mock(
            return_value=httpx.Response(200, json=github_release("v1.22.7-stratum.3"))
        )

        release = await resolve_stratum_release(client, "Stable")

        assert release is not None and release.version == "1.22.7-stratum.3"

    @respx.mock
    async def test_stable_without_a_release(self, client: httpx.AsyncClient) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/latest").mock(return_value=httpx.Response(404))

        assert await resolve_stratum_release(client, "stable") is None

    @respx.mock
    async def test_unstable_takes_the_newest_prerelease_included(
        self, client: httpx.AsyncClient
    ) -> None:
        respx.get(RELEASES_LIST_URL).mock(
            return_value=httpx.Response(
                200,
                json=[
                    github_release("v1.22.7-stratum.5-indev.1", draft=True, published_at=None),
                    github_release(
                        "v1.22.7-stratum.4-indev.2",
                        prerelease=True,
                        published_at="2026-12-10T00:00:00Z",
                    ),
                    github_release("v1.22.7-stratum.3", published_at="2026-11-21T00:00:00Z"),
                ],
            )
        )

        release = await resolve_stratum_release(client, "unstable")

        assert release is not None
        assert release.version == "1.22.7-stratum.4-indev.2"
        assert release.prerelease

    @respx.mock
    async def test_unstable_reads_the_version_lists_page(self, client: httpx.AsyncClient) -> None:
        # Story 33.5: the alias and the version list read one page of the same size, so the
        # alias installs the release the list shows as newest
        route = respx.get(RELEASES_LIST_URL).mock(
            return_value=httpx.Response(
                200,
                json=[
                    github_release("v1.22.7-stratum.2", published_at="2026-11-01T00:00:00Z"),
                    github_release(
                        "v1.22.7-stratum.3-indev.1",
                        prerelease=True,
                        published_at="2026-12-01T00:00:00Z",
                    ),
                ],
            )
        )

        release = await resolve_stratum_release(client, "unstable")
        listed = await list_stratum_releases(client)

        assert RELEASES_PAGE_SIZE == 100
        assert route.call_count == 2
        assert str(route.calls.last.request.url) == RELEASES_LIST_URL
        assert release is not None
        assert release.version == listed[0].version == "1.22.7-stratum.3-indev.1"

    @respx.mock
    async def test_unstable_without_releases(self, client: httpx.AsyncClient) -> None:
        respx.get(RELEASES_LIST_URL).mock(return_value=httpx.Response(200, json=[]))

        assert await resolve_stratum_release(client, "unstable") is None

    @pytest.mark.parametrize(
        ("response", "words"),
        [
            (httpx.Response(403), "60 requests an hour"),
            (httpx.Response(429), "60 requests an hour"),
            (httpx.Response(500), "HTTP 500"),
            (httpx.Response(200, text="<html>"), "could not be read"),
        ],
    )
    @respx.mock
    async def test_unusable_answers(
        self, client: httpx.AsyncClient, response: httpx.Response, words: str
    ) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/latest").mock(return_value=response)

        with pytest.raises(DownloadServerError, match=words):
            await resolve_stratum_release(client, "stable")

    @respx.mock
    async def test_an_answer_that_is_not_json_is_logged(self, client: httpx.AsyncClient) -> None:
        # The event and its fields only: nothing of the answer's body
        respx.get(RELEASES_LIST_URL).mock(
            return_value=httpx.Response(
                200, text="<html>body</html>", headers={"content-type": "text/html"}
            )
        )

        with structlog.testing.capture_logs() as logs, pytest.raises(DownloadServerError):
            await list_stratum_releases(client)

        assert logs == [
            {
                "event": "stratum_releases_invalid_json",
                "log_level": "warning",
                "status_code": 200,
                "content_type": "text/html",
                "error_type": "JSONDecodeError",
            }
        ]

    @pytest.mark.parametrize("error", [httpx.ConnectError("down"), httpx.ReadTimeout("slow")])
    @respx.mock
    async def test_github_unreachable(self, client: httpx.AsyncClient, error: Exception) -> None:
        respx.get(f"{STRATUM_RELEASES_API}/tags/v1.22.7-stratum.3").mock(side_effect=error)

        with pytest.raises(DownloadServerError, match="GitHub could not be reached"):
            await resolve_stratum_release(client, "1.22.7-stratum.3")
