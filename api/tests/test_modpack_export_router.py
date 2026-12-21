"""`GET /mods/modpack` and `GET /mods/modpack/preview-export` (Story 34.1 part B, Task 5).

Epic 34 ADR-2 (decisions 2 and 4 by the maintainer); FR435-FR438. Every pack a test
exports is read back with part A's reader (`read_back`): nothing is dropped and the
writer gives the same text again (AC 6), alongside the RiftLauncher fixture tests in
`test_modpack_read.py` and `test_modpack_write.py`.
"""

from __future__ import annotations

import hashlib
import io
import json
import zipfile
from collections.abc import Generator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import unquote

import pytest
from conftest import TEST_ADMIN_KEY, TEST_MONITOR_KEY
from fastapi.testclient import TestClient

from vintagestory_api.config import Settings
from vintagestory_api.main import app
from vintagestory_api.middleware.auth import get_settings
from vintagestory_api.models.modpack import MAX_MODPACK_ENTRIES, ModpackManifest
from vintagestory_api.models.mods import ModSource, ModState
from vintagestory_api.services.modpack_export import (
    LEFT_OUT_HEADER_BUDGET,
    LeftOutMod,
    bookmark_id,
    content_disposition,
    file_stem,
    left_out_headers,
)
from vintagestory_api.services.modpack_format import build_modpack_json, read_modpack
from vintagestory_api.services.mods import ModService, get_mod_service
from vintagestory_api.services.pending_restart import PendingRestartState
from vintagestory_api.services.world_registry import new_registry
from vintagestory_api.services.worlds import set_registry, world_for

ADMIN = {"X-API-Key": TEST_ADMIN_KEY}
MONITOR = {"X-API-Key": TEST_MONITOR_KEY}
MODS = "/api/v1alpha1/mods"
T0 = datetime(2026, 12, 20, 15, 0, tzinfo=UTC)
WORLD = "Craquehouse Survival"
GAME = "1.22.7"
HOST = "play.example.org"


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    return Settings(
        data_dir=tmp_path, api_key_admin=TEST_ADMIN_KEY, api_key_monitor=TEST_MONITOR_KEY
    )


@pytest.fixture
def game_version() -> list[str | None]:
    """The installed game version the service reports; a test may change it."""
    return [GAME]


@pytest.fixture
def service(settings: Settings, game_version: list[str | None]) -> ModService:
    set_registry(new_registry(T0, WORLD))
    main = world_for(settings, "main")
    svc = ModService(
        state_dir=main.state_dir,
        mods_dir=main.data_dir / "Mods",
        restart_state=PendingRestartState(),
        cache_dir=settings.cache_dir,
        game_version_provider=lambda: game_version[0],
    )
    svc.state_manager.mods_dir.mkdir(parents=True)
    return svc


@pytest.fixture
def client(settings: Settings, service: ModService) -> Generator[TestClient]:
    app.dependency_overrides[get_settings] = lambda: settings
    app.dependency_overrides[get_mod_service] = lambda: service
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()


@pytest.fixture
def mod_config(settings: Settings) -> Path:
    folder = world_for(settings, "main").data_dir / "ModConfig"
    folder.mkdir(parents=True)
    return folder


def install(
    service: ModService,
    slug: str,
    version: str = "1.0.0",
    *,
    name: str | None = None,
    side: str | None = None,
    enabled: bool = True,
    source: ModSource = "moddb",
) -> None:
    """A mod in the active world. With `name`, its modinfo.json is read (and cached) as
    the manager reads it; without, the mod has no metadata (unknown name and side)."""
    filename = f"{slug}.zip" if enabled else f"{slug}.zip.disabled"
    path = service.state_manager.mods_dir / filename
    if name is not None:
        modinfo: dict[str, str] = {"modid": slug, "name": name, "version": version}
        if side is not None:
            modinfo["side"] = side
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as zf:
            zf.writestr("modinfo.json", json.dumps(modinfo))
        path.write_bytes(buffer.getvalue())
        service.state_manager.import_mod(path)
    service.state_manager.set_mod_state(
        filename,
        ModState(
            filename=filename,
            slug=slug,
            version=version,
            enabled=enabled,
            installed_at=T0,
            asset_id=1 if source == "moddb" else 0,
            source=source,
        ),
    )


