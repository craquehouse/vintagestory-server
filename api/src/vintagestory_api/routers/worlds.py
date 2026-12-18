"""The worlds: list, switch, rename, primary (Epic 31 ADR-6).

Story 31.2: The API Keeps a List of Worlds and Switches Between Them (FR401, FR402, FR408
to FR410)

Any role can list the worlds; every change takes an Admin key (Monitor 403, none 401).
Every change answers with the list as `GET /worlds` gives it, so the caller needs no
second request. No other route takes a world id (ADR-6 decision 4).
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictStr

from vintagestory_api.middleware.auth import get_current_user
from vintagestory_api.middleware.permissions import RequireAdmin
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.services.server import WorldSwitchBlockedError
from vintagestory_api.services.world_registry import NAME_MAX, WorldNameInvalidError
from vintagestory_api.services.world_service import (
    WorldNameTakenError,
    WorldNotFoundError,
    WorldPathsSharedError,
    WorldPrimaryInvalidError,
    WorldsInvalidError,
    WorldsView,
    WorldsWriteError,
    activate,
    list_worlds,
    update_world,
)

router = APIRouter(prefix="/worlds", tags=["Worlds"])

RequireAuth = Annotated[str, Depends(get_current_user)]


class WorldUpdateRequest(BaseModel):
    """A rename, a move of the primary, or both."""

    model_config = ConfigDict(extra="forbid")

    name: StrictStr | None = Field(
        default=None, description=f"The display name: 1 to {NAME_MAX} characters"
    )
    primary: StrictBool | None = Field(
        default=None, description="true makes this world the primary; false is refused"
    )


def _data(view: WorldsView) -> dict[str, Any]:
    """ADR-6 decision 2."""
    return {
        "active": view.active,
        "primary": view.primary,
        "worlds": [
            {
                "id": w.id,
                "name": w.name,
                "active": w.active,
                "primary": w.primary,
                "state": w.state,
                "error": w.error,
                "created_at": w.created_at.isoformat().replace("+00:00", "Z"),
                "source": {"start_from": w.start_from, "world_id": w.source_world_id},
                "size_bytes": w.size_bytes,
                "size_at": None
                if w.size_at is None
                else w.size_at.isoformat().replace("+00:00", "Z"),
            }
            for w in view.worlds
        ],
    }


def _refused(status: int, code: str, error: Exception, **extra: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": str(error), **extra})


def _translate(error: Exception) -> HTTPException:
    """The answer for a refused world change (ADR-6 decision 3)."""
    if isinstance(error, WorldsInvalidError):
        return _refused(502, ErrorCode.WORLDS_INVALID, error)
    if isinstance(error, WorldNotFoundError):
        return _refused(404, ErrorCode.WORLD_NOT_FOUND, error)
    if isinstance(error, WorldSwitchBlockedError):
        return _refused(409, ErrorCode.WORLD_SWITCH_BLOCKED, error, reason=error.reason)
    if isinstance(error, WorldPathsSharedError):
        return _refused(
            409,
            ErrorCode.WORLD_PATHS_SHARED,
            error,
            setting=error.setting,
            world_id=error.other_world,
        )
    if isinstance(error, WorldNameInvalidError):
        return _refused(422, ErrorCode.WORLD_NAME_INVALID, error)
    if isinstance(error, WorldNameTakenError):
        return _refused(409, ErrorCode.WORLD_NAME_TAKEN, error)
    if isinstance(error, WorldPrimaryInvalidError):
        return _refused(422, ErrorCode.WORLD_PRIMARY_INVALID, error)
    if isinstance(error, WorldsWriteError):
        return _refused(500, ErrorCode.WORLDS_WRITE_FAILED, error)
    raise error


_REFUSALS = (
    WorldsInvalidError,
    WorldNotFoundError,
    WorldSwitchBlockedError,
    WorldPathsSharedError,
    WorldNameInvalidError,
    WorldNameTakenError,
    WorldPrimaryInvalidError,
    WorldsWriteError,
)


@router.get("", response_model=ApiResponse, summary="List the worlds")
async def get_worlds(_: RequireAuth) -> ApiResponse:
    """The worlds, which is active and which is primary (ADR-6 decision 2)."""
    try:
        view = list_worlds()
    except _REFUSALS as e:
        raise _translate(e) from None
    return ApiResponse(status="ok", data=_data(view))


@router.post("/{world_id}/activate", response_model=ApiResponse, summary="Switch to a world")
async def activate_world(world_id: str, _: RequireAdmin) -> ApiResponse:
    """Make the world active; the game server must be stopped and stays stopped (ADR-3)."""
    try:
        await activate(world_id)
        view = list_worlds()
    except _REFUSALS as e:
        raise _translate(e) from None
    return ApiResponse(status="ok", data=_data(view))


@router.patch(
    "/{world_id}", response_model=ApiResponse, summary="Rename a world or make it primary"
)
async def patch_world(world_id: str, body: WorldUpdateRequest, _: RequireAdmin) -> ApiResponse:
    """Rename (display name only) and/or make primary (ADR-5 decisions 1 and 3)."""
    if body.name is None and body.primary is None:
        raise HTTPException(
            status_code=422,
            detail={
                "code": ErrorCode.VALIDATION_ERROR,
                "message": 'Send "name", "primary" or both',
            },
        )
    try:
        update_world(world_id, name=body.name, primary=body.primary)
        view = list_worlds()
    except _REFUSALS as e:
        raise _translate(e) from None
    return ApiResponse(status="ok", data=_data(view))
