"""The mod service's parts of a modpack import (Story 34.3 Task 1).

`hold_every_mod` (every other mod operation refused while an import runs), `fetch_release`
(a validated release in the download cache, nothing in `Mods/`) and `apply_changes` (the
mod list copy's apply path, with a settings writer).
"""

from __future__ import annotations

import io
import json
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import pytest
import respx
from httpx import Response

import vintagestory_api.services.mods as mods_module
from vintagestory_api.models.mod_updates import StoredRelease
from vintagestory_api.models.mods import ModState
from vintagestory_api.services.mod_api import ModReleaseNotDownloadableError
from vintagestory_api.services.mod_config_copy import ModSettingsWriteError
from vintagestory_api.services.mods import (
    ModCopyStep,
    ModOperationInProgressError,
    ModsBusyError,
    ModService,
    ModValidationError,
    mod_operation_running,
)
from vintagestory_api.services.pending_restart import PendingRestartState

T0 = datetime(2026, 12, 20, tzinfo=UTC)
DOWNLOAD = "https://mods.vintagestory.at/download"


def zip_bytes(modid: str, version: str) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr("modinfo.json", json.dumps({"modid": modid, "name": modid, "version": version}))
    return buffer.getvalue()


@pytest.fixture
def service(tmp_path: Path) -> ModService:
    svc = ModService(
        state_dir=tmp_path / "state",
        mods_dir=tmp_path / "mods",
        restart_state=PendingRestartState(),
        cache_dir=tmp_path / "cache",
        game_version_provider=lambda: "1.22.7",
    )
    svc.state_manager.mods_dir.mkdir(parents=True)
    return svc


def install(service: ModService, filename: str, slug: str, version: str = "1.0.0") -> None:
    (service.state_manager.mods_dir / filename).write_bytes(zip_bytes(slug, version))
    service.state_manager.set_mod_state(
        filename,
        ModState(
            filename=filename,
            slug=slug,
            version=version,
            enabled=not filename.endswith(".disabled"),
            installed_at=T0,
            source="moddb",
        ),
    )
    service.state_manager.save()


def files(service: ModService) -> list[str]:
    return sorted(p.name for p in service.state_manager.mods_dir.iterdir())


def release(modid: str, version: str, fileid: int = 501) -> StoredRelease:
    return StoredRelease(
        modversion=version, modidstr=modid, fileid=fileid, filename=f"{modid}_{version}.zip"
    )


