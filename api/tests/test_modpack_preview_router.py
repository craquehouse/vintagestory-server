"""`POST /mods/modpack/preview` (Story 34.2; Epic 34 ADR-1 d. 2, ADR-3 d. 1-4, ADR-4 d. 2).

AC 1 (refused and dropped), AC 2 (the preview), AC 3 (the mod database, through the
route), AC 4 (`against=empty`) and AC 5 (RiftLauncher's own packs, and the packs its
v1.7.0-beta.16 export code wrote, read through the route as RiftLauncher reads them; the
fixtures and their recorded readings are from RiftLauncher `0938cdb7`, see
`tests/fixtures/riftlauncher/README.md`).
"""

from __future__ import annotations

import hashlib
import json
import re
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
from test_modpack_read import FIXTURES, PACKS, load_recorded

from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.models.modpack import MAX_MODPACK_BYTES
from vintagestory_api.models.mods import ModState
from vintagestory_api.services.mods import ModService, get_mod_service
from vintagestory_api.services.pending_restart import PendingRestartState
from vintagestory_api.services.world_registry import new_registry
from vintagestory_api.services.worlds import set_registry, world_for

ADMIN = {"X-API-Key": TEST_ADMIN_KEY}
MONITOR = {"X-API-Key": TEST_MONITOR_KEY}
PREVIEW = "/api/v1alpha1/mods/modpack/preview"
MOD_API = "https://mods.vintagestory.at/api/mod/"
T0 = datetime(2026, 12, 20, 15, 0, tzinfo=UTC)

EXPORTS = ["export-all", "export-server"]
"""The packs RiftLauncher v1.7.0-beta.16's own export code wrote (`riftlauncher/export`)."""


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def pack_bytes(**fields: Any) -> bytes:
    document: dict[str, Any] = {
        "name": "Friends",
        "gameVersion": "1.22.7",
        "mods": [{"modid": "a", "version": "1.0.0"}],
        **fields,
    }
    return json.dumps(document).encode()


def moddb_entry(modid: str, *versions: str, name: str | None = None) -> dict[str, Any]:
    return {
        "statuscode": "200",
        "mod": {
            "name": name or modid.capitalize(),
            "assetid": 100,
            "releases": [
                {
                    "modversion": v,
                    "modidstr": modid,
                    "fileid": 1000 + i,
                    "filename": f"{modid}_{v}.zip",
                    "tags": ["1.22.7"],
                }
                for i, v in enumerate(versions)
            ],
        },
    }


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
def mod_config(settings: Settings, service: ModService) -> Path:
    folder = world_for(settings, "main").data_dir / "ModConfig"
    folder.mkdir(parents=True)
    return folder


@pytest.fixture
def client(settings: Settings, service: ModService) -> Generator[TestClient]:
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_mod_service] = lambda: service
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


@pytest.fixture
def moddb() -> Iterator[dict[str, dict[str, Any]]]:
    """The mod database: the entries served by mod ID; every other mod is not found."""
    served: dict[str, dict[str, Any]] = {}

    def answer(request: httpx.Request) -> Response:
        modid = request.url.path.rsplit("/", 1)[-1]
        return Response(200, json=served.get(modid, {"statuscode": "404"}))

    with respx.mock:
        respx.get(url__regex=re.escape(MOD_API) + r".+").mock(side_effect=answer)
        yield served


def serve(served: dict[str, dict[str, Any]], modid: str, *versions: str) -> None:
    served[modid] = moddb_entry(modid, *versions)


def install(service: ModService, slug: str, version: str = "1.0.0", **extra: Any) -> None:
    """A mod in the active world, as the manager installs it."""
    enabled = extra.pop("enabled", True)
    filename = f"{slug}_{version}.zip" + ("" if enabled else ".disabled")
    (service.state_manager.mods_dir / filename).write_bytes(b"zip")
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


def preview(client: TestClient, body: bytes, headers: dict[str, str] = ADMIN, **params: str) -> Any:
    return client.post(PREVIEW, content=body, headers=headers, params=params)


