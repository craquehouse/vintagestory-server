"""`POST /mods/modpack/import` (Story 34.3; Epic 34 ADR-3 decisions 5 to 9).

AC 1 (each chosen change in mod ID order, substitutes, refused choices), AC 2 (`MODS_CHANGED`
and the busy refusals), AC 3 (settings), AC 4 (a failure part way), AC 5 (Monitor 403),
and a pack RiftLauncher v1.7.0-beta.16's export code wrote (fixture from RiftLauncher
`0938cdb7`, see `tests/fixtures/riftlauncher/README.md`), previewed and imported through
both routes. The mod database and its downloads are mocked with `respx`.
"""

from __future__ import annotations

import io
import itertools
import json
import os
import re
import zipfile
from collections.abc import Generator, Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient
from httpx import Response
from test_modpack_read import FIXTURES

import vintagestory_api.services.world_create as create_module
from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.models.modpack import ModpackSetting
from vintagestory_api.models.mods import ModState
from vintagestory_api.services.mod_updates import (
    ModUpdateService,
    ModUpdateStore,
    get_mod_update_service,
)
from vintagestory_api.services.mods import ModService, get_mod_service
from vintagestory_api.services.pending_restart import PendingRestartState
from vintagestory_api.services.world_create import _Creation
from vintagestory_api.services.world_registry import new_registry
from vintagestory_api.services.worlds import set_registry, world_for

ADMIN = {"X-API-Key": TEST_ADMIN_KEY}
MONITOR = {"X-API-Key": TEST_MONITOR_KEY}
MODS = "/api/v1alpha1/mods"
PREVIEW = f"{MODS}/modpack/preview"
IMPORT = f"{MODS}/modpack/import"
MOD_API = "https://mods.vintagestory.at/api/mod/"
DOWNLOAD = "https://mods.vintagestory.at/download"
T0 = datetime(2026, 12, 20, 15, 0, tzinfo=UTC)


def zip_bytes(
    modid: str, version: str, *, padding: int = 0, dependencies: dict[str, str] | None = None
) -> bytes:
    """A mod archive; `padding` adds that many incompressible bytes (stored, not deflated)."""
    buffer = io.BytesIO()
    info: dict[str, Any] = {"modid": modid, "name": modid, "version": version}
    if dependencies is not None:
        info["dependencies"] = dependencies
    with zipfile.ZipFile(buffer, "w") as zf:
        zf.writestr("modinfo.json", json.dumps(info))
        if padding:
            zf.writestr("padding.bin", os.urandom(padding), compress_type=zipfile.ZIP_STORED)
    return buffer.getvalue()


class ModDb:
    """The mod database: entries by mod ID, and each release's download."""

    def __init__(self) -> None:
        self.entries: dict[str, dict[str, Any]] = {}
        self.files: dict[int, bytes] = {}
        self.broken: set[int] = set()
        self.down = False
        self.asked: list[str] = []
        """The mod IDs looked up, as sent."""
        self._ids = itertools.count(5000)

    def serve(
        self,
        modid: str,
        *versions: str,
        tags: list[str] | None = None,
        padding: int = 0,
        dependencies: dict[str, str] | None = None,
    ) -> None:
        releases: list[dict[str, Any]] = []
        for version in versions:
            fileid = next(self._ids)
            self.files[fileid] = zip_bytes(
                modid, version, padding=padding, dependencies=dependencies
            )
            releases.append(
                {
                    "modversion": version,
                    "modidstr": modid,
                    "fileid": fileid,
                    "filename": f"{modid}_{version}.zip",
                    "tags": tags or ["1.22.7"],
                }
            )
        self.entries[modid] = {
            "statuscode": "200",
            "mod": {"name": modid.capitalize(), "assetid": 700, "releases": releases},
        }

    def fileid(self, modid: str, version: str) -> int:
        releases = self.entries[modid]["mod"]["releases"]
        return next(r["fileid"] for r in releases if r["modversion"] == version)

    def lookup(self, request: httpx.Request) -> Response:
        self.asked.append(request.url.path.rsplit("/", 1)[-1])
        if self.down:
            return Response(503)
        # Matched ignoring case, as the live mod database matches (checked 2026-12-20;
        # agentdocs/vintagestory-modapi.md), so a pack may spell a mod ID as it likes
        modid = request.url.path.rsplit("/", 1)[-1].lower()
        found = {key.lower(): entry for key, entry in self.entries.items()}
        return Response(200, json=found.get(modid, {"statuscode": "404"}))

    def download(self, request: httpx.Request) -> Response:
        fileid = int(request.url.params["fileid"])
        if fileid in self.broken or fileid not in self.files:
            return Response(500)
        return Response(200, content=self.files[fileid])


@pytest.fixture
def moddb() -> Iterator[ModDb]:
    db = ModDb()
    with respx.mock:
        respx.get(url__regex=re.escape(MOD_API) + r".+").mock(side_effect=db.lookup)
        respx.get(url__startswith=DOWNLOAD).mock(side_effect=db.download)
        yield db


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY
    )


