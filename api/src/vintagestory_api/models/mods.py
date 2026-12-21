"""Pydantic models for mod management.

These models support the mod service layer:
- ModMetadata: Extracted from modinfo.json inside mod zip files
- ModState: State index entry tracking installed mod status
- ModInfo: Combined local + remote mod information for API responses
- CompatibilityInfo: Compatibility status with game version
- ModScreenshot: One screenshot of a mod on the mod lookup response
- ReleaseCompatibility: Compatibility status of one listed release
- ModLookupResponse: Response from mod lookup endpoint
"""

from datetime import datetime
from typing import Literal, cast

from pydantic import BaseModel, field_validator, model_validator

ModSource = Literal["moddb", "folder", "upload", "url"]
"""Where an installed mod's file came from (Epic 28 ADR-1).

- moddb: installed from the mod database
- folder: found in the mods folder by the start-up sync or a rescan
- upload: uploaded through the API (Story 28.2)
- url: downloaded from a link through the API (Story 28.3)
"""

MANUAL_SOURCES: frozenset[str] = frozenset({"upload", "url"})
"""Sources the mod database is never asked about (Epic 28 ADR-2)."""

_MODINFO_SIDES: dict[str, str] = {
    "universal": "Both",
    "both": "Both",
    "client": "Client",
    "server": "Server",
}


class ModMetadata(BaseModel):
    """Metadata extracted from modinfo.json inside a mod zip file.

    This represents the static information about a mod that doesn't change
    unless the mod itself is updated.
    """

    modid: str
    """Unique identifier for the mod (usually matches slug)."""

    name: str
    """Display name of the mod."""

    version: str
    """Mod version string."""

    authors: list[str] = []
    """List of mod authors."""

    description: str | None = None
    """Optional description of the mod."""

    side: Literal["Both", "Client", "Server"] | None = None
    """Mod side: 'Both', 'Client', or 'Server'. None if not specified or not recognized."""

    dependencies: dict[str, str] = {}
    """The mods it declares it needs: mod ID to the version asked for, as written (`""`
    or `"*"` for any version). Story 34.3 reports the ones a modpack import leaves
    missing; nothing resolves them (Epic 34 ADR-3 decision 9)."""

    @field_validator("dependencies", mode="before")
    @classmethod
    def _read_dependencies(cls, value: object) -> dict[str, str]:
        """Read modinfo.json's `dependencies` as VintageStory writes it, an object of mod
        ID to version. Anything else declares nothing, an entry with an empty mod ID is
        dropped, and a version that is not a string asks for any version (`""`), so one
        odd entry never discards the whole modinfo."""
        if not isinstance(value, dict):
            return {}
        found: dict[str, str] = {}
        for modid, version in cast(dict[object, object], value).items():
            if isinstance(modid, str) and modid.strip():
                found[modid.strip()] = version.strip() if isinstance(version, str) else ""
        return found

    @field_validator("side", mode="before")
    @classmethod
    def _normalize_side(cls, value: object) -> str | None:
        """Accept modinfo.json side values as VintageStory does (case-insensitive).

        VintageStory names both sides "Universal"; the mod database says "Both". An
        unrecognized value becomes None rather than discarding the whole modinfo.
        """
        if not isinstance(value, str):
            return None
        return _MODINFO_SIDES.get(value.strip().lower())


class ModState(BaseModel):
    """State index entry for an installed mod.

    Maps a mod filename to its slug/version for fast lookup without
    re-extracting from the zip file. Stored in the state index file.
    """

    filename: str
    """Original filename of the mod zip (key for download cache)."""

    slug: str
    """modid from modinfo.json (key for metadata cache)."""

    version: str
    """Version string from modinfo.json."""

    enabled: bool = True
    """Whether the mod is enabled (False = .disabled suffix)."""

    installed_at: datetime
    """When the mod was first installed."""

    asset_id: int = 0
    """Unique asset ID from ModDB for constructing reliable external URLs.

    Defaults to 0 for backwards compatibility with existing state files.
    """

    source: ModSource = "folder"
    """Where the file came from (Epic 28 ADR-1). An entry without one (saved before
    Epic 28, or built without it) reads as `moddb` when it has an asset ID, otherwise
    `folder`; `_default_source` sets it before this default could apply."""

    source_url: str | None = None
    """For source `url`: the link without its query string, fragment or user info."""

    @model_validator(mode="before")
    @classmethod
    def _default_source(cls, data: object) -> object:
        """Give an entry saved before Epic 28 its source from its asset ID (ADR-1 decision 3)."""
        if not isinstance(data, dict):
            return data
        entry = cast(dict[str, object], data)
        if entry.get("source") is not None:
            return entry
        asset_id = entry.get("asset_id", 0)
        has_asset = isinstance(asset_id, int) and not isinstance(asset_id, bool) and asset_id > 0
        return {**entry, "source": "moddb" if has_asset else "folder"}


