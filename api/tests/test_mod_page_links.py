"""Mods installed and looked up from their mod page link (VSS-4ry8).

A link copied from a mod's page, https://mods.vintagestory.at/show/mod/79152, names the
mod's asset ID; the mod API looks mods up by mod ID or name only, so the asset ID is
found in the mod list (Sickle: modid 13407, assetid 79152, checked on the live API).
"""

import io
import json
import zipfile
from collections.abc import Generator
from pathlib import Path
from typing import Any
from urllib.parse import quote

import pytest
import respx
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi import FastAPI
from fastapi.testclient import TestClient
from httpx import Response

from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.services.mod_api import (
    ModApiClient,
    ModNotFoundError,
    extract_slug,
    mod_page_asset_id,
)
from vintagestory_api.services.mod_updates import (
    ModUpdateService,
    ModUpdateStore,
    get_mod_update_service,
)
from vintagestory_api.services.mods import ModService, get_mod_service
from vintagestory_api.services.pending_restart import PendingRestartState

API = "https://mods.vintagestory.at/api"


def sickle_zip() -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr(
            zipfile.ZipInfo("modinfo.json", (2026, 1, 1, 0, 0, 0)),
            json.dumps({"modid": "sickle", "name": "Sickle", "version": "1.1.0"}),
        )
    return buffer.getvalue()


LINK = "https://mods.vintagestory.at/show/mod/79152"


def listing_entry(modid: int, assetid: int, name: str) -> dict[str, Any]:
    return {
        "modid": modid,
        "assetid": assetid,
        "downloads": 1,
        "follows": 0,
        "trendingpoints": 0,
        "comments": 0,
        "name": name,
        "summary": "",
        "modidstrs": [name.lower()],
        "author": "someone",
        "urlalias": None,
        "side": "both",
        "type": "mod",
        "logo": None,
        "tags": [],
        "lastreleased": "2026-11-01 10:00:00",
    }


LISTING = {
    "statuscode": "200",
    "mods": [
        listing_entry(13567, 80216, "Temporal Shrines"),
        listing_entry(13407, 79152, "Sickle"),
    ],
}

SICKLE = {
    "modid": 13407,
    "assetid": 79152,
    "name": "Sickle",
    "text": "",
    "author": "someone",
    "urlalias": None,
    "logofilename": None,
    "logofile": None,
    "homepageurl": None,
    "sourcecodeurl": None,
    "trailervideourl": None,
    "issuetrackerurl": None,
    "wikiurl": None,
    "downloads": 1,
    "follows": 0,
    "trendingpoints": 0,
    "comments": 0,
    "side": "both",
    "type": "mod",
    "created": "2026-11-01 10:00:00",
    "lastreleased": "2026-11-01 10:00:00",
    "lastmodified": "2026-11-01 10:00:00",
    "tags": [],
    "releases": [
        {
            "releaseid": 1,
            "mainfile": "https://mods.vintagestory.at/files/asset/1/sickle-1.1.0.zip",
            "filename": "sickle-1.1.0.zip",
            "fileid": 1,
            "downloads": 1,
            "tags": ["1.21.3"],
            "modidstr": "sickle",
            "modversion": "1.1.0",
            "created": "2026-11-01 10:00:00",
            "changelog": "",
        }
    ],
    "screenshots": [],
}