def set_public_host(settings: Settings, host: str) -> None:
    path = settings.state_dir / "api-settings.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"public_host": host}))


def write_server_config(settings: Settings, config: dict[str, object]) -> None:
    path = world_for(settings, "main").data_dir / "serverconfig.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(config))


def export(client: TestClient, headers: Any = ADMIN, **params: Any) -> Any:
    return client.get(f"{MODS}/modpack", params=params, headers=headers)


def preview(client: TestClient, headers: Any = ADMIN, **params: Any) -> Any:
    return client.get(f"{MODS}/modpack/preview-export", params=params, headers=headers)


def read_back(response: Any) -> ModpackManifest:
    """AC 6: the exported file passes part A's reader (RiftLauncher's rules) with nothing
    dropped, and writing what was read gives the same text."""
    assert response.status_code == 200, response.text
    result = read_modpack(response.content)
    assert not result.report.dropped_anything, result.report
    assert build_modpack_json(result.manifest) == response.text
    return result.manifest


def refusal(response: Any, status: int, code: str) -> str:
    assert response.status_code == status, response.text
    detail = response.json()["detail"]
    assert detail["code"] == code
    return detail["message"]


def mods_of(manifest: ModpackManifest) -> list[tuple[str, str, str | None]]:
    return [(m.modid, m.version, m.name) for m in manifest.mods]


# --- AC 1: the file, its mods, name and game version


class TestExport:
    @pytest.mark.parametrize("headers", [ADMIN, MONITOR])
    def test_the_enabled_mod_database_mods_named_after_the_world(
        self, client: TestClient, service: ModService, headers: Any
    ) -> None:
        install(service, "carryon", "2.0.0-rc.1", name="Carry On", side="Both")
        install(service, "betterruins", "0.4.11", name="Better Ruins", side="Server")
        install(service, "automap", "4.0.3", name="Auto Map Markers", side="Client")
        install(service, "playercorpse", "1.12.0", name="Player Corpse", enabled=False)
        install(service, "nometa", "1.0.0")

        response = export(client, headers=headers)

        manifest = read_back(response)
        assert response.headers["content-type"] == "application/json"
        assert response.headers["content-disposition"] == (f'attachment; filename="{WORLD}.json"')
        assert manifest.name == WORLD
        assert manifest.game_version == GAME
        assert mods_of(manifest) == [
            ("automap", "4.0.3", "Auto Map Markers"),
            ("betterruins", "0.4.11", "Better Ruins"),
            ("carryon", "2.0.0-rc.1", "Carry On"),
            ("nometa", "1.0.0", None),
        ]
        assert manifest.servers == []
        assert manifest.settings == {}
        assert response.headers["x-modpack-left-out-count"] == "0"
        assert "x-modpack-left-out" not in response.headers

    def test_laid_out_as_riftlauncher_writes_it(
        self, client: TestClient, service: ModService
    ) -> None:
        install(service, "carryon", "2.0.0-rc.1", name="Carry On")

        response = export(client)

        assert response.text == (
            "{\n"
            f'  "name": "{WORLD}",\n'
            f'  "gameVersion": "{GAME}",\n'
            '  "mods": [\n'
            "    {\n"
            '      "modid": "carryon",\n'
            '      "version": "2.0.0-rc.1",\n'
            '      "name": "Carry On"\n'
            "    }\n"
            "  ]\n"
            "}"
        )

    def test_the_server_variant_keeps_mods_whose_side_is_not_client(
        self, client: TestClient, service: ModService
    ) -> None:
        install(service, "carryon", name="Carry On", side="Both")
        install(service, "betterruins", name="Better Ruins", side="Server")
        install(service, "automap", name="Auto Map Markers", side="Client")
        install(service, "nosideinfo", name="No Side")
        install(service, "nometa")

        response = export(client, variant="server")

        manifest = read_back(response)
        assert manifest.name == f"{WORLD} (Server)"
        assert [m.modid for m in manifest.mods] == [
            "betterruins",
            "carryon",
            "nometa",
            "nosideinfo",
        ]
        assert response.headers["content-disposition"] == (
            f'attachment; filename="{WORLD} (Server).json"'
        )

    def test_a_long_mod_name_is_clamped_as_riftlauncher_clamps_it(
        self, client: TestClient, service: ModService
    ) -> None:
        install(service, "longname", name="L" * 255 + "😀tail")

        manifest = read_back(export(client))

        assert manifest.mods[0].name == "L" * 255

    def test_no_mods_is_a_pack_with_no_mods(self, client: TestClient) -> None:
        manifest = read_back(export(client))

        assert manifest.mods == []

    def test_needs_a_key(self, client: TestClient) -> None:
        assert export(client, headers={}).status_code == 401

    def test_an_unknown_variant_is_refused(self, client: TestClient) -> None:
        assert export(client, variant="client").status_code == 422

    def test_no_game_server_installed(
        self, client: TestClient, game_version: list[str | None]
    ) -> None:
        game_version[0] = None

        response = export(client)

        refusal(response, 409, "SERVER_NOT_INSTALLED")
        assert "field" not in response.json()["detail"]

    def test_a_mod_riftlauncher_would_refuse_refuses_the_export(
        self, client: TestClient, service: ModService
    ) -> None:
        install(service, "x" * 257)

        message = refusal(export(client), 422, "MODPACK_INVALID")

        assert "longer than 256" in message

    def test_a_game_version_riftlauncher_would_refuse_refuses_the_export(
        self, client: TestClient, game_version: list[str | None]
    ) -> None:
        game_version[0] = "1" * 129

        message = refusal(export(client), 422, "MODPACK_INVALID")

        assert "game version is longer than 128" in message

    def test_a_name_riftlauncher_would_refuse_refuses_the_export(
        self, client: TestClient, service: ModService
    ) -> None:
        # The registry does not check a name it loads, so a hand-edited one can be long:
        # 248 units fit, and with " (Server)" they are 257
        set_registry(new_registry(T0, "W" * 248))

        assert export(client).status_code == 200
        message = refusal(export(client, variant="server"), 422, "MODPACK_INVALID")

        assert "name is longer than 256" in message