@pytest.fixture
def service(settings: Settings) -> ModService:
    set_registry(new_registry(T0))
    main = world_for(settings, "main")
    svc = ModService(
        state_dir=main.state_dir,
        mods_dir=main.data_dir / "Mods",
        restart_state=PendingRestartState(),
        cache_dir=settings.cache_dir,
        game_version_provider=lambda: "1.22.7",
    )
    svc.state_manager.mods_dir.mkdir(parents=True)
    return svc


@pytest.fixture
def update_service(settings: Settings, service: ModService) -> ModUpdateService:
    return ModUpdateService(
        store=ModUpdateStore(world_for(settings, "main").state_dir),
        mod_source=service,
        game_version_provider=lambda: "1.22.7",
    )


@pytest.fixture
def mod_config(settings: Settings, service: ModService) -> Path:
    return world_for(settings, "main").data_dir / "ModConfig"


@pytest.fixture
def client(
    settings: Settings, service: ModService, update_service: ModUpdateService
) -> Generator[TestClient]:
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_mod_service] = lambda: service
    app.dependency_overrides[get_mod_update_service] = lambda: update_service
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


def install(service: ModService, slug: str, version: str = "1.0.0", **extra: Any) -> None:
    """A mod in the active world, as the manager installs it."""
    enabled = extra.pop("enabled", True)
    filename = f"{slug}_{version}.zip" + ("" if enabled else ".disabled")
    (service.state_manager.mods_dir / filename).write_bytes(zip_bytes(slug, version))
    service.state_manager.set_mod_state(
        filename,
        ModState(
            filename=filename,
            slug=slug,
            version=version,
            enabled=enabled,
            installed_at=T0,
            source=extra.pop("source", "moddb"),
            **extra,
        ),
    )
    service.state_manager.save()


def pack(*mods: tuple[str, str], **fields: Any) -> dict[str, Any]:
    return {
        "name": "Friends",
        "gameVersion": "1.22.7",
        "mods": [{"modid": m, "version": v} for m, v in mods],
        **fields,
    }


def settings_block(**texts: str) -> dict[str, Any]:
    return {
        key.replace("__", "/").replace("_json", ".json"): ModpackSetting.for_text(t).model_dump()
        for key, t in texts.items()
    }


def preview(client: TestClient, document: dict[str, Any]) -> dict[str, Any]:
    response = client.post(PREVIEW, content=json.dumps(document).encode(), headers=ADMIN)
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()["data"]
    return data


def chosen(data: dict[str, Any]) -> list[dict[str, str]]:
    """The preview's starting choice, as the web would send it."""
    choices: list[dict[str, str]] = []
    for mod in data["mods"]:
        if not mod["chosen"]:
            continue
        choice = {"modid": mod["modid"]}
        moddb: dict[str, Any] | None = mod["moddb"]
        if moddb is not None and moddb["status"] == "unavailable":
            choice["version"] = moddb["substitute"]["version"]
        choices.append(choice)
    return choices


def do_import(
    client: TestClient,
    document: dict[str, Any],
    fingerprint: str,
    mods: list[Any],
    settings: list[str] | None = None,
    headers: dict[str, str] = ADMIN,
) -> Any:
    body = {"pack": document, "fingerprint": fingerprint, "mods": mods, "settings": settings or []}
    return client.post(IMPORT, content=json.dumps(body).encode(), headers=headers)


def files(service: ModService) -> list[str]:
    return sorted(p.name for p in service.state_manager.mods_dir.iterdir())


def saved(service: ModService) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(service.state_manager.state_file.read_text())
    return data


