"""Player access: the whitelist, read from the game and changed through it (Epic 27).

Story 27.2: The Whitelist Can Be Read and Changed Through the API (FR367 to FR372)
Story 27.4: Bans Can Be Read and Changed Through the API (FR375 to FR377)
Story 27.5: The API Lists the Players Who Have Joined (FR378)
Story 30.1: The API Records Player Sessions (FR389 to FR392)

Reading takes any role and works whether or not the game runs; a change takes Admin and
a running, ready game (ADR-3). Player names and UIDs are returned to the caller and
never logged (ADR-4 decision 4, ADR-8 decision 3).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StrictInt, StrictStr

from vintagestory_api.middleware.auth import get_current_user
from vintagestory_api.middleware.permissions import RequireAdmin
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.services.player_access import (
    PlayerAccessError,
    PlayerAccessService,
    PlayerBanInvalidError,
    PlayerChange,
    PlayerCommandFailedError,
    PlayerCommandNeedsRunningServerError,
    PlayerNameInvalidError,
    PlayerNotFoundError,
)
from vintagestory_api.services.player_history import PlayerHistory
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


def get_player_history() -> PlayerHistory:
    return get_server_service().player_history


class PlayerNameRequest(BaseModel):
    """A player to change, by name."""

    name: str = Field(..., description="The player's name, as in the game (1 to 16 characters)")


class BanRequest(BaseModel):
    """A ban: the player, an optional reason and an optional number of days."""

    name: str = Field(..., description="The player's name, as in the game (1 to 16 characters)")
    reason: StrictStr | None = Field(
        default=None, description="One line, at most 200 characters; 'No reason given' if empty"
    )
    days: StrictInt | None = Field(
        default=None, description="1 to 3650; the ban is permanent without a number"
    )


_STATUS: dict[type[PlayerAccessError], int] = {
    PlayerNameInvalidError: 422,
    PlayerBanInvalidError: 422,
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


def _ban_entry(entry: PlayerListEntry, file: PlayerListFile) -> dict[str, Any]:
    now = file.now()
    return {
        "name": entry.name,
        "uid": entry.uid,
        "until": None if entry.permanent(now) or entry.until is None else entry.until.isoformat(),
        "reason": entry.reason,
        "expired": entry.expired(now),
    }


def _change(
    change: PlayerChange,
    file: PlayerListFile,
    shape: Callable[[PlayerListEntry, PlayerListFile], dict[str, Any]] = _whitelist_entry,
) -> dict[str, Any]:
    return {
        "name": change.name,
        "changed": change.changed,
        "entry": None if change.entry is None else shape(change.entry, file),
    }


@router.get("", response_model=ApiResponse, summary="List the players who have joined")
async def get_players(
    _: RequireAuth,
    access: PlayerAccessService = Depends(get_player_access),
) -> ApiResponse:
    """The players who have joined the server, newest first (any role, FR378).

    Each has `name`, `uid`, `last_joined` (the game's local time, as it writes it),
    `online`, `whitelisted` and `banned`. No `playerdata.json` is an empty list.

    Raises:
        HTTPException: 502 PLAYER_FILE_INVALID when a player file is not the game's format.
    """
    try:
        players = access.known_players()
    except PlayerFileInvalidError as e:
        raise _file_invalid(e) from e
    return ApiResponse(
        status="ok",
        data={
            "players": [
                {
                    "name": p.name,
                    "uid": p.uid,
                    "last_joined": p.last_joined,
                    "online": p.online,
                    "whitelisted": p.whitelisted,
                    "banned": p.banned,
                }
                for p in players
            ]
        },
    )


@router.get("/history", response_model=ApiResponse, summary="List who played and for how long")
async def get_history(
    _: RequireAuth,
    history: PlayerHistory = Depends(get_player_history),
) -> ApiResponse:
    """The sessions the manager recorded, per player (any role, FR391).

    `recording_since` is null before anything was recorded. Each player has `uid` (null
    while unknown), `name`, `online`, `online_since`, `first_seen`, `last_seen`,
    `session_count`, `total_seconds` (an open session counts up to now) and `sessions`,
    the newest 20 with `joined_at` and `left_at` (null while open). Times are UTC.
    """
    view = await history.read()
    return ApiResponse(status="ok", data=view.model_dump(mode="json"))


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


@router.get("/bans", response_model=ApiResponse, summary="List the banned players")
async def get_bans(
    _: RequireAuth,
    access: PlayerAccessService = Depends(get_player_access),
) -> ApiResponse:
    """The game's bans, read from `playersbanned.json` (any role, FR375).

    Each entry has `name`, `uid`, `until` (ISO 8601; null when permanent), `reason` and
    `expired` (the ban no longer applies). No file is an empty list.

    Raises:
        HTTPException: 502 PLAYER_FILE_INVALID when the file is not the game's format.
    """
    file = access.bans
    try:
        entries = file.entries()
    except PlayerFileInvalidError as e:
        raise _file_invalid(e) from e
    return ApiResponse(status="ok", data={"entries": [_ban_entry(e, file) for e in entries]})


@router.post("/bans", response_model=ApiResponse, summary="Ban a player")
async def ban_player(
    _: RequireAdmin,
    body: BanRequest,
    access: PlayerAccessService = Depends(get_player_access),
) -> ApiResponse:
    """Ban a player through the running game (`/ban`, Admin, FR376).

    Without `days` the ban is permanent. Banning a banned player replaces its until
    date and reason. Returns `name`, `changed` and `entry`. An online player is
    disconnected by the game.

    Raises:
        HTTPException: 422 PLAYER_NAME_INVALID or PLAYER_BAN_INVALID, 404
            PLAYER_NOT_FOUND, 409 PLAYER_COMMAND_NEEDS_RUNNING_SERVER, 502
            PLAYER_COMMAND_FAILED or PLAYER_FILE_INVALID.
    """
    try:
        change = await access.ban(body.name, body.reason, body.days)
    except PlayerAccessError as e:
        raise _refused(e) from e
    except PlayerFileInvalidError as e:
        raise _file_invalid(e) from e
    return ApiResponse(status="ok", data=_change(change, access.bans, _ban_entry))


@router.delete("/bans/{name}", response_model=ApiResponse, summary="Unban a player")
async def unban_player(
    _: RequireAdmin,
    name: str,
    access: PlayerAccessService = Depends(get_player_access),
) -> ApiResponse:
    """Unban a player (`/unban`, Admin, FR377).

    Returns `name`, `changed` (false when not banned) and `entry` (null once unbanned).

    Raises:
        HTTPException: as for banning.
    """
    try:
        change = await access.unban(name)
    except PlayerAccessError as e:
        raise _refused(e) from e
    except PlayerFileInvalidError as e:
        raise _file_invalid(e) from e
    return ApiResponse(status="ok", data=_change(change, access.bans, _ban_entry))
