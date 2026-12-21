"""The worlds: list, switch, rename, primary (Epic 31 ADR-6), and reset (Epic 32 ADR-3).

Story 31.2: The API Keeps a List of Worlds and Switches Between Them (FR401, FR402, FR408
to FR410)
Story 32.3: The API Resets a World (FR419, FR420)
Story 33.1: The API Sets a World's Height (FR425, FR426; Epic 33 ADR-1)

Any role can list the worlds; every change takes an Admin key (Monitor 403, none 401).
Every change answers with the list as `GET /worlds` gives it, so the caller needs no
second request. No other route takes a world id (ADR-6 decision 4).
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal, Self, cast

import structlog
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    StrictBool,
    StrictInt,
    StrictStr,
    ValidationError,
    model_validator,
)

from vintagestory_api.config import Settings
from vintagestory_api.middleware.auth import get_current_user, get_settings
from vintagestory_api.middleware.permissions import RequireAdmin
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.modpack import MAX_MODPACK_ENTRIES, MAX_SETTING_KEY_LENGTH
from vintagestory_api.models.modpack_import import ModpackModChoice
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.services.modpack_format import ModpackError, load_json, parse_modpack
from vintagestory_api.services.modpack_import import (
    MAX_IMPORT_BODY_BYTES,
    ModpackChangedError,
    ModpackChoiceError,
    ModpackLookupError,
)
from vintagestory_api.services.modpack_preview import read_body
from vintagestory_api.services.modpack_world import prepare_modpack_world
from vintagestory_api.services.mods import ModService, get_mod_service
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
    MAP_SIZE_Y_MAX,
    MAP_SIZE_Y_MIN,
    MAP_SIZE_Y_STEP,
    WorldOptionInvalidError,
    WorldOptionsUnavailableError,
    resolve_world_generation,
)
from vintagestory_api.services.world_registry import NAME_MAX, WorldNameInvalidError
from vintagestory_api.services.world_reset import (
    ResetRequest,
    WorldResetBlockedError,
    WorldResetFailedError,
    reset_world,
)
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
    require_registry,
    update_world,
)

logger = structlog.get_logger()

router = APIRouter(prefix="/worlds", tags=["Worlds"])

RequireAuth = Annotated[str, Depends(get_current_user)]

MAP_SIZE_Y_DESCRIPTION = (
    f"The world's height in blocks (MapSizeY): a multiple of {MAP_SIZE_Y_STEP} from "
    f"{MAP_SIZE_Y_MIN} to {MAP_SIZE_Y_MAX}"
)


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
    start_from: Literal["blank", "mods", "copy", "modpack"] = Field(
        description=(
            "blank, mods (another world's mods), copy (a full copy) or modpack (a "
            "RiftLauncher modpack's chosen mods and settings, Story 34.4)"
        )
    )
    source: StrictStr | None = Field(
        default=None, description="The world to take the mods from or to copy (mods, copy)"
    )
    seed: StrictStr | None = Field(
        default=None, description="The world seed (blank, mods, modpack)"
    )
    copy_mod_config: StrictBool | None = Field(
        default=None, description="Copy the source's ModConfig folder (mods; default true)"
    )
    copy_players_from: StrictStr | None = Field(
        default=None, description="Copy this world's whitelist, bans and roles (blank, mods)"
    )
    play_style: StrictStr | None = Field(
        default=None,
        description=(
            "A play style code from GET /world-options (blank, mods, modpack; Epic 32 ADR-2)"
        ),
    )
    world_options: dict[str, JsonValue] | None = Field(
        default=None,
        description=(
            "World option code to value, from GET /world-options: a dropdown's value as a "
            "string, a bool as true or false (blank, mods, modpack)"
        ),
    )
    map_size_y: StrictInt | None = Field(
        default=None,
        description=(
            f"{MAP_SIZE_Y_DESCRIPTION}; left out keeps the primary's (blank, mods, modpack; "
            "Epic 33 ADR-1)"
        ),
    )
    modpack: dict[str, JsonValue] | None = Field(
        default=None,
        description=(
            "The RiftLauncher modpack file's JSON object, read as RiftLauncher reads the file "
            "(modpack; Story 34.4)"
        ),
    )
    # Bounded as the import's choices are (`ModpackImportChoices`, Epic 34 join): an empty
    # world has only the pack's mods, so its 2000 entries at most
    mods: list[ModpackModChoice] | None = Field(
        default=None,
        max_length=MAX_MODPACK_ENTRIES,
        description=(
            "The chosen mods of a preview with ?against=empty: each modid, with the version "
            f"of the substitute release when the preview offered one (modpack; at most "
            f"{MAX_MODPACK_ENTRIES})"
        ),
    )
    settings: (
        list[Annotated[StrictStr, Field(min_length=1, max_length=MAX_SETTING_KEY_LENGTH)]] | None
    ) = Field(
        default=None,
        max_length=MAX_MODPACK_ENTRIES,
        description=(
            f"The chosen settings keys of the pack (modpack; at most {MAX_MODPACK_ENTRIES})"
        ),
    )

    @model_validator(mode="after")
    def _options_fit_the_kind(self) -> Self:
        if self.start_from in ("blank", "modpack") and self.source is not None:
            raise ValueError(f"A {self.start_from} world has no source")
        if self.start_from in ("mods", "copy") and self.source is None:
            raise ValueError(f"A {self.start_from} world needs a source")
        if self.start_from == "modpack" and self.modpack is None:
            raise ValueError("A modpack world needs the modpack")
        if self.start_from != "modpack" and (
            self.modpack is not None or self.mods is not None or self.settings is not None
        ):
            raise ValueError("modpack, mods and settings are for a world made from a modpack")
        if self.start_from == "modpack" and self.copy_players_from is not None:
            raise ValueError("A world made from a modpack copies no players")
        if self.start_from == "copy" and (
            self.seed is not None or self.copy_players_from is not None
        ):
            raise ValueError("A full copy keeps the source's seed and players")
        if self.start_from == "copy" and (
            self.play_style is not None
            or self.world_options is not None
            or self.map_size_y is not None
        ):
            raise ValueError("A full copy keeps the source's play style, world options and height")
        if self.start_from != "mods" and self.copy_mod_config is not None:
            raise ValueError("copy_mod_config is for a world made with another world's mods")
        return self


class WorldResetRequest(BaseModel):
    """A reset (Epic 32 ADR-3 decision 2). `seed` left out keeps the world's seed."""

    model_config = ConfigDict(extra="forbid")

    confirm: StrictStr | None = Field(default=None, description="The world's id, as for delete")
    seed: StrictStr | None = Field(
        default=None,
        description="Left out keeps the seed; null lets the game choose one; a string sets it",
    )
    play_style: StrictStr | None = Field(
        default=None, description="A play style code from GET /world-options"
    )
    world_options: dict[str, JsonValue] | None = Field(
        default=None,
        description=(
            "World option code to value, from GET /world-options: a dropdown's value as a "
            "string, a bool as true or false"
        ),
    )
    map_size_y: StrictInt | None = Field(
        default=None,
        description=(
            f"{MAP_SIZE_Y_DESCRIPTION}; left out keeps the world's. The new save takes it "
            "(Epic 33 ADR-1 decision 5)"
        ),
    )
    keep_old_save: StrictBool = Field(
        default=True, description="Move the old save into BackupSaves (true) or delete it"
    )


