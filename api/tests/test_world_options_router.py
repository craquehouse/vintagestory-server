"""`GET /world-options` (Story 32.1 Task 4, AC 2 and 3; Epic 32 ADR-1 decisions 4 and 6).

The game is a fake folder whose assemblies are bytes built in the test (AC 5).
"""

from __future__ import annotations

import json
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient
from world_options_helpers import CREATIVE, SURVIVAL, fake_assembly

import vintagestory_api.routers.world_options as world_options_router
from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.services.install_recovery import save_installed_version
from vintagestory_api.services.world_options import NO_OPTIONS, NOT_INSTALLED, clear_cache
from vintagestory_api.services.world_registry import (
    WorldEntry,
    WorldSource,
    WorldsRegistry,
    new_registry,
)
from vintagestory_api.services.worlds import set_registry, world_for

URL = "/api/v1alpha1/world-options"
T0 = datetime(2026, 12, 18, 15, 0, tzinfo=UTC)


def _registry(*, active: str = "main", primary: str = "main") -> WorldsRegistry:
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
        update={
            "main_state_moved_at": T0,
            "worlds": [*registry.worlds, test],
            "active": active,
            "primary": primary,
        }
    )


def _write_config(settings: Settings, world_id: str, world_config: dict[str, Any]) -> None:
    data = world_for(settings, world_id).data_dir
    data.mkdir(parents=True, exist_ok=True)
    (data / "serverconfig.json").write_text(
        json.dumps({"ServerName": world_id, "WorldConfig": world_config})
    )


def _install_game(settings: Settings, *assemblies: bytes) -> None:
    mods = settings.server_dir / "Mods"
    mods.mkdir(parents=True)
    for i, data in enumerate(assemblies):
        (mods / f"Mod{i}.dll").write_bytes(data)
    lang = settings.server_dir / "assets" / "game" / "lang"
    lang.mkdir(parents=True)
    (lang / "en.json").write_text(
        json.dumps(
            {
                "playstyle-preset-surviveandbuild": "Standard",
                "worldconfig-category-worldgen": "World generation",
                "worldattribute-worldClimate": "Climate distribution",
            }
        )
    )
    settings.vsmanager_dir.mkdir(parents=True, exist_ok=True)
    save_installed_version(settings, "1.22.7")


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


