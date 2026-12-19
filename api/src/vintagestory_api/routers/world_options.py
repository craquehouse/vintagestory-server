"""The installed game's play styles and world options (Epic 32 ADR-1).

Story 32.1: The API Reads the Game's World Options (FR415)

Any role may read them. The route is not under `/worlds/`, where `options` is a valid
world id (ADR-1 decision 6). Without a game, or with assemblies that hold no options, the
answer says so with `available: false` and a reason instead of failing (decision 4).
"""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends

from vintagestory_api.config import Settings
from vintagestory_api.middleware.auth import get_current_user, get_settings
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.services.world_options import primary_world_values, read_catalogue

router = APIRouter(prefix="/world-options", tags=["Worlds"])

RequireAuth = Annotated[str, Depends(get_current_user)]


@router.get("", response_model=ApiResponse, summary="The game's play styles and world options")
async def get_world_options(
    _: RequireAuth, settings: Annotated[Settings, Depends(get_settings)]
) -> ApiResponse:
    """The installed game's play styles and options in its order, with English labels,
    values and defaults, and the primary world's current values (ADR-1 decisions 2, 6).

    `available` is false, with a `reason`, when no game is installed or its assemblies
    hold no world options; `primary` is answered either way.
    """
    # The first read after an install parses about 10 MB of assemblies: off the event loop
    catalogue = await asyncio.to_thread(read_catalogue, settings)
    primary = primary_world_values(settings)
    data = catalogue.model_dump(mode="json")
    data["primary"] = primary.model_dump(mode="json")
    return ApiResponse(status="ok", data=data)