def _time(value: datetime | None) -> str | None:
    return None if value is None else value.isoformat().replace("+00:00", "Z")


def _data(view: WorldsView) -> dict[str, Any]:
    """ADR-6 decision 2; `reset_at` from Epic 32 ADR-3 decision 6; `source.name`,
    `error_message` and `missing_dependencies` from Story 34.4 (Epic 34 ADR-4)."""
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
                "source": {
                    "start_from": w.start_from,
                    "world_id": w.source_world_id,
                    "name": w.source_name,
                },
                "size_bytes": w.size_bytes,
                "size_at": _time(w.size_at),
                "reset_at": _time(w.reset_at),
                "error_message": w.error_message,
                "missing_dependencies": None
                if w.missing_dependencies is None
                else [d.model_dump() for d in w.missing_dependencies],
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
    if isinstance(error, WorldResetBlockedError):
        return _refused(409, ErrorCode.WORLD_RESET_BLOCKED, error, reason=error.reason)
    if isinstance(error, WorldResetFailedError):
        return _refused(500, ErrorCode.WORLD_RESET_FAILED, error, step=error.step)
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
    WorldResetBlockedError,
    WorldResetFailedError,
)


@router.get("", response_model=ApiResponse, summary="List the worlds")
async def get_worlds(_: RequireAuth) -> ApiResponse:
    """The worlds, which is active and which is primary (ADR-6 decision 2)."""
    try:
        view = list_worlds()
    except _REFUSALS as e:
        raise _translate(e) from None
    return ApiResponse(status="ok", data=_data(view))