# --- AC 2: mods not from the mod database


class TestLeftOut:
    def test_left_out_and_named_in_the_headers(
        self, client: TestClient, service: ModService
    ) -> None:
        install(service, "carryon", name="Carry On")
        install(service, "uploaded", name="Uploaded Mod", source="upload")
        install(service, "linked", name="Linked Mod", source="url")
        install(service, "found", name="Found Mod", source="folder")
        install(service, "offline", source="folder", enabled=False)

        response = export(client)

        manifest = read_back(response)
        assert [m.modid for m in manifest.mods] == ["carryon"]
        assert response.headers["x-modpack-left-out-count"] == "3"
        assert response.headers["x-modpack-left-out"] == "found,linked,uploaded"

    def test_any_mod_id_survives_the_header(self, client: TestClient, service: ModService) -> None:
        odd = ["a,b", "two words", "café", "%41", 'quo"te', "semi;colon"]
        for slug in odd:
            install(service, slug, source="upload")

        response = export(client)

        header = response.headers["x-modpack-left-out"]
        assert header.isascii()
        assert sorted(unquote(part) for part in header.split(",")) == sorted(odd)

    def test_the_server_variant_does_not_count_client_mods_as_left_out(
        self, client: TestClient, service: ModService
    ) -> None:
        install(service, "clientupload", name="Client Upload", side="Client", source="upload")
        install(service, "serverupload", name="Server Upload", side="Server", source="upload")

        response = export(client, variant="server")

        assert response.headers["x-modpack-left-out"] == "serverupload"

    def test_the_preview_names_them(self, client: TestClient, service: ModService) -> None:
        install(service, "carryon", name="Carry On")
        install(service, "uploaded", "2.0.0", name="Uploaded Mod", source="upload")

        data = preview(client).json()["data"]

        assert data["mods"] == [{"slug": "carryon", "version": "1.0.0", "name": "Carry On"}]
        assert data["left_out"] == [
            {"slug": "uploaded", "version": "2.0.0", "name": "Uploaded Mod", "source": "upload"}
        ]


