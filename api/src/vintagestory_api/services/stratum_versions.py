"""Stratum's version list, read from GitHub into the version cache (Story 33.5).

Epic 33 ADR-4 decision 1: `GET /versions?build=stratum` lists Stratum's releases from a
cache the `server_versions_check` job fills, one unauthenticated GitHub request per read.
GitHub allows 60 such requests an hour per IP address. The job's interval may be as short
as one second, so reads are throttled here, for the job and the route together, to one every
`STRATUM_REFRESH_MIN_SECONDS`: at most 12 an hour, which leaves room for installs (Story
33.4) and Stratum's own update check from the same address.

A caller that arrives while another caller's read is in flight waits for that read and
gets its result: with nothing cached, the throttle alone would turn it away with nothing to
serve although the list is about to arrive.

A failed read is logged and the last list kept, as for vanilla.
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal

import structlog

from vintagestory_api.models.versions import StratumVersionInfo
from vintagestory_api.services.install_errors import DownloadServerError
from vintagestory_api.services.stratum_releases import StratumRelease
from vintagestory_api.services.versions_cache import LatestVersionsCache, get_versions_cache

if TYPE_CHECKING:
    from vintagestory_api.services.server import ServerService

logger = structlog.get_logger()

STRATUM_REFRESH_MIN_SECONDS = 300
"""Shortest time between two reads of Stratum's releases from GitHub (job and route)."""


@dataclass
class _InFlight:
    """The read of GitHub now running, which later callers wait for."""

    task: asyncio.Task[bool] | None = None


_in_flight = _InFlight()


def to_version_infos(
    releases: list[StratumRelease], *, is_supported: Callable[[str], bool]
) -> list[StratumVersionInfo]:
    """The releases that can be installed, in their order, as version list entries.

    Left out: a base game version below the minimum (`is_supported`), and a release without
    its one linux-x64 asset, which the install could not download (as vanilla leaves out a
    version without a download URL).
    """
    installable = [r for r in releases if r.asset is not None and is_supported(r.base_version)]
    newest: dict[str, str] = {}
    for release in installable:
        newest.setdefault(_channel(release), release.version)
    return [
        StratumVersionInfo(
            version=r.version,
            base_version=r.base_version,
            prerelease=r.prerelease,
            published_at=r.published_at,
            channel=_channel(r),
            is_latest=newest[_channel(r)] == r.version,
        )
        for r in installable
    ]


def _channel(release: StratumRelease) -> Literal["stable", "unstable"]:
    return "unstable" if release.prerelease else "stable"


def _newest(versions: list[StratumVersionInfo], channel: str) -> str | None:
    return next((v.version for v in versions if v.channel == channel and v.is_latest), None)


async def refresh_stratum_versions(service: ServerService) -> bool:
    """Read Stratum's releases into the cache, unless they were asked for too recently.

    A caller arriving while a read is in flight (the job's or a request's) waits for that
    read instead of asking GitHub again, and gets its result.

    Returns:
        True when GitHub was asked and the list replaced; False when the throttle held the
        request back or the read failed (the last list is kept).
    """
    running = _in_flight.task
    if (
        running is not None
        and not running.done()
        and running.get_loop() is asyncio.get_running_loop()
    ):
        logger.debug("stratum_versions_refresh_joined")
        return await asyncio.shield(running)

    cache = get_versions_cache()
    now = time.monotonic()
    last = cache.stratum_attempted_at
    if last is not None and now - last < STRATUM_REFRESH_MIN_SECONDS:
        logger.debug(
            "stratum_versions_refresh_skipped",
            seconds_since_last=round(now - last),
            min_seconds=STRATUM_REFRESH_MIN_SECONDS,
        )
        return False
    cache.mark_stratum_attempt(now)

    task = asyncio.create_task(_read_into_cache(service, cache))
    _in_flight.task = task
    task.add_done_callback(_forget)
    # Shielded: a caller whose request is cancelled leaves the read running for the others
    return await asyncio.shield(task)


def _forget(task: asyncio.Task[bool]) -> None:
    if _in_flight.task is task:
        _in_flight.task = None


async def _read_into_cache(service: ServerService, cache: LatestVersionsCache) -> bool:
    """One read of GitHub into the cache; False when it failed (the last list is kept)."""
    try:
        releases = await service.list_stratum_releases()
    except DownloadServerError as e:
        logger.warning("stratum_versions_api_error", error=str(e))
        return False

    versions = to_version_infos(releases, is_supported=service.is_version_supported)
    old = cache.get_stratum_versions()
    for channel in ("stable", "unstable"):
        before, after = _newest(old, channel), _newest(versions, channel)
        if after is not None and after != before:
            logger.info(
                "new_stratum_version_detected",
                channel=channel,
                old_version=before,
                new_version=after,
            )
    cache.set_stratum_versions(versions)
    logger.info("stratum_versions_fetched", count=len(versions))
    return True
