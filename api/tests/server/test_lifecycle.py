"""Tests for server lifecycle management (start, stop, restart, status)."""

import asyncio
import signal
from collections.abc import Generator
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from structlog.testing import capture_logs

from vintagestory_api.config import Settings
from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.server import (
    InstallationStage,
    LifecycleAction,
    ServerState,
)
from vintagestory_api.services.server import ServerService
from vintagestory_api.services.worlds import active_world, set_active_world_id

# pyright: reportPrivateUsage=false
# pyright: reportUnknownParameterType=false
# pyright: reportUnknownVariableType=false


def _configure_stream_mocks(process: AsyncMock) -> None:
    """Configure stdout/stderr mocks to return EOF immediately.

    This prevents 'coroutine was never awaited' warnings from stream reading tasks.
    """
    process.stdout = AsyncMock()
    process.stdout.readline = AsyncMock(return_value=b"")
    process.stderr = AsyncMock()
    process.stderr.readline = AsyncMock(return_value=b"")


@pytest.fixture
def mock_subprocess() -> Generator[tuple[MagicMock, AsyncMock]]:
    """Mock asyncio.create_subprocess_exec for testing.

    Uses an Event to simulate blocking wait that can be unblocked for stop tests.
    Configures stdout/stderr to return empty bytes immediately (EOF) to avoid
    unawaited coroutine warnings from auto-mocked streams.
    """
    with patch("asyncio.create_subprocess_exec") as mock:
        process = AsyncMock()
        process.pid = 12345
        process.returncode = None  # None = still running

        # Configure streams to avoid unawaited coroutine warnings
        _configure_stream_mocks(process)

        # Use an Event that can be set to unblock wait()
        process._wait_event = asyncio.Event()

        async def controlled_wait():
            """Wait until unblocked or return immediately if stopped."""
            try:
                # Wait for event to be set, but with a short timeout for cleanup
                await asyncio.wait_for(process._wait_event.wait(), timeout=0.01)
            except TimeoutError:
                pass
            return process.returncode if process.returncode is not None else 0

        process.wait = AsyncMock(side_effect=controlled_wait)
        process.send_signal = MagicMock()
        process.kill = MagicMock()
        mock.return_value = process
        yield mock, process


class TestServerStateManagement:
    """Tests for server state management (Task 3)."""

    def test_server_state_enum_values(self) -> None:
        """Server state enum has expected values."""
        assert ServerState.NOT_INSTALLED.value == "not_installed"
        assert ServerState.INSTALLING.value == "installing"
        assert ServerState.INSTALLED.value == "installed"
        assert ServerState.ERROR.value == "error"

    def test_is_installed_false_when_no_files(self, test_settings: Settings) -> None:
        """is_installed returns False when server files don't exist."""
        service = ServerService(test_settings)
        assert service.is_installed() is False

    def test_is_installed_false_when_partial_files(self, test_settings: Settings) -> None:
        """is_installed returns False when only some files exist."""
        test_settings.server_dir.mkdir(parents=True, exist_ok=True)
        (test_settings.server_dir / "VintagestoryServer.dll").touch()
        # Missing VintagestoryLib.dll

        service = ServerService(test_settings)
        assert service.is_installed() is False

    def test_is_installed_true_when_all_files(self, test_settings: Settings) -> None:
        """is_installed returns True when all required files exist."""
        test_settings.server_dir.mkdir(parents=True, exist_ok=True)
        (test_settings.server_dir / "VintagestoryServer.dll").touch()
        (test_settings.server_dir / "VintagestoryLib.dll").touch()

        service = ServerService(test_settings)
        assert service.is_installed() is True

    def test_get_installed_version_none_when_no_file(self, test_settings: Settings) -> None:
        """get_installed_version returns None when version file doesn't exist."""
        service = ServerService(test_settings)
        assert service.get_installed_version() is None

    def test_get_installed_version_returns_version(self, test_settings: Settings) -> None:
        """get_installed_version returns version from file."""
        test_settings.server_dir.mkdir(parents=True, exist_ok=True)
        test_settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)
        (test_settings.vsmanager_dir / "current_version").write_text("1.22.6")

        service = ServerService(test_settings)
        assert service.get_installed_version() == "1.22.6"

    def test_save_installed_version(self, test_settings: Settings) -> None:
        """save_installed_version persists version to file."""
        test_settings.server_dir.mkdir(parents=True, exist_ok=True)
        test_settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)

        service = ServerService(test_settings)
        service._save_installed_version("1.22.6")

        version_file = test_settings.vsmanager_dir / "current_version"
        assert version_file.exists()
        assert version_file.read_text() == "1.22.6"

    def test_save_installed_version_atomic(self, test_settings: Settings) -> None:
        """save_installed_version uses atomic write (no .tmp file left)."""
        test_settings.server_dir.mkdir(parents=True, exist_ok=True)
        test_settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)

        service = ServerService(test_settings)
        service._save_installed_version("1.22.6")

        tmp_file = test_settings.vsmanager_dir / "current_version.tmp"
        assert not tmp_file.exists()


class TestGameServerPid:
    """Tests for game_server_pid property (API-032)."""

    def test_game_server_pid_none_when_no_process(self, test_settings: Settings) -> None:
        """game_server_pid returns None when no process is running."""
        service = ServerService(test_settings)
        assert service.game_server_pid is None

    def test_game_server_pid_none_when_process_exited(self, test_settings: Settings) -> None:
        """game_server_pid returns None when process has exited."""
        service = ServerService(test_settings)
        # Simulate a process that has terminated
        mock_process = MagicMock()
        mock_process.pid = 12345
        mock_process.returncode = 0  # Process has exited
        service._process = mock_process
        assert service.game_server_pid is None

    def test_game_server_pid_returns_pid_when_running(self, test_settings: Settings) -> None:
        """game_server_pid returns PID when process is running."""
        service = ServerService(test_settings)
        mock_process = MagicMock()
        mock_process.pid = 99999
        mock_process.returncode = None  # Process is running
        service._process = mock_process
        assert service.game_server_pid == 99999


