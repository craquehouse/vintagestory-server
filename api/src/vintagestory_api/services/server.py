"""VintageStory server installation and lifecycle service."""

import asyncio
import hashlib
import re
import shutil
import signal
import tarfile
import tempfile
import time
from collections.abc import AsyncGenerator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, ClassVar, Literal

import httpx
import structlog

from vintagestory_api.config import Settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.server import (
    InstallationStage,
    InstallProgress,
    LifecycleAction,
    LifecycleResponse,
    ServerBuild,
    ServerState,
    ServerStatus,
    VersionInfo,
)
from vintagestory_api.services.config_files import changed_top_level_keys
from vintagestory_api.services.config_init_service import ConfigInitService
from vintagestory_api.services.config_parse import ConfigParseError, parse_config_text
from vintagestory_api.services.console import ConsoleBuffer
from vintagestory_api.services.console_replies import ConsoleReplyWatcher
from vintagestory_api.services.entity_spawning import EntitySpawningWatcher
from vintagestory_api.services.install_errors import (
    DownloadServerError,
    InstallRecordsMismatchError,
    ServerNotPutBackError,
    StratumChecksumError,
    install_failure_reason,
)
from vintagestory_api.services.install_recovery import (
    BUILD_RECORD,
    STAGED_BACKUP,
    STAGED_SERVER,
    STAGING_PREFIX,
    InstalledBuild,
    discard_failed_staging,
    discard_leftovers,
    has_required_server_files,
    read_installed_build,
    read_installed_version,
    save_installed_build,
    save_installed_version,
    write_build_marker,
    write_version_marker,
)
from vintagestory_api.services.pending_config_edits import (
    PendingConfigEdit,
    PendingConfigEdits,
    reapply_edits,
)
from vintagestory_api.services.player_access import PlayerAccessService
from vintagestory_api.services.player_history import (
    PLAYER_RECORDS_DIRNAME,
    PlayerHistory,
    PlayerHistoryStore,
)
from vintagestory_api.services.player_lists import PLAYERDATA_DIRNAME
from vintagestory_api.services.players import PlayerTracker
from vintagestory_api.services.server_updates import server_update
from vintagestory_api.services.stratum_install import (
    START_ARGUMENTS as STRATUM_START_ARGUMENTS,
)
from vintagestory_api.services.stratum_install import (
    STRATUM_LAUNCHER,
    STRATUM_PREPARE_TIMEOUT_SECONDS,
    download_asset,
    prepare,
    set_aside_server_roles,
    tidy,
    unpack,
    verify_digest,
)
from vintagestory_api.services.stratum_releases import (
    STRATUM_ALIASES,
    StratumRelease,
    is_stratum_version,
    list_stratum_releases,
    resolve_stratum_release,
)
from vintagestory_api.services.worlds import active_world

# Lazy import to avoid circular dependency - imported at runtime when needed
_mod_service_module = None


def _get_mod_service_module():
    """Lazy import of mod service module to avoid circular imports."""
    global _mod_service_module
    if _mod_service_module is None:
        from vintagestory_api.services import mods as mod_service_module

        _mod_service_module = mod_service_module
    return _mod_service_module


logger = structlog.get_logger()

# Module-level service instance (singleton pattern for state tracking)
_server_service: ServerService | None = None


def get_server_service() -> ServerService:
    """Get or create the server service singleton.

    Returns:
        ServerService instance configured for the application.
    """
    global _server_service
    if _server_service is None:
        _server_service = ServerService()
    return _server_service


def reapply_pending_config_edits_at_api_start() -> None:
    """Write pending config edits to serverconfig.json when the API starts (Story 22.7).

    Runs in the lifespan before the auto-start (Epic 22 ADR-15 decision 3).
    """
    get_server_service().reapply_pending_config_edits_at_api_start()


async def stop_game_server_for_api_shutdown() -> None:
    """Stop a running game through its normal stop when the API shuts down (Story 22.8).

    Runs in the lifespan shutdown before the scheduler (Epic 22 ADR-16 decisions 1 to 4).
    Reads the singleton without building it: with none, no game process can live, and
    nothing (no Settings(), no state file) is read at shutdown.
    """
    if _server_service is None:
        return
    await _server_service.stop_for_api_shutdown()


ReapplyTrigger = Literal["exit", "start", "api_start"]


class GameServerNotStoppedError(Exception):
    """A config file cannot be written now (Story 23.4, Epic 23 ADR-4 decision 4).

    `running`: a game process lives, or the game is starting or stopping.
    `busy`: a start, stop, restart, install or uninstall holds its lock.
    """

    def __init__(self, reason: Literal["running", "busy"]) -> None:
        self.reason: Literal["running", "busy"] = reason
        super().__init__(f"The game server is not stopped ({reason})")


WorldSwitchReason = Literal[
    "game_running",
    "lifecycle_busy",
    "install_running",
    "mod_operation",
    "world_creating",
    "world_not_ready",
    "world_resetting",
]
"""Why a world switch is refused (Epic 31 ADR-3 decision 1; `world_not_ready` is Story
31.2's addition for a world that is being created or failed, `world_resetting` Story
32.3's for a world being reset)."""


class WorldSwitchBlockedError(Exception):
    """The active world cannot change now (Story 31.2, Epic 31 ADR-3 decision 1)."""

    MESSAGES: ClassVar[dict[str, str]] = {
        "game_running": "Stop the game server before switching worlds",
        "lifecycle_busy": "The game server is starting or stopping; try again when it is stopped",
        "install_running": "The game server is being installed; try again when it is done",
        "mod_operation": "A mod operation is running; try again when it is done",
        "world_creating": "A world is being created; try again when it is done",
        "world_not_ready": "That world is being created or failed, so it cannot be switched to",
        "world_resetting": "That world is being reset; try again when it is done",
    }

    def __init__(self, reason: WorldSwitchReason) -> None:
        self.reason: WorldSwitchReason = reason
        super().__init__(self.MESSAGES[reason])


class StartPathsSharedError(RuntimeError):
    """The active world's serverconfig.json names another world's folder, so it is not
    started (Story 32.2, Epic 32 ADR-2 decision 6).

    A RuntimeError whose text is the error code, like every other refused start, so the
    scheduled restart and auto-start log it as they log the others.
    """

    def __init__(self, setting: str, other_world: str) -> None:
        super().__init__(ErrorCode.WORLD_PATHS_SHARED)
        self.setting = setting
        self.other_world = other_world
        self.message = (
            f"{setting} in this world's serverconfig.json points into the folder of world "
            f"{other_world!r}; change it so each world uses its own folders"
        )


@dataclass(frozen=True)
class ReapplyOutcome:
    """What a write-back of pending config edits did (Story 22.7).

    `written` holds every edit serverconfig.json now holds (changed or already equal);
    `failed` is True when the file could not be read or written.
    """

    written: dict[str, PendingConfigEdit]
    failed: bool


# VintageStory API endpoints
VS_STABLE_API = "https://api.vintagestory.at/stable.json"
VS_UNSTABLE_API = "https://api.vintagestory.at/unstable.json"
VS_CDN_BASE = "https://cdn.vintagestory.at/gamefiles"

# Version pattern: X.Y.Z with optional pre-release suffix (-rc, -pre.1, -alpha.2)
# and optional build metadata (+build.123)
VERSION_PATTERN = re.compile(r"^\d+\.\d+\.\d+(?:-[a-zA-Z0-9]+(?:\.\d+)?)?(?:\+[a-zA-Z0-9.]+)?$")

# Oldest supported (major, minor) release. VintageStory 1.22 is the first release that
# runs on .NET 10, the only runtime in the container image.
MIN_SUPPORTED_VERSION = (1, 22)
MIN_SUPPORTED_VERSION_TEXT = "1.22"

# Channel aliases that resolve to the latest version in that channel
VERSION_ALIASES = {"stable", "unstable"}

# How long one wait for the version lists may take: to connect, or until more data arrives
METADATA_TIMEOUT_SECONDS = 20.0

# The same for the check that a version can be downloaded, which answers a user's request
VERSION_CHECK_TIMEOUT_SECONDS = 10.0

# A download fails when no data at all arrives for this long. It may take as long as it
# needs while data keeps arriving
DOWNLOAD_STALL_SECONDS = 60.0
DOWNLOAD_CONNECT_TIMEOUT_SECONDS = 20.0

# How long the API's shutdown waits for the game to stop before it kills it: inside
# Docker's default 10-second stop grace, leaving about 2 s for uvicorn before and the
# scheduler and mod service after (Epic 22 ADR-16 decision 5)
SHUTDOWN_STOP_TIMEOUT_SECONDS = 8.0


def _strip_numeric_prefix(name: str) -> str:
    """Strip leading numeric directory from tarball member names.

    The VintageStory tarball has malformed USTAR prefix fields containing
    garbage numeric data (inode numbers like 15070731126). Python's tarfile
    module correctly follows the USTAR spec and prepends these prefixes to
    filenames, but they should be stripped for correct extraction.

    Only strips prefixes that are 8+ digits to avoid accidentally stripping
    legitimate year-based directories (e.g., "2024/backup.tar").

    Args:
        name: Original member name from tarball.

    Returns:
        Name with leading numeric directory stripped if present.
    """
    parts = name.split("/", 1)
    # Only strip if first component is all digits AND at least 9 characters
    # (inode numbers are typically 10+ digits, years like 2025 are 4 digits)
    # Use >= 9 to avoid stripping legitimate 8-digit year-month directories like 20250128
    if len(parts) > 1 and parts[0].isdigit() and len(parts[0]) >= 9:
        return parts[1]
    return name


def _vintagestory_tar_filter(member: tarfile.TarInfo, path: str) -> tarfile.TarInfo | None:
    """Custom extraction filter for VintageStory server tarballs.

    This filter handles two issues:
    1. Strips bogus numeric prefixes from USTAR archives with malformed prefix fields
    2. Applies the standard 'data' filter for security (blocks absolute paths,
       symlinks outside destination, device files, etc.)

    Args:
        member: TarInfo object for the member being extracted.
        path: Destination path for extraction.

    Returns:
        Modified TarInfo object or None to skip the member.
    """
    # Strip the bogus numeric prefix from member names
    member.name = _strip_numeric_prefix(member.name)

    # Also fix linkname if it's a symlink/hardlink
    if member.linkname:
        member.linkname = _strip_numeric_prefix(member.linkname)

    # Apply the standard 'data' filter for security
    return tarfile.data_filter(member, path)