WORLD_REQUEST_LIMIT = MAX_IMPORT_BODY_BYTES
"""The largest `POST /worlds` body: 10 MiB, a modpack (8 MiB) and its choices, as a
modpack import takes them (Story 34.4)."""

_MODPACK_REFUSALS: dict[type[Exception], tuple[int, str]] = {
    ModpackChoiceError: (400, ErrorCode.VALIDATION_ERROR),
    ModpackChangedError: (409, ErrorCode.MODS_CHANGED),
    ModpackLookupError: (502, ErrorCode.EXTERNAL_API_ERROR),
}
"""The refusals of a world from a modpack besides the pack's own (Story 34.4), as a
modpack import answers them; nothing is made."""
_MODPACK_REFUSAL_TYPES = tuple(_MODPACK_REFUSALS)


def _invalid_body(errors: list[Any]) -> RequestValidationError:
    """FastAPI's own 422 for a body that is not a create request, as when FastAPI read it."""
    return RequestValidationError([{**e, "loc": ("body", *e.get("loc", ()))} for e in errors])


async def _read_create_request(request: Request) -> tuple[WorldCreateRequest, object]:
    """The create request and, for `modpack`, the pack's JSON object (else None).

    The body is read as a modpack import reads its own (at most 10 MiB, refused by its
    `Content-Length` first and counted while reading) and parsed as JavaScript's
    `JSON.parse` parses it, so a pack inside is read as RiftLauncher reads the file. The
    pack is checked to be an object here and read by `parse_modpack` after, so a refused
    request never repeats the pack in FastAPI's error.

    Raises:
        ModpackTooLargeError: The body is over 10 MiB.
        RequestValidationError: Not JSON, or not a create request (FastAPI's 422).
    """
    raw = await read_body(
        request.stream(),
        request.headers.get("content-length"),
        limit=WORLD_REQUEST_LIMIT,
        what="The world request",
    )
    try:
        document = load_json(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError, RecursionError) as error:
        raise _invalid_body(
            [{"type": "json_invalid", "loc": (), "msg": f"JSON decode error: {error}"}]
        ) from None
    if not isinstance(document, dict):
        raise _invalid_body(
            [{"type": "model_attributes_type", "loc": (), "msg": "Input should be an object"}]
        )
    fields = dict(cast(dict[str, object], document))
    pack = fields.get("modpack")
    if isinstance(fields.get("modpack"), dict):
        fields["modpack"] = {}
    try:
        body = WorldCreateRequest.model_validate(fields)
    except ValidationError as error:
        raise _invalid_body(
            [
                {k: v for k, v in e.items() if k in ("type", "loc", "msg")}
                for e in error.errors(include_url=False)
            ]
        ) from None
    return body, pack if body.start_from == "modpack" else None


