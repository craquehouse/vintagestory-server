"""`GET /worldgen-recommendations` (Story 33.2; Epic 33 ADR-2 decisions 2 to 5)."""

from __future__ import annotations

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
