"""Mod update detection (Epic 14, Story 14.1).

Rules are defined in _bmad-output/planning-artifacts/architecture/epic-14-mod-updates.md,
ADR-1. "Newer" means earlier in the mod database's release list (newest first); version
strings are only compared for the base-version check on mods already on a pre-release.
"""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Literal, Protocol

import httpx
import structlog
from pydantic import ValidationError

from vintagestory_api.config import Settings
from vintagestory_api.models.mod_updates import (
    ModUpdatesFile,
    ModUpdateStatusItem,
    StoredModRecord,
    StoredRelease,
    UnknownReason,
    UpdateState,
)
from vintagestory_api.models.moddb import ModDict, ReleaseDict
from vintagestory_api.models.mods import MANUAL_SOURCES, ModInfo
from vintagestory_api.services.mod_api import (
    CompatibilityStatus,
    ExternalApiError,
    ModApiClient,
    ModApiError,
    check_compatibility,
)
from vintagestory_api.services.mod_link import LinkDownloadError, ModUrlInvalidError
from vintagestory_api.services.mod_release_selection import is_prerelease
from vintagestory_api.services.mod_releases import (
    ReleaseLookup,
    is_newer,
    match_asset,
    parse_release_link,
    release_lookup,
    tag_version,
)
from vintagestory_api.services.mod_update_alerts import send_update_alert
from vintagestory_api.services.safe_fetch import AddressBlockedError, parse_private_hosts
from vintagestory_api.services.worlds import active_world

if TYPE_CHECKING:
    from vintagestory_api.services.mods import VersionChangeResult

logger = structlog.get_logger()

STORE_FILENAME = "mod-updates.json"


def parse_base_version(version: str) -> tuple[int, ...] | None:
    """Parse the base version: the part before any `-`, as dot-separated integers.

    Returns None if the base is empty or any part is not a plain number.
    """
    base = version.split("-", 1)[0]
    parts = base.split(".")
    if not base or not all(part.isascii() and part.isdigit() for part in parts):
        return None
    return tuple(int(part) for part in parts)


def _base_at_least(version: str, minimum: tuple[int, ...]) -> bool:
    base = parse_base_version(version)
    if base is None:
        return False
    width = max(len(base), len(minimum))
    return base + (0,) * (width - len(base)) >= minimum + (0,) * (width - len(minimum))


@dataclass(frozen=True)
class UpdateEvaluation:
    """Result of evaluating one installed mod against its mod database releases."""

    status: UpdateState
    offered: StoredRelease | None = None
    offered_compatibility: CompatibilityStatus | None = None
    reason: UnknownReason | None = None


def evaluate_update(
    modid: str,
    installed_version: str,
    releases: list[StoredRelease],
    game_version: str,
) -> UpdateEvaluation:
    """Decide the update status of an installed mod.

    Args:
        modid: The installed mod's modid.
        installed_version: The installed mod's version.
        releases: The mod database entry's releases, newest first.
        game_version: The installed game version, or "" if no server is installed.

    If a modid lists the same version more than once, the first (newest) occurrence is
    treated as the installed release.
    """
    own = [r for r in releases if r.modidstr == modid]
    installed_index = next(
        (i for i, r in enumerate(own) if r.modversion == installed_version), None
    )
    if installed_index is None:
        return UpdateEvaluation("unknown", reason="installed_release_not_listed")

    newer = own[:installed_index]
    if is_prerelease(installed_version):
        installed_base = parse_base_version(installed_version)
        if installed_base is None:
            return UpdateEvaluation("unknown", reason="version_unparsable")
        eligible = [r for r in newer if _base_at_least(r.modversion, installed_base)]
    else:
        eligible = [r for r in newer if not is_prerelease(r.modversion)]

    if not eligible:
        return UpdateEvaluation("up_to_date")

    classified = [(r, check_compatibility({"tags": r.tags}, game_version)) for r in eligible]
    preference: tuple[CompatibilityStatus, ...] = ("compatible", "not_verified")
    for wanted in preference:
        for candidate, compatibility in classified:
            if compatibility == wanted:
                return UpdateEvaluation(
                    "update_available", offered=candidate, offered_compatibility=wanted
                )
    return UpdateEvaluation("blocked")


