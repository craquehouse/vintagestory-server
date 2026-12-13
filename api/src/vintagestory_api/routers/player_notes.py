"""Private player notes, for Admins only (Epic 30 ADR-4).

Story 30.2: The API Keeps a Private Note per Player (FR393 to FR395)

Both routes work whether or not the game runs, and nothing here is sent to the game. The
UID travels in the body, never in the URL, since a URL is written to access logs.

The PUT body is validated here, not by FastAPI: its 422 answer repeats what was sent, and
it parses the body before it checks the key.
"""

from __future__ import annotations

import asyncio
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, StrictStr, ValidationError

from vintagestory_api.config import Settings
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.middleware.permissions import RequireAdmin
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.responses import ApiResponse
from vintagestory_api.services.player_notes import (
    IDENTITY_MAX,
    NOTE_TEXT_MAX,
    PlayerNote,
    PlayerNoteInvalidError,
    PlayerNotes,
    PlayerRecordsInvalidError,
    PlayerRecordsWriteError,
)

router = APIRouter(prefix="/players/notes", tags=["Players"])

NO_STORE = {"Cache-Control": "no-store"}


class PlayerNoteRequest(BaseModel):
    """A player's note. The limits are checked by the service, with messages of its own."""

    uid: StrictStr = Field(..., description=f"The player's UID (at most {IDENTITY_MAX} characters)")
    name: StrictStr = Field(
        ..., description=f"The player's last known name (at most {IDENTITY_MAX} characters)"
    )
    text: StrictStr = Field(
        ...,
        description=(
            f"Plain text, at most {NOTE_TEXT_MAX} characters, several lines; "
            "empty or blank removes the note"
        ),
    )


def get_player_notes(settings: Settings = Depends(get_settings)) -> PlayerNotes:
    return PlayerNotes(settings.state_dir)


def _refused(
    error: PlayerNoteInvalidError | PlayerRecordsInvalidError | PlayerRecordsWriteError,
) -> HTTPException:
    if isinstance(error, PlayerNoteInvalidError):
        status, code = 422, ErrorCode.PLAYER_NOTE_INVALID
    elif isinstance(error, PlayerRecordsInvalidError):
        status, code = 502, ErrorCode.PLAYER_RECORDS_INVALID
    else:
        status, code = 500, ErrorCode.PLAYER_RECORDS_WRITE_FAILED
    return HTTPException(
        status_code=status, detail={"code": code, "message": error.message}, headers=NO_STORE
    )


async def read_note_request(_: RequireAdmin, request: Request) -> PlayerNoteRequest:
    """The PUT body, read only once the caller is known to be an Admin.

    Raises:
        HTTPException: 422 PLAYER_NOTE_INVALID, without any of the body in it.
    """
    body = await request.body()
    try:
        return PlayerNoteRequest.model_validate_json(body)
    except ValidationError:
        pass
    # Outside the handler: the ValidationError repeats the body, so it is not chained
    raise _refused(PlayerNoteInvalidError("A player note needs uid, name and text, each as text"))


def _shape(note: PlayerNote) -> dict[str, Any]:
    return note.model_dump(mode="json")


@router.get("", response_model=ApiResponse, summary="List the private player notes")
async def get_player_notes_list(
    _: RequireAdmin,
    response: Response,
    notes: PlayerNotes = Depends(get_player_notes),
) -> ApiResponse:
    """Every player note, by player name (Admin only, for reading too, FR393).

    Each has `uid`, `name` (as it was when the note was saved), `text` and `updated_at`
    (ISO 8601 UTC). No notes is an empty list.

    Raises:
        HTTPException: 502 PLAYER_RECORDS_INVALID when the manager's notes file cannot be
            read.
    """
    response.headers.update(NO_STORE)
    try:
        found = await asyncio.to_thread(notes.all)
    except PlayerRecordsInvalidError as e:
        raise _refused(e) from e
    return ApiResponse(status="ok", data={"notes": [_shape(n) for n in found]})


@router.put(
    "",
    response_model=ApiResponse,
    summary="Save or remove a private player note",
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"application/json": {"schema": PlayerNoteRequest.model_json_schema()}},
        }
    },
)
async def put_player_note(
    _: RequireAdmin,
    body: Annotated[PlayerNoteRequest, Depends(read_note_request)],
    response: Response,
    notes: PlayerNotes = Depends(get_player_notes),
) -> ApiResponse:
    """Save a player's note, or remove it with an empty or blank text (Admin, FR393).

    The player need not be in any list of the game. Returns `note`, null once removed.
    The text comes back as typed, with `\\r\\n` as `\\n`; show it as plain text.

    Raises:
        HTTPException: 422 PLAYER_NOTE_INVALID (the answer does not repeat the text), 502
            PLAYER_RECORDS_INVALID when the notes file cannot be read (it is not touched),
            500 PLAYER_RECORDS_WRITE_FAILED when it cannot be written (it is unchanged).
    """
    response.headers.update(NO_STORE)
    try:
        note = await asyncio.to_thread(notes.save, body.uid, body.name, body.text)
    except (PlayerNoteInvalidError, PlayerRecordsInvalidError, PlayerRecordsWriteError) as e:
        raise _refused(e) from e
    return ApiResponse(status="ok", data={"note": None if note is None else _shape(note)})
