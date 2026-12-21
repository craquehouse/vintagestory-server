"""Previewing a RiftLauncher modpack: the comparison, the fingerprint and the game version.

Story 34.2 Tasks 2 to 4 (AC 2 to 4; Epic 34 ADR-3 decisions 2 to 4, ADR-4 decision 2),
and the review's findings on the settings read, the lookups and the request body.
"""

from __future__ import annotations

import errno
import hashlib
import os
from collections.abc import AsyncIterator, Buffer, Iterable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Self, SupportsIndex

import pytest
import respx
from httpx import Response
from test_safe_open import fail_open_of, within_seconds

import vintagestory_api.services.modpack_preview as preview_module
from vintagestory_api.models.moddb import ModDict, normalize_mod
from vintagestory_api.models.modpack import (
    MAX_MODPACK_BYTES,
    ModpackManifest,
    ModpackMod,
    ModpackServer,
    ModpackSetting,
)
from vintagestory_api.models.modpack_preview import ModpackModdbLookup, ModpackSubstitute
from vintagestory_api.models.mods import ModState
from vintagestory_api.services.mod_api import ModApiClient
from vintagestory_api.services.mod_copy import ActiveMod
from vintagestory_api.services.modpack_format import ModpackTooLargeError
from vintagestory_api.services.modpack_preview import (
    PackRow,
    RowLookup,
    canonical_pack_json,
    compare_pack,
    game_version_comparison,
    judge_lookup,
    lookup_rows,
    preview_fingerprint,
    preview_mod,
    preview_settings,
    read_body,
    version_direction,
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


# --- Task 3: the mod database and the starting choice (AC 3)

MOD_URL = "https://mods.vintagestory.at/api/mod/{}"


def rel(
    version: str, fileid: int | None = 1, tags: tuple[str, ...] = ("1.22.7",), modid: str = "a"
) -> dict[str, Any]:
    return {
        "modversion": version,
        "modidstr": modid,
        "fileid": fileid,
        "filename": f"{modid}_{version}.zip",
        "tags": list(tags),
    }


def entry(*releases: dict[str, Any], name: str = "Mod A", assetid: int = 7) -> ModDict:
    mod = normalize_mod({"name": name, "assetid": assetid, "releases": list(releases)})
    assert mod is not None
    return mod


def row(modid: str, version: str, installed: ActiveMod | None = None) -> PackRow:
    [only] = compare_pack(pack((modid, version)), [installed] if installed else []).rows
    return only


class TestJudgeLookup:
    def test_the_packs_release_is_available(self) -> None:
        looked = judge_lookup(row("a", "1.0.0"), entry(rel("1.1.0"), rel("1.0.0")), "1.22.7")

        assert looked.lookup.model_dump() == {
            "status": "available",
            "name": "Mod A",
            "asset_id": 7,
            "mod_id": "a",
            "compatibility": "compatible",
            "substitute": None,
            "message": None,
        }
        assert looked.versions == ["1.1.0", "1.0.0"]

    def test_the_compatibility_of_an_available_release_is_reported(self) -> None:
        looked = judge_lookup(row("a", "1.0.0"), entry(rel("1.0.0", tags=("1.21.3",))), "1.22.7")

        assert looked.lookup.compatibility == "incompatible"

    def test_an_unpublished_version_offers_the_newest_compatible_release(self) -> None:
        mod = entry(
            rel("3.0.0", tags=("1.23.0",)),
            rel("2.1.0", tags=("1.22.0",)),
            rel("2.0.0", tags=("1.22.7",)),
            rel("1.0.0", tags=("1.22.7",)),
        )

        lookup = judge_lookup(row("a", "0.9.0"), mod, "1.22.7").lookup

        assert lookup.status == "unavailable"
        assert lookup.substitute is not None
        assert lookup.substitute.model_dump() == {
            "version": "2.0.0",
            "compatibility": "compatible",
            "direction": None,
        }
        assert lookup.message == "The mod database does not publish version 0.9.0 of 'a'"

    def test_without_an_exact_tag_the_same_major_minor_is_offered(self) -> None:
        mod = entry(rel("3.0.0", tags=("1.23.0",)), rel("2.1.0", tags=("1.22.0",)))

        substitute = judge_lookup(row("a", "0.9.0"), mod, "1.22.7").lookup.substitute

        assert substitute is not None
        assert (substitute.version, substitute.compatibility) == ("2.1.0", "not_verified")

    def test_a_release_without_a_file_is_unavailable_and_never_offered(self) -> None:
        mod = entry(rel("2.0.0", fileid=None), rel("1.0.0", tags=("1.22.1",)))

        lookup = judge_lookup(row("a", "2.0.0"), mod, "1.22.7").lookup

        assert lookup.status == "unavailable"
        assert lookup.substitute is not None and lookup.substitute.version == "1.0.0"
        assert lookup.message == "Version 2.0.0 of 'a' has no downloadable file"

    def test_no_compatible_release_offers_nothing(self) -> None:
        mod = entry(rel("2.0.0", tags=("1.21.3",)))

        lookup = judge_lookup(row("a", "1.0.0"), mod, "1.22.7").lookup

        assert lookup.status == "unavailable"
        assert lookup.substitute is None
        assert lookup.message is not None and "no release with a file suits" in lookup.message

    def test_without_a_game_version_the_newest_release_with_a_file_is_offered(self) -> None:
        mod = entry(rel("3.0.0", fileid=None), rel("2.0.0", tags=("1.21.3",)))

        substitute = judge_lookup(row("a", "1.0.0"), mod, None).lookup.substitute

        assert substitute is not None and substitute.version == "2.0.0"

    def test_a_substitute_for_a_version_change_says_its_direction(self) -> None:
        mod = entry(rel("2.0.0"), rel("1.5.0"))

        substitute = judge_lookup(
            row("a", "9.0.0", active("a", "1.5.0")), mod, "1.22.7"
        ).lookup.substitute

        assert substitute is not None and substitute.direction == "upgrade"

    def test_no_entry_is_not_on_moddb(self) -> None:
        lookup = judge_lookup(row("a", "1.0.0"), None, "1.22.7").lookup

        assert lookup.model_dump(exclude_none=True) == {
            "status": "not-on-moddb",
            "message": "The mod database has no mod 'a'",
        }

    def test_an_entry_of_another_mod_is_not_on_moddb(self) -> None:
        lookup = judge_lookup(row("a", "1.0.0"), entry(rel("1.0.0", modid="b")), "1.22.7").lookup

        assert lookup.status == "not-on-moddb"
        assert lookup.message == "The mod database has no release of mod 'a'"

    def test_the_mod_id_matches_ignoring_case_and_the_databases_spelling_is_kept(self) -> None:
        mod = entry(rel("1.0.0", modid="CarryOn"))

        lookup = judge_lookup(row("carryon", "1.0.0"), mod, "1.22.7").lookup

        assert (lookup.status, lookup.mod_id) == ("available", "CarryOn")


class TestVersionDirection:
    @pytest.mark.parametrize(
        ("target", "installed", "versions", "direction"),
        [
            ("2.0.0", "1.0.0", ["2.0.0", "1.0.0"], "upgrade"),
            ("1.0.0", "2.0.0", ["2.0.0", "1.0.0"], "downgrade"),
            # The mod database's order wins over the numbers
            ("1.0.0", "2.0.0", ["1.0.0", "2.0.0"], "upgrade"),
            ("1.10.0", "1.9.0", None, "upgrade"),
            ("1.9.0", "1.10.0", ["1.10.0"], "downgrade"),
            ("beta", "1.0.0", None, None),
            ("1.0.0", "1.0.0-rc.1", None, None),
        ],
    )
    def test_orders_versions(
        self, target: str, installed: str, versions: list[str] | None, direction: str | None
    ) -> None:
        assert version_direction(target, installed, versions) == direction


class TestLookupRows:
    @respx.mock
    @pytest.mark.asyncio
    async def test_only_additions_and_version_changes_are_looked_up(self, tmp_path: Path) -> None:
        client = ModApiClient(cache_dir=tmp_path)
        respx.get(MOD_URL.format("new")).mock(
            return_value=Response(
                200, json={"statuscode": "200", "mod": {"releases": [rel("1.0.0", modid="new")]}}
            )
        )
        respx.get(MOD_URL.format("other")).mock(
            return_value=Response(200, json={"statuscode": "404"})
        )
        rows = compare_pack(
            pack(("new", "1.0.0"), ("other", "2.0.0"), ("same", "1.0.0"), ("off", "1.0.0")),
            [active("other"), active("same"), active("off", enabled=False), active("gone")],
        ).rows

        looked = await lookup_rows(client, rows, "1.22.7")

        assert {key: v.lookup.status for key, v in looked.items()} == {
            "new": "available",
            "other": "not-on-moddb",
        }
        assert len(respx.calls) == 2

    @respx.mock
    @pytest.mark.asyncio
    async def test_a_failed_lookup_fails_only_its_mod(self, tmp_path: Path) -> None:
        client = ModApiClient(cache_dir=tmp_path)
        respx.get(MOD_URL.format("a")).mock(return_value=Response(500, content=b"down"))
        respx.get(MOD_URL.format("b")).mock(
            return_value=Response(
                200, json={"statuscode": "200", "mod": {"releases": [rel("1", modid="b")]}}
            )
        )

        looked = await lookup_rows(
            client, compare_pack(pack(("a", "1"), ("b", "1")), []).rows, None
        )

        assert looked["a"].lookup.status == "lookup-failed"
        assert looked["a"].lookup.message
        assert looked["b"].lookup.status == "available"

    @respx.mock
    @pytest.mark.asyncio
    async def test_a_mod_id_the_database_cannot_look_up_is_not_on_moddb(
        self, tmp_path: Path
    ) -> None:
        client = ModApiClient(cache_dir=tmp_path)

        looked = await lookup_rows(client, compare_pack(pack(("bad.id", "1")), []).rows, None)

        assert looked["bad.id"].lookup.status == "not-on-moddb"
        assert not respx.calls

    @respx.mock
    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "modid",
        ["https://mods.vintagestory.at/carryon", "mods.vintagestory.at/carryon", " carryon "],
    )
    async def test_a_mod_id_that_is_not_a_slug_sends_no_request(
        self, tmp_path: Path, modid: str
    ) -> None:
        # `get_mod` would ask about "carryon": a link's last segment, or the name stripped
        client = ModApiClient(cache_dir=tmp_path)
        respx.get(MOD_URL.format("carryon")).mock(
            return_value=Response(
                200, json={"statuscode": "200", "mod": {"releases": [rel("1", modid="carryon")]}}
            )
        )
        looked = await lookup_rows(client, compare_pack(pack((modid, "1")), []).rows, None)

        assert looked[modid.lower()].lookup.status == "not-on-moddb"
        assert not respx.calls

    @respx.mock
    @pytest.mark.asyncio
    async def test_lookups_come_from_the_cache(self, tmp_path: Path) -> None:
        client = ModApiClient(cache_dir=tmp_path)
        route = respx.get(MOD_URL.format("a")).mock(
            return_value=Response(200, json={"statuscode": "200", "mod": {"releases": [rel("1")]}})
        )
        rows = compare_pack(pack(("a", "1")), []).rows

        await lookup_rows(client, rows, None)
        await lookup_rows(client, rows, None)

        assert route.call_count == 1