def _get(api: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    response = api.get(URL, headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "ok"
    return body["data"]


class TestRoles:
    def test_admin_and_monitor_may_read(
        self,
        api: TestClient,
        settings: Settings,
        admin_headers: dict[str, str],
        monitor_headers: dict[str, str],
    ) -> None:
        _install_game(settings, fake_assembly(SURVIVAL))

        assert _get(api, admin_headers) == _get(api, monitor_headers)

    def test_no_key_is_401(self, api: TestClient) -> None:
        assert api.get(URL).status_code == 401

    def test_a_wrong_key_is_401(self, api: TestClient) -> None:
        assert api.get(URL, headers={"X-API-Key": "wrong"}).status_code == 401


class TestTheAnswer:
    def test_play_styles_and_options_with_labels(
        self, api: TestClient, settings: Settings, monitor_headers: dict[str, str]
    ) -> None:
        _install_game(settings, fake_assembly(CREATIVE), fake_assembly(SURVIVAL))

        data = _get(api, monitor_headers)

        assert data["available"] is True
        assert data["reason"] is None
        assert data["game_version"] == "1.22.7"
        assert [s["code"] for s in data["play_styles"]] == [
            "surviveandbuild",
            "exploration",
            "wilderness",
            "creativebuilding",
        ]
        assert data["play_styles"][0] == {
            "code": "surviveandbuild",
            "label": "Standard",
            "description": None,
            "lang_code": "preset-surviveandbuild",
            "world_type": "standard",
            "play_list_code": "survival",
            "mods": ["game", "survival"],
            "list_order": 5,
            "world_config": {"worldClimate": "realistic"},
        }
        assert [(c["code"], len(c["options"])) for c in data["categories"]] == [
            ("spawnndeath", 2),
            ("survivalchallenges", 1),
            ("worldgen", 1),
        ]
        worldgen = data["categories"][2]
        assert worldgen["label"] == "World generation"
        assert worldgen["options"][0] == {
            "code": "worldClimate",
            "label": "Climate distribution",
            "description": None,
            "category": "worldgen",
            "data_type": "dropdown",
            "default": "realistic",
            "values": [
                {"value": "realistic", "label": "Realistic"},
                {"value": "patchy", "label": "Patchy"},
            ],
            "only_during_world_create": True,
        }

    def test_the_primary_worlds_current_values(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        _install_game(settings, fake_assembly(SURVIVAL))
        _write_config(
            settings,
            "main",
            {
                "PlayStyle": "surviveandbuild",
                "PlayStyleLangCode": "surviveandbuild-bands",
                "WorldType": "standard",
                "WorldConfiguration": {"worldClimate": "patchy", "aModsOption": 3},
            },
        )

        data = _get(api, admin_headers)

        assert data["primary"] == {
            "world_id": "main",
            "play_style": "surviveandbuild",
            "play_style_lang_code": "surviveandbuild-bands",
            "world_type": "standard",
            "world_configuration": {"worldClimate": "patchy", "aModsOption": 3},
            "map_size_y": None,
        }

    def test_the_primary_not_the_active_world(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        _write_config(settings, "main", {"PlayStyle": "surviveandbuild"})
        _write_config(settings, "test", {"PlayStyle": "exploration", "WorldConfiguration": None})

        set_registry(_registry(active="test", primary="main"))
        assert _get(api, admin_headers)["primary"]["play_style"] == "surviveandbuild"

        set_registry(_registry(active="main", primary="test"))
        primary = _get(api, admin_headers)["primary"]
        assert primary["world_id"] == "test"
        assert primary["play_style"] == "exploration"
        assert primary["world_configuration"] is None

    def test_without_a_registry_the_primary_is_main(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        set_registry(None)
        _write_config(settings, "main", {"PlayStyle": "homosapiens"})

        primary = _get(api, admin_headers)["primary"]

        assert primary["world_id"] == "main"
        assert primary["play_style"] == "homosapiens"

    @pytest.mark.parametrize(
        "text",
        [
            None,
            "{not json",
            "[1, 2]",
            '{"WorldConfig": "text"}',
            '{"WorldConfig": {"PlayStyle": 5, "WorldType": null, "WorldConfiguration": []}}',
        ],
    )
    def test_a_missing_or_odd_config_gives_nulls(
        self,
        api: TestClient,
        settings: Settings,
        admin_headers: dict[str, str],
        text: str | None,
    ) -> None:
        if text is not None:
            data_dir = world_for(settings, "main").data_dir
            data_dir.mkdir(parents=True)
            (data_dir / "serverconfig.json").write_text(text)

        assert _get(api, admin_headers)["primary"] == {
            "world_id": "main",
            "play_style": None,
            "play_style_lang_code": None,
            "world_type": None,
            "world_configuration": None,
            "map_size_y": None,
        }

    def test_a_json5_config_is_read(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        data_dir = world_for(settings, "main").data_dir
        data_dir.mkdir(parents=True)
        (data_dir / "serverconfig.json").write_text(
            "\ufeff{WorldConfig: {PlayStyle: 'exploration',},} // the game's own style"
        )

        assert _get(api, admin_headers)["primary"]["play_style"] == "exploration"


class TestAWorldsOwnValues:
    """`?world=<id>` (Story 32.5, maintainer 2026-12-19): the Reset dialog starts from the
    world it resets."""

    def _get_world(self, api: TestClient, headers: dict[str, str], world: str) -> dict[str, Any]:
        response = api.get(URL, params={"world": world}, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()["data"]

    def test_without_the_parameter_world_is_null(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        _write_config(settings, "main", {"PlayStyle": "surviveandbuild"})

        data = _get(api, admin_headers)

        assert data["world"] is None
        assert data["primary"]["play_style"] == "surviveandbuild"

    def test_a_non_primary_worlds_own_values(
        self,
        api: TestClient,
        settings: Settings,
        admin_headers: dict[str, str],
        monitor_headers: dict[str, str],
    ) -> None:
        _install_game(settings, fake_assembly(SURVIVAL))
        _write_config(settings, "main", {"PlayStyle": "surviveandbuild"})
        _write_config(
            settings,
            "test",
            {
                "PlayStyle": "wilderness",
                "PlayStyleLangCode": "wildernesssurvival",
                "WorldType": "standard",
                "WorldConfiguration": {"worldClimate": "patchy"},
            },
        )

        admin = self._get_world(api, admin_headers, "test")
        monitor = self._get_world(api, monitor_headers, "test")

        assert admin == monitor
        assert admin["world"] == {
            "world_id": "test",
            "play_style": "wilderness",
            "play_style_lang_code": "wildernesssurvival",
            "world_type": "standard",
            "world_configuration": {"worldClimate": "patchy"},
            "map_size_y": None,
        }
        # The primary's stay as they are, and so does the catalogue
        assert admin["primary"]["world_id"] == "main"
        assert admin["primary"]["play_style"] == "surviveandbuild"
        assert admin["play_styles"] == _get(api, admin_headers)["play_styles"]

    def test_the_primary_asked_for_by_id(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        _write_config(settings, "main", {"PlayStyle": "exploration"})

        data = self._get_world(api, admin_headers, "main")

        assert data["world"] == data["primary"]

    def test_a_world_without_a_config_gives_nulls(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        assert self._get_world(api, admin_headers, "test")["world"] == {
            "world_id": "test",
            "play_style": None,
            "play_style_lang_code": None,
            "world_type": None,
            "world_configuration": None,
            "map_size_y": None,
        }

    def test_an_unreadable_config_gives_nulls(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        data_dir = world_for(settings, "test").data_dir
        data_dir.mkdir(parents=True)
        (data_dir / "serverconfig.json").write_text("{not json")

        assert self._get_world(api, admin_headers, "test")["world"]["play_style"] is None

    @pytest.mark.parametrize("world", ["nope", "../serverdata", ""])
    def test_an_unknown_world_is_404(
        self,
        api: TestClient,
        admin_headers: dict[str, str],
        monitor_headers: dict[str, str],
        world: str,
    ) -> None:
        for headers in (admin_headers, monitor_headers):
            response = api.get(URL, params={"world": world}, headers=headers)
            assert response.status_code == 404
            assert response.json()["detail"]["code"] == "WORLD_NOT_FOUND"

    def test_a_world_deleted_during_the_catalogue_read_is_404(
        self,
        api: TestClient,
        admin_headers: dict[str, str],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """Re-check: the world is checked again after the (slow) catalogue read."""
        real_read = world_options_router.read_catalogue

        def deleted(_world: str) -> bool:
            return False

        def read_then_delete(settings: Settings) -> Any:
            catalogue = real_read(settings)
            monkeypatch.setattr(world_options_router, "known_world", deleted)
            return catalogue

        monkeypatch.setattr(world_options_router, "read_catalogue", read_then_delete)

        response = api.get(URL, params={"world": "test"}, headers=admin_headers)

        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "WORLD_NOT_FOUND"

    def test_without_a_registry_only_main_is_known(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        set_registry(None)
        _write_config(settings, "main", {"PlayStyle": "homosapiens"})

        assert self._get_world(api, admin_headers, "main")["world"]["play_style"] == "homosapiens"
        response = api.get(URL, params={"world": "test"}, headers=admin_headers)
        assert response.status_code == 404

    def test_no_key_is_401(self, api: TestClient) -> None:
        assert api.get(URL, params={"world": "test"}).status_code == 401


class TestNotAvailable:
    """AC 3: 200 with `available: false` and a reason, never an error."""

    def test_no_game_installed(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        _write_config(settings, "main", {"PlayStyle": "surviveandbuild"})

        data = _get(api, admin_headers)

        assert data["available"] is False
        assert data["reason"] == NOT_INSTALLED
        assert data["game_version"] is None
        assert data["play_styles"] == []
        assert data["categories"] == []
        assert data["primary"]["play_style"] == "surviveandbuild"

    def test_assemblies_without_world_options(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        _install_game(settings, b"MZ" * 200, fake_assembly("not json"))

        data = _get(api, admin_headers)

        assert data["available"] is False
        assert data["reason"] == NO_OPTIONS
        assert data["game_version"] == "1.22.7"


class TestAfterAnInstall:
    """AC 4: the next answer is read from the new version."""

    def test_an_update_is_read_again(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        assert _get(api, admin_headers)["available"] is False

        _install_game(settings, fake_assembly(SURVIVAL))
        first = _get(api, admin_headers)
        assert first["available"] is True
        assert len(first["play_styles"]) == 3

        (settings.server_dir / "Mods" / "Mod1.dll").write_bytes(fake_assembly(CREATIVE))
        save_installed_version(settings, "1.22.8")
        second = _get(api, admin_headers)

        assert second["game_version"] == "1.22.8"
        assert len(second["play_styles"]) == 4


class TestHeight:
    """Story 33.1 AC 4: each world's current height, read as the game decides it (Epic 33
    ADR-1 decision 4; Story 33.0: a non-null `WorldConfig.MapSizeY` wins)."""

    def _write(self, settings: Settings, world_id: str, config: dict[str, Any]) -> None:
        data = world_for(settings, world_id).data_dir
        data.mkdir(parents=True, exist_ok=True)
        (data / "serverconfig.json").write_text(json.dumps(config))

    @pytest.mark.parametrize(
        ("config", "height"),
        [
            ({"MapSizeY": 256, "WorldConfig": {"MapSizeY": None}}, 256),
            ({"MapSizeY": 256, "WorldConfig": {"MapSizeY": 448}}, 448),
            # Stratum leaves null keys out (Epic 33 ADR-3 decision 10)
            ({"MapSizeY": 384, "WorldConfig": {"Seed": "1"}}, 384),
            ({"MapSizeY": 384}, 384),
            ({"WorldConfig": {"MapSizeY": 512}}, 512),
            ({"MapSizeY": None, "WorldConfig": {"MapSizeY": None}}, None),
            ({"WorldConfig": {}}, None),
            # Not integers: read as missing
            ({"MapSizeY": 256, "WorldConfig": {"MapSizeY": "448"}}, 256),
            ({"MapSizeY": True, "WorldConfig": {"MapSizeY": None}}, None),
            ({"MapSizeY": 256.5, "WorldConfig": {"MapSizeY": True}}, None),
        ],
    )
    def test_the_primarys_height(
        self,
        api: TestClient,
        settings: Settings,
        admin_headers: dict[str, str],
        config: dict[str, Any],
        height: int | None,
    ) -> None:
        self._write(settings, "main", config)

        assert _get(api, admin_headers)["primary"]["map_size_y"] == height

    def test_a_missing_config_is_null(
        self, api: TestClient, settings: Settings, admin_headers: dict[str, str]
    ) -> None:
        assert _get(api, admin_headers)["primary"]["map_size_y"] is None

    def test_a_worlds_own_height(
        self,
        api: TestClient,
        settings: Settings,
        admin_headers: dict[str, str],
        monitor_headers: dict[str, str],
    ) -> None:
        self._write(settings, "main", {"MapSizeY": 256, "WorldConfig": {"MapSizeY": None}})
        self._write(settings, "test", {"MapSizeY": 448, "WorldConfig": {"MapSizeY": 448}})

        for headers in (admin_headers, monitor_headers):
            response = api.get(URL, params={"world": "test"}, headers=headers)
            assert response.status_code == 200, response.text
            data = response.json()["data"]
            assert data["world"]["map_size_y"] == 448
            assert data["primary"]["map_size_y"] == 256
