"""Server installation and lifecycle API endpoints."""

import structlog
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException

from vintagestory_api.middleware.auth import get_current_user
from vintagestory_api.middleware.permissions import RequireAdmin
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.models.server import (
    InstallRequest,
    ServerBuild,
    ServerState,
)
from vintagestory_api.services.install_errors import DownloadServerError
from vintagestory_api.services.server import (
    MIN_SUPPORTED_VERSION_TEXT,
    ServerService,
    StartPathsSharedError,
    get_server_service,
)
from vintagestory_api.services.stratum_releases import STRATUM_ALIASES, is_stratum_version

logger = structlog.get_logger()

router = APIRouter(prefix="/server", tags=["Server"])


def _download_server_failed(error: DownloadServerError) -> HTTPException:
    return HTTPException(
        status_code=502,
        detail={"code": ErrorCode.EXTERNAL_API_ERROR, "message": str(error)},
    )


def _refuse_install_now(service: ServerService) -> None:
    """409 while an install runs or the game is active."""
    if service.is_installing:
        raise HTTPException(
            status_code=409,
            detail={
                "code": ErrorCode.INSTALLATION_IN_PROGRESS,
                "message": "Server installation is already in progress",
            },
        )

    # Server must be stopped before installing or upgrading
    if service.is_server_active:
        raise HTTPException(
            status_code=409,
            detail={
                "code": ErrorCode.SERVER_RUNNING,
                "message": "Server must be stopped before installing.",
            },
        )


def _refuse_installed_without_force(service: ServerService, force: bool) -> None:
    """409 when a server is installed and the request does not force a reinstall."""
    if service.is_installed() and not force:
        installed_version = service.get_installed_version()
        raise HTTPException(
            status_code=409,
            detail={
                "code": ErrorCode.SERVER_ALREADY_INSTALLED,
                "message": f"Server version {installed_version} is already installed",
            },
        )


def _installing(version: str, build: ServerBuild) -> ApiResponse:
    return ApiResponse(
        status="ok",
        data={
            "state": ServerState.INSTALLING.value,
            "stage": "downloading",
            "version": version,
            "build": build.value,
            "message": f"Starting installation of version {version}",
        },
    )


@router.post("/install", response_model=ApiResponse)
async def install_server(
    request: InstallRequest,
    background_tasks: BackgroundTasks,
    _: RequireAdmin,
    service: ServerService = Depends(get_server_service),
) -> ApiResponse:
    """Install the game server, Vintage Story or Stratum, with the specified version.

    Downloads, extracts, and configures the server. This is a long-running
    operation that runs in the background. Use GET /install/status to
    poll for progress.

    Args:
        request: Installation request with version number. Can be a specific
            version (e.g., "1.21.3") or an alias ("stable" or "unstable") to
            install the latest version from that channel. Set force=true to
            reinstall, upgrade, or downgrade an existing installation, or to switch
            builds. With build="stratum" the version is a Stratum version (e.g.,
            "1.22.7-stratum.3") or an alias (Story 33.4).

    Returns:
        ApiResponse with initial installation status

    Raises:
        HTTPException: 422 if version format is invalid
        HTTPException: 409 if already installed (without force), install in progress,
            or server is running/starting/stopping
        HTTPException: 404 if version not found
        HTTPException: 502 if the VintageStory servers (or, for Stratum, GitHub) could not
            be asked for the version
    """
    if request.build == ServerBuild.STRATUM:
        return await _install_stratum(request, background_tasks, service)

    version = request.version

    # Handle version aliases (e.g., "stable", "unstable")
    if service.is_version_alias(version):
        try:
            resolved = await service.resolve_version_alias(version)
        except DownloadServerError as e:
            raise _download_server_failed(e) from e
        if resolved is None:
            raise HTTPException(
                status_code=404,
                detail={
                    "code": ErrorCode.VERSION_NOT_FOUND,
                    "message": f"Could not find latest version for channel: {version}",
                },
            )
        version = resolved

    # Validate version format (422 per AC4)
    if not service.validate_version(version):
        raise HTTPException(
            status_code=422,
            detail={
                "code": ErrorCode.INVALID_VERSION,
                "message": f"Version must be in format X.Y.Z or X.Y.Z-pre.N, got: {version}",
            },
        )

    if not service.is_version_supported(version):
        raise _version_not_supported(version)

    _refuse_install_now(service)
    _refuse_installed_without_force(service, request.force)

    # Check version availability before starting background task
    try:
        available, _channel = await service.check_version_available(version)
    except DownloadServerError as e:
        raise _download_server_failed(e) from e
    if not available:
        raise HTTPException(
            status_code=404,
            detail={
                "code": ErrorCode.VERSION_NOT_FOUND,
                "message": f"Version {version} not found in stable or unstable channels",
            },
        )

    # Re-check conflicts after awaiting network availability check
    _refuse_install_now(service)

    logger.debug("router_install_server_start", version=version, force=request.force)
    background_tasks.add_task(service.install_server, version, force=request.force)

    # Return initial progress
    return _installing(version, ServerBuild.VANILLA)