def available(versions: list[str] | None = None) -> RowLookup:
    return RowLookup(ModpackModdbLookup(status="available", name="From DB"), versions)


class TestPreviewMod:
    def test_an_available_addition_starts_chosen(self) -> None:
        mod = preview_mod(row("a", "1.0.0"), available())

        assert mod.model_dump(exclude={"moddb"}) == {
            "modid": "a",
            "name": "From DB",
            "change": "added",
            "pack_version": "1.0.0",
            "installed": None,
            "direction": None,
            "choosable": True,
            "chosen": True,
            "blocked_reason": None,
        }

    def test_a_version_change_says_its_direction_and_starts_chosen(self) -> None:
        mod = preview_mod(row("a", "1.0.0", active("a", "2.0.0")), available(["2.0.0", "1.0.0"]))

        assert (mod.change, mod.direction, mod.choosable, mod.chosen) == (
            "version",
            "downgrade",
            True,
            True,
        )
        assert mod.installed is not None and mod.installed.version == "2.0.0"

    def test_an_unavailable_entry_with_a_substitute_starts_chosen(self) -> None:
        lookup = ModpackModdbLookup(
            status="unavailable",
            substitute=ModpackSubstitute(version="2", compatibility="compatible"),
            message="not published",
        )

        mod = preview_mod(row("a", "1"), RowLookup(lookup, ["2"]))

        assert (mod.choosable, mod.chosen, mod.blocked_reason) == (True, True, None)

    @pytest.mark.parametrize(
        "lookup",
        [
            ModpackModdbLookup(status="unavailable", message="none suits"),
            ModpackModdbLookup(status="not-on-moddb", message="none suits"),
            ModpackModdbLookup(status="lookup-failed", message="none suits"),
        ],
        ids=["unavailable-without-substitute", "not-on-moddb", "lookup-failed"],
    )
    def test_an_entry_that_cannot_be_installed_cannot_be_chosen(
        self, lookup: ModpackModdbLookup
    ) -> None:
        mod = preview_mod(row("a", "1"), RowLookup(lookup, None))

        assert (mod.choosable, mod.chosen, mod.blocked_reason) == (False, False, "none suits")

    @pytest.mark.parametrize("source", ["upload", "url"])
    def test_an_uploaded_or_linked_mods_version_is_not_changed(self, source: str) -> None:
        mod = preview_mod(row("a", "2", active("a", "1", source=source)), available())

        assert (mod.choosable, mod.chosen) == (False, False)
        assert (
            mod.blocked_reason is not None
            and "not changed from the mod database" in mod.blocked_reason
        )

    def test_enabling_starts_chosen_without_a_lookup(self) -> None:
        mod = preview_mod(row("a", "1.0.0", active("a", enabled=False)), None)

        assert (mod.change, mod.moddb, mod.choosable, mod.chosen) == ("enabled", None, True, True)
        assert mod.name == "A"

    def test_a_removal_is_choosable_and_starts_unchosen(self) -> None:
        [removed] = compare_pack(pack(), [active("gone")]).rows

        mod = preview_mod(removed, None)

        assert (mod.change, mod.pack_version, mod.choosable, mod.chosen) == (
            "removed",
            None,
            True,
            False,
        )

    def test_same_needs_nothing(self) -> None:
        mod = preview_mod(row("a", "1.0.0", active("a")), None)

        assert (mod.change, mod.choosable, mod.chosen) == ("same", False, False)

    def test_names_fall_back_to_the_packs_then_the_mod_id(self) -> None:
        named = compare_pack(
            ModpackManifest(
                name="P", game_version="1", mods=[ModpackMod(modid="a", version="1", name="Pack A")]
            ),
            [],
        ).rows[0]
        failed = RowLookup(ModpackModdbLookup(status="lookup-failed", message="x"), None)

        assert preview_mod(named, failed).name == "Pack A"
        assert preview_mod(row("b", "1"), failed).name == "b"