class TestImport:
    """AC 1 and 4 (FR440, FR444; ADR-3 decision 5)."""

    def test_makes_each_chosen_change_in_mod_id_order(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        install(service, "upgrade", "1.0.0")
        install(service, "off", "1.0.0", enabled=False)
        install(service, "same", "1.0.0")
        install(service, "gone", "1.0.0")
        moddb.serve("new", "1.0.0")
        moddb.serve("upgrade", "2.0.0", "1.0.0")
        document = pack(("new", "1.0.0"), ("Upgrade", "2.0.0"), ("off", "1.0.0"), ("same", "1.0.0"))
        data = preview(client, document)
        mods = [*chosen(data), {"modid": "gone"}]

        response = do_import(client, document, data["fingerprint"], mods)

        assert response.status_code == 200, response.text
        result = response.json()["data"]
        assert result["done"] == [
            {"modid": "gone", "change": "removed", "version": None},
            {"modid": "new", "change": "added", "version": "1.0.0"},
            {"modid": "off", "change": "enabled", "version": None},
            {"modid": "Upgrade", "change": "version", "version": "2.0.0"},
        ]
        assert result["failed"] is None
        assert result["not_tried"] == []
        assert result["pending_restart"] is False
        assert files(service) == [
            "new_1.0.0.zip",
            "off_1.0.0.zip",
            "same_1.0.0.zip",
            "upgrade_2.0.0.zip",
        ]
        state = saved(service)
        assert sorted(state) == files(service)
        assert state["new_1.0.0.zip"]["source"] == "moddb"
        assert state["new_1.0.0.zip"]["asset_id"] == 700
        assert state["upgrade_2.0.0.zip"]["version"] == "2.0.0"
        assert state["upgrade_2.0.0.zip"]["asset_id"] == 700

    def test_the_starting_choice_is_additive(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        install(service, "mine", "1.0.0")
        moddb.serve("new", "1.0.0")
        document = pack(("new", "1.0.0"))
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], chosen(data))

        assert response.json()["data"]["done"] == [
            {"modid": "new", "change": "added", "version": "1.0.0"}
        ]
        assert files(service) == ["mine_1.0.0.zip", "new_1.0.0.zip"]

    def test_a_version_change_of_a_disabled_mod_installs_it_enabled(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        install(service, "off", "1.0.0", enabled=False)
        moddb.serve("off", "2.0.0", "1.0.0")
        document = pack(("off", "2.0.0"))
        data = preview(client, document)

        do_import(client, document, data["fingerprint"], chosen(data))

        assert files(service) == ["off_2.0.0.zip"]
        assert saved(service)["off_2.0.0.zip"]["enabled"] is True

    def test_installs_an_offered_substitute(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        moddb.serve("sub", "1.6.0")
        document = pack(("sub", "1.5.0"))
        data = preview(client, document)
        assert chosen(data) == [{"modid": "sub", "version": "1.6.0"}]

        response = do_import(client, document, data["fingerprint"], chosen(data))

        assert response.json()["data"]["done"] == [
            {"modid": "sub", "change": "added", "version": "1.6.0"}
        ]
        assert files(service) == ["sub_1.6.0.zip"]

    @pytest.mark.parametrize("version", [None, "1.5.0", "1.4.0"])
    def test_a_substitute_must_be_the_one_offered_now(
        self, client: TestClient, service: ModService, moddb: ModDb, version: str | None
    ) -> None:
        moddb.serve("sub", "1.6.0")
        document = pack(("sub", "1.5.0"))
        data = preview(client, document)
        choice: dict[str, str] = {"modid": "sub"}
        if version is not None:
            choice["version"] = version

        response = do_import(client, document, data["fingerprint"], [choice])

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "MODS_CHANGED"
        assert "1.6.0" in response.json()["detail"]["message"]
        assert files(service) == []

    def test_a_substitute_the_mod_database_replaced_is_refused(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        moddb.serve("sub", "1.6.0")
        document = pack(("sub", "1.5.0"))
        data = preview(client, document)
        moddb.serve("sub", "1.7.0", "1.6.0")

        response = do_import(client, document, data["fingerprint"], chosen(data))

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "MODS_CHANGED"
        assert files(service) == []

    def test_installs_ask_the_mod_database_afresh(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        """The preview's 5-minute cache is not what an import installs from (VSS-g4uy)."""
        moddb.serve("new", "1.0.0")
        document = pack(("new", "1.0.0"))
        data = preview(client, document)
        moddb.entries["new"] = {"statuscode": "404"}

        response = do_import(client, document, data["fingerprint"], chosen(data))

        assert response.status_code == 400
        assert response.json()["detail"]["code"] == "VALIDATION_ERROR"
        assert "new" in response.json()["detail"]["message"]

    def test_a_running_game_needs_a_restart(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        moddb.serve("new", "1.0.0")
        service.set_server_running(True)
        document = pack(("new", "1.0.0"))
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], chosen(data))

        assert response.json()["data"]["pending_restart"] is True
        assert client.get(MODS, headers=ADMIN).json()["data"]["pending_restart"] is True

    def test_nothing_chosen_changes_nothing(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        moddb.serve("new", "1.0.0")
        service.set_server_running(True)
        document = pack(("new", "1.0.0"))
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], [])

        assert response.status_code == 200
        assert response.json()["data"]["done"] == []
        assert response.json()["data"]["pending_restart"] is False
        assert files(service) == []

    def test_stores_the_update_records_of_installed_mods(
        self,
        client: TestClient,
        service: ModService,
        update_service: ModUpdateService,
        moddb: ModDb,
    ) -> None:
        moddb.serve("new", "1.1.0", "1.0.0")
        document = pack(("new", "1.0.0"))
        data = preview(client, document)

        do_import(client, document, data["fingerprint"], chosen(data))

        record = update_service.store.get("new")
        assert record is not None
        assert [r.modversion for r in record.releases] == ["1.1.0", "1.0.0"]

    def test_a_version_changes_update_record_keeps_the_installed_spelling(
        self,
        client: TestClient,
        service: ModService,
        update_service: ModUpdateService,
        moddb: ModDb,
    ) -> None:
        """Story 34.3 review: the store compares mod IDs exactly, and a version change
        keeps the installed entry's spelling, so its record is stored under it."""
        install(service, "CarryOn", "1.0.0")
        moddb.serve("carryon", "2.0.0", "1.0.0")
        document = pack(("carryon", "2.0.0"))
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], chosen(data))

        assert response.json()["data"]["done"] == [
            {"modid": "carryon", "change": "version", "version": "2.0.0"}
        ]
        assert [m.slug for m in service.state_manager.list_mods()] == ["CarryOn"]
        record = update_service.store.get("CarryOn")
        assert record is not None
        assert [r.modversion for r in record.releases] == ["2.0.0", "1.0.0"]
        assert update_service.store.get("carryon") is None

    def test_a_mod_id_spelled_otherwise_than_the_mod_database_installs(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        """Story 34.3 review: the mod database answers any spelling; the request keeps
        the pack's, the new entry takes the release's mod ID."""
        moddb.serve("carryon", "1.0.0")
        document = pack(("CarryOn", "1.0.0"))
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], chosen(data))

        assert response.json()["data"]["done"] == [
            {"modid": "CarryOn", "change": "added", "version": "1.0.0"}
        ]
        assert moddb.asked == ["CarryOn", "CarryOn"]  # the preview's, then the import's
        assert [m.slug for m in service.state_manager.list_mods()] == ["carryon"]