class TestPostInstallSetup:
    """Tests for post-installation setup (Task 4)."""

    def test_setup_creates_serverdata_dir(self, test_settings: Settings) -> None:
        """setup_post_install creates serverdata directory."""
        test_settings.server_dir.mkdir(parents=True, exist_ok=True)

        service = ServerService(test_settings)
        service.setup_post_install()

        assert active_world(test_settings).data_dir.exists()
        assert active_world(test_settings).data_dir.is_dir()

    def test_setup_creates_vsmanager_dir(self, test_settings: Settings) -> None:
        """setup_post_install creates vsmanager directory."""
        test_settings.server_dir.mkdir(parents=True, exist_ok=True)

        service = ServerService(test_settings)
        service.setup_post_install()

        assert test_settings.vsmanager_dir.exists()
        assert test_settings.vsmanager_dir.is_dir()

    def test_setup_sets_stage_configuring(self, test_settings: Settings) -> None:
        """setup_post_install sets stage to configuring."""
        test_settings.server_dir.mkdir(parents=True, exist_ok=True)

        service = ServerService(test_settings)
        service.setup_post_install()

        assert service._install_stage == InstallationStage.CONFIGURING


class TestServerLifecycleStateEnum:
    """Tests for new ServerState enum values (Subtask 1.5)."""

    def test_server_state_has_starting(self) -> None:
        """ServerState enum includes 'starting' value."""
        assert ServerState.STARTING.value == "starting"

    def test_server_state_has_running(self) -> None:
        """ServerState enum includes 'running' value."""
        assert ServerState.RUNNING.value == "running"

    def test_server_state_has_stopping(self) -> None:
        """ServerState enum includes 'stopping' value."""
        assert ServerState.STOPPING.value == "stopping"


