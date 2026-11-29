"""Player access: the whitelist, read from the game and changed through it (Epic 27).

Story 27.2: The Whitelist Can Be Read and Changed Through the API (FR367 to FR372)

Reading takes any role and works whether or not the game runs; a change takes Admin and
a running, ready game (ADR-3). Player names and UIDs are returned to the caller and
never logged (ADR-4 decision 4, ADR-8 decision 3).
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from vintagestory_api.middleware.auth import get_current_user
from vintagestory_api.middleware.permissions import RequireAdmin
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.services.player_access import (
    PlayerAccessError,
    PlayerAccessService,
    PlayerChange,
    PlayerCommandFailedError,
    PlayerCommandNeedsRunningServerError,
    PlayerNameInvalidError,
    PlayerNotFoundError,
)
from vintagestory_api.services.player_lists import (
    PlayerFileInvalidError,
    PlayerListEntry,
    PlayerListFile,
)
from vintagestory_api.services.server import get_server_service

router = APIRouter(prefix="/players", tags=["Players"])

RequireAuth = Annotated[str, Depends(get_current_user)]


def get_player_access() -> PlayerAccessService:
    return get_server_service().player_access


class PlayerNameRequest(BaseModel):
    """A player to change, by name."""

    name: str = Field(..., description="The player's name, as in the game (1 to 16 characters)")


_STATUS: dict[type[PlayerAccessError], int] = {
    PlayerNameInvalidError: 422,
    PlayerNotFoundError: 404,
    PlayerCommandNeedsRunningServerError: 409,
    PlayerCommandFailedError: 502,
}


def _refused(error: PlayerAccessError) -> HTTPException:
    return HTTPException(
        status_code=_STATUS.get(type(error), 502),
        detail={"code": error.code, "message": error.message},
    )


def _file_invalid(error: PlayerFileInvalidError) -> HTTPException:
    return HTTPException(
        status_code=502,
        detail={"code": ErrorCode.PLAYER_FILE_INVALID, "message": str(error)},
    )


def _whitelist_entry(entry: PlayerListEntry, file: PlayerListFile) -> dict[str, Any]:
    return {"name": entry.name, "uid": entry.uid, "expired": entry.expired(file.now())}


def _change(change: PlayerChange, file: PlayerListFile) -> dict[str, Any]:
    return {
        "name": change.name,
        "changed": change.changed,
        "entry": None if change.entry is None else _whitelist_entry(change.entry, file),
    }


@router.get("/whitelist", response_model=ApiResponse, summary="List the whitelisted players")
async def get_whitelist(
    _: RequireAuth,
    access: PlayerAccessService = Depends(get_player_access),
) -> ApiResponse:
    """The game's whitelist, read from `playerswhitelisted.json` (any role, FR367).

    Each entry has `name` (as the game stored it), `uid` and `expired` (the entry no
    longer lets the player join). No file is an empty list.

    Raises:
        HTTPException: 502 PLAYER_FILE_INVALID when the file is not the game's format.
    """
    file = access.whitelist
    try:
        entries = file.entries()
    except PlayerFileInvalidError as e:
        raise _file_invalid(e) from e
    return ApiResponse(status="ok", data={"entries": [_whitelist_entry(e, file) for e in entries]})


@router.post("/whitelist", response_model=ApiResponse, summary="Whitelist a player")
async def add_to_whitelist(
    _: RequireAdmin,
    body: PlayerNameRequest,
    access: PlayerAccessService = Depends(get_player_access),
) -> ApiResponse:
    """Whitelist a player through the running game (`/whitelist add`, Admin, FR368).

    Returns `name`, `changed` (false when already listed) and `entry` (null when the
    game's file has not caught up).

    Raises:
        HTTPException: 422 PLAYER_NAME_INVALID, 404 PLAYER_NOT_FOUND, 409
            PLAYER_COMMAND_NEEDS_RUNNING_SERVER, 502 PLAYER_COMMAND_FAILED or
            PLAYER_FILE_INVALID.
    """
    try:
        change = await access.whitelist_add(body.name)
    except PlayerAccessError as e:
        raise _refused(e) from e
    except PlayerFileInvalidError as e:
        raise _file_invalid(e) from e
    return ApiResponse(status="ok", data=_change(change, access.whitelist))


@router.delete(
    "/whitelist/{name}", response_model=ApiResponse, summary="Remove a whitelisted player"
)
async def remove_from_whitelist(
    _: RequireAdmin,
    name: str,
    access: PlayerAccessService = Depends(get_player_access),
) -> ApiResponse:
    """Remove a player from the whitelist (`/whitelist remove`, Admin, FR369).

    Returns `name`, `changed` (false when not listed) and `entry` (null once removed).

    Raises:
        HTTPException: as for adding.
    """
    try:
        change = await access.whitelist_remove(name)
    except PlayerAccessError as e:
        raise _refused(e) from e
    except PlayerFileInvalidError as e:
        raise _file_invalid(e) from e
    return ApiResponse(status="ok", data=_change(change, access.whitelist))