class TestParsing:
    @pytest.mark.parametrize(
        "text",
        [
            LINK,
            "http://mods.vintagestory.at/show/mod/79152",
            "https://mods.vintagestory.at/show/mod/79152/",
            "https://mods.vintagestory.at/show/mod/79152#tab-files",
            "https://mods.vintagestory.at/show/mod/79152?tab=files",
            "mods.vintagestory.at/show/mod/79152",
            "  https://mods.vintagestory.at/show/mod/79152  ",
            "HTTPS://Mods.VintageStory.at/show/mod/79152",
            "Mods.VintageStory.at/show/mod/79152",
        ],
    )
    def test_a_mod_page_link_names_its_asset_id(self, text: str) -> None:
        assert mod_page_asset_id(text) == 79152

    @pytest.mark.parametrize(
        "text",
        [
            "sickle",
            "13407",
            "https://mods.vintagestory.at/sickle",
            "https://mods.vintagestory.at/mod/sickle",
            "https://mods.vintagestory.at/show/mod/",
            "https://mods.vintagestory.at/show/mod/12ab",
            "show/mod/79152x",
            " show/mod/79152 ",
            "https://mods.vintagestory.at/show/mod/0",
            "https://example.com/show/mod/79152",
            "https://evilmods.vintagestory.at/show/mod/79152",
        ],
    )
    def test_other_references_are_not_mod_pages(self, text: str) -> None:
        assert mod_page_asset_id(text) is None

    def test_names_still_parse_as_before(self) -> None:
        assert extract_slug("https://mods.vintagestory.at/smithingplus") == "smithingplus"
        assert extract_slug("https://mods.vintagestory.at/mod/smithingplus") == "smithingplus"
        assert extract_slug("mods.vintagestory.at/smithingplus?tab=files") == "smithingplus"
        assert extract_slug("smithingplus") == "smithingplus"
        assert extract_slug("  smithingplus ") == "smithingplus"


@pytest.mark.asyncio
class TestResolving:
    @respx.mock
    async def test_a_mod_page_link_gives_the_mod_id(self, tmp_path: Path) -> None:
        listing = respx.get(f"{API}/mods").mock(return_value=Response(200, json=LISTING))
        client = ModApiClient(cache_dir=tmp_path)

        assert await client.resolve_reference(LINK) == "13407"
        # The list is cached, as for Browse
        assert await client.resolve_reference(LINK + "#comments") == "13407"
        assert listing.call_count == 1

    @respx.mock
    async def test_an_unknown_asset_id_is_not_found(self, tmp_path: Path) -> None:
        respx.get(f"{API}/mods").mock(return_value=Response(200, json=LISTING))

        with pytest.raises(ModNotFoundError):
            await ModApiClient(cache_dir=tmp_path).resolve_reference(
                "https://mods.vintagestory.at/show/mod/1"
            )

    @respx.mock
    async def test_a_name_needs_no_request(self, tmp_path: Path) -> None:
        listing = respx.get(f"{API}/mods")

        assert await ModApiClient(cache_dir=tmp_path).resolve_reference("sickle") == "sickle"
        assert listing.call_count == 0


@pytest.fixture
def mod_service(tmp_path: Path) -> ModService:
    return ModService(
        state_dir=tmp_path / "state",
        mods_dir=tmp_path / "mods",
        cache_dir=tmp_path / "cache",
        restart_state=PendingRestartState(),
        game_version="1.21.3",
    )


@pytest.fixture
def client(tmp_path: Path, mod_service: ModService) -> Generator[TestClient]:
    settings = Settings(
        api_key_admin=TEST_ADMIN_KEY,
        api_key_monitor=TEST_MONITOR_KEY,
        data_dir=tmp_path,
        debug=True,
    )
    # A store of its own: an install records its lookup in the update service, which
    # otherwise writes to the shared data directory (dev/ under `just test-api`)
    update_service = ModUpdateService(
        store=ModUpdateStore(tmp_path / "state"),
        mod_source=mod_service,
        game_version_provider=lambda: "1.21.3",
    )
    test_app: FastAPI = app
    test_app.dependency_overrides[get_mod_service] = lambda: mod_service
    test_app.dependency_overrides[get_mod_update_service] = lambda: update_service
    test_app.dependency_overrides[get_settings] = lambda: settings
    try:
        yield TestClient(test_app)
    finally:
        test_app.dependency_overrides.clear()


ADMIN = {"X-API-Key": TEST_ADMIN_KEY}