class TestStartServer:
    """Tests for start_server() method (Subtask 1.2, AC: 1)."""

    @pytest.mark.asyncio
    async def test_start_server_spawns_process(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """start_server() spawns subprocess with correct command."""
        mock_exec, _ = mock_subprocess

        await installed_service.start_server()

        mock_exec.assert_called_once()
        # Check command contains dotnet and VintagestoryServer.dll
        call_args = mock_exec.call_args[0]
        assert "dotnet" in call_args
        assert any("VintagestoryServer.dll" in str(arg) for arg in call_args)

    @pytest.mark.asyncio
    async def test_start_server_returns_lifecycle_response(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """start_server() returns LifecycleResponse with correct data."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        response = await installed_service.start_server()

        assert response.action == LifecycleAction.START
        assert response.previous_state == ServerState.INSTALLED
        assert response.new_state == ServerState.RUNNING
        assert response.message == "Server start initiated"

    @pytest.mark.asyncio
    async def test_start_server_updates_state_to_running(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """start_server() updates server state to RUNNING."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        await installed_service.start_server()

        status = installed_service.get_server_status()
        assert status.state == ServerState.RUNNING

    @pytest.mark.asyncio
    async def test_start_server_fails_when_not_installed(self, test_settings: Settings) -> None:
        """start_server() raises error when server not installed."""
        service = ServerService(test_settings)

        with pytest.raises(RuntimeError) as exc_info:
            await service.start_server()

        assert ErrorCode.SERVER_NOT_INSTALLED in str(exc_info.value)

    @pytest.mark.asyncio
    async def test_start_server_fails_when_already_running(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """start_server() raises error when server already running."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        # Start server once
        await installed_service.start_server()

        # Try to start again
        with pytest.raises(RuntimeError) as exc_info:
            await installed_service.start_server()

        assert ErrorCode.SERVER_ALREADY_RUNNING in str(exc_info.value)

    @pytest.mark.asyncio
    async def test_start_server_starts_monitor_task(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """start_server() starts background monitor task."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        await installed_service.start_server()

        assert installed_service._monitor_task is not None
        assert not installed_service._monitor_task.done()

    @pytest.mark.asyncio
    async def test_start_server_includes_data_path_arg(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """start_server() includes --dataPath argument."""
        mock_exec, _ = mock_subprocess

        await installed_service.start_server()

        call_args = mock_exec.call_args[0]
        assert "--dataPath" in call_args
        # Main's data folder, relative to the data directory the game runs in
        assert call_args[call_args.index("--dataPath") + 1] == "serverdata"

    @pytest.mark.asyncio
    async def test_start_server_data_path_is_the_active_worlds(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """Another world active: --dataPath is its folder (Story 31.1, Epic 31 ADR-1)."""
        mock_exec, _ = mock_subprocess
        set_active_world_id("test")

        await installed_service.start_server()

        call_args = mock_exec.call_args[0]
        assert call_args[call_args.index("--dataPath") + 1] == "worlds/test"


class TestStopServer:
    """Tests for stop_server() method (Subtask 1.3, AC: 2)."""

    @pytest.mark.asyncio
    async def test_stop_server_sends_sigterm(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """stop_server() sends SIGTERM for graceful shutdown."""
        _, mock_process = mock_subprocess

        await installed_service.start_server()
        await installed_service.stop_server()

        mock_process.send_signal.assert_called_with(signal.SIGTERM)

    @pytest.mark.asyncio
    async def test_stop_server_returns_lifecycle_response(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """stop_server() returns LifecycleResponse with correct data."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        await installed_service.start_server()
        response = await installed_service.stop_server()

        assert response.action == LifecycleAction.STOP
        assert response.previous_state == ServerState.RUNNING
        assert response.new_state == ServerState.INSTALLED
        assert response.message == "Server stopped"

    @pytest.mark.asyncio
    async def test_stop_server_updates_state_to_installed(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """stop_server() updates server state back to INSTALLED."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        await installed_service.start_server()
        await installed_service.stop_server()

        status = installed_service.get_server_status()
        assert status.state == ServerState.INSTALLED

    @pytest.mark.asyncio
    async def test_stop_server_fails_when_not_running(
        self, installed_service: ServerService
    ) -> None:
        """stop_server() raises error when server not running."""
        with pytest.raises(RuntimeError) as exc_info:
            await installed_service.stop_server()

        assert ErrorCode.SERVER_NOT_RUNNING in str(exc_info.value)

    @pytest.mark.asyncio
    async def test_stop_server_fails_when_not_installed(self, test_settings: Settings) -> None:
        """stop_server() raises error when server not installed."""
        service = ServerService(test_settings)

        with pytest.raises(RuntimeError) as exc_info:
            await service.stop_server()

        assert ErrorCode.SERVER_NOT_INSTALLED in str(exc_info.value)

    @pytest.mark.asyncio
    async def test_stop_server_kills_after_timeout(self, installed_service: ServerService) -> None:
        """stop_server() sends SIGKILL after timeout expires."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock()
            process.kill = MagicMock()
            _configure_stream_mocks(process)

            call_count = 0

            async def slow_then_complete():
                nonlocal call_count
                call_count += 1
                if call_count == 1:
                    # First call (from monitor task or stop) - blocks forever
                    await asyncio.sleep(100)
                # After kill(), return immediately
                process.returncode = -9
                return -9

            process.wait = AsyncMock(side_effect=slow_then_complete)
            mock_exec.return_value = process

            await installed_service.start_server()

            # Override wait() to timeout on first call, return immediately after kill
            wait_call = 0

            async def timeout_then_complete():
                nonlocal wait_call
                wait_call += 1
                if wait_call == 1:
                    # First wait() should timeout
                    raise TimeoutError()
                # After kill(), complete
                process.returncode = -9
                return -9

            process.wait = AsyncMock(side_effect=timeout_then_complete)

            # Use short timeout
            await installed_service.stop_server(timeout=0.1)

            # Should have called kill after timeout
            process.kill.assert_called_once()

    @pytest.mark.asyncio
    async def test_stop_server_records_exit_code(self, installed_service: ServerService) -> None:
        """stop_server() records process exit code."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock()
            process.kill = MagicMock()
            _configure_stream_mocks(process)

            # Block the monitor forever
            async def blocking_monitor_wait():
                await asyncio.sleep(100)
                return 0

            process.wait = AsyncMock(side_effect=blocking_monitor_wait)
            mock_exec.return_value = process

            await installed_service.start_server()

            # For stop, wait should complete quickly and set returncode
            async def stop_wait():
                process.returncode = 0
                return 0

            process.wait = AsyncMock(side_effect=stop_wait)

            await installed_service.stop_server()

            status = installed_service.get_server_status()
            assert status.last_exit_code == 0

    @pytest.mark.asyncio
    async def test_failed_stop_of_live_process_stays_running(
        self, installed_service: ServerService
    ) -> None:
        """A stop that could not signal a live process reports it as still running."""

        async def blocking_wait() -> int:
            await asyncio.Event().wait()
            return 0

        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock(side_effect=OSError("Permission denied"))
            process.wait = AsyncMock(side_effect=blocking_wait)
            _configure_stream_mocks(process)
            mock_exec.return_value = process

            await installed_service.start_server()

            with pytest.raises(RuntimeError, match=ErrorCode.SERVER_STOP_FAILED):
                await installed_service.stop_server()

            assert installed_service.get_server_status().state == ServerState.RUNNING

    @pytest.mark.asyncio
    async def test_failed_stop_of_exited_process_returns_to_installed(
        self, installed_service: ServerService
    ) -> None:
        """A stop that fails because the process already exited leaves it stopped."""

        async def blocking_wait() -> int:
            await asyncio.Event().wait()
            return 0

        def send_signal(_: int) -> None:
            process.returncode = 3
            raise ProcessLookupError("process already exited")

        with (
            patch("asyncio.create_subprocess_exec") as mock_exec,
            patch("vintagestory_api.services.server._get_mod_service_module") as mock_get_module,
        ):
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock(side_effect=send_signal)
            process.wait = AsyncMock(side_effect=blocking_wait)
            _configure_stream_mocks(process)
            mock_exec.return_value = process

            await installed_service.start_server()

            with pytest.raises(RuntimeError, match=ErrorCode.SERVER_STOP_FAILED):
                await installed_service.stop_server()

            status = installed_service.get_server_status()
            assert status.state == ServerState.INSTALLED
            assert status.last_exit_code == 3
            assert installed_service._server_start_time is None
            mod_service = mock_get_module.return_value.get_mod_service.return_value
            mod_service.set_server_running.assert_called_with(False)

    @pytest.mark.asyncio
    async def test_process_exit_after_failed_stop_returns_to_installed(
        self, installed_service: ServerService
    ) -> None:
        """If the process exits after a failed stop, the monitor still settles the state."""
        exited = asyncio.Event()

        async def wait() -> int:
            await exited.wait()
            process.returncode = 0
            return 0

        def send_signal(_: int) -> None:
            exited.set()
            raise ProcessLookupError("process already exited")

        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock(side_effect=send_signal)
            process.wait = AsyncMock(side_effect=wait)
            _configure_stream_mocks(process)
            mock_exec.return_value = process

            await installed_service.start_server()
            monitor = installed_service._monitor_task
            assert monitor is not None
            await asyncio.sleep(0)  # Let the monitor reach its wait.

            with pytest.raises(RuntimeError, match=ErrorCode.SERVER_STOP_FAILED):
                await installed_service.stop_server()
            await monitor

            status = installed_service.get_server_status()
            assert status.state == ServerState.INSTALLED
            assert status.last_exit_code == 0


class TestRestartServer:
    """Tests for restart_server() method (Subtask 2.1, AC: 3)."""

    @pytest.mark.asyncio
    async def test_restart_server_when_running(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """restart_server() stops and starts when server is running."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        await installed_service.start_server()
        response = await installed_service.restart_server()

        assert response.action == LifecycleAction.RESTART
        assert response.previous_state == ServerState.RUNNING
        assert response.new_state == ServerState.RUNNING
        assert response.message == "Server restarted"

    @pytest.mark.asyncio
    async def test_restart_server_when_stopped(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """restart_server() starts server when not running."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        response = await installed_service.restart_server()

        assert response.action == LifecycleAction.RESTART
        assert response.previous_state == ServerState.INSTALLED
        assert response.new_state == ServerState.RUNNING

    @pytest.mark.asyncio
    async def test_restart_server_fails_when_not_installed(self, test_settings: Settings) -> None:
        """restart_server() raises error when server not installed."""
        service = ServerService(test_settings)

        with pytest.raises(RuntimeError) as exc_info:
            await service.restart_server()

        assert ErrorCode.SERVER_NOT_INSTALLED in str(exc_info.value)


class TestProcessMonitoring:
    """Tests for process monitoring and crash detection (Subtask 1.4, AC: 5)."""

    @pytest.mark.asyncio
    async def test_crash_detected_updates_state(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """Monitor task updates state when process crashes."""
        _, mock_process = mock_subprocess
        # Simulate crash with non-zero exit code
        mock_process.wait = AsyncMock(return_value=1)
        mock_process.returncode = 1

        await installed_service.start_server()

        # Let monitor task run
        await asyncio.sleep(0.1)

        status = installed_service.get_server_status()
        assert status.state == ServerState.INSTALLED
        assert status.last_exit_code == 1

    @pytest.mark.asyncio
    async def test_crash_records_exit_code(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """Monitor task records exit code on crash."""
        _, mock_process = mock_subprocess
        mock_process.wait = AsyncMock(return_value=137)  # Killed by SIGKILL
        mock_process.returncode = 137

        await installed_service.start_server()

        # Let monitor task run
        await asyncio.sleep(0.1)

        status = installed_service.get_server_status()
        assert status.last_exit_code == 137


class TestServerStatus:
    """Tests for get_server_status() method."""

    def test_status_not_installed(self, test_settings: Settings) -> None:
        """get_server_status() returns NOT_INSTALLED when no server files."""
        service = ServerService(test_settings)

        status = service.get_server_status()

        assert status.state == ServerState.NOT_INSTALLED
        assert status.version is None

    def test_status_installed_stopped(self, installed_service: ServerService) -> None:
        """get_server_status() returns INSTALLED when stopped."""
        status = installed_service.get_server_status()

        assert status.state == ServerState.INSTALLED
        assert status.version == "1.22.3"
        assert status.uptime_seconds is None

    @pytest.mark.asyncio
    async def test_status_running_has_uptime(self, installed_service: ServerService) -> None:
        """get_server_status() includes uptime when running."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None  # None = still running
            process.send_signal = MagicMock()
            process.kill = MagicMock()
            _configure_stream_mocks(process)

            # Block forever to simulate running process
            async def blocking_wait():
                await asyncio.sleep(100)
                return 0

            process.wait = AsyncMock(side_effect=blocking_wait)
            mock_exec.return_value = process

            await installed_service.start_server()

            # Wait a moment for uptime
            await asyncio.sleep(0.1)

            status = installed_service.get_server_status()
            assert status.state == ServerState.RUNNING
            assert status.uptime_seconds is not None
            assert status.uptime_seconds >= 0

    @pytest.mark.asyncio
    async def test_status_after_stop_has_exit_code(self, installed_service: ServerService) -> None:
        """get_server_status() includes exit code after stopping."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock()
            process.kill = MagicMock()
            _configure_stream_mocks(process)

            # Block forever for monitor
            async def blocking_wait():
                await asyncio.sleep(100)
                return 0

            process.wait = AsyncMock(side_effect=blocking_wait)
            mock_exec.return_value = process

            await installed_service.start_server()

            # For stop, wait should complete immediately
            async def stop_wait():
                process.returncode = 0
                return 0

            process.wait = AsyncMock(side_effect=stop_wait)

            await installed_service.stop_server()

            status = installed_service.get_server_status()
            assert status.state == ServerState.INSTALLED
            assert status.last_exit_code == 0


class TestConcurrentLifecycleOperations:
    """Tests for lifecycle lock preventing race conditions."""

    @pytest.mark.asyncio
    async def test_concurrent_starts_serialized(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """Concurrent start calls are serialized by lock."""
        _, mock_process = mock_subprocess

        # Add delay to start to simulate slow startup
        original_wait = mock_process.wait

        async def slow_start():
            await asyncio.sleep(0.1)
            return await original_wait()

        mock_process.wait = slow_start

        # Start concurrent operations
        results = await asyncio.gather(
            installed_service.start_server(),
            installed_service.start_server(),
            return_exceptions=True,
        )

        # One should succeed, one should fail with already running
        success_count = sum(1 for r in results if not isinstance(r, Exception))
        error_count = sum(1 for r in results if isinstance(r, RuntimeError))

        assert success_count == 1
        assert error_count == 1


class TestRestartPartialFailures:
    """Tests for restart partial failure scenarios."""

    @pytest.mark.asyncio
    async def test_restart_fails_when_stop_fails(self, installed_service: ServerService) -> None:
        """restart_server() raises SERVER_STOP_FAILED when stop encounters error."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock(side_effect=OSError("Permission denied"))
            process.kill = MagicMock()
            _configure_stream_mocks(process)

            # Block forever for monitor
            async def blocking_wait():
                await asyncio.sleep(100)
                return 0

            process.wait = AsyncMock(side_effect=blocking_wait)
            mock_exec.return_value = process

            # Start server first
            await installed_service.start_server()

            # Restart should fail during stop phase
            with pytest.raises(RuntimeError) as exc_info:
                await installed_service.restart_server()

            assert ErrorCode.SERVER_STOP_FAILED in str(exc_info.value)

    @pytest.mark.asyncio
    async def test_restart_fails_when_start_fails_after_stop(
        self, installed_service: ServerService
    ) -> None:
        """restart_server() raises SERVER_START_FAILED when start fails after stop."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock()
            process.kill = MagicMock()
            _configure_stream_mocks(process)

            # Block forever for monitor
            async def blocking_wait():
                await asyncio.sleep(100)
                return 0

            process.wait = AsyncMock(side_effect=blocking_wait)
            mock_exec.return_value = process

            # Start server first
            await installed_service.start_server()

            # For stop, wait should complete
            async def stop_wait():
                process.returncode = 0
                return 0

            process.wait = AsyncMock(side_effect=stop_wait)

            # Make subprocess creation fail for the restart's start phase
            mock_exec.side_effect = OSError("Cannot spawn process")

            # Restart should fail during start phase
            with pytest.raises(RuntimeError) as exc_info:
                await installed_service.restart_server()

            assert ErrorCode.SERVER_START_FAILED in str(exc_info.value)

    @pytest.mark.asyncio
    async def test_restart_from_starting_state(self, installed_service: ServerService) -> None:
        """restart_server() handles server in STARTING state correctly."""
        # Manually set state to STARTING (simulating startup in progress)
        installed_service._server_state = ServerState.STARTING

        # Create a mock process that appears to be starting
        mock_process = AsyncMock()
        mock_process.returncode = None  # Still running
        mock_process.send_signal = MagicMock()
        mock_process.kill = MagicMock()
        _configure_stream_mocks(mock_process)

        async def stop_wait():
            mock_process.returncode = 0
            return 0

        mock_process.wait = AsyncMock(side_effect=stop_wait)
        installed_service._process = mock_process

        with patch("asyncio.create_subprocess_exec") as mock_exec:
            new_process = AsyncMock()
            new_process.pid = 12346
            new_process.returncode = None
            new_process.send_signal = MagicMock()
            new_process.kill = MagicMock()
            _configure_stream_mocks(new_process)

            async def blocking_wait():
                try:
                    await asyncio.sleep(100)
                except asyncio.CancelledError:
                    pass
                return 0

            new_process.wait = AsyncMock(side_effect=blocking_wait)
            mock_exec.return_value = new_process

            # Should be able to restart even from STARTING state
            response = await installed_service.restart_server()

            assert response.action == LifecycleAction.RESTART
            assert response.new_state == ServerState.RUNNING

    @pytest.mark.asyncio
    async def test_restart_with_graceful_shutdown_timeout(
        self, installed_service: ServerService
    ) -> None:
        """restart_server() uses SIGKILL when graceful shutdown times out."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock()
            process.kill = MagicMock()
            _configure_stream_mocks(process)

            # Block forever for monitor
            async def blocking_wait():
                await asyncio.sleep(100)
                return 0

            process.wait = AsyncMock(side_effect=blocking_wait)
            mock_exec.return_value = process

            # Start server first
            await installed_service.start_server()

            # Simulate stop timeout - first call blocks, second completes after kill
            call_count = 0

            async def timeout_then_complete():
                nonlocal call_count
                call_count += 1
                if call_count == 1:
                    raise TimeoutError()  # First wait times out
                process.returncode = -9  # Killed
                return -9

            process.wait = AsyncMock(side_effect=timeout_then_complete)

            # Create new process for restart's start phase
            new_process = AsyncMock()
            new_process.pid = 12346
            new_process.returncode = None
            new_process.send_signal = MagicMock()
            new_process.kill = MagicMock()
            _configure_stream_mocks(new_process)

            async def new_blocking_wait():
                try:
                    await asyncio.sleep(100)
                except asyncio.CancelledError:
                    pass
                return 0

            new_process.wait = AsyncMock(side_effect=new_blocking_wait)
            mock_exec.return_value = new_process

            # Restart with short timeout
            response = await installed_service.restart_server(timeout=0.1)

            # Should have called kill on the original process
            process.kill.assert_called_once()
            assert response.action == LifecycleAction.RESTART

    @pytest.mark.asyncio
    async def test_restart_from_error_state(self, installed_service: ServerService) -> None:
        """restart_server() can recover from ERROR state."""
        # Set to ERROR state (simulating a previous failed operation)
        installed_service._server_state = ServerState.ERROR

        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock()
            process.kill = MagicMock()
            _configure_stream_mocks(process)

            async def blocking_wait():
                try:
                    await asyncio.sleep(100)
                except asyncio.CancelledError:
                    pass
                return 0

            process.wait = AsyncMock(side_effect=blocking_wait)
            mock_exec.return_value = process

            # Restart should succeed - server is installed, process is not running
            response = await installed_service.restart_server()

            assert response.action == LifecycleAction.RESTART
            assert response.new_state == ServerState.RUNNING


class TestModServiceIntegration:
    """Tests for integration between ServerService and ModService (Review Item #2)."""

    @pytest.mark.asyncio
    async def test_start_server_updates_mod_service_running_state(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """start_server() notifies mod service that server is running."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        with patch("vintagestory_api.services.server._get_mod_service_module") as mock_get_module:
            mock_mod_service = MagicMock()
            mock_module = MagicMock()
            mock_module.get_mod_service.return_value = mock_mod_service
            mock_get_module.return_value = mock_module

            await installed_service.start_server()

            mock_mod_service.set_server_running.assert_called_with(True)

    @pytest.mark.asyncio
    async def test_stop_server_updates_mod_service_running_state(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """stop_server() notifies mod service that server is stopped."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        await installed_service.start_server()

        with patch("vintagestory_api.services.server._get_mod_service_module") as mock_get_module:
            mock_mod_service = MagicMock()
            mock_module = MagicMock()
            mock_module.get_mod_service.return_value = mock_mod_service
            mock_get_module.return_value = mock_module

            await installed_service.stop_server()

            mock_mod_service.set_server_running.assert_called_with(False)

    @pytest.mark.asyncio
    async def test_restart_server_clears_pending_restart(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """restart_server() clears pending restart state after successful restart."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        with patch("vintagestory_api.services.server._get_mod_service_module") as mock_get_module:
            mock_restart_state = MagicMock()
            mock_mod_service = MagicMock()
            mock_module = MagicMock()
            mock_module.get_mod_service.return_value = mock_mod_service
            mock_module.get_restart_state.return_value = mock_restart_state
            mock_get_module.return_value = mock_module

            await installed_service.restart_server()

            mock_restart_state.clear_restart.assert_called_once()

    @pytest.mark.asyncio
    async def test_crash_updates_mod_service_running_state(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """When server crashes, mod service is notified server is not running."""
        _, mock_process = mock_subprocess
        # Simulate crash with non-zero exit code
        mock_process.wait = AsyncMock(return_value=1)
        mock_process.returncode = 1

        with patch("vintagestory_api.services.server._get_mod_service_module") as mock_get_module:
            mock_mod_service = MagicMock()
            mock_module = MagicMock()
            mock_module.get_mod_service.return_value = mock_mod_service
            mock_get_module.return_value = mock_module

            await installed_service.start_server()

            # Let monitor task run and detect the crash
            await asyncio.sleep(0.1)

            mock_mod_service.set_server_running.assert_called_with(False)

    @pytest.mark.asyncio
    async def test_mod_service_integration_graceful_when_unavailable(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """Server lifecycle operations succeed even when mod service unavailable."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        with patch("vintagestory_api.services.server._get_mod_service_module") as mock_get_module:
            # Simulate mod service not available
            mock_get_module.side_effect = ImportError("No mod service")

            # Should not raise - gracefully handle missing mod service
            response = await installed_service.start_server()

            assert response.new_state == ServerState.RUNNING


class TestLifecycleStateTransitions:
    """Tests for the state left behind by process exits and failed operations."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("returncode", "expected_event"),
        [
            (0, "server_exited_normally"),
            (1, "server_crashed"),
            (-9, "server_crashed"),
        ],
    )
    async def test_unrequested_exit_returns_to_installed(
        self,
        installed_service: ServerService,
        capsys: pytest.CaptureFixture[str],
        returncode: int,
        expected_event: str,
    ) -> None:
        """Monitor resets state itself when the process exits outside of a stop."""
        process = AsyncMock()
        process.wait = AsyncMock(return_value=returncode)
        installed_service._process = process
        installed_service._server_state = ServerState.RUNNING
        installed_service._server_start_time = 123.0

        with patch("vintagestory_api.services.server._get_mod_service_module") as mock_get_module:
            await installed_service._monitor_process()

        assert installed_service._server_state == ServerState.INSTALLED
        assert installed_service._last_exit_code == returncode
        assert installed_service._server_start_time is None
        mod_service = mock_get_module.return_value.get_mod_service.return_value
        mod_service.set_server_running.assert_called_once_with(False)
        assert expected_event in capsys.readouterr().out

    @pytest.mark.asyncio
    async def test_exit_during_stop_leaves_transition_to_stop(
        self, installed_service: ServerService
    ) -> None:
        """Monitor records the exit but does not take over a stop in progress."""
        process = AsyncMock()
        process.wait = AsyncMock(return_value=0)
        installed_service._process = process
        installed_service._server_state = ServerState.STOPPING
        installed_service._server_start_time = 123.0

        with patch("vintagestory_api.services.server._get_mod_service_module") as mock_get_module:
            await installed_service._monitor_process()

        assert installed_service._server_state == ServerState.STOPPING
        assert installed_service._last_exit_code == 0
        assert installed_service._server_start_time is None
        mock_get_module.assert_not_called()

    @pytest.mark.asyncio
    async def test_start_clears_previous_exit_code(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """A new run does not report the exit code of the previous one."""
        del mock_subprocess  # Fixture sets up mock, not inspected
        installed_service._last_exit_code = 137

        await installed_service.start_server()

        assert installed_service._last_exit_code is None

    @pytest.mark.asyncio
    async def test_failed_spawn_restores_installed_state(
        self, installed_service: ServerService
    ) -> None:
        """A process that cannot be spawned leaves the server stopped, with no monitor."""
        with (
            patch("asyncio.create_subprocess_exec", side_effect=OSError("Cannot spawn process")),
            patch("vintagestory_api.services.server._get_mod_service_module") as mock_get_module,
            pytest.raises(RuntimeError, match=ErrorCode.SERVER_START_FAILED),
        ):
            await installed_service.start_server()

        assert installed_service._server_state == ServerState.INSTALLED
        assert installed_service._server_start_time is None
        assert installed_service._monitor_task is None
        mock_get_module.assert_not_called()

    @pytest.mark.asyncio
    async def test_stop_cancels_background_tasks(self, installed_service: ServerService) -> None:
        """Stop does not leave the monitor or console readers running."""
        never = asyncio.Event()
        wait_calls = 0

        async def wait() -> int:
            nonlocal wait_calls
            wait_calls += 1
            if wait_calls == 1:  # The monitor's wait blocks until it is cancelled.
                await never.wait()
            process.returncode = 0
            return 0

        async def readline() -> bytes:
            await never.wait()
            return b""

        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = AsyncMock()
            process.pid = 12345
            process.returncode = None
            process.send_signal = MagicMock()
            process.wait = AsyncMock(side_effect=wait)
            _configure_stream_mocks(process)
            process.stdout.readline = AsyncMock(side_effect=readline)
            process.stderr.readline = AsyncMock(side_effect=readline)
            mock_exec.return_value = process

            await installed_service.start_server()
            await asyncio.sleep(0)  # Let the background tasks reach their blocking calls.
            monitor = installed_service._monitor_task
            stdout = installed_service._stdout_task
            stderr = installed_service._stderr_task
            assert monitor is not None and stdout is not None and stderr is not None
            assert not (monitor.done() or stdout.done() or stderr.done())

            await installed_service.stop_server()

        assert monitor.done() and stdout.done() and stderr.done()

    @pytest.mark.asyncio
    async def test_failed_restart_keeps_pending_restart(
        self, installed_service: ServerService
    ) -> None:
        """Pending mod changes still need a restart if the restart did not succeed."""
        with (
            patch("asyncio.create_subprocess_exec", side_effect=OSError("Cannot spawn process")),
            patch("vintagestory_api.services.server._get_mod_service_module") as mock_get_module,
            pytest.raises(RuntimeError, match=ErrorCode.SERVER_START_FAILED),
        ):
            await installed_service.restart_server()

        restart_state = mock_get_module.return_value.get_restart_state.return_value
        restart_state.clear_restart.assert_not_called()


# Placeholder player data (Story 22.1): documentation addresses only (RFC 5737).
_NAME = "ExamplePlayer"
_JOIN_LINE = b"18.11.2026 10:15:32 [Event] ExamplePlayer 203.0.113.5:42420 joins.\n"
_OTHER_JOIN_LINE = b"18.11.2026 10:15:32 [Event] AnotherPlayer 198.51.100.7:42420 joins.\n"
_TRACKED_JOIN = "18.11.2026 10:15:32 [Event] ExamplePlayer 203.0.113.5:42420 joins."


def _running_process() -> AsyncMock:
    """A fake game process whose monitor wait blocks until the test changes it."""

    async def blocking_wait() -> int:
        await asyncio.Event().wait()
        return 0

    process = AsyncMock()
    process.pid = 12345
    process.returncode = None
    process.send_signal = MagicMock()
    process.kill = MagicMock()
    process.wait = AsyncMock(side_effect=blocking_wait)
    _configure_stream_mocks(process)
    return process


def _let_process_exit(process: AsyncMock) -> None:
    """Make the next wait() return at once with the process exited."""

    async def exit_wait() -> int:
        process.returncode = 0
        return 0

    process.wait = AsyncMock(side_effect=exit_wait)


class TestPlayersOnline:
    """Players are counted while the game runs and reset on start, stop and exit (Story 22.1)."""

    @pytest.mark.asyncio
    async def test_players_counted_while_running(self, installed_service: ServerService) -> None:
        """Join lines from the game's stdout are counted (AC 1); no name is logged (AC 5)."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = _running_process()
            process.stdout.readline = AsyncMock(side_effect=[_JOIN_LINE, _OTHER_JOIN_LINE, b""])
            mock_exec.return_value = process

            with capture_logs() as logs:
                await installed_service.start_server()
                await asyncio.sleep(0.05)

                assert installed_service.players_online == 2

                _let_process_exit(process)
                await installed_service.stop_server()

            captured = repr(logs)
            for secret in ("ExamplePlayer", "AnotherPlayer", "203.0.113", "198.51.100"):
                assert secret not in captured

    @pytest.mark.asyncio
    async def test_start_resets_count(self, installed_service: ServerService) -> None:
        """No name from an earlier run survives a start (AC 3)."""
        installed_service._player_tracker.observe(_TRACKED_JOIN)
        assert installed_service._player_tracker.count == 1

        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = _running_process()
            mock_exec.return_value = process

            await installed_service.start_server()

            assert installed_service._player_tracker.count == 0
            assert installed_service.players_online == 0

            _let_process_exit(process)
            await installed_service.stop_server()

    @pytest.mark.asyncio
    async def test_start_cancels_previous_run_readers(
        self, installed_service: ServerService
    ) -> None:
        """A reader left from a run that exited by itself adds no name to the new run."""
        spawned = asyncio.Event()

        async def old_reader() -> None:
            # Still draining the old run's buffered lines when the new run spawns
            await spawned.wait()
            installed_service._player_tracker.observe(_TRACKED_JOIN)

        old_task = asyncio.create_task(old_reader())
        installed_service._stdout_task = old_task
        await asyncio.sleep(0)  # The old reader reaches its wait.

        process = _running_process()

        def spawn(*_args: object, **_kwargs: object) -> AsyncMock:
            spawned.set()
            return process

        with patch("asyncio.create_subprocess_exec", side_effect=spawn):
            await installed_service.start_server()
            await asyncio.sleep(0.05)

            assert old_task.cancelled()
            assert installed_service.players_online == 0

            _let_process_exit(process)
            await installed_service.stop_server()

    @pytest.mark.asyncio
    async def test_stop_resets_count(self, installed_service: ServerService) -> None:
        """A stop empties the set and players_online is None afterwards (AC 3)."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = _running_process()
            mock_exec.return_value = process

            await installed_service.start_server()
            installed_service._player_tracker.observe(_TRACKED_JOIN)
            assert installed_service.players_online == 1

            _let_process_exit(process)
            await installed_service.stop_server()

            assert installed_service._player_tracker.count == 0
            assert installed_service.players_online is None

    @pytest.mark.asyncio
    async def test_exit_resets_count(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """The game exiting by itself empties the set (AC 3)."""
        _, mock_process = mock_subprocess
        mock_process.wait = AsyncMock(return_value=1)
        mock_process.returncode = 1

        await installed_service.start_server()
        installed_service._player_tracker.observe(_TRACKED_JOIN)
        assert installed_service._player_tracker.count == 1

        await asyncio.sleep(0.1)

        assert installed_service.get_server_status().state == ServerState.INSTALLED
        assert installed_service._player_tracker.count == 0

    @pytest.mark.asyncio
    async def test_failed_stop_of_exited_process_resets_count(
        self, installed_service: ServerService
    ) -> None:
        """A stop that fails after the process has exited empties the set (AC 3)."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = _running_process()

            def send_signal(_: int) -> None:
                process.returncode = 3
                raise ProcessLookupError("process already exited")

            process.send_signal = MagicMock(side_effect=send_signal)
            mock_exec.return_value = process

            await installed_service.start_server()
            installed_service._player_tracker.observe(_TRACKED_JOIN)
            assert installed_service._player_tracker.count == 1

            with pytest.raises(RuntimeError, match=ErrorCode.SERVER_STOP_FAILED):
                await installed_service.stop_server()

            assert installed_service._player_tracker.count == 0
            assert installed_service.players_online is None

    @pytest.mark.asyncio
    async def test_failed_stop_of_live_process_keeps_count(
        self, installed_service: ServerService
    ) -> None:
        """A stop that could not signal a live process keeps its players."""
        with patch("asyncio.create_subprocess_exec") as mock_exec:
            process = _running_process()
            process.send_signal = MagicMock(side_effect=OSError("Permission denied"))
            mock_exec.return_value = process

            await installed_service.start_server()
            installed_service._player_tracker.observe(_TRACKED_JOIN)

            with pytest.raises(RuntimeError, match=ErrorCode.SERVER_STOP_FAILED):
                await installed_service.stop_server()

            assert installed_service.get_server_status().state == ServerState.RUNNING
            assert installed_service.players_online == 1

    @pytest.mark.asyncio
    async def test_restart_resets_count(
        self, installed_service: ServerService, mock_subprocess: tuple[MagicMock, AsyncMock]
    ) -> None:
        """A restart (stop then start) leaves the count at 0."""
        del mock_subprocess  # Fixture sets up mock, not inspected

        await installed_service.start_server()
        installed_service._player_tracker.observe(_TRACKED_JOIN)
        assert installed_service._player_tracker.count == 1

        await installed_service.restart_server()

        assert installed_service._player_tracker.count == 0


class _LiveProcess:
    """A stand-in for a running game process (Story 22.3)."""

    pid = 4242
    returncode: int | None = None


class TestScheduledRestartProperties:
    """game_running and lifecycle_busy, read by the scheduled restart (Story 22.3)."""

    async def test_game_running_false_without_a_process(
        self, installed_service: ServerService
    ) -> None:
        assert installed_service.game_running is False

    async def test_game_running_true_with_a_live_running_process(
        self, installed_service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(installed_service, "_process", _LiveProcess())
        monkeypatch.setattr(installed_service, "_server_state", ServerState.RUNNING)

        assert installed_service.game_running is True

    @pytest.mark.parametrize("state", [ServerState.STOPPING, ServerState.STARTING])
    async def test_game_running_false_while_in_transition(
        self,
        installed_service: ServerService,
        monkeypatch: pytest.MonkeyPatch,
        state: ServerState,
    ) -> None:
        monkeypatch.setattr(installed_service, "_process", _LiveProcess())
        monkeypatch.setattr(installed_service, "_server_state", state)

        assert installed_service.game_running is False

    async def test_game_running_false_after_the_process_exited(
        self, installed_service: ServerService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        exited = _LiveProcess()
        exited.returncode = 0
        monkeypatch.setattr(installed_service, "_process", exited)
        monkeypatch.setattr(installed_service, "_server_state", ServerState.RUNNING)

        assert installed_service.game_running is False

    async def test_lifecycle_busy_false_when_idle(self, installed_service: ServerService) -> None:
        assert installed_service.lifecycle_busy is False

    async def test_lifecycle_busy_while_the_lifecycle_lock_is_held(
        self, installed_service: ServerService
    ) -> None:
        async with installed_service._lifecycle_lock:
            assert installed_service.lifecycle_busy is True
        assert installed_service.lifecycle_busy is False

    async def test_lifecycle_busy_while_the_install_lock_is_held(
        self, installed_service: ServerService
    ) -> None:
        async with installed_service._install_lock:
            assert installed_service.lifecycle_busy is True
        assert installed_service.lifecycle_busy is False