# --- Task 4: settings against ModConfig (AC 2 and 4)


def with_settings(**texts: str) -> ModpackManifest:
    return ModpackManifest(
        name="P",
        game_version="1.22.7",
        mods=[],
        settings={key.replace("__", "/"): ModpackSetting.for_text(t) for key, t in texts.items()},
    )


def settings_of(
    manifest: ModpackManifest, mod_config: Path | None, *, show_text: bool = True
) -> dict[str, Any]:
    return {
        s.key: s.model_dump() for s in preview_settings(manifest, mod_config, show_text=show_text)
    }


@pytest.fixture
def mod_config(tmp_path: Path) -> Path:
    folder = tmp_path / "data" / "ModConfig"
    folder.mkdir(parents=True)
    return folder


class TestSettings:
    def test_new_differs_and_same(self, mod_config: Path) -> None:
        (mod_config / "b.json").write_text('{"x": 1}')
        (mod_config / "sub").mkdir()
        (mod_config / "sub" / "c.json").write_text('{"y": 2}')
        manifest = with_settings(
            **{"a.json": "{}", "b.json": '{"x": 2}', "sub__c.json": '{"y": 2}'}
        )

        result = settings_of(manifest, mod_config)

        assert list(result) == ["a.json", "b.json", "sub/c.json"]
        assert result["a.json"] == {
            "key": "a.json",
            "status": "new",
            "sha256": hashlib.sha256(b"{}").hexdigest(),
            "digest_matches": True,
            "size": 2,
            "disk": None,
            "choosable": True,
            "chosen": False,
            "blocked_reason": None,
        }
        assert result["b.json"]["status"] == "differs"
        assert result["b.json"]["disk"] == {
            "sha256": hashlib.sha256(b'{"x": 1}').hexdigest(),
            "size": 8,
            "text": '{"x": 1}',
            "text_omitted": None,
        }
        assert (result["sub/c.json"]["status"], result["sub/c.json"]["chosen"]) == ("same", False)

    def test_a_missing_folder_makes_the_file_new(self, mod_config: Path) -> None:
        result = settings_of(with_settings(**{"x__y__z.json": "{}"}), mod_config)

        assert result["x/y/z.json"]["status"] == "new"

    def test_no_mod_config_folder_makes_every_file_new(self, tmp_path: Path) -> None:
        result = settings_of(with_settings(**{"a.json": "{}"}), tmp_path / "ModConfig")

        assert result["a.json"]["status"] == "new"

    def test_against_an_empty_world_every_file_is_new(self, mod_config: Path) -> None:
        (mod_config / "a.json").write_text("{}")

        result = settings_of(with_settings(**{"a.json": "{}"}), None)

        assert (result["a.json"]["status"], result["a.json"]["disk"]) == ("new", None)

    def test_a_monitor_key_gets_no_disk_text(self, mod_config: Path) -> None:
        (mod_config / "a.json").write_text('{"password": "hunter2"}')

        disk = settings_of(with_settings(**{"a.json": "{}"}), mod_config, show_text=False)[
            "a.json"
        ]["disk"]

        assert disk["text"] is None
        assert disk["text_omitted"] == "monitor"
        assert disk["size"] == 23

    def test_text_that_is_not_utf8_is_omitted(self, mod_config: Path) -> None:
        (mod_config / "a.json").write_bytes(b'{"x": "\xff"}')

        result = settings_of(with_settings(**{"a.json": "{}"}), mod_config)["a.json"]

        assert result["status"] == "differs"
        assert (result["disk"]["text"], result["disk"]["text_omitted"]) == (None, "not-utf8")

    def test_a_file_past_the_limit_has_no_text(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(preview_module, "DISK_TEXT_MAX_BYTES", 4)
        (mod_config / "a.json").write_text("1234")
        (mod_config / "b.json").write_text("12345")

        result = settings_of(with_settings(**{"a.json": "{}", "b.json": "{}"}), mod_config)

        assert result["a.json"]["disk"]["text"] == "1234"
        assert result["b.json"]["disk"]["text_omitted"] == "too-large"
        assert result["b.json"]["disk"]["sha256"] == hashlib.sha256(b"12345").hexdigest()

    def test_a_same_file_gives_no_text_and_spends_none_of_the_budget(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(preview_module, "DISK_TEXT_TOTAL_MAX_BYTES", 6)
        for name in ("a", "b", "c"):
            (mod_config / f"{name}.json").write_text("123")

        result = settings_of(
            with_settings(**{"a.json": "123", "b.json": "{}", "c.json": "{}"}), mod_config
        )

        assert result["a.json"]["status"] == "same"
        assert result["a.json"]["disk"] == {
            "sha256": hashlib.sha256(b"123").hexdigest(),
            "size": 3,
            "text": None,
            "text_omitted": "same",
        }
        # Both differing files still get their text
        assert [result[f"{n}.json"]["disk"]["text"] for n in "bc"] == ["123", "123"]

    def test_a_monitor_key_is_told_monitor_for_a_same_file(self, mod_config: Path) -> None:
        (mod_config / "a.json").write_text("{}")

        disk = settings_of(with_settings(**{"a.json": "{}"}), mod_config, show_text=False)[
            "a.json"
        ]["disk"]

        assert (disk["text"], disk["text_omitted"]) == (None, "monitor")

    def test_the_texts_together_stay_within_the_limit(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(preview_module, "DISK_TEXT_TOTAL_MAX_BYTES", 6)
        for name in ("a", "b", "c"):
            (mod_config / f"{name}.json").write_text("123")

        result = settings_of(with_settings(**{f"{n}.json": "{}" for n in "abc"}), mod_config)

        assert [result[f"{n}.json"]["disk"]["text"] for n in "abc"] == ["123", "123", None]
        assert result["c.json"]["disk"]["text_omitted"] == "too-large"

    def test_a_symlinked_file_is_blocked_and_not_read(
        self, mod_config: Path, tmp_path: Path
    ) -> None:
        outside = tmp_path / "secret.json"
        outside.write_text('{"secret": true}')
        (mod_config / "a.json").symlink_to(outside)

        result = settings_of(with_settings(**{"a.json": "{}"}), mod_config)["a.json"]

        assert result["status"] == "blocked"
        assert result["disk"] is None
        assert (result["choosable"], result["blocked_reason"]) == (
            False,
            "ModConfig/a.json is a symlink",
        )

    @pytest.mark.parametrize("against_empty", [False, True])
    def test_a_file_in_a_recovery_backup_folder_is_blocked(
        self, mod_config: Path, against_empty: bool
    ) -> None:
        """Story 34.3 review: an import never writes into `.modpack-backup-*`."""
        backup = mod_config / ".modpack-backup-20261220T220230Z"
        backup.mkdir()
        (backup / "a.json").write_text("kept")
        manifest = ModpackManifest(
            name="P",
            game_version="1.22.7",
            mods=[],
            settings={
                ".modpack-backup-20261220T220230Z/a.json": ModpackSetting.for_text("{}"),
                "sub/.modpack-backup-x/b.json": ModpackSetting.for_text("{}"),
            },
        )

        result = settings_of(manifest, None if against_empty else mod_config)

        blocked = result[".modpack-backup-20261220T220230Z/a.json"]
        assert (blocked["status"], blocked["choosable"], blocked["disk"]) == (
            "blocked",
            False,
            None,
        )
        assert blocked["blocked_reason"] == (
            ".modpack-backup-20261220T220230Z is a recovery backup folder "
            "(.modpack-backup-<timestamp>), which an import never writes into"
        )
        # Only ModConfig's own backup folders: one deeper down is an ordinary folder
        assert result["sub/.modpack-backup-x/b.json"]["choosable"] is True

    def test_a_dangling_symlink_is_blocked(self, mod_config: Path, tmp_path: Path) -> None:
        (mod_config / "a.json").symlink_to(tmp_path / "missing.json")

        assert (
            settings_of(with_settings(**{"a.json": "{}"}), mod_config)["a.json"]["status"]
            == "blocked"
        )

    def test_a_symlinked_folder_is_blocked(self, mod_config: Path, tmp_path: Path) -> None:
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "c.json").write_text("{}")
        (mod_config / "sub").symlink_to(outside, target_is_directory=True)

        result = settings_of(with_settings(**{"sub__c.json": "{}"}), mod_config)["sub/c.json"]

        assert (result["status"], result["blocked_reason"]) == (
            "blocked",
            "ModConfig/sub is a symlink",
        )

    def test_a_symlinked_mod_config_blocks_every_file(self, tmp_path: Path) -> None:
        real = tmp_path / "real"
        real.mkdir()
        link = tmp_path / "ModConfig"
        link.symlink_to(real, target_is_directory=True)

        result = settings_of(with_settings(**{"a.json": "{}"}), link)["a.json"]

        assert (result["status"], result["blocked_reason"]) == ("blocked", "ModConfig is a symlink")

    def test_a_folder_in_the_files_place_is_blocked(self, mod_config: Path) -> None:
        (mod_config / "a.json").mkdir()

        result = settings_of(with_settings(**{"a.json": "{}"}), mod_config)["a.json"]

        assert (result["status"], result["blocked_reason"]) == (
            "blocked",
            "ModConfig/a.json is a folder",
        )

    def test_a_file_in_a_folders_place_is_blocked(self, mod_config: Path) -> None:
        (mod_config / "sub").write_text("{}")

        result = settings_of(with_settings(**{"sub__c.json": "{}"}), mod_config)["sub/c.json"]

        assert (result["status"], result["blocked_reason"]) == (
            "blocked",
            "ModConfig/sub is not a folder",
        )

    def test_a_fifo_is_blocked_without_waiting(self, mod_config: Path) -> None:
        os.mkfifo(mod_config / "a.json")

        with within_seconds(5):
            result = settings_of(with_settings(**{"a.json": "{}"}), mod_config)["a.json"]

        assert (result["status"], result["blocked_reason"]) == (
            "blocked",
            "ModConfig/a.json is not a regular file",
        )

    def test_a_folder_swapped_for_a_symlink_while_it_is_read_is_blocked(
        self, mod_config: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        (mod_config / "sub").mkdir()
        (mod_config / "sub" / "c.json").write_text("{}")
        outside = tmp_path / "outside"
        outside.mkdir()
        (outside / "c.json").write_text('{"secret": true}')

        def swap() -> None:
            (mod_config / "sub").rename(tmp_path / "moved")
            (mod_config / "sub").symlink_to(outside, target_is_directory=True)

        fail_open_of(monkeypatch, "sub", swap)

        result = settings_of(with_settings(**{"sub__c.json": "{}"}), mod_config)["sub/c.json"]

        assert (result["status"], result["disk"], result["blocked_reason"]) == (
            "blocked",
            None,
            "ModConfig/sub is a symlink",
        )

    def test_an_unreadable_folder_is_blocked(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # As `chmod 000` would, also when the tests run as root
        (mod_config / "sub").mkdir()
        fail_open_of(monkeypatch, "sub", PermissionError(errno.EACCES, "Permission denied"))

        result = settings_of(with_settings(**{"sub__c.json": "{}"}), mod_config)["sub/c.json"]

        assert (result["status"], result["choosable"], result["blocked_reason"]) == (
            "blocked",
            False,
            "ModConfig/sub could not be read: Permission denied",
        )

    def test_an_unreadable_mod_config_blocks_every_file(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        fail_open_of(monkeypatch, "ModConfig", PermissionError(errno.EACCES, "Permission denied"))

        result = settings_of(with_settings(**{"a.json": "{}"}), mod_config)["a.json"]

        assert result["blocked_reason"] == "ModConfig could not be read: Permission denied"

    def test_a_read_that_fails_is_blocked(
        self, mod_config: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        (mod_config / "a.json").write_text("{}")

        def broken(*args: Any, **kwargs: Any) -> Any:
            raise OSError(errno.EIO, "Input/output error")

        monkeypatch.setattr(preview_module.os, "fdopen", broken)

        result = settings_of(with_settings(**{"a.json": "{}"}), mod_config)["a.json"]

        assert result["blocked_reason"] == "ModConfig/a.json could not be read: Input/output error"

    def test_a_digest_that_does_not_match_cannot_be_chosen(self, mod_config: Path) -> None:
        manifest = ModpackManifest(
            name="P",
            game_version="1",
            mods=[],
            settings={"a.json": ModpackSetting(sha256="0" * 64, text="{}")},
        )

        result = settings_of(manifest, mod_config)["a.json"]

        assert (result["status"], result["digest_matches"], result["choosable"]) == (
            "new",
            False,
            False,
        )
        assert result["blocked_reason"] == (
            "The pack's sha256 is not the digest of its text, so the import refuses it"
        )


# --- The request body (review finding 4)


async def chunks_of(*parts: bytes) -> AsyncIterator[bytes]:
    for part in parts:
        yield part


class TestReadBody:
    @pytest.mark.asyncio
    async def test_reads_the_body(self) -> None:
        assert await read_body(chunks_of(b"ab", b"cd"), "4") == b"abcd"

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "declared",
        [str(MAX_MODPACK_BYTES + 1), "9" * 5000, "0" * 30 + str(MAX_MODPACK_BYTES + 1)],
    )
    async def test_a_declared_length_over_the_limit_is_refused(self, declared: str) -> None:
        with pytest.raises(ModpackTooLargeError):
            await read_body(chunks_of(b"{}"), declared)

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "declared",
        [str(MAX_MODPACK_BYTES), "0" * 30 + "2", "0", "\u00b2", "\u0663", "-1", " 2", ""],
    )
    async def test_any_other_declared_length_is_read_and_counted(self, declared: str) -> None:
        # Unicode digits (², Arabic-Indic 3) are not a length: int() would raise
        assert await read_body(chunks_of(b"{}"), declared) == b"{}"

    @pytest.mark.asyncio
    async def test_exactly_the_limit_is_read(self) -> None:
        half = b"x" * (MAX_MODPACK_BYTES // 2)

        assert len(await read_body(chunks_of(half, half), None)) == MAX_MODPACK_BYTES

    @pytest.mark.asyncio
    async def test_a_chunk_past_the_limit_is_refused_before_it_is_kept(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        # The body's buffer is observed: it never holds more than the limit, so a chunk
        # that would take it past is refused before it is added
        peak: list[int] = [0]

        # Both ways of growing it are watched, so the test holds whichever `read_body`
        # uses (`body.extend(chunk)` or `body += chunk`)
        class WatchedBuffer(bytearray):
            def extend(self, iterable_of_ints: Iterable[SupportsIndex], /) -> None:
                super().extend(iterable_of_ints)
                peak[0] = max(peak[0], len(self))

            def __iadd__(self, value: Buffer, /) -> Self:
                result = super().__iadd__(value)
                peak[0] = max(peak[0], len(self))
                return result

        monkeypatch.setattr(preview_module, "bytearray", WatchedBuffer, raising=False)
        sent: list[bytes] = []

        async def parts() -> AsyncIterator[bytes]:
            for part in (b"x" * MAX_MODPACK_BYTES, b"y"):
                sent.append(part)
                yield part

        with pytest.raises(ModpackTooLargeError):
            await read_body(parts(), None)
        assert len(sent) == 2
        assert peak[0] == MAX_MODPACK_BYTES