class ModUpdateStore:
    """Persistent mod database data for update detection (ADR-4).

    Stores release data rather than final statuses, so status is computed at read
    time against the current installed mods and game version.
    """

    def __init__(self, state_dir: Path) -> None:
        self._path = state_dir / STORE_FILENAME
        self._data = self._load()

    @property
    def path(self) -> Path:
        return self._path

    @property
    def last_full_check(self) -> datetime | None:
        return self._data.last_full_check

    @last_full_check.setter
    def last_full_check(self, value: datetime | None) -> None:
        self._data.last_full_check = value

    def get(self, modid: str) -> StoredModRecord | None:
        return self._data.mods.get(modid)

    def set(self, modid: str, record: StoredModRecord) -> None:
        self._data.mods[modid] = record

    def lookup_error(self, modid: str) -> str | None:
        """The last lookup failure for a mod that has no stored record."""
        return self._data.lookup_errors.get(modid)

    def set_lookup_error(self, modid: str, error: str) -> None:
        self._data.lookup_errors[modid] = error

    def clear_lookup_error(self, modid: str) -> None:
        self._data.lookup_errors.pop(modid, None)

    def notified_version(self, modid: str) -> str | None:
        """Offered version a webhook alert was last delivered for (Story 14.6)."""
        return self._data.notified.get(modid)

    def mark_notified(self, modid: str, version: str) -> None:
        self._data.notified[modid] = version

    def forget(self, modid: str) -> None:
        """Drop one mod's record, lookup error and alert record."""
        for mods in (self._data.mods, self._data.lookup_errors, self._data.notified):
            mods.pop(modid, None)

    def prune(self, keep: set[str]) -> None:
        """Drop records, lookup errors and alert records for modids not in `keep`."""
        for mods in (self._data.mods, self._data.lookup_errors, self._data.notified):
            for modid in [m for m in mods if m not in keep]:
                del mods[modid]

    def save(self) -> None:
        """Write the store atomically: temp file, then rename."""
        self._path.parent.mkdir(parents=True, exist_ok=True)
        temp = self._path.with_suffix(".tmp")
        temp.write_text(self._data.model_dump_json(indent=2))
        temp.rename(self._path)

    def _load(self) -> ModUpdatesFile:
        if not self._path.exists():
            return ModUpdatesFile()
        try:
            return ModUpdatesFile.model_validate_json(self._path.read_text())
        except (OSError, ValidationError) as e:
            logger.warning("mod_update_store_unreadable", path=str(self._path), error=str(e))
            return ModUpdatesFile()


def _status_item(
    mod: ModInfo,
    status: UpdateState,
    *,
    record: StoredModRecord | None = None,
    reason: UnknownReason | None = None,
    offered: StoredRelease | None = None,
    compatibility: CompatibilityStatus | None = None,
    error: str | None = None,
) -> ModUpdateStatusItem:
    return ModUpdateStatusItem(
        slug=mod.slug,
        name=mod.name,
        installed_version=mod.version,
        status=status,
        reason=reason,
        offered_version=offered.modversion if offered else None,
        offered_compatibility=compatibility,
        offered_prerelease=is_prerelease(offered.modversion) if offered else None,
        checked_at=record.checked_at if record else None,
        error=record.error if record else error,
    )


def is_release_mod(mod: ModInfo) -> bool:
    """A mod installed from a GitHub or Forgejo release asset link (Story 28.5)."""
    return mod.source == "url" and parse_release_link(mod.source_url) is not None


def _release_status(mod: ModInfo, store: ModUpdateStore) -> ModUpdateStatusItem:
    """A release mod's status from its last release lookup (ADR-7 decisions 3 and 4)."""
    record = store.get(mod.slug)
    if record is None:
        return _status_item(
            mod, "unknown", reason="not_checked", error=store.lookup_error(mod.slug)
        )
    if not record.releases:
        return _status_item(mod, "unknown", record=record, reason="release_asset_not_matched")
    offered = record.releases[0]
    newer = is_newer(offered.modversion, mod.version)
    if newer is None:
        return _status_item(mod, "unknown", record=record, reason="version_unparsable")
    if not newer:
        return _status_item(mod, "up_to_date", record=record)
    return _status_item(
        mod, "update_available", record=record, offered=offered, compatibility="not_verified"
    )


