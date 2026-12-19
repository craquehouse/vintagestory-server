"""Reading another world's mods and comparing them with the active world's (Story 32.4 Task 1).

Epic 32 ADR-4 decision 2; AC 1.
"""

from __future__ import annotations

import io
import json
import os
import zipfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from vintagestory_api.models.mods import ModState
from vintagestory_api.services.mod_copy import (
    ActiveMod,
    SourceMod,
    SourceModsUnreadableError,
    compare,
    fingerprint,
    is_plain_archive_name,
    read_world_mods,
)
from vintagestory_api.services.mod_state import ModStateManager

T0 = datetime(2026, 12, 1, tzinfo=UTC)


def zip_bytes(modid: str, version: str, name: str | None = None) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr(
            "modinfo.json", json.dumps({"modid": modid, "name": name or modid, "version": version})
        )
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


def entry(filename: str, slug: str, version: str = "1.0.0", **extra: Any) -> ModState:
    return ModState(
        filename=filename,
        slug=slug,
        version=version,
        enabled=not filename.endswith(".disabled"),
        installed_at=T0,
        **extra,
    )


class World:
    """A world that is not active: its Mods folder and its mods.json."""

    def __init__(self, root: Path) -> None:
        self.data_dir = root / "data"
        self.state_dir = root / "state"
        self.mods_dir = self.data_dir / "Mods"
        self.mods_dir.mkdir(parents=True)
        self.state_dir.mkdir(parents=True)
        self.entries: dict[str, ModState] = {}

    def add(self, filename: str, slug: str, version: str = "1.0.0", **extra: Any) -> ModState:
        (self.mods_dir / filename).write_bytes(zip_bytes(slug, version))
        state = entry(filename, slug, version, **extra)
        self.entries[filename] = state
        self.save()
        return state

    def save(self) -> None:
        data = {name: e.model_dump(mode="json") for name, e in self.entries.items()}
        (self.state_dir / "mods.json").write_text(json.dumps(data))

    def read(self) -> list[SourceMod]:
        return read_world_mods("test", self.data_dir, self.state_dir)


@pytest.fixture
def world(tmp_path: Path) -> World:
    return World(tmp_path / "test")


def active(*entries: ModState) -> list[ActiveMod]:
    return [ActiveMod(e, e.slug) for e in entries]