class TestLeftOutHeaders:
    def mod(self, slug: str) -> LeftOutMod:
        return LeftOutMod(slug=slug, version="1.0.0", name=slug, source="upload")

    def test_none(self) -> None:
        assert left_out_headers([]) == {"X-Modpack-Left-Out-Count": "0"}

    def test_percent_encoded_utf8_joined_by_commas(self) -> None:
        headers = left_out_headers([self.mod("a,b"), self.mod("café"), self.mod("ok-1.2_~")])

        assert headers["X-Modpack-Left-Out"] == "a%2Cb,caf%C3%A9,ok-1.2_~"
        assert headers["X-Modpack-Left-Out-Count"] == "3"

    def test_at_most_the_budget_and_the_count_says_how_many(self) -> None:
        mods = [self.mod(f"{index:04d}" + "m" * 95) for index in range(100)]

        headers = left_out_headers(mods)

        listed = headers["X-Modpack-Left-Out"]
        assert len(listed) <= LEFT_OUT_HEADER_BUDGET
        assert len(listed.split(",")) == 40  # 100 characters each, plus the commas
        assert headers["X-Modpack-Left-Out-Count"] == "100"


# --- AC 3: the bookmark


class TestBookmark:
    def test_one_row_with_the_server_name_the_public_host_and_the_port(
        self, client: TestClient, service: ModService, settings: Settings
    ) -> None:
        install(service, "carryon", name="Carry On")
        set_public_host(settings, HOST)
        write_server_config(settings, {"ServerName": "Craquehouse", "Port": 42421})

        manifest = read_back(export(client, bookmark="true"))

        assert [s.model_dump() for s in manifest.servers] == [
            {
                "id": bookmark_id(HOST, 42421),
                "name": "Craquehouse",
                "host": HOST,
                "port": 42421,
                "last_launched": -1,
            }
        ]

    def test_monitor_can_add_it(
        self, client: TestClient, service: ModService, settings: Settings
    ) -> None:
        set_public_host(settings, HOST)

        assert len(read_back(export(client, headers=MONITOR, bookmark="true")).servers) == 1

    def test_refused_while_the_public_host_is_empty(self, client: TestClient) -> None:
        message = refusal(export(client, bookmark="true"), 422, "MODPACK_BOOKMARK_UNAVAILABLE")

        assert "public_host" in message

    def test_off_by_default(self, client: TestClient, settings: Settings) -> None:
        set_public_host(settings, HOST)

        assert read_back(export(client)).servers == []

    @pytest.mark.parametrize(
        ("server_name", "kept"),
        [
            # Short: RiftLauncher keeps a trailing lone high surrogate, so the row keeps it
            ("Craque\ud83d", "Craque\ud83d"),
            # Past 64 units: cut there, without the half pair left at the cut
            ("x" * 63 + "\U0001f600 tail", "x" * 63),
        ],
    )
    def test_the_name_is_the_one_riftlauncher_keeps(
        self, client: TestClient, settings: Settings, server_name: str, kept: str
    ) -> None:
        set_public_host(settings, HOST)
        write_server_config(settings, {"ServerName": server_name, "Port": 42420})

        # read_back reads the pack with RiftLauncher's rules: the row is not dropped
        assert [s.name for s in read_back(export(client, bookmark="true")).servers] == [kept]

    def test_a_name_with_a_control_character_is_refused(
        self, client: TestClient, settings: Settings
    ) -> None:
        # RiftLauncher would drop the row; the export refuses rather than lose it silently
        set_public_host(settings, HOST)
        write_server_config(settings, {"ServerName": "Craque\x07house", "Port": 42420})

        message = refusal(export(client, bookmark="true"), 422, "MODPACK_BOOKMARK_UNAVAILABLE")

        assert "control character" in message


# --- AC 4: the config files


