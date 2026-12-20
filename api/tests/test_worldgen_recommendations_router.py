"""`GET /worldgen-recommendations` (Story 33.2; Epic 33 ADR-2 decisions 2 to 5)."""

from __future__ import annotations

import io
import json
import os
import zipfile
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient
from world_options_helpers import SURVIVAL, fake_assembly, option, play_style

from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.services.install_recovery import save_installed_version
from vintagestory_api.services.world_options import NO_OPTIONS, clear_cache
from vintagestory_api.services.world_registry import (
    WorldEntry,
    WorldSource,
    WorldsRegistry,
    new_registry,
)
from vintagestory_api.services.worldgen_recommendations import OPERATOR_MAX_BYTES
from vintagestory_api.services.worlds import set_registry, world_for

URL = "/api/v1alpha1/worldgen-recommendations"
T0 = datetime(2026, 12, 20, 15, 0, tzinfo=UTC)


def _registry() -> WorldsRegistry:
    """`main`, active and primary, and `test`, ready."""
    registry = new_registry(T0)
    test = WorldEntry(
        id="test",
        name="Test world",
        state="ready",
        error=None,
        created_at=T0,
        source=WorldSource(start_from="blank", world_id=None),
        size_bytes=None,
        size_at=None,
    )
    return registry.model_copy(
        update={"main_state_moved_at": T0, "worlds": [*registry.worlds, test]}
    )


WORLDGEN = {
    "playstyles": [play_style("surviveandbuild", 5)],
    "worldConfigAttributes": [
        option(
            "landformScale",
            "worldgen",
            ["0.2", "0.5", "1.0", "2", "3"],
            default="1.0",
            onlyDuringWorldCreate=True,
        ),
        option("upheavelCommonness", "worldgen", ["0", "0.3", "1"], default="0.3"),
        option("snowAccum", "worldgen", default="true"),
    ],
}
"""The two options Terra Prety recommends, as game 1.22.7 lists them, and a bool."""


def _install_game(settings: Settings) -> None:
    mods = settings.server_dir / "Mods"
    mods.mkdir(parents=True)
    (mods / "VSSurvivalMod.dll").write_bytes(fake_assembly(SURVIVAL, WORLDGEN))
    settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)
    save_installed_version(settings, "1.22.7")


def _zip(modid: str, version: str) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr("modinfo.json", json.dumps({"modid": modid, "name": modid, "version": version}))
    return buffer.getvalue()


class _Mods:
    """A world's `Mods/` folder and `mods.json`."""

    def __init__(self, settings: Settings, world_id: str) -> None:
        world = world_for(settings, world_id)
        self.mods_dir = world.data_dir / "Mods"
        self.state_file = world.state_dir / "mods.json"
        self.mods_dir.mkdir(parents=True, exist_ok=True)
        self.state_file.parent.mkdir(parents=True, exist_ok=True)
        self.entries: dict[str, Any] = {}

    def add(self, filename: str, slug: str, version: str, *, listed: bool = True) -> None:
        (self.mods_dir / filename).write_bytes(_zip(slug, version))
        if listed:
            self.entries[filename] = {
                "filename": filename,
                "slug": slug,
                "version": version,
                "enabled": not filename.endswith(".disabled"),
                "installed_at": T0.isoformat(),
            }
        self.state_file.write_text(json.dumps(self.entries))


@pytest.fixture
def settings(tmp_path: Path) -> Generator[Settings]:
    settings = Settings(
        data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY
    )
    clear_cache()
    set_registry(_registry())
    app.dependency_overrides[get_settings] = lambda: settings
    yield settings
    app.dependency_overrides.clear()
    clear_cache()


@pytest.fixture
def api(settings: Settings) -> TestClient:
    return TestClient(app)


