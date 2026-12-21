"""The answer of `POST /mods/modpack/preview` (Story 34.2; Epic 34 ADR-3 decisions 2 to 4).

What a RiftLauncher modpack would change in the active world (or in an empty one, ADR-4
decision 2), and what starts chosen (ADR-3 decision 3), so the import dialog (Story 34.6)
and the import (Story 34.3) need not work it out again. Every model dumps with
`model_dump(mode="json")` in snake_case, as the API answers.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

from vintagestory_api.models.mod_updates import Compatibility
from vintagestory_api.models.modpack import ModpackReadReport, ModpackServer
from vintagestory_api.models.mods import ModCopySide

PreviewTarget = Literal["active", "empty"]
"""What the pack is compared with: the active world's mods, or none (a new world)."""

ModpackModChange = Literal["added", "version", "enabled", "same", "removed"]
"""How one mod would change (ADR-3 decision 2), matched by mod ID ignoring case.

- added: in the pack, not installed
- version: installed at another version
- enabled: installed at the pack's version, disabled
- same: installed at the pack's version, enabled; nothing to do
- removed: installed, not in the pack
"""

VersionDirection = Literal["upgrade", "downgrade"]

ModdbStatus = Literal["available", "unavailable", "not-on-moddb", "lookup-failed"]
"""What the mod database says about an `added` or `version` entry (FR439).

- available: the pack's version is published with a downloadable file
- unavailable: it is not (or has no file); `substitute` is the release offered instead
- not-on-moddb: no mod database entry has this mod ID; it cannot be chosen
- lookup-failed: the mod database did not answer; it cannot be chosen, preview again
"""

GameVersionComparison = Literal["same", "older", "newer", "unknown"]
"""The pack's game version against the installed one: `older` means the pack was made for
an older game version. `unknown` when either does not parse or no server is installed."""

SettingStatus = Literal["new", "differs", "same", "blocked"]
"""A pack settings file against the active world's `ModConfig` (ADR-3 decision 2).

- new: no file at that path
- differs: a file whose bytes are not the pack's text
- same: a file whose bytes are the pack's text
- blocked: the path cannot be written safely (a symlink on the way, a folder in the
  file's place, an unreadable file) or is inside a recovery backup folder
  (`.modpack-backup-*`, Story 34.3 review); `blocked_reason` says why; it cannot be chosen
"""

DiskTextOmitted = Literal["monitor", "same", "too-large", "not-utf8"]
"""Why `disk.text` is null: a Monitor key (the config files API redacts secrets for
Monitor, so the preview gives none), the file's bytes are the pack's text (`same`: the
web holds that text, and only differing files are diffed), past the size limits, or not
UTF-8 text."""


class ModpackSubstitute(BaseModel):
    """The release offered for a version the mod database does not publish (ADR-3 d. 2)."""

    version: str
    compatibility: Compatibility
    """The release's compatibility with the installed game version."""
    direction: VersionDirection | None = None
    """Against the installed version, for a `version` entry; null for `added` or when
    the two cannot be ordered."""


class ModpackModdbLookup(BaseModel):
    """The mod database's answer for one `added` or `version` entry."""

    status: ModdbStatus
    name: str | None = None
    """The mod database entry's name."""
    asset_id: int | None = None
    """The entry's asset ID (its page is `/show/mod/<asset_id>`)."""
    mod_id: str | None = None
    """The mod ID as the mod database spells it, which an install uses."""
    compatibility: Compatibility | None = None
    """The pack's release's compatibility with the installed game version, when
    `available`."""
    substitute: ModpackSubstitute | None = None
    """When `unavailable`: the newest release with a file compatible with the installed
    game version (compatible first, then not verified); null when there is none."""
    message: str | None = None
    """Why, for `unavailable` without a substitute, `not-on-moddb` and `lookup-failed`."""