class TestConfigs:
    def test_each_named_file_with_its_text_and_digest(
        self, client: TestClient, service: ModService, mod_config: Path
    ) -> None:
        install(service, "carryon", name="Carry On")
        (mod_config / "carryon.json").write_bytes('{"Café": true}\n'.encode())
        (mod_config / "sub").mkdir()
        (mod_config / "sub" / "b.json").write_text("{}")
        (mod_config / "unnamed.json").write_text("{}")

        manifest = read_back(export(client, configs=["carryon.json", "sub/b.json"]))

        assert list(manifest.settings) == ["carryon.json", "sub/b.json"]
        entry = manifest.settings["carryon.json"]
        assert entry.text == '{"Café": true}\n'
        assert entry.sha256 == hashlib.sha256('{"Café": true}\n'.encode()).hexdigest()

    @pytest.mark.parametrize(
        ("key", "words"),
        [
            ("missing.json", "no such file"),
            ("latin1.json", "not UTF-8"),
            ("link.json", "symlink"),
            ("../serverconfig.json", "safe file name"),
            ("notes.txt", ".json"),
        ],
    )
    def test_a_file_that_cannot_go_in_refuses_the_export_naming_it(
        self, client: TestClient, mod_config: Path, tmp_path: Path, key: str, words: str
    ) -> None:
        (mod_config / "latin1.json").write_bytes("Café".encode("latin-1"))
        (tmp_path / "secret.json").write_text("{}")
        (mod_config / "link.json").symlink_to(tmp_path / "secret.json")
        (mod_config / "notes.txt").write_text("{}")
        (mod_config / "ok.json").write_text("{}")

        message = refusal(export(client, configs=["ok.json", key]), 422, "MODPACK_CONFIG_INVALID")

        assert repr(key) in message
        assert words in message

    def test_the_refusal_names_the_field(self, client: TestClient, mod_config: Path) -> None:
        # The join with Story 34.2: one refusal helper, which adds `field` when one
        # field caused the refusal, as the import preview's 422 does
        response = export(client, configs=["missing.json"])

        refusal(response, 422, "MODPACK_CONFIG_INVALID")
        assert response.json()["detail"]["field"] == "configs['missing.json']"

    def test_monitor_cannot_include_them(self, client: TestClient, mod_config: Path) -> None:
        (mod_config / "a.json").write_text("{}")

        message = refusal(export(client, headers=MONITOR, configs=["a.json"]), 403, "FORBIDDEN")

        assert "Admin" in message


# --- AC 5: the limits


class TestLimits:
    def test_past_2000_entries(
        self, client: TestClient, service: ModService, settings: Settings
    ) -> None:
        for index in range(MAX_MODPACK_ENTRIES):
            install(service, f"mod{index:04d}")
        assert len(read_back(export(client)).mods) == MAX_MODPACK_ENTRIES
        set_public_host(settings, HOST)

        refusal(export(client, bookmark="true"), 422, "MODPACK_TOO_LARGE")

    def test_past_2000_entries_with_configs_refuses_before_reading_them(
        self, client: TestClient, service: ModService
    ) -> None:
        for index in range(MAX_MODPACK_ENTRIES):
            install(service, f"mod{index:04d}")

        # The file does not exist: the count alone refuses the export
        refusal(export(client, configs=["missing.json"]), 422, "MODPACK_TOO_LARGE")

    def test_past_8_mib(self, client: TestClient, mod_config: Path) -> None:
        # 5 MiB of newlines fit in a settings entry, and are 10 MiB once escaped as \\n
        (mod_config / "big.json").write_bytes(b"\n" * (5 * 1024 * 1024))

        message = refusal(export(client, configs=["big.json"]), 422, "MODPACK_TOO_LARGE")

        assert "8 MiB" in message


# --- The preview