class TestRefusals:
    """AC 1 and 2: refused before anything changes."""

    def test_a_mod_id_that_is_not_a_slug_is_never_looked_up(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        """Story 34.3 review: as the preview, a link is `not-on-moddb` without a request
        (the client would take its last segment and ask about `carryon`)."""
        moddb.serve("carryon", "1.0.0")
        link = "https://mods.vintagestory.at/carryon"
        document = pack((link, "1.0.0"))
        data = preview(client, document)
        assert data["mods"][0]["moddb"]["status"] == "not-on-moddb"

        response = do_import(client, document, data["fingerprint"], [{"modid": link}])

        assert response.status_code == 400
        assert response.json()["detail"]["code"] == "VALIDATION_ERROR"
        assert moddb.asked == []
        assert files(service) == []

    @pytest.mark.parametrize(
        ("choice", "reason"),
        [
            ({"modid": "nowhere"}, "not a mod of the pack"),
            ({"modid": "same"}, "already installed"),
            ({"modid": "gone", "version": "1.0.0"}, "takes no version"),
            ({"modid": "missing"}, "cannot be imported now"),
            ({"modid": "uploaded"}, "uploaded file or a link"),
        ],
    )
    def test_a_choice_the_preview_does_not_offer(
        self,
        client: TestClient,
        service: ModService,
        moddb: ModDb,
        choice: dict[str, str],
        reason: str,
    ) -> None:
        install(service, "same", "1.0.0")
        install(service, "gone", "1.0.0")
        install(service, "uploaded", "1.0.0", source="upload")
        moddb.serve("new", "1.0.0")
        moddb.serve("uploaded", "2.0.0", "1.0.0")
        document = pack(
            ("new", "1.0.0"), ("same", "1.0.0"), ("missing", "1.0.0"), ("uploaded", "2.0.0")
        )
        data = preview(client, document)
        before = files(service)

        response = do_import(client, document, data["fingerprint"], [{"modid": "new"}, choice])

        assert response.status_code == 400, response.text
        assert response.json()["detail"]["code"] == "VALIDATION_ERROR"
        assert reason in response.json()["detail"]["message"]
        assert files(service) == before

    def test_a_mod_chosen_twice_is_refused(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        moddb.serve("new", "1.0.0")
        document = pack(("new", "1.0.0"))
        data = preview(client, document)

        response = do_import(
            client, document, data["fingerprint"], [{"modid": "new"}, {"modid": "NEW"}]
        )

        assert response.status_code == 400
        assert "chosen twice" in response.json()["detail"]["message"]

    def test_a_changed_list_is_refused_and_nothing_changes(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        moddb.serve("new", "1.0.0")
        document = pack(("new", "1.0.0"))
        data = preview(client, document)
        install(service, "other", "1.0.0")

        response = do_import(client, document, data["fingerprint"], chosen(data))

        assert response.status_code == 409
        assert response.json()["detail"]["code"] == "MODS_CHANGED"
        assert files(service) == ["other_1.0.0.zip"]

    def test_another_pack_than_the_previewed_one_is_refused(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        moddb.serve("new", "1.0.0")
        moddb.serve("more", "1.0.0")
        data = preview(client, pack(("new", "1.0.0")))

        response = do_import(
            client, pack(("new", "1.0.0"), ("more", "1.0.0")), data["fingerprint"], chosen(data)
        )

        assert response.json()["detail"]["code"] == "MODS_CHANGED"
        assert files(service) == []

    def test_refused_while_another_mod_operation_runs(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        moddb.serve("new", "1.0.0")
        document = pack(("new", "1.0.0"))
        data = preview(client, document)

        with service._hold("something"):
            busy = do_import(client, document, data["fingerprint"], chosen(data))
        with service.hold_every_mod():
            importing = do_import(client, document, data["fingerprint"], chosen(data))

        assert (busy.status_code, busy.json()["detail"]["code"]) == (409, "MODS_BUSY")
        assert (importing.status_code, importing.json()["detail"]["code"]) == (409, "MODS_BUSY")
        assert files(service) == []

    def test_refused_while_an_update_runs(
        self, client: TestClient, service: ModService, moddb: ModDb, monkeypatch: Any
    ) -> None:
        moddb.serve("new", "1.0.0")
        document = pack(("new", "1.0.0"))
        data = preview(client, document)
        monkeypatch.setattr(ModUpdateService, "is_running", property(lambda self: True))

        response = do_import(client, document, data["fingerprint"], chosen(data))

        assert response.json()["detail"]["code"] == "MODS_BUSY"
        assert files(service) == []

    def test_refused_while_a_world_is_created_from_the_active_world(
        self, client: TestClient, service: ModService, moddb: ModDb, monkeypatch: Any
    ) -> None:
        moddb.serve("new", "1.0.0")
        document = pack(("new", "1.0.0"))
        data = preview(client, document)
        monkeypatch.setattr(create_module, "_creation", _Creation("new", frozenset({"main"})))

        response = do_import(client, document, data["fingerprint"], chosen(data))

        assert (response.status_code, response.json()["detail"]["code"]) == (409, "WORLD_BUSY")
        assert files(service) == []

    def test_the_mod_database_not_answering_changes_nothing(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        install(service, "gone", "1.0.0")
        moddb.serve("new", "1.0.0")
        document = pack(("new", "1.0.0"))
        data = preview(client, document)
        moddb.down = True

        response = do_import(
            client, document, data["fingerprint"], [*chosen(data), {"modid": "gone"}]
        )

        assert response.status_code == 502
        assert response.json()["detail"]["code"] == "EXTERNAL_API_ERROR"
        assert files(service) == ["gone_1.0.0.zip"]


class TestFailures:
    """AC 4 (FR444): stop at the first failure; done, failed, not tried."""

    def test_a_failed_download_stops_before_anything_changes(
        self, client: TestClient, service: ModService, moddb: ModDb, mod_config: Path
    ) -> None:
        install(service, "gone", "1.0.0")
        moddb.serve("a", "1.0.0")
        moddb.serve("b", "1.0.0")
        moddb.broken.add(moddb.fileid("b", "1.0.0"))
        document = pack(("a", "1.0.0"), ("b", "1.0.0"), settings=settings_block(x_json="{}"))
        data = preview(client, document)
        mods = [{"modid": "a"}, {"modid": "b"}, {"modid": "gone"}]

        response = do_import(client, document, data["fingerprint"], mods, ["x.json"])

        assert response.status_code == 200, response.text
        result = response.json()["data"]
        assert result["done"] == []
        assert result["failed"]["modid"] == "b"
        assert result["failed"]["code"] == "DOWNLOAD_FAILED"
        assert [s["modid"] for s in result["not_tried"]] == ["a", "gone"]
        assert result["settings"]["not_tried"] == ["x.json"]
        assert files(service) == ["gone_1.0.0.zip"]
        assert not (mod_config / "x.json").exists()

    def test_a_failure_part_way_names_what_was_done(
        self, client: TestClient, service: ModService, moddb: ModDb, mod_config: Path
    ) -> None:
        install(service, "c", "1.0.0")
        moddb.serve("a", "1.0.0")
        moddb.serve("b", "1.0.0")
        document = pack(("a", "1.0.0"), ("b", "1.0.0"), settings=settings_block(x_json="{}"))
        data = preview(client, document)
        # A stray file under b's release name, which an install never replaces
        (service.state_manager.mods_dir / "b_1.0.0.zip").write_bytes(b"not a mod")
        mods = [{"modid": "a"}, {"modid": "b"}, {"modid": "c"}]

        response = do_import(client, document, data["fingerprint"], mods, ["x.json"])

        result = response.json()["data"]
        assert result["done"] == [{"modid": "a", "change": "added", "version": "1.0.0"}]
        assert result["failed"]["modid"] == "b"
        assert result["failed"]["change"] == "added"
        assert result["failed"]["code"] == "MOD_FILE_CONFLICT"
        assert result["not_tried"] == [{"modid": "c", "change": "removed", "version": None}]
        assert result["settings"]["written"] == []
        assert result["settings"]["not_tried"] == ["x.json"]
        assert not (mod_config / "x.json").exists()
        assert sorted(saved(service)) == ["a_1.0.0.zip", "c_1.0.0.zip"]


class TestMissingDependencies:
    """ADR-3 decision 9, Story 34.3 review: what the imported releases declare and the
    world does not have enabled is reported; nothing is resolved."""

    def test_reports_what_the_imported_releases_need_and_the_world_lacks(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        install(service, "mine", "1.0.0")
        install(service, "off", "1.0.0", enabled=False)
        install(service, "upgrade", "1.0.0")
        moddb.serve(
            "carryon",
            "2.0.0",
            dependencies={
                "game": "1.22.0",
                "Survival": "",
                "carryon": "2.0.0",
                "CarryOnLib": "1.0.0-rc.2",
                "mine": "*",
                "off": "1.0.0",
                "helper": "1.0.0",
            },
        )
        moddb.serve("helper", "1.0.0")
        moddb.serve("upgrade", "2.0.0", "1.0.0", dependencies={"carryonlib": "1.0.0"})
        document = pack(("carryon", "2.0.0"), ("helper", "1.0.0"), ("upgrade", "2.0.0"))
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], chosen(data))

        result = response.json()["data"]
        assert result["failed"] is None
        assert result["missing_dependencies"] == [
            {
                "modid": "CarryOnLib",
                "version": "1.0.0-rc.2",
                "required_by": "carryon",
                "status": "missing",
            },
            {
                "modid": "carryonlib",
                "version": "1.0.0",
                "required_by": "upgrade",
                "status": "missing",
            },
            {"modid": "off", "version": "1.0.0", "required_by": "carryon", "status": "disabled"},
        ]
        # Information only: nothing else was installed or enabled
        assert files(service) == [
            "carryon_2.0.0.zip",
            "helper_1.0.0.zip",
            "mine_1.0.0.zip",
            "off_1.0.0.zip.disabled",
            "upgrade_2.0.0.zip",
        ]

    def test_only_the_changes_made_are_reported(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        moddb.serve("aaa", "1.0.0", dependencies={"liba": "1.0.0"})
        moddb.serve("zzz", "1.0.0", dependencies={"libz": "1.0.0"})
        document = pack(("aaa", "1.0.0"), ("zzz", "1.0.0"))
        data = preview(client, document)
        # A stray file takes the name zzz's release would be copied to
        (service.state_manager.mods_dir / "zzz_1.0.0.zip").write_bytes(b"not a mod")

        response = do_import(client, document, data["fingerprint"], chosen(data))

        result = response.json()["data"]
        assert [s["modid"] for s in result["done"]] == ["aaa"]
        assert result["failed"]["modid"] == "zzz"
        assert [d["modid"] for d in result["missing_dependencies"]] == ["liba"]

    def test_none_when_nothing_was_installed(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        moddb.serve("aaa", "1.0.0", dependencies={"liba": "1.0.0"})
        moddb.broken.add(moddb.fileid("aaa", "1.0.0"))
        document = pack(("aaa", "1.0.0"))
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], chosen(data))

        result = response.json()["data"]
        assert result["failed"]["code"] == "DOWNLOAD_FAILED"
        assert result["missing_dependencies"] == []


class TestCacheLimit:
    """Story 34.3 review: the download cache's size limit cannot evict the archives an
    import fetched before it copies them in."""

    @pytest.fixture
    def service(self, settings: Settings) -> ModService:
        set_registry(new_registry(T0))
        main = world_for(settings, "main")
        svc = ModService(
            state_dir=main.state_dir,
            mods_dir=main.data_dir / "Mods",
            restart_state=PendingRestartState(),
            cache_dir=settings.cache_dir,
            game_version_provider=lambda: "1.22.7",
            mod_cache_max_size_mb=1,
        )
        svc.state_manager.mods_dir.mkdir(parents=True)
        return svc

    def test_a_small_cache_limit_does_not_break_a_multi_mod_import(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        # Three releases of 600 KB each: every download after the first passes the 1 MB
        # limit, and its eviction pass would delete the import's earlier downloads
        for modid in ("alpha", "beta", "gamma"):
            moddb.serve(modid, "1.0.0", padding=600 * 1024)
        document = pack(("alpha", "1.0.0"), ("beta", "1.0.0"), ("gamma", "1.0.0"))
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], chosen(data))

        result = response.json()["data"]
        assert result["failed"] is None, result["failed"]
        assert [step["modid"] for step in result["done"]] == ["alpha", "beta", "gamma"]
        assert files(service) == ["alpha_1.0.0.zip", "beta_1.0.0.zip", "gamma_1.0.0.zip"]
        # Released afterwards: the cache is back under its limit
        assert service.cache_eviction.get_cache_size() <= 1024 * 1024
        assert service.cache_eviction.pinned_files == {}


class TestSettings:
    """AC 3 (FR441; ADR-3 decision 6)."""

    def test_writes_the_chosen_settings_with_a_backup(
        self, client: TestClient, service: ModService, moddb: ModDb, mod_config: Path
    ) -> None:
        mod_config.mkdir(parents=True)
        (mod_config / "a.json").write_text("old")
        document = pack(
            ("a", "1.0.0"),
            settings=settings_block(a_json="new", m__b_json="[1]", skip_json="{}"),
        )
        install(service, "a", "1.0.0")
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], [], ["m/b.json", "a.json"])

        settings = response.json()["data"]["settings"]
        assert settings["written"] == ["a.json", "m/b.json"]
        assert settings["failed"] is None
        assert settings["backup_folder"].startswith("ModConfig/.modpack-backup-")
        backup = mod_config / settings["backup_folder"].removeprefix("ModConfig/")
        assert (backup / "a.json").read_text() == "old"
        assert (mod_config / "a.json").read_text() == "new"
        assert (mod_config / "m" / "b.json").read_text() == "[1]"
        assert not (mod_config / "skip.json").exists()

    def test_a_settings_failure_part_way_keeps_the_mods_and_the_files_before_it(
        self,
        client: TestClient,
        service: ModService,
        moddb: ModDb,
        mod_config: Path,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """Story 34.3 review: a settings file that cannot be written is reported, the
        mod changes and the files before it stay (AC 4)."""
        moddb.serve("new", "1.0.0")
        document = pack(
            ("new", "1.0.0"), settings=settings_block(a_json="{}", b_json="[]", c_json="1")
        )
        data = preview(client, document)
        real_replace = os.replace

        def replace(src: str, dst: str, **kwargs: int) -> None:
            if dst == "b.json":
                raise OSError(28, "No space left on device")
            real_replace(src, dst, **kwargs)

        monkeypatch.setattr(os, "replace", replace)
        service.set_server_running(True)

        response = do_import(
            client, document, data["fingerprint"], chosen(data), ["a.json", "b.json", "c.json"]
        )

        assert response.status_code == 200, response.text
        result = response.json()["data"]
        assert result["done"] == [{"modid": "new", "change": "added", "version": "1.0.0"}]
        assert (result["failed"], result["not_tried"]) == (None, [])
        assert result["settings"] == {
            "written": ["a.json"],
            "unchanged": [],
            "failed": {
                "key": "b.json",
                "message": "Could not write the settings file ModConfig/b.json: "
                "No space left on device",
            },
            "not_tried": ["c.json"],
            "backup_folder": None,
        }
        assert result["pending_restart"] is True
        assert sorted(p.name for p in mod_config.iterdir()) == ["a.json"]
        assert sorted(saved(service)) == files(service) == ["new_1.0.0.zip"]

    def test_a_digest_mismatch_refuses_before_any_mod_changes(
        self, client: TestClient, service: ModService, moddb: ModDb, mod_config: Path
    ) -> None:
        moddb.serve("new", "1.0.0")
        document = pack(("new", "1.0.0"), settings={"a.json": {"sha256": "0" * 64, "text": "{}"}})
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], chosen(data), ["a.json"])

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MODPACK_SETTING_MISMATCH"
        assert response.json()["detail"]["field"] == 'settings["a.json"]'
        assert files(service) == []
        assert not mod_config.exists()

    def test_a_key_in_a_recovery_backup_folder_refuses_before_any_mod_changes(
        self, client: TestClient, service: ModService, moddb: ModDb, mod_config: Path
    ) -> None:
        moddb.serve("new", "1.0.0")
        backup = mod_config / ".modpack-backup-20261220T220230Z"
        backup.mkdir(parents=True)
        (backup / "carryon.json").write_text("kept")
        key = ".modpack-backup-20261220T220230Z/carryon.json"
        document = pack(
            ("new", "1.0.0"), settings={key: ModpackSetting.for_text("{}").model_dump()}
        )
        data = preview(client, document)
        assert data["settings"][0]["status"] == "blocked"

        response = do_import(client, document, data["fingerprint"], chosen(data), [key])

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MODPACK_SETTING_PATH"
        assert response.json()["detail"]["field"] == f'settings["{key}"]'
        assert files(service) == []
        assert (backup / "carryon.json").read_text() == "kept"

    def test_a_path_leaving_mod_config_refuses_before_any_mod_changes(
        self,
        client: TestClient,
        service: ModService,
        moddb: ModDb,
        mod_config: Path,
        tmp_path: Path,
    ) -> None:
        moddb.serve("new", "1.0.0")
        outside = tmp_path / "outside"
        outside.mkdir()
        mod_config.mkdir(parents=True)
        (mod_config / "m").symlink_to(outside)
        document = pack(("new", "1.0.0"), settings=settings_block(m__a_json="{}"))
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], chosen(data), ["m/a.json"])

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MODPACK_SETTING_PATH"
        assert files(service) == []
        assert list(outside.iterdir()) == []

    def test_a_key_not_in_the_pack_is_refused(
        self, client: TestClient, service: ModService, moddb: ModDb
    ) -> None:
        document = pack(("a", "1.0.0"))
        install(service, "a", "1.0.0")
        data = preview(client, document)

        response = do_import(client, document, data["fingerprint"], [], ["a.json"])

        assert response.status_code == 400
        assert "not a settings file of the pack" in response.json()["detail"]["message"]