@router.post(
    "", response_model=ApiResponse, status_code=202, summary="Create a world in the background"
)
async def post_world(
    request: Request,
    _: RequireAdmin,
    settings: Annotated[Settings, Depends(get_settings)],
) -> ApiResponse:
    """Add the world in state `creating`; it becomes `ready` or `failed` (ADR-4).

    The body is a JSON object (see `WorldCreateRequest`), at most 10 MiB; one that is not
    a create request answers FastAPI's own 422. A larger body answers 422
    `MODPACK_TOO_LARGE` ("The world request is larger than 10 MiB") whatever its kind:
    the size is checked before the body is parsed, and only a modpack's makes one that
    large (Epic 34 join).

    A `play_style` and `world_options` are checked against the installed game's first
    (Epic 32 ADR-2 decision 2): 422 `WORLD_OPTION_INVALID` naming the `field`, or 422
    `WORLD_OPTIONS_UNAVAILABLE` when the game's are not known. A `map_size_y` outside its
    bounds is 422 `WORLD_OPTION_INVALID` with `field` `map_size_y`; it needs no game, and
    is written to both `MapSizeY` keys (Epic 33 ADR-1 decisions 2 and 3).

    Story 34.4 (Epic 34 ADR-4): `start_from: "modpack"` makes a blank world with the
    chosen mods of `modpack` (`mods`: `[{modid, version?}]`, from a preview with
    `?against=empty`) installed from the mod database and the chosen `settings` keys
    written into its `ModConfig`, during the background creation. The choices are checked
    against an empty world and the mods looked up first, so a refusal makes nothing: 422
    `MODPACK_INVALID` / `MODPACK_TOO_LARGE` (the pack, or a body over 10 MiB), 400
    `VALIDATION_ERROR` (a choice the preview does not offer), 422
    `MODPACK_SETTING_MISMATCH` / `MODPACK_SETTING_PATH`, 409 `MODS_CHANGED` (the release
    the mod database offers changed: preview again), 502 `EXTERNAL_API_ERROR`. A failed
    download marks the world `failed` with `error` `mod_download_failed` and an
    `error_message` naming the mod; nothing of it is left. `source` is
    `{start_from: "modpack", world_id: null, name: <the pack's name>}`, and
    `missing_dependencies` lists what its mods declare and the world lacks.

    The answer is the list as `GET /worlds` gives it, with `world_id`, the new world's id.
    """
    try:
        body, pack = await _read_create_request(request)
        generation = await resolve_world_generation(
            settings, body.play_style, body.world_options, body.map_size_y
        )
        contents = None
        if body.start_from == "modpack":
            read = parse_modpack(pack)
            contents = await prepare_modpack_world(
                read, body.mods or [], body.settings or [], service=_mod_service()
            )
    except ModpackError as e:
        logger.info("world_modpack_refused", code=e.code, field=e.field)
        detail: dict[str, str] = e.detail()
        if e.field is not None:
            detail["field"] = e.field
        raise HTTPException(status_code=422, detail=detail) from None
    except _MODPACK_REFUSAL_TYPES as e:
        status, code = next(v for kind, v in _MODPACK_REFUSALS.items() if isinstance(e, kind))
        logger.info("world_modpack_refused", code=code)
        raise HTTPException(status_code=status, detail={"code": code, "message": str(e)}) from None
    except (WorldOptionInvalidError, WorldOptionsUnavailableError) as e:
        raise _translate(e) from None
    create = CreateRequest(
        name=body.name,
        start_from=body.start_from,
        source=body.source,
        seed=body.seed,
        copy_mod_config=True if body.copy_mod_config is None else body.copy_mod_config,
        copy_players_from=body.copy_players_from,
        generation=generation,
        contents=contents,
    )
    try:
        world_id = await create_world(create)
        view = list_worlds()
    except _REFUSALS as e:
        raise _translate(e) from None
    return ApiResponse(status="ok", data={**_data(view), "world_id": world_id})


def _mod_service() -> ModService:
    """The active world's mod service, built only for a world from a modpack: its mod
    database client, download cache and game version serve the new world too."""
    return get_mod_service()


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


@router.post("/{world_id}/reset", response_model=ApiResponse, summary="Reset a world")
async def post_world_reset(
    world_id: str,
    body: WorldResetRequest,
    _: RequireAdmin,
    settings: Annotated[Settings, Depends(get_settings)],
) -> ApiResponse:
    """Take the world's save away, so the game makes a new one at its next start (ADR-3).

    The save and its `-wal`, `-shm` and `-journal` files move into the world's
    `BackupSaves/` as `<name>-before-reset-<UTC time>.vcdbs` (deleted with
    `keep_old_save: false`) and `Cache/` is emptied; mods, mod settings, the config's other
    keys, `Playerdata/`, logs and player history are kept. A `seed`, `play_style`,
    `world_options` and `map_size_y` are checked as for a new world and written through the
    config history; the height goes into both `MapSizeY` keys, and the new save takes it
    (Epic 33 ADR-1 decisions 2, 5 and 6).

    Refusals: 404 `WORLD_NOT_FOUND`; 422 `WORLD_OPTION_INVALID` or
    `WORLD_OPTIONS_UNAVAILABLE`; 409 `WORLD_RESET_BLOCKED` with the `reason`; 422
    `WORLD_CONFIRM_MISMATCH` when `confirm` is not the id; 409 `WORLD_SAVE_OUTSIDE`. A step
    that fails answers 500 `WORLD_RESET_FAILED` with the `step`; resetting again finishes.

    The answer is the list as `GET /worlds` gives it, with `world_id` and `old_save`, the
    old save's path in the world's data folder (null when it was deleted or there was none).
    """
    try:
        if require_registry().get(world_id) is None:
            raise WorldNotFoundError(world_id)
        generation = await resolve_world_generation(
            settings, body.play_style, body.world_options, body.map_size_y
        )
        result = await reset_world(
            ResetRequest(
                world_id=world_id,
                confirm=body.confirm,
                seed_given="seed" in body.model_fields_set,
                seed=body.seed,
                generation=generation,
                keep_old_save=body.keep_old_save,
            )
        )
        view = list_worlds()
    except _REFUSALS as e:
        raise _translate(e) from None
    return ApiResponse(
        status="ok", data={**_data(view), "world_id": result.world_id, "old_save": result.old_save}
    )
