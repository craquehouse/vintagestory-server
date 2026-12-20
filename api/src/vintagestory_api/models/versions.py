"""Pydantic models for versions API.

Story 13.1: Server Versions API
Story 33.5: Stratum's releases (Epic 33 ADR-4 decision 1)

Models for the /versions endpoint responses including cache indicators.
"""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel

from vintagestory_api.models.server import VersionInfo

VersionChannel = Literal["stable", "unstable"]


class VersionListResponse(BaseModel):
    """Response model for GET /versions endpoint.

    Contains a list of available versions with cache metadata.
    """

    build: Literal["vanilla"] = "vanilla"
    versions: list[VersionInfo]
    total: int
    cached: bool = False
    cached_at: datetime | None = None


class VersionDetailResponse(BaseModel):
    """Response model for GET /versions/{version} endpoint.

    Contains details for a single version with cache metadata.
    """

    version: VersionInfo
    cached: bool = False
    cached_at: datetime | None = None


class StratumVersionInfo(BaseModel):
    """One Stratum release that can be installed (Story 33.5, Epic 33 ADR-4 decision 1).

    `version` is the release tag without its `v` (`1.22.7-stratum.3`), `base_version` the
    Vintage Story version it runs (`1.22.7`). A prerelease is on the `unstable` channel, the
    others on `stable`; `is_latest` marks the newest of its channel.
    """

    version: str
    base_version: str
    prerelease: bool
    published_at: datetime | None = None
    channel: VersionChannel
    is_latest: bool = False


class StratumVersionListResponse(BaseModel):
    """Response model for GET /versions?build=stratum (Story 33.5).

    Always served from the cache the `server_versions_check` job fills, so `cached` is true
    and `cached_at` is when the list was read from GitHub.
    """

    build: Literal["stratum"] = "stratum"
    versions: list[StratumVersionInfo]
    total: int
    cached: bool = True
    cached_at: datetime | None = None
