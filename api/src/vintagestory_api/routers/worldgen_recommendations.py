"""Worldgen mods' recommended world settings (Epic 33 ADR-2 decision 4).

Story 33.2: The API Serves Worldgen Mods' Recommended Settings (FR427 to FR430)

Any role may read them. The route is not under `/worlds/`, as `GET /world-options` is not
(Epic 32 ADR-1 decision 6). Nothing is applied: they are a read-only aid (decision 7).
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from vintagestory_api.config import Settings
from vintagestory_api.middleware.auth import get_current_user, get_settings
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.services.worldgen_recommendations import recommendations

router = APIRouter(prefix="/worldgen-recommendations", tags=["Worlds"])

RequireAuth = Annotated[str, Depends(get_current_user)]


@router.get("", response_model=ApiResponse, summary="Worldgen mods' recommended world settings")
async def get_worldgen_recommendations(
    _: RequireAuth, settings: Annotated[Settings, Depends(get_settings)]
) -> ApiResponse:
    """The world settings worldgen mods recommend: each mod's height (`map_size_y`) and
    world options, as the game writes them, with the mod page they came from and the mod
    version they were checked against.

    The manager ships its own; an operator's `/data/vsmanager/worldgen-recommendations.json`
    in the same shape adds entries, and replaces a shipped entry with the same modid whole
    (`origin` says which). When that file cannot be used, `override_error` says why and the
    shipped entries are still answered; an entry of it that does not fit is left out and
    named there, and its other entries are still answered.
    """
    data = recommendations(settings).model_dump(mode="json")
    return ApiResponse(status="ok", data=data)
