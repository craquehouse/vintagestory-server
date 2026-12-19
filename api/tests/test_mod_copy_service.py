"""`ModService.copy_from`: making chosen differences from another world (Story 32.4 Task 3).

Epic 32 ADR-4 decisions 3 to 5; AC 2, 5, 6.
"""

from __future__ import annotations

import io
import json
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from vintagestory_api.models.mods import ModCopyChangeKind, ModState
from vintagestory_api.services.mod_copy import SourceMod, read_world_mods
from vintagestory_api.services.mods import ModCopyStep, ModsBusyError, ModService
from vintagestory_api.services.pending_restart import PendingRestartState

T0 = datetime(2026, 12, 1, tzinfo=UTC)


def zip_bytes(modid: str, version: str) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr("modinfo.json", json.dumps({"modid": modid, "name": modid, "version": version}))
    return buffer.getvalue()


def corrupt_zip_bytes(modid: str) -> bytes:
    """An archive whose modinfo.json is a broken deflate stream (`zlib.error` on read)."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("modinfo.json", json.dumps({"modid": modid, "version": "1.0.0"}))
    data = bytearray(buffer.getvalue())
    info = zipfile.ZipFile(io.BytesIO(bytes(data))).infolist()[0]
    start = info.header_offset + 30 + len(info.filename.encode()) + len(info.extra)
    # 0xff starts a deflate block of the reserved type 3: "invalid block type"
    data[start : start + info.compress_size] = b"\xff" * info.compress_size
    return bytes(data)


class Source:
    """The other world: its Mods folder and mods.json."""

    def __init__(self, root: Path) -> None:
        self.data_dir = root / "data"
        self.state_dir = root / "state"
        self.mods_dir = self.data_dir / "Mods"
        self.mods_dir.mkdir(parents=True)
        self.state_dir.mkdir(parents=True)
        self.entries: dict[str, Any] = {}

    def add(self, filename: str, slug: str, version: str = "1.0.0", **extra: Any) -> None:
        (self.mods_dir / filename).write_bytes(zip_bytes(slug, version))
        self.entries[filename] = ModState(
            filename=filename,
            slug=slug,
            version=version,
            enabled=not filename.endswith(".disabled"),
            installed_at=T0,
            **extra,
        ).model_dump(mode="json")
        (self.state_dir / "mods.json").write_text(json.dumps(self.entries))

    def mods(self) -> dict[str, SourceMod]:
        return {m.entry.slug: m for m in read_world_mods("test", self.data_dir, self.state_dir)}

    def step(self, slug: str, change: ModCopyChangeKind) -> ModCopyStep:
        mod = self.mods()[slug]
        return ModCopyStep(slug, change, mod.entry, mod.path)


@pytest.fixture
def source(tmp_path: Path) -> Source:
    return Source(tmp_path / "test")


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
            asset_id=3,
            source="moddb",
        ),
    )
    service.state_manager.save()


def files(service: ModService) -> list[str]:
    return sorted(p.name for p in service.state_manager.mods_dir.iterdir())


def saved(service: ModService) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(service.state_manager.state_file.read_text())
    return data


class TestEachChange:
    """AC 2 (FR422; ADR-4 decision 3)."""

    def test_added_keeps_the_source_entrys_provenance(
        self, service: ModService, source: Source
    ) -> None:
        source.add("a_1.0.0.zip", "a", asset_id=42, source="moddb")
        source.add(
            "b.zip.disabled", "b", "2.0.0", source="url", source_url="https://example.com/b.zip"
        )

        result = service.copy_from(
            [source.step("a", "added"), source.step("b", "added")], from_world="test"
        )

        assert result.failed is None
        assert [(c.slug, c.change) for c in result.copied] == [("a", "added"), ("b", "added")]
        assert files(service) == ["a_1.0.0.zip", "b.zip.disabled"]
        state = saved(service)
        assert state["a_1.0.0.zip"]["asset_id"] == 42
        assert state["a_1.0.0.zip"]["source"] == "moddb"
        assert state["a_1.0.0.zip"]["enabled"] is True
        assert state["b.zip.disabled"]["source"] == "url"
        assert state["b.zip.disabled"]["source_url"] == "https://example.com/b.zip"
        assert state["b.zip.disabled"]["enabled"] is False
        assert state["b.zip.disabled"]["version"] == "2.0.0"
        # The source world is only read
        assert sorted(p.name for p in source.mods_dir.iterdir()) == [
            "a_1.0.0.zip",
            "b.zip.disabled",
        ]

    def test_version_swaps_the_file_with_the_source_provenance_and_enabled_state(
        self, service: ModService, source: Source
    ) -> None:
        install(service, "a_1.zip", "a", "1.0.0")
        source.add("a_2.zip.disabled", "a", "2.0.0", source="upload")

        result = service.copy_from([source.step("a", "version")], from_world="test")

        assert result.failed is None
        assert files(service) == ["a_2.zip.disabled"]
        entry = saved(service)["a_2.zip.disabled"]
        assert (entry["version"], entry["enabled"], entry["source"], entry["asset_id"]) == (
            "2.0.0",
            False,
            "upload",
            0,
        )

    def test_enabled_renames(self, service: ModService, source: Source) -> None:
        install(service, "a.zip", "a")
        install(service, "b.zip.disabled", "b")
        source.add("a.zip.disabled", "a")
        source.add("b.zip", "b")

        result = service.copy_from(
            [source.step("a", "enabled"), source.step("b", "enabled")], from_world="test"
        )

        assert result.failed is None
        assert files(service) == ["a.zip.disabled", "b.zip"]
        assert saved(service)["a.zip.disabled"]["asset_id"] == 3

    def test_removed_removes(self, service: ModService) -> None:
        install(service, "a.zip", "a")

        result = service.copy_from([ModCopyStep("a", "removed")], from_world="test")

        assert result.failed is None
        assert files(service) == []
        assert saved(service) == {}

    def test_a_mod_id_matches_ignoring_case(self, service: ModService, source: Source) -> None:
        install(service, "demo.zip", "demo")
        source.add("demo.zip.disabled", "Demo")

        result = service.copy_from([source.step("Demo", "enabled")], from_world="test")

        assert result.failed is None
        assert files(service) == ["demo.zip.disabled"]

    def test_unchosen_differences_are_not_made(self, service: ModService, source: Source) -> None:
        install(service, "old.zip", "old")
        source.add("a.zip", "a")
        source.add("b.zip", "b")

        service.copy_from([source.step("a", "added")], from_world="test")

        assert files(service) == ["a.zip", "old.zip"]


class TestRestart:
    """AC 5 (ADR-4 decision 4)."""

    def test_no_restart_while_the_game_is_stopped(
        self, service: ModService, source: Source
    ) -> None:
        install(service, "old.zip", "old")
        source.add("a.zip", "a")

        result = service.copy_from(
            [source.step("a", "added"), ModCopyStep("old", "removed")], from_world="test"
        )

        assert result.pending_restart is False
        assert service.restart_state.pending_restart is False

    def test_a_restart_while_the_game_runs(self, service: ModService, source: Source) -> None:
        source.add("a.zip", "a")
        service.set_server_running(True)

        result = service.copy_from([source.step("a", "added")], from_world="test")

        assert result.pending_restart is True
        assert service.restart_state.pending_restart is True

    def test_a_failed_step_that_changed_no_file_needs_no_restart(self, service: ModService) -> None:
        service.set_server_running(True)

        result = service.copy_from([ModCopyStep("ghost", "removed")], from_world="test")

        assert result.failed is not None
        assert result.pending_restart is False
        assert service.restart_state.pending_restart is False

    def test_nothing_copied_needs_no_restart(self, service: ModService) -> None:
        service.set_server_running(True)

        result = service.copy_from([], from_world="test")

        assert result.pending_restart is False


class TestFailurePartWay:
    """AC 6 (ADR-4 decision 5)."""

    def test_stops_at_the_first_failure_and_names_the_changes_made(
        self, service: ModService, source: Source
    ) -> None:
        source.add("a.zip", "a")
        source.add("b.zip", "b")
        source.add("c.zip", "c")
        # A file that is not a mod takes b's name in the active world
        (service.state_manager.mods_dir / "b.zip").write_bytes(b"not a mod")
        steps = [source.step(s, "added") for s in ("a", "b", "c")]

        result = service.copy_from(steps, from_world="test")

        assert [c.slug for c in result.copied] == ["a"]
        assert result.failed is not None
        assert (result.failed.slug, result.failed.change, result.failed.code) == (
            "b",
            "added",
            "MOD_FILE_CONFLICT",
        )
        assert "b.zip" in result.failed.message
        assert files(service) == ["a.zip", "b.zip"]
        assert sorted(saved(service)) == ["a.zip"]

    def test_the_state_matches_the_folder_afterwards(
        self, service: ModService, source: Source
    ) -> None:
        source.add("b.zip", "b")
        # Out of step before the copy: a file dropped in by hand, an entry whose file is gone
        (service.state_manager.mods_dir / "hand.zip").write_bytes(zip_bytes("hand", "1.0.0"))
        install(service, "gone.zip", "gone")
        (service.state_manager.mods_dir / "gone.zip").unlink()
        mod = source.mods()["b"]
        mod.path.unlink()

        result = service.copy_from(
            [ModCopyStep("b", "added", mod.entry, mod.path)], from_world="test"
        )

        assert result.copied == []
        assert result.failed is not None
        assert result.failed.code == "MOD_FILE_MISSING"
        assert sorted(saved(service)) == ["hand.zip"]
        assert sorted(service.state_manager.filenames()) == ["hand.zip"]

    def test_a_source_file_of_another_mod_is_refused(
        self, service: ModService, source: Source
    ) -> None:
        source.add("a.zip", "a")
        mod = source.mods()["a"]
        mod.path.write_bytes(zip_bytes("other", "1.0.0"))

        result = service.copy_from(
            [ModCopyStep("a", "added", mod.entry, mod.path)], from_world="test"
        )

        assert result.failed is not None
        assert result.failed.code == "MOD_FILE_INVALID"
        assert files(service) == []

    def test_an_unreadable_source_archive_fails_the_step_and_stops(
        self, service: ModService, source: Source
    ) -> None:
        """Review (2026-12-18) M3: a corrupt deflate stream is a failed step, not a 500."""
        source.add("a.zip", "a")
        source.add("b.zip", "b")
        source.add("c.zip", "c")
        steps = [source.step(s, "added") for s in ("a", "b", "c")]
        (source.mods_dir / "b.zip").write_bytes(corrupt_zip_bytes("b"))

        result = service.copy_from(steps, from_world="test")

        assert [c.slug for c in result.copied] == ["a"]
        assert result.failed is not None
        assert (result.failed.slug, result.failed.code) == ("b", "MOD_FILE_INVALID")
        assert files(service) == ["a.zip"]

    def test_a_removed_mod_already_gone_fails(self, service: ModService) -> None:
        result = service.copy_from([ModCopyStep("ghost", "removed")], from_world="test")

        assert result.failed is not None
        assert result.failed.code == "MOD_NOT_INSTALLED"

    def test_a_version_change_whose_installed_file_is_gone_fails(
        self, service: ModService, source: Source
    ) -> None:
        install(service, "a_1.zip", "a", "1.0.0")
        (service.state_manager.mods_dir / "a_1.zip").unlink()
        source.add("a_2.zip", "a", "2.0.0")

        result = service.copy_from([source.step("a", "version")], from_world="test")

        assert result.failed is not None
        assert result.failed.code == "MOD_FILE_MISSING"


class TestAfterAFailedSave:
    """Review (2026-12-18) M2: a step whose save failed after its file change."""

    @staticmethod
    def fail_next_save(service: ModService, monkeypatch: pytest.MonkeyPatch) -> None:
        """The state's next save fails, as on a full disk; later ones work."""
        real = service.state_manager.save
        calls: list[int] = []

        def save() -> None:
            calls.append(1)
            if len(calls) == 1:
                raise OSError(28, "No space left on device")
            real()

        monkeypatch.setattr(service.state_manager, "save", save)

    def test_mods_json_matches_the_folder_and_a_restart_is_required(
        self, service: ModService, source: Source, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        install(service, "a.zip", "a")
        source.add("a.zip.disabled", "a")
        step = source.step("a", "enabled")
        service.set_server_running(True)
        self.fail_next_save(service, monkeypatch)

        result = service.copy_from([step], from_world="test")

        assert result.failed is not None
        assert result.failed.code == "MOD_FILE_WRITE_FAILED"
        assert result.copied == []
        assert files(service) == ["a.zip.disabled"]
        assert sorted(saved(service)) == ["a.zip.disabled"]
        assert saved(service)["a.zip.disabled"]["asset_id"] == 3
        assert result.pending_restart is True
        assert service.restart_state.pending_restart is True

    def test_a_removal_is_saved(self, service: ModService, monkeypatch: pytest.MonkeyPatch) -> None:
        install(service, "a.zip", "a")
        self.fail_next_save(service, monkeypatch)

        result = service.copy_from([ModCopyStep("a", "removed")], from_world="test")

        assert result.failed is not None
        assert files(service) == []
        assert saved(service) == {}


class TestDuplicateModIds:
    """Review (2026-12-18) L8: the copy changes the file the comparison resolved."""

    @pytest.fixture(autouse=True)
    def duplicates(self, service: ModService) -> None:
        # Inserted out of name order: the look-up by mod ID would find b_dup.zip first,
        # the comparison resolves the first by name, a_dup.zip
        install(service, "b_dup.zip", "a")
        install(service, "a_dup.zip", "a")

    def test_removed(self, service: ModService) -> None:
        result = service.copy_from([ModCopyStep("a", "removed")], from_world="test")

        assert result.failed is None
        assert files(service) == ["b_dup.zip"]

    def test_enabled(self, service: ModService, source: Source) -> None:
        source.add("a.zip.disabled", "a")

        result = service.copy_from([source.step("a", "enabled")], from_world="test")

        assert result.failed is None
        assert files(service) == ["a_dup.zip.disabled", "b_dup.zip"]


class TestBusy:
    """AC 5: refused as other mod changes are (ADR-4 decision 4)."""

    def test_refused_while_a_mods_lock_is_held(self, service: ModService, source: Source) -> None:
        source.add("a.zip", "a")

        with service._hold("other"), pytest.raises(ModsBusyError):
            service.copy_from([source.step("a", "added")], from_world="test")

        assert files(service) == []

    def test_refused_while_an_update_runs(self, service: ModService, source: Source) -> None:
        source.add("a.zip", "a")

        with pytest.raises(ModsBusyError):
            service.copy_from(
                [source.step("a", "added")], from_world="test", other_operation_running=True
            )

        assert files(service) == []