class ModpackPreviewMod(BaseModel):
    """One mod of the pack, or one installed mod the pack does not list."""

    modid: str
    """The mod ID as the pack spells it; as the world spells it for `removed`."""
    name: str
    """The mod database's name, else the installed modinfo.json's, else the pack's, else
    the mod ID."""
    change: ModpackModChange
    pack_version: str | None
    """The version the pack lists; null for `removed`."""
    installed: ModCopySide | None
    """The world's copy; null for `added`."""
    direction: VersionDirection | None = None
    """For `version`: whether the pack's version is newer or older than the installed
    one (the mod database's release order when it lists both, else the version numbers);
    null when they cannot be ordered."""
    moddb: ModpackModdbLookup | None = None
    """The mod database lookup, for `added` and `version` only."""
    choosable: bool
    """Whether the import can make this change."""
    chosen: bool
    """Whether it starts chosen (ADR-3 decision 3): `added`, `version` and `enabled`
    when choosable; never `removed` or `same`."""
    blocked_reason: str | None = None
    """Why a change the import would otherwise make cannot be chosen."""


class ModpackDuplicateMod(BaseModel):
    """A later entry of a mod ID the pack lists more than once (ignoring case); only the
    first entry is previewed and imported."""

    index: int
    """Its position in the pack's `mods`."""
    modid: str
    version: str


class ModpackGameVersion(BaseModel):
    """The pack's `gameVersion` against the installed base game version (ADR-3 d. 8)."""

    pack: str
    installed: str | None
    """The installed base game version; null when no server is installed."""
    comparison: GameVersionComparison


class ModpackDiskFile(BaseModel):
    """The file at a settings key's path in the active world's `ModConfig`."""

    sha256: str
    """The digest of the file's bytes."""
    size: int
    """Its size in bytes."""
    text: str | None
    """Its text, for the diff (Story 34.6), when given; see `text_omitted`."""
    text_omitted: DiskTextOmitted | None = None


class ModpackPreviewSetting(BaseModel):
    """One settings file of the pack. Settings start unchosen (ADR-3 decision 3)."""

    key: str
    """The path under `ModConfig`, `/`-separated, as the pack has it."""
    status: SettingStatus
    sha256: str
    """The pack's digest."""
    digest_matches: bool
    """Whether the pack's digest is that of its text's UTF-8 bytes. The import refuses
    a file whose digest does not match (`MODPACK_SETTING_MISMATCH`), so such a file
    cannot be chosen."""
    size: int
    """The pack's text's size in UTF-8 bytes."""
    disk: ModpackDiskFile | None
    """The file on disk; null for `new`, `blocked` and against an empty world."""
    choosable: bool
    chosen: bool = False
    blocked_reason: str | None = None
    """Why it cannot be chosen: a `blocked` path, or a digest that does not match."""


class ModpackPreviewPack(BaseModel):
    """The pack itself, as read."""

    name: str
    game_version: str
    mod_count: int
    server_count: int
    setting_count: int


class ModpackPreview(BaseModel):
    """The answer of `POST /mods/modpack/preview`."""

    against: PreviewTarget
    world: str | None
    """The active world's id; null `against=empty`."""
    pack: ModpackPreviewPack
    game_version: ModpackGameVersion
    mods: list[ModpackPreviewMod]
    """Every pack mod and every `removed` mod, sorted by mod ID ignoring case: the order
    an import runs in (ADR-3 decision 5)."""
    duplicate_mods: list[ModpackDuplicateMod]
    settings: list[ModpackPreviewSetting]
    """Sorted by key."""
    servers: list[ModpackServer]
    """The pack's bookmarks, shown only: a server has no use for them."""
    dropped: ModpackReadReport
    """What the reader dropped, as RiftLauncher would (ADR-1 decision 2)."""
    fingerprint: str
    """What the import sends back; 409 `MODS_CHANGED` once it is no longer current
    (ADR-3 decision 4)."""