class TestRoutes:
    @respx.mock
    def test_lookup_by_mod_page_link(self, client: TestClient) -> None:
        respx.get(f"{API}/mods").mock(return_value=Response(200, json=LISTING))
        respx.get(f"{API}/mod/13407").mock(
            return_value=Response(200, json={"statuscode": "200", "mod": SICKLE})
        )

        response = client.get(f"/api/v1alpha1/mods/lookup/{LINK}", headers=ADMIN)

        assert response.status_code == 200, response.text
        assert response.json()["data"]["name"] == "Sickle"
        assert response.json()["data"]["slug"] == "13407"

    @respx.mock
    def test_lookup_by_an_unknown_mod_page_is_404(self, client: TestClient) -> None:
        respx.get(f"{API}/mods").mock(return_value=Response(200, json=LISTING))

        response = client.get(
            "/api/v1alpha1/mods/lookup/https://mods.vintagestory.at/show/mod/1",
            headers=ADMIN,
        )

        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "MOD_NOT_FOUND"

    @respx.mock
    def test_install_by_mod_page_link(self, client: TestClient, mod_service: ModService) -> None:
        respx.get(f"{API}/mods").mock(return_value=Response(200, json=LISTING))
        respx.get(f"{API}/mod/13407").mock(
            return_value=Response(200, json={"statuscode": "200", "mod": SICKLE})
        )
        respx.get("https://mods.vintagestory.at/download?fileid=1").mock(
            return_value=Response(200, content=sickle_zip())
        )

        response = client.post("/api/v1alpha1/mods", headers=ADMIN, json={"slug": LINK})

        assert response.status_code == 200, response.text
        assert (response.json()["data"]["slug"], response.json()["data"]["version"]) == (
            "sickle",
            "1.1.0",
        )
        assert mod_service.state_manager.get_mod_by_slug("sickle") is not None

    @respx.mock
    def test_install_by_an_unknown_mod_page_is_404(self, client: TestClient) -> None:
        respx.get(f"{API}/mods").mock(return_value=Response(200, json=LISTING))

        response = client.post(
            "/api/v1alpha1/mods",
            headers=ADMIN,
            json={"slug": "https://mods.vintagestory.at/show/mod/1"},
        )

        assert response.status_code == 404
        assert response.json()["detail"]["code"] == "MOD_NOT_FOUND"

    @respx.mock
    def test_lookup_with_the_link_encoded_as_the_web_sends_it(self, client: TestClient) -> None:
        respx.get(f"{API}/mods").mock(return_value=Response(200, json=LISTING))
        respx.get(f"{API}/mod/13407").mock(
            return_value=Response(200, json={"statuscode": "200", "mod": SICKLE})
        )

        response = client.get(
            f"/api/v1alpha1/mods/lookup/{quote(LINK + '#tab-files', safe='')}", headers=ADMIN
        )

        assert response.status_code == 200, response.text
        assert response.json()["data"]["name"] == "Sickle"

    @pytest.mark.parametrize("route", ["lookup", "install"])
    @respx.mock
    def test_an_unreachable_mod_list_is_502_not_404(self, client: TestClient, route: str) -> None:
        """Review M2: a mod database outage is never reported as "not found"."""
        respx.get(f"{API}/mods").mock(return_value=Response(503))

        response = (
            client.get(f"/api/v1alpha1/mods/lookup/{LINK}", headers=ADMIN)
            if route == "lookup"
            else client.post("/api/v1alpha1/mods", headers=ADMIN, json={"slug": LINK})
        )

        assert response.status_code == 502, response.text
        assert response.json()["detail"]["code"] == "EXTERNAL_API_ERROR"

    @respx.mock
    def test_installing_an_installed_mod_by_its_page_is_refused(
        self, client: TestClient, mod_service: ModService
    ) -> None:
        respx.get(f"{API}/mods").mock(return_value=Response(200, json=LISTING))
        respx.get(f"{API}/mod/13407").mock(
            return_value=Response(200, json={"statuscode": "200", "mod": SICKLE})
        )
        respx.get("https://mods.vintagestory.at/download?fileid=1").mock(
            return_value=Response(200, content=sickle_zip())
        )
        assert (
            client.post("/api/v1alpha1/mods", headers=ADMIN, json={"slug": LINK}).status_code == 200
        )

        response = client.post("/api/v1alpha1/mods", headers=ADMIN, json={"slug": LINK})

        assert response.status_code == 409, response.text
        assert response.json()["detail"]["code"] == "MOD_ALREADY_INSTALLED"
