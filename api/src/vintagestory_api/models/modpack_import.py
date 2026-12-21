"""`POST /mods/modpack/import`: the choices it takes and its answer (Story 34.3).

Epic 34 ADR-3 decisions 5 and 6. The request is one JSON object, `{pack, fingerprint,
mods, settings}`: `pack` is the modpack file's JSON object as the preview read it (see
`services/modpack_import.py`), the rest are these choices. Every model dumps with
`model_dump(mode="json")` in snake_case, as the API answers.
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from vintagestory_api.models.modpack import (
    MAX_MOD_ID_LENGTH,
    MAX_MOD_VERSION_LENGTH,
    MAX_MODPACK_ENTRIES,
    MAX_SETTING_KEY_LENGTH,
)
from vintagestory_api.models.mods import ModCopyChangeKind


class ModpackModChoice(BaseModel):
    """One chosen mod of the preview."""

    model_config = ConfigDict(extra="forbid")

    modid: Annotated[str, Field(min_length=1, max_length=MAX_MOD_ID_LENGTH)]
    """The preview's `modid` (matched ignoring case)."""
    version: Annotated[str, Field(min_length=1, max_length=MAX_MOD_VERSION_LENGTH)] | None = None
    """The release to install, for `added` and `version`: required when the preview
    offered a substitute (its `moddb.substitute.version`); otherwise left out or the
    pack's version. Never given for `enabled` or `removed`."""


class ModpackImportChoices(BaseModel):
    """The request's fields besides `pack`."""

    model_config = ConfigDict(extra="forbid")

    fingerprint: Annotated[str, Field(min_length=1, max_length=128)]
    """The preview's fingerprint (`POST /mods/modpack/preview`, `against=active`)."""
    mods: Annotated[list[ModpackModChoice], Field(max_length=2 * MAX_MODPACK_ENTRIES)] = []
    """The chosen mods; every other mod is left as it is. Up to 4000: the pack's 2000 and
    as many installed mods it does not list."""
    settings: Annotated[
        list[Annotated[str, Field(min_length=1, max_length=MAX_SETTING_KEY_LENGTH)]],
        Field(max_length=MAX_MODPACK_ENTRIES),
    ] = []
    """The chosen settings keys, as the pack has them."""


class ModpackImportStep(BaseModel):
    """One chosen mod change, made, failed or not tried."""

    modid: str
    """The pack's spelling of the mod ID; the world's for `removed`."""
    change: ModCopyChangeKind
    version: str | None
    """The release installed, for `added` and `version`; null otherwise."""


class ModpackImportFailure(ModpackImportStep):
    """The change the import stopped at (FR444)."""

    code: str
    """An `ErrorCode`, as the same failure of a single mod operation answers
    (`DOWNLOAD_FAILED`, `MOD_FILE_CONFLICT`, ...)."""
    message: str


class ModpackSettingFailure(BaseModel):
    key: str
    message: str


class ModpackSettingsOutcome(BaseModel):
    """What happened to the chosen settings files (ADR-3 decision 6)."""

    written: list[str]
    """Created or overwritten, in key order."""
    unchanged: list[str]
    """Already held the pack's bytes; left as they were."""
    failed: ModpackSettingFailure | None
    not_tried: list[str]
    """After a settings failure, or every chosen key when a mod change failed (settings
    are written only after every chosen mod change was made)."""
    backup_folder: str | None
    """`ModConfig/.modpack-backup-<UTC timestamp>` holding the overwritten files' old
    bytes, at their relative paths; null when nothing was overwritten."""


class ModpackMissingDependency(BaseModel):
    """A mod an imported release declares it needs that the world does not have enabled
    (Epic 34 ADR-3 decision 9: reported, never resolved; Story 34.3 review)."""

    modid: str
    """The mod ID as the release's `modinfo.json` declares it."""
    version: str
    """The version it asks for, as written (`""` or `"*"`: any version)."""
    required_by: str
    """The imported mod that declares it, as the import's step names it."""
    status: Literal["missing", "disabled"]
    """`missing`: not installed after the import; `disabled`: installed but disabled."""


class ModpackImportResult(BaseModel):
    """The answer of `POST /mods/modpack/import` once it started changing things."""

    done: list[ModpackImportStep]
    """The mod changes made, in mod ID order."""
    failed: ModpackImportFailure | None
    """The mod change it stopped at; null when every chosen mod change was made."""
    not_tried: list[ModpackImportStep]
    """The chosen mod changes not made because of `failed`, in mod ID order."""
    settings: ModpackSettingsOutcome
    pending_restart: bool
    """Whether "Restart required" was set: only while the game runs and something
    changed."""
    missing_dependencies: list[ModpackMissingDependency] = []
    """Information only, never acted on: what the releases installed or changed by this
    import declare in their `modinfo.json` `dependencies` that is neither an enabled mod
    of the world afterwards nor the base game, sorted by mod ID then `required_by`
    (ignoring case). Empty when nothing was installed or changed."""
