"""Mod lookups are cached for 5 minutes; installs and update checks ask afresh.

Story 34.2 AC 6 (VSS-g4uy): `ModApiClient.get_mod` answers from an in-memory cache for
`BROWSE_CACHE_TTL`, as the browse list does. Installs, version changes and "Check for
updates" (manual or scheduled) pass `fresh=True`, so they see the releases published
now, and their answer refreshes the cache.
"""

from __future__ import annotations

import asyncio
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
import respx
from httpx import Response
from structlog.testing import capture_logs
from test_mod_version_change import (
    DOWNLOAD_URL,
    MOD_URL,
    install_existing,
    make_service,
    mod_zip_bytes,
)

from vintagestory_api.models.moddb import ModDict, normalize_mod
from vintagestory_api.services.mod_api import ExternalApiError, ModApiClient
from vintagestory_api.services.mod_updates import ModUpdateService, ModUpdateStore

DEMO_URL = MOD_URL.format("demo")


def release(version: str, fileid: int) -> dict[str, Any]:
    return {
        "modversion": version,
        "modidstr": "demo",
        "fileid": fileid,
        "filename": f"demo_{version}.zip",
        "tags": ["1.22.7"],
    }


def answer(*releases: dict[str, Any]) -> Response:
    return Response(
        200, json={"statuscode": "200", "mod": {"name": "Demo", "releases": list(releases)}}
    )


OLD = answer(release("1.0.0", 10))
"""Before 1.1.0 is published."""
NEW = answer(release("1.1.0", 11), release("1.0.0", 10))
"""After 1.1.0 is published."""


def versions(mod: dict[str, Any] | None) -> list[str]:
    assert mod is not None
    return [r["modversion"] for r in mod["releases"]]


@pytest.fixture
def client(tmp_path: Path) -> ModApiClient:
    return ModApiClient(cache_dir=tmp_path / "cache")