class TestHoldEveryMod:
    """Every other mod operation is refused while an import holds every mod (AC 2)."""

    async def test_single_mod_operations_are_refused(self, service: ModService) -> None:
        install(service, "a.zip", "a")
        install(service, "b.zip.disabled", "b")

        with service.hold_every_mod():
            with pytest.raises(ModOperationInProgressError):
                await service.install_mod("c")
            with pytest.raises(ModOperationInProgressError):
                await service.change_version("a", "2.0.0", confirm=True)
            with pytest.raises(ModOperationInProgressError):
                service.enable_mod("b")
            with pytest.raises(ModOperationInProgressError):
                service.disable_mod("a")
            with pytest.raises(ModOperationInProgressError):
                service.remove_mod("a")

        assert files(service) == ["a.zip", "b.zip.disabled"]

    def test_list_operations_are_refused(self, service: ModService) -> None:
        install(service, "a.zip", "a")

        with service.hold_every_mod():
            with pytest.raises(ModsBusyError):
                service.rescan()
            with pytest.raises(ModsBusyError):
                service.delete_unused_file("a.zip")
            with pytest.raises(ModsBusyError):
                service.copy_from([ModCopyStep("a", "removed")], from_world="test")
            with pytest.raises(ModsBusyError):
                service.apply_changes(
                    [ModCopyStep("a", "removed")], operation="modpack_import", restart_reason="x"
                )
            with pytest.raises(ModsBusyError), service.hold_every_mod():
                pass

        assert files(service) == ["a.zip"]

    def test_the_update_check_fills_in_no_asset_id(self, service: ModService) -> None:
        install(service, "a.zip", "a")

        with service.hold_every_mod():
            assert service.fill_asset_id("a", 42) is False

        assert service.fill_asset_id("a", 42) is True

    def test_a_world_switch_sees_a_mod_operation(
        self, service: ModService, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(mods_module, "_mod_service", service)

        with service.hold_every_mod():
            assert service.operation_running is True
            assert mod_operation_running() is True

        assert service.operation_running is False
        assert mod_operation_running() is False

    def test_refused_while_a_mods_lock_is_held(self, service: ModService) -> None:
        with service._hold("a"), pytest.raises(ModsBusyError), service.hold_every_mod():
            pass

    def test_released_on_an_error(self, service: ModService) -> None:
        with pytest.raises(RuntimeError), service.hold_every_mod():
            raise RuntimeError("boom")

        assert service.operation_running is False
        service.rescan()


class TestFetchRelease:
    """A validated release in the download cache; nothing placed in `Mods/` (AC 1)."""

    async def test_downloads_into_the_cache_once(self, service: ModService) -> None:
        with respx.mock:
            route = respx.get(DOWNLOAD, params={"fileid": "501"}).mock(
                return_value=Response(200, content=zip_bytes("a", "1.0.0"))
            )
            first = await service.fetch_release("a", release("a", "1.0.0"))
            second = await service.fetch_release("a", release("a", "1.0.0"))

        assert first == second
        assert first.is_relative_to(service.cache_dir)
        assert first.name == "a_1.0.0.zip"
        assert route.call_count == 1
        assert files(service) == []

    async def test_an_archive_of_another_mod_or_version_is_refused_and_discarded(
        self, service: ModService
    ) -> None:
        with respx.mock:
            respx.get(DOWNLOAD, params={"fileid": "501"}).mock(
                return_value=Response(200, content=zip_bytes("a", "9.9.9"))
            )
            with pytest.raises(ModValidationError):
                await service.fetch_release("a", release("a", "1.0.0"))

        assert not service.api_client.cache_path(501, "a_1.0.0.zip").exists()

    async def test_a_release_without_a_file_is_refused(self, service: ModService) -> None:
        with pytest.raises(ModReleaseNotDownloadableError):
            await service.fetch_release("a", release("a", "1.0.0", fileid=0))


class TestApplyChanges:
    """The mod list copy's apply path with a settings writer (AC 3, 4)."""

    def test_settings_are_written_after_every_step(self, service: ModService) -> None:
        install(service, "a.zip", "a")
        seen: list[list[str]] = []

        def write() -> int:
            seen.append(files(service))
            return 2

        result = service.apply_changes(
            [ModCopyStep("a", "removed")],
            operation="modpack_import",
            restart_reason="imported",
            write_settings=write,
        )

        assert seen == [[]]
        assert result.failed is None
        assert result.mod_config_files == 2

    def test_settings_are_not_tried_after_a_failed_step(self, service: ModService) -> None:
        calls: list[int] = []

        def write() -> int:
            calls.append(1)
            return 1

        result = service.apply_changes(
            [ModCopyStep("gone", "removed")],
            operation="modpack_import",
            restart_reason="imported",
            write_settings=write,
        )

        assert calls == []
        assert result.failed is not None
        assert result.failed.slug == "gone"
        assert result.failed.code == "MOD_NOT_INSTALLED"

    def test_a_settings_failure_is_reported_with_its_count(self, service: ModService) -> None:
        def write() -> int:
            raise ModSettingsWriteError(1, "Could not write b.json")

        service.set_server_running(True)
        result = service.apply_changes(
            [], operation="modpack_import", restart_reason="imported", write_settings=write
        )

        assert result.failed is not None
        assert (result.failed.slug, result.failed.change) == (None, None)
        assert result.failed.code == "MOD_FILE_WRITE_FAILED"
        assert result.failed.message == "Could not write b.json"
        assert result.mod_config_files == 1
        assert result.pending_restart is True

    def test_a_missing_download_says_it_is_no_longer_in_the_download_cache(
        self, service: ModService, tmp_path: Path
    ) -> None:
        entry = ModState(filename="a.zip", slug="a", version="1.0.0", enabled=True, installed_at=T0)
        result = service.apply_changes(
            [ModCopyStep("a", "added", entry, tmp_path / "gone.zip", from_download=True)],
            operation="modpack_import",
            restart_reason="imported",
        )

        assert result.failed is not None
        assert result.failed.code == "MOD_FILE_MISSING"
        assert result.failed.message == (
            "Cannot install 'a': its downloaded file gone.zip is no longer in the download cache."
        )

    def test_a_download_of_another_mod_says_so(self, service: ModService, tmp_path: Path) -> None:
        archive = tmp_path / "b.zip"
        archive.write_bytes(zip_bytes("b", "1.0.0"))
        entry = ModState(filename="a.zip", slug="a", version="1.0.0", enabled=True, installed_at=T0)
        result = service.apply_changes(
            [ModCopyStep("a", "added", entry, archive, from_download=True)],
            operation="modpack_import",
            restart_reason="imported",
        )

        assert result.failed is not None
        assert result.failed.code == "MOD_FILE_INVALID"
        assert (
            result.failed.message
            == "Cannot install 'a': the downloaded file b.zip is not that mod."
        )

    def test_the_restart_reason_is_the_callers(self, service: ModService) -> None:
        install(service, "a.zip", "a")
        service.set_server_running(True)

        result = service.apply_changes(
            [ModCopyStep("a", "removed")],
            operation="modpack_import",
            restart_reason="Mods were imported from modpack 'Friends'",
        )

        assert result.pending_restart is True
        assert service.restart_state.pending_restart is True
        assert "Mods were imported from modpack 'Friends'" in service.restart_state.pending_changes


class TestForFolders:
    """Story 34.4: a service bound to a new world's folders installs there, sharing the
    download cache, its eviction and the mod database client with the active world's."""

    async def test_installs_into_its_own_folders_only(
        self, service: ModService, tmp_path: Path
    ) -> None:
        install(service, "a.zip", "a")
        bound = service.for_folders(tmp_path / "new" / "state", tmp_path / "new" / "Mods")
        with respx.mock:
            respx.get(DOWNLOAD, params={"fileid": "502"}).mock(
                return_value=Response(200, content=zip_bytes("b", "1.0.0"))
            )
            with service.cache_eviction.pinned() as pins:
                archive = await bound.fetch_release("b", release("b", "1.0.0", 502), pins=pins)
                assert service.cache_eviction.pinned_files  # one eviction for both
                entry = ModState(
                    filename=archive.name,
                    slug="b",
                    version="1.0.0",
                    enabled=True,
                    installed_at=T0,
                    source="moddb",
                    asset_id=7,
                )
                result = bound.apply_changes(
                    [ModCopyStep("b", "added", entry, archive, from_download=True)],
                    operation="modpack_world",
                    restart_reason="x",
                )

        assert result.failed is None
        assert files(bound) == ["b_1.0.0.zip"]
        assert files(service) == ["a.zip"]
        saved = json.loads((tmp_path / "new" / "state" / "mods.json").read_text())
        assert {name: (e["slug"], e["asset_id"]) for name, e in saved.items()} == {
            "b_1.0.0.zip": ("b", 7)
        }
        assert [m.slug for m in service.state_manager.list_mods()] == ["a"]

    def test_shares_the_cache_and_client_but_not_locks_or_restarts(
        self, service: ModService, tmp_path: Path
    ) -> None:
        service.set_server_running(True)
        bound = service.for_folders(tmp_path / "s", tmp_path / "m")

        assert bound.cache_eviction is service.cache_eviction
        assert bound.api_client is service.api_client
        assert bound.cache_dir == service.cache_dir
        assert bound.game_version() == "1.22.7"
        assert bound.restart_state is not service.restart_state
        with service.hold_every_mod():
            assert not bound.operation_running
