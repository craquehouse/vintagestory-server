"""Stratum's releases on GitHub (Story 33.4, Epic 33 ADR-3 decisions 2 and 3).

Stratum (https://github.com/StratumServer/Stratum, MIT) is a server-side fork of Vintage
Story. Its releases are GitHub releases tagged `v<base game version>-stratum.<rev>[.<n>]`,
with `-indev.<n>` releases marked prerelease. Each has a `linux-x64` zip whose `sha256:`
digest GitHub publishes with the asset. A Stratum version is the tag without its `v`.

The host is fixed, so this goes through the server service's own `httpx` client, as the
vintagestory hosts do; the guarded transport of `mod_releases` is for links users give.
Story 33.5 lists the releases with `list_stratum_releases` for the version cache.
"""

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import cast

import httpx
import structlog

from vintagestory_api.services.install_errors import DownloadServerError
from vintagestory_api.services.mod_releases import ReleaseAsset, parse_assets, tag_version

logger = structlog.get_logger()

STRATUM_RELEASES_API = "https://api.github.com/repos/StratumServer/Stratum/releases"

STRATUM_VERSION_PATTERN = re.compile(
    r"(?P<base>\d+\.\d+\.\d+)-stratum\.(?P<rev>\d+)(?:\.(?P<sub>\d+))?"
    r"(?:-indev\.(?P<indev>\d+))?"
)
"""A Stratum version: the release tag without its `v`, e.g. `1.22.7-stratum.3`. Match it
with `fullmatch`, so that nothing, not even a newline, may follow. Groups: `base` (the base
game version), `rev`, `sub` and `indev` (None when absent)."""

STRATUM_ASSET_SUFFIX = "-linux-x64.zip"
"""The only asset installed: the image is amd64 (ADR-3 decision 3)."""

STRATUM_ALIASES = frozenset({"stable", "unstable"})
"""`stable`: the newest release; `unstable`: the newest, prereleases included."""

RELEASES_PAGE_SIZE = 100
"""How many releases one list request reads: GitHub's largest page (the repository had 40
releases on 2026-12-20). The version list and the `unstable` alias read the same page, so
they agree on the newest release (Story 33.5)."""

RELEASES_LIST_URL = f"{STRATUM_RELEASES_API}?per_page={RELEASES_PAGE_SIZE}"
"""The one request that lists the releases."""

GITHUB_TIMEOUT_SECONDS = 20.0
"""How long one wait for GitHub may take: to connect, or until more data arrives."""

GITHUB_HEADERS = {"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28"}


def is_stratum_version(version: str) -> bool:
    """Whether `version` has the shape of a Stratum version."""
    return STRATUM_VERSION_PATTERN.fullmatch(version) is not None


def stratum_base_version(version: str) -> str | None:
    """The base game version of a Stratum version (`1.22.7` for `1.22.7-stratum.3`)."""
    match = STRATUM_VERSION_PATTERN.fullmatch(version)
    return match.group("base") if match else None


@dataclass(frozen=True)
class StratumRelease:
    """One Stratum release, as GitHub describes it."""

    version: str
    base_version: str
    prerelease: bool
    published_at: datetime | None
    asset: ReleaseAsset | None
    """The release's `*-linux-x64.zip`; None when it has none, or more than one."""


def parse_release(data: object) -> StratumRelease | None:
    """A GitHub release answer as a Stratum release; None for a draft, or a tag that is not
    a Stratum version."""
    if not isinstance(data, dict):
        return None
    release = cast(dict[str, object], data)
    tag = release.get("tag_name")
    if not isinstance(tag, str) or release.get("draft") is True:
        return None
    version = tag_version(tag)
    base = stratum_base_version(version)
    if base is None:
        return None
    linux = [
        asset
        for asset in parse_assets(release.get("assets"))
        if asset.name.lower().endswith(STRATUM_ASSET_SUFFIX)
    ]
    return StratumRelease(
        version=version,
        base_version=base,
        prerelease=release.get("prerelease") is True,
        published_at=_parse_time(release.get("published_at")),
        asset=linux[0] if len(linux) == 1 else None,
    )