def build_status_items(
    mods: list[ModInfo], store: ModUpdateStore, game_version: str
) -> list[ModUpdateStatusItem]:
    """Compute update status for each installed mod from stored mod database data."""
    items: list[ModUpdateStatusItem] = []
    for mod in mods:
        if mod.source in MANUAL_SOURCES:
            if is_release_mod(mod):
                items.append(_release_status(mod, store))
                continue
            # Never looked up in the mod database (Epic 28 ADR-2); a record left from
            # before the mod was replaced by an upload or a link does not apply to it
            items.append(_status_item(mod, "unknown", reason="manual_install"))
            continue
        record = store.get(mod.slug)
        if record is None:
            error = store.lookup_error(mod.slug)
            items.append(_status_item(mod, "unknown", reason="not_checked", error=error))
        elif not record.found:
            items.append(_status_item(mod, "unknown", record=record, reason="not_in_database"))
        else:
            result = evaluate_update(mod.slug, mod.version, record.releases, game_version)
            items.append(
                _status_item(
                    mod,
                    result.status,
                    record=record,
                    reason=result.reason,
                    offered=result.offered,
                    compatibility=result.offered_compatibility,
                )
            )
    return items


class InstalledModSource(Protocol):
    """What the update service needs from ModService."""

    @property
    def api_client(self) -> ModApiClient: ...

    def list_mods(self) -> list[ModInfo]: ...

    def fill_asset_id(self, slug: str, asset_id: int) -> bool:
        """Store the mod's asset ID if it has none (Epic 24 ADR-1); True if written."""
        ...


class ModUpdateCheckInProgressError(Exception):
    """Raised when a check is requested while another is running."""


class ModUpdateAllInProgressError(Exception):
    """Raised when update all is requested while another run is in progress."""


UpdateAllOutcome = Literal["updated", "skipped", "failed"]

ChangeVersion = Callable[[str, str], Awaitable["VersionChangeResult"]]
"""Changes an installed mod to a version without confirmation (ModService.change_version).

The Update All route binds `record_releases` to it, so each completed change stores that
mod's update record from its own lookup (Story 18.2).
"""


@dataclass(frozen=True)
class UpdateAllItem:
    """Outcome of update all for one mod (Story 14.4)."""

    slug: str
    name: str
    from_version: str
    to_version: str
    outcome: UpdateAllOutcome
    reasons: list[str] = field(default_factory=lambda: list[str]())
    """Why a mod was skipped: confirmation reasons such as "not_verified"."""
    error: str | None = None


@dataclass(frozen=True)
class UpdateAllSummary:
    """Outcome of one update all run."""

    results: list[UpdateAllItem]
    updated: int
    skipped: int
    failed: int
    pending_restart: bool


@dataclass(frozen=True)
class CheckSummary:
    """Outcome of one update check."""

    checked: int
    failed: int
    failed_slugs: list[str] = field(default_factory=lambda: list[str]())


def _update_all_item(
    item: ModUpdateStatusItem,
    offered: str,
    outcome: UpdateAllOutcome,
    reasons: list[str] | None = None,
    error: str | None = None,
) -> UpdateAllItem:
    return UpdateAllItem(
        slug=item.slug,
        name=item.name,
        from_version=item.installed_version,
        to_version=offered,
        outcome=outcome,
        reasons=reasons or [],
        error=error,
    )