class ModInfo(BaseModel):
    """Combined local and remote mod information for API responses.

    This model is used when returning mod details to the frontend,
    combining state information with extracted metadata.
    """

    filename: str
    """Mod zip filename."""

    slug: str
    """Unique mod identifier (modid)."""

    version: str
    """Installed version."""

    enabled: bool
    """Whether the mod is currently enabled."""

    installed_at: datetime
    """Installation timestamp."""

    asset_id: int = 0
    """Unique asset ID from ModDB for constructing reliable external URLs.

    Defaults to 0 for backwards compatibility.
    """

    name: str
    """Display name of the mod."""

    authors: list[str] = []
    """List of mod authors."""

    description: str | None = None
    """Optional description."""

    side: Literal["Both", "Client", "Server"] | None = None
    """Mod side: 'Both', 'Client', or 'Server'. None if unknown."""

    source: ModSource = "folder"
    """Where the file came from (Epic 28 ADR-1)."""

    source_url: str | None = None
    """For source `url`: the link the file was downloaded from, without its query string."""


class CompatibilityInfo(BaseModel):
    """Compatibility status information for a mod version.

    Contains the result of checking a mod release against the
    current game version installed on the server.
    """

    status: Literal["compatible", "not_verified", "incompatible"]
    """Compatibility status:
    - compatible: Exact version match in release tags
    - not_verified: Same major.minor version, or version unknown
    - incompatible: No matching version found
    """

    game_version: str
    """Current server game version checked against."""

    mod_version: str
    """Mod version being evaluated."""

    message: str | None = None
    """Warning message if not compatible. None for compatible status."""

    latest_supported_game_version: str | None = None
    """Most recent game version the evaluated mod ID's releases are tagged for
    (Epic 16 ADR-2), or None when none of its tags parse as a version."""


class ReleaseCompatibility(BaseModel):
    """Compatibility of one listed release with the installed game version."""

    status: Literal["compatible", "not_verified", "incompatible"]
    """Compatibility status, as in `CompatibilityInfo.status`."""

    message: str | None = None
    """Warning message if not compatible. None for compatible status."""


class ModRelease(BaseModel):
    """Single release/version of a mod.

    Contains information about a specific mod release including
    version, download info, and compatible game versions.
    """

    version: str
    """Semantic version string (e.g., '1.8.3')."""

    filename: str
    """Original filename of the release zip."""

    file_id: int | None
    """Unique file identifier for download endpoint; None when the release has no
    downloadable file (Story 17.1)."""

    downloads: int
    """Download count for this specific release."""

    game_versions: list[str]
    """List of compatible game versions (e.g., ['1.21.0', '1.21.1'])."""

    compatibility: ReleaseCompatibility
    """This release's own compatibility with the installed game version, the same verdict
    the lookup gives when asked for this release's version."""

    created: str
    """ISO timestamp when this release was created."""

    changelog: str | None = None
    """HTML-formatted changelog for this release."""

    modidstr: str = ""
    """Mod ID inside this release; one database entry can ship several mod IDs."""


class ModScreenshot(BaseModel):
    """One screenshot of a mod database entry (Story 18.1, Epic 18 ADR-1)."""

    image_url: str
    """Full-size image on the mod database CDN."""

    thumbnail_url: str
    """The 55x60 thumbnail, or the image URL when the mod database gave no usable thumbnail."""

    filename: str
    """The uploaded file name; may be ``""``."""