def _version_not_supported(version: str) -> HTTPException:
    return HTTPException(
        status_code=422,
        detail={
            "code": ErrorCode.VERSION_NOT_SUPPORTED,
            "message": (
                f"Version {version} is not supported: {MIN_SUPPORTED_VERSION_TEXT} or newer "
                "is required"
            ),
        },
    )


async def _install_stratum(
    request: InstallRequest, background_tasks: BackgroundTasks, service: ServerService
) -> ApiResponse:
    """`POST /install` with `build: "stratum"` (Story 33.4, Epic 33 ADR-3 decision 2)."""
    version = request.version
    if version.lower() not in STRATUM_ALIASES and not is_stratum_version(version):
        raise HTTPException(
            status_code=422,
            detail={
                "code": ErrorCode.INVALID_VERSION,
                "message": (
                    "A Stratum version looks like 1.22.7-stratum.3 (or use stable or "
                    f"unstable), got: {version}"
                ),
            },
        )

    _refuse_install_now(service)
    _refuse_installed_without_force(service, request.force)

    try:
        release = await service.resolve_stratum_release(version)
    except DownloadServerError as e:
        raise _download_server_failed(e) from e
    if release is None or release.asset is None:
        raise HTTPException(
            status_code=404,
            detail={
                "code": ErrorCode.VERSION_NOT_FOUND,
                "message": (
                    f"Stratum release '{version}' not found"
                    if release is None
                    else f"Stratum {release.version} has no linux-x64 download"
                ),
            },
        )
    if not service.is_version_supported(release.base_version):
        raise HTTPException(
            status_code=422,
            detail={
                "code": ErrorCode.VERSION_NOT_SUPPORTED,
                "message": (
                    f"Stratum {release.version} runs Vintage Story {release.base_version}, "
                    f"which is not supported: {MIN_SUPPORTED_VERSION_TEXT} or newer is required"
                ),
            },
        )

    # Re-check conflicts after awaiting GitHub
    _refuse_install_now(service)

    logger.debug("router_install_stratum_start", version=release.version, force=request.force)
    background_tasks.add_task(
        service.install_server, release.version, force=request.force, build=ServerBuild.STRATUM
    )
    return _installing(release.version, ServerBuild.STRATUM)


@router.get("/install/status", response_model=ApiResponse)
async def get_install_status(
    service: ServerService = Depends(get_server_service),
) -> ApiResponse:
    """Get current server installation status.

    Returns progress information during installation or final state.
    Can be polled by clients to track installation progress.

    Returns:
        ApiResponse with InstallProgress data
    """
    logger.debug("router_install_status_start")
    progress = service.get_install_progress()
    logger.debug("router_install_status_complete", state=progress.state.value)

    return ApiResponse(
        status="ok",
        data={
            "state": progress.state.value,
            "stage": progress.stage.value if progress.stage else None,
            "percentage": progress.percentage,
            "version": progress.version,
            "error": progress.error,
            "error_code": progress.error_code,
            "message": progress.message,
        },
    )


@router.get("/status", response_model=ApiResponse)
async def get_server_status(
    _: str = Depends(get_current_user),  # Both Admin and Monitor
    service: ServerService = Depends(get_server_service),
) -> ApiResponse:
    """Get current server status.

    Returns server state, version, uptime (if running), and last exit code.
    Available to both Admin and Monitor roles.

    Note: This endpoint does not acquire the lifecycle lock, intentionally.
    During state transitions, it may return the transitional state (starting/
    stopping). This is acceptable for monitoring purposes and avoids blocking
    status checks during slow lifecycle operations.

    Returns:
        ApiResponse with ServerStatus data
    """
    logger.debug("router_server_status_start")
    status = service.get_server_status()
    logger.debug("router_server_status_complete", state=status.state.value)
    return ApiResponse(status="ok", data=status.model_dump())


# ============================================
# Server Lifecycle Control Endpoints
# ============================================