class TestTheCache:
    @respx.mock
    @pytest.mark.asyncio
    async def test_a_second_lookup_within_five_minutes_sends_no_request(
        self, client: ModApiClient
    ) -> None:
        route = respx.get(DEMO_URL).mock(side_effect=[OLD, NEW])

        first = await client.get_mod("demo")
        second = await client.get_mod("demo")

        assert route.call_count == 1
        assert versions(first) == versions(second) == ["1.0.0"]

    @respx.mock
    @pytest.mark.asyncio
    async def test_one_answer_is_kept_per_mod_id_whatever_its_spelling(
        self, client: ModApiClient
    ) -> None:
        """Story 34.3 review: the mod database matches a mod ID ignoring case (checked
        live: `/api/mod/CarryOn` and `/api/mod/carryon` answer the same entry), so a pack
        that spells it otherwise shares the cached answer and is sent as spelled."""
        mixed = respx.get(MOD_URL.format("Demo")).mock(return_value=OLD)
        lower = respx.get(DEMO_URL).mock(return_value=NEW)

        first = await client.get_mod("Demo")
        second = await client.get_mod("demo")
        third = await client.get_mod("DEMO")

        assert (mixed.call_count, lower.call_count) == (1, 0)
        assert versions(first) == versions(second) == versions(third) == ["1.0.0"]

        # A fresh lookup in another spelling refreshes the one entry
        assert versions(await client.get_mod("demo", fresh=True)) == ["1.1.0", "1.0.0"]
        assert versions(await client.get_mod("Demo")) == ["1.1.0", "1.0.0"]

    def test_the_cache_lasts_as_long_as_the_browse_list(self) -> None:
        assert ModApiClient.BROWSE_CACHE_TTL == timedelta(minutes=5)

    @respx.mock
    @pytest.mark.asyncio
    async def test_an_expired_answer_is_asked_again(self, client: ModApiClient) -> None:
        client.BROWSE_CACHE_TTL = timedelta(0)
        route = respx.get(DEMO_URL).mock(side_effect=[OLD, NEW])

        await client.get_mod("demo")
        mod = await client.get_mod("demo")

        assert route.call_count == 2
        assert versions(mod) == ["1.1.0", "1.0.0"]

    @respx.mock
    @pytest.mark.asyncio
    async def test_fresh_asks_again_and_refreshes_the_cache(self, client: ModApiClient) -> None:
        route = respx.get(DEMO_URL).mock(side_effect=[OLD, NEW])

        await client.get_mod("demo")
        fresh = await client.get_mod("demo", fresh=True)
        cached = await client.get_mod("demo")

        assert route.call_count == 2
        assert versions(fresh) == versions(cached) == ["1.1.0", "1.0.0"]

    @respx.mock
    @pytest.mark.asyncio
    async def test_not_found_is_cached_too(self, client: ModApiClient) -> None:
        route = respx.get(DEMO_URL).mock(return_value=Response(200, json={"statuscode": "404"}))

        assert await client.get_mod("demo") is None
        assert await client.get_mod("demo") is None
        assert route.call_count == 1

    @respx.mock
    @pytest.mark.asyncio
    async def test_a_failure_is_not_cached(self, client: ModApiClient) -> None:
        route = respx.get(DEMO_URL).mock(side_effect=[Response(500, content=b"down"), OLD])

        with pytest.raises(ExternalApiError):
            await client.get_mod("demo")
        mod = await client.get_mod("demo")

        assert route.call_count == 2
        assert versions(mod) == ["1.0.0"]

    @respx.mock
    @pytest.mark.asyncio
    async def test_changing_an_answer_does_not_change_the_cache(self, client: ModApiClient) -> None:
        respx.get(DEMO_URL).mock(return_value=OLD)

        first = await client.get_mod("demo")
        assert first is not None
        first["releases"].clear()

        assert versions(await client.get_mod("demo")) == ["1.0.0"]

    @respx.mock
    @pytest.mark.asyncio
    async def test_the_oldest_lookup_is_evicted_past_the_limit(self, client: ModApiClient) -> None:
        client.MOD_CACHE_MAX_ENTRIES = 2
        routes = {
            slug: respx.get(MOD_URL.format(slug)).mock(return_value=OLD) for slug in ("a", "b", "c")
        }

        for slug in ("a", "b", "c", "b", "a"):
            await client.get_mod(slug)

        # a was evicted by c and asked again; b stayed
        assert [routes[s].call_count for s in ("a", "b", "c")] == [2, 1, 1]

    @respx.mock
    @pytest.mark.asyncio
    async def test_clear_mod_cache_forgets_every_lookup(self, client: ModApiClient) -> None:
        route = respx.get(DEMO_URL).mock(return_value=OLD)

        await client.get_mod("demo")
        client.clear_mod_cache()
        await client.get_mod("demo")

        assert route.call_count == 2


def demo(version: str) -> ModDict:
    mod = normalize_mod({"name": "Demo", "releases": [release(version, 1)]})
    assert mod is not None
    return mod


class HeldFetches:
    """A stand-in for `_fetch_mod`: each call waits until the test answers it."""

    def __init__(self) -> None:
        self.calls: list[asyncio.Future[ModDict | None]] = []

    async def __call__(self, slug: str) -> ModDict | None:
        answer: asyncio.Future[ModDict | None] = asyncio.get_running_loop().create_future()
        self.calls.append(answer)
        return await answer

    async def started(self, count: int) -> None:
        while len(self.calls) < count:
            await asyncio.sleep(0)


@pytest.fixture
def held(client: ModApiClient, monkeypatch: pytest.MonkeyPatch) -> HeldFetches:
    fetches = HeldFetches()
    monkeypatch.setattr(client, "_fetch_mod", fetches)
    return fetches


