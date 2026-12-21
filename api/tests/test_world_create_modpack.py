"""`POST /worlds` with `start_from: "modpack"` (Story 34.4; Epic 34 ADR-4, FR442).

AC 1 (a blank world with the chosen mods and settings, world generation as for blank, the
choices checked against an empty world before creation starts, `copy_players_from` and
`copy_mod_config` refused), AC 2 (a download failure fails the creation naming the mod and
leaves nothing behind), AC 3 (the source records the pack's name). The mod database and its
downloads are mocked with `respx` (`test_modpack_import_router.ModDb`); each creation's
background task is awaited with `wait_for_creation()`.
"""

from __future__ import annotations

import json
import os
import re
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx
import pytest
import respx
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from test_modpack_import_router import (
    DOWNLOAD,
    MOD_API,
    ModDb,
    install,
    pack,
    settings_block,
)

import vintagestory_api.services.mods as mods_module
import vintagestory_api.services.server as server_module
import vintagestory_api.services.world_create as create_module
from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.models.modpack import MAX_MODPACK_ENTRIES, MAX_SETTING_KEY_LENGTH
from vintagestory_api.services.mods import ModService, get_mod_service
from vintagestory_api.services.pending_restart import PendingRestartState
from vintagestory_api.services.server import ServerService, get_server_service
from vintagestory_api.services.world_create import wait_for_creation
from vintagestory_api.services.world_registry import WorldEntry, new_registry, write_registry
from vintagestory_api.services.world_service import wait_for_size_measurements
from vintagestory_api.services.worlds import (
    current_registry,
    registry_path,
    set_registry,
    world_for,
)

API = "/api/v1alpha1"
WORLDS = f"{API}/worlds"
PREVIEW = f"{API}/mods/modpack/preview?against=empty"
ADMIN = {"X-API-Key": TEST_ADMIN_KEY}
MONITOR = {"X-API-Key": TEST_MONITOR_KEY}
T0 = datetime(2026, 12, 20, 15, 0, tzinfo=UTC)


@pytest.fixture
def moddb() -> Iterator[ModDb]:
    db = ModDb()
    with respx.mock:
        respx.get(url__regex=re.escape(MOD_API) + r".+").mock(side_effect=db.lookup)
        respx.get(url__startswith=DOWNLOAD).mock(side_effect=db.download)
        yield db