class TestReadWorldMods:
    def test_reads_entries_with_their_provenance(self, world: World) -> None:
        world.add("a_1.0.0.zip", "a", asset_id=12, source="moddb")
        world.add("b.zip.disabled", "b", source="url", source_url="https://example.com/b.zip")

        mods = {m.entry.slug: m for m in world.read()}

        assert mods["a"].entry.asset_id == 12
        assert mods["a"].entry.source == "moddb"
        assert mods["a"].path == world.mods_dir / "a_1.0.0.zip"
        assert mods["b"].entry.enabled is False
        assert mods["b"].entry.source_url == "https://example.com/b.zip"

    def test_writes_nothing_to_the_world(self, world: World) -> None:
        world.add("a.zip", "a")
        (world.mods_dir / "unlisted.zip").write_bytes(zip_bytes("unlisted", "2.0.0"))
        before = (world.state_dir / "mods.json").read_bytes()

        world.read()

        assert (world.state_dir / "mods.json").read_bytes() == before
        assert sorted(p.name for p in world.state_dir.iterdir()) == ["mods.json"]

    def test_leaves_out_an_entry_whose_file_is_gone(self, world: World) -> None:
        world.add("a.zip", "a")
        world.add("gone.zip", "gone")
        (world.mods_dir / "gone.zip").unlink()

        assert [m.entry.slug for m in world.read()] == ["a"]

    def test_lists_an_unlisted_archive_as_found_in_the_folder(self, world: World) -> None:
        (world.mods_dir / "hand.zip.disabled").write_bytes(zip_bytes("hand", "3.0.0", "By Hand"))
        (world.mods_dir / "broken.zip").write_bytes(b"not a zip")
        (world.mods_dir / "notes.txt").write_text("x")

        [mod] = world.read()

        assert mod.entry.slug == "hand"
        assert mod.entry.version == "3.0.0"
        assert mod.entry.enabled is False
        assert mod.entry.source == "folder"
        assert mod.name == "By Hand"

    def test_a_mod_id_listed_twice_keeps_the_first_file(self, world: World) -> None:
        world.add("a_1.zip", "a", "1.0.0")
        world.add("a_2.zip", "A", "2.0.0")
        (world.mods_dir / "a_3.zip").write_bytes(zip_bytes("a", "3.0.0"))

        [mod] = world.read()

        assert mod.entry.filename == "a_1.zip"

    @pytest.mark.parametrize("name", ["../x.zip", "sub/x.zip", "x.txt", "..", ""])
    def test_an_unsafe_entry_name_is_left_out(self, world: World, name: str) -> None:
        world.add("a.zip", "a")
        world.entries[name] = entry("x.zip", "x")
        world.save()
        (world.data_dir / "x.zip").write_bytes(zip_bytes("x", "1.0.0"))

        assert [m.entry.slug for m in world.read()] == ["a"]

    def test_a_symlink_or_folder_is_left_out(self, world: World, tmp_path: Path) -> None:
        outside = tmp_path / "outside.zip"
        outside.write_bytes(zip_bytes("outside", "1.0.0"))
        os.symlink(outside, world.mods_dir / "link.zip")
        world.entries["link.zip"] = entry("link.zip", "outside")
        (world.mods_dir / "folder.zip").mkdir()
        world.entries["folder.zip"] = entry("folder.zip", "folder")
        world.save()

        assert world.read() == []

    def test_a_symlinked_mods_folder_is_not_read(self, world: World, tmp_path: Path) -> None:
        """Review (2026-12-18) L4: no other path of the copy reads through a symlink."""
        world.add("a.zip", "a")
        outside = tmp_path / "outside"
        world.mods_dir.rename(outside)
        os.symlink(outside, world.mods_dir)

        # Refused, not read as empty: every active mod would show as a removal
        with pytest.raises(SourceModsUnreadableError):
            world.read()

    def test_a_mods_folder_that_cannot_be_listed_is_refused(
        self, world: World, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        world.add("a.zip", "a")
        real_iterdir = Path.iterdir

        def iterdir(path: Path) -> Any:
            if path == world.mods_dir:
                raise PermissionError(13, "denied")
            return real_iterdir(path)

        monkeypatch.setattr(Path, "iterdir", iterdir)

        with pytest.raises(SourceModsUnreadableError):
            world.read()

    def test_a_file_gone_while_it_is_read_is_left_out(
        self, world: World, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Review (2026-12-18) L4: removed between the listing and its stat()."""
        world.add("a.zip", "a")
        world.add("b.zip", "b")

        def vanish(self: ModStateManager, slug: str, version: str) -> None:
            if slug == "a":
                (world.mods_dir / "a.zip").unlink()

        monkeypatch.setattr(ModStateManager, "get_cached_metadata", vanish)

        assert [m.entry.slug for m in world.read()] == ["b"]

    def test_an_entry_whose_file_is_gone_hides_no_other_file(self, world: World) -> None:
        """Review (2026-12-18) L5: a gone `Foo.zip` entry and a present `foo.zip` file."""
        world.add("Foo.zip", "foo")
        (world.mods_dir / "Foo.zip").unlink()
        (world.mods_dir / "foo.zip").write_bytes(zip_bytes("foo", "2.0.0"))

        mods = world.read()

        assert [(m.entry.filename, m.entry.version, m.entry.source) for m in mods] == [
            ("foo.zip", "2.0.0", "folder")
        ]

    def test_an_unreadable_unlisted_archive_is_left_out(self, world: World) -> None:
        """Review (2026-12-18) M3: a corrupt archive is logged and skipped, not raised."""
        world.add("a.zip", "a")
        (world.mods_dir / "broken.zip").write_bytes(corrupt_zip_bytes("broken"))

        assert [m.entry.slug for m in world.read()] == ["a"]

    def test_no_mods_json_is_no_mods(self, world: World) -> None:
        assert world.read() == []

    @pytest.mark.parametrize("text", ["{not json", "[]", '{"a.zip": {"slug": "a"}}'])
    def test_an_unreadable_mods_json_is_refused(self, world: World, text: str) -> None:
        (world.state_dir / "mods.json").write_text(text)

        with pytest.raises(SourceModsUnreadableError):
            world.read()

    def test_the_name_comes_from_the_cached_modinfo(self, world: World) -> None:
        world.add("a.zip", "a")
        cache = world.state_dir / "mods" / "a" / "1.0.0"
        cache.mkdir(parents=True)
        (cache / "modinfo.json").write_text(
            json.dumps({"modid": "a", "name": "Alpha", "version": "1.0.0"})
        )

        assert world.read()[0].name == "Alpha"


def test_plain_archive_names() -> None:
    assert is_plain_archive_name("a_1.0.zip")
    assert is_plain_archive_name("a.zip.disabled")
    for name in ("", ".", "..", "a/b.zip", "a\\b.zip", "../a.zip", "a.zip\0", "a.tar"):
        assert not is_plain_archive_name(name)


class TestCompare:
    def test_each_kind_of_difference(self, world: World) -> None:
        world.add("new.zip", "new", asset_id=5, source="moddb")
        world.add("ver_2.zip", "ver", "2.0.0")
        world.add("off.zip.disabled", "off")
        world.add("same.zip", "same")
        mine = active(
            entry("ver_1.zip", "ver", "1.0.0"),
            entry("off.zip", "off"),
            entry("same.zip", "same"),
            entry("gone.zip", "gone", source="upload"),
        )

        differences = compare(mine, world.read())

        assert [(d.slug, d.change) for d in differences] == [
            ("gone", "removed"),
            ("new", "added"),
            ("off", "enabled"),
            ("ver", "version"),
        ]
        by_slug = {d.slug: d for d in differences}
        assert by_slug["new"].active_mod is None
        assert by_slug["new"].from_mod is not None
        assert by_slug["new"].from_mod.asset_id == 5
        assert by_slug["gone"].from_mod is None
        assert by_slug["gone"].active_mod is not None
        assert by_slug["gone"].active_mod.source == "upload"
        ver = by_slug["ver"]
        assert ver.from_mod is not None and ver.active_mod is not None
        assert (ver.from_mod.version, ver.active_mod.version) == ("2.0.0", "1.0.0")
        off = by_slug["off"]
        assert off.from_mod is not None and off.active_mod is not None
        assert (off.from_mod.enabled, off.active_mod.enabled) == (False, True)

    def test_mod_ids_match_ignoring_case(self, world: World) -> None:
        world.add("demo.zip", "Demo")

        assert compare(active(entry("demo.zip", "demo")), world.read()) == []

    def test_a_version_and_enabled_change_is_a_version_change(self, world: World) -> None:
        world.add("a_2.zip.disabled", "a", "2.0.0")

        [difference] = compare(active(entry("a_1.zip", "a", "1.0.0")), world.read())

        assert difference.change == "version"


class TestFingerprint:
    def test_stable_and_order_free(self, world: World) -> None:
        world.add("a.zip", "a")
        world.add("b.zip", "b")
        mine = active(entry("c.zip", "c"), entry("d.zip", "d"))
        source = world.read()

        first = fingerprint("main", "test", mine, source)

        assert first == fingerprint("main", "test", list(reversed(mine)), list(reversed(source)))
        assert len(first) == 64

    def test_changes_with_either_list_the_worlds_or_a_source_file(self, world: World) -> None:
        world.add("a.zip", "a")
        mine = active(entry("c.zip", "c"))
        base = fingerprint("main", "test", mine, world.read())

        assert fingerprint("other", "test", mine, world.read()) != base
        assert fingerprint("main", "other", mine, world.read()) != base
        assert fingerprint("main", "test", active(entry("c.zip.disabled", "c")), world.read()) != (
            base
        )
        assert fingerprint("main", "test", [], world.read()) != base
        (world.mods_dir / "a.zip").write_bytes(zip_bytes("a", "1.0.0") + b"   ")
        assert fingerprint("main", "test", mine, world.read()) != base

    def test_ignores_installed_at(self, world: World) -> None:
        (world.mods_dir / "hand.zip").write_bytes(zip_bytes("hand", "1.0.0"))

        assert fingerprint("main", "test", [], world.read()) == fingerprint(
            "main", "test", [], world.read()
        )
