"""Pydantic models for server installation and lifecycle."""

from datetime import datetime
from enum import StrEnum

from pydantic import BaseModel, Field

from vintagestory_api.models.responses import DiskSpaceData


class ServerBuild(StrEnum):
    """Which server the install is: Vintage Story itself or the Stratum fork (Epic 33 ADR-3).

    One build for every world, like the version (ADR-3 decision 1).
    """

    VANILLA = "vanilla"
    STRATUM = "stratum"


class InstallationStage(StrEnum):
    """Stages during server installation process."""

    DOWNLOADING = "downloading"
    EXTRACTING = "extracting"
    PREPARING = "preparing"  # Stratum's prepare (Story 33.4)
    CONFIGURING = "configuring"


class ServerState(StrEnum):
    """Overall server installation and runtime state."""

    NOT_INSTALLED = "not_installed"
    INSTALLING = "installing"
    INSTALLED = "installed"  # Server installed but stopped
    STARTING = "starting"
    RUNNING = "running"
    STOPPING = "stopping"
    ERROR = "error"


class InstallRequest(BaseModel):
    """Request body for server installation endpoint."""

    # Accepts either:
    # - Specific version: 1.21.3, 1.22.0-rc, 1.22.0-pre.1, 1.21.3+build.123
    # - A Stratum version: 1.22.7-stratum.3, 1.22.7-stratum.3.1, 1.22.7-stratum.4-indev.2
    # - Channel alias: "stable" or "unstable" (resolved to latest version)
    version: str = Field(
        ...,
        pattern=(
            r"^(\d+\.\d+\.\d+(?:-[a-zA-Z0-9]+(?:\.\d+)?)?(?:\+[a-zA-Z0-9.]+)?"
            r"|\d+\.\d+\.\d+-stratum\.\d+(?:\.\d+)?(?:-indev\.\d+)?"
            r"|stable|unstable)$"
        ),
    )
    force: bool = Field(
        default=False,
        description="Force installation even if a server version is already installed. "
        "Use for upgrades, downgrades, or reinstalls, and to switch builds.",
    )
    build: ServerBuild = Field(
        default=ServerBuild.VANILLA,
        description="The server to install: Vintage Story (vanilla) or the Stratum fork. "
        "For Stratum, version is a Stratum version such as 1.22.7-stratum.3, or an alias.",
    )


class InstallProgress(BaseModel):
    """Current installation progress information."""

    state: ServerState
    stage: InstallationStage | None = None
    percentage: int | None = None
    error: str | None = None
    error_code: str | None = None
    version: str | None = None
    message: str | None = None


class InstallResponse(BaseModel):
    """Response for server installation endpoint."""

    status: str = "ok"
    data: InstallProgress


class VersionInfo(BaseModel):
    """Information about a specific VintageStory version."""

    version: str
    filename: str
    filesize: str
    md5: str
    cdn_url: str
    local_url: str
    is_latest: bool = False
    channel: str = "stable"


class LifecycleAction(StrEnum):
    """Server lifecycle actions."""

    START = "start"
    STOP = "stop"
    RESTART = "restart"


class LifecycleResponse(BaseModel):
    """Response for server lifecycle control endpoints."""

    action: LifecycleAction
    previous_state: ServerState
    new_state: ServerState
    message: str | None = None


class ServerStatus(BaseModel):
    """Current server status information."""

    state: ServerState
    version: str | None = None  # The base game version, for Stratum too
    # Story 33.5 (Epic 33 ADR-4 decision 2): the installed build and the build's own version
    # (Stratum's `1.22.7-stratum.3`, or the game version for vanilla); null when not installed
    build: ServerBuild | None = None
    build_version: str | None = None
    # Story 33.5 (ADR-4 decision 3): the installed build's newer release an update installs,
    # and, with Stratum, a stable Vintage Story newer than Stratum's newest base (information)
    update_version: str | None = None
    newer_game_version: str | None = None
    uptime_seconds: int | None = None  # If running
    last_exit_code: int | None = None  # If stopped after running
    # Story 8.2: Latest available versions from cache
    available_stable_version: str | None = None
    available_unstable_version: str | None = None
    version_last_checked: datetime | None = None
    # API-008: Disk space monitoring
    disk_space: DiskSpaceData | None = None