@pytest.fixture
def settings(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Settings:
    monkeypatch.setenv("VS_DATA_DIR", str(tmp_path))
    return Settings(
        data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY
    )


@pytest.fixture
def service(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> Iterator[ModService]:
    registry = new_registry(T0).model_copy(update={"main_state_moved_at": T0})
    write_registry(registry_path(settings), registry)
    set_registry(registry)
    main = world_for(settings, "main")
    svc = ModService(
        state_dir=main.state_dir,
        mods_dir=main.data_dir / "Mods",
        restart_state=PendingRestartState(),
        cache_dir=settings.cache_dir,
        game_version_provider=lambda: "1.22.7",
    )
    svc.state_manager.mods_dir.mkdir(parents=True)
    server = ServerService(settings)
    monkeypatch.setattr(server_module, "_server_service", server)
    monkeypatch.setattr(mods_module, "_mod_service", svc)
    monkeypatch.setattr(create_module, "_creation", None)
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_server_service] = lambda: server
    app.dependency_overrides[get_mod_service] = lambda: svc
    yield svc
    app.dependency_overrides.clear()


@pytest.fixture
async def api(service: ModService, moddb: ModDb) -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        yield client
    await wait_for_creation()
    await wait_for_size_measurements()


async def preview(api: httpx.AsyncClient, document: dict[str, Any]) -> dict[str, Any]:
    response = await api.post(PREVIEW, content=json.dumps(document).encode(), headers=ADMIN)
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
        if mod["moddb"]["status"] == "unavailable":
            choice["version"] = mod["moddb"]["substitute"]["version"]
        choices.append(choice)
    return choices


def body(
    document: dict[str, Any],
    mods: list[Any],
    settings: list[str] | None = None,
    **fields: Any,
) -> dict[str, Any]:
    return {
        "name": "Packed",
        "start_from": "modpack",
        "modpack": document,
        "mods": mods,
        "settings": settings or [],
        **fields,
    }


async def create(api: httpx.AsyncClient, request: dict[str, Any], status: int = 202) -> Any:
    response = await api.post(WORLDS, content=json.dumps(request).encode(), headers=ADMIN)
    assert response.status_code == status, response.text
    return response.json()


def entry(world_id: str) -> WorldEntry:
    registry = current_registry()
    assert registry is not None
    found = registry.get(world_id)
    assert found is not None
    return found


def nothing_made(settings: Settings, before: bytes) -> None:
    assert registry_path(settings).read_bytes() == before
    assert not (settings.data_dir / "worlds").exists()


class TestCreate:
    """AC 1 and 3."""

    async def test_a_world_with_the_chosen_mods_and_settings(
        self, api: httpx.AsyncClient, service: ModService, moddb: ModDb, settings: Settings
    ) -> None:
        moddb.serve("carryon", "2.0.0")
        moddb.serve("alpha", "1.0.0")
        document = pack(
            ("carryon", "2.0.0"),
            ("alpha", "1.0.0"),
            settings=settings_block(carryon_json='{"a": 1}', sub__b_json="[]", skip_json="{}"),
        )
        install(service, "mainmod", "1.0.0")
        main_mods = sorted(p.name for p in service.state_manager.mods_dir.iterdir())
        data = await preview(api, document)

        answer = await create(
            api, body(document, chosen(data), ["sub/b.json", "carryon.json"], seed="42")
        )

        world_id = answer["data"]["world_id"]
        assert world_id == "packed"
        listed = next(w for w in answer["data"]["worlds"] if w["id"] == world_id)
        assert listed["state"] == "creating"
        assert listed["source"] == {"start_from": "modpack", "world_id": None, "name": "Friends"}
        await wait_for_creation()

        assert (entry(world_id).state, entry(world_id).error) == ("ready", None)
        world = world_for(settings, world_id)
        assert sorted(p.name for p in (world.data_dir / "Mods").iterdir()) == [
            "alpha_1.0.0.zip",
            "carryon_2.0.0.zip",
        ]
        saved = json.loads((world.state_dir / "mods.json").read_text())
        assert {
            name: (e["slug"], e["version"], e["enabled"], e["source"], e["asset_id"])
            for name, e in saved.items()
        } == {
            "alpha_1.0.0.zip": ("alpha", "1.0.0", True, "moddb", 700),
            "carryon_2.0.0.zip": ("carryon", "2.0.0", True, "moddb", 700),
        }
        mod_config = world.data_dir / "ModConfig"
        assert (mod_config / "carryon.json").read_text() == '{"a": 1}'
        assert (mod_config / "sub" / "b.json").read_text() == "[]"
        assert not (mod_config / "skip.json").exists()
        # As for blank: the seed, the world's own name, the whitelist on
        config = json.loads((world.data_dir / "serverconfig.json").read_text())
        assert config["WorldConfig"]["Seed"] == "42"
        assert config["WorldConfig"]["WorldName"] == "Packed"
        assert config["WhitelistMode"] == 2
        # The active world is untouched, and still active
        registry = current_registry()
        assert registry is not None and registry.active == "main"
        assert sorted(p.name for p in service.state_manager.mods_dir.iterdir()) == main_mods
        assert [m.slug for m in service.state_manager.list_mods()] == ["mainmod"]
        assert service.cache_eviction.pinned_files == {}
        response = await api.get(WORLDS, headers=ADMIN)
        listed = next(w for w in response.json()["data"]["worlds"] if w["id"] == world_id)
        assert listed["source"]["name"] == "Friends"
        assert listed["missing_dependencies"] == []

    async def test_an_offered_substitute_is_installed(
        self, api: httpx.AsyncClient, moddb: ModDb, settings: Settings
    ) -> None:
        moddb.serve("betterruins", "0.6.4", "0.4.11", tags=["1.22.7"])
        document = pack(("betterruins", "0.1.0"))
        data = await preview(api, document)
        assert chosen(data) == [{"modid": "betterruins", "version": "0.6.4"}]

        answer = await create(api, body(document, chosen(data)))
        await wait_for_creation()

        world = world_for(settings, answer["data"]["world_id"])
        assert sorted(p.name for p in (world.data_dir / "Mods").iterdir()) == [
            "betterruins_0.6.4.zip"
        ]

    async def test_nothing_chosen_makes_a_blank_world_named_after_the_pack(
        self, api: httpx.AsyncClient, moddb: ModDb, settings: Settings
    ) -> None:
        moddb.serve("alpha", "1.0.0")

        answer = await create(api, body(pack(("alpha", "1.0.0")), []))
        await wait_for_creation()

        world_id = answer["data"]["world_id"]
        assert entry(world_id).state == "ready"
        assert entry(world_id).source.name == "Friends"
        assert not list((world_for(settings, world_id).data_dir / "Mods").iterdir())
        assert moddb.asked == []

    async def test_the_missing_dependencies_are_reported(
        self, api: httpx.AsyncClient, moddb: ModDb
    ) -> None:
        moddb.serve("carryon", "2.0.0", dependencies={"carryonlib": "1.0.0", "game": ""})
        moddb.serve("helper", "1.0.0", dependencies={"carryon": "*"})
        document = pack(("carryon", "2.0.0"), ("helper", "1.0.0"))

        answer = await create(api, body(document, chosen(await preview(api, document))))
        await wait_for_creation()

        world_id = answer["data"]["world_id"]
        assert [d.model_dump() for d in entry(world_id).missing_dependencies or []] == [
            {
                "modid": "carryonlib",
                "version": "1.0.0",
                "required_by": "carryon",
                "status": "missing",
            }
        ]
        response = await api.get(WORLDS, headers=ADMIN)
        listed = next(w for w in response.json()["data"]["worlds"] if w["id"] == world_id)
        assert listed["missing_dependencies"][0]["modid"] == "carryonlib"

    async def test_the_lookups_are_fresh(self, api: httpx.AsyncClient, moddb: ModDb) -> None:
        moddb.serve("alpha", "1.0.0")
        document = pack(("alpha", "1.0.0"))
        data = await preview(api, document)
        asked = len(moddb.asked)

        await create(api, body(document, chosen(data)))

        assert len(moddb.asked) == asked + 1


class TestDownloadFailure:
    """AC 2 (FR442, FR414)."""

    async def test_a_failed_download_fails_the_creation_naming_the_mod(
        self, api: httpx.AsyncClient, service: ModService, moddb: ModDb, settings: Settings
    ) -> None:
        moddb.serve("alpha", "1.0.0")
        moddb.serve("beta", "2.0.0")
        moddb.broken.add(moddb.fileid("beta", "2.0.0"))
        document = pack(("alpha", "1.0.0"), ("beta", "2.0.0"), settings=settings_block(a_json="{}"))

        answer = await create(api, body(document, chosen(await preview(api, document)), ["a.json"]))
        await wait_for_creation()

        world_id = answer["data"]["world_id"]
        failed = entry(world_id)
        assert (failed.state, failed.error) == ("failed", "mod_download_failed")
        assert failed.error_message is not None
        assert failed.error_message.startswith(
            "Could not download beta 2.0.0 from the mod database: "
        )
        # Nothing is left behind: no world folder, no incoming folder, nothing in main
        assert list((settings.data_dir / "worlds").iterdir()) == []
        assert list((settings.vsmanager_dir / "worlds").iterdir()) == []
        assert list(service.state_manager.mods_dir.iterdir()) == []
        assert service.cache_eviction.pinned_files == {}
        response = await api.get(WORLDS, headers=ADMIN)
        listed = next(w for w in response.json()["data"]["worlds"] if w["id"] == world_id)
        assert (listed["state"], listed["error"]) == ("failed", "mod_download_failed")
        assert "beta 2.0.0" in listed["error_message"]

    async def test_an_archive_that_is_not_the_mod_fails_the_creation(
        self, api: httpx.AsyncClient, moddb: ModDb, settings: Settings
    ) -> None:
        moddb.serve("alpha", "1.0.0")
        moddb.serve("other", "9.9.9")
        moddb.files[moddb.fileid("alpha", "1.0.0")] = moddb.files[moddb.fileid("other", "9.9.9")]
        document = pack(("alpha", "1.0.0"))

        answer = await create(api, body(document, chosen(await preview(api, document))))
        await wait_for_creation()

        failed = entry(answer["data"]["world_id"])
        assert failed.error == "mod_download_failed"
        assert failed.error_message is not None and "alpha 1.0.0" in failed.error_message
        assert list((settings.data_dir / "worlds").iterdir()) == []

    async def test_a_settings_failure_fails_the_creation_naming_the_file(
        self,
        api: httpx.AsyncClient,
        moddb: ModDb,
        settings: Settings,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        real_replace = os.replace

        def replace(src: str, dst: str, **kwargs: int) -> None:
            if dst == "a.json":
                raise OSError(28, "No space left on device")
            real_replace(src, dst, **kwargs)

        monkeypatch.setattr(os, "replace", replace)
        moddb.serve("alpha", "1.0.0")
        document = pack(("alpha", "1.0.0"), settings=settings_block(a_json="{}"))

        answer = await create(api, body(document, chosen(await preview(api, document)), ["a.json"]))
        await wait_for_creation()

        failed = entry(answer["data"]["world_id"])
        assert failed.error == "mod_settings_failed"
        assert failed.error_message == (
            "Could not write the settings file ModConfig/a.json: No space left on device"
        )
        assert list((settings.data_dir / "worlds").iterdir()) == []


class TestRefusals:
    """AC 1: a choice the preview would not allow, or a request that is not one, is
    refused before creation starts: no registry entry, no folder."""

    @pytest.mark.parametrize(
        ("mods", "keys", "status", "code"),
        [
            ([{"modid": "nobody"}], [], 400, "VALIDATION_ERROR"),
            ([{"modid": "alpha"}, {"modid": "ALPHA"}], [], 400, "VALIDATION_ERROR"),
            ([{"modid": "cafe"}], [], 400, "VALIDATION_ERROR"),
            ([{"modid": "alpha", "version": "0.9.0"}], [], 409, "MODS_CHANGED"),
            ([], ["missing.json"], 400, "VALIDATION_ERROR"),
            ([], ["bad.json"], 422, "MODPACK_SETTING_MISMATCH"),
            ([], [".modpack-backup-20261220T220230Z/a.json"], 422, "MODPACK_SETTING_PATH"),
        ],
    )
    async def test_a_choice_the_preview_does_not_offer(
        self,
        api: httpx.AsyncClient,
        moddb: ModDb,
        settings: Settings,
        mods: list[Any],
        keys: list[str],
        status: int,
        code: str,
    ) -> None:
        moddb.serve("alpha", "1.0.0")
        block = settings_block(a_json="{}")
        block["bad.json"] = {"sha256": "0" * 64, "text": "{}"}
        block[".modpack-backup-20261220T220230Z/a.json"] = block["a.json"]
        document = pack(("alpha", "1.0.0"), ("cafe", "1.0.0"), settings=block)
        before = registry_path(settings).read_bytes()

        answer = await create(api, body(document, mods, keys), status)

        assert answer["detail"]["code"] == code
        nothing_made(settings, before)

    async def test_the_mod_database_not_answering(
        self, api: httpx.AsyncClient, moddb: ModDb, settings: Settings
    ) -> None:
        moddb.serve("alpha", "1.0.0")
        moddb.down = True
        before = registry_path(settings).read_bytes()

        answer = await create(api, body(pack(("alpha", "1.0.0")), [{"modid": "alpha"}]), 502)

        assert answer["detail"]["code"] == "EXTERNAL_API_ERROR"
        nothing_made(settings, before)

    async def test_a_pack_riftlauncher_refuses(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        before = registry_path(settings).read_bytes()
        document = {"name": "Friends", "gameVersion": "1.22.7", "mods": [{"modid": "a"}]}

        answer = await create(api, body(document, []), 422)

        assert answer["detail"]["code"] == "MODPACK_INVALID"
        assert answer["detail"]["field"] == "mods[0].version"
        nothing_made(settings, before)

    @pytest.mark.parametrize(
        "extra",
        [
            {"copy_players_from": "main"},
            {"copy_mod_config": True},
            {"source": "main"},
            {"modpack": None},
            {"modpack": "not an object"},
            {"mods": [{"modid": "a", "extra": 1}]},
        ],
    )
    async def test_fields_that_do_not_fit_are_422(
        self, api: httpx.AsyncClient, settings: Settings, extra: dict[str, Any]
    ) -> None:
        before = registry_path(settings).read_bytes()

        request = {**body(pack(), []), **extra}

        response = await api.post(WORLDS, content=json.dumps(request).encode(), headers=ADMIN)

        assert response.status_code == 422, response.text
        assert isinstance(response.json()["detail"], list)  # FastAPI's own 422
        nothing_made(settings, before)

    @pytest.mark.parametrize(
        ("extra", "error"),
        [
            ({"mods": [{"modid": "alpha"}] * (MAX_MODPACK_ENTRIES + 1)}, "too_long"),
            ({"settings": ["a.json"] * (MAX_MODPACK_ENTRIES + 1)}, "too_long"),
            ({"settings": [""]}, "string_too_short"),
            ({"settings": ["a" * (MAX_SETTING_KEY_LENGTH + 1)]}, "string_too_long"),
        ],
    )
    async def test_choices_past_the_imports_bounds_are_422(
        self, api: httpx.AsyncClient, settings: Settings, extra: dict[str, Any], error: str
    ) -> None:
        """Epic 34 join: bounded as `ModpackImportChoices` is, so a body of repeated
        entries is refused by validation in one short error, not checked entry by entry
        into a 400 that repeats them."""
        before = registry_path(settings).read_bytes()
        request = {**body(pack(("alpha", "1.0.0")), []), **extra}

        response = await api.post(WORLDS, content=json.dumps(request).encode(), headers=ADMIN)

        assert response.status_code == 422, response.text[:500]
        detail = response.json()["detail"]
        assert [e["type"] for e in detail] == [error]
        assert len(response.text) < 1000
        nothing_made(settings, before)

    @pytest.mark.parametrize("extra", [{"modpack": {"name": "x"}}, {"mods": []}, {"settings": []}])
    async def test_modpack_fields_on_another_kind_are_422(
        self, api: httpx.AsyncClient, extra: dict[str, Any]
    ) -> None:
        response = await api.post(
            WORLDS, json={"name": "Plain", "start_from": "blank", **extra}, headers=ADMIN
        )

        assert response.status_code == 422, response.text

    async def test_a_refusal_never_repeats_the_pack(self, api: httpx.AsyncClient) -> None:
        document = pack(("alpha", "1.0.0"), settings=settings_block(secret_json='{"pw": "x1"}'))

        response = await api.post(
            WORLDS,
            content=json.dumps(body(document, [], copy_players_from="main")).encode(),
            headers=ADMIN,
        )

        assert response.status_code == 422
        assert "x1" not in response.text

    async def test_json_as_javascript_reads_it(self, api: httpx.AsyncClient) -> None:
        raw = json.dumps(body(pack(), [])).replace('"Packed"', '"Packed", "x": NaN')

        response = await api.post(WORLDS, content=raw.encode(), headers=ADMIN)

        assert response.status_code == 422
        assert response.json()["detail"][0]["type"] == "json_invalid"

    async def test_a_body_over_10_mib_is_refused(
        self, api: httpx.AsyncClient, settings: Settings
    ) -> None:
        before = registry_path(settings).read_bytes()
        document = pack(name="x" * (10 * 1024 * 1024))

        answer = await create(api, body(document, []), 422)

        assert answer["detail"]["code"] == "MODPACK_TOO_LARGE"
        nothing_made(settings, before)

    async def test_monitor_gets_403_and_no_key_401(self, api: httpx.AsyncClient) -> None:
        request = json.dumps(body(pack(), [])).encode()

        assert (await api.post(WORLDS, content=request, headers=MONITOR)).status_code == 403
        assert (await api.post(WORLDS, content=request)).status_code == 401