class ServerService:
    """Service for VintageStory server installation and lifecycle management."""

    def __init__(
        self,
        settings: Settings | None = None,
        config_init_service: ConfigInitService | None = None,
    ) -> None:
        """Initialize the server service.

        Args:
            settings: Application settings. If None, creates new Settings instance.
            config_init_service: Config init service. If None, creates one with settings.
        """
        self._settings = settings or Settings()
        self._config_init_service = config_init_service or ConfigInitService(
            settings=self._settings
        )
        self._http_client: httpx.AsyncClient | None = None

        # Installation progress tracking
        self._install_state = ServerState.NOT_INSTALLED
        self._install_stage: InstallationStage | None = None
        self._install_percentage: int | None = None
        self._install_error: str | None = None
        self._install_error_code: str | None = None
        self._installing_version: str | None = None

        # Lock to prevent concurrent installations (race condition protection)
        self._install_lock = asyncio.Lock()

        # Process lifecycle management
        # Invariants:
        # - _process is None when no subprocess has been spawned
        # - _process.returncode is None while process is running
        # - _process.returncode is int after process terminates
        # - _server_state tracks lifecycle: INSTALLED (stopped), STARTING, RUNNING, STOPPING
        self._process: asyncio.subprocess.Process | None = None
        self._monitor_task: asyncio.Task[None] | None = None
        self._stdout_task: asyncio.Task[None] | None = None
        self._stderr_task: asyncio.Task[None] | None = None
        self._server_state: ServerState = ServerState.INSTALLED  # Runtime state
        self._last_exit_code: int | None = None
        self._server_start_time: float | None = None

        # Lock to prevent concurrent lifecycle operations
        self._lifecycle_lock = asyncio.Lock()

        # Console buffer for capturing server output
        self._console_buffer = ConsoleBuffer()

        # Commands waiting for the game's reply (Story 27.1, Epic 27 ADR-1)
        self._console_replies = ConsoleReplyWatcher()
        # Player lists, player history and Entity Spawning of the active world (Story 31.1)
        self._build_world_services()
        # Keys the last start could not write back; they flag a restart again after it
        self._last_start_reapply_failed_keys: list[str] = []

        # Set while a full copy of the active world is made (Story 31.3, Epic 31 ADR-4
        # decision 2): no start may change its save meanwhile
        self.world_copy_running = False

        # Set by stop_for_api_shutdown and never cleared: no start once the API's
        # shutdown has begun (Story 22.8, Epic 22 ADR-16 decision 4)
        self._shutting_down = False

    def _build_world_services(self) -> None:
        """Build the services that hold the active world's paths (Epic 31 ADR-2 decision 2).

        Called once from __init__ and again by rebind_world() after a switch.
        """
        world = active_world(self._settings)
        # Whitelist and ban commands, one at a time (Story 27.1, Epic 27 ADR-1)
        self._player_access = PlayerAccessService(
            self._console_replies,
            self.send_command,
            playerdata_dir=world.data_dir / PLAYERDATA_DIRNAME,
            # The game answers commands once it is ready (Story 25.3's ready line)
            is_ready=lambda: self.game_ready,
            # Story 27.5: only while a game process runs, as the player count
            is_online=lambda name: (
                self.game_server_pid is not None and self._player_tracker.is_online(name)
            ),
        )

        # Who played and when (Story 30.1, Epic 30 ADR-2)
        self._player_history = PlayerHistory(
            PlayerHistoryStore(
                world.state_dir / PLAYER_RECORDS_DIRNAME,
                self._player_access.playerdata,
            ),
            is_running=lambda: self.game_server_pid is not None,
        )
        # Players online, counted from the game's output (Epic 22 ADR-1)
        self._player_tracker = PlayerTracker(self._player_history)

        # Entity Spawning as the game reports it (Story 25.3, Epic 25 ADR-4, ADR-5)
        self._entity_spawning = EntitySpawningWatcher(
            world.state_dir,
            self.send_command,
            replies=self._console_replies,
        )

        # Restart-required settings saved while a game process lives (Story 22.7, ADR-15);
        # the one store, read from disk on first use
        self._pending_config_edits = PendingConfigEdits(world.state_dir)

    def ensure_no_game_process(self) -> None:
        """Raise if a game process lives: a world's services cannot change under it.

        Raises:
            RuntimeError: A game process is running.
        """
        if self.game_server_pid is not None:
            raise RuntimeError("A game process is running; stop it before changing worlds.")

    async def rebind_world(self) -> None:
        """Build the per-world services again for the active world (Epic 31 ADR-2).

        The player history of the old world is closed first, so its worker thread has
        written everything. The console buffer, the reply watcher, the process state and
        the lifecycle lock stay as they are.

        Raises:
            RuntimeError: A game process is running; nothing is changed.
        """
        self.ensure_no_game_process()
        await self._player_history.close()
        self._build_world_services()
        self._last_start_reapply_failed_keys = []
        logger.info("world_services_rebound", world=active_world(self._settings).id)

    @property
    def settings(self) -> Settings:
        """Get application settings."""
        return self._settings

    @property
    def config_init_service(self) -> ConfigInitService:
        """Get the config init service."""
        return self._config_init_service

    @property
    def console_buffer(self) -> ConsoleBuffer:
        """Get the console buffer for server output."""
        return self._console_buffer

    @property
    def game_server_pid(self) -> int | None:
        """Get the PID of the running game server process.

        Returns:
            Process ID if game server is running, None otherwise.
        """
        if self._process is not None and self._process.returncode is None:
            return self._process.pid
        return None

    @property
    def pending_config_edits(self) -> PendingConfigEdits:
        """Restart-required settings saved while a game process lived (Story 22.7)."""
        return self._pending_config_edits

    @property
    def console_replies(self) -> ConsoleReplyWatcher:
        """Commands waiting for the game's reply (Story 27.1)."""
        return self._console_replies

    @property
    def game_ready(self) -> bool:
        """Whether the game process runs and has logged that it is ready."""
        return self.game_server_pid is not None and self._entity_spawning.is_ready

    @property
    def player_access(self) -> PlayerAccessService:
        """Whitelist and ban commands sent to the running game (Story 27.1)."""
        return self._player_access

    @property
    def player_history(self) -> PlayerHistory:
        """Who played and when (Story 30.1)."""
        return self._player_history

    @property
    def player_tracker(self) -> PlayerTracker:
        """Players online, counted from the game's output; reports to player_history."""
        return self._player_tracker

    @property
    def entity_spawning(self) -> EntitySpawningWatcher:
        """Entity Spawning as the running game reports it (Story 25.3)."""
        return self._entity_spawning

    @property
    def players_online(self) -> int | None:
        """Players online while the game process runs (Epic 22 ADR-2); None otherwise."""
        if self.game_server_pid is None:
            return None
        return self._player_tracker.count

    @property
    def game_running(self) -> bool:
        """True while the game process runs and is neither starting nor stopping (Story 22.3)."""
        return self._get_runtime_state() == ServerState.RUNNING

    @property
    def is_installing(self) -> bool:
        """True while an installation is in progress or holds the install lock."""
        return self._install_lock.locked() or self._install_state == ServerState.INSTALLING

    @property
    def is_server_active(self) -> bool:
        """True while a game process lives or the server is starting or stopping."""
        process_alive = self._process is not None and self._process.returncode is None
        state = self._get_runtime_state()
        return process_alive or state in (
            ServerState.RUNNING,
            ServerState.STARTING,
            ServerState.STOPPING,
        )

    @asynccontextmanager
    async def config_write(self) -> AsyncGenerator[None]:
        """Hold the lifecycle lock while a config file is written (Story 23.4).

        Epic 23 ADR-4 decision 4: refused at once, without waiting, while a lifecycle or
        install lock is held (`busy`) or while a game process lives or the game is starting
        or stopping (`running`). A free asyncio lock is acquired without yielding, so no
        other task runs between the check and the acquire; a start requested during the
        write waits for the lock and begins after it.

        Raises:
            GameServerNotStoppedError: If the game server is not stopped.
        """
        if self._lifecycle_lock.locked() or self._install_lock.locked():
            raise GameServerNotStoppedError("busy")
        async with self._lifecycle_lock:
            if self.is_server_active:
                raise GameServerNotStoppedError("running")
            yield

    @asynccontextmanager
    async def world_switch(self) -> AsyncGenerator[None]:
        """Hold the lifecycle lock while the active world changes (Story 31.2), or while
        the active world is reset (Story 32.3).

        Epic 31 ADR-3 decisions 1 and 2: refused at once while an install runs, a start,
        stop, restart or uninstall holds its lock or is under way, or a game process lives.
        The checks run again once the lock is held: a lock just released to a queued waiter
        (a start, say) reads as free until that waiter runs, so a switch can queue behind
        it and must not trust what it saw before. A start requested during the switch
        waits and then starts the new world.

        Raises:
            WorldSwitchBlockedError: With `install_running`, `lifecycle_busy` or
                `game_running`.
        """
        self._refuse_world_switch(lock_held=False)
        async with self._lifecycle_lock:
            self._refuse_world_switch(lock_held=True)
            yield

    def _refuse_world_switch(self, *, lock_held: bool) -> None:
        """Raise WorldSwitchBlockedError unless the game is stopped and nothing is under way."""
        if self.is_installing:
            raise WorldSwitchBlockedError("install_running")
        state = self._get_runtime_state()
        busy = self._install_lock.locked() if lock_held else self.lifecycle_busy
        if busy or state in (ServerState.STARTING, ServerState.STOPPING):
            raise WorldSwitchBlockedError("lifecycle_busy")
        if self.game_server_pid is not None or state == ServerState.RUNNING:
            raise WorldSwitchBlockedError("game_running")

    def drop_pending_edits_changed_by_save(self, previous_bytes: bytes, new_value: object) -> None:
        """Drop the pending config edits a serverconfig.json save changed (Story 23.4, FR318).

        Epic 23 ADR-4 decision 7: a key whose value the saved text changes was changed on
        purpose, so the Story 22.7 write-back must not undo it at the next start. The old
        text is parsed leniently; if it does not parse, every key of the new text counts as
        changed. Keys the save left alone stay pending.
        """
        try:
            previous: object = parse_config_text(previous_bytes.decode("utf-8-sig"))
        except ConfigParseError, UnicodeDecodeError:
            previous = None
        keys = changed_top_level_keys(previous, new_value)
        self._pending_config_edits.drop(sorted(keys), reason="file_edited")

    @property
    def lifecycle_busy(self) -> bool:
        """True while a start, stop, restart, uninstall or install holds its lock (Story 22.3)."""
        return self._lifecycle_lock.locked() or self._install_lock.locked()

    def _update_mod_service_server_state(self, running: bool) -> None:
        """Update the mod service with current server running state.

        This allows the mod service to know when to set pending_restart flags.
        Uses lazy import to avoid circular dependencies.

        Args:
            running: Whether the server is currently running.
        """
        try:
            mod_module = _get_mod_service_module()
            mod_service = mod_module.get_mod_service()
            mod_service.set_server_running(running)
            logger.debug("mod_service_server_state_updated", running=running)
        except Exception as e:
            # Non-fatal: mod service integration is optional
            logger.debug(
                "mod_service_update_skipped",
                reason=str(e),
                running=running,
            )

    def _clear_pending_restart(self) -> None:
        """Clear the pending restart state: no running game waits for a restart.

        Called after the server has been successfully started (start_server, which the
        Start button and auto-start use) or restarted (Story 22.2), and when the game
        process is gone (a stop, an exit by itself or a crash): the next start loads
        every change, as for a change made while the game is stopped.
        """
        try:
            mod_module = _get_mod_service_module()
            restart_state = mod_module.get_restart_state()
            restart_state.clear_restart()
            logger.debug("pending_restart_cleared")
        except Exception as e:
            # Non-fatal: restart state integration is optional
            logger.debug("pending_restart_clear_skipped", reason=str(e))

    def _reflag_unapplied_edits(self) -> None:
        """Set "Restart required" again when the last start could not write its edits back.

        Called after `_clear_pending_restart()` (Story 22.7, ADR-15 decision 5). No value
        is put in the reason.
        """
        keys = self._last_start_reapply_failed_keys
        if not keys:
            return
        try:
            mod_module = _get_mod_service_module()
            mod_module.get_restart_state().require_restart(
                f"Settings {', '.join(keys)} could not be written to serverconfig.json"
                " - requires server restart"
            )
        except Exception as e:
            # Non-fatal, as _clear_pending_restart: restart state integration is optional
            logger.debug("pending_restart_reflag_skipped", error_type=type(e).__name__)

    def _reapply_pending_config_edits(self, trigger: ReapplyTrigger) -> ReapplyOutcome:
        """Write the pending config edits to serverconfig.json again (Story 22.7).

        Synchronous on purpose: no other task runs between the caller's state change and
        this write. Never raises for a file problem (ADR-15 decision 5), and never creates
        a missing serverconfig.json (decision 3).
        """
        edits = self._pending_config_edits.edits
        if not edits:
            return ReapplyOutcome({}, False)
        config_path = active_world(self._settings).data_dir / "serverconfig.json"
        if not config_path.exists():
            # Nothing is written, so nothing may be dropped after a start
            return ReapplyOutcome({}, False)
        try:
            changed = reapply_edits(config_path, edits)
        except OSError as e:
            # No str(e) and no value: the text holds the absolute path
            logger.error(
                "pending_config_edits_reapply_failed",
                keys=sorted(edits),
                trigger=trigger,
                error_type=type(e).__name__,
                errno=e.errno,
                strerror=e.strerror,
            )
            return ReapplyOutcome({}, True)
        except ValueError as e:
            logger.error(
                "pending_config_edits_reapply_failed",
                keys=sorted(edits),
                trigger=trigger,
                error_type=type(e).__name__,
            )
            return ReapplyOutcome({}, True)
        if changed:
            logger.info("pending_config_edits_reapplied", keys=changed, trigger=trigger)
        return ReapplyOutcome(edits, False)

    def reapply_pending_config_edits_at_api_start(self) -> None:
        """Write pending config edits back when the API starts; never while a process lives."""
        if self.game_server_pid is not None:
            return
        self._reapply_pending_config_edits("api_start")

    async def _get_http_client(self) -> httpx.AsyncClient:
        """Get or create HTTP client for API requests.

        Its timeout is for the version lists; `download_server` sets its own.
        """
        if self._http_client is None:
            self._http_client = httpx.AsyncClient(timeout=METADATA_TIMEOUT_SECONDS)
        return self._http_client

    async def close(self) -> None:
        """Close HTTP client connections and write what is left of the player history."""
        await self._player_history.close()
        if self._http_client is not None:
            await self._http_client.aclose()
            self._http_client = None

    def validate_version(self, version: str) -> bool:
        """Validate version string format.

        Args:
            version: Version string to validate (e.g., "1.21.3" or "1.22.0-pre.1")

        Returns:
            True if version format is valid, False otherwise.
        """
        return VERSION_PATTERN.match(version) is not None

    def is_version_supported(self, version: str) -> bool:
        """Check whether a version meets the minimum supported release.

        Pre-releases of the minimum release are supported, since they use the same runtime.

        Args:
            version: Version string in X.Y.Z format (e.g., "1.22.0-pre.1")

        Returns:
            True if the version is at or above the minimum, False otherwise.
        """
        if not self.validate_version(version):
            return False
        major, minor = version.split(".")[:2]
        return (int(major), int(minor)) >= MIN_SUPPORTED_VERSION

    def is_version_alias(self, version: str) -> bool:
        """Check if version string is an alias (e.g., "stable", "unstable").

        Args:
            version: Version string to check.

        Returns:
            True if version is an alias, False otherwise.
        """
        return version.lower() in VERSION_ALIASES

    async def resolve_version_alias(self, alias: str) -> str | None:
        """Resolve a version alias to the latest actual version number.

        Args:
            alias: Version alias ("stable" or "unstable").

        Returns:
            Latest version string for the channel, or None if not found.

        Raises:
            DownloadServerError: If the version list could not be read.
        """
        channel = alias.lower()
        if channel not in VERSION_ALIASES:
            return None

        try:
            versions = await self.get_available_versions(channel)
            # Find version marked as latest
            for version, info in versions.items():
                if info.is_latest:
                    logger.info(
                        "resolved_version_alias",
                        alias=alias,
                        version=version,
                    )
                    return version

            # Fallback: if no version is marked as latest, return the highest version
            if versions:
                # Sort versions and return the highest
                sorted_versions = sorted(versions.keys(), reverse=True)
                latest = sorted_versions[0]
                logger.info(
                    "resolved_version_alias_fallback",
                    alias=alias,
                    version=latest,
                )
                return latest

            return None
        except httpx.HTTPError as e:
            logger.warning(
                "failed_to_resolve_alias",
                alias=alias,
                error_type=type(e).__name__,
                error=str(e),
            )
            raise DownloadServerError(
                "The VintageStory version list could not be read. Check the network "
                "connection and try again."
            ) from e

    async def resolve_stratum_release(self, version: str) -> StratumRelease | None:
        """The Stratum release a Stratum version or alias names, or None (Story 33.4).

        Raises:
            DownloadServerError: GitHub gave no usable answer.
        """
        return await resolve_stratum_release(await self._get_http_client(), version)

    async def list_stratum_releases(self) -> list[StratumRelease]:
        """Stratum's releases, newest first, read from GitHub in one request (Story 33.5).

        Raises:
            DownloadServerError: GitHub gave no usable answer.
        """
        return await list_stratum_releases(await self._get_http_client())

    async def get_available_versions(self, channel: str = "stable") -> dict[str, VersionInfo]:
        """Fetch available versions from VintageStory API.

        Args:
            channel: Release channel ("stable" or "unstable")

        Returns:
            Dictionary mapping version strings to VersionInfo objects.

        Raises:
            httpx.HTTPError: If API request fails.
        """
        api_url = VS_STABLE_API if channel == "stable" else VS_UNSTABLE_API
        client = await self._get_http_client()

        logger.info("fetching_versions", channel=channel, url=api_url)

        response = await client.get(api_url)
        response.raise_for_status()

        versions_data: dict[str, Any] = response.json()
        versions: dict[str, VersionInfo] = {}

        for version, platforms in versions_data.items():
            linux_server = platforms.get("linuxserver")
            if linux_server:
                # Skip versions without CDN URL (can't be downloaded)
                urls = linux_server.get("urls", {})
                cdn_url = urls.get("cdn")
                local_url = urls.get("local")
                if not cdn_url or not local_url:
                    logger.debug(
                        "skipping_version_missing_urls",
                        version=version,
                        channel=channel,
                        cdn_url=cdn_url,
                        local_url=local_url,
                    )
                    continue

                versions[version] = VersionInfo(
                    version=version,
                    filename=linux_server["filename"],
                    filesize=linux_server["filesize"],
                    md5=linux_server["md5"],
                    cdn_url=cdn_url,
                    local_url=local_url,
                    is_latest=linux_server.get("latest", False),
                    channel=channel,
                )

        versions = {
            version: info
            for version, info in versions.items()
            if self.is_version_supported(version)
        }
        logger.info("versions_fetched", channel=channel, count=len(versions))
        return versions

    async def check_version_available(self, version: str) -> tuple[bool, str | None]:
        """Check if a specific version is available for download.

        Tries stable channel first, then unstable.

        Args:
            version: Version string to check (e.g., "1.21.3")

        Returns:
            Tuple of (is_available, channel) where channel is "stable" or "unstable"
            if found, None if not found.

        Raises:
            DownloadServerError: If the download server did not say whether it has the
                version, and the version lists do not rule it out.
        """
        if not self.validate_version(version):
            return False, None

        client = await self._get_http_client()
        failure: str | None = None

        # Try stable channel first
        for channel in ["stable", "unstable"]:
            url = f"{VS_CDN_BASE}/{channel}/vs_server_linux-x64_{version}.tar.gz"
            try:
                response = await client.head(url, timeout=VERSION_CHECK_TIMEOUT_SECONDS)
                if response.status_code == 200:
                    logger.info("version_found", version=version, channel=channel)
                    return True, channel
                if response.status_code != 404:
                    failure = f"answered with HTTP {response.status_code}"
                    logger.warning(
                        "version_check_failed",
                        version=version,
                        channel=channel,
                        status_code=response.status_code,
                    )
            except httpx.HTTPError as e:
                logger.warning(
                    "version_check_failed",
                    version=version,
                    channel=channel,
                    error_type=type(e).__name__,
                    error=str(e),
                )
                failure = "could not be reached"

        if failure is not None and not await self._is_missing_from_version_lists(version):
            raise DownloadServerError(
                f"The download server {failure}, so version {version} cannot be downloaded "
                "now. Check the network connection and try again."
            )

        logger.info("version_not_found", version=version)
        return False, None

    async def _is_missing_from_version_lists(self, version: str) -> bool:
        """Whether both version lists could be read and neither has the version."""
        for channel in ["stable", "unstable"]:
            try:
                if version in await self.get_available_versions(channel):
                    return False
            except httpx.HTTPError:
                return False
        return True

    async def get_version_info(self, version: str) -> VersionInfo | None:
        """Get detailed information about a specific version.

        Args:
            version: Version string (e.g., "1.21.3")

        Returns:
            VersionInfo if version exists, None otherwise.
        """
        if not self.validate_version(version):
            return None

        # Try stable first, then unstable
        for channel in ["stable", "unstable"]:
            try:
                versions = await self.get_available_versions(channel)
                if version in versions:
                    return versions[version]
            except httpx.HTTPError:
                continue

        return None

    def get_install_progress(self) -> InstallProgress:
        """Get current installation progress.

        Returns:
            InstallProgress with current state and progress info.
        """
        # If there's an error state, return it (takes priority over file checks)
        if self._install_state == ServerState.ERROR:
            return InstallProgress(
                state=self._install_state,
                error=self._install_error,
                error_code=self._install_error_code,
                version=self._installing_version,
            )

        # If currently installing, return progress
        if self._install_state == ServerState.INSTALLING:
            return InstallProgress(
                state=self._install_state,
                stage=self._install_stage,
                percentage=self._install_percentage,
                version=self._installing_version,
            )

        # Check if already installed (based on files)
        if self.is_installed():
            installed_version = self.get_installed_version()
            return InstallProgress(
                state=ServerState.INSTALLED,
                version=installed_version,
            )

        # Default: not installed
        return InstallProgress(
            state=ServerState.NOT_INSTALLED,
        )

    def _has_required_server_files(self, directory: Path) -> bool:
        """Check whether a directory contains all required server files."""
        return has_required_server_files(directory)

    def is_installed(self) -> bool:
        """Check if server is installed.

        Returns:
            True if server files exist and are valid.
        """
        return self._has_required_server_files(self._settings.server_dir)

    def get_installed_version(self) -> str | None:
        """Get currently installed server version.

        Returns:
            Version string if installed, None otherwise.
        """
        return read_installed_version(self._settings)

    def get_installed_build(self) -> InstalledBuild | None:
        """The installed server's build and the build's version, or None when not installed.

        Vanilla's version is the game version; Stratum's is its own (`1.22.7-stratum.3`),
        while `get_installed_version` keeps answering the base game version (Epic 33 ADR-3
        decision 5).
        """
        if not self.is_installed():
            return None
        return read_installed_build(self._settings)

    def _save_installed_version(self, version: str) -> None:
        """Record installed version to file.

        Args:
            version: Version string that was installed.
        """
        save_installed_version(self._settings, version)

    def _reset_install_state(self) -> None:
        """Reset installation state to not installed."""
        self._install_state = ServerState.NOT_INSTALLED
        self._install_stage = None
        self._install_percentage = None
        self._install_error = None
        self._install_error_code = None
        self._installing_version = None

    def _set_install_error(self, error: str, error_code: str | None = None) -> None:
        """Set installation error state.

        Args:
            error: Error message to record.
            error_code: Optional error code (e.g., ErrorCode.CHECKSUM_MISMATCH).
        """
        self._install_state = ServerState.ERROR
        self._install_stage = None
        self._install_percentage = None
        self._install_error = error
        self._install_error_code = error_code
        logger.error("installation_error", error=error, error_code=error_code)

    def _safe_path(self, base_dir: Path, filename: str) -> Path:
        """Create a safe file path, preventing path traversal attacks.

        Args:
            base_dir: The base directory that must contain the result.
            filename: The filename to join (may contain malicious sequences).

        Returns:
            Safe path guaranteed to be within base_dir.

        Raises:
            ValueError: If the resulting path would escape base_dir.
        """
        # Resolve the base to absolute
        base_resolved = base_dir.resolve()

        # Create the target path and resolve it
        target = (base_dir / filename).resolve()

        # Verify the target is within the base directory
        try:
            target.relative_to(base_resolved)
        except ValueError:
            raise ValueError(f"Path traversal detected: {filename} escapes {base_dir}") from None

        return target

    async def download_server(
        self,
        version: str,
        channel: str,
        progress_callback: Callable[[int], None] | None = None,
        *,
        dest_dir: Path | None = None,
    ) -> Path:
        """Download server tarball with streaming and progress tracking.

        Args:
            version: Version to download
            channel: Release channel ("stable" or "unstable")
            progress_callback: Optional callback(percentage: int) for progress updates
            dest_dir: Optional directory to download into (defaults to server_dir)

        Returns:
            Path to downloaded tarball.

        Raises:
            httpx.HTTPError: If download fails, or no data arrives for
                DOWNLOAD_STALL_SECONDS.
            ValueError: If version contains path traversal or is not found.
        """
        target_dir = dest_dir if dest_dir is not None else self._settings.server_dir

        # Sanitize version to prevent path traversal attacks
        tarball_filename = f"vs_server_linux-x64_{version}.tar.gz"
        tarball_path = self._safe_path(target_dir, tarball_filename)

        url = f"{VS_CDN_BASE}/{channel}/vs_server_linux-x64_{version}.tar.gz"

        # Ensure target directory exists
        target_dir.mkdir(parents=True, exist_ok=True)

        self._install_stage = InstallationStage.DOWNLOADING
        self._install_percentage = 0

        client = await self._get_http_client()

        logger.info("downloading_server", version=version, url=url)

        # httpx counts each wait for data on its own, so only a stall ends the download
        timeout = httpx.Timeout(DOWNLOAD_STALL_SECONDS, connect=DOWNLOAD_CONNECT_TIMEOUT_SECONDS)
        async with client.stream("GET", url, timeout=timeout) as response:
            response.raise_for_status()

            # A missing or malformed length only means the progress is unknown
            declared = response.headers.get("content-length", "")
            total = int(declared) if declared.isascii() and declared.isdigit() else 0
            downloaded = 0

            with tarball_path.open("wb") as f:
                async for chunk in response.aiter_bytes(chunk_size=8192):
                    f.write(chunk)
                    downloaded += len(chunk)
                    if total > 0:
                        percentage = downloaded * 100 // total
                        self._install_percentage = percentage
                        if progress_callback:
                            progress_callback(percentage)

        logger.info("download_complete", version=version, size=downloaded)
        return tarball_path

    def verify_checksum(self, file_path: Path, expected_md5: str) -> bool:
        """Verify MD5 checksum of downloaded file.

        Args:
            file_path: Path to file to verify.
            expected_md5: Expected MD5 hash.

        Returns:
            True if checksum matches, False otherwise.
        """
        logger.info("verifying_checksum", file=str(file_path))

        md5_hash = hashlib.md5(usedforsecurity=False)
        with file_path.open("rb") as f:
            for chunk in iter(lambda: f.read(8192), b""):
                md5_hash.update(chunk)

        actual_md5 = md5_hash.hexdigest()
        matches = actual_md5 == expected_md5

        if matches:
            logger.info("checksum_verified", file=str(file_path))
        else:
            logger.warning(
                "checksum_mismatch",
                file=str(file_path),
                expected=expected_md5,
                actual=actual_md5,
            )

        return matches

    def extract_server(self, tarball_path: Path, *, dest_dir: Path | None = None) -> None:
        """Extract server tarball to target directory.

        Uses a custom filter to handle VintageStory tarballs which have malformed
        USTAR prefix fields. The filter strips bogus numeric prefixes and applies
        the standard 'data' filter for security.

        Args:
            tarball_path: Path to tarball file.
            dest_dir: Optional directory to extract into (defaults to server_dir).

        Raises:
            tarfile.TarError: If extraction fails.
        """
        target_dir = dest_dir if dest_dir is not None else self._settings.server_dir
        target_dir.mkdir(parents=True, exist_ok=True)

        self._install_stage = InstallationStage.EXTRACTING
        self._install_percentage = None

        logger.info("extracting_server", tarball=str(tarball_path), dest_dir=str(target_dir))

        with tarfile.open(tarball_path, "r:gz") as tar:
            # Use custom filter that handles VintageStory's malformed USTAR archives
            # and applies security protections from the 'data' filter
            tar.extractall(target_dir, filter=_vintagestory_tar_filter)

        # Clean up tarball after extraction
        tarball_path.unlink()
        logger.info("extraction_complete")

    def setup_post_install(self) -> None:
        """Post-installation setup.

        Ensures serverdata directory exists for VintageStory's --dataPath.
        No symlinks needed - VintageStory manages its own data structure
        within the serverdata directory.
        """
        self._install_stage = InstallationStage.CONFIGURING

        # Ensure serverdata directory exists (VintageStory will populate it on first run)
        active_world(self._settings).data_dir.mkdir(parents=True, exist_ok=True)
        logger.info("serverdata_dir_ready", path=str(active_world(self._settings).data_dir))

        # Ensure vsmanager directory exists (for version tracking, etc)
        self._settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)

    def _swap_and_record_version(
        self,
        staged_server_dir: Path,
        backup_dir: Path,
        version: str,
        build: InstalledBuild | None = None,
    ) -> None:
        """Atomically replace the live server directory with staged files and save version.

        The version is recorded, then the build (`None` or vanilla removes the build record,
        Epic 33 ADR-3 decision 5). If replacing an existing installation fails partway
        through, rolls back to the backed-up live server directory and the version it had on
        record, so an existing working server is never lost. The build record needs no
        rollback: it is written last, atomically, so a failure leaves it as it was.

        Raises:
            ServerNotPutBackError: The previous server could not be moved back. The backup
                stays where it is, for `recover_interrupted_install` at the next start.
            InstallRecordsMismatchError: The files are back but the version on record could
                not be put back, or there was no previous server and the new one could not
                be moved out again. The records may not match the files: the caller keeps
                the staging directory, so `recover_interrupted_install` sets them from the
                live server's markers at the next start.
        """
        live_dir = self._settings.server_dir
        previous_version = self.get_installed_version()
        backed_up = False
        swapped = False
        version_saved = False
        try:
            if live_dir.exists():
                live_dir.rename(backup_dir)
                backed_up = True
            staged_server_dir.rename(live_dir)
            swapped = True
            self._save_installed_version(version)
            version_saved = True
            save_installed_build(self._settings, build)
        except Exception as e:
            # Each flag is cleared once its rename back succeeds, so it says what is still out
            # of place if a later step fails
            try:
                if swapped:
                    live_dir.rename(staged_server_dir)
                    swapped = False
                if backed_up:
                    backup_dir.rename(live_dir)
                    backed_up = False
            except OSError as restore_err:
                logger.error(
                    "install_rollback_failed",
                    backup=str(backup_dir),
                    target=str(live_dir),
                    install_error=str(e),
                    error=str(restore_err),
                )
                if backed_up:
                    raise ServerNotPutBackError from e
                # Nothing was installed before: the new server stays in place
                raise InstallRecordsMismatchError from e
            if version_saved:
                try:
                    self._restore_version_record(previous_version)
                except OSError as record_err:
                    logger.error(
                        "install_version_record_not_restored",
                        version_on_record=version,
                        previous_version=previous_version,
                        install_error=str(e),
                        error=str(record_err),
                        hint="The previous server is back in place. The next start corrects "
                        "the version on record from its files",
                    )
                    raise InstallRecordsMismatchError from e
            raise

    def _restore_version_record(self, version: str | None) -> None:
        """Put the version on record back as it was before a failed swap."""
        if version is None:
            (self._settings.vsmanager_dir / "current_version").unlink(missing_ok=True)
        else:
            self._save_installed_version(version)

    async def install_server(
        self, version: str, *, force: bool = False, build: ServerBuild = ServerBuild.VANILLA
    ) -> InstallProgress:
        """Install the game server: Vintage Story, or Stratum (Epic 33 ADR-3).

        Performs:
        1. Precondition checks (server stopped, not already installing)
        2. Version validation and availability check
        3. Download into a staging directory with progress tracking
        4. Checksum verification
        5. Extraction (and, for Stratum, prepare) and verification in staging directory
        6. Post-install setup (directories)
        7. Atomic swap into live server directory and version persistence

        Uses a lock to prevent race conditions from concurrent install requests.
        Lock ordering invariant: always acquire _install_lock before _lifecycle_lock.

        Args:
            version: Version to install (e.g., "1.21.3"), or for Stratum a Stratum version
                (e.g., "1.22.7-stratum.3"); "stable" or "unstable" for either.
            force: If True, allows reinstall/upgrade/downgrade when server is already
                installed. Story 13.4. Switching builds is an install with force.
            build: Which server to install (Story 33.4).

        Returns:
            InstallProgress with final state.
        """
        # Use lock to prevent race conditions from concurrent requests
        async with self._install_lock:
            if build == ServerBuild.STRATUM:
                return await self._install_stratum_locked(version, force=force)
            return await self._install_server_locked(version, force=force)

    async def _refuse_install_now(self) -> InstallProgress | None:
        """The error progress when no install may start now (an install runs or the game is
        active), else None. Clears an earlier error first."""
        # Clear any previous error state to allow retry (AC3: return to not_installed)
        if self._install_state == ServerState.ERROR:
            logger.debug("install_server_clearing_error_state")
            self._reset_install_state()

        # Check if installation in progress
        if self._install_state == ServerState.INSTALLING:
            self._set_install_error(
                "Installation already in progress",
                ErrorCode.INSTALLATION_IN_PROGRESS,
            )
            return self.get_install_progress()

        # Fast-fail if server is active before waiting on _lifecycle_lock
        if self.is_server_active:
            self._set_install_error(
                "Server must be stopped before installing.",
                ErrorCode.SERVER_RUNNING,
            )
            return self.get_install_progress()

        async with self._lifecycle_lock:
            if self.is_server_active:
                self._set_install_error(
                    "Server must be stopped before installing.",
                    ErrorCode.SERVER_RUNNING,
                )
                return self.get_install_progress()
        return None

    async def _begin_install(self, version: str, *, force: bool) -> InstallProgress | None:
        """Move to INSTALLING under the lifecycle lock; the error progress when the game is
        active or a server is installed without `force`."""
        async with self._lifecycle_lock:
            if self.is_server_active:
                self._set_install_error(
                    "Server must be stopped before installing.",
                    ErrorCode.SERVER_RUNNING,
                )
                return self.get_install_progress()

            if self.is_installed() and not force:
                installed_ver = self.get_installed_version()
                self._set_install_error(
                    f"Server version {installed_ver} is already installed",
                    ErrorCode.SERVER_ALREADY_INSTALLED,
                )
                return self.get_install_progress()

            # Transition atomically before network calls so status reflects installing immediately
            self._install_state = ServerState.INSTALLING
            self._install_stage = InstallationStage.DOWNLOADING
            self._install_percentage = 0
            self._installing_version = version
        return None

    def _fail_staged_install(
        self, staging_dir: Path | None, version: str, error: str, error_code: str
    ) -> InstallProgress:
        """End an install that failed after it began: its own files go, the live server stays."""
        self._cleanup_failed_install(staging_dir)
        self._installing_version = version
        self._set_install_error(error, error_code)
        return self.get_install_progress()

    def _install_crashed(
        self, error: Exception, staging_dir: Path | None, version: str
    ) -> InstallProgress:
        """End an install that raised: logged, and answered in words a user can act on."""
        # Clean up staging artifacts on failure without touching existing live server files
        logger.error(
            "installation_failed",
            version=version,
            error_type=type(error).__name__,
            error=str(error),
        )
        return self._fail_staged_install(
            staging_dir,
            version,
            install_failure_reason(error),
            ErrorCode.EXTERNAL_API_ERROR
            if isinstance(error, DownloadServerError)
            else ErrorCode.INSTALLATION_FAILED,
        )

    async def _put_staged_in_place(
        self,
        staging_dir: Path,
        staged_server_dir: Path,
        version: str,
        build: InstalledBuild | None,
        before_swap: Callable[[], None] | None = None,
    ) -> InstallProgress | None:
        """Swap the staged server in under the lifecycle lock and record it.

        `before_swap` runs under the lock right before the swap; an exception from it fails
        the install with the live server untouched.

        Returns:
            None once installed, else the error progress (the game became active).
        """
        async with self._lifecycle_lock:
            if self.is_server_active:
                return self._fail_staged_install(
                    staging_dir,
                    version,
                    "Server must be stopped before installing.",
                    ErrorCode.SERVER_RUNNING,
                )

            if before_swap is not None:
                before_swap()
            self._swap_and_record_version(
                staged_server_dir, staging_dir / STAGED_BACKUP, version, build
            )
            self._install_state = ServerState.INSTALLED
            self._install_stage = None
            self._install_percentage = None
            self._server_state = ServerState.INSTALLED
        return None

    async def _install_server_locked(self, version: str, *, force: bool = False) -> InstallProgress:
        """Internal installation logic (must be called with _install_lock held)."""
        logger.debug("install_server_begin", version=version, force=force)

        refused = await self._refuse_install_now()
        if refused is not None:
            return refused

        # Resolve version aliases (stable/unstable) to actual version numbers
        if version.lower() in VERSION_ALIASES:
            try:
                resolved = await self.resolve_version_alias(version)
            except DownloadServerError as e:
                self._set_install_error(str(e), ErrorCode.EXTERNAL_API_ERROR)
                return self.get_install_progress()
            if resolved is None:
                self._set_install_error(
                    f"Could not resolve '{version}' to a specific version",
                    ErrorCode.VERSION_NOT_FOUND,
                )
                return self.get_install_progress()
            logger.info("version_alias_resolved", alias=version, resolved_version=resolved)
            version = resolved

        # Validate version format
        if not self.validate_version(version):
            self._set_install_error(
                f"Invalid version format: {version}",
                ErrorCode.INVALID_VERSION,
            )
            return self.get_install_progress()

        if not self.is_version_supported(version):
            self._set_install_error(
                f"Version {version} is not supported: {MIN_SUPPORTED_VERSION_TEXT} or newer "
                "is required",
                ErrorCode.VERSION_NOT_SUPPORTED,
            )
            return self.get_install_progress()

        begun = await self._begin_install(version, force=force)
        if begun is not None:
            return begun

        staging_dir: Path | None = None
        installed = False
        try:
            # Check version availability
            available, channel = await self.check_version_available(version)
            if not available or channel is None:
                self._set_install_error(
                    f"Version {version} not found in stable or unstable channels",
                    ErrorCode.VERSION_NOT_FOUND,
                )
                return self.get_install_progress()

            # Get version info for checksum
            version_info = await self.get_version_info(version)

            self._settings.data_dir.mkdir(parents=True, exist_ok=True)
            staging_dir = Path(tempfile.mkdtemp(prefix=STAGING_PREFIX, dir=self._settings.data_dir))
            staged_server_dir = staging_dir / STAGED_SERVER

            # Download into staging
            tarball = await self.download_server(version, channel, dest_dir=staging_dir)

            # Verify checksum if available
            if version_info and version_info.md5:
                if not self.verify_checksum(tarball, version_info.md5):
                    return self._fail_staged_install(
                        staging_dir,
                        version,
                        "Downloaded server file checksum verification failed",
                        ErrorCode.CHECKSUM_MISMATCH,
                    )

            # Extract into staging
            self.extract_server(tarball, dest_dir=staged_server_dir)

            # Verify staged installation
            if not self._has_required_server_files(staged_server_dir):
                return self._fail_staged_install(
                    staging_dir,
                    version,
                    "Installation verification failed - required files missing",
                    ErrorCode.INSTALLATION_FAILED,
                )

            # From here on the files say which version they are, also after a kill
            write_version_marker(staged_server_dir, version)

            # Post-install setup
            self.setup_post_install()

            # Swap staged directory into live server_dir under _lifecycle_lock; a vanilla
            # install removes a Stratum build record (Epic 33 ADR-3 decision 5)
            refused = await self._put_staged_in_place(staging_dir, staged_server_dir, version, None)
            if refused is not None:
                return refused
            installed = True

            logger.info("installation_complete", version=version)
            return self.get_install_progress()

        except InstallRecordsMismatchError as e:
            # The staging directory stays, so the next start records the live server's version
            kept, staging_dir = staging_dir, None
            logger.error("install_staging_kept", directory=kept.name if kept else None)
            return self._install_crashed(e, None, version)
        except Exception as e:
            return self._install_crashed(e, staging_dir, version)
        finally:
            if installed:
                # A working server is in place: also remove what earlier installs left
                discard_leftovers(self._settings)
            elif staging_dir is not None:
                discard_failed_staging(staging_dir)

    def _set_aside_roles_on_switch(self) -> None:
        """On a switch to Stratum from vanilla or from nothing installed, set each world's
        `serverroles.json` aside, so Stratum takes the roles from `serverconfig.json`
        (Epic 33 ADR-3 decision 8). Stratum to Stratum keeps them: there they are the roles
        edited under Stratum. Runs under the lifecycle lock, right before the swap.
        """
        installed = self.get_installed_build()
        if installed is not None and installed.is_stratum:
            return
        set_aside_server_roles(self._settings)

    async def _install_stratum_locked(self, version: str, *, force: bool) -> InstallProgress:
        """Install Stratum (Story 33.4, Epic 33 ADR-3 decisions 2 to 5); `_install_lock` held.

        The release is resolved before the install begins, as a vanilla alias is. The zip is
        checked against GitHub's sha256 digest, unpacked and prepared in staging, and swapped
        in as a vanilla install is: `current_version` and `.vsmanager-version` hold the base
        game version, `server_build.json` and `.vsmanager-build` the build.
        """
        logger.debug("install_stratum_begin", version=version, force=force)

        refused = await self._refuse_install_now()
        if refused is not None:
            return refused

        if version.lower() not in STRATUM_ALIASES and not is_stratum_version(version):
            self._set_install_error(
                f"Invalid Stratum version format: {version}",
                ErrorCode.INVALID_VERSION,
            )
            return self.get_install_progress()

        try:
            release = await self.resolve_stratum_release(version)
        except DownloadServerError as e:
            self._set_install_error(str(e), ErrorCode.EXTERNAL_API_ERROR)
            return self.get_install_progress()
        if release is None:
            self._set_install_error(
                f"Stratum release '{version}' not found",
                ErrorCode.VERSION_NOT_FOUND,
            )
            return self.get_install_progress()
        if not self.is_version_supported(release.base_version):
            self._set_install_error(
                f"Stratum {release.version} runs Vintage Story {release.base_version}, which "
                f"is not supported: {MIN_SUPPORTED_VERSION_TEXT} or newer is required",
                ErrorCode.VERSION_NOT_SUPPORTED,
            )
            return self.get_install_progress()
        asset = release.asset
        if asset is None:
            self._set_install_error(
                f"Stratum {release.version} has no linux-x64 download",
                ErrorCode.VERSION_NOT_FOUND,
            )
            return self.get_install_progress()

        begun = await self._begin_install(release.version, force=force)
        if begun is not None:
            return begun

        staging_dir: Path | None = None
        installed = False
        try:
            self._settings.data_dir.mkdir(parents=True, exist_ok=True)
            staging_dir = Path(tempfile.mkdtemp(prefix=STAGING_PREFIX, dir=self._settings.data_dir))
            staged_server_dir = staging_dir / STAGED_SERVER

            def on_progress(percentage: int) -> None:
                self._install_percentage = percentage

            zip_path, sha256 = await download_asset(
                await self._get_http_client(),
                asset,
                staging_dir,
                httpx.Timeout(DOWNLOAD_STALL_SECONDS, connect=DOWNLOAD_CONNECT_TIMEOUT_SECONDS),
                on_progress,
            )
            verify_digest(sha256, asset.digest)

            self._install_stage = InstallationStage.EXTRACTING
            self._install_percentage = None
            await asyncio.to_thread(unpack, zip_path, staged_server_dir)

            self._install_stage = InstallationStage.PREPARING
            await prepare(staged_server_dir, release.base_version, STRATUM_PREPARE_TIMEOUT_SECONDS)
            await asyncio.to_thread(tidy, staged_server_dir)

            # The build first, then the version: a marked server always carries its build
            build = InstalledBuild(ServerBuild.STRATUM, release.version)
            write_build_marker(staged_server_dir, build)
            write_version_marker(staged_server_dir, release.base_version)

            self.setup_post_install()

            refused = await self._put_staged_in_place(
                staging_dir,
                staged_server_dir,
                release.base_version,
                build,
                before_swap=self._set_aside_roles_on_switch,
            )
            if refused is not None:
                return refused
            installed = True

            logger.info(
                "installation_complete", version=release.base_version, build_version=release.version
            )
            return self.get_install_progress()

        except StratumChecksumError as e:
            logger.error("installation_failed", version=release.version, error=str(e))
            return self._fail_staged_install(
                staging_dir, release.version, str(e), ErrorCode.CHECKSUM_MISMATCH
            )
        except InstallRecordsMismatchError as e:
            # The staging directory stays, so the next start records the live server's build
            kept, staging_dir = staging_dir, None
            logger.error("install_staging_kept", directory=kept.name if kept else None)
            return self._install_crashed(e, None, release.version)
        except Exception as e:
            return self._install_crashed(e, staging_dir, release.version)
        finally:
            if installed:
                discard_leftovers(self._settings)
            elif staging_dir is not None:
                discard_failed_staging(staging_dir)

    def _cleanup_failed_install(self, staging_dir: Path | None = None) -> None:
        """Clean up this install's own files after a failure and reset the install state.

        Never touches the live server's files or another install's staging directory: that
        may hold the only copy of a server.
        """
        if staging_dir is not None:
            discard_failed_staging(staging_dir)

        server_dir = self._settings.server_dir
        if server_dir.exists():
            # Remove any downloaded tarballs left directly in server_dir
            for tarball in server_dir.glob("*.tar.gz"):
                try:
                    tarball.unlink()
                    logger.info("cleanup_tarball", file=str(tarball))
                except OSError as e:
                    logger.warning("cleanup_tarball_failed", file=str(tarball), error=str(e))

        # Reset state
        self._reset_install_state()
        logger.info("cleanup_complete")

    # ============================================
    # Server Lifecycle Management
    # ============================================

    def get_server_status(self) -> ServerStatus:
        """Get current server runtime status.

        Returns:
            ServerStatus with current state, version, uptime, exit code,
            latest available versions from cache (Story 8.2), disk space (API-008),
            and the installed build, its version and its update (Story 33.5).
        """
        # Import here to avoid circular imports
        from vintagestory_api.routers.health import get_disk_space_data
        from vintagestory_api.services.versions_cache import get_versions_cache

        # Get latest versions from cache (Story 8.2)
        versions_cache = get_versions_cache()
        latest_versions = versions_cache.get_latest_versions()

        # Get disk space data (API-008)
        disk_space = get_disk_space_data()

        status = ServerStatus(
            state=ServerState.NOT_INSTALLED,
            available_stable_version=latest_versions.stable_version,
            available_unstable_version=latest_versions.unstable_version,
            version_last_checked=latest_versions.last_checked,
            disk_space=disk_space,
        )

        # Report active installation state for both fresh installs and upgrades
        if self._install_state == ServerState.INSTALLING:
            status.state = ServerState.INSTALLING
            self._add_installed_build(status)
            return status

        # If not installed, report install error state if a fresh install failed, else not_installed
        if not self.is_installed():
            if self._install_state == ServerState.ERROR:
                status.state = ServerState.ERROR
            return status

        # Determine current runtime state
        status.state = self._get_runtime_state()
        if status.state == ServerState.RUNNING and self._server_start_time is not None:
            status.uptime_seconds = int(time.time() - self._server_start_time)
        status.last_exit_code = self._last_exit_code
        self._add_installed_build(status)
        return status

    def _add_installed_build(self, status: ServerStatus) -> None:
        """Set the installed server's version, build, build version and update on `status`
        (Story 33.5, Epic 33 ADR-4 decisions 2 and 3); nothing when not installed."""
        from vintagestory_api.services.versions_cache import get_versions_cache

        installed = self.get_installed_build()
        if installed is None:
            return
        cache = get_versions_cache()
        status.version = self.get_installed_version()
        status.build = installed.build
        status.build_version = installed.version
        update = server_update(
            installed,
            status.version,
            cache.get_latest_versions().stable_version,
            cache.get_stratum_versions(),
        )
        status.update_version = update.update_version
        status.newer_game_version = update.newer_game_version

    def _get_runtime_state(self) -> ServerState:
        """Get the current runtime state of the server process.

        Returns:
            Current ServerState based on process status.
        """
        # If process exists and is running
        if self._process is not None and self._process.returncode is None:
            return self._server_state

        # If we're in a transitional state, return it
        if self._server_state in (ServerState.STARTING, ServerState.STOPPING):
            return self._server_state

        # Process is not running - server is installed but stopped
        return ServerState.INSTALLED

    async def start_server(self) -> LifecycleResponse:
        """Start the game server subprocess.

        Returns:
            LifecycleResponse with action result.

        Raises:
            RuntimeError: If server cannot be started.
        """
        async with self._lifecycle_lock:
            response = await self._start_server_locked()
            # A fresh start loads every pending change (Story 22.2); a failed start
            # raised above and leaves the flag. A restart clears it the same way.
            self._clear_pending_restart()
            # Unless the start could not write a pending config edit back (Story 22.7)
            self._reflag_unapplied_edits()
            return response

    async def _start_server_locked(self) -> LifecycleResponse:
        """Internal start logic (must be called with lock held)."""
        logger.debug("start_server_begin")
        previous_state = self._get_runtime_state()
        logger.debug("start_server_previous_state", state=previous_state.value)

        # Validate preconditions
        if self.is_installing:
            logger.warning("start_server_failed", reason="installation_in_progress")
            raise RuntimeError(ErrorCode.INSTALLATION_IN_PROGRESS)

        if self.world_copy_running:
            # A full copy of this world is being made; its save must not change meanwhile
            logger.warning("start_server_failed", reason="world_copy_running")
            raise RuntimeError(ErrorCode.WORLD_BUSY)

        if not self.is_installed():
            logger.warning("start_server_failed", reason="not_installed")
            raise RuntimeError(ErrorCode.SERVER_NOT_INSTALLED)

        installed_version = self.get_installed_version()
        if installed_version is not None and not self.is_version_supported(installed_version):
            logger.warning(
                "start_server_failed",
                reason="version_not_supported",
                installed_version=installed_version,
            )
            raise RuntimeError(ErrorCode.VERSION_NOT_SUPPORTED)

        if previous_state == ServerState.RUNNING:
            logger.warning("start_server_failed", reason="already_running")
            raise RuntimeError(ErrorCode.SERVER_ALREADY_RUNNING)

        if previous_state == ServerState.STARTING:
            logger.warning("start_server_failed", reason="already_starting")
            raise RuntimeError(ErrorCode.SERVER_ALREADY_RUNNING)

        # Before any state change or file write: the API is shutting down (Story 22.8)
        if self._shutting_down:
            logger.warning("start_server_failed", reason="api_shutting_down")
            raise RuntimeError(ErrorCode.SERVER_START_FAILED)

        # A missing config is written first: main's from the template, another world's
        # from the primary's (Story 32.2, Epic 32 ADR-2 decision 6). Then no world starts
        # with a config that names another world's folder
        from vintagestory_api.services.world_create import prepare_start_config

        shared = prepare_start_config(self._settings, self._config_init_service)
        if shared is not None:
            logger.warning(
                "start_server_failed",
                reason="world_paths_shared",
                setting=shared[0],
                other_world=shared[1],
            )
            raise StartPathsSharedError(*shared)

        # Build command to run server
        # --dataPath tells VintageStory where to store persistent data (Mods, Saves, configs)
        # VintageStory expects a path relative to its data root (/data), so we extract
        # just the relative portion: "serverdata" for main, "worlds/<id>" for another world
        world = active_world(self._settings)
        serverdata_relative = world.data_dir.relative_to(self._settings.data_dir)
        command = self._game_command(serverdata_relative)

        logger.info(
            "starting_server",
            command=command,
            cwd=str(self._settings.data_dir),
            data_dir=str(self._settings.data_dir),
            serverdata_dir=str(world.data_dir),
            serverdata_relative=str(serverdata_relative),
            world=world.id,
        )

        self._server_state = ServerState.STARTING
        self._last_exit_code = None
        # A run that exited by itself can leave its readers draining buffered lines; cancel
        # them first, so none adds a name or console line after the reset below
        await self._cancel_background_tasks()
        # No name from an earlier run survives a start, and a failed spawn leaves 0
        self._player_tracker.reset()
        self._console_replies.reset()
        self._entity_spawning.reset()

        try:
            # Story 22.7: pending config edits go into serverconfig.json right before the
            # spawn, with no await between, and inside this try so an unexpected error
            # returns the state to INSTALLED like a failed spawn
            outcome = self._reapply_pending_config_edits("start")
            self._last_start_reapply_failed_keys = (
                sorted(self._pending_config_edits.edits) if outcome.failed else []
            )
            self._process = await asyncio.create_subprocess_exec(
                *command,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                cwd=str(self._settings.data_dir),  # Run from data dir for relative paths
            )
            # The game has loaded the written edits; one recorded or dropped during the
            # spawn is not the one written and is left alone (by identity)
            self._pending_config_edits.drop_if_unchanged(outcome.written, reason="started")

            # Record start time and update state
            self._server_start_time = time.time()
            self._server_state = ServerState.RUNNING

            # Start background monitoring task
            self._monitor_task = asyncio.create_task(self._monitor_process())

            # Start stream reader tasks for console capture
            self._stdout_task = asyncio.create_task(
                self._read_stream(self._process.stdout, "stdout")
            )
            self._stderr_task = asyncio.create_task(
                self._read_stream(self._process.stderr, "stderr")
            )

            logger.info(
                "server_started",
                pid=self._process.pid,
                state=self._server_state.value,
            )

            # Notify mod service that server is now running
            self._update_mod_service_server_state(True)

            return LifecycleResponse(
                action=LifecycleAction.START,
                previous_state=previous_state,
                new_state=self._server_state,
                message="Server start initiated",
            )

        except Exception as e:
            self._server_state = ServerState.INSTALLED
            logger.error("server_start_failed", error=str(e))
            raise RuntimeError(ErrorCode.SERVER_START_FAILED) from e

    def _game_command(self, data_path: Path) -> list[str]:
        """The command that runs the installed build on the world at `data_path`.

        Vanilla runs `VintagestoryServer.dll` on `dotnet`; Stratum its own launcher, which
        never downloads or rewrites the install at a start (Epic 33 ADR-3 decision 6).
        """
        server_dir = self._settings.server_dir
        if read_installed_build(self._settings).is_stratum:
            return [
                str(server_dir / STRATUM_LAUNCHER),
                *STRATUM_START_ARGUMENTS,
                "--dataPath",
                str(data_path),
            ]
        return ["dotnet", str(server_dir / "VintagestoryServer.dll"), "--dataPath", str(data_path)]

    async def stop_server(self, timeout: float = 10.0) -> LifecycleResponse:
        """Stop the game server gracefully, force kill after timeout.

        Args:
            timeout: Seconds to wait for graceful shutdown before SIGKILL.

        Returns:
            LifecycleResponse with action result.

        Raises:
            RuntimeError: If server cannot be stopped.
        """
        async with self._lifecycle_lock:
            return await self._stop_server_locked(timeout)

    async def _stop_server_locked(self, timeout: float) -> LifecycleResponse:
        """Internal stop logic (must be called with lock held)."""
        logger.debug("stop_server_begin", timeout=timeout)
        previous_state = self._get_runtime_state()
        logger.debug("stop_server_previous_state", state=previous_state.value)

        # Validate preconditions
        if not self.is_installed():
            logger.warning("stop_server_failed", reason="not_installed")
            raise RuntimeError(ErrorCode.SERVER_NOT_INSTALLED)

        if self._process is None or self._process.returncode is not None:
            logger.warning("stop_server_failed", reason="not_running")
            raise RuntimeError(ErrorCode.SERVER_NOT_RUNNING)

        logger.info("stopping_server", pid=self._process.pid, timeout=timeout)

        self._server_state = ServerState.STOPPING

        try:
            # Send SIGTERM for graceful shutdown
            self._process.send_signal(signal.SIGTERM)

            try:
                await asyncio.wait_for(self._process.wait(), timeout=timeout)
                logger.info(
                    "server_stopped_gracefully",
                    returncode=self._process.returncode,
                )
            except TimeoutError:
                # Force kill after timeout
                logger.warning("server_stop_timeout", timeout=timeout)
                self._process.kill()
                await self._process.wait()
                logger.info(
                    "server_killed",
                    returncode=self._process.returncode,
                )

            self._last_exit_code = self._process.returncode
            self._server_state = ServerState.INSTALLED
            self._server_start_time = None

            # The game may have rewritten serverconfig.json; put pending edits back (22.7)
            self._reapply_pending_config_edits("exit")

            # Cancel monitor and stream reader tasks if still running
            await self._cancel_background_tasks()

            # After the readers are cancelled, so no reader adds a name after the reset
            self._player_tracker.reset()
            self._console_replies.reset()
            self._entity_spawning.reset()

            # Notify mod service that server is no longer running
            self._update_mod_service_server_state(False)
            self._clear_pending_restart()

            return LifecycleResponse(
                action=LifecycleAction.STOP,
                previous_state=previous_state,
                new_state=self._server_state,
                message="Server stopped",
            )

        except Exception as e:
            logger.error("server_stop_failed", error=str(e))
            self._settle_state_after_failed_stop(self._process)
            raise RuntimeError(ErrorCode.SERVER_STOP_FAILED) from e

    async def _cancel_background_tasks(self) -> None:
        """Cancel and await the monitor and console reader tasks that are still running."""
        for task in [self._monitor_task, self._stdout_task, self._stderr_task]:
            if task and not task.done():
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass

    def _settle_state_after_failed_stop(self, process: asyncio.subprocess.Process) -> None:
        """Report the process's real state after a stop fails partway through.

        The monitor leaves the state alone during a stop, so nothing else would clear STOPPING.
        """
        if process.returncode is None:
            # Still alive. If it exits later, the monitor handles it like any other exit.
            self._server_state = ServerState.RUNNING
            return

        self._last_exit_code = process.returncode
        self._server_state = ServerState.INSTALLED
        self._server_start_time = None
        # The monitor left this exit to the stop (Story 22.7, "ADR against the code" 2)
        self._reapply_pending_config_edits("exit")
        self._player_tracker.reset()
        self._console_replies.reset()
        self._entity_spawning.reset()
        self._update_mod_service_server_state(False)
        self._clear_pending_restart()

    async def restart_server(self, timeout: float = 10.0) -> LifecycleResponse:
        """Restart the game server (stop then start).

        Args:
            timeout: Seconds to wait for graceful shutdown before SIGKILL.

        Returns:
            LifecycleResponse with action result.

        Raises:
            RuntimeError: If server cannot be restarted.
        """
        async with self._lifecycle_lock:
            return await self._restart_server_locked(timeout)

    async def stop_for_api_shutdown(self, timeout: float = SHUTDOWN_STOP_TIMEOUT_SECONDS) -> None:
        """Stop a running game through the normal stop as the API shuts down (Story 22.8).

        The game saves its world on SIGTERM; it is killed after `timeout` seconds. No start
        is allowed from here on. Never raises for a failed stop and never starts anything
        (Epic 22 ADR-16 decisions 1 to 5). Then ends and writes the player sessions.

        Args:
            timeout: Seconds to wait for the game to exit before SIGKILL.
        """
        # Before the lock, so a restart that holds it is refused at its start
        self._shutting_down = True
        try:
            async with self._lifecycle_lock:
                if self.game_server_pid is None:
                    logger.debug("api_shutdown_game_not_running")
                    return

                logger.info("api_shutdown_stopping_game", timeout=timeout)
                started = time.monotonic()
                try:
                    await self._stop_server_locked(timeout)
                except RuntimeError as e:
                    # _stop_server_locked logged server_stop_failed and settled the state
                    logger.error("api_shutdown_game_stop_failed", error_code=str(e))
                    return
                logger.info(
                    "api_shutdown_game_stopped", seconds=round(time.monotonic() - started, 2)
                )
        finally:
            # After the stop, whatever its outcome: no session stays open once the manager
            # is gone (Story 30.1, Epic 30 ADR-2)
            await self._player_history.close()

    async def _restart_server_locked(self, timeout: float) -> LifecycleResponse:
        """Internal restart logic (must be called with lock held)."""
        logger.debug("restart_server_begin", timeout=timeout)
        previous_state = self._get_runtime_state()
        logger.debug("restart_server_previous_state", state=previous_state.value)

        # Validate preconditions
        if self.is_installing:
            logger.warning("restart_server_failed", reason="installation_in_progress")
            raise RuntimeError(ErrorCode.INSTALLATION_IN_PROGRESS)

        if self.world_copy_running:
            # A full copy of this world is being made; its save must not change meanwhile
            logger.warning("restart_server_failed", reason="world_copy_running")
            raise RuntimeError(ErrorCode.WORLD_BUSY)

        if not self.is_installed():
            logger.warning("restart_server_failed", reason="not_installed")
            raise RuntimeError(ErrorCode.SERVER_NOT_INSTALLED)

        # Checked before the stop, so a restart that cannot start leaves the game running
        from vintagestory_api.services.world_create import start_paths_shared

        shared = start_paths_shared(self._settings)
        if shared is not None:
            logger.warning(
                "restart_server_failed",
                reason="world_paths_shared",
                setting=shared[0],
                other_world=shared[1],
            )
            raise StartPathsSharedError(*shared)

        # If running, stop first
        if self._process is not None and self._process.returncode is None:
            logger.info("restart_stopping_server")
            # Call the internal method directly (we already hold the lock)
            await self._stop_server_locked(timeout)

        # Now start the server
        logger.info("restart_starting_server")
        await self._start_server_locked()

        # Clear pending restart state since server has been restarted
        self._clear_pending_restart()
        # Unless the start could not write a pending config edit back (Story 22.7)
        self._reflag_unapplied_edits()

        return LifecycleResponse(
            action=LifecycleAction.RESTART,
            previous_state=previous_state,
            new_state=self._server_state,
            message="Server restarted",
        )

    async def _monitor_process(self) -> None:
        """Background task to monitor process and detect crashes."""
        if self._process is None:
            return

        try:
            # Wait for process to exit
            returncode = await self._process.wait()
            # The game exited: nobody is online, whatever the state (also during a stop)
            self._player_tracker.reset()
            self._console_replies.reset()
            self._entity_spawning.reset()

            # Update state based on exit
            self._last_exit_code = returncode
            self._server_start_time = None

            # Only update state if we weren't already stopping
            if self._server_state != ServerState.STOPPING:
                self._server_state = ServerState.INSTALLED
                # An exit by itself: put pending edits back before anything starts the game.
                # No lock and no await before it (Story 22.7); a stop does this itself
                self._reapply_pending_config_edits("exit")
                # Notify mod service that server is no longer running
                self._update_mod_service_server_state(False)
                self._clear_pending_restart()
                if returncode == 0:
                    logger.info("server_exited_normally", returncode=returncode)
                else:
                    logger.warning(
                        "server_crashed",
                        returncode=returncode,
                        exit_code=returncode,
                    )

        except asyncio.CancelledError:
            # Monitor was cancelled during shutdown - this is expected
            pass
        except Exception as e:
            logger.error("monitor_error", error=str(e))

    async def _read_stream(
        self,
        stream: asyncio.StreamReader | None,
        stream_name: str,
    ) -> None:
        """Read lines from subprocess stream and add to console buffer.

        This coroutine runs continuously until the stream is exhausted (process exits).
        Each line is decoded, stripped, and added to the console buffer with a timestamp,
        then given to the player tracker, which counts the game's join and leave lines, and
        to the Entity Spawning watcher (Story 25.3). A fault in either is logged and never
        stops console capture.

        Args:
            stream: The subprocess stdout or stderr stream.
            stream_name: Name for logging ("stdout" or "stderr").
        """
        if stream is None:
            return

        try:
            while True:
                line = await stream.readline()
                if not line:
                    break
                # Decode and strip the line, handle encoding errors gracefully
                text = line.decode("utf-8", errors="replace").rstrip()
                await self._console_buffer.append(text)
                try:
                    self._player_tracker.observe(text)
                except Exception as e:
                    # A tracker fault must never stop console capture (Epic 22 ADR-1 decision 1).
                    logger.warning(
                        "player_tracker_error", stream=stream_name, error_type=type(e).__name__
                    )
                try:
                    self._console_replies.observe(text)
                except Exception as e:
                    # Never stops console capture (Epic 27 ADR-1 decision 1)
                    logger.warning(
                        "console_reply_watcher_error",
                        stream=stream_name,
                        error_type=type(e).__name__,
                    )
                try:
                    self._entity_spawning.observe(text)
                except Exception as e:
                    # Never stops console capture either (Epic 25 ADR-4 decision 5)
                    logger.warning(
                        "console_reply_watcher_error",
                        stream=stream_name,
                        error_type=type(e).__name__,
                    )
        except asyncio.CancelledError:
            # Stream reading cancelled during shutdown - expected
            pass
        except Exception as e:
            logger.error("stream_read_error", stream=stream_name, error=str(e))

    async def send_command(self, command: str) -> bool:
        """Send a command to the game server's stdin.

        The command is echoed to the console buffer with a [CMD] prefix for
        visibility, then written to the server process stdin.

        Args:
            command: The command to send (without trailing newline).

        Returns:
            True if command was sent, False if server not running.
        """
        if self._process is None or self._process.returncode is not None:
            logger.warning("send_command_failed", reason="server_not_running")
            return False

        if self._process.stdin is None:
            logger.warning("send_command_failed", reason="stdin_not_available")
            return False

        # Echo command to console buffer with ANSI cyan color for visibility
        # \x1b[36m = cyan foreground, \x1b[0m = reset (xterm.js interprets these)
        await self._console_buffer.append(f"\x1b[36m[CMD] {command}\x1b[0m")

        # Write to stdin with newline
        self._process.stdin.write(f"{command}\n".encode())
        await self._process.stdin.drain()

        logger.debug("command_sent", command_length=len(command))
        return True

    # ============================================
    # Server Uninstallation (Story 13.6)
    # ============================================

    async def uninstall_server(self) -> bool:
        """Uninstall the server, preserving serverdata.

        Removes /data/server directory (binaries) and version tracking file.
        Preserves /data/serverdata (configs, mods, worlds) so user can reinstall
        a different version without losing their configuration.

        Returns:
            True if uninstallation successful.

        Raises:
            RuntimeError: If server is running or not installed.
        """
        async with self._lifecycle_lock:
            return await self._uninstall_server_locked()

    async def _uninstall_server_locked(self) -> bool:
        """Internal uninstall logic (must be called with lock held)."""
        logger.debug("uninstall_server_begin")

        if self.is_installing:
            logger.warning("uninstall_failed", reason="installation_in_progress")
            raise RuntimeError(ErrorCode.INSTALLATION_IN_PROGRESS)

        # Check if installed
        if not self.is_installed():
            logger.warning("uninstall_failed", reason="not_installed")
            raise RuntimeError(ErrorCode.SERVER_NOT_INSTALLED)

        # Check if running - MUST be stopped first
        if self.is_server_active:
            logger.warning("uninstall_failed", reason="server_running")
            raise RuntimeError(ErrorCode.SERVER_RUNNING)

        # Get current version for logging
        current_version = self.get_installed_version()

        logger.info("uninstalling_server", version=current_version)

        # What an interrupted install left must not come back at the next start
        discard_leftovers(self._settings)

        # Delete server directory (binaries)
        server_dir = self._settings.server_dir
        if server_dir.exists():
            try:
                shutil.rmtree(server_dir)
                logger.info("server_dir_deleted", path=str(server_dir))
            except OSError as e:
                logger.error("server_dir_delete_failed", path=str(server_dir), error=str(e))
                raise RuntimeError(ErrorCode.UNINSTALL_FAILED) from e

        # Delete the version and build records (Epic 33 ADR-3 decision 5)
        for record in (
            self._settings.vsmanager_dir / "current_version",
            self._settings.vsmanager_dir / BUILD_RECORD,
        ):
            if not record.exists():
                continue
            try:
                record.unlink()
                logger.info("version_file_deleted", path=str(record))
            except OSError as e:
                logger.error("version_file_delete_failed", path=str(record), error=str(e))
                raise RuntimeError(ErrorCode.UNINSTALL_FAILED) from e

        # Reset internal state
        self._reset_install_state()
        self._server_state = ServerState.NOT_INSTALLED

        logger.info("uninstall_complete", previous_version=current_version)
        return True