@router.post("/start", response_model=ApiResponse)
async def start_server(
    _: RequireAdmin,
    service: ServerService = Depends(get_server_service),
) -> ApiResponse:
    """Start the game server.

    Starts the VintageStory dedicated server as a background subprocess.
    Requires Admin role.

    Returns:
        ApiResponse with lifecycle action result

    Raises:
        HTTPException: 400 if server not installed
        HTTPException: 409 if server already running or installation in progress
        HTTPException: 409 WORLD_PATHS_SHARED if the active world's config names another
            world's folder
    """
    logger.debug("router_start_server_start")
    try:
        response = await service.start_server()
        logger.debug("router_start_server_complete", new_state=response.new_state.value)
        return ApiResponse(
            status="ok",
            data={
                "action": response.action.value,
                "previous_state": response.previous_state.value,
                "new_state": response.new_state.value,
                "message": response.message,
            },
        )
    except StartPathsSharedError as e:
        # Story 32.2 (Epic 32 ADR-2 decision 6): the game is not started
        raise HTTPException(
            status_code=409,
            detail={
                "code": ErrorCode.WORLD_PATHS_SHARED,
                "message": e.message,
                "setting": e.setting,
                "world_id": e.other_world,
            },
        ) from None
    except RuntimeError as e:
        error_code = str(e)
        if error_code == ErrorCode.INSTALLATION_IN_PROGRESS:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": ErrorCode.INSTALLATION_IN_PROGRESS,
                    "message": "Cannot start server while installation is in progress.",
                },
            )
        elif error_code == ErrorCode.WORLD_BUSY:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": ErrorCode.WORLD_BUSY,
                    "message": "A copy of this world is being made; start it when that is done.",
                },
            )
        elif error_code == ErrorCode.SERVER_NOT_INSTALLED:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": ErrorCode.SERVER_NOT_INSTALLED,
                    "message": "No server is installed. Install a server version first.",
                },
            )
        elif error_code == ErrorCode.VERSION_NOT_SUPPORTED:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": ErrorCode.VERSION_NOT_SUPPORTED,
                    "message": (
                        f"The installed server version is not supported. "
                        f"Install {MIN_SUPPORTED_VERSION_TEXT} or newer."
                    ),
                },
            )
        elif error_code == ErrorCode.SERVER_ALREADY_RUNNING:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": ErrorCode.SERVER_ALREADY_RUNNING,
                    "message": "Server is already running.",
                },
            )
        else:
            raise HTTPException(
                status_code=500,
                detail={
                    "code": ErrorCode.SERVER_START_FAILED,
                    "message": f"Failed to start server: {error_code}",
                },
            )


@router.post("/stop", response_model=ApiResponse)
async def stop_server(
    _: RequireAdmin,
    service: ServerService = Depends(get_server_service),
) -> ApiResponse:
    """Stop the game server gracefully.

    Sends SIGTERM for graceful shutdown. If server doesn't stop within
    10 seconds, sends SIGKILL.
    Requires Admin role.

    Returns:
        ApiResponse with lifecycle action result

    Raises:
        HTTPException: 400 if server not installed
        HTTPException: 409 if server not running
    """
    logger.debug("router_stop_server_start")
    try:
        response = await service.stop_server()
        logger.debug("router_stop_server_complete", new_state=response.new_state.value)
        return ApiResponse(
            status="ok",
            data={
                "action": response.action.value,
                "previous_state": response.previous_state.value,
                "new_state": response.new_state.value,
                "message": response.message,
            },
        )
    except RuntimeError as e:
        error_code = str(e)
        if error_code == ErrorCode.SERVER_NOT_INSTALLED:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": ErrorCode.SERVER_NOT_INSTALLED,
                    "message": "No server is installed. Install a server version first.",
                },
            )
        elif error_code == ErrorCode.SERVER_NOT_RUNNING:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": ErrorCode.SERVER_NOT_RUNNING,
                    "message": "Server is not running.",
                },
            )
        else:
            raise HTTPException(
                status_code=500,
                detail={
                    "code": ErrorCode.SERVER_STOP_FAILED,
                    "message": f"Failed to stop server: {error_code}",
                },
            )