class ModUpdateService:
    """Checks the mod database for updates and reports update status (Story 14.1)."""

    def __init__(
        self,
        store: ModUpdateStore,
        mod_source: InstalledModSource,
        game_version_provider: Callable[[], str | None],
        webhook_url_provider: Callable[[], str | None] | None = None,
        release_lookup: ReleaseLookup | None = None,
    ) -> None:
        self._store = store
        # Story 28.5: how the check asks a GitHub or Forgejo repo for its latest release
        # (built from the process settings on first use when not given)
        self._release_lookup: ReleaseLookup | None = release_lookup
        self._mod_source = mod_source
        self._game_version_provider = game_version_provider
        self._webhook_url_provider = webhook_url_provider
        self._check_lock = asyncio.Lock()
        self._apply_lock = asyncio.Lock()

    @property
    def is_running(self) -> bool:
        """Whether an update check or update all is running (Epic 24 ADR-4)."""
        return self._check_lock.locked() or self._apply_lock.locked()

    @property
    def store(self) -> ModUpdateStore:
        return self._store

    def game_version(self) -> str:
        """The installed game version, or "" if no server is installed."""
        return self._game_version_provider() or ""

    def get_status(self) -> list[ModUpdateStatusItem]:
        """Update status for every installed mod, computed from stored data."""
        return build_status_items(self._mod_source.list_mods(), self._store, self.game_version())

    def record_install(self, modid: str, releases: list[ReleaseDict]) -> None:
        """Store a newly installed mod's releases from the install's lookup (Story 17.4).

        The install has just fetched the whole mod database entry, so the Installed list
        can show the new mod's status without waiting for the next check, and without a
        second request. Never raises: a failure is logged and leaves the mod `not_checked`
        (or, if only the save failed, the record lives in memory until restart, as in `check`).
        """
        try:
            self._store_record(modid, [StoredRelease.from_api(r) for r in releases])
        except (OSError, ValueError, TypeError) as e:
            logger.warning("mod_update_record_after_install_failed", slug=modid, error=str(e))

    def forget(self, modid: str) -> None:
        """Drop a replaced mod's update data (Epic 28 ADR-4 decision 4). Never raises."""
        self._store.forget(modid)
        try:
            self._store.save()
        except (OSError, ValueError) as e:
            logger.error("mod_update_store_save_failed", path=str(self._store.path), error=str(e))

    def record_releases(self, modid: str, releases: list[StoredRelease]) -> None:
        """Store a mod's releases from a completed version change's lookup (Story 18.2).

        The change has just fetched the whole mod database entry, so the Installed list
        shows the mod's status for its new version without waiting for the next check
        (Epic 18 ADR-5). Never raises: a failure is logged and the mod keeps its previous
        record until the next check (or, if only the save failed, the record lives in
        memory until restart).
        """
        try:
            self._store_record(modid, releases)
        except (OSError, ValueError, TypeError) as e:
            logger.warning(
                "mod_update_record_after_version_change_failed", slug=modid, error=str(e)
            )

    def _store_record(self, modid: str, releases: list[StoredRelease]) -> None:
        """Store a found record with `releases`, clear the lookup error and save. May raise."""
        record = StoredModRecord(checked_at=datetime.now(UTC), found=True, releases=releases)
        self._store.set(modid, record)
        self._store.clear_lookup_error(modid)
        self._store.save()

    async def apply_all(self, change_version: ChangeVersion) -> UpdateAllSummary:
        """Update every mod whose offered update is compatible, one at a time (Story 14.4).

        Offers that are not compatible are skipped with their compatibility as the reason.
        Each change runs without confirmation, so an offer that a fresh lookup no longer
        finds compatible is skipped with the reasons it reports. A failure is recorded
        and the remaining mods are still processed.

        Raises:
            ModUpdateAllInProgressError: Another run is in progress.
        """
        # services.mods imports this module; import its errors here to avoid a cycle.
        from vintagestory_api.services.mods import (
            ModConfirmationRequiredError,
            ModFileConflictError,
            ModFileMissingError,
            ModNotFoundError,
            ModOperationInProgressError,
            ModValidationError,
            ModVersionChangeFailedError,
        )

        if self._apply_lock.locked():
            raise ModUpdateAllInProgressError()
        async with self._apply_lock:
            results: list[UpdateAllItem] = []
            pending_restart = False
            for item in self.get_status():
                if item.status != "update_available" or item.offered_version is None:
                    continue
                offered = item.offered_version
                if item.offered_compatibility != "compatible":
                    reason = item.offered_compatibility or "not_verified"
                    results.append(_update_all_item(item, offered, "skipped", reasons=[reason]))
                    continue
                try:
                    change = await change_version(item.slug, offered)
                except ModConfirmationRequiredError as e:
                    results.append(_update_all_item(item, offered, "skipped", reasons=e.reasons))
                except (
                    ModApiError,
                    ModNotFoundError,
                    ModValidationError,
                    ModVersionChangeFailedError,
                    ModFileConflictError,
                    ModFileMissingError,
                    ModOperationInProgressError,
                    OSError,
                    # Unexpected data or state errors from one mod must not abort the run
                    # and hide which mods were already changed.
                    ValueError,
                    TypeError,
                ) as e:
                    logger.warning("mod_update_all_item_failed", slug=item.slug, error=str(e))
                    results.append(_update_all_item(item, offered, "failed", error=str(e)))
                else:
                    pending_restart = pending_restart or change.pending_restart
                    results.append(_update_all_item(item, offered, "updated"))

            summary = UpdateAllSummary(
                results=results,
                updated=sum(1 for r in results if r.outcome == "updated"),
                skipped=sum(1 for r in results if r.outcome == "skipped"),
                failed=sum(1 for r in results if r.outcome == "failed"),
                pending_restart=pending_restart,
            )
            logger.info(
                "mod_update_all_complete",
                updated=summary.updated,
                skipped=summary.skipped,
                failed=summary.failed,
            )
            return summary

    async def check(self) -> CheckSummary:
        """Refresh release data for every installed mod from the mod database.

        A failed lookup keeps that mod's previous data and records the error.
        `last_full_check` is only updated when every lookup succeeds. Records for
        mods that are no longer installed when the check ends are removed.

        Raises:
            ModUpdateCheckInProgressError: If a check is already running.
        """
        if self._check_lock.locked():
            raise ModUpdateCheckInProgressError()
        async with self._check_lock:
            # Uploaded and linked mods are never looked up in the mod database: their mod
            # ID may name another mod there (Epic 28 ADR-2)
            # A mod from a GitHub or Forgejo release is asked of its repo (Story 28.5)
            mods = [
                m
                for m in self._mod_source.list_mods()
                if m.source not in MANUAL_SOURCES or is_release_mod(m)
            ]
            logger.info("mod_update_check_started", mod_count=len(mods))
            failed: list[str] = []
            for mod in mods:
                checked = (
                    await self._check_release(mod)
                    if is_release_mod(mod)
                    else await self._check_one(mod.slug)
                )
                if not checked:
                    failed.append(mod.slug)
            # Prune against the installed mods as they are now, not as they were at the
            # start: an install during the lookups has stored its record (Story 17.4)
            self._store.prune({mod.slug for mod in self._mod_source.list_mods()})
            if not failed:
                self._store.last_full_check = datetime.now(UTC)
            try:
                self._store.save()
            except (OSError, ValueError) as e:
                # ValueError: pydantic cannot serialize the data (for example a lone
                # surrogate from upstream). Results stay available in memory until restart.
                logger.error(
                    "mod_update_store_save_failed", path=str(self._store.path), error=str(e)
                )
            logger.info("mod_update_check_complete", checked=len(mods), failed=len(failed))
            await self._send_alerts()
            return CheckSummary(checked=len(mods), failed=len(failed), failed_slugs=failed)

    async def _send_alerts(self) -> None:
        """Alert the configured webhook about updates not alerted yet (Story 14.6, ADR-6).

        One alert per mod and offered version. Versions are recorded only after the
        receiver answers 2xx, so a failed delivery is retried on the next check. Delivery
        failures are logged by `send_update_alert` and never affect the check.
        """
        url = self._webhook_url_provider() if self._webhook_url_provider else None
        if not url:
            return
        new = [
            item
            for item in self.get_status()
            if item.status == "update_available"
            and item.offered_version is not None
            and self._store.notified_version(item.slug) != item.offered_version
        ]
        if not new or not await send_update_alert(url, new):
            return
        for item in new:
            if item.offered_version is not None:
                self._store.mark_notified(item.slug, item.offered_version)
        try:
            self._store.save()
        except (OSError, ValueError) as e:
            logger.error("mod_update_store_save_failed", path=str(self._store.path), error=str(e))

    async def _check_release(self, mod: ModInfo) -> bool:
        """Refresh a release mod from its repo's latest release. False if it failed."""
        link = parse_release_link(mod.source_url)
        if link is None:
            return True
        try:
            if self._release_lookup is None:
                self._release_lookup = default_release_lookup()
            latest = await self._release_lookup(link)
        except (
            LinkDownloadError,
            ModUrlInvalidError,
            AddressBlockedError,
            OSError,
            # One mod must never fail the whole check, as in _check_one (review)
            httpx.HTTPError,
            httpx.InvalidURL,
            ValueError,
            TypeError,
            KeyError,
        ) as e:
            logger.warning("mod_release_lookup_failed", slug=mod.slug, host=link.host, error=str(e))
            previous = self._store.get(mod.slug)
            if previous is not None:
                self._store.set(mod.slug, previous.model_copy(update={"error": str(e)}))
            else:
                self._store.set_lookup_error(mod.slug, str(e))
            return False
        asset = match_asset(link.asset, latest.assets)
        releases = (
            [
                StoredRelease(
                    modversion=tag_version(latest.tag),
                    modidstr=mod.slug,
                    filename=asset.name,
                    download_url=asset.download_url,
                    release_link=link.asset_link(latest.tag, asset.name),
                )
            ]
            if asset is not None
            else []
        )
        self._store.set(
            mod.slug, StoredModRecord(checked_at=datetime.now(UTC), found=True, releases=releases)
        )
        self._store.clear_lookup_error(mod.slug)
        return True

    async def _check_one(self, slug: str) -> bool:
        """Refresh one mod. Returns False if the lookup failed."""
        try:
            # Fresh: a check, manual or scheduled, sees the releases published now (VSS-g4uy)
            data = await self._mod_source.api_client.get_mod(slug, fresh=True)
            record = _record_from_payload(data)
        except (ExternalApiError, ValueError, TypeError, KeyError, AttributeError) as e:
            # ExternalApiError: get_mod() could not get a usable entry (API unavailable, a
            # body that is not JSON or not an object, no `mod` object, an unexpected status).
            # get_mod() normalizes the entry (Epic 17 ADR-1), so no known payload raises the
            # others; they stay as a backstop, because one mod must never fail the whole check.
            logger.warning("mod_update_lookup_failed", slug=slug, error=str(e))
            previous = self._store.get(slug)
            if previous is not None:
                self._store.set(slug, previous.model_copy(update={"error": str(e)}))
            else:
                self._store.set_lookup_error(slug, str(e))
            return False

        self._store.set(slug, record)
        self._store.clear_lookup_error(slug)
        if data is not None:
            # A mod copied in by hand has no asset ID until now (Epic 24 ADR-1). One mod
            # must never fail the whole check, so a failure here is only logged.
            try:
                self._mod_source.fill_asset_id(slug, data["assetid"])
            except Exception as e:
                logger.warning("mod_asset_id_fill_failed", slug=slug, error=str(e))
        return True