class TestConcurrentLookups:
    """Review finding 3: concurrent misses share a request; a slow answer never replaces
    a fresher one."""

    @pytest.mark.asyncio
    async def test_concurrent_misses_for_one_slug_share_one_request(
        self, client: ModApiClient, held: HeldFetches
    ) -> None:
        first = asyncio.create_task(client.get_mod("demo"))
        second = asyncio.create_task(client.get_mod("demo"))
        await held.started(1)
        held.calls[0].set_result(demo("1.0.0"))
        a, b = await asyncio.gather(first, second)

        assert len(held.calls) == 1
        assert versions(a) == versions(b) == ["1.0.0"]
        # Each caller has its own copy, and neither is the cached one
        assert a is not b
        assert a is not None
        a["releases"].clear()
        assert versions(await client.get_mod("demo")) == ["1.0.0"]
        assert len(held.calls) == 1

    @pytest.mark.asyncio
    async def test_a_failure_reaches_every_waiter_and_is_not_kept(
        self, client: ModApiClient, held: HeldFetches
    ) -> None:
        waiters = [asyncio.create_task(client.get_mod("demo")) for _ in range(2)]
        await held.started(1)
        held.calls[0].set_exception(ExternalApiError("down"))

        results = await asyncio.gather(*waiters, return_exceptions=True)

        assert all(isinstance(r, ExternalApiError) for r in results)
        retry = asyncio.create_task(client.get_mod("demo"))
        await held.started(2)
        held.calls[1].set_result(demo("1.0.0"))
        assert versions(await retry) == ["1.0.0"]

    @pytest.mark.asyncio
    async def test_one_waiter_cancelled_does_not_cancel_the_others(
        self, client: ModApiClient, held: HeldFetches
    ) -> None:
        first = asyncio.create_task(client.get_mod("demo"))
        second = asyncio.create_task(client.get_mod("demo"))
        await held.started(1)
        first.cancel()
        held.calls[0].set_result(demo("1.0.0"))

        assert versions(await second) == ["1.0.0"]
        assert first.cancelled()

    @pytest.mark.asyncio
    async def test_fresh_asks_even_while_a_cached_lookup_is_running(
        self, client: ModApiClient, held: HeldFetches
    ) -> None:
        cached = asyncio.create_task(client.get_mod("demo"))
        await held.started(1)
        fresh = asyncio.create_task(client.get_mod("demo", fresh=True))
        await held.started(2)
        held.calls[1].set_result(demo("1.1.0"))
        held.calls[0].set_result(demo("1.0.0"))

        assert versions(await fresh) == ["1.1.0"]
        assert versions(await cached) == ["1.0.0"]
        assert len(held.calls) == 2

    @pytest.mark.asyncio
    async def test_a_slow_answer_does_not_replace_a_fresher_one(
        self, client: ModApiClient, held: HeldFetches
    ) -> None:
        # The cached lookup starts first and answers last, with the older releases
        slow = asyncio.create_task(client.get_mod("demo"))
        await held.started(1)
        fresh = asyncio.create_task(client.get_mod("demo", fresh=True))
        await held.started(2)
        held.calls[1].set_result(demo("1.1.0"))
        await fresh
        held.calls[0].set_result(demo("1.0.0"))
        await slow

        assert versions(await client.get_mod("demo")) == ["1.1.0"]
        assert len(held.calls) == 2

    @pytest.mark.asyncio
    async def test_the_cache_logs_name_the_spelling_and_the_key(
        self, client: ModApiClient, held: HeldFetches
    ) -> None:
        """Epic 34 join: the cache hit and the kept-newer logs both name the caller's
        spelling (`slug`) and the cached entry (`key`)."""
        slow = asyncio.create_task(client.get_mod("Demo"))
        await held.started(1)
        fresh = asyncio.create_task(client.get_mod("DEMO", fresh=True))
        await held.started(2)
        held.calls[1].set_result(demo("1.1.0"))
        await fresh
        with capture_logs() as logs:
            held.calls[0].set_result(demo("1.0.0"))
            await slow
            await client.get_mod("DeMo")

        events = {
            log["event"]: (log.get("slug"), log.get("key"))
            for log in logs
            if log["event"] in {"mod_cache_kept_newer", "mod_cache_hit"}
        }
        assert events == {
            "mod_cache_kept_newer": ("Demo", "demo"),
            "mod_cache_hit": ("DeMo", "demo"),
        }

    @pytest.mark.asyncio
    async def test_a_later_answer_replaces_an_earlier_one(
        self, client: ModApiClient, held: HeldFetches
    ) -> None:
        # Two fresh lookups answering in order: the second one is kept
        first = asyncio.create_task(client.get_mod("demo", fresh=True))
        await held.started(1)
        second = asyncio.create_task(client.get_mod("demo", fresh=True))
        await held.started(2)
        held.calls[0].set_result(demo("1.0.0"))
        held.calls[1].set_result(demo("1.1.0"))
        await asyncio.gather(first, second)

        assert versions(await client.get_mod("demo")) == ["1.1.0"]

    @pytest.mark.asyncio
    async def test_close_cancels_a_running_lookup(
        self, client: ModApiClient, held: HeldFetches
    ) -> None:
        waiter = asyncio.create_task(client.get_mod("demo"))
        await held.started(1)

        await client.close()

        with pytest.raises(asyncio.CancelledError):
            await waiter


