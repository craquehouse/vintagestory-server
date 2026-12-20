"""Previewing a RiftLauncher modpack: the comparison, the fingerprint and the game version.

Story 34.2 Task 2 (AC 2 and 4; Epic 34 ADR-3 decisions 2 and 4, ADR-4 decision 2).
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import pytest

from vintagestory_api.models.modpack import ModpackManifest, ModpackMod, ModpackServer
from vintagestory_api.models.mods import ModState
from vintagestory_api.services.mod_copy import ActiveMod
from vintagestory_api.services.modpack_preview import (
    canonical_pack_json,
    compare_pack,
    game_version_comparison,
    preview_fingerprint,
)

T0 = datetime(2026, 12, 20, 15, 0, tzinfo=UTC)


def pack(*mods: tuple[str, str], **fields: Any) -> ModpackManifest:
    return ModpackManifest(
        name=fields.pop("name", "Pack"),
        game_version=fields.pop("game_version", "1.22.7"),
        mods=[ModpackMod(modid=modid, version=version) for modid, version in mods],
        **fields,
    )


def active(slug: str, version: str = "1.0.0", *, enabled: bool = True, **extra: Any) -> ActiveMod:
    filename = f"{slug}_{version}.zip" + ("" if enabled else ".disabled")
    entry = ModState(
        filename=extra.pop("filename", filename),
        slug=slug,
        version=version,
        enabled=enabled,
        installed_at=extra.pop("installed_at", T0),
        **extra,
    )
    return ActiveMod(entry, slug.capitalize())


def changes(manifest: ModpackManifest, mods: list[ActiveMod]) -> list[tuple[str, str]]:
    return [(row.modid, row.change) for row in compare_pack(manifest, mods).rows]


class TestCompare:
    def test_each_change_kind(self) -> None:
        manifest = pack(("new", "1.0.0"), ("other", "2.0.0"), ("off", "1.0.0"), ("same", "1.0.0"))
        mods = [
            active("other", "1.0.0"),
            active("off", enabled=False),
            active("same"),
            active("gone"),
        ]

        assert changes(manifest, mods) == [
            ("gone", "removed"),
            ("new", "added"),
            ("off", "enabled"),
            ("other", "version"),
            ("same", "same"),
        ]

    def test_another_version_wins_over_disabled(self) -> None:
        assert changes(pack(("a", "2.0.0")), [active("a", "1.0.0", enabled=False)]) == [
            ("a", "version")
        ]

    def test_mod_ids_match_ignoring_case_and_keep_the_packs_spelling(self) -> None:
        rows = compare_pack(pack(("CarryOn", "1.0.0")), [active("carryon")]).rows

        assert [(r.modid, r.change, r.key) for r in rows] == [("CarryOn", "same", "carryon")]
        assert rows[0].active is not None and rows[0].active.entry.slug == "carryon"

    def test_a_removed_mod_keeps_the_worlds_spelling(self) -> None:
        assert changes(pack(("a", "1.0.0")), [active("a"), active("Zed")]) == [
            ("a", "same"),
            ("Zed", "removed"),
        ]

    def test_rows_are_sorted_by_mod_key(self) -> None:
        manifest = pack(("b", "1"), ("A", "1"), ("c", "1"))

        assert [r.modid for r in compare_pack(manifest, []).rows] == ["A", "b", "c"]

    def test_against_no_mods_everything_is_added(self) -> None:
        assert changes(pack(("a", "1"), ("b", "2")), []) == [("a", "added"), ("b", "added")]

    def test_a_mod_listed_twice_keeps_its_first_entry(self) -> None:
        comparison = compare_pack(pack(("a", "1.0.0"), ("b", "1"), ("A", "2.0.0")), [])

        [first, _] = comparison.rows
        assert first.pack_mod is not None and first.pack_mod.version == "1.0.0"
        assert [d.model_dump() for d in comparison.duplicates] == [
            {"index": 2, "modid": "A", "version": "2.0.0"}
        ]

    def test_an_active_mod_listed_twice_keeps_the_first_file_by_name(self) -> None:
        mods = [active("a", "2.0.0", filename="b.zip"), active("a", "1.0.0", filename="a.zip")]

        rows = compare_pack(pack(("a", "1.0.0")), mods).rows

        assert [(r.change, r.active.entry.filename if r.active else None) for r in rows] == [
            ("same", "a.zip")
        ]


class TestFingerprint:
    def test_is_a_sha256_and_stable(self) -> None:
        manifest, mods = pack(("a", "1")), [active("a")]

        first = preview_fingerprint(manifest, "active", "main", mods)

        assert len(first) == 64
        assert first == preview_fingerprint(pack(("a", "1")), "active", "main", [active("a")])

    def test_ignores_the_order_of_the_worlds_list_and_install_times(self) -> None:
        manifest = pack(("a", "1"))
        one = [active("a"), active("b", installed_at=T0)]
        two = [active("b", installed_at=datetime(2027, 1, 1, tzinfo=UTC)), active("a")]

        assert preview_fingerprint(manifest, "active", "main", one) == preview_fingerprint(
            manifest, "active", "main", two
        )

    @pytest.mark.parametrize(
        ("manifest", "world", "mods"),
        [
            (pack(("a", "2")), "main", [active("a")]),
            (pack(("a", "1"), name="Other"), "main", [active("a")]),
            (
                pack(
                    ("a", "1"),
                    servers=[ModpackServer(id="s", name="S", host="example.org", port=42420)],
                ),
                "main",
                [active("a")],
            ),
            (pack(("a", "1")), "other", [active("a")]),
            (pack(("a", "1")), "main", [active("a", "2")]),
            (pack(("a", "1")), "main", [active("a", enabled=False)]),
            (pack(("a", "1")), "main", [active("a", source="upload")]),
            (pack(("a", "1")), "main", [active("a"), active("b")]),
        ],
        ids=[
            "pack-mod-version",
            "pack-name",
            "pack-servers",
            "world",
            "world-mod-version",
            "world-mod-disabled",
            "world-mod-source",
            "world-mod-added",
        ],
    )
    def test_changes_with_either_side(
        self, manifest: ModpackManifest, world: str, mods: list[ActiveMod]
    ) -> None:
        base = preview_fingerprint(pack(("a", "1")), "active", "main", [active("a")])

        assert preview_fingerprint(manifest, "active", world, mods) != base

    def test_against_empty_covers_no_world(self) -> None:
        manifest = pack(("a", "1"))

        empty = preview_fingerprint(manifest, "empty", None, [])

        assert empty != preview_fingerprint(manifest, "active", "main", [])
        assert empty == preview_fingerprint(manifest, "empty", "main", [active("a")])

    def test_the_canonical_json_uses_the_files_names_sorted(self) -> None:
        assert canonical_pack_json(pack(("a", "1"))) == (
            '{"gameVersion":"1.22.7","mods":[{"modid":"a","name":null,"version":"1"}],'
            '"name":"Pack","servers":[],"settings":{}}'
        )


class TestGameVersion:
    @pytest.mark.parametrize(
        ("pack_version", "installed", "comparison"),
        [
            ("1.22.7", "1.22.7", "same"),
            ("1.22", "1.22.0", "same"),
            ("1.21.6", "1.22.7", "older"),
            ("1.23.0", "1.22.7", "newer"),
            ("1.22.0-rc.1", "1.22.0", "older"),
            ("latest", "1.22.7", "unknown"),
            ("1.22.7", None, "unknown"),
            ("1.22.7", "", "unknown"),
        ],
    )
    def test_compares_the_packs_version_with_the_installed_one(
        self, pack_version: str, installed: str | None, comparison: str
    ) -> None:
        result = game_version_comparison(pack_version, installed)

        assert result.model_dump() == {
            "pack": pack_version,
            "installed": installed or None,
            "comparison": comparison,
        }