def _record_from_payload(data: ModDict | None) -> StoredModRecord:
    """Build a stored record from a get_mod() result (None means not found).

    `data` is normalized by get_mod (Epic 17 ADR-1), so its releases are a list of
    release objects.
    """
    now = datetime.now(UTC)
    if data is None:
        return StoredModRecord(checked_at=now, found=False)
    releases = [StoredRelease.from_api(r) for r in data["releases"]]
    return StoredModRecord(checked_at=now, found=True, releases=releases)


_mod_update_service: ModUpdateService | None = None


def installed_game_version() -> str | None:
    """The installed server version, or None if no server is installed."""
    # Imported here: services/server.py imports the mods module lazily, so a top-level
    # import would risk a cycle.
    from vintagestory_api.services.server import get_server_service

    return get_server_service().get_installed_version()


def _configured_webhook_url() -> str | None:
    """The mod update webhook from API settings, read on each check (Story 14.6)."""
    from vintagestory_api.services.api_settings import ApiSettingsService

    return ApiSettingsService().get_settings().mod_update_webhook_url


def default_release_lookup() -> ReleaseLookup:
    """The release lookup with the process settings (VS_DEBUG, VS_MOD_URL_PRIVATE_HOSTS)."""
    settings = Settings()
    return release_lookup(
        allow_http=settings.debug,
        private_hosts=parse_private_hosts(settings.mod_url_private_hosts),
    )


def drop_mod_update_service() -> None:
    """Forget the mod update service, so the next call builds it for the active world.

    Called by `reset_world_services()` (Epic 31 ADR-2): the service holds the active
    world's mod-updates.json and the mod service it was built on.
    """
    global _mod_update_service
    _mod_update_service = None


def mod_update_running() -> bool:
    """Whether an update check or update all runs; never builds the service to ask.

    A world switch is refused meanwhile (Epic 31 ADR-3 decision 1).
    """
    return _mod_update_service is not None and _mod_update_service.is_running


def get_mod_update_service() -> ModUpdateService:
    """Get or create the mod update service singleton."""
    global _mod_update_service
    if _mod_update_service is None:
        from vintagestory_api.services.mods import get_mod_service

        _mod_update_service = ModUpdateService(
            store=ModUpdateStore(active_world(Settings()).state_dir),
            mod_source=get_mod_service(),
            game_version_provider=installed_game_version,
            webhook_url_provider=_configured_webhook_url,
        )
    return _mod_update_service