def by_modid(data: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {m["modid"]: m for m in data["mods"]}


class TestThePreview:
    """AC 2 and 3 (FR439; ADR-3 decisions 2 to 4)."""

    @pytest.mark.parametrize("headers", [ADMIN, MONITOR])
    def test_answers_any_role(
        self, client: TestClient, moddb: dict[str, dict[str, Any]], headers: dict[str, str]
    ) -> None:
        serve(moddb, "a", "1.0.0")

        response = preview(client, pack_bytes(), headers)

        assert response.status_code == 200, response.text
        assert response.json()["status"] == "ok"

    def test_needs_a_key(self, client: TestClient) -> None:
        assert preview(client, pack_bytes(), {}).status_code == 401

    def test_previews_each_change_against_the_active_world(
        self, client: TestClient, service: ModService, moddb: dict[str, dict[str, Any]]
    ) -> None:
        install(service, "upgrade", "1.0.0")
        install(service, "downgrade", "2.0.0")
        install(service, "off", "1.0.0", enabled=False)
        install(service, "same", "1.0.0")
        install(service, "gone", "1.0.0")
        serve(moddb, "new", "1.0.0")
        serve(moddb, "upgrade", "2.0.0", "1.0.0")
        serve(moddb, "downgrade", "2.0.0", "1.0.0")
        serve(moddb, "old", "3.0.0")
        mods = [
            {"modid": "new", "version": "1.0.0"},
            {"modid": "upgrade", "version": "2.0.0"},
            {"modid": "downgrade", "version": "1.0.0"},
            {"modid": "off", "version": "1.0.0"},
            {"modid": "same", "version": "1.0.0"},
            {"modid": "old", "version": "1.0.0"},
            {"modid": "missing", "version": "1.0.0", "name": "Missing Mod"},
        ]

        response = preview(client, pack_bytes(mods=mods, gameVersion="1.21.6"))

        assert response.status_code == 200, response.text
        data = response.json()["data"]
        assert data["against"] == "active"
        assert data["world"] == "main"
        assert data["pack"] == {
            "name": "Friends",
            "game_version": "1.21.6",
            "mod_count": 7,
            "server_count": 0,
            "setting_count": 0,
        }
        assert data["game_version"] == {
            "pack": "1.21.6",
            "installed": "1.22.7",
            "comparison": "older",
        }
        assert re.fullmatch(r"[0-9a-f]{64}", data["fingerprint"])
        rows = by_modid(data)
        assert [m["modid"] for m in data["mods"]] == sorted(rows)
        summary = {
            modid: (
                m["change"],
                m["direction"],
                m["moddb"]["status"] if m["moddb"] else None,
                m["choosable"],
                m["chosen"],
            )
            for modid, m in rows.items()
        }
        assert summary == {
            "new": ("added", None, "available", True, True),
            "upgrade": ("version", "upgrade", "available", True, True),
            "downgrade": ("version", "downgrade", "available", True, True),
            "off": ("enabled", None, None, True, True),
            "same": ("same", None, None, False, False),
            "gone": ("removed", None, None, True, False),
            "old": ("added", None, "unavailable", True, True),
            "missing": ("added", None, "not-on-moddb", False, False),
        }
        assert rows["old"]["moddb"]["substitute"] == {
            "version": "3.0.0",
            "compatibility": "compatible",
            "direction": None,
        }
        assert rows["missing"]["name"] == "Missing Mod"
        assert rows["missing"]["blocked_reason"] == "The mod database has no mod 'missing'"
        assert rows["upgrade"]["installed"]["version"] == "1.0.0"
        assert rows["gone"]["pack_version"] is None
        assert data["servers"] == []
        assert data["settings"] == []
        assert data["duplicate_mods"] == []
        assert data["dropped"] == {
            "servers_ignored": False,
            "dropped_servers": [],
            "dropped_server_count": 0,
            "servers_past_limit": 0,
            "settings_refused": None,
        }

    def test_an_unreachable_mod_database_fails_only_the_lookups(
        self, client: TestClient, service: ModService
    ) -> None:
        install(service, "off", "1.0.0", enabled=False)
        mods = [{"modid": "a", "version": "1"}, {"modid": "off", "version": "1.0.0"}]
        with respx.mock:
            respx.get(url__regex=re.escape(MOD_API) + r".+").mock(
                return_value=Response(503, content=b"down")
            )
            response = preview(client, pack_bytes(mods=mods))

        assert response.status_code == 200, response.text
        rows = by_modid(response.json()["data"])
        assert (rows["a"]["moddb"]["status"], rows["a"]["chosen"]) == ("lookup-failed", False)
        assert (rows["off"]["change"], rows["off"]["chosen"]) == ("enabled", True)

    def test_the_fingerprint_is_stable_and_follows_the_world(
        self, client: TestClient, service: ModService, moddb: dict[str, dict[str, Any]]
    ) -> None:
        serve(moddb, "a", "1.0.0")

        first = preview(client, pack_bytes()).json()["data"]["fingerprint"]
        again = preview(client, pack_bytes(), MONITOR).json()["data"]["fingerprint"]
        install(service, "b")
        changed = preview(client, pack_bytes()).json()["data"]["fingerprint"]

        assert first == again
        assert changed != first

    def test_keeps_nothing(
        self,
        client: TestClient,
        service: ModService,
        moddb: dict[str, dict[str, Any]],
        tmp_path: Path,
    ) -> None:
        install(service, "a")
        settings = {"a.json": {"sha256": digest("{}"), "text": "{}"}}
        # The mod database client makes its download cache folder when first used
        assert service.api_client is not None
        before = sorted(str(p) for p in tmp_path.rglob("*"))

        assert preview(client, pack_bytes(settings=settings)).status_code == 200
        assert sorted(str(p) for p in tmp_path.rglob("*")) == before

    def test_servers_are_shown(self, client: TestClient, moddb: dict[str, dict[str, Any]]) -> None:
        servers = [
            {"id": "s1", "name": " Home ", "host": "[fd00::1]", "port": 42420, "lastLaunched": 5}
        ]

        data = preview(client, pack_bytes(servers=servers)).json()["data"]

        assert data["servers"] == [
            {"id": "s1", "name": "Home", "host": "fd00::1", "port": 42420, "last_launched": 5}
        ]
        assert data["pack"]["server_count"] == 1

    def test_a_mod_listed_twice_is_reported(
        self, client: TestClient, moddb: dict[str, dict[str, Any]]
    ) -> None:
        mods = [{"modid": "a", "version": "1"}, {"modid": "A", "version": "2"}]

        data = preview(client, pack_bytes(mods=mods)).json()["data"]

        assert [(m["modid"], m["pack_version"]) for m in data["mods"]] == [("a", "1")]
        assert data["duplicate_mods"] == [{"index": 1, "modid": "A", "version": "2"}]


class TestSettings:
    """AC 2: each settings file against the active world's ModConfig."""

    def test_settings_are_new_or_differ_and_start_unchosen(
        self, client: TestClient, mod_config: Path, moddb: dict[str, dict[str, Any]]
    ) -> None:
        (mod_config / "b.json").write_text('{"x": 1}')
        settings = {
            "b.json": {"sha256": digest('{"x": 2}'), "text": '{"x": 2}'},
            "a.json": {"sha256": digest("{}"), "text": "{}"},
        }

        data = preview(client, pack_bytes(settings=settings)).json()["data"]

        assert [(s["key"], s["status"], s["chosen"]) for s in data["settings"]] == [
            ("a.json", "new", False),
            ("b.json", "differs", False),
        ]
        assert data["settings"][1]["disk"]["text"] == '{"x": 1}'

    def test_a_monitor_key_gets_no_disk_text(
        self, client: TestClient, mod_config: Path, moddb: dict[str, dict[str, Any]]
    ) -> None:
        (mod_config / "a.json").write_text('{"apiKey": "secret"}')
        settings = {"a.json": {"sha256": digest("{}"), "text": "{}"}}

        data = preview(client, pack_bytes(settings=settings), MONITOR).json()["data"]

        [setting] = data["settings"]
        assert setting["status"] == "differs"
        assert setting["disk"]["text"] is None
        assert setting["disk"]["text_omitted"] == "monitor"
        assert "secret" not in json.dumps(data)


class TestAgainstEmpty:
    """AC 4 (ADR-4 decision 2): a preview for a new world."""

    def test_every_mod_is_added_and_every_setting_new(
        self,
        client: TestClient,
        service: ModService,
        mod_config: Path,
        moddb: dict[str, dict[str, Any]],
    ) -> None:
        install(service, "a", "1.0.0")
        install(service, "gone")
        (mod_config / "a.json").write_text("{}")
        serve(moddb, "a", "1.0.0")
        settings = {"a.json": {"sha256": digest("{}"), "text": "{}"}}

        response = preview(client, pack_bytes(settings=settings), against="empty")

        assert response.status_code == 200, response.text
        data = response.json()["data"]
        assert (data["against"], data["world"]) == ("empty", None)
        assert [(m["modid"], m["change"], m["installed"], m["chosen"]) for m in data["mods"]] == [
            ("a", "added", None, True)
        ]
        assert [(s["status"], s["disk"]) for s in data["settings"]] == [("new", None)]
        active = preview(client, pack_bytes(settings=settings)).json()["data"]
        assert data["fingerprint"] != active["fingerprint"]

    def test_against_must_be_active_or_empty(self, client: TestClient) -> None:
        response = preview(client, pack_bytes(), against="other")

        assert response.status_code == 422

    def test_does_not_need_the_worlds_registry(
        self, client: TestClient, moddb: dict[str, dict[str, Any]]
    ) -> None:
        set_registry(None, invalid="not JSON")

        assert preview(client, pack_bytes(), against="empty").status_code == 200


class TestRefusals:
    """AC 1 (FR443; ADR-1 decision 2)."""

    def test_a_file_that_is_not_json(self, client: TestClient) -> None:
        response = preview(client, b"not json")

        assert response.status_code == 422
        detail = response.json()["detail"]
        assert detail["code"] == "MODPACK_INVALID"
        assert "not valid JSON" in detail["message"]
        assert "field" not in detail

    def test_a_bad_field_is_named(self, client: TestClient) -> None:
        response = preview(client, pack_bytes(mods=[{"modid": "a"}]))

        assert response.status_code == 422
        assert response.json()["detail"] == {
            "code": "MODPACK_INVALID",
            "message": response.json()["detail"]["message"],
            "field": "mods[0].version",
        }
        assert "mods[0].version" in response.json()["detail"]["message"]

    def test_more_than_2000_mods(self, client: TestClient) -> None:
        mods = [{"modid": f"m{i}", "version": "1"} for i in range(2001)]

        response = preview(client, pack_bytes(mods=mods))

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MODPACK_TOO_LARGE"
        assert response.json()["detail"]["field"] == "mods"

    def test_a_body_over_8_mib(self, client: TestClient) -> None:
        body = pack_bytes(padding="x" * MAX_MODPACK_BYTES)

        response = preview(client, body)

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MODPACK_TOO_LARGE"

    def test_a_declared_length_over_8_mib_is_refused_before_reading(
        self, client: TestClient
    ) -> None:
        headers = {**ADMIN, "Content-Length": str(MAX_MODPACK_BYTES + 1)}

        def body() -> Iterator[bytes]:
            raise AssertionError("the body must not be read")
            yield b""

        response = client.post(PREVIEW, content=body(), headers=headers)

        assert response.status_code == 422
        assert response.json()["detail"]["code"] == "MODPACK_TOO_LARGE"

    def test_exactly_8_mib_is_read(
        self, client: TestClient, moddb: dict[str, dict[str, Any]]
    ) -> None:
        start = pack_bytes(padding="")
        body = start[:-2] + b" " * (MAX_MODPACK_BYTES - len(start)) + start[-2:]
        assert len(body) == MAX_MODPACK_BYTES

        assert preview(client, body).status_code == 200

    def test_an_unusable_worlds_registry(self, client: TestClient) -> None:
        set_registry(None, invalid="not JSON")

        response = preview(client, pack_bytes())

        assert response.status_code == 502
        assert response.json()["detail"]["code"] == "WORLDS_INVALID"


class TestDrops:
    """AC 1: dropped rows and blocks are reported, and the mods still previewed."""

    def test_bad_server_rows_are_dropped_and_reported(
        self, client: TestClient, moddb: dict[str, dict[str, Any]]
    ) -> None:
        servers = [
            {"id": "ok", "name": "Ok", "host": "example.org", "port": 42420},
            {"id": "bad", "name": "Bad", "host": "example.org", "port": 0},
            "junk",
        ]

        data = preview(client, pack_bytes(servers=servers)).json()["data"]

        assert [s["id"] for s in data["servers"]] == ["ok"]
        assert data["dropped"]["dropped_server_count"] == 2
        assert [(d["index"], d["reason"]) for d in data["dropped"]["dropped_servers"]] == [
            (1, "invalid-port"),
            (2, "not-an-object"),
        ]
        assert [m["modid"] for m in data["mods"]] == ["a"]

    def test_a_bad_settings_block_is_dropped_whole_and_reported(
        self, client: TestClient, moddb: dict[str, dict[str, Any]]
    ) -> None:
        settings = {
            "a.json": {"sha256": digest("{}"), "text": "{}"},
            "../evil.json": {"sha256": digest("{}"), "text": "{}"},
        }

        data = preview(client, pack_bytes(settings=settings)).json()["data"]

        assert data["settings"] == []
        refused = data["dropped"]["settings_refused"]
        assert (refused["reason"], refused["key"]) == ("bad-key", "../evil.json")
        assert [m["modid"] for m in data["mods"]] == ["a"]


def _expected_mods(manifest: dict[str, Any]) -> list[tuple[str, str]]:
    """RiftLauncher's reading's mods as the preview lists them: first entry of each mod
    ID (ignoring case), sorted by mod ID ignoring case."""
    first: dict[str, tuple[str, str]] = {}
    for mod in manifest["mods"]:
        first.setdefault(mod["modid"].lower(), (mod["modid"], mod["version"]))
    return [first[key] for key in sorted(first)]


def _expected_servers(manifest: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {
            "id": s["id"],
            "name": s["name"],
            "host": s["host"],
            "port": s["port"],
            "last_launched": s["lastLaunched"],
        }
        for s in manifest.get("servers", [])
    ]


def _check_against_recorded(
    client: TestClient, raw: bytes, expected: dict[str, Any], code: str | None
) -> None:
    response = preview(client, raw, against="empty")

    if not expected["accepted"]:
        assert response.status_code == 422, response.text
        assert response.json()["detail"]["code"] == code
        return
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    manifest = expected["manifest"]
    assert (data["pack"]["name"], data["pack"]["game_version"]) == (
        manifest["name"],
        manifest["gameVersion"],
    )
    assert [(m["modid"], m["pack_version"]) for m in data["mods"]] == _expected_mods(manifest)
    assert data["servers"] == _expected_servers(manifest)
    settings = manifest.get("settings", {})
    assert [(s["key"], s["sha256"]) for s in data["settings"]] == [
        (key, settings[key]["sha256"]) for key in sorted(settings)
    ]
    refused = data["dropped"]["settings_refused"]
    if "settingsRefused" in expected:
        assert refused is not None
        assert refused["reason"] == expected["settingsRefused"]["reason"]
        assert refused["key"] == expected["settingsRefused"].get("name")
    else:
        assert refused is None


class TestRiftLauncherPacks:
    """AC 5 (ADR-1 decision 3): every fixture through the route, as RiftLauncher reads it.

    RiftLauncher commit checked: `0938cdb7` (the v1.7.0-beta.16 tag).
    """

    @pytest.mark.parametrize("pack", PACKS, ids=[pack["name"] for pack in PACKS])
    def test_each_pack_from_riftlaunchers_tests(
        self, client: TestClient, moddb: dict[str, dict[str, Any]], pack: dict[str, str]
    ) -> None:
        raw = (FIXTURES / "packs" / f"{pack['name']}.json").read_bytes()
        expected = load_recorded(FIXTURES / "expected" / f"{pack['name']}.json")

        _check_against_recorded(client, raw, expected, pack.get("code"))

    @pytest.mark.parametrize("name", EXPORTS)
    def test_each_pack_riftlaunchers_export_wrote(
        self, client: TestClient, moddb: dict[str, dict[str, Any]], name: str
    ) -> None:
        raw = (FIXTURES / "export" / f"{name}.json").read_bytes()
        manifest = json.loads(raw)

        _check_against_recorded(client, raw, {"accepted": True, "manifest": manifest}, None)

    def test_the_fixtures_cover_accepted_refused_and_dropped_packs(self) -> None:
        recorded = [load_recorded(FIXTURES / "expected" / f"{p['name']}.json") for p in PACKS]

        assert any(r["accepted"] for r in recorded)
        assert any(not r["accepted"] for r in recorded)
        assert any("settingsRefused" in r for r in recorded)
        # mixed-servers keeps one of its rows (its recorded reading has one server)
        raw = json.loads((FIXTURES / "packs" / "mixed-servers.json").read_bytes())
        reading = load_recorded(FIXTURES / "expected" / "mixed-servers.json")
        assert len(reading["manifest"]["servers"]) == 1 < len(raw["servers"])
