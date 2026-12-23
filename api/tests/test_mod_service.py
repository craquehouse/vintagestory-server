"""Integration tests for ModService orchestrator."""

import json
import zipfile
from collections.abc import Callable
from io import StringIO
from pathlib import Path
from typing import Any
from unittest.mock import patch

import pytest

from vintagestory_api.models.moddb import MOD_FIELDS, RELEASE_FIELDS, normalize_mod
from vintagestory_api.models.mods import ModInfo, ModLookupResponse
from vintagestory_api.services import mods as mods_module
from vintagestory_api.services.mod_api import CompatibilityStatus
from vintagestory_api.services.mod_state import ModStateManager
from vintagestory_api.services.mods import (
    InvalidSlugError,
    ModNotFoundError,
    ModService,
    get_mod_service,
    prepare_mod_files,
)
from vintagestory_api.services.pending_restart import PendingRestartState

FIXTURES = Path(__file__).parent / "fixtures" / "moddb"


def all_null_mod() -> dict[str, object]:
    """A mod entry with null in every field the API reads (Story 17.1).

    Built from the normalizer's field tables, so a field added there is covered here.
    It has one all-null release (a lookup needs one) and `tags` `[None, "Utility"]`.
    """
    mod: dict[str, object] = {field: None for field in MOD_FIELDS}
    mod["releases"] = [{field: None for field in RELEASE_FIELDS}]
    mod["tags"] = [None, "Utility"]
    return mod


def create_mod_zip(
    zip_path: Path,
    modinfo: dict[str, object],
) -> None:
    """Helper to create a test mod zip file."""
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("modinfo.json", json.dumps(modinfo))


@pytest.fixture
def temp_dirs(tmp_path: Path) -> tuple[Path, Path]:
    """Create temporary state and mods directories."""
    state_dir = tmp_path / "state"
    mods_dir = tmp_path / "mods"
    state_dir.mkdir(parents=True)
    mods_dir.mkdir(parents=True)
    return state_dir, mods_dir


@pytest.fixture
def restart_state() -> PendingRestartState:
    """Create a PendingRestartState instance."""
    return PendingRestartState()


@pytest.fixture
def mod_service(
    temp_dirs: tuple[Path, Path],
    restart_state: PendingRestartState,
) -> ModService:
    """Create a ModService with test directories."""
    state_dir, mods_dir = temp_dirs
    return ModService(
        state_dir=state_dir,
        mods_dir=mods_dir,
        restart_state=restart_state,
    )


class TestModServiceInit:
    """Tests for ModService initialization."""

    def test_creates_with_directories(
        self, temp_dirs: tuple[Path, Path], restart_state: PendingRestartState
    ) -> None:
        """ModService initializes with correct directories."""
        state_dir, mods_dir = temp_dirs
        service = ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            restart_state=restart_state,
        )
        assert service.state_manager.state_dir == state_dir
        assert service.state_manager.mods_dir == mods_dir

    def test_cache_eviction_property(
        self, temp_dirs: tuple[Path, Path], restart_state: PendingRestartState
    ) -> None:
        """cache_eviction property returns CacheEvictionService instance."""
        from vintagestory_api.services.cache_eviction import CacheEvictionService

        state_dir, mods_dir = temp_dirs
        service = ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            restart_state=restart_state,
        )
        assert isinstance(service.cache_eviction, CacheEvictionService)

    @pytest.mark.asyncio
    async def test_close_when_api_client_exists(
        self, temp_dirs: tuple[Path, Path], restart_state: PendingRestartState
    ) -> None:
        """close() closes api_client when it has been initialized."""
        state_dir, mods_dir = temp_dirs
        service = ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            restart_state=restart_state,
        )

        # Access api_client property to initialize it
        _ = service.api_client

        # Close should succeed and clean up the client
        await service.close()

        # After close, the client should be None
        assert service._mod_api_client is None  # pyright: ignore[reportPrivateUsage]

    @pytest.mark.asyncio
    async def test_close_when_api_client_not_initialized(
        self, temp_dirs: tuple[Path, Path], restart_state: PendingRestartState
    ) -> None:
        """close() succeeds even when api_client was never initialized."""
        state_dir, mods_dir = temp_dirs
        service = ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            restart_state=restart_state,
        )

        # Close should succeed without error
        await service.close()