class ModLookupResponse(BaseModel):
    """Response from mod lookup endpoint.

    Contains mod details from the VintageStory mod database
    along with compatibility status for the current server version.
    """

    slug: str
    """Mod identifier from modidstrs[0] - used for API lookups (/api/mod/{slug}).

    VSS-brs: This is always from modidstrs, NOT urlalias, for consistency with
    ModBrowseItem. The VintageStory API only accepts modidstrs for lookups.
    """

    urlalias: str | None = None
    """URL alias for website links (e.g., mods.vintagestory.at/{urlalias}).

    May differ from slug. Use this for constructing website URLs, use slug for API calls.
    """

    asset_id: int = 0
    """Unique asset ID for constructing reliable moddb URLs (/show/mod/{asset_id}).

    Defaults to 0 for backwards compatibility with API clients.
    """

    name: str
    """Display name of the mod."""

    author: str
    """Mod author name."""

    description: str | None = None
    """HTML-formatted full description text."""

    latest_version: str | None
    """The version an install without a named version picks for `install_mod_id`.

    The newest stable release of that mod ID that has a downloadable file (Epic 17
    ADR-2); None when none of its releases has a file.
    """

    install_mod_id: str
    """The mod ID an install of the looked-up slug installs (Epic 17 ADR-2).

    The looked-up slug when a release carries it as its mod ID, otherwise the mod ID
    of the entry's newest release. May differ from `slug`.
    """

    downloads: int
    """Total download count."""

    follows: int = 0
    """Number of users following the mod."""

    side: Literal["Both", "Client", "Server", "Universal"]
    """Mod side: 'Both', 'Client', 'Server', or 'Universal'."""

    compatibility: CompatibilityInfo
    """Compatibility status with current game version, for one release: `mod_version`.
    Not always the one an install picks; each of `releases` has its own."""

    logo_url: str | None = None
    """URL of the mod's logo on the mod database CDN (`https`, `MOD_MEDIA_HOSTS`), or null
    when the entry has none or its URL is not allowed (Epic 19 ADR-12)."""

    releases: list[ModRelease] = []
    """All available releases, newest first."""

    tags: list[str] = []
    """Category tags for the mod."""

    homepage_url: str | None = None
    """The author's homepage URL when it is a well-formed `https` URL of at most 2,048
    characters, otherwise null (an empty value is null; Epic 19 ADR-12)."""

    source_url: str | None = None
    """The author's source code URL when it is a well-formed `https` URL of at most 2,048
    characters, otherwise null (an empty value is null; Epic 19 ADR-12)."""

    created: str | None = None
    """ISO timestamp when the mod was first created."""

    last_released: str | None = None
    """ISO timestamp of the most recent release."""

    screenshots: list[ModScreenshot] = []
    """The entry's screenshots in mod database order; only `https` URLs on the mod
    database CDN (Epic 18 ADR-1)."""

    trailer_url: str | None = None
    """`https://www.youtube-nocookie.com/embed/<id>` when the entry's trailer field names a
    YouTube video, else None (Epic 18 ADR-2)."""


class EnableResult(BaseModel):
    """Result of enabling a mod."""

    slug: str
    """The mod slug that was enabled."""

    enabled: bool
    """Whether the mod is now enabled (always True for successful enable)."""

    pending_restart: bool
    """Whether a server restart is required for changes to take effect."""


class DisableResult(BaseModel):
    """Result of disabling a mod."""

    slug: str
    """The mod slug that was disabled."""

    enabled: bool
    """Whether the mod is now enabled (always False for successful disable)."""

    pending_restart: bool
    """Whether a server restart is required for changes to take effect."""


class RemoveResult(BaseModel):
    """Result of removing a mod."""

    slug: str
    """The mod slug that was removed."""

    pending_restart: bool
    """Whether a server restart is required for changes to take effect."""


class UnusedFileInfo(BaseModel):
    """A file in the mods directory the manager does not use (Story 24.5, Epic 24 ADR-3)."""

    name: str
    """The file's name in the mods directory."""

    size_bytes: int
    modified_at: datetime

    reason: Literal["leftover", "unreadable", "duplicate_mod_id"]
    """`leftover`: a .tmp or .bak name; `unreadable`: an archive without a readable
    modinfo.json; `duplicate_mod_id`: an archive of a mod installed under another file."""

    installed_as: str | None = None
    """For `duplicate_mod_id`: the file the same mod ID is installed as."""


class UnusedFileDeleteResult(BaseModel):
    """Result of deleting an unused file (Story 24.5)."""

    name: str
    pending_restart: bool
    """Whether a server restart is required (a skipped archive deleted while it runs)."""


class RescanResult(BaseModel):
    """Result of rescanning the mods directory (Story 24.5, Epic 24 ADR-4)."""

    added: int
    removed: int
    skipped: int
    pending_restart: bool
    """Whether a server restart is required (entries changed while it runs)."""


ModCopyChangeKind = Literal["added", "removed", "version", "enabled"]
"""How a mod differs between another world and the active world (Epic 32 ADR-4 decision 2).

- added: only in the other world
- removed: only in the active world
- version: in both, another version
- enabled: in both, same version, other enabled state
"""


class ModCopySide(BaseModel):
    """One world's copy of a mod in a comparison (Story 32.4)."""

    filename: str
    version: str
    enabled: bool
    source: ModSource
    source_url: str | None = None
    asset_id: int = 0


class ModDifference(BaseModel):
    """One mod that differs between another world and the active world (Story 32.4)."""

    slug: str
    """The mod ID, as the other world spells it (the active world's for `removed`)."""

    name: str
    """The mod's name from its cached modinfo.json; the mod ID when none is cached."""

    change: ModCopyChangeKind

    from_mod: ModCopySide | None
    """The other world's copy; None for `removed`."""

    active_mod: ModCopySide | None
    """The active world's copy; None for `added`."""


