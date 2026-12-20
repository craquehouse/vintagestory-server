"""Worldgen mods' recommended world settings (Epic 33 ADR-2 decision 4).

Story 33.2: The API Serves Worldgen Mods' Recommended Settings (FR427 to FR430)

Any role may read them. The route is not under `/worlds/`, as `GET /world-options` is not
(Epic 32 ADR-1 decision 6). Nothing is applied: they are a read-only aid (decision 7).
"""

from __future__ import annotations

import asyncio
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query

from vintagestory_api.config import Settings
from vintagestory_api.middleware.auth import get_current_user, get_settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.services.mod_copy import SourceModsUnreadableError
from vintagestory_api.services.world_options import known_world
from vintagestory_api.services.world_service import WorldNotFoundError
from vintagestory_api.services.worldgen_recommendations import recommendations

router = APIRouter(prefix="/worldgen-recommendations", tags=["Worlds"])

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


@router.get("", response_model=ApiResponse, summary="Worldgen mods' recommended world settings")
async def get_worldgen_recommendations(
    _: RequireAuth,
    settings: Annotated[Settings, Depends(get_settings)],
    world: Annotated[
        str | None,
        Query(description="Answer only the recommendations for this world's installed mods"),
    ] = None,
) -> ApiResponse:
    """The world settings worldgen mods recommend: each mod's height (`map_size_y`) and
    world options, as the game writes them, with the mod page they came from and the mod
    version they were checked against.

    The manager ships its own; an operator's `/data/vsmanager/worldgen-recommendations.json`
    in the same shape adds entries, and replaces a shipped entry with the same modid whole
    (`origin` says which). When that file cannot be used, `override_error` says why and the
    shipped entries are still answered; an entry of it that does not fit is left out and
    named there, and its other entries are still answered.

    Each entry is checked against the installed game as a create checks a request: an
    option the game does not list, a value it does not allow, or a height outside 32 to
    16384 is left out of the entry and listed under `ignored` with the reason; without a
    game, every option is. `game_version` is the game they were checked against.

    With `?world=<id>`, only the recommendations for that world's installed mods, enabled
    or not, each with `installed_version` and `enabled`, and under `conflicts` every
    setting on which two or more of them disagree, each value with its mod; the API picks
    none. Without it, every recommendation, with both null, and no conflicts. An unknown
    world answers 404 `WORLD_NOT_FOUND`; a world whose mod list cannot be read answers
    409 `MODS_SOURCE_UNREADABLE`.
    """
    _require_known(world)
    try:
        # The world's mods may be read from their archives: off the event loop
        answer = await asyncio.to_thread(recommendations, settings, world)
    except SourceModsUnreadableError as e:
        raise HTTPException(
            status_code=409,
            detail={"code": ErrorCode.MODS_SOURCE_UNREADABLE, "message": str(e)},
        ) from None
    # Again after the read: the world may have been deleted meanwhile
    _require_known(world)
    return ApiResponse(status="ok", data=answer.model_dump(mode="json"))