class TestModServiceListMods:
    """Tests for list_mods() function."""

    def test_list_mods_empty_initially(self, mod_service: ModService) -> None:
        """list_mods() returns empty list when no mods installed."""
        mods = mod_service.list_mods()
        assert mods == []

    def test_list_mods_returns_installed_mods(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """list_mods() returns all installed mods with metadata."""
        _, mods_dir = temp_dirs
        create_mod_zip(
            mods_dir / "testmod_1.0.0.zip",
            {"modid": "testmod", "name": "Test Mod", "version": "1.0.0"},
        )
        create_mod_zip(
            mods_dir / "othermod_2.0.0.zip",
            {"modid": "othermod", "name": "Other Mod", "version": "2.0.0"},
        )

        # Sync state with disk
        mod_service.state_manager.sync_state_with_disk()

        mods = mod_service.list_mods()

        assert len(mods) == 2
        slugs = {m.slug for m in mods}
        assert slugs == {"testmod", "othermod"}

    def test_list_mods_includes_metadata(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """list_mods() includes full metadata in ModInfo objects."""
        _, mods_dir = temp_dirs
        create_mod_zip(
            mods_dir / "richmod_1.0.0.zip",
            {
                "modid": "richmod",
                "name": "Rich Mod",
                "version": "1.0.0",
                "authors": ["Author1", "Author2"],
                "description": "A rich test mod",
            },
        )

        mod_service.state_manager.sync_state_with_disk()

        mods = mod_service.list_mods()

        assert len(mods) == 1
        mod = mods[0]
        assert isinstance(mod, ModInfo)
        assert mod.slug == "richmod"
        assert mod.name == "Rich Mod"
        assert mod.version == "1.0.0"
        assert mod.authors == ["Author1", "Author2"]
        assert mod.description == "A rich test mod"

    def test_list_mods_fallback_when_no_cached_metadata(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """list_mods() uses slug as name fallback when metadata cache is missing."""
        import shutil

        state_dir, mods_dir = temp_dirs
        create_mod_zip(
            mods_dir / "testmod_1.0.0.zip",
            {"modid": "testmod", "name": "Test Mod", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()

        # Delete the cached metadata to simulate missing cache
        cache_dir = state_dir / "mods" / "testmod"
        if cache_dir.exists():
            shutil.rmtree(cache_dir)

        mods = mod_service.list_mods()

        assert len(mods) == 1
        mod = mods[0]
        assert mod.slug == "testmod"
        assert mod.name == "testmod"  # Should use slug as fallback
        assert mod.authors == []  # Empty list when no metadata
        assert mod.description is None


class TestModServiceGetMod:
    """Tests for get_mod() function."""

    def test_get_mod_returns_none_for_unknown(self, mod_service: ModService) -> None:
        """get_mod() returns None for unknown slug."""
        result = mod_service.get_mod("nonexistent")
        assert result is None

    def test_get_mod_returns_mod_info(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """get_mod() returns ModInfo for known slug."""
        _, mods_dir = temp_dirs
        create_mod_zip(
            mods_dir / "findme_1.0.0.zip",
            {"modid": "findme", "name": "Find Me", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()

        result = mod_service.get_mod("findme")

        assert result is not None
        assert isinstance(result, ModInfo)
        assert result.slug == "findme"
        assert result.name == "Find Me"

    def test_get_mod_fallback_when_no_cached_metadata(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """get_mod() uses slug as name fallback when metadata cache is missing."""
        import shutil

        state_dir, mods_dir = temp_dirs
        create_mod_zip(
            mods_dir / "testmod_1.0.0.zip",
            {"modid": "testmod", "name": "Test Mod", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()

        # Delete the cached metadata
        cache_dir = state_dir / "mods" / "testmod"
        if cache_dir.exists():
            shutil.rmtree(cache_dir)

        result = mod_service.get_mod("testmod")

        assert result is not None
        assert result.slug == "testmod"
        assert result.name == "testmod"  # Should use slug as fallback
        assert result.authors == []  # Empty list when no metadata
        assert result.description is None


class TestModServiceEnableMod:
    """Tests for enable_mod() function."""

    def test_enable_mod_removes_disabled_suffix(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """enable_mod() renames .zip.disabled to .zip."""
        _, mods_dir = temp_dirs

        # Create a disabled mod
        zip_path = mods_dir / "disabledmod_1.0.0.zip"
        create_mod_zip(
            zip_path,
            {"modid": "disabledmod", "name": "Disabled Mod", "version": "1.0.0"},
        )
        disabled_path = mods_dir / "disabledmod_1.0.0.zip.disabled"
        zip_path.rename(disabled_path)

        mod_service.state_manager.sync_state_with_disk()

        # Enable the mod
        mod_service.enable_mod("disabledmod")

        # File should be renamed back to .zip
        assert (mods_dir / "disabledmod_1.0.0.zip").exists()
        assert not disabled_path.exists()

    def test_enable_mod_updates_state(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """enable_mod() updates mod state to enabled=True."""
        _, mods_dir = temp_dirs

        zip_path = mods_dir / "enableme_1.0.0.zip"
        create_mod_zip(
            zip_path,
            {"modid": "enableme", "name": "Enable Me", "version": "1.0.0"},
        )
        zip_path.rename(mods_dir / "enableme_1.0.0.zip.disabled")

        mod_service.state_manager.sync_state_with_disk()
        disabled_state = mod_service.state_manager.get_mod("enableme_1.0.0.zip.disabled")
        assert disabled_state is not None
        assert disabled_state.enabled is False

        mod_service.enable_mod("enableme")

        # State should reflect new filename and enabled status
        new_state = mod_service.state_manager.get_mod("enableme_1.0.0.zip")
        assert new_state is not None
        assert new_state.enabled is True

    def test_enable_mod_sets_pending_restart(
        self,
        mod_service: ModService,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> None:
        """enable_mod() triggers pending restart when server is running."""
        _, mods_dir = temp_dirs

        zip_path = mods_dir / "restartmod_1.0.0.zip"
        create_mod_zip(
            zip_path,
            {"modid": "restartmod", "name": "Restart Mod", "version": "1.0.0"},
        )
        zip_path.rename(mods_dir / "restartmod_1.0.0.zip.disabled")

        mod_service.state_manager.sync_state_with_disk()

        # Simulate server running
        mod_service.set_server_running(True)

        mod_service.enable_mod("restartmod")

        assert restart_state.pending_restart is True
        assert len(restart_state.pending_changes) == 1
        assert "restartmod" in restart_state.pending_changes[0]

    def test_enable_already_enabled_mod_no_op(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """enable_mod() on already enabled mod returns success with no state change."""
        _, mods_dir = temp_dirs

        create_mod_zip(
            mods_dir / "alreadyenabled_1.0.0.zip",
            {"modid": "alreadyenabled", "name": "Already Enabled", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()

        # Should return success (idempotent)
        result = mod_service.enable_mod("alreadyenabled")

        assert result.slug == "alreadyenabled"
        assert result.enabled is True
        assert result.pending_restart is False  # No change, no restart needed

        state = mod_service.state_manager.get_mod("alreadyenabled_1.0.0.zip")
        assert state is not None
        assert state.enabled is True

    def test_enable_mod_returns_result(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """enable_mod() returns EnableResult with correct values."""
        _, mods_dir = temp_dirs

        zip_path = mods_dir / "resultmod_1.0.0.zip"
        create_mod_zip(
            zip_path,
            {"modid": "resultmod", "name": "Result Mod", "version": "1.0.0"},
        )
        zip_path.rename(mods_dir / "resultmod_1.0.0.zip.disabled")

        mod_service.state_manager.sync_state_with_disk()

        result = mod_service.enable_mod("resultmod")

        assert result.slug == "resultmod"
        assert result.enabled is True
        assert result.pending_restart is False  # Server not running

    def test_enable_unknown_mod_raises(self, mod_service: ModService) -> None:
        """enable_mod() raises for unknown mod slug."""
        from vintagestory_api.services.mods import ModNotFoundError

        with pytest.raises(ModNotFoundError):
            mod_service.enable_mod("nonexistent")


class TestModServiceDisableMod:
    """Tests for disable_mod() function."""

    def test_disable_mod_adds_disabled_suffix(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """disable_mod() renames .zip to .zip.disabled."""
        _, mods_dir = temp_dirs

        create_mod_zip(
            mods_dir / "tobedisabled_1.0.0.zip",
            {"modid": "tobedisabled", "name": "To Be Disabled", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()

        mod_service.disable_mod("tobedisabled")

        # File should be renamed
        assert (mods_dir / "tobedisabled_1.0.0.zip.disabled").exists()
        assert not (mods_dir / "tobedisabled_1.0.0.zip").exists()

    def test_disable_mod_updates_state(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """disable_mod() updates mod state to enabled=False."""
        _, mods_dir = temp_dirs

        create_mod_zip(
            mods_dir / "disableme_1.0.0.zip",
            {"modid": "disableme", "name": "Disable Me", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()
        enabled_state = mod_service.state_manager.get_mod("disableme_1.0.0.zip")
        assert enabled_state is not None
        assert enabled_state.enabled is True

        mod_service.disable_mod("disableme")

        new_state = mod_service.state_manager.get_mod("disableme_1.0.0.zip.disabled")
        assert new_state is not None
        assert new_state.enabled is False

    def test_disable_mod_sets_pending_restart(
        self,
        mod_service: ModService,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> None:
        """disable_mod() triggers pending restart when server is running."""
        _, mods_dir = temp_dirs

        create_mod_zip(
            mods_dir / "disablerestartmod_1.0.0.zip",
            {"modid": "disablerestartmod", "name": "Disable Restart Mod", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()
        mod_service.set_server_running(True)

        mod_service.disable_mod("disablerestartmod")

        assert restart_state.pending_restart is True
        assert "disablerestartmod" in restart_state.pending_changes[0]

    def test_disable_already_disabled_mod_no_op(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """disable_mod() on already disabled mod returns success with no state change."""
        _, mods_dir = temp_dirs

        zip_path = mods_dir / "alreadydisabled_1.0.0.zip"
        create_mod_zip(
            zip_path,
            {"modid": "alreadydisabled", "name": "Already Disabled", "version": "1.0.0"},
        )
        zip_path.rename(mods_dir / "alreadydisabled_1.0.0.zip.disabled")

        mod_service.state_manager.sync_state_with_disk()

        # Should return success (idempotent)
        result = mod_service.disable_mod("alreadydisabled")

        assert result.slug == "alreadydisabled"
        assert result.enabled is False
        assert result.pending_restart is False  # No change, no restart needed

        state = mod_service.state_manager.get_mod("alreadydisabled_1.0.0.zip.disabled")
        assert state is not None
        assert state.enabled is False

    def test_disable_mod_returns_result(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """disable_mod() returns DisableResult with correct values."""
        _, mods_dir = temp_dirs

        create_mod_zip(
            mods_dir / "disableresultmod_1.0.0.zip",
            {"modid": "disableresultmod", "name": "Disable Result Mod", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()

        result = mod_service.disable_mod("disableresultmod")

        assert result.slug == "disableresultmod"
        assert result.enabled is False
        assert result.pending_restart is False  # Server not running

    def test_disable_unknown_mod_raises(self, mod_service: ModService) -> None:
        """disable_mod() raises for unknown mod slug."""
        from vintagestory_api.services.mods import ModNotFoundError

        with pytest.raises(ModNotFoundError):
            mod_service.disable_mod("nonexistent")


class TestModServiceRemoveMod:
    """Tests for remove_mod() function."""

    def test_remove_mod_deletes_enabled_mod(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """remove_mod() deletes an enabled mod file and removes from state."""
        _, mods_dir = temp_dirs

        create_mod_zip(
            mods_dir / "removemod_1.0.0.zip",
            {"modid": "removemod", "name": "Remove Mod", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()

        # Verify mod exists before removal
        assert (mods_dir / "removemod_1.0.0.zip").exists()
        assert mod_service.get_mod("removemod") is not None

        result = mod_service.remove_mod("removemod")

        # File should be deleted
        assert not (mods_dir / "removemod_1.0.0.zip").exists()

        # Mod should be removed from state
        assert mod_service.get_mod("removemod") is None

        # Result should have correct values
        assert result.slug == "removemod"
        assert result.pending_restart is False

    def test_remove_mod_deletes_disabled_mod(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """remove_mod() deletes a disabled mod file and removes from state."""
        _, mods_dir = temp_dirs

        zip_path = mods_dir / "removedisabled_1.0.0.zip"
        create_mod_zip(
            zip_path,
            {"modid": "removedisabled", "name": "Remove Disabled", "version": "1.0.0"},
        )
        # Rename to disabled
        zip_path.rename(mods_dir / "removedisabled_1.0.0.zip.disabled")

        mod_service.state_manager.sync_state_with_disk()

        # Verify disabled mod exists
        assert (mods_dir / "removedisabled_1.0.0.zip.disabled").exists()

        result = mod_service.remove_mod("removedisabled")

        # File should be deleted
        assert not (mods_dir / "removedisabled_1.0.0.zip.disabled").exists()

        # Mod should be removed from state
        assert mod_service.get_mod("removedisabled") is None
        assert result.slug == "removedisabled"

    def test_remove_mod_sets_pending_restart(
        self,
        mod_service: ModService,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> None:
        """remove_mod() triggers pending restart when server is running."""
        _, mods_dir = temp_dirs

        create_mod_zip(
            mods_dir / "removerestartmod_1.0.0.zip",
            {"modid": "removerestartmod", "name": "Remove Restart Mod", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()
        mod_service.set_server_running(True)

        result = mod_service.remove_mod("removerestartmod")

        assert result.pending_restart is True
        assert restart_state.pending_restart is True
        assert "removerestartmod" in restart_state.pending_changes[0]

    def test_remove_mod_unknown_raises(self, mod_service: ModService) -> None:
        """remove_mod() raises for unknown mod slug."""
        with pytest.raises(ModNotFoundError):
            mod_service.remove_mod("nonexistent")

    def test_remove_mod_cleans_up_cached_metadata(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """remove_mod() deletes cached metadata directory."""
        state_dir, mods_dir = temp_dirs

        create_mod_zip(
            mods_dir / "removecache_1.0.0.zip",
            {"modid": "removecache", "name": "Remove Cache", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()

        # Verify cached metadata exists (created by import_mod)
        cache_dir = state_dir / "mods" / "removecache"
        assert cache_dir.exists()

        mod_service.remove_mod("removecache")

        # Cache directory should be deleted
        assert not cache_dir.exists()

    def test_remove_mod_handles_already_deleted_file(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """remove_mod() succeeds even if file was already deleted from disk."""
        _, mods_dir = temp_dirs

        create_mod_zip(
            mods_dir / "deletedfile_1.0.0.zip",
            {"modid": "deletedfile", "name": "Deleted File", "version": "1.0.0"},
        )

        mod_service.state_manager.sync_state_with_disk()

        # Manually delete the file (simulating external deletion)
        (mods_dir / "deletedfile_1.0.0.zip").unlink()

        # Should succeed - just removes from state
        result = mod_service.remove_mod("deletedfile")

        assert result.slug == "deletedfile"
        assert mod_service.get_mod("deletedfile") is None


# --- Task 7: FastAPI integration tests ---


class TestGetModServiceDependency:
    """Tests for get_mod_service() dependency injection."""

    def test_get_mod_service_returns_singleton(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """get_mod_service() returns same instance on repeated calls."""
        import vintagestory_api.services.mods as mods_module

        # No service yet; monkeypatch puts the old one back, so none stays for the next test
        monkeypatch.setattr(mods_module, "_mod_service", None)

        with patch.object(mods_module, "Settings") as mock_settings:
            # The active world (main) reads vsmanager_dir and data_dir/serverdata
            mock_settings.return_value.vsmanager_dir = Path("/tmp/test-state")
            mock_settings.return_value.data_dir = Path("/tmp/test-mods")

            service1 = get_mod_service()
            service2 = get_mod_service()

            assert service1 is service2

    def test_get_mod_service_uses_settings_paths(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """get_mod_service() uses paths from Settings."""
        import vintagestory_api.services.mods as mods_module

        # No service yet; monkeypatch puts the old one back, so none stays for the next test
        monkeypatch.setattr(mods_module, "_mod_service", None)

        custom_state = tmp_path / "custom" / "state"
        custom_serverdata = tmp_path / "custom" / "serverdata"
        custom_cache = tmp_path / "custom" / "cache"

        with patch.object(mods_module, "Settings") as mock_settings:
            # The active world (main): its state is vsmanager/worlds/main, its data
            # data_dir/serverdata
            mock_settings.return_value.vsmanager_dir = custom_state.parent
            mock_settings.return_value.data_dir = custom_serverdata.parent
            mock_settings.return_value.cache_dir = custom_cache

            service = get_mod_service()

            assert service.state_manager.state_dir == custom_state.parent / "worlds" / "main"
            assert service.state_manager.mods_dir == custom_serverdata / "Mods"

    def test_get_mod_service_repairs_fallback_entries_after_loading(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Mods imported with fallback metadata by older builds are re-read at startup."""
        import vintagestory_api.services.mods as mods_module

        calls: list[str] = []

        def load(self: ModStateManager) -> None:
            calls.append("load")

        def repair(self: ModStateManager) -> list[str]:
            calls.append("repair")
            return []

        monkeypatch.setattr(mods_module, "_mod_service", None)
        monkeypatch.setattr(ModStateManager, "load", load)
        monkeypatch.setattr(ModStateManager, "repair_fallback_entries", repair)

        with patch.object(mods_module, "Settings") as mock_settings:
            mock_settings.return_value.vsmanager_dir = tmp_path / "vsmanager"
            mock_settings.return_value.data_dir = tmp_path
            mock_settings.return_value.cache_dir = tmp_path / "cache"

            get_mod_service()

        assert calls == ["load", "repair"]

    @pytest.mark.asyncio
    async def test_service_client_calls_the_given_mod_db_url(
        self, temp_dirs: tuple[Path, Path], restart_state: PendingRestartState
    ) -> None:
        """Story 20.6: the service builds its client on VS_MOD_DB_URL (Epic 20 ADR-9)."""
        import respx
        from httpx import Response

        state_dir, mods_dir = temp_dirs
        service = ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            restart_state=restart_state,
            mod_db_url="https://mirror.example",
        )

        with respx.mock(assert_all_mocked=True) as mock:
            route = mock.get("https://mirror.example/api/mod/smithingplus").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": SMITHINGPLUS_MOD})
            )
            await service.api_client.get_mod("smithingplus")

        assert route.call_count == 1
        await service.api_client.close()

    @pytest.mark.asyncio
    async def test_get_mod_service_uses_vs_mod_db_url(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Story 20.6: get_mod_service() passes the setting to the service it builds."""
        import respx
        from httpx import Response

        monkeypatch.setattr(mods_module, "_mod_service", None)
        monkeypatch.setenv("VS_DATA_DIR", str(tmp_path / "data"))
        monkeypatch.setenv("VS_MOD_DB_URL", "https://mirror.example")

        service = get_mod_service()

        with respx.mock(assert_all_mocked=True) as mock:
            route = mock.get("https://mirror.example/api/mod/smithingplus").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": SMITHINGPLUS_MOD})
            )
            await service.api_client.get_mod("smithingplus")

        assert route.call_count == 1
        await service.api_client.close()


# --- Tests for ModService.install_mod ---


SMITHINGPLUS_MOD = {
    "modid": 2655,
    "name": "Smithing Plus",
    "urlalias": "smithingplus",
    "author": "jayu",
    "releases": [
        {
            "releaseid": 27001,
            "modversion": "1.8.3",
            "filename": "smithingplus_1.8.3.zip",
            "fileid": 59176,
            "downloads": 49726,
            "tags": ["1.21.0", "1.21.1", "1.21.2", "1.21.3"],
        },
        {
            "releaseid": 26543,
            "modversion": "1.8.2",
            "filename": "smithingplus_1.8.2.zip",
            "fileid": 57894,
            "downloads": 31245,
            "tags": ["1.21.0", "1.21.1"],
        },
    ],
}


class TestModServiceInstallMod:
    """Integration tests for ModService.install_mod()."""

    @pytest.fixture
    def install_service(
        self,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> ModService:
        """Create a ModService with cache directory for install tests."""
        state_dir, mods_dir = temp_dirs
        cache_dir = state_dir.parent / "cache"
        cache_dir.mkdir(parents=True, exist_ok=True)

        return ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            cache_dir=cache_dir,
            restart_state=restart_state,
            game_version="1.21.3",
        )

    @pytest.mark.asyncio
    async def test_install_mod_latest_version(
        self, install_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """install_mod() downloads and installs latest version."""
        import respx
        from httpx import Response

        _state_dir, mods_dir = temp_dirs

        # Create fake mod zip content with modinfo.json
        mod_zip_content = create_mod_zip_bytes(
            {"modid": "smithingplus", "name": "Smithing Plus", "version": "1.8.3"}
        )

        with respx.mock:
            # Mock mod lookup
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": SMITHINGPLUS_MOD},
                )
            )

            # Mock file download
            respx.get("https://mods.vintagestory.at/download?fileid=59176").mock(
                return_value=Response(200, content=mod_zip_content)
            )

            result = await install_service.install_mod("smithingplus")

        assert result.success is True
        assert result.version == "1.8.3"
        assert result.filename == "smithingplus_1.8.3.zip"
        assert result.slug == "smithingplus"
        assert result.compatibility == "compatible"  # 1.21.3 in tags

        # Verify file exists in mods directory
        assert (mods_dir / "smithingplus_1.8.3.zip").exists()

        # Verify state was updated
        mod_state = install_service.state_manager.get_mod_by_slug("smithingplus")
        assert mod_state is not None
        assert mod_state.version == "1.8.3"
        assert mod_state.enabled is True
        assert mod_state.source == "moddb"  # Epic 28 ADR-1

    @pytest.mark.asyncio
    async def test_install_mod_reads_capitalized_modinfo_keys(
        self, install_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """An archive whose modinfo.json says "ModID"/"Version" installs under its real
        mod ID and version, not the filename and "unknown" (VSS-0jl)."""
        import respx
        from httpx import Response

        mod_zip_content = create_mod_zip_bytes(
            {"ModID": "smithingplus", "Name": "Smithing Plus", "Version": "1.8.3"}
        )

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": SMITHINGPLUS_MOD})
            )
            respx.get("https://mods.vintagestory.at/download?fileid=59176").mock(
                return_value=Response(200, content=mod_zip_content)
            )

            result = await install_service.install_mod("smithingplus")

        assert result.slug == "smithingplus"
        mod_state = install_service.state_manager.get_mod_by_slug("smithingplus")
        assert mod_state is not None
        assert mod_state.version == "1.8.3"
        cached = install_service.state_manager.get_cached_metadata("smithingplus", "1.8.3")
        assert cached is not None

    @pytest.mark.asyncio
    async def test_install_mod_temp_file_does_not_clobber_same_stem_file(
        self, install_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """install_mod() stages its copy under name + ".vsm-tmp", not a suffix swap."""
        import respx
        from httpx import Response

        _state_dir, mods_dir = temp_dirs
        mods_dir.mkdir(parents=True, exist_ok=True)
        unrelated = mods_dir / "smithingplus_1.8.3.tmp"
        unrelated.write_bytes(b"not ours")
        mod_zip_content = create_mod_zip_bytes(
            {"modid": "smithingplus", "name": "Smithing Plus", "version": "1.8.3"}
        )

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": SMITHINGPLUS_MOD})
            )
            respx.get("https://mods.vintagestory.at/download?fileid=59176").mock(
                return_value=Response(200, content=mod_zip_content)
            )

            await install_service.install_mod("smithingplus")

        assert unrelated.read_bytes() == b"not ours"
        assert (mods_dir / "smithingplus_1.8.3.zip").exists()
        # No working file is left after a successful install (Story 19.4)
        assert list(mods_dir.glob("*.vsm-*")) == []

    @pytest.mark.asyncio
    async def test_install_mod_specific_version(
        self, install_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """install_mod() installs specific version when requested."""
        import respx
        from httpx import Response

        _, _mods_dir = temp_dirs

        mod_zip_content = create_mod_zip_bytes(
            {"modid": "smithingplus", "name": "Smithing Plus", "version": "1.8.2"}
        )

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": SMITHINGPLUS_MOD},
                )
            )

            respx.get("https://mods.vintagestory.at/download?fileid=57894").mock(
                return_value=Response(200, content=mod_zip_content)
            )

            result = await install_service.install_mod("smithingplus", version="1.8.2")

        assert result.success is True
        assert result.version == "1.8.2"
        assert result.filename == "smithingplus_1.8.2.zip"
        assert result.compatibility == "not_verified"  # 1.21.3 not in 1.8.2 tags

    @pytest.mark.asyncio
    async def test_install_mod_from_url(
        self, install_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """install_mod() works with full URL input."""
        import respx
        from httpx import Response

        mod_zip_content = create_mod_zip_bytes(
            {"modid": "smithingplus", "name": "Smithing Plus", "version": "1.8.3"}
        )

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": SMITHINGPLUS_MOD},
                )
            )

            respx.get("https://mods.vintagestory.at/download?fileid=59176").mock(
                return_value=Response(200, content=mod_zip_content)
            )

            result = await install_service.install_mod("https://mods.vintagestory.at/smithingplus")

        assert result.success is True
        assert result.slug == "smithingplus"

    @pytest.mark.asyncio
    async def test_install_mod_already_installed(
        self, install_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """install_mod() raises error for already installed mod."""
        from vintagestory_api.services.mods import ModAlreadyInstalledError

        _, mods_dir = temp_dirs

        # Pre-install the mod
        create_mod_zip(
            mods_dir / "smithingplus_1.8.0.zip",
            {"modid": "smithingplus", "name": "Smithing Plus", "version": "1.8.0"},
        )
        install_service.state_manager.sync_state_with_disk()

        with pytest.raises(ModAlreadyInstalledError) as exc_info:
            await install_service.install_mod("smithingplus")

        assert exc_info.value.slug == "smithingplus"
        assert exc_info.value.current_version == "1.8.0"

    @pytest.mark.asyncio
    async def test_install_mod_not_found(self, install_service: ModService) -> None:
        """install_mod() raises error for missing mod."""
        import respx
        from httpx import Response

        from vintagestory_api.services.mod_api import ModNotFoundError

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/nonexistent").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "404", "mod": None},
                )
            )

            with pytest.raises(ModNotFoundError) as exc_info:
                await install_service.install_mod("nonexistent")

            assert exc_info.value.slug == "nonexistent"

    @pytest.mark.asyncio
    async def test_install_mod_sets_pending_restart(
        self,
        install_service: ModService,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> None:
        """install_mod() triggers pending restart when server is running."""
        import respx
        from httpx import Response

        mod_zip_content = create_mod_zip_bytes(
            {"modid": "smithingplus", "name": "Smithing Plus", "version": "1.8.3"}
        )

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": SMITHINGPLUS_MOD},
                )
            )

            respx.get("https://mods.vintagestory.at/download?fileid=59176").mock(
                return_value=Response(200, content=mod_zip_content)
            )

            # Simulate server running
            install_service.set_server_running(True)

            result = await install_service.install_mod("smithingplus")

        assert result.pending_restart is True
        assert restart_state.pending_restart is True
        assert "smithingplus" in restart_state.pending_changes[0]

    @pytest.mark.asyncio
    async def test_install_mod_cleans_up_on_import_failure(
        self, install_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """install_mod() cleans up mod file if import or state save fails."""
        import respx
        from httpx import Response

        _, mods_dir = temp_dirs

        mod_zip_content = create_mod_zip_bytes(
            {"modid": "smithingplus", "name": "Smithing Plus", "version": "1.8.3"}
        )

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": SMITHINGPLUS_MOD},
                )
            )

            respx.get("https://mods.vintagestory.at/download?fileid=59176").mock(
                return_value=Response(200, content=mod_zip_content)
            )

            # Mock state manager save to fail
            with patch.object(
                install_service.state_manager, "save", side_effect=OSError("Disk full")
            ):
                with pytest.raises(OSError, match="Disk full"):
                    await install_service.install_mod("smithingplus")

        # Verify mod file was cleaned up (not left orphaned)
        assert not (mods_dir / "smithingplus_1.8.3.zip").exists()

        # Verify no state was persisted
        assert install_service.state_manager.get_mod_by_slug("smithingplus") is None

    @pytest.mark.asyncio
    async def test_install_mod_handles_copy_failure(
        self, install_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """install_mod() cleans up temp file if copy fails (e.g., disk full)."""
        import shutil

        import respx
        from httpx import Response

        _, mods_dir = temp_dirs

        mod_zip_content = create_mod_zip_bytes(
            {"modid": "smithingplus", "name": "Smithing Plus", "version": "1.8.3"}
        )

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": SMITHINGPLUS_MOD},
                )
            )

            respx.get("https://mods.vintagestory.at/download?fileid=59176").mock(
                return_value=Response(200, content=mod_zip_content)
            )

            # Mock shutil.copy2 to simulate disk full
            with patch.object(shutil, "copy2", side_effect=OSError("No space left on device")):
                with pytest.raises(OSError, match="No space left on device"):
                    await install_service.install_mod("smithingplus")

        # Verify no temp or final files left behind
        assert not (mods_dir / "smithingplus_1.8.3.zip").exists()
        assert not (mods_dir / "smithingplus_1.8.3.zip.vsm-tmp").exists()

    @pytest.mark.asyncio
    async def test_install_mod_cleans_up_temp_file_on_rename_failure(
        self, install_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """install_mod() cleans up temp file if rename fails after copy succeeds."""
        # This tests line 736: temp_path.unlink() when temp_path.exists()

        import respx
        from httpx import Response

        _, mods_dir = temp_dirs

        mod_zip_content = create_mod_zip_bytes(
            {"modid": "smithingplus", "name": "Smithing Plus", "version": "1.8.3"}
        )

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": SMITHINGPLUS_MOD},
                )
            )

            respx.get("https://mods.vintagestory.at/download?fileid=59176").mock(
                return_value=Response(200, content=mod_zip_content)
            )

            # Track whether we're in the mods_dir context (not cache_dir)
            original_rename = Path.rename

            def selective_failing_rename(self: Path, target: Path) -> Path:
                # Only fail on the second rename (in mods_dir, not cache_dir)
                # First rename is in download_mod (cache), second is in install_mod (mods_dir)
                if str(self).endswith(".vsm-tmp") and str(self.parent) == str(mods_dir):
                    # This is the install_mod rename (line 727)
                    raise OSError("Permission denied - disk full")
                # Otherwise, use original rename for cache operations
                return original_rename(self, target)

            with patch.object(Path, "rename", selective_failing_rename):
                with pytest.raises(OSError, match="Permission denied"):
                    await install_service.install_mod("smithingplus")

        # Verify temp file was cleaned up (line 736 executed)
        assert not (mods_dir / "smithingplus_1.8.3.zip.vsm-tmp").exists()
        # Verify final file was not created
        assert not (mods_dir / "smithingplus_1.8.3.zip").exists()

    @pytest.mark.asyncio
    async def test_install_mod_with_corrupt_zip_uses_fallback(
        self, install_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        """install_mod() succeeds with fallback metadata for corrupt zip."""
        import respx
        from httpx import Response

        _, mods_dir = temp_dirs

        # Create corrupt zip content (not a valid zip)
        corrupt_zip_content = b"this is not a valid zip file"

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": SMITHINGPLUS_MOD},
                )
            )

            respx.get("https://mods.vintagestory.at/download?fileid=59176").mock(
                return_value=Response(200, content=corrupt_zip_content)
            )

            result = await install_service.install_mod("smithingplus")

        # Should succeed using filename-derived fallback metadata
        assert result.success is True
        assert result.filename == "smithingplus_1.8.3.zip"
        # Slug comes from fallback (filename without version)
        assert result.slug == "smithingplus_1.8.3"

        # Verify file exists
        assert (mods_dir / "smithingplus_1.8.3.zip").exists()

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("slug", "version", "file_id", "filename"),
        [
            # Story 17.2: the requested mod ID, not vsinstrumentsbase (releases[0])
            ("instruments", "1.2.2", 12840, "instruments_1.2.2.zip"),
            # Story 17.2: the newest stable release, not 2.0.0-rc.1 (releases[0])
            ("carryon", "1.14.3", 113014, "CarryOn-1.22.0_v1.14.3.zip"),
        ],
    )
    async def test_install_picks_the_mod_id_newest_stable_release(
        self,
        install_service: ModService,
        temp_dirs: tuple[Path, Path],
        slug: str,
        version: str,
        file_id: int,
        filename: str,
    ) -> None:
        import respx
        from httpx import Response

        _state_dir, mods_dir = temp_dirs
        payload = json.loads((FIXTURES / f"mod_{slug}.json").read_text())
        mod_zip_content = create_mod_zip_bytes({"modid": slug, "name": slug, "version": version})

        with respx.mock:
            respx.get(f"https://mods.vintagestory.at/api/mod/{slug}").mock(
                return_value=Response(200, json=payload)
            )
            respx.get(
                "https://mods.vintagestory.at/download", params={"fileid": str(file_id)}
            ).mock(return_value=Response(200, content=mod_zip_content))

            result = await install_service.install_mod(slug)

        assert result.slug == slug
        assert result.version == version
        assert result.filename == filename
        assert (mods_dir / filename).exists()
        state = install_service.state_manager.get_mod_by_slug(slug)
        assert state is not None
        assert state.version == version

    @pytest.mark.asyncio
    async def test_install_returns_every_release_of_the_entry(
        self, install_service: ModService
    ) -> None:
        """Story 17.4: the install keeps the whole entry from its one lookup."""
        import respx
        from httpx import Response

        payload = json.loads((FIXTURES / "mod_instruments.json").read_text())
        entry = normalize_mod(payload["mod"])
        assert entry is not None

        with respx.mock:
            lookup = respx.get("https://mods.vintagestory.at/api/mod/instruments").mock(
                return_value=Response(200, json=payload)
            )
            respx.get("https://mods.vintagestory.at/download", params={"fileid": "12840"}).mock(
                return_value=Response(
                    200,
                    content=create_mod_zip_bytes(
                        {"modid": "instruments", "name": "Instruments", "version": "1.2.2"}
                    ),
                )
            )

            result = await install_service.install_mod("instruments")

        assert result.releases == entry["releases"]
        assert {r["modidstr"] for r in result.releases} == {
            "instruments",
            "vsinstruments",
            "vsinstrumentsbase",
        }
        assert lookup.call_count == 1


def create_mod_zip_bytes(modinfo: dict[str, object]) -> bytes:
    """Create a mod zip file as bytes for mocking downloads."""
    import io

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr("modinfo.json", json.dumps(modinfo))
    return buffer.getvalue()


# --- Tests for ModService.lookup_mod ---

LOOKUP_MOD_COMPATIBLE = {
    "modid": 2655,
    "name": "Smithing Plus",
    "urlalias": "smithingplus",
    "author": "jayu",
    "text": "Expanded smithing mechanics",
    "side": "Both",
    "releases": [
        {
            "releaseid": 27001,
            "modversion": "1.8.3",
            "filename": "smithingplus_1.8.3.zip",
            "fileid": 59176,
            "downloads": 49726,
            "tags": ["1.21.0", "1.21.1", "1.21.2", "1.21.3"],
        },
    ],
}

LOOKUP_MOD_NOT_VERIFIED = {
    "modid": 2655,
    "name": "Smithing Plus",
    "urlalias": "smithingplus",
    "author": "jayu",
    "text": "Expanded smithing mechanics",
    "side": "Both",
    "releases": [
        {
            "releaseid": 27001,
            "modversion": "1.8.3",
            "filename": "smithingplus_1.8.3.zip",
            "fileid": 59176,
            "downloads": 30000,
            "tags": ["1.21.0"],  # Same major.minor as 1.21.3 but different patch
        },
    ],
}

LOOKUP_MOD_INCOMPATIBLE = {
    "modid": 1234,
    "name": "Old Mod",
    "urlalias": "oldmod",
    "author": "someone",
    "text": None,
    "side": "Server",
    "releases": [
        {
            "releaseid": 10000,
            "modversion": "1.5.0",
            "filename": "oldmod_1.5.0.zip",
            "fileid": 10000,
            "downloads": 5000,
            "tags": ["1.20.0", "1.20.1"],  # Different minor version
        },
    ],
}


class TestModServiceLookupMod:
    """Tests for ModService.lookup_mod()."""

    @pytest.fixture
    def lookup_service(
        self,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> ModService:
        """Create a ModService for lookup tests."""
        state_dir, mods_dir = temp_dirs
        cache_dir = state_dir.parent / "cache"
        cache_dir.mkdir(parents=True, exist_ok=True)

        return ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            cache_dir=cache_dir,
            restart_state=restart_state,
            game_version="1.21.3",
        )

    @pytest.mark.asyncio
    async def test_lookup_mod_compatible(self, lookup_service: ModService) -> None:
        """lookup_mod() returns compatible status for exact version match."""
        import respx
        from httpx import Response

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": LOOKUP_MOD_COMPATIBLE},
                )
            )

            result = await lookup_service.lookup_mod("smithingplus")

        assert isinstance(result, ModLookupResponse)
        assert result.slug == "smithingplus"
        assert result.name == "Smithing Plus"
        assert result.author == "jayu"
        assert result.description == "Expanded smithing mechanics"
        assert result.latest_version == "1.8.3"
        assert result.downloads == 49726
        assert result.side == "Both"
        assert result.compatibility.status == "compatible"
        assert result.compatibility.game_version == "1.21.3"
        assert result.compatibility.mod_version == "1.8.3"
        assert result.compatibility.message is None

    @pytest.mark.asyncio
    async def test_lookup_mod_not_verified(self, lookup_service: ModService) -> None:
        """lookup_mod() returns not_verified for same major.minor version."""
        import respx
        from httpx import Response

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": LOOKUP_MOD_NOT_VERIFIED},
                )
            )

            result = await lookup_service.lookup_mod("smithingplus")

        assert result.compatibility.status == "not_verified"
        assert result.compatibility.message is not None
        assert "1.21.3" in result.compatibility.message
        assert "May still work" in result.compatibility.message

    @pytest.mark.asyncio
    async def test_lookup_mod_incompatible(self, lookup_service: ModService) -> None:
        """lookup_mod() returns incompatible for different minor version."""
        import respx
        from httpx import Response

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/oldmod").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": LOOKUP_MOD_INCOMPATIBLE},
                )
            )

            result = await lookup_service.lookup_mod("oldmod")

        assert result.compatibility.status == "incompatible"
        # Story 16.3: names the highest supported version, not a list of tags
        assert result.compatibility.message == "Last supported game version: 1.20.1."
        assert result.compatibility.latest_supported_game_version == "1.20.1"

    @pytest.mark.asyncio
    async def test_lookup_mod_not_found(self, lookup_service: ModService) -> None:
        """lookup_mod() raises ModNotFoundError for non-existent mod."""
        import respx
        from httpx import Response

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/nonexistent").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "404", "mod": None},
                )
            )

            with pytest.raises(ModNotFoundError) as exc_info:
                await lookup_service.lookup_mod("nonexistent")

            assert exc_info.value.slug == "nonexistent"

    @pytest.mark.asyncio
    async def test_lookup_mod_api_unavailable(self, lookup_service: ModService) -> None:
        """lookup_mod() raises ExternalApiError when API is unavailable."""
        import httpx
        import respx

        from vintagestory_api.services.mod_api import ExternalApiError

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                side_effect=httpx.ConnectError("connection refused")
            )

            with pytest.raises(ExternalApiError):
                await lookup_service.lookup_mod("smithingplus")

    @pytest.mark.asyncio
    async def test_lookup_mod_with_full_url(self, lookup_service: ModService) -> None:
        """lookup_mod() works with full URL input."""
        import respx
        from httpx import Response

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": LOOKUP_MOD_COMPATIBLE},
                )
            )

            result = await lookup_service.lookup_mod("https://mods.vintagestory.at/smithingplus")

        assert result.slug == "smithingplus"
        assert result.compatibility.status == "compatible"

    @pytest.mark.asyncio
    async def test_lookup_mod_server_not_installed(
        self,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> None:
        """lookup_mod() returns not_verified when server version is unknown."""
        import respx
        from httpx import Response

        state_dir, mods_dir = temp_dirs
        # Service with no game version (server not installed)
        service = ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            restart_state=restart_state,
            game_version="",  # Empty = unknown
        )

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": LOOKUP_MOD_COMPATIBLE},
                )
            )

            result = await service.lookup_mod("smithingplus")

        assert result.compatibility.status == "not_verified"
        assert result.compatibility.message is not None
        assert "version unknown" in result.compatibility.message.lower()

    @pytest.mark.asyncio
    async def test_lookup_mod_invalid_slug(self, lookup_service: ModService) -> None:
        """lookup_mod() raises InvalidSlugError for invalid slug format."""
        with pytest.raises(InvalidSlugError) as exc_info:
            await lookup_service.lookup_mod("../invalid/path")

        assert exc_info.value.slug == "../invalid/path"

    @pytest.mark.asyncio
    async def test_lookup_mod_windows_reserved_name(self, lookup_service: ModService) -> None:
        """lookup_mod() rejects Windows reserved names."""
        with pytest.raises(InvalidSlugError):
            await lookup_service.lookup_mod("con")

    @pytest.mark.asyncio
    async def test_lookup_mod_releases_carry_their_modid(self, lookup_service: ModService) -> None:
        """lookup_mod() exposes each release's modidstr; one entry can ship several modids."""
        import json

        import respx
        from httpx import Response

        fixture = Path(__file__).parent / "fixtures" / "moddb" / "mod_instruments.json"
        payload = json.loads(fixture.read_text())

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/instruments").mock(
                return_value=Response(200, json=payload)
            )

            result = await lookup_service.lookup_mod("instruments")

        expected = [r["modidstr"] for r in payload["mod"]["releases"]]
        assert [r.modidstr for r in result.releases] == expected
        assert {"vsinstrumentsbase", "vsinstruments", "instruments"} <= set(expected)

    @pytest.mark.asyncio
    async def test_lookup_mod_calculates_total_downloads(self, lookup_service: ModService) -> None:
        """lookup_mod() sums downloads across all releases."""
        import respx
        from httpx import Response

        mod_with_multiple_releases = {
            **LOOKUP_MOD_COMPATIBLE,
            "releases": [
                {
                    "releaseid": 27001,
                    "modversion": "1.8.3",
                    "filename": "smithingplus_1.8.3.zip",
                    "fileid": 59176,
                    "downloads": 30000,
                    "tags": ["1.21.3"],
                },
                {
                    "releaseid": 26000,
                    "modversion": "1.8.2",
                    "filename": "smithingplus_1.8.2.zip",
                    "fileid": 58000,
                    "downloads": 15000,
                    "tags": ["1.21.0"],
                },
                {
                    "releaseid": 25000,
                    "modversion": "1.8.1",
                    "filename": "smithingplus_1.8.1.zip",
                    "fileid": 57000,
                    "downloads": 5000,
                    "tags": ["1.20.5"],
                },
            ],
        }

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": mod_with_multiple_releases},
                )
            )

            result = await lookup_service.lookup_mod("smithingplus")

        assert result.downloads == 50000  # 30000 + 15000 + 5000

    @pytest.mark.asyncio
    async def test_lookup_mod_no_releases(self, lookup_service: ModService) -> None:
        """lookup_mod() raises ModNotFoundError when mod has no releases."""
        import respx
        from httpx import Response

        mod_without_releases: dict[str, Any] = {
            "modid": 1234,
            "name": "No Releases Mod",
            "urlalias": "noreleases",
            "author": "someone",
            "releases": [],  # Empty releases
        }

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/noreleases").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": mod_without_releases},
                )
            )

            with pytest.raises(ModNotFoundError) as exc_info:
                await lookup_service.lookup_mod("noreleases")

            assert exc_info.value.slug == "noreleases"

    @pytest.mark.asyncio
    async def test_lookup_mod_incompatible_many_tags(self, lookup_service: ModService) -> None:
        """lookup_mod() names the highest of many tags, not the first ones (Story 16.3)."""
        import respx
        from httpx import Response

        mod_with_many_tags = {
            "modid": 1234,
            "name": "Many Tags Mod",
            "urlalias": "manytags",
            "author": "someone",
            "text": None,
            "side": "Both",
            "releases": [
                {
                    "releaseid": 10000,
                    "modversion": "1.5.0",
                    "filename": "manytags_1.5.0.zip",
                    "fileid": 10000,
                    "downloads": 5000,
                    "tags": ["1.18.0", "1.18.1", "1.18.2", "1.18.3", "1.18.4"],
                },
            ],
        }

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/manytags").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": mod_with_many_tags},
                )
            )

            result = await lookup_service.lookup_mod("manytags")

        assert result.compatibility.status == "incompatible"
        assert result.compatibility.message == "Last supported game version: 1.18.4."

    @pytest.mark.asyncio
    async def test_lookup_mod_incompatible_no_tags(
        self,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> None:
        """lookup_mod() handles incompatible mod with no tags."""
        import respx
        from httpx import Response

        state_dir, mods_dir = temp_dirs
        service = ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            restart_state=restart_state,
            game_version="1.21.3",
        )

        mod_without_tags: dict[str, Any] = {
            "modid": 1234,
            "name": "No Tags Mod",
            "urlalias": "notags",
            "author": "someone",
            "text": None,
            "side": "Both",
            "releases": [
                {
                    "releaseid": 10000,
                    "modversion": "1.5.0",
                    "filename": "notags_1.5.0.zip",
                    "fileid": 10000,
                    "downloads": 5000,
                    "tags": [],  # No tags = incompatible
                },
            ],
        }

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/notags").mock(
                return_value=Response(
                    200,
                    json={"statuscode": "200", "mod": mod_without_tags},
                )
            )

            result = await service.lookup_mod("notags")

        # Mods with empty tags are marked as not_verified (not incompatible)
        assert result.compatibility.status == "not_verified"

    @pytest.mark.asyncio
    async def test_lookup_mod_incompatible_none_tags_message(
        self, lookup_service: ModService
    ) -> None:
        """lookup_mod() generates fallback message when incompatible with no supported range."""
        message = lookup_service._build_compatibility_message(
            status="incompatible",
            mod_version="2.0.0",
            game_version="1.21.3",
            supported=None,
        )

        assert message is not None
        assert "2.0.0" in message
        assert "not compatible with 1.21.3" in message
        assert "Installation may cause issues" in message

    @pytest.mark.asyncio
    async def test_lookup_mod_incompatible_unparsable_game_version_message(
        self, lookup_service: ModService
    ) -> None:
        """lookup_mod() falls back when the game version cannot be compared (Story 16.3)."""
        from vintagestory_api.services.mod_compatibility import SupportedRange

        message = lookup_service._build_compatibility_message(
            status="incompatible",
            mod_version="1.5.0",
            game_version="1.21.x",
            supported=SupportedRange(lowest="1.18.0", highest="1.18.4"),
        )

        assert message is not None
        assert "1.5.0" in message
        assert "not compatible with 1.21.x" in message
        assert "Installation may cause issues" in message

    @pytest.mark.asyncio
    async def test_lookup_mod_with_releases_without_a_file(
        self, lookup_service: ModService
    ) -> None:
        """A release with `"fileid": null` is listed with file_id None (Story 17.1, VSS-a0r)."""
        import respx
        from httpx import Response

        payload = json.loads((FIXTURES / "mod_canjewelry.json").read_text())
        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/canjewelry").mock(
                return_value=Response(200, json=payload)
            )
            result = await lookup_service.lookup_mod("canjewelry")

        raw_releases = payload["mod"]["releases"]
        assert [r.version for r in result.releases] == [r["modversion"] for r in raw_releases]
        no_file = [r.version for r in result.releases if r.file_id is None]
        assert no_file == ["0.2.20", "0.1.26", "0.2.0"]
        for release, raw in zip(result.releases, raw_releases, strict=True):
            if raw["fileid"] is not None:
                assert release.file_id == raw["fileid"]
        changelogs = {r.version: r.changelog for r in result.releases}
        assert changelogs["0.3.7"] is None
        assert result.tags == ["Utility", "Cosmetics", "Crafting"]
        assert result.downloads == sum(r["downloads"] for r in raw_releases)

    @pytest.mark.asyncio
    async def test_lookup_mod_with_null_in_every_field(self, lookup_service: ModService) -> None:
        """An entry with null in every field looks up with the defaults (Story 17.1)."""
        import respx
        from httpx import Response

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/allnull").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": all_null_mod()})
            )
            result = await lookup_service.lookup_mod("allnull")

        assert result.slug == "allnull"
        assert result.urlalias is None
        assert result.asset_id == 0
        assert result.name == "allnull"
        assert result.author == "Unknown"
        assert result.description is None
        # Story 17.2: the only release has no file and an empty mod ID
        assert result.latest_version is None
        assert result.install_mod_id == ""
        assert result.downloads == 0
        assert result.follows == 0
        assert result.side == "Both"
        assert result.tags == ["Utility"]
        assert result.logo_url is None
        assert result.homepage_url is None
        assert result.source_url is None
        assert result.created is None
        assert result.last_released is None
        assert result.compatibility.status == "not_verified"
        assert result.compatibility.mod_version == "unknown"
        assert len(result.releases) == 1
        release = result.releases[0]
        assert release.version == "unknown"
        assert release.filename == ""
        assert release.file_id is None
        assert release.downloads == 0
        assert release.game_versions == []
        assert release.created == ""
        assert release.changelog is None
        assert release.modidstr == ""

    @staticmethod
    async def _lookup_with(service: ModService, **fields: object) -> ModLookupResponse:
        """Look up a one-release synthetic entry with `fields` added (Story 19.6)."""
        import respx
        from httpx import Response

        mod: dict[str, object] = {**LOOKUP_MOD_COMPATIBLE, **fields}
        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": mod})
            )
            return await service.lookup_mod("smithingplus")

    @pytest.mark.asyncio
    async def test_lookup_mod_keeps_cdn_logo_and_https_links(
        self, lookup_service: ModService
    ) -> None:
        """A CDN logo and https links pass unchanged (Story 19.6, FR224, FR225)."""
        result = await self._lookup_with(
            lookup_service,
            logofilename="https://moddbcdn.vintagestory.at/logo.png",
            homepageurl="https://example.com/home",
            sourcecodeurl="https://github.com/a/b",
        )
        assert result.logo_url == "https://moddbcdn.vintagestory.at/logo.png"
        assert result.homepage_url == "https://example.com/home"
        assert result.source_url == "https://github.com/a/b"

    @pytest.mark.parametrize(
        "logo",
        [
            "http://moddbcdn.vintagestory.at/logo.png",
            "https://i.imgur.com/a.png",
            "data:image/png;base64,AA==",
            "javascript:alert(1)",
            "not a url",
        ],
    )
    @pytest.mark.asyncio
    async def test_lookup_mod_drops_disallowed_logo(
        self, lookup_service: ModService, logo: str
    ) -> None:
        """A logo that is not an https CDN URL is null; the lookup succeeds (FR224)."""
        result = await self._lookup_with(lookup_service, logofilename=logo)
        assert result.logo_url is None
        assert result.name == "Smithing Plus"

    @pytest.mark.parametrize(
        "link",
        [
            "",
            "http://example.com",
            "javascript:alert(1)",
            "data:text/html,x",
            "https://user:pass@example.com/",
            "https://example.com/a b",
            "https://example.com/\\a",
            "https://example.com/" + "a" * 2029,
        ],
    )
    @pytest.mark.asyncio
    async def test_lookup_mod_drops_disallowed_links(
        self, lookup_service: ModService, link: str
    ) -> None:
        """A homepage or source that is not a well-formed https URL is null (FR225)."""
        result = await self._lookup_with(lookup_service, homepageurl=link, sourcecodeurl=link)
        assert result.homepage_url is None
        assert result.source_url is None
        assert result.name == "Smithing Plus"


class TestModServiceLookupMedia:
    """`screenshots` and `trailer_url` on the lookup (Story 18.1, Epic 18 ADR-1, ADR-2)."""

    @pytest.fixture
    def lookup_service(
        self,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> ModService:
        state_dir, mods_dir = temp_dirs
        cache_dir = state_dir.parent / "cache"
        cache_dir.mkdir(parents=True, exist_ok=True)
        return ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            cache_dir=cache_dir,
            restart_state=restart_state,
            game_version="1.21.3",
        )

    @staticmethod
    def betterruins() -> dict[str, Any]:
        payload: dict[str, Any] = json.loads((FIXTURES / "mod_betterruins.json").read_text())
        return payload

    @staticmethod
    async def lookup(service: ModService, slug: str, payload: dict[str, Any]) -> ModLookupResponse:
        import respx
        from httpx import Response

        with respx.mock:
            respx.get(f"https://mods.vintagestory.at/api/mod/{slug}").mock(
                return_value=Response(200, json=payload)
            )
            return await service.lookup_mod(slug)

    @pytest.mark.asyncio
    async def test_fixture_screenshots_and_trailer(self, lookup_service: ModService) -> None:
        payload = self.betterruins()
        raw = payload["mod"]["screenshots"]
        result = await self.lookup(lookup_service, "betterruins", payload)

        assert len(result.screenshots) == len(raw)
        assert [s.image_url for s in result.screenshots] == [r["mainfile"] for r in raw]
        first = result.screenshots[0]
        assert first.image_url == raw[0]["mainfile"]
        assert first.thumbnail_url == raw[0]["thumbnailfilename"]
        assert first.filename == raw[0]["filename"]
        assert result.trailer_url == "https://www.youtube-nocookie.com/embed/mJHZH_sThDM"

    @pytest.mark.asyncio
    async def test_bad_screenshots_are_filtered(self, lookup_service: ModService) -> None:
        payload = self.betterruins()
        good = payload["mod"]["screenshots"][0]
        payload["mod"]["screenshots"] = [
            good,
            {"mainfile": "http://moddbcdn.vintagestory.at/x.jpg"},
            {"mainfile": "https://i.imgur.com/x.png"},
            None,
            "x",
            {**good, "thumbnailfilename": None},
        ]
        result = await self.lookup(lookup_service, "betterruins", payload)

        assert len(result.screenshots) == 2
        assert result.screenshots[0].thumbnail_url == good["thumbnailfilename"]
        assert result.screenshots[1].image_url == good["mainfile"]
        assert result.screenshots[1].thumbnail_url == result.screenshots[1].image_url

    @pytest.mark.parametrize("value", [None, "x", "missing"])
    @pytest.mark.asyncio
    async def test_screenshots_not_a_list(self, lookup_service: ModService, value: object) -> None:
        payload = self.betterruins()
        if value == "missing":
            del payload["mod"]["screenshots"]
        else:
            payload["mod"]["screenshots"] = value
        result = await self.lookup(lookup_service, "betterruins", payload)
        assert result.screenshots == []

    @pytest.mark.parametrize("value", [None, "", 5, "https://apachegaming.net", "missing"])
    @pytest.mark.asyncio
    async def test_trailer_not_a_youtube_url(
        self, lookup_service: ModService, value: object
    ) -> None:
        payload = self.betterruins()
        if value == "missing":
            del payload["mod"]["trailervideourl"]
        else:
            payload["mod"]["trailervideourl"] = value
        result = await self.lookup(lookup_service, "betterruins", payload)
        assert result.trailer_url is None
        assert len(result.screenshots) == len(payload["mod"]["screenshots"])

    @pytest.mark.asyncio
    async def test_fixture_without_media(self, lookup_service: ModService) -> None:
        payload: dict[str, Any] = json.loads((FIXTURES / "mod_carryon.json").read_text())
        assert "screenshots" not in payload["mod"]
        assert "trailervideourl" not in payload["mod"]
        result = await self.lookup(lookup_service, "carryon", payload)
        assert result.screenshots == []
        assert result.trailer_url is None


class TestModServiceCleanup:
    """Tests for mod service cleanup and shutdown."""

    @pytest.mark.asyncio
    async def test_close_mod_service_when_initialized(
        self,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """close_mod_service() closes and clears the global service instance."""
        # Lines 109-111: Test close_mod_service cleanup function
        from unittest.mock import AsyncMock

        import vintagestory_api.services.mods as mods_module
        from vintagestory_api.services.mods import close_mod_service

        state_dir, mods_dir = temp_dirs

        # Create a service instance directly
        service = ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            restart_state=restart_state,
        )
        service.close = AsyncMock()

        # Set it as the global service
        monkeypatch.setattr(mods_module, "_mod_service", service)

        # Close the service
        await close_mod_service()

        # Verify close was called
        service.close.assert_called_once()

        # Verify the global service is cleared
        assert mods_module._mod_service is None

    @pytest.mark.asyncio
    async def test_close_mod_service_when_not_initialized(self) -> None:
        """close_mod_service() is safe to call when service was never initialized."""
        # Lines 109-111: Test close_mod_service when _mod_service is None
        import vintagestory_api.services.mods as mods_module
        from vintagestory_api.services.mods import close_mod_service

        # Store original state
        original_service = mods_module._mod_service

        try:
            # Ensure service is not initialized
            mods_module._mod_service = None

            # Should not raise any errors
            await close_mod_service()

            # Service should still be None
            assert mods_module._mod_service is None
        finally:
            # Restore original state
            mods_module._mod_service = original_service


class TestModServiceProperties:
    """Tests for ModService property accessors."""

    def test_restart_state_property_returns_correct_instance(
        self,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> None:
        """restart_state property returns the PendingRestartState instance."""
        # Line 226: Test restart_state property getter
        state_dir, mods_dir = temp_dirs

        service = ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            restart_state=restart_state,
        )

        # Access the property
        result = service.restart_state

        # Verify it returns the same instance
        assert result is restart_state
        assert isinstance(result, PendingRestartState)

    def test_restart_state_property_reflects_actual_state(
        self,
        temp_dirs: tuple[Path, Path],
        restart_state: PendingRestartState,
    ) -> None:
        """restart_state property reflects the actual restart state."""
        state_dir, mods_dir = temp_dirs

        service = ModService(
            state_dir=state_dir,
            mods_dir=mods_dir,
            restart_state=restart_state,
        )

        # Modify restart state
        restart_state.require_restart("test reason")

        # Property should reflect the change
        assert service.restart_state.pending_restart

        # Clear restart state
        restart_state.clear_restart()

        # Property should reflect the change
        assert not service.restart_state.pending_restart


class TestCompatibilityUsesInstalledServerVersion:
    """VSS-tpe: lookup and install check compatibility against the installed server
    version. VS_GAME_VERSION, a former setting removed in Story 19.1, has no effect."""

    @staticmethod
    def make(
        tmp_path: Path, game_version_provider: Callable[[], str | None] | None = None
    ) -> ModService:
        return ModService(
            state_dir=tmp_path / "state",
            mods_dir=tmp_path / "mods",
            cache_dir=tmp_path / "cache",
            restart_state=PendingRestartState(),
            game_version_provider=game_version_provider,
        )

    @pytest.mark.asyncio
    async def test_lookup_uses_the_installed_version_on_each_call(self, tmp_path: Path) -> None:
        import respx
        from httpx import Response

        installed = {"version": "1.21.0"}
        service = self.make(tmp_path, game_version_provider=lambda: installed["version"])

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": LOOKUP_MOD_COMPATIBLE})
            )
            first = await service.lookup_mod("smithingplus")
            installed["version"] = "1.21.3"  # server upgraded
            second = await service.lookup_mod("smithingplus")

        assert (first.compatibility.game_version, first.compatibility.status) == (
            "1.21.0",
            "compatible",
        )
        assert (second.compatibility.game_version, second.compatibility.status) == (
            "1.21.3",
            "compatible",
        )

    @pytest.mark.asyncio
    async def test_default_reads_the_installed_server(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        import respx
        from httpx import Response

        import vintagestory_api.services.mods as mods_module

        monkeypatch.setattr(mods_module, "installed_game_version", lambda: "1.21.3")
        service = self.make(tmp_path)

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": LOOKUP_MOD_COMPATIBLE})
            )
            result = await service.lookup_mod("smithingplus")

        assert result.compatibility.game_version == "1.21.3"
        assert result.compatibility.status == "compatible"

    def test_mod_service_singleton_does_not_pin_vs_game_version(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        import vintagestory_api.services.mods as mods_module

        monkeypatch.setenv("VS_GAME_VERSION", "1.21.6")
        monkeypatch.setattr(mods_module, "_mod_service", None)
        monkeypatch.setattr(mods_module, "installed_game_version", lambda: "1.22.7")

        service = mods_module.get_mod_service()

        assert service.game_version() == "1.22.7"

    @pytest.mark.asyncio
    async def test_install_uses_the_installed_version(self, tmp_path: Path) -> None:
        import respx
        from httpx import Response

        service = self.make(tmp_path, game_version_provider=lambda: "1.21.3")
        mod_zip = create_mod_zip_bytes(
            {"modid": "smithingplus", "name": "Smithing Plus", "version": "1.8.3"}
        )

        with respx.mock:
            respx.get("https://mods.vintagestory.at/api/mod/smithingplus").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": SMITHINGPLUS_MOD})
            )
            respx.get("https://mods.vintagestory.at/download?fileid=59176").mock(
                return_value=Response(200, content=mod_zip)
            )
            result = await service.install_mod("smithingplus")

        assert result.compatibility == "compatible"


# --- Story 16.3: latest supported game version (Epic 16 ADR-2) ---

MODDB_FIXTURES = Path(__file__).parent / "fixtures" / "moddb"


def _fixture_mod(name: str) -> dict[str, object]:
    payload = json.loads((MODDB_FIXTURES / f"mod_{name}.json").read_text())
    return payload["mod"]


def _synthetic_mod(
    modid: str, releases: list[tuple[str, list[str]]], with_modidstr: bool = True
) -> dict[str, object]:
    """One-mod-ID entry; releases are (modversion, tags), newest first."""
    return {
        "modid": 9999,
        "assetid": 9999,
        "name": modid,
        "urlalias": modid,
        "author": "someone",
        "side": "both",
        "releases": [
            {
                "releaseid": 100 + i,
                "modversion": version,
                **({"modidstr": modid} if with_modidstr else {}),
                "filename": f"{modid}_{version}.zip",
                "fileid": 100 + i,
                "downloads": 1,
                "tags": tags,
                "created": "2026-01-01 00:00:00",
            }
            for i, (version, tags) in enumerate(releases)
        ],
    }


class TestLookupLatestSupportedGameVersion:
    """Story 16.3: which mod ID and release decide compatibility, and the messages."""

    @staticmethod
    def make(
        tmp_path: Path,
        game_version: str = "1.22.7",
        installed: tuple[tuple[str, str], ...] = (),
    ) -> ModService:
        from datetime import UTC, datetime

        from vintagestory_api.models.mods import ModState

        service = ModService(
            state_dir=tmp_path / "state",
            mods_dir=tmp_path / "mods",
            cache_dir=tmp_path / "cache",
            restart_state=PendingRestartState(),
            game_version_provider=lambda: game_version,
        )
        for modid, version in installed:
            filename = f"{modid}_{version}.zip"
            service.state_manager.set_mod_state(
                filename,
                ModState(
                    filename=filename,
                    slug=modid,
                    version=version,
                    installed_at=datetime(2026, 11, 13, tzinfo=UTC),
                ),
            )
        return service

    @staticmethod
    async def lookup(
        service: ModService, key: str, mod: dict[str, object], version: str | None = None
    ) -> ModLookupResponse:
        import respx
        from httpx import Response

        with respx.mock:
            respx.get(f"https://mods.vintagestory.at/api/mod/{key}").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": mod})
            )
            return await service.lookup_mod(key, version)

    @pytest.mark.asyncio
    async def test_behind_names_the_last_supported_version(self, tmp_path: Path) -> None:
        result = await self.lookup(
            self.make(tmp_path), "playercorpse", _fixture_mod("playercorpse")
        )

        assert result.compatibility.status == "incompatible"
        assert result.compatibility.mod_version == "1.12.0"
        assert result.compatibility.latest_supported_game_version == "1.21.1"
        assert result.compatibility.message == "Last supported game version: 1.21.1."

    @pytest.mark.asyncio
    async def test_ahead_names_the_required_version(self, tmp_path: Path) -> None:
        mod = _synthetic_mod(
            "future", [("3.0.0", ["1.23.0", "1.23.1"]), ("2.9.0", ["1.23.0-rc.2"])]
        )

        result = await self.lookup(self.make(tmp_path), "future", mod)

        assert result.compatibility.status == "incompatible"
        assert result.compatibility.latest_supported_game_version == "1.23.1"
        assert (
            result.compatibility.message
            == "Requires game version 1.23.0 or newer (installed: 1.22.7)."
        )

    @pytest.mark.asyncio
    async def test_gap_names_the_supported_range(self, tmp_path: Path) -> None:
        mod = _synthetic_mod("gappy", [("2.0.0", ["1.23.0"]), ("1.0.0", ["1.21.0"])])

        result = await self.lookup(self.make(tmp_path), "gappy", mod)

        assert result.compatibility.status == "incompatible"
        assert result.compatibility.message == "Not tagged for 1.22.7; supports 1.21.0 to 1.23.0."

    @pytest.mark.asyncio
    async def test_not_verified_adds_last_tagged_when_behind(self, tmp_path: Path) -> None:
        mod = _synthetic_mod("close", [("1.0.0", ["1.22.5", "1.22.6"])])

        result = await self.lookup(self.make(tmp_path), "close", mod)

        assert result.compatibility.status == "not_verified"
        assert result.compatibility.latest_supported_game_version == "1.22.6"
        assert result.compatibility.message == (
            "Mod not explicitly verified for version 1.22.7. May still work. "
            "Last tagged for 1.22.6."
        )

    @pytest.mark.asyncio
    async def test_not_verified_keeps_wording_when_not_behind(self, tmp_path: Path) -> None:
        mod = _synthetic_mod("newer", [("1.0.0", ["1.22.8"])])

        result = await self.lookup(self.make(tmp_path), "newer", mod)

        assert result.compatibility.status == "not_verified"
        assert result.compatibility.message == (
            "Mod not explicitly verified for version 1.22.7. May still work."
        )

    @pytest.mark.asyncio
    async def test_compatible_still_reports_the_version(self, tmp_path: Path) -> None:
        result = await self.lookup(self.make(tmp_path), "carryon", _fixture_mod("carryon"))

        assert result.compatibility.status == "compatible"
        assert result.compatibility.message is None
        assert result.compatibility.latest_supported_game_version == "1.22.7"

    @pytest.mark.asyncio
    async def test_not_installed_entry_uses_the_install_mod_id(self, tmp_path: Path) -> None:
        result = await self.lookup(self.make(tmp_path), "instruments", _fixture_mod("instruments"))

        # Story 17.2 (Epic 17 ADR-2 decision 6): instruments, not releases[0]'s mod ID
        assert result.compatibility.mod_version == "1.2.2"
        assert result.compatibility.latest_supported_game_version == "1.18.6"
        assert result.compatibility.message == "Last supported game version: 1.18.6."
        assert result.latest_version == "1.2.2"

    @pytest.mark.asyncio
    async def test_installed_mod_id_decides_compatibility(self, tmp_path: Path) -> None:
        service = self.make(tmp_path, installed=(("vsinstruments", "1.2.6"),))

        result = await self.lookup(service, "instruments", _fixture_mod("instruments"))

        # Newest release of the installed mod ID, not releases[0] (vsinstrumentsbase 2.0.7)
        assert result.compatibility.mod_version == "1.2.7"
        assert result.compatibility.latest_supported_game_version == "1.19.3"
        assert result.compatibility.message == "Last supported game version: 1.19.3."
        assert result.latest_version == "1.2.2"

    @pytest.mark.asyncio
    async def test_looked_up_slug_wins_over_newer_installed_mod_id(self, tmp_path: Path) -> None:
        service = self.make(
            tmp_path, installed=(("vsinstrumentsbase", "2.0.7"), ("instruments", "1.2.2"))
        )

        result = await self.lookup(service, "instruments", _fixture_mod("instruments"))

        assert result.compatibility.mod_version == "1.2.2"
        assert result.compatibility.latest_supported_game_version == "1.18.6"

    @pytest.mark.asyncio
    async def test_newest_release_mod_id_wins_when_slug_not_installed(self, tmp_path: Path) -> None:
        service = self.make(
            tmp_path, installed=(("vsinstruments", "1.2.7"), ("vsinstrumentsbase", "2.0.7"))
        )

        result = await self.lookup(service, "instruments", _fixture_mod("instruments"))

        assert result.compatibility.mod_version == "2.0.7"

    @pytest.mark.asyncio
    async def test_mod_id_comparison_is_exact(self, tmp_path: Path) -> None:
        service = self.make(tmp_path, installed=(("VSInstruments", "1.2.7"),))

        result = await self.lookup(service, "instruments", _fixture_mod("instruments"))

        # Matches nothing installed; the fallback is the install mod ID (Story 17.2)
        assert result.compatibility.mod_version == "1.2.2"

    @pytest.mark.asyncio
    async def test_version_evaluates_that_release(self, tmp_path: Path) -> None:
        mod = _synthetic_mod("pc", [("2.0.0", ["1.22.7"]), ("1.0.0", ["1.21.0", "1.21.1"])])
        service = self.make(tmp_path, installed=(("pc", "1.0.0"),))

        newest = await self.lookup(service, "pc", mod)
        installed = await self.lookup(service, "pc", mod, version="1.0.0")

        assert (newest.compatibility.status, newest.compatibility.mod_version) == (
            "compatible",
            "2.0.0",
        )
        assert (installed.compatibility.status, installed.compatibility.mod_version) == (
            "incompatible",
            "1.0.0",
        )
        # Another release of the mod ID is tagged for 1.22.7: not "behind" or "gap"
        assert installed.compatibility.message == (
            "Version 1.0.0 is not tagged for 1.22.7; another release of this mod is."
        )
        assert installed.compatibility.latest_supported_game_version == "1.22.7"

    @pytest.mark.asyncio
    async def test_version_of_another_mod_id_is_not_listed(self, tmp_path: Path) -> None:
        service = self.make(tmp_path, installed=(("vsinstruments", "1.2.6"),))

        result = await self.lookup(
            service, "instruments", _fixture_mod("instruments"), version="2.0.7"
        )

        assert result.compatibility.status == "not_verified"
        assert result.compatibility.mod_version == "2.0.7"
        assert result.compatibility.message == (
            "Version 2.0.7 is not listed in the mod database; cannot verify compatibility."
        )
        assert result.compatibility.latest_supported_game_version == "1.19.3"

    @pytest.mark.asyncio
    async def test_entry_without_modidstr_uses_all_releases(self, tmp_path: Path) -> None:
        mod = _synthetic_mod(
            "legacy", [("2.0.0", ["1.21.0"]), ("1.0.0", ["1.20.0"])], with_modidstr=False
        )
        service = self.make(tmp_path, installed=(("legacy", "1.0.0"),))

        result = await self.lookup(service, "legacy", mod, version="1.0.0")

        assert result.compatibility.mod_version == "1.0.0"
        assert result.compatibility.status == "incompatible"
        assert result.compatibility.latest_supported_game_version == "1.21.0"

    @pytest.mark.asyncio
    async def test_unknown_game_version_keeps_its_message(self, tmp_path: Path) -> None:
        result = await self.lookup(
            self.make(tmp_path, game_version="stable"), "playercorpse", _fixture_mod("playercorpse")
        )

        assert result.compatibility.status == "not_verified"
        assert result.compatibility.message == (
            "Game server version unknown - cannot verify compatibility"
        )
        assert result.compatibility.latest_supported_game_version == "1.21.1"

    def test_no_parsable_range_keeps_fallback_message(self, tmp_path: Path) -> None:
        message = self.make(tmp_path)._build_compatibility_message(
            "incompatible", "1.0.0", "1.22.7", None
        )

        assert message == (
            "Mod version 1.0.0 is not compatible with 1.22.7. Installation may cause issues."
        )

    def test_installed_version_at_a_range_end_is_not_called_a_gap(self, tmp_path: Path) -> None:
        """Review L1: "1.21" equals the tag "1.21.0" numerically though not as a string."""
        from vintagestory_api.services.mod_compatibility import SupportedRange

        message = self.make(tmp_path)._build_compatibility_message(
            "incompatible", "1.0.0", "1.21", SupportedRange("1.19.0", "1.21.0")
        )

        assert message == "Version 1.0.0 is not tagged for 1.21; another release of this mod is."

    @pytest.mark.parametrize(
        ("status", "supported", "expected"),
        [
            (
                "not_verified",
                ("1.22.5", "1.22.6"),
                "Mod not explicitly verified for version 1.22.7. May still work. "
                "Last tagged for 1.22.6.",
            ),
            (
                "incompatible",
                None,
                "Mod version 1.0.0 is not compatible with 1.22.7. Installation may cause issues.",
            ),
            ("incompatible", ("1.21.0", "1.21.1"), "Last supported game version: 1.21.1."),
        ],
    )
    def test_messages_use_the_game_version_without_prefix(
        self,
        tmp_path: Path,
        status: CompatibilityStatus,
        supported: tuple[str, str] | None,
        expected: str,
    ) -> None:
        """Review L2: every wording names the installed version without a "v" prefix."""
        from vintagestory_api.services.mod_compatibility import SupportedRange

        message = self.make(tmp_path)._build_compatibility_message(
            status, "1.0.0", "v1.22.7", SupportedRange(*supported) if supported else None
        )

        assert message == expected


class TestLookupInstallModId:
    """Story 17.2 (Epic 17 ADR-2 decisions 5 and 6): what a plain install would pick."""

    make = staticmethod(TestLookupLatestSupportedGameVersion.make)
    lookup = staticmethod(TestLookupLatestSupportedGameVersion.lookup)

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("fixture", "key", "install_mod_id", "latest_version"),
        [
            ("instruments", "instruments", "instruments", "1.2.2"),
            ("instruments", "vsinstruments", "vsinstruments", "1.2.7"),
            ("carryon", "carryon", "carryon", "1.14.3"),
            # A slug no release carries: the newest release's mod ID
            ("egocaribautomapmarkers", "automapmarkers", "egocaribautomapmarkers", "5.0.3"),
            ("canjewelry", "canjewelry", "canjewelry", "0.8.2"),
        ],
    )
    async def test_install_mod_id_and_latest_version(
        self,
        tmp_path: Path,
        fixture: str,
        key: str,
        install_mod_id: str,
        latest_version: str,
    ) -> None:
        result = await self.lookup(self.make(tmp_path), key, _fixture_mod(fixture))

        assert result.install_mod_id == install_mod_id
        assert result.latest_version == latest_version

    @pytest.mark.asyncio
    async def test_compatibility_still_describes_the_newest_release(self, tmp_path: Path) -> None:
        """Epic 16 ADR-2 decision 3 is unchanged: carryon's header is 2.0.0-rc.1."""
        result = await self.lookup(self.make(tmp_path), "carryon", _fixture_mod("carryon"))

        assert result.latest_version == "1.14.3"
        assert result.compatibility.mod_version == "2.0.0-rc.1"

    @pytest.mark.asyncio
    async def test_mod_id_without_a_file_has_no_latest_version(self, tmp_path: Path) -> None:
        mod: dict[str, object] = {
            "modid": 9997,
            "name": "No File",
            "releases": [
                {"modversion": v, "modidstr": "nofile", "fileid": None, "filename": ""}
                for v in ("2.0.0", "1.0.0")
            ],
        }

        result = await self.lookup(self.make(tmp_path), "nofile", mod)

        assert result.install_mod_id == "nofile"
        assert result.latest_version is None
        assert [r.version for r in result.releases] == ["2.0.0", "1.0.0"]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("fixture", "key"),
        [
            ("instruments", "instruments"),
            ("instruments", "vsinstruments"),
            ("instruments", "vsinstrumentsbase"),
            ("carryon", "carryon"),
            ("egocaribautomapmarkers", "automapmarkers"),
            ("egocaribautomapmarkers", "egocaribresinmapmarkers"),
            ("canjewelry", "canjewelry"),
            ("playercorpse", "playercorpse"),
        ],
    )
    async def test_latest_version_is_what_download_mod_selects(
        self, tmp_path: Path, fixture: str, key: str
    ) -> None:
        import respx
        from httpx import Response

        service = self.make(tmp_path)
        mod = _fixture_mod(fixture)
        with respx.mock:
            respx.get(f"https://mods.vintagestory.at/api/mod/{key}").mock(
                return_value=Response(200, json={"statuscode": "200", "mod": mod})
            )
            respx.get("https://mods.vintagestory.at/download").mock(
                return_value=Response(200, content=b"zip")
            )
            looked_up = await service.lookup_mod(key)
            downloaded = await service.api_client.download_mod(key)

        assert downloaded is not None
        assert looked_up.latest_version == downloaded.version
        assert looked_up.install_mod_id == downloaded.release["modidstr"]


class TestLookupReleaseCompatibility:
    """VSS-uegj: every listed release carries its own verdict."""

    make = staticmethod(TestLookupLatestSupportedGameVersion.make)
    lookup = staticmethod(TestLookupLatestSupportedGameVersion.lookup)

    @pytest.mark.asyncio
    async def test_prerelease_and_installed_release_have_their_own_verdicts(
        self, tmp_path: Path
    ) -> None:
        mod = _synthetic_mod("mixed", [("2.0.0-rc.1", ["1.22.7"]), ("1.0.0", ["1.21.0"])])

        result = await self.lookup(self.make(tmp_path), "mixed", mod)

        assert result.latest_version == "1.0.0"
        assert (result.compatibility.mod_version, result.compatibility.status) == (
            "2.0.0-rc.1",
            "compatible",
        )
        assert [(r.version, r.compatibility.model_dump()) for r in result.releases] == [
            ("2.0.0-rc.1", {"status": "compatible", "message": None}),
            (
                "1.0.0",
                {
                    "status": "incompatible",
                    "message": (
                        "Version 1.0.0 is not tagged for 1.22.7; another release of this mod is."
                    ),
                },
            ),
        ]

    @pytest.mark.asyncio
    async def test_no_compatible_release(self, tmp_path: Path) -> None:
        mod = _synthetic_mod("old", [("2.0.0", ["1.21.0"]), ("1.0.0", ["1.20.0"])])

        result = await self.lookup(self.make(tmp_path), "old", mod)

        assert [(r.compatibility.status, r.compatibility.message) for r in result.releases] == [
            ("incompatible", "Last supported game version: 1.21.0.")
        ] * 2

    @pytest.mark.asyncio
    @pytest.mark.parametrize("game_version", ["", mods_module.UNKNOWN_VERSION])
    async def test_unknown_game_version(self, tmp_path: Path, game_version: str) -> None:
        mod = _synthetic_mod("mixed", [("2.0.0-rc.1", ["1.22.7"]), ("1.0.0", ["1.21.0"])])

        result = await self.lookup(self.make(tmp_path, game_version), "mixed", mod)

        assert [(r.compatibility.status, r.compatibility.message) for r in result.releases] == [
            ("not_verified", "Game server version unknown - cannot verify compatibility")
        ] * 2

    @pytest.mark.asyncio
    async def test_another_mod_id_does_not_change_a_verdict(self, tmp_path: Path) -> None:
        """The messages use the releases of the release's own mod ID, not the whole entry."""
        result = await self.lookup(
            self.make(tmp_path, "1.20.0"), "instruments", _fixture_mod("instruments")
        )

        by_modid: dict[str, set[str]] = {}
        for release in result.releases:
            by_modid.setdefault(release.modidstr, set()).add(release.version)
        assert len(by_modid) > 1
        for modid in by_modid:
            own = await self.lookup(
                self.make(tmp_path, "1.20.0"), modid, _fixture_mod("instruments")
            )
            newest = next(r for r in result.releases if r.modidstr == modid)
            assert newest.compatibility.status == own.compatibility.status
            assert newest.compatibility.message == own.compatibility.message

    @pytest.mark.asyncio
    async def test_same_verdict_as_a_lookup_of_that_version(self, tmp_path: Path) -> None:
        service = self.make(tmp_path)
        mod = _fixture_mod("carryon")
        result = await self.lookup(service, "carryon", mod)
        statuses = {r.compatibility.status for r in result.releases}
        assert len(statuses) > 1

        for release in result.releases:
            asked = await self.lookup(service, "carryon", mod, release.version)
            assert asked.compatibility.mod_version == release.version
            assert release.compatibility.status == asked.compatibility.status
            assert release.compatibility.message == asked.compatibility.message


class TestPrepareModFiles:
    """Story 19.4 (Epic 19 ADR-9, ADR-11): the start-up work on mods and the cache."""

    @pytest.fixture
    def service(self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> ModService:
        service = ModService(
            state_dir=tmp_path / "state",
            mods_dir=tmp_path / "mods",
            cache_dir=tmp_path / "cache",
            restart_state=PendingRestartState(),
        )
        service.state_manager.mods_dir.mkdir(parents=True)
        monkeypatch.setattr(mods_module, "get_mod_service", lambda: service)
        return service

    def test_recovers_mods_and_removes_the_old_cache_layout(
        self, service: ModService, tmp_path: Path, captured_logs: StringIO
    ) -> None:
        mods_dir = service.state_manager.mods_dir
        (mods_dir / "Foo.zip.vsm-tmp").write_bytes(b"working copy")
        mods_cache = tmp_path / "cache" / "mods"
        (mods_cache / "11").mkdir(parents=True)
        (mods_cache / "Old.zip").write_bytes(b"old layout")
        (mods_cache / "11" / "New.zip").write_bytes(b"new layout")

        prepare_mod_files()

        assert list(mods_dir.iterdir()) == []
        assert [p.name for p in mods_cache.iterdir()] == ["11"]
        [line] = [
            line
            for line in captured_logs.getvalue().splitlines()
            if "mod_cache_old_layout_removed" in line
        ]
        assert "files" in line
        assert "1" in line

    def test_nothing_to_do_logs_no_removal(
        self, service: ModService, captured_logs: StringIO
    ) -> None:
        prepare_mod_files()

        assert "mod_cache_old_layout_removed" not in captured_logs.getvalue()


class TestRemoveModCache:
    """Story 24.3 (Epic 24 ADR-5 decision 3): the modinfo cache never fails a removal."""

    def test_the_cache_is_removed_with_the_mod(
        self, mod_service: ModService, temp_dirs: tuple[Path, Path]
    ) -> None:
        state_dir, mods_dir = temp_dirs
        create_mod_zip(
            mods_dir / "testmod_1.0.0.zip",
            {"modid": "testmod", "name": "Test Mod", "version": "1.0.0"},
        )
        mod_service.state_manager.sync_state_with_disk()
        assert (state_dir / "mods" / "testmod").is_dir()

        mod_service.remove_mod("testmod")

        assert not (state_dir / "mods" / "testmod").exists()

    def test_a_cache_that_cannot_be_removed_is_logged(
        self,
        mod_service: ModService,
        temp_dirs: tuple[Path, Path],
        monkeypatch: pytest.MonkeyPatch,
        captured_logs: StringIO,
    ) -> None:
        _, mods_dir = temp_dirs
        create_mod_zip(
            mods_dir / "testmod_1.0.0.zip",
            {"modid": "testmod", "name": "Test Mod", "version": "1.0.0"},
        )
        mod_service.state_manager.sync_state_with_disk()

        def refuse(path: Path) -> None:
            raise PermissionError(13, "Permission denied", str(path))

        monkeypatch.setattr("vintagestory_api.services.mod_state.shutil.rmtree", refuse)

        result = mod_service.remove_mod("testmod")

        assert result.slug == "testmod"
        assert mod_service.state_manager.get_mod_by_slug("testmod") is None
        assert not (mods_dir / "testmod_1.0.0.zip").exists()
        assert "mod_modinfo_cache_not_removed" in captured_logs.getvalue()