class ModCopyChange(BaseModel):
    """A change a mod list copy made (Story 32.4)."""

    slug: str
    change: ModCopyChangeKind


class ModCopyFailure(BaseModel):
    """The change a mod list copy stopped at (Epic 32 ADR-4 decision 5)."""

    slug: str | None
    """The mod the failed change was for; None when copying the mod settings failed."""
    change: ModCopyChangeKind | None
    code: str
    """An `ErrorCode`, as the same failure of a single mod operation answers."""
    message: str


class ModCopyResult(BaseModel):
    """What a mod list copy did (Story 32.4, Epic 32 ADR-4 decisions 3 and 5)."""

    copied: list[ModCopyChange]
    """The changes made, in order."""

    failed: ModCopyFailure | None
    """The change that failed, after which nothing more was done; None when all succeeded."""

    mod_config_files: int
    """How many `ModConfig/` files were copied (0 unless asked, and only when every mod
    change succeeded)."""

    pending_restart: bool
    """Whether a server restart is required (something changed while the game runs)."""


class ModBrowseItem(BaseModel):
    """Single mod item in the browse list.

    Represents a mod from the VintageStory mod database, containing
    summary information suitable for displaying in a browse/search view.
    """

    slug: str
    """Mod identifier from modidstrs[0] - used for API lookups (/api/mod/{slug}).

    VSS-brs: This is always from modidstrs, NOT urlalias, because the VintageStory
    API only accepts modidstrs for lookups. Some mods have different urlalias values.
    """

    mod_ids: list[str] = []
    """Every mod ID of the mod database entry (the listing's modidstrs), in listing order.

    Each appears once; `slug` is the first when the entry has mod IDs (an entry with
    none has `[]`, and `slug` falls back to its numeric ID). The web uses it to
    recognize an installed mod by any of its mod IDs (Story 17.4).
    """

    urlalias: str | None = None
    """URL alias for website links (e.g., mods.vintagestory.at/{urlalias}).

    May differ from slug. Use this for constructing website URLs, use slug for API calls.
    """

    asset_id: int = 0
    """Unique asset ID for constructing reliable moddb URLs (/show/mod/{asset_id}).

    Defaults to 0 for backwards compatibility with API clients.
    """

    name: str
    """Display name of the mod."""

    author: str
    """Primary author of the mod."""

    summary: str | None = None
    """Brief description of the mod."""

    downloads: int
    """Total download count."""

    follows: int
    """Number of users following the mod."""

    trending_points: int
    """Trending score for the mod."""

    side: Literal["client", "server", "both"]
    """Which side the mod runs on: 'client', 'server', or 'both'."""

    mod_type: Literal["mod", "externaltool", "other"]
    """Type of the mod: 'mod', 'externaltool', or 'other'."""

    logo_url: str | None = None
    """URL of the mod's logo on the mod database CDN (`https`, `MOD_MEDIA_HOSTS`), or null
    when the entry has none or its URL is not allowed (Epic 19 ADR-12)."""

    tags: list[str] = []
    """List of category tags for the mod."""

    last_released: str | None = None
    """ISO timestamp of the last release, or None if not available."""

    has_release_for_game_version: bool | None = None
    """Whether at least one release of this entry is tagged for exactly the installed game
    version (the response's `game_version`); per entry, not per mod ID (Story 18.3).

    Not the detail page's compatibility verdict, which judges the one release an install
    would pick, so the two can differ. None when not known: no server installed, the
    version has no tag in the mod database, the mod database failed with no earlier copy,
    or the item has no numeric mod ID.
    """


class PaginationMeta(BaseModel):
    """Pagination metadata for paginated API responses.

    Provides information about the current page and total results
    to support client-side pagination controls.
    """

    page: int
    """Current page number (1-indexed)."""

    page_size: int
    """Number of items per page."""

    total_items: int
    """Total number of items across all pages."""

    total_pages: int
    """Total number of pages available."""

    has_next: bool
    """Whether there is a next page."""

    has_prev: bool
    """Whether there is a previous page."""


class ModBrowseResponse(BaseModel):
    """Response model for the mod browse endpoint.

    Contains a paginated list of mods from the VintageStory mod database
    along with pagination metadata.
    """

    mods: list[ModBrowseItem]
    """List of mods for the current page."""

    pagination: PaginationMeta
    """Pagination metadata."""

    game_version: str | None = None
    """The installed game version the items' `has_release_for_game_version` flags refer to,
    without a "v" prefix (Story 18.3); a release tagged for it, not a compatibility verdict.

    None exactly when the flags are None: no server installed, the version has no tag in the
    mod database, or the mod database failed with no earlier copy.
    """