class TestPreview:
    @pytest.mark.parametrize(("headers", "can_include"), [(ADMIN, True), (MONITOR, False)])
    def test_what_the_dialog_reads_first(
        self,
        client: TestClient,
        service: ModService,
        settings: Settings,
        mod_config: Path,
        headers: Any,
        can_include: bool,
    ) -> None:
        install(service, "carryon", name="Carry On", side="Both")
        install(service, "automap", name="Auto Map Markers", side="Client")
        install(service, "uploaded", name="Uploaded Mod", source="upload")
        (mod_config / "carryon.json").write_text('{"a": 1}')
        (mod_config / "latin1.json").write_bytes("Café".encode("latin-1"))
        set_public_host(settings, HOST)
        write_server_config(settings, {"ServerName": "Craquehouse", "Port": 42420})

        response = preview(client, headers=headers, variant="server")

        assert response.status_code == 200, response.text
        assert response.json()["data"] == {
            "variant": "server",
            "name": f"{WORLD} (Server)",
            "file_name": f"{WORLD} (Server).json",
            "game_version": GAME,
            "mods": [{"slug": "carryon", "version": "1.0.0", "name": "Carry On"}],
            "left_out": [
                {
                    "slug": "uploaded",
                    "version": "1.0.0",
                    "name": "Uploaded Mod",
                    "source": "upload",
                }
            ],
            "client_only": [
                {
                    "slug": "automap",
                    "version": "1.0.0",
                    "name": "Auto Map Markers",
                    "source": "moddb",
                }
            ],
            "config_files": [{"key": "carryon.json", "size": 8}],
            "config_files_skipped": [
                {"path": "latin1.json", "reason": "the file is not UTF-8 text"}
            ],
            "config_files_truncated": False,
            "can_include_configs": can_include,
            "bookmark": {
                "available": True,
                "host": HOST,
                "name": "Craquehouse",
                "port": 42420,
                "reason": None,
            },
        }

    def test_the_default_variant_and_no_extras(self, client: TestClient) -> None:
        data = preview(client).json()["data"]

        assert data["variant"] == "all"
        assert data["name"] == WORLD
        assert data["client_only"] == []
        assert data["config_files"] == []
        assert data["bookmark"]["available"] is False
        assert "public_host" in data["bookmark"]["reason"]

    def test_says_when_no_game_server_is_installed(
        self, client: TestClient, game_version: list[str | None]
    ) -> None:
        game_version[0] = None

        assert preview(client).json()["data"]["game_version"] is None

    def test_matches_the_export(self, client: TestClient, service: ModService) -> None:
        install(service, "carryon", name="Carry On")
        install(service, "nometa")

        data = preview(client).json()["data"]
        manifest = read_back(export(client))

        assert [(m["slug"], m["version"], m["name"]) for m in data["mods"]] == mods_of(manifest)

    def test_a_mod_riftlauncher_would_refuse_is_named(
        self, client: TestClient, service: ModService
    ) -> None:
        install(service, "x" * 257)

        message = refusal(preview(client), 422, "MODPACK_INVALID")

        assert "longer than 256" in message

    def test_a_name_the_export_would_refuse_is_refused(
        self, client: TestClient, service: ModService
    ) -> None:
        set_registry(new_registry(T0, "W" * 248))

        assert preview(client).status_code == 200
        preview_message = refusal(preview(client, variant="server"), 422, "MODPACK_INVALID")
        export_message = refusal(export(client, variant="server"), 422, "MODPACK_INVALID")

        assert "name is longer than 256" in preview_message
        assert preview_message == export_message

    def test_a_game_version_the_export_would_refuse_is_refused(
        self, client: TestClient, game_version: list[str | None]
    ) -> None:
        game_version[0] = "1" * 129

        preview_message = refusal(preview(client), 422, "MODPACK_INVALID")
        export_message = refusal(export(client), 422, "MODPACK_INVALID")

        assert "game version is longer than 128" in preview_message
        assert preview_message == export_message

    def test_a_game_version_at_the_limit_is_previewed(
        self, client: TestClient, game_version: list[str | None]
    ) -> None:
        game_version[0] = "1" * 128

        assert preview(client).json()["data"]["game_version"] == "1" * 128
        read_back(export(client))

    def test_needs_a_key(self, client: TestClient) -> None:
        assert preview(client, headers={}).status_code == 401


# --- The download's file name


class TestFileName:
    @pytest.mark.parametrize(
        ("name", "stem"),
        [
            (WORLD, WORLD),
            ('A/B\\C:D*E?F"G<H>I|J', "A_B_C_D_E_F_G_H_I_J"),
            ("  .hidden. ", "hidden"),
            ("tab\there", "tab_here"),
            ("...", "modpack"),
            ("x" * 150, "x" * 100),
        ],
    )
    def test_a_safe_stem(self, name: str, stem: str) -> None:
        assert file_stem(name) == stem

    def test_an_ascii_name(self) -> None:
        assert content_disposition("My World (Server)") == (
            'attachment; filename="My World (Server).json"'
        )

    def test_a_name_beyond_ascii_also_goes_as_utf8(self) -> None:
        assert content_disposition("Café 😀") == (
            "attachment; filename=\"Caf_ _.json\"; filename*=UTF-8''Caf%C3%A9%20%F0%9F%98%80.json"
        )