class TestTheRequest:
    """AC 5 and the request's shape."""

    def test_monitor_gets_403(self, client: TestClient, service: ModService) -> None:
        response = do_import(client, pack(), "x", [], headers=MONITOR)

        assert response.status_code == 403

    def test_needs_a_key(self, client: TestClient) -> None:
        assert do_import(client, pack(), "x", [], headers={}).status_code == 401

    @pytest.mark.parametrize(
        ("body", "message"),
        [
            (b"not json", "not JSON"),
            (b"\xff", "not JSON"),
            (b"[]", "must be an object"),
            (b'{"fingerprint": "x"}', "must be an object"),
            (b'{"pack": {}, "mods": []}', "fingerprint"),
            (b'{"pack": {}, "fingerprint": "x", "extra": 1}', "extra"),
            (b'{"pack": {}, "fingerprint": "x", "mods": [{"modid": ""}]}', "mods.0.modid"),
        ],
    )
    def test_a_body_that_is_not_an_import_request(
        self, client: TestClient, body: bytes, message: str
    ) -> None:
        response = client.post(IMPORT, content=body, headers=ADMIN)

        assert response.status_code == 400
        assert response.json()["detail"]["code"] == "VALIDATION_ERROR"
        assert message in response.json()["detail"]["message"]

    def test_a_pack_riftlauncher_refuses_is_refused(self, client: TestClient) -> None:
        body = {"pack": pack(("a", "")), "fingerprint": "x"}

        response = client.post(IMPORT, content=json.dumps(body).encode(), headers=ADMIN)

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MODPACK_INVALID"
        assert response.json()["detail"]["field"] == "mods[0].version"

    def test_a_body_over_10_mib_is_refused_before_it_is_read(self, client: TestClient) -> None:
        headers = {**ADMIN, "Content-Length": str(10 * 1024 * 1024 + 1)}

        response = client.post(IMPORT, content=b"{}", headers=headers)

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MODPACK_TOO_LARGE"
        assert "10 MiB" in response.json()["detail"]["message"]

    def test_a_chunked_body_past_10_mib_is_refused_while_it_is_read(
        self, client: TestClient
    ) -> None:
        """Story 34.3 review: with no Content-Length (chunked) the read counts the bytes.
        (The test client sends the whole body before the app reads it, so how early the
        read stops is tested on `read_body` in test_modpack_preview.py.)"""

        def chunks() -> Iterator[bytes]:
            for _ in range(12):
                yield b" " * (1024 * 1024)

        response = client.post(IMPORT, content=chunks(), headers=ADMIN)

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MODPACK_TOO_LARGE"
        assert "10 MiB" in response.json()["detail"]["message"]

    def test_nan_in_the_pack_is_refused_as_javascript_refuses_it(self, client: TestClient) -> None:
        body = b'{"pack": {"name": NaN}, "fingerprint": "x"}'

        response = client.post(IMPORT, content=body, headers=ADMIN)

        assert response.status_code == 400
        assert "not JSON" in response.json()["detail"]["message"]


