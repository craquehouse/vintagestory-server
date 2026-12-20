"""`GET /worldgen-recommendations` (Story 33.2; Epic 33 ADR-2 decisions 2 to 5)."""

from __future__ import annotations

import json
from collections.abc import Generator
from pathlib import Path
from typing import Any

import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient

from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings

URL = "/api/v1alpha1/worldgen-recommendations"


@pytest.fixture
def settings(tmp_path: Path) -> Generator[Settings]:
    settings = Settings(
        data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY
    )
    app.dependency_overrides[get_settings] = lambda: settings
    yield settings
    app.dependency_overrides.clear()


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
    def test_terra_prety_is_shipped(self, api: TestClient, monitor_headers: dict[str, str]) -> None:
        data = _get(api, monitor_headers)

        assert data["world"] is None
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
            "note": terra["note"],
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

    def test_an_entry_for_a_shipped_modid_replaces_it_whole(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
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

    def test_no_file_is_no_error(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        data = _get(api, monitor_headers)

        assert data["override_error"] is None
        assert [r["modid"] for r in data["recommendations"]] == ["terraprety"]

    @pytest.mark.parametrize(
        ("content", "problem"),
        [
            ("{not json", "is not valid JSON"),
            ('{"a": NaN}', "is not valid JSON"),
            ("[]", "is not a JSON object"),
            ('"terraprety"', "is not a JSON object"),
            (b"\xff\xfe\x00{", "cannot be read"),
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
        assert "worldgen_recommendations_override_invalid" in capsys.readouterr().out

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
        assert "empty modid" in error