@router.post("/restart", response_model=ApiResponse)
async def restart_server(
    _: RequireAdmin,
    service: ServerService = Depends(get_server_service),
) -> ApiResponse:
    """Restart the game server.

    Stops the server gracefully (if running) then starts it again.
    Requires Admin role.

    Returns:
        ApiResponse with lifecycle action result

    Raises:
        HTTPException: 400 if server not installed
        HTTPException: 409 if installation is in progress
        HTTPException: 409 WORLD_PATHS_SHARED if the active world's config names another
            world's folder (checked before stopping, so the game keeps running)
        HTTPException: 500 if stop or start phase fails
    """
    logger.debug("router_restart_server_start")
    try:
        response = await service.restart_server()
        logger.debug("router_restart_server_complete", new_state=response.new_state.value)
        return ApiResponse(
            status="ok",
            data={
                "action": response.action.value,
                "previous_state": response.previous_state.value,
                "new_state": response.new_state.value,
                "message": response.message,
            },
        )
    except StartPathsSharedError as e:
        # Story 32.2 (Epic 32 ADR-2 decision 6): the game is not started
        raise HTTPException(
            status_code=409,
            detail={
                "code": ErrorCode.WORLD_PATHS_SHARED,
                "message": e.message,
                "setting": e.setting,
                "world_id": e.other_world,
            },
        ) from None
    except RuntimeError as e:
        error_code = str(e)
        if error_code == ErrorCode.INSTALLATION_IN_PROGRESS:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": ErrorCode.INSTALLATION_IN_PROGRESS,
                    "message": "Cannot restart server while installation is in progress.",
                },
            )
        elif error_code == ErrorCode.WORLD_BUSY:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": ErrorCode.WORLD_BUSY,
                    "message": "A copy of this world is being made; restart it when that is done.",
                },
            )
        elif error_code == ErrorCode.SERVER_NOT_INSTALLED:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": ErrorCode.SERVER_NOT_INSTALLED,
                    "message": "No server is installed. Install a server version first.",
                },
            )
        elif error_code == ErrorCode.SERVER_STOP_FAILED:
            raise HTTPException(
                status_code=500,
                detail={
                    "code": ErrorCode.SERVER_STOP_FAILED,
                    "message": "Failed to stop server during restart.",
                },
            )
        elif error_code == ErrorCode.SERVER_START_FAILED:
            raise HTTPException(
                status_code=500,
                detail={
                    "code": ErrorCode.SERVER_START_FAILED,
                    "message": "Failed to start server after stop during restart.",
                },
            )
        else:
            raise HTTPException(
                status_code=500,
                detail={
                    "code": ErrorCode.INTERNAL_ERROR,
                    "message": f"Failed to restart server: {error_code}",
                },
            )


# ============================================
# Server Uninstallation (Story 13.6)
# ============================================


@router.delete("", response_model=ApiResponse)
async def uninstall_server(
    _: RequireAdmin,
    service: ServerService = Depends(get_server_service),
) -> ApiResponse:
    """Uninstall the VintageStory server.

    Removes the server installation while preserving configuration,
    mods, and world data in /data/serverdata.
    Requires Admin role.

    Returns:
        ApiResponse with uninstall result

    Raises:
        HTTPException: 409 if server is running or installation is in progress
        HTTPException: 404 if server not installed
    """
    logger.debug("router_uninstall_server_start")
    try:
        await service.uninstall_server()
        logger.debug("router_uninstall_server_complete")
        return ApiResponse(
            status="ok",
            data={
                "message": "Server uninstalled successfully",
                "state": ServerState.NOT_INSTALLED.value,
            },
        )
    except RuntimeError as e:
        error_code = str(e)
        if error_code == ErrorCode.INSTALLATION_IN_PROGRESS:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": ErrorCode.INSTALLATION_IN_PROGRESS,
                    "message": "Cannot uninstall server while installation is in progress.",
                },
            )
        elif error_code == ErrorCode.SERVER_NOT_INSTALLED:
            raise HTTPException(
                status_code=404,
                detail={
                    "code": ErrorCode.SERVER_NOT_INSTALLED,
                    "message": "No server is installed.",
                },
            )
        elif error_code == ErrorCode.SERVER_RUNNING:
            raise HTTPException(
                status_code=409,
                detail={
                    "code": ErrorCode.SERVER_RUNNING,
                    "message": "Server must be stopped before uninstalling.",
                },
            )
        elif error_code == ErrorCode.UNINSTALL_FAILED:
            raise HTTPException(
                status_code=500,
                detail={
                    "code": ErrorCode.UNINSTALL_FAILED,
                    "message": "Failed to delete server files. Check file permissions.",
                },
            )
        else:
            raise HTTPException(
                status_code=500,
                detail={
                    "code": ErrorCode.INTERNAL_ERROR,
                    "message": f"Failed to uninstall server: {error_code}",
                },
            )
