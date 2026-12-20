"""The autouse `no_github_stratum_list` fixture (Story 33.5): no test reaches GitHub.

GitHub's answer is served by respx here too, so a broken fixture fails the test instead of
asking api.github.com.
"""

import httpx
import pytest
import respx

from vintagestory_api.services.install_errors import DownloadServerError
from vintagestory_api.services.server import ServerService
from vintagestory_api.services.stratum_releases import RELEASES_LIST_URL
from vintagestory_api.services.stratum_versions import refresh_stratum_versions
from vintagestory_api.services.versions_cache import reset_versions_cache

from .stratum_helpers import GITHUB_LIST


@pytest.fixture(autouse=True)
def fresh_cache() -> None:
    reset_versions_cache()


@respx.mock
async def test_the_stratum_list_is_not_read(server_service: ServerService) -> None:
    route = respx.get(RELEASES_LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))

    with pytest.raises(DownloadServerError, match="Tests do not read"):
        await server_service.list_stratum_releases()
    assert not await refresh_stratum_versions(server_service)

    assert route.call_count == 0


@respx.mock
async def test_real_stratum_refresh_keeps_the_read(
    real_stratum_refresh: None, server_service: ServerService
) -> None:
    route = respx.get(RELEASES_LIST_URL).mock(return_value=httpx.Response(200, json=GITHUB_LIST))

    releases = await server_service.list_stratum_releases()

    assert releases[0].version == "1.22.7-stratum.3"
    assert route.call_count == 1