class TestWhoAsksAfresh:
    """The cached path (lookup) and the fresh paths (install, version change, checks)."""

    @respx.mock
    @pytest.mark.asyncio
    async def test_the_lookup_route_answers_from_the_cache(self, tmp_path: Path) -> None:
        service = make_service(tmp_path)
        route = respx.get(DEMO_URL).mock(side_effect=[OLD, NEW])

        await service.lookup_mod("demo")
        result = await service.lookup_mod("demo")

        assert route.call_count == 1
        assert result.latest_version == "1.0.0"

    @respx.mock
    @pytest.mark.asyncio
    async def test_an_install_sees_a_release_the_cache_does_not(self, tmp_path: Path) -> None:
        service = make_service(tmp_path)
        route = respx.get(DEMO_URL).mock(side_effect=[OLD, NEW])
        respx.get(DOWNLOAD_URL, params={"fileid": "11"}).mock(
            return_value=Response(
                200, content=mod_zip_bytes({"modid": "demo", "name": "Demo", "version": "1.1.0"})
            )
        )

        assert (await service.lookup_mod("demo")).latest_version == "1.0.0"
        result = await service.install_mod("demo")

        assert route.call_count == 2
        assert result.version == "1.1.0"
        # The install's fresh answer is now the cached one
        assert (await service.lookup_mod("demo")).latest_version == "1.1.0"
        assert route.call_count == 2

    @respx.mock
    @pytest.mark.asyncio
    async def test_a_version_change_sees_a_release_the_cache_does_not(self, tmp_path: Path) -> None:
        service = make_service(tmp_path)
        install_existing(service, "demo", "1.0.0", "demo_1.0.0.zip")
        route = respx.get(DEMO_URL).mock(side_effect=[OLD, NEW])
        respx.get(DOWNLOAD_URL, params={"fileid": "11"}).mock(
            return_value=Response(
                200, content=mod_zip_bytes({"modid": "demo", "name": "Demo", "version": "1.1.0"})
            )
        )

        await service.lookup_mod("demo")
        result = await service.change_version("demo", "1.1.0")

        assert route.call_count == 2
        assert result.version == "1.1.0"

    @respx.mock
    @pytest.mark.asyncio
    async def test_check_for_updates_sees_a_release_the_cache_does_not(
        self, tmp_path: Path
    ) -> None:
        service = make_service(tmp_path)
        install_existing(service, "demo", "1.0.0", "demo_1.0.0.zip")
        updates = ModUpdateService(
            store=ModUpdateStore(tmp_path / "state"),
            mod_source=service,
            game_version_provider=lambda: "1.22.7",
        )
        route = respx.get(DEMO_URL).mock(side_effect=[OLD, NEW])

        await service.lookup_mod("demo")
        await updates.check()

        assert route.call_count == 2
        [item] = [i for i in updates.get_status() if i.slug == "demo"]
        assert item.status == "update_available"
        assert item.offered_version == "1.1.0"