class TestRiftLauncherExport:
    """A pack RiftLauncher v1.7.0-beta.16's export code wrote, previewed then imported."""

    def test_previews_and_imports_through_both_routes(
        self, client: TestClient, service: ModService, moddb: ModDb, mod_config: Path
    ) -> None:
        raw = (FIXTURES / "export" / "export-all.json").read_bytes()
        document = json.loads(raw)
        for mod in document["mods"]:
            moddb.serve(mod["modid"], mod["version"])
        install(service, "mine", "1.0.0")
        data = preview_raw(client, raw)
        keys = [s["key"] for s in data["settings"] if s["choosable"]]
        assert keys

        response = do_import(client, document, data["fingerprint"], chosen(data), keys)

        assert response.status_code == 200, response.text
        result = response.json()["data"]
        assert result["failed"] is None
        assert sorted(s["modid"] for s in result["done"]) == sorted(
            m["modid"] for m in document["mods"]
        )
        assert result["settings"]["written"] == sorted(keys)
        for key in keys:
            on_disk = mod_config.joinpath(*key.split("/")).read_bytes()
            assert on_disk == document["settings"][key]["text"].encode()
        assert "mine_1.0.0.zip" in files(service)
        assert sorted(saved(service)) == files(service)


def preview_raw(client: TestClient, raw: bytes) -> dict[str, Any]:
    response = client.post(PREVIEW, content=raw, headers=ADMIN)
    assert response.status_code == 200, response.text
    data: dict[str, Any] = response.json()["data"]
    return data