def parse_releases(data: object) -> list[StratumRelease]:
    """A GitHub release list as Stratum releases, newest first; drafts and other tags left
    out.

    Newest is by base game version, then by date (Story 33.5): GitHub's dates alone do not
    follow the version (`v1.22.1-stratum.1` was published after `v1.22.3-stratum.10`), and
    within one base the date tells which build is newer (`-stratum.2-indev.2` came out after
    `-stratum.2`). Releases without a date come last.
    """
    if not isinstance(data, list):
        return []
    releases = [r for r in map(parse_release, cast(list[object], data)) if r is not None]
    dated = sorted(
        (r for r in releases if r.published_at is not None),
        key=release_order,
        reverse=True,
    )
    return dated + [r for r in releases if r.published_at is None]


def base_version_key(base_version: str) -> tuple[int, ...]:
    """A base game version (`1.22.7`) as numbers, for comparing."""
    return tuple(int(part) for part in base_version.split("."))


def release_order(release: StratumRelease) -> tuple[tuple[int, ...], datetime]:
    """Sort key of a listed release: base game version, then publication time."""
    published = release.published_at or datetime.min.replace(tzinfo=UTC)
    if published.tzinfo is None:
        published = published.replace(tzinfo=UTC)
    return (base_version_key(release.base_version), published)


def _parse_time(value: object) -> datetime | None:
    """An ISO 8601 time in UTC; one without a zone is read as UTC (GitHub's are), so that
    any two compare. None for anything that is not such a time."""
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


async def resolve_stratum_release(client: httpx.AsyncClient, version: str) -> StratumRelease | None:
    """The release a Stratum version or alias names; None when there is none.

    A version reads its tag; `stable` GitHub's latest release (never a draft or a
    prerelease); `unstable` the newest of the latest releases, prereleases included.

    Raises:
        DownloadServerError: GitHub gave no usable answer.
    """
    alias = version.lower()
    if alias == "stable":
        return parse_release(await _get_json(client, f"{STRATUM_RELEASES_API}/latest"))
    if alias == "unstable":
        releases = parse_releases(await _get_json(client, RELEASES_LIST_URL))
        return releases[0] if releases else None
    if not is_stratum_version(version):
        return None
    release = parse_release(await _get_json(client, f"{STRATUM_RELEASES_API}/tags/v{version}"))
    if release is not None and release.version != version:
        return None
    return release


async def list_stratum_releases(client: httpx.AsyncClient) -> list[StratumRelease]:
    """Stratum's releases, newest first, read with one request (Story 33.5).

    Raises:
        DownloadServerError: GitHub gave no usable answer, or an answer that is not a list
            of releases (so a cached list is kept, not replaced by a bad answer).
    """
    listed = await _get_json(client, RELEASES_LIST_URL)
    if not isinstance(listed, list):
        logger.warning("stratum_releases_not_a_list", answer_type=type(listed).__name__)
        raise DownloadServerError(
            "GitHub's answer about the Stratum releases could not be read. Try again later."
        )
    return parse_releases(cast(list[object], listed))


async def _get_json(client: httpx.AsyncClient, url: str) -> object:
    """GitHub's answer, parsed; None for 404.

    Raises:
        DownloadServerError: unreachable, too slow, refused or not JSON.
    """
    try:
        response = await client.get(url, headers=GITHUB_HEADERS, timeout=GITHUB_TIMEOUT_SECONDS)
    except httpx.HTTPError as e:
        logger.warning("stratum_releases_unreachable", error_type=type(e).__name__, error=str(e))
        raise DownloadServerError(
            "GitHub could not be reached, so the Stratum releases cannot be read now. Check "
            "the network connection and try again."
        ) from e
    if response.status_code == 404:
        return None
    if response.status_code in (403, 429):
        logger.warning("stratum_releases_refused", status_code=response.status_code)
        raise DownloadServerError(
            f"GitHub refused to list the Stratum releases (HTTP {response.status_code}), "
            "most likely because of its limit of 60 requests an hour. Try again later."
        )
    if not response.is_success:
        logger.warning("stratum_releases_failed", status_code=response.status_code)
        raise DownloadServerError(
            f"GitHub answered with HTTP {response.status_code}, so the Stratum releases "
            "cannot be read now. Try again later."
        )
    try:
        return cast(object, response.json())
    except ValueError as e:
        logger.warning(
            "stratum_releases_invalid_json",
            status_code=response.status_code,
            content_type=response.headers.get("content-type"),
            error_type=type(e).__name__,
        )
        raise DownloadServerError(
            "GitHub's answer about the Stratum releases could not be read. Try again later."
        ) from e