def _get(api: TestClient, headers: dict[str, str], url: str = URL) -> dict[str, Any]:
    response = api.get(url, headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "ok"
    return body["data"]


class TestRoles:
    def test_admin_and_monitor_may_read(
        self, api: TestClient, admin_headers: dict[str, str], monitor_headers: dict[str, str]
    ) -> None:
        assert _get(api, admin_headers) == _get(api, monitor_headers)

    def test_no_key_is_401(self, api: TestClient) -> None:
        assert api.get(URL).status_code == 401

    def test_a_wrong_key_is_401(self, api: TestClient) -> None:
        assert api.get(URL, headers={"X-API-Key": "wrong"}).status_code == 401


class TestTheWholeList:
    def test_terra_prety_is_shipped(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _install_game(settings)

        data = _get(api, monitor_headers)

        assert data["world"] is None
        assert data["game_version"] == "1.22.7"
        assert data["override_error"] is None
        assert data["conflicts"] == []
        terra = next(r for r in data["recommendations"] if r["modid"] == "terraprety")
        assert terra == {
            "modid": "terraprety",
            "name": "Terra Prety",
            "source_url": "https://mods.vintagestory.at/terraprety",
            "checked_version": "7.11.2-pre.1",
            "map_size_y": 448,
            "world_options": {"landformScale": "3", "upheavelCommonness": "0"},
            "note": (
                "The game warns that this height is not optimized; the mod says to ignore it."
            ),
            "origin": "shipped",
            "installed_version": None,
            "enabled": None,
            "ignored": [],
        }


def _operator_file(settings: Settings, content: str | bytes) -> Path:
    settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)
    path = settings.vsmanager_dir / "worldgen-recommendations.json"
    if isinstance(content, bytes):
        path.write_bytes(content)
    else:
        path.write_text(content, encoding="utf-8")
    return path


def _operator_entries(settings: Settings, entries: dict[str, Any]) -> None:
    _operator_file(settings, json.dumps(entries))


def _by_modid(data: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {r["modid"]: r for r in data["recommendations"]}


OTHER = {
    "name": "Other Worldgen",
    "source_url": "https://mods.vintagestory.at/otherworldgen",
    "checked_version": "2.0.0",
    "map_size_y": 384,
}


class TestTheOperatorFile:
    def test_its_entries_are_added(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(settings, {"otherworldgen": OTHER})

        data = _get(api, monitor_headers)

        assert data["override_error"] is None
        mods = _by_modid(data)
        assert mods["otherworldgen"]["origin"] == "operator"
        assert mods["otherworldgen"]["map_size_y"] == 384
        assert mods["otherworldgen"]["world_options"] == {}
        assert mods["terraprety"]["origin"] == "shipped"

    def test_the_list_is_sorted_by_name(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(
            settings, {"zzz": {**OTHER, "name": "aardvark"}, "aaa": {**OTHER, "name": "Zebra"}}
        )

        names = [r["name"] for r in _get(api, monitor_headers)["recommendations"]]

        assert names == ["aardvark", "Terra Prety", "Zebra"]

    def test_one_name_is_ordered_by_modid(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(
            settings,
            {
                "zzz": {**OTHER, "name": "Same Name"},
                "MMM": {**OTHER, "name": "same name"},
                "aaa": {**OTHER, "name": "SAME NAME"},
            },
        )

        modids = [r["modid"] for r in _get(api, monitor_headers)["recommendations"]]

        assert modids == ["aaa", "MMM", "zzz", "terraprety"]

    def test_an_entry_for_a_shipped_modid_replaces_it_whole(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _install_game(settings)
        _operator_entries(
            settings,
            {
                "terraprety": {
                    "name": "Terra Prety (ours)",
                    "source_url": "https://example.com/terraprety",
                    "checked_version": "8.0.0",
                    "world_options": {"landformScale": "2"},
                }
            },
        )

        terra = _by_modid(_get(api, monitor_headers))["terraprety"]

        assert terra["origin"] == "operator"
        assert terra["name"] == "Terra Prety (ours)"
        assert terra["checked_version"] == "8.0.0"
        assert terra["world_options"] == {"landformScale": "2"}
        # Whole: nothing of the shipped entry survives
        assert terra["map_size_y"] is None
        assert terra["note"] is None

    def test_a_modid_differing_in_case_replaces_it_too(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(settings, {"TerraPrety": {**OTHER, "name": "Terra Prety (ours)"}})

        data = _get(api, monitor_headers)

        assert [r["modid"] for r in data["recommendations"]] == ["TerraPrety"]
        assert data["recommendations"][0]["origin"] == "operator"

    def test_modids_differing_only_in_case_are_all_left_out_and_named(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(
            settings,
            {
                "otherworldgen": OTHER,
                "TerraPrety": {**OTHER, "name": "Terra Prety (first)"},
                "terraprety": {**OTHER, "name": "Terra Prety (second)"},
                "TERRAPRETY": {**OTHER, "name": "Terra Prety (third)"},
            },
        )

        data = _get(api, monitor_headers)

        mods = _by_modid(data)
        # None of them replaces the shipped entry, whichever comes first
        assert mods["terraprety"]["origin"] == "shipped"
        assert mods["terraprety"]["name"] == "Terra Prety"
        assert mods["otherworldgen"]["origin"] == "operator"
        assert data["override_error"] == (
            "worldgen-recommendations.json: entries 'TerraPrety', 'terraprety', 'TERRAPRETY'"
            " name one mod (modids match ignoring case), so none of them is used"
        )

    def test_modids_differing_only_in_case_are_left_out_even_when_one_is_invalid(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(settings, {"newmod": OTHER, "NewMod": {**OTHER, "map_size_y": "448"}})

        data = _get(api, monitor_headers)

        assert "newmod" not in _by_modid(data)
        assert "NewMod" not in _by_modid(data)
        assert "'newmod', 'NewMod' name one mod" in data["override_error"]
        assert "not a valid recommendation" not in data["override_error"]

    def test_no_file_is_no_error(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        data = _get(api, monitor_headers)

        assert data["override_error"] is None
        assert [r["modid"] for r in data["recommendations"]] == ["terraprety"]

    @pytest.mark.parametrize(
        ("content", "problem"),
        [
            ('{"leak-marker" not json', "is not valid JSON"),
            ('{"leak-marker": NaN}', "is not valid JSON"),
            ('["leak-marker"]', "is not a JSON object"),
            ('"leak-marker"', "is not a JSON object"),
            (b'\xff\xfe\x00{"leak-marker"', "cannot be read"),
        ],
    )
    def test_a_file_that_does_not_parse_is_reported_and_the_shipped_entries_served(
        self,
        api: TestClient,
        settings: Settings,
        monitor_headers: dict[str, str],
        content: str | bytes,
        problem: str,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        _operator_file(settings, content)

        data = _get(api, monitor_headers)

        assert problem in data["override_error"]
        assert "worldgen-recommendations.json" in data["override_error"]
        assert [r["modid"] for r in data["recommendations"]] == ["terraprety"]
        assert data["recommendations"][0]["origin"] == "shipped"
        assert "leak-marker" not in data["override_error"]
        log = capsys.readouterr().out
        assert "worldgen_recommendations_override_invalid" in log
        # The reason only, never the file's contents
        assert "leak-marker" not in log

    def _assert_refused(self, data: dict[str, Any], problem: str) -> None:
        assert (
            data["override_error"] == f"worldgen-recommendations.json {problem}, so it is not read"
        )
        assert [r["modid"] for r in data["recommendations"]] == ["terraprety"]
        assert data["recommendations"][0]["origin"] == "shipped"

    def test_a_symlink_is_not_read_through(
        self,
        api: TestClient,
        settings: Settings,
        monitor_headers: dict[str, str],
        tmp_path: Path,
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        target = tmp_path / "elsewhere.json"
        target.write_text(json.dumps({"otherworldgen": OTHER}))
        settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)
        (settings.vsmanager_dir / "worldgen-recommendations.json").symlink_to(target)

        data = _get(api, monitor_headers)

        self._assert_refused(data, "is a symlink")
        assert "worldgen_recommendations_override_invalid" in capsys.readouterr().out

    def test_a_dangling_symlink_is_refused_too(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str], tmp_path: Path
    ) -> None:
        settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)
        (settings.vsmanager_dir / "worldgen-recommendations.json").symlink_to(tmp_path / "gone")

        self._assert_refused(_get(api, monitor_headers), "is a symlink")

    def test_a_fifo_is_not_opened(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        # Opening a FIFO for reading would wait for a writer, holding a worker thread
        settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)
        os.mkfifo(settings.vsmanager_dir / "worldgen-recommendations.json")

        self._assert_refused(_get(api, monitor_headers), "is not a regular file")

    def test_a_folder_is_refused(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        (settings.vsmanager_dir / "worldgen-recommendations.json").mkdir(parents=True)

        self._assert_refused(_get(api, monitor_headers), "is not a regular file")

    def test_a_file_over_1_mib_is_refused(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        content = json.dumps({"otherworldgen": OTHER})
        _operator_file(settings, content + " " * (OPERATOR_MAX_BYTES + 1 - len(content)))

        self._assert_refused(_get(api, monitor_headers), "is larger than 1 MiB")

    def test_a_file_of_exactly_1_mib_is_read(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        content = json.dumps({"otherworldgen": OTHER})
        _operator_file(settings, content + " " * (OPERATOR_MAX_BYTES - len(content)))

        data = _get(api, monitor_headers)

        assert data["override_error"] is None
        assert _by_modid(data)["otherworldgen"]["origin"] == "operator"

    def test_a_bad_entry_is_left_out_and_named_and_the_good_ones_served(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(
            settings,
            {
                "otherworldgen": OTHER,
                "terraprety": {**OTHER, "map_size_y": "448"},
                "nothing": {**OTHER, "map_size_y": None},
                "": OTHER,
                "  ": OTHER,
            },
        )

        data = _get(api, monitor_headers)

        mods = _by_modid(data)
        assert mods["otherworldgen"]["origin"] == "operator"
        # The bad replacement is left out, so the shipped entry stands
        assert mods["terraprety"]["origin"] == "shipped"
        assert "nothing" not in mods
        error = data["override_error"]
        assert "'terraprety'" in error and "map_size_y" in error
        assert "'nothing'" in error and "recommends" in error
        assert error.count("an entry has an empty or blank modid") == 2


class TestTheOperatorFileIsReportedBriefly:
    """The file is the operator's: `override_error` and the log hold only so much of it."""

    def test_a_long_modid_is_cut_short(
        self,
        api: TestClient,
        settings: Settings,
        monitor_headers: dict[str, str],
        capsys: pytest.CaptureFixture[str],
    ) -> None:
        modid = "m" * 64 + "TAIL" * 2500
        _operator_entries(settings, {modid: {**OTHER, "map_size_y": "448"}})

        error = _get(api, monitor_headers)["override_error"]

        assert f"entry '{'m' * 64}…' is not a valid recommendation" in error
        assert "TAIL" not in error
        log = capsys.readouterr().out
        assert "worldgen_recommendations_override_invalid" in log
        assert "TAIL" not in log

    def test_a_long_unknown_field_is_cut_short_and_escaped(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        field = "x\n" + "y" * 62 + "TAIL" * 2500
        _operator_entries(settings, {"newmod": {**OTHER, field: 1}})

        error = _get(api, monitor_headers)["override_error"]

        assert f"(x\\n{'y' * 62}…: Extra inputs are not permitted)" in error
        assert "TAIL" not in error
        assert "\n" not in error

    def test_a_control_character_in_a_modid_shows_escaped(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(settings, {"bad\nmod": {**OTHER, "map_size_y": "448"}})

        error = _get(api, monitor_headers)["override_error"]

        assert "entry 'bad\\nmod' is not a valid recommendation" in error

    def test_only_five_problems_are_named_and_the_rest_counted(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        bad = {**OTHER, "map_size_y": "448"}
        _operator_entries(settings, {f"mod{i:02}": bad for i in range(20)} | {"good": OTHER})

        data = _get(api, monitor_headers)

        error = data["override_error"]
        assert [f"'mod{i:02}'" in error for i in range(20)] == [True] * 5 + [False] * 15
        assert error.endswith("; and 15 more")
        assert _by_modid(data)["good"]["origin"] == "operator"

    def test_five_problems_are_all_named(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        bad = {**OTHER, "map_size_y": "448"}
        _operator_entries(settings, {f"mod{i}": bad for i in range(5)})

        error = _get(api, monitor_headers)["override_error"]

        assert error.count("is not a valid recommendation") == 5
        assert "more" not in error

    def test_many_modids_differing_only_in_case_name_three(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(
            settings, {m: OTHER for m in ["newmod", "NEWMOD", "NewMod", "newMod", "nEwmod"]}
        )

        error = _get(api, monitor_headers)["override_error"]

        assert error == (
            "worldgen-recommendations.json: entries 'newmod', 'NEWMOD', 'NewMod', and 2 more"
            " name one mod (modids match ignoring case), so none of them is used"
        )


class TestOneWorld:
    def test_only_its_installed_mods_with_their_versions(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(settings, {"otherworldgen": OTHER})
        mods = _Mods(settings, "test")
        mods.add("terraprety_7.11.2-pre.1.zip", "terraprety", "7.11.2-pre.1")
        mods.add("somethingelse.zip", "somethingelse", "1.0.0")

        data = _get(api, monitor_headers, f"{URL}?world=test")

        assert data["world"] == "test"
        assert [r["modid"] for r in data["recommendations"]] == ["terraprety"]
        terra = data["recommendations"][0]
        assert terra["installed_version"] == "7.11.2-pre.1"
        assert terra["enabled"] is True
        assert terra["map_size_y"] == 448

    def test_a_disabled_mod_is_still_answered(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        _Mods(settings, "test").add("terraprety.zip.disabled", "terraprety", "7.10.0")

        terra = _get(api, admin_headers, f"{URL}?world=test")["recommendations"][0]

        assert terra["enabled"] is False
        assert terra["installed_version"] == "7.10.0"

    def test_a_mod_only_in_the_folder_counts(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _Mods(settings, "test").add("terraprety.zip", "terraprety", "7.11.2", listed=False)

        data = _get(api, monitor_headers, f"{URL}?world=test")

        assert [r["installed_version"] for r in data["recommendations"]] == ["7.11.2"]

    def test_the_modid_matches_ignoring_case(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _Mods(settings, "test").add("TerraPrety.zip", "TerraPrety", "7.11.2")

        data = _get(api, monitor_headers, f"{URL}?world=test")

        assert [r["modid"] for r in data["recommendations"]] == ["terraprety"]

    def test_the_active_world_too(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _Mods(settings, "main").add("terraprety.zip", "terraprety", "7.11.2")

        data = _get(api, monitor_headers, f"{URL}?world=main")

        assert [r["modid"] for r in data["recommendations"]] == ["terraprety"]

    def test_a_world_without_recommended_mods(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _Mods(settings, "test").add("somethingelse.zip", "somethingelse", "1.0.0")

        data = _get(api, monitor_headers, f"{URL}?world=test")

        assert data["recommendations"] == []
        assert data["conflicts"] == []

    def test_a_world_with_no_mods_at_all(
        self, api: TestClient, monitor_headers: dict[str, str]
    ) -> None:
        assert _get(api, monitor_headers, f"{URL}?world=test")["recommendations"] == []

    def test_an_unknown_world_is_404(
        self, api: TestClient, monitor_headers: dict[str, str]
    ) -> None:
        response = api.get(f"{URL}?world=nope", headers=monitor_headers)

        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "WORLD_NOT_FOUND"

    def test_a_world_whose_mod_list_cannot_be_read_is_409(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        mods = _Mods(settings, "test")
        mods.add("terraprety.zip", "terraprety", "7.11.2")
        mods.state_file.write_text("{not json")

        response = api.get(f"{URL}?world=test", headers=monitor_headers)

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "MODS_SOURCE_UNREADABLE"


class TestCheckedAgainstTheGame:
    def test_an_unknown_option_is_ignored_and_the_others_kept(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _install_game(settings)
        _operator_entries(
            settings,
            {
                "otherworldgen": {
                    **OTHER,
                    "world_options": {"noSuchOption": "1", "landformScale": "2"},
                }
            },
        )

        mod = _by_modid(_get(api, monitor_headers))["otherworldgen"]

        assert mod["world_options"] == {"landformScale": "2"}
        assert mod["map_size_y"] == 384
        assert mod["ignored"] == [
            {
                "code": "noSuchOption",
                "reason": "World option 'noSuchOption' is not one the installed game offers",
            }
        ]

    def test_a_value_the_game_does_not_list_is_ignored(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _install_game(settings)
        _operator_entries(
            settings,
            {
                "otherworldgen": {
                    **OTHER,
                    "world_options": {"landformScale": "4", "upheavelCommonness": "0"},
                }
            },
        )

        mod = _by_modid(_get(api, monitor_headers))["otherworldgen"]

        assert mod["world_options"] == {"upheavelCommonness": "0"}
        [ignored] = mod["ignored"]
        assert ignored["code"] == "landformScale"
        assert "'4'" in ignored["reason"] and "'3'" in ignored["reason"]

    def test_a_bool_is_served_as_a_create_writes_it(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _install_game(settings)
        _operator_entries(
            settings,
            {"otherworldgen": {**OTHER, "world_options": {"snowAccum": "false"}}},
        )

        mod = _by_modid(_get(api, monitor_headers))["otherworldgen"]

        assert mod["world_options"] == {"snowAccum": False}
        assert mod["ignored"] == []

    def test_a_bool_that_is_not_true_or_false_is_ignored(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _install_game(settings)
        _operator_entries(
            settings,
            {"otherworldgen": {**OTHER, "world_options": {"snowAccum": "yes"}}},
        )

        mod = _by_modid(_get(api, monitor_headers))["otherworldgen"]

        assert mod["world_options"] == {}
        assert [i["code"] for i in mod["ignored"]] == ["snowAccum"]

    def test_without_a_game_every_option_is_ignored_and_the_height_kept(
        self, api: TestClient, monitor_headers: dict[str, str]
    ) -> None:
        data = _get(api, monitor_headers)

        assert data["game_version"] is None
        terra = _by_modid(data)["terraprety"]
        assert terra["map_size_y"] == 448
        assert terra["world_options"] == {}
        assert [i["code"] for i in terra["ignored"]] == ["landformScale", "upheavelCommonness"]
        assert "The game is not installed" in terra["ignored"][0]["reason"]

    def test_a_game_whose_assemblies_hold_no_options_ignores_every_option(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        mods = settings.server_dir / "Mods"
        mods.mkdir(parents=True)
        (mods / "VSSurvivalMod.dll").write_bytes(fake_assembly("not json"))
        settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)
        save_installed_version(settings, "1.22.7")

        data = _get(api, monitor_headers)

        assert data["game_version"] == "1.22.7"
        terra = _by_modid(data)["terraprety"]
        assert terra["map_size_y"] == 448
        assert terra["world_options"] == {}
        assert [i["code"] for i in terra["ignored"]] == ["landformScale", "upheavelCommonness"]
        assert terra["ignored"][0]["reason"] == (
            f"The installed game's world options are not known ({NO_OPTIONS}),"
            " so no option can be set"
        )

    @pytest.mark.parametrize("height", [300, 16, 16416, 0])
    def test_a_height_the_game_cannot_take_is_ignored(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str], height: int
    ) -> None:
        _install_game(settings)
        _operator_entries(
            settings,
            {
                "otherworldgen": {
                    **OTHER,
                    "map_size_y": height,
                    "world_options": {"landformScale": "2"},
                }
            },
        )

        mod = _by_modid(_get(api, monitor_headers))["otherworldgen"]

        assert mod["map_size_y"] is None
        assert mod["world_options"] == {"landformScale": "2"}
        [ignored] = mod["ignored"]
        assert ignored["code"] == "map_size_y"
        assert str(height) in ignored["reason"]

    def test_a_world_answer_is_checked_too(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _install_game(settings)
        _operator_entries(
            settings,
            {"terraprety": {**OTHER, "name": "Terra Prety", "world_options": {"gone": "1"}}},
        )
        _Mods(settings, "test").add("terraprety.zip", "terraprety", "7.11.2")

        [terra] = _get(api, monitor_headers, f"{URL}?world=test")["recommendations"]

        assert terra["world_options"] == {}
        assert [i["code"] for i in terra["ignored"]] == ["gone"]


class TestConflicts:
    @pytest.fixture(autouse=True)
    def _game(self, settings: Settings) -> None:
        _install_game(settings)

    def _world_with(self, settings: Settings, entries: dict[str, Any]) -> None:
        _operator_entries(settings, entries)
        mods = _Mods(settings, "test")
        for modid in ["terraprety", *entries]:
            mods.add(f"{modid}.zip", modid, "1.0.0")

    def test_two_heights_are_one_conflict_listing_both(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        self._world_with(settings, {"otherworldgen": OTHER})

        data = _get(api, monitor_headers, f"{URL}?world=test")

        assert data["conflicts"] == [
            {
                "code": "map_size_y",
                "values": [
                    {"modid": "otherworldgen", "name": "Other Worldgen", "value": 384},
                    {"modid": "terraprety", "name": "Terra Prety", "value": 448},
                ],
            }
        ]
        # Nothing is picked: both recommendations stay whole
        mods = _by_modid(data)
        assert mods["terraprety"]["map_size_y"] == 448
        assert mods["otherworldgen"]["map_size_y"] == 384

    def test_the_same_height_is_no_conflict(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        self._world_with(settings, {"otherworldgen": {**OTHER, "map_size_y": 448}})

        assert _get(api, monitor_headers, f"{URL}?world=test")["conflicts"] == []

    def test_only_the_option_they_disagree_on(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        self._world_with(
            settings,
            {
                "otherworldgen": {
                    **OTHER,
                    "map_size_y": None,
                    "world_options": {"landformScale": "2", "upheavelCommonness": "0"},
                }
            },
        )

        conflicts = _get(api, monitor_headers, f"{URL}?world=test")["conflicts"]

        assert [c["code"] for c in conflicts] == ["landformScale"]
        assert [(v["modid"], v["value"]) for v in conflicts[0]["values"]] == [
            ("otherworldgen", "2"),
            ("terraprety", "3"),
        ]

    def test_three_mods_on_one_setting(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        self._world_with(
            settings,
            {"aaa": {**OTHER, "name": "Aaa"}, "bbb": {**OTHER, "name": "Bbb", "map_size_y": 448}},
        )

        [conflict] = _get(api, monitor_headers, f"{URL}?world=test")["conflicts"]

        assert [(v["modid"], v["value"]) for v in conflict["values"]] == [
            ("aaa", 384),
            ("bbb", 448),
            ("terraprety", 448),
        ]

    def test_conflicts_are_sorted_by_code(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        self._world_with(
            settings,
            {"otherworldgen": {**OTHER, "world_options": {"upheavelCommonness": "1"}}},
        )

        conflicts = _get(api, monitor_headers, f"{URL}?world=test")["conflicts"]

        assert [c["code"] for c in conflicts] == ["map_size_y", "upheavelCommonness"]

    def test_an_ignored_value_takes_no_part(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        self._world_with(
            settings,
            {
                "otherworldgen": {
                    **OTHER,
                    "map_size_y": 300,
                    "world_options": {"landformScale": "4"},
                }
            },
        )

        data = _get(api, monitor_headers, f"{URL}?world=test")

        assert data["conflicts"] == []
        assert len(_by_modid(data)["otherworldgen"]["ignored"]) == 2

    def test_a_mod_not_installed_takes_no_part(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(settings, {"otherworldgen": OTHER})
        _Mods(settings, "test").add("terraprety.zip", "terraprety", "1.0.0")

        assert _get(api, monitor_headers, f"{URL}?world=test")["conflicts"] == []

    def test_the_whole_list_has_no_conflicts(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _operator_entries(settings, {"otherworldgen": OTHER})

        data = _get(api, monitor_headers)

        assert len(data["recommendations"]) == 2
        assert data["conflicts"] == []

    def test_true_and_false_are_a_conflict(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        self._world_with(
            settings,
            {
                "aaa": {**OTHER, "map_size_y": 448, "world_options": {"snowAccum": True}},
                "bbb": {**OTHER, "map_size_y": 448, "world_options": {"snowAccum": "false"}},
            },
        )

        conflicts = _get(api, monitor_headers, f"{URL}?world=test")["conflicts"]

        assert conflicts == [
            {
                "code": "snowAccum",
                "values": [
                    {"modid": "aaa", "name": "Other Worldgen", "value": True},
                    {"modid": "bbb", "name": "Other Worldgen", "value": False},
                ],
            }
        ]

    def test_a_bool_written_two_ways_is_no_conflict(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        self._world_with(
            settings,
            {
                "aaa": {**OTHER, "map_size_y": 448, "world_options": {"snowAccum": "true"}},
                "bbb": {**OTHER, "map_size_y": 448, "world_options": {"snowAccum": True}},
            },
        )

        assert _get(api, monitor_headers, f"{URL}?world=test")["conflicts"] == []
