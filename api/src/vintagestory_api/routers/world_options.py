"""The installed game's play styles and world options (Epic 32 ADR-1).

Story 32.1: The API Reads the Game's World Options (FR415)

Any role may read them. The route is not under `/worlds/`, where `options` is a valid
world id (ADR-1 decision 6). Without a game, or with assemblies that hold no options, the
answer says so with `available: false` and a reason instead of failing (decision 4).

Story 32.5: `?world=<id>` also answers that world's own values, so the Reset dialog starts
from the world it resets (maintainer, 2026-12-19).

Story 33.1: each world's values include `map_size_y`, its current height, so the dialogs
can prefill it (Epic 33 ADR-1 decision 4).
"""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query

from vintagestory_api.config import Settings
from vintagestory_api.middleware.auth import get_current_user, get_settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.services.world_options import (
    known_world,
    primary_world_values,
    read_catalogue,
    world_values,
)
from vintagestory_api.services.world_service import WorldNotFoundError

router = APIRouter(prefix="/world-options", tags=["Worlds"])

RequireAuth = Annotated[str, Depends(get_current_user)]


def _require_known(world: str | None) -> None:
    """404 `WORLD_NOT_FOUND` for a `?world=` the registry does not list."""
    if world is not None and not known_world(world):
        raise HTTPException(
            status_code=404,
            detail={
                "code": ErrorCode.WORLD_NOT_FOUND,
                "message": str(WorldNotFoundError(world)),
            },
        )


@router.get("", response_model=ApiResponse, summary="The game's play styles and world options")
async def get_world_options(
    _: RequireAuth,
    settings: Annotated[Settings, Depends(get_settings)],
    world: Annotated[
        str | None, Query(description="A world whose own current values to answer as `world`")
    ] = None,
) -> ApiResponse:
    """The installed game's play styles and options in its order, with English labels,
    values and defaults, and the primary world's current values (ADR-1 decisions 2, 6).

    Each world's values include `map_size_y`, the height its next new save takes:
    `WorldConfig.MapSizeY` when it is set, otherwise the top-level `MapSizeY`; a missing
    key reads as null, and null when neither is set (Epic 33 ADR-1 decision 4).

    `available` is false, with a `reason`, when no game is installed or its assemblies
    hold no world options; `primary` is answered either way. With `?world=<id>`, `world`
    holds that world's own current values (null without the parameter); `primary` stays
    the primary's. An unknown world answers 404 `WORLD_NOT_FOUND`.
    """
    _require_known(world)
    # The first read after an install parses about 10 MB of assemblies: off the event loop
    catalogue = await asyncio.to_thread(read_catalogue, settings)
    # Again after the read: the world may have been deleted meanwhile
    _require_known(world)
    data = catalogue.model_dump(mode="json")
    data["primary"] = primary_world_values(settings).model_dump(mode="json")
    data["world"] = (
        world_values(settings, world).model_dump(mode="json") if world is not None else None
    )
    return ApiResponse(status="ok", data=data)
