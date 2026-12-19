"""The worlds: list, switch, rename, primary (Epic 31 ADR-6).

Story 31.2: The API Keeps a List of Worlds and Switches Between Them (FR401, FR402, FR408
to FR410)

Any role can list the worlds; every change takes an Admin key (Monitor 403, none 401).
Every change answers with the list as `GET /worlds` gives it, so the caller needs no
second request. No other route takes a world id (ADR-6 decision 4).
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal, Self

from fastapi import APIRouter, Depends, HTTPException
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    StrictBool,
    StrictStr,
    model_validator,
)

from vintagestory_api.config import Settings
from vintagestory_api.middleware.auth import get_current_user, get_settings
from vintagestory_api.middleware.permissions import RequireAdmin
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.services.server import WorldSwitchBlockedError
from vintagestory_api.services.world_create import (
    CreateRequest,
    WorldConfirmMismatchError,
    WorldDiskSpaceError,
    WorldProtectedError,
    WorldSaveOutsideError,
    WorldSourceRunningError,
    create_world,
    delete_world,
)
from vintagestory_api.services.world_generation import (
    WorldOptionInvalidError,
    WorldOptionsUnavailableError,
    resolve_world_generation,
)
from vintagestory_api.services.world_registry import NAME_MAX, WorldNameInvalidError
from vintagestory_api.services.world_service import (
    WorldBusyError,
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


class WorldCreateRequest(BaseModel):
    """A new world (ADR-4 decision 1). Each option belongs to some kinds only."""

    model_config = ConfigDict(extra="forbid")

    name: StrictStr = Field(description=f"The display name: 1 to {NAME_MAX} characters")
    start_from: Literal["blank", "mods", "copy"] = Field(
        description="blank, mods (another world's mods) or copy (a full copy)"
    )
    source: StrictStr | None = Field(
        default=None, description="The world to take the mods from or to copy (mods, copy)"
    )
    seed: StrictStr | None = Field(default=None, description="The world seed (blank, mods)")
    copy_mod_config: StrictBool | None = Field(
        default=None, description="Copy the source's ModConfig folder (mods; default true)"
    )
    copy_players_from: StrictStr | None = Field(
        default=None, description="Copy this world's whitelist, bans and roles (blank, mods)"
    )
    play_style: StrictStr | None = Field(
        default=None,
        description="A play style code from GET /world-options (blank, mods; Epic 32 ADR-2)",
    )
    world_options: dict[str, JsonValue] | None = Field(
        default=None,
        description=(
            "World option code to value, from GET /world-options: a dropdown's value as a "
            "string, a bool as true or false (blank, mods)"
        ),
    )

    @model_validator(mode="after")
    def _options_fit_the_kind(self) -> Self:
        if self.start_from == "blank" and self.source is not None:
            raise ValueError("A blank world has no source")
        if self.start_from != "blank" and self.source is None:
            raise ValueError(f"A {self.start_from} world needs a source")
        if self.start_from == "copy" and (
            self.seed is not None or self.copy_players_from is not None
        ):
            raise ValueError("A full copy keeps the source's seed and players")
        if self.start_from == "copy" and (
            self.play_style is not None or self.world_options is not None
        ):
            raise ValueError("A full copy keeps the source's play style and world options")
        if self.start_from != "mods" and self.copy_mod_config is not None:
            raise ValueError("copy_mod_config is for a world made with another world's mods")
        return self


def _time(value: datetime | None) -> str | None:
    return None if value is None else value.isoformat().replace("+00:00", "Z")


def _data(view: WorldsView) -> dict[str, Any]:
    """ADR-6 decision 2; `reset_at` from Epic 32 ADR-3 decision 6."""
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
                "size_at": _time(w.size_at),
                "reset_at": _time(w.reset_at),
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
    if isinstance(error, WorldBusyError):
        return _refused(409, ErrorCode.WORLD_BUSY, error)
    if isinstance(error, WorldSourceRunningError):
        return _refused(409, ErrorCode.WORLD_SOURCE_RUNNING, error)
    if isinstance(error, WorldSaveOutsideError):
        return _refused(409, ErrorCode.WORLD_SAVE_OUTSIDE, error)
    if isinstance(error, WorldDiskSpaceError):
        return _refused(409, ErrorCode.WORLD_DISK_SPACE, error)
    if isinstance(error, WorldProtectedError):
        return _refused(409, ErrorCode.WORLD_PROTECTED, error)
    if isinstance(error, WorldConfirmMismatchError):
        return _refused(422, ErrorCode.WORLD_CONFIRM_MISMATCH, error)
    if isinstance(error, WorldsWriteError):
        return _refused(500, ErrorCode.WORLDS_WRITE_FAILED, error)
    if isinstance(error, WorldOptionInvalidError):
        return _refused(422, ErrorCode.WORLD_OPTION_INVALID, error, field=error.field)
    if isinstance(error, WorldOptionsUnavailableError):
        return _refused(422, ErrorCode.WORLD_OPTIONS_UNAVAILABLE, error)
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
    WorldBusyError,
    WorldSourceRunningError,
    WorldSaveOutsideError,
    WorldDiskSpaceError,
    WorldProtectedError,
    WorldConfirmMismatchError,
    WorldOptionInvalidError,
    WorldOptionsUnavailableError,
)


@router.get("", response_model=ApiResponse, summary="List the worlds")
async def get_worlds(_: RequireAuth) -> ApiResponse:
    """The worlds, which is active and which is primary (ADR-6 decision 2)."""
    try:
        view = list_worlds()
    except _REFUSALS as e:
        raise _translate(e) from None
    return ApiResponse(status="ok", data=_data(view))


@router.post(
    "", response_model=ApiResponse, status_code=202, summary="Create a world in the background"
)
async def post_world(
    body: WorldCreateRequest, _: RequireAdmin, settings: Annotated[Settings, Depends(get_settings)]
) -> ApiResponse:
    """Add the world in state `creating`; it becomes `ready` or `failed` (ADR-4).

    A `play_style` and `world_options` are checked against the installed game's first
    (Epic 32 ADR-2 decision 2): 422 `WORLD_OPTION_INVALID` naming the `field`, or 422
    `WORLD_OPTIONS_UNAVAILABLE` when the game's are not known.

    The answer is the list as `GET /worlds` gives it, with `world_id`, the new world's id.
    """
    try:
        generation = await resolve_world_generation(settings, body.play_style, body.world_options)
    except (WorldOptionInvalidError, WorldOptionsUnavailableError) as e:
        raise _translate(e) from None
    request = CreateRequest(
        name=body.name,
        start_from=body.start_from,
        source=body.source,
        seed=body.seed,
        copy_mod_config=True if body.copy_mod_config is None else body.copy_mod_config,
        copy_players_from=body.copy_players_from,
        generation=generation,
    )
    try:
        world_id = await create_world(request)
        view = list_worlds()
    except _REFUSALS as e:
        raise _translate(e) from None
    return ApiResponse(status="ok", data={**_data(view), "world_id": world_id})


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


@router.delete("/{world_id}", response_model=ApiResponse, summary="Delete a world")
async def remove_world(world_id: str, _: RequireAdmin, confirm: str | None = None) -> ApiResponse:
    """Delete a world that is neither primary, active nor being created; `confirm` is its id.

    Its game data and manager state are removed (ADR-5 decisions 4 and 5).
    """
    try:
        delete_world(world_id, confirm)
        view = list_worlds()
    except _REFUSALS as e:
        raise _translate(e) from None
    return ApiResponse(status="ok", data=_data(view))
