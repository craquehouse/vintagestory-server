"""Unit tests for mod models."""

from datetime import UTC, datetime

import pytest
from pydantic import ValidationError

from vintagestory_api.models.mods import (
    CompatibilityInfo,
    ModBrowseItem,
    ModBrowseResponse,
    ModInfo,
    ModLookupResponse,
    ModMetadata,
    ModRelease,
    ModScreenshot,
    ModState,
    PaginationMeta,
    ReleaseCompatibility,
)


class TestModMetadata:
    """Tests for ModMetadata model (extracted from modinfo.json)."""

    @pytest.mark.parametrize(
        ("side", "expected"),
        [
            ("Universal", "Both"),  # VintageStory's own name for both sides
            ("universal", "Both"),
            ("Both", "Both"),
            ("client", "Client"),
            ("SERVER", "Server"),
            ("Server", "Server"),
            ("sideways", None),  # unknown: keep the rest of the metadata
            (None, None),
        ],
    )
    def test_side_is_normalized(self, side: str | None, expected: str | None) -> None:
        metadata = ModMetadata.model_validate(
            {"modid": "betterruins", "name": "BetterRuins", "version": "0.6.4", "side": side}
        )
        assert metadata.side == expected

    def test_create_with_required_fields(self) -> None:
        """ModMetadata can be created with only required fields."""
        metadata = ModMetadata(
            modid="smithingplus",
            name="Smithing Plus",
            version="1.8.3",
        )
        assert metadata.modid == "smithingplus"
        assert metadata.name == "Smithing Plus"
        assert metadata.version == "1.8.3"
        assert metadata.authors == []
        assert metadata.description is None

    def test_from_modinfo_json(self) -> None:
        """ModMetadata can be parsed from typical modinfo.json content."""
        modinfo_data = {
            "modid": "smithingplus",
            "name": "Smithing Plus",
            "version": "1.8.3",
            "authors": ["Tyron", "radfast"],
            "description": "Expanded smithing mechanics",
            "type": "code",  # Extra field should be ignored
            "dependencies": {"game": "1.21.0"},  # Extra field should be ignored
        }
        metadata = ModMetadata.model_validate(modinfo_data)

        assert metadata.modid == "smithingplus"
        assert metadata.name == "Smithing Plus"
        assert metadata.version == "1.8.3"
        assert metadata.authors == ["Tyron", "radfast"]
        assert metadata.description == "Expanded smithing mechanics"


class TestModState:
    """Tests for ModState model (state index entry)."""

    def test_create_with_required_fields(self) -> None:
        """ModState can be created with required fields and defaults."""
        now = datetime.now(UTC)
        state = ModState(
            filename="smithingplus_1.8.3.zip",
            slug="smithingplus",
            version="1.8.3",
            installed_at=now,
        )
        assert state.filename == "smithingplus_1.8.3.zip"
        assert state.slug == "smithingplus"
        assert state.version == "1.8.3"
        assert state.enabled is True  # Default
        assert state.installed_at == now

    def test_serialization_roundtrip(self) -> None:
        """ModState serializes to JSON and deserializes correctly."""
        now = datetime(2025, 12, 29, 10, 30, 0, tzinfo=UTC)
        original = ModState(
            filename="testmod_2.0.0.zip",
            slug="testmod",
            version="2.0.0",
            enabled=True,
            installed_at=now,
        )
        json_str = original.model_dump_json()
        restored = ModState.model_validate_json(json_str)

        assert restored.filename == original.filename
        assert restored.slug == original.slug
        assert restored.version == original.version
        assert restored.enabled == original.enabled
        assert restored.installed_at == original.installed_at

    def test_state_index_format(self) -> None:
        """ModState serializes to match expected state index format."""
        now = datetime(2025, 12, 29, 10, 30, 0, tzinfo=UTC)
        state = ModState(
            filename="smithingplus_1.8.3.zip",
            slug="smithingplus",
            version="1.8.3",
            enabled=True,
            installed_at=now,
            asset_id=15312,
        )
        # Use mode="json" to serialize datetime as ISO string
        data = state.model_dump(mode="json")

        assert data == {
            "filename": "smithingplus_1.8.3.zip",
            "slug": "smithingplus",
            "version": "1.8.3",
            "enabled": True,
            "installed_at": "2025-12-29T10:30:00Z",
            "asset_id": 15312,
            "source": "moddb",
            "source_url": None,
        }


class TestModInfo:
    """Tests for ModInfo model (combined local + remote information)."""

    def test_create_with_local_only(self) -> None:
        """ModInfo can be created with only local information."""
        now = datetime.now(UTC)
        info = ModInfo(
            filename="testmod_1.0.0.zip",
            slug="testmod",
            version="1.0.0",
            enabled=True,
            installed_at=now,
            name="Test Mod",
        )
        assert info.filename == "testmod_1.0.0.zip"
        assert info.slug == "testmod"
        assert info.version == "1.0.0"
        assert info.enabled is True
        assert info.name == "Test Mod"
        assert info.authors == []
        assert info.description is None

    def test_serialization_for_api_response(self) -> None:
        """ModInfo serializes correctly for API responses."""
        now = datetime(2025, 12, 29, 10, 30, 0, tzinfo=UTC)
        info = ModInfo(
            filename="testmod_1.0.0.zip",
            slug="testmod",
            version="1.0.0",
            enabled=True,
            installed_at=now,
            name="Test Mod",
            authors=["author1"],
            description="A test mod",
        )
        data = info.model_dump(mode="json")

        assert data["slug"] == "testmod"
        assert data["name"] == "Test Mod"
        assert data["version"] == "1.0.0"
        assert data["enabled"] is True
        assert data["authors"] == ["author1"]
        assert data["description"] == "A test mod"
        assert data["installed_at"] == "2025-12-29T10:30:00Z"


class TestCompatibilityInfo:
    """Tests for CompatibilityInfo model (compatibility status)."""

    def test_serialization_for_api_response(self) -> None:
        """CompatibilityInfo serializes correctly for API responses."""
        info = CompatibilityInfo(
            status="compatible",
            game_version="1.21.3",
            mod_version="1.8.3",
        )
        data = info.model_dump(mode="json")

        assert data == {
            "status": "compatible",
            "game_version": "1.21.3",
            "mod_version": "1.8.3",
            "message": None,
            "latest_supported_game_version": None,
        }


class TestModRelease:
    """Tests for ModRelease model (mod version/release data)."""

    def test_create_with_required_fields(self) -> None:
        """ModRelease can be created with required fields."""
        release = ModRelease(
            version="1.8.3",
            filename="smithingplus_1.8.3.zip",
            file_id=59176,
            downloads=49726,
            game_versions=["1.21.0", "1.21.1", "1.21.2", "1.21.3"],
            compatibility=ReleaseCompatibility(status="compatible"),
            created="2025-10-09 21:28:57",
        )
        assert release.version == "1.8.3"
        assert release.filename == "smithingplus_1.8.3.zip"
        assert release.file_id == 59176
        assert release.downloads == 49726
        assert release.game_versions == ["1.21.0", "1.21.1", "1.21.2", "1.21.3"]
        assert release.created == "2025-10-09 21:28:57"
        assert release.changelog is None

    def test_serialization_for_api_response(self) -> None:
        """ModRelease serializes correctly for API responses."""
        release = ModRelease(
            version="1.8.3",
            filename="smithingplus_1.8.3.zip",
            file_id=59176,
            downloads=49726,
            game_versions=["1.21.0", "1.21.1"],
            compatibility=ReleaseCompatibility(status="compatible"),
            created="2025-10-09 21:28:57",
            changelog="<p>Changelog</p>",
            modidstr="smithingplus",
        )
        data = release.model_dump(mode="json")

        assert data == {
            "version": "1.8.3",
            "filename": "smithingplus_1.8.3.zip",
            "file_id": 59176,
            "downloads": 49726,
            "game_versions": ["1.21.0", "1.21.1"],
            "created": "2025-10-09 21:28:57",
            "changelog": "<p>Changelog</p>",
            "modidstr": "smithingplus",
            "compatibility": {"status": "compatible", "message": None},
        }

    def test_release_without_a_file(self) -> None:
        """file_id is None for a release with no downloadable file (Story 17.1)."""
        release = ModRelease(
            version="0.2.20",
            filename="",
            file_id=None,
            downloads=0,
            game_versions=["1.19.3"],
            compatibility=ReleaseCompatibility(status="compatible"),
            created="2024-03-01 10:00:00",
        )

        assert release.file_id is None
        assert release.model_dump(mode="json")["file_id"] is None


class TestModLookupResponse:
    """Tests for ModLookupResponse model (lookup endpoint response)."""

    def test_create_with_required_fields(self) -> None:
        """ModLookupResponse can be created with all required fields."""
        compat = CompatibilityInfo(
            status="compatible",
            game_version="1.21.3",
            mod_version="1.8.3",
        )
        response = ModLookupResponse(
            slug="smithingplus",
            asset_id=15312,
            name="Smithing Plus",
            author="jayu",
            latest_version="1.8.3",
            install_mod_id="smithingplus",
            downloads=49726,
            side="Both",
            compatibility=compat,
        )
        assert response.slug == "smithingplus"
        assert response.asset_id == 15312
        assert response.name == "Smithing Plus"
        assert response.author == "jayu"
        assert response.description is None
        assert response.latest_version == "1.8.3"
        assert response.downloads == 49726
        assert response.side == "Both"
        assert response.compatibility.status == "compatible"

    def test_serialization_for_api_response(self) -> None:
        """ModLookupResponse serializes correctly for API responses."""
        compat = CompatibilityInfo(
            status="compatible",
            game_version="1.21.3",
            mod_version="1.8.3",
        )
        response = ModLookupResponse(
            slug="smithingplus",
            urlalias="smithingplus",
            asset_id=15312,
            name="Smithing Plus",
            author="jayu",
            description="Expanded smithing",
            latest_version="1.8.3",
            install_mod_id="smithingplus",
            downloads=49726,
            side="Both",
            compatibility=compat,
        )
        data = response.model_dump(mode="json")

        assert data == {
            "slug": "smithingplus",
            "urlalias": "smithingplus",
            "asset_id": 15312,
            "name": "Smithing Plus",
            "author": "jayu",
            "description": "Expanded smithing",
            "latest_version": "1.8.3",
            "install_mod_id": "smithingplus",
            "downloads": 49726,
            "follows": 0,
            "side": "Both",
            "compatibility": {
                "status": "compatible",
                "game_version": "1.21.3",
                "mod_version": "1.8.3",
                "message": None,
                "latest_supported_game_version": None,
            },
            "logo_url": None,
            "releases": [],
            "tags": [],
            "homepage_url": None,
            "source_url": None,
            "created": None,
            "last_released": None,
            "screenshots": [],
            "trailer_url": None,
        }

    def test_media_defaults(self) -> None:
        """Story 18.1: no screenshots and no trailer by default."""
        response = ModLookupResponse(
            slug="m",
            name="M",
            author="a",
            latest_version="1.0.0",
            install_mod_id="m",
            downloads=0,
            side="Both",
            compatibility=CompatibilityInfo(
                status="compatible", game_version="1.21.3", mod_version="1.0.0"
            ),
        )
        assert response.screenshots == []
        assert response.trailer_url is None

    def test_screenshot_round_trips(self) -> None:
        """Story 18.1: ModScreenshot dumps and validates back unchanged."""
        original = ModScreenshot(
            image_url="https://moddbcdn.vintagestory.at/a.jpg",
            thumbnail_url="https://moddbcdn.vintagestory.at/a_55_60.jpg",
            filename="Timeline 1.jpg",
        )
        data = original.model_dump(mode="json")
        assert data == {
            "image_url": "https://moddbcdn.vintagestory.at/a.jpg",
            "thumbnail_url": "https://moddbcdn.vintagestory.at/a_55_60.jpg",
            "filename": "Timeline 1.jpg",
        }
        assert ModScreenshot.model_validate(data) == original

    def test_latest_version_none_dumps_as_null(self) -> None:
        """Story 17.2: no release of the install mod ID has a file."""
        response = ModLookupResponse(
            slug="nofile",
            name="No File",
            author="someone",
            latest_version=None,
            install_mod_id="nofile",
            downloads=0,
            side="Both",
            compatibility=CompatibilityInfo(
                status="not_verified", game_version="1.22.7", mod_version="1.0.0"
            ),
        )

        data = response.model_dump(mode="json")

        assert data["latest_version"] is None
        assert data["install_mod_id"] == "nofile"
        assert ModLookupResponse.model_validate(data).latest_version is None

    def test_install_mod_id_is_required(self) -> None:
        with pytest.raises(ValidationError):
            ModLookupResponse.model_validate(
                {
                    "slug": "x",
                    "name": "X",
                    "author": "a",
                    "latest_version": "1.0.0",
                    "downloads": 0,
                    "side": "Both",
                    "compatibility": {
                        "status": "compatible",
                        "game_version": "1.22.7",
                        "mod_version": "1.0.0",
                    },
                }
            )

    def test_releases_and_metadata_in_the_api_response(self) -> None:
        """The response nests the releases, in order, beside the follows, tags and URLs."""
        compat = CompatibilityInfo(
            status="compatible",
            game_version="1.21.3",
            mod_version="1.8.3",
        )
        releases = [
            ModRelease(
                version="1.8.3",
                filename="smithingplus_1.8.3.zip",
                file_id=59176,
                downloads=49726,
                game_versions=["1.21.0", "1.21.1", "1.21.2", "1.21.3"],
                compatibility=ReleaseCompatibility(status="compatible"),
                created="2025-10-09 21:28:57",
            ),
            ModRelease(
                version="1.8.2",
                filename="smithingplus_1.8.2.zip",
                file_id=57894,
                downloads=31245,
                game_versions=["1.21.0", "1.21.1"],
                compatibility=ReleaseCompatibility(status="compatible"),
                created="2025-09-15 14:22:11",
            ),
        ]
        response = ModLookupResponse(
            slug="smithingplus",
            asset_id=15312,
            name="Smithing Plus",
            author="jayu",
            description="<p>HTML description</p>",
            latest_version="1.8.3",
            install_mod_id="smithingplus",
            downloads=204656,
            follows=2348,
            side="Both",
            compatibility=compat,
            logo_url="https://moddbcdn.vintagestory.at/logo.png",
            releases=releases,
            tags=["Crafting", "QoL", "Utility"],
            homepage_url="https://example.com",
            source_url="https://github.com/user/repo",
            created="2024-10-24 01:06:14",
            last_released="2025-10-09 21:28:57",
        )

        data = response.model_dump(mode="json")
        assert data["follows"] == 2348
        assert len(data["releases"]) == 2
        assert data["releases"][0]["version"] == "1.8.3"
        assert data["releases"][1]["version"] == "1.8.2"
        assert data["tags"] == ["Crafting", "QoL", "Utility"]
        assert data["homepage_url"] == "https://example.com"
        assert data["source_url"] == "https://github.com/user/repo"
        assert data["created"] == "2024-10-24 01:06:14"
        assert data["last_released"] == "2025-10-09 21:28:57"


class TestModBrowseItem:
    """Tests for ModBrowseItem model (mod in browse list)."""

    def test_create_with_required_fields(self) -> None:
        """ModBrowseItem can be created with required fields and defaults."""
        item = ModBrowseItem(
            slug="smithingplus",
            asset_id=15312,
            name="Smithing Plus",
            author="jayu",
            downloads=204656,
            follows=2348,
            trending_points=1853,
            side="both",
            mod_type="mod",
        )
        assert item.slug == "smithingplus"
        assert item.asset_id == 15312
        assert item.name == "Smithing Plus"
        assert item.author == "jayu"
        assert item.downloads == 204656
        assert item.follows == 2348
        assert item.trending_points == 1853
        assert item.side == "both"
        assert item.mod_type == "mod"
        assert item.summary is None
        assert item.logo_url is None
        assert item.tags == []
        assert item.last_released is None
        assert item.mod_ids == []

    def test_side_literal_values(self) -> None:
        """ModBrowseItem validates side literal values."""
        # Valid values
        for side in ["client", "server", "both"]:
            item = ModBrowseItem(
                slug="test",
                asset_id=12345,
                name="Test",
                author="Test",
                downloads=0,
                follows=0,
                trending_points=0,
                side=side,  # type: ignore[arg-type] - testing literal validation with loop variable
                mod_type="mod",
            )
            assert item.side == side

    def test_side_invalid_value_raises(self) -> None:
        """ModBrowseItem raises on invalid side value."""
        with pytest.raises(ValidationError):
            ModBrowseItem(
                slug="test",
                asset_id=12345,
                name="Test",
                author="Test",
                downloads=0,
                follows=0,
                trending_points=0,
                side="invalid",  # type: ignore[arg-type] - intentionally invalid for validation test
                mod_type="mod",
            )

    def test_mod_type_literal_values(self) -> None:
        """ModBrowseItem validates mod_type literal values."""
        # Valid values
        for mod_type in ["mod", "externaltool", "other"]:
            item = ModBrowseItem(
                slug="test",
                asset_id=12345,
                name="Test",
                author="Test",
                downloads=0,
                follows=0,
                trending_points=0,
                side="both",
                mod_type=mod_type,  # type: ignore[arg-type] - testing literal validation with loop variable
            )
            assert item.mod_type == mod_type

    def test_serialization_for_api_response(self) -> None:
        """ModBrowseItem serializes correctly for API responses."""
        item = ModBrowseItem(
            slug="smithingplus",
            urlalias="smithingplus",
            asset_id=15312,
            name="Smithing Plus",
            author="jayu",
            summary="Expanded smithing",
            downloads=204656,
            follows=2348,
            trending_points=1853,
            side="both",
            mod_type="mod",
            logo_url="https://moddbcdn.vintagestory.at/logo.png",
            tags=["Crafting", "QoL"],
            last_released="2025-10-09 21:28:57",
        )
        data = item.model_dump(mode="json")

        assert data == {
            "slug": "smithingplus",
            "mod_ids": [],
            "urlalias": "smithingplus",
            "asset_id": 15312,
            "name": "Smithing Plus",
            "author": "jayu",
            "summary": "Expanded smithing",
            "downloads": 204656,
            "follows": 2348,
            "trending_points": 1853,
            "side": "both",
            "mod_type": "mod",
            "logo_url": "https://moddbcdn.vintagestory.at/logo.png",
            "tags": ["Crafting", "QoL"],
            "last_released": "2025-10-09 21:28:57",
            "has_release_for_game_version": None,
        }

    def test_has_release_for_game_version_defaults_to_none(self) -> None:
        """The game version flag is None (not known) by default (Story 18.3)."""
        item = ModBrowseItem(
            slug="m",
            name="M",
            author="A",
            downloads=0,
            follows=0,
            trending_points=0,
            side="both",
            mod_type="mod",
        )
        assert item.has_release_for_game_version is None

    @pytest.mark.parametrize("flag", [True, False, None])
    def test_has_release_for_game_version_round_trip(self, flag: bool | None) -> None:
        """True, False and None survive model_dump(mode="json") and validation (Story 18.3)."""
        item = ModBrowseItem(
            slug="m",
            name="M",
            author="A",
            downloads=0,
            follows=0,
            trending_points=0,
            side="both",
            mod_type="mod",
            has_release_for_game_version=flag,
        )
        data = item.model_dump(mode="json")
        assert data["has_release_for_game_version"] is flag
        assert ModBrowseItem.model_validate(data).has_release_for_game_version is flag


class TestPaginationMeta:
    """Tests for PaginationMeta model (pagination metadata)."""

    def test_serialization_for_api_response(self) -> None:
        """PaginationMeta serializes correctly for API responses."""
        meta = PaginationMeta(
            page=1,
            page_size=20,
            total_items=550,
            total_pages=28,
            has_next=True,
            has_prev=False,
        )
        data = meta.model_dump(mode="json")

        assert data == {
            "page": 1,
            "page_size": 20,
            "total_items": 550,
            "total_pages": 28,
            "has_next": True,
            "has_prev": False,
        }


class TestModBrowseResponse:
    """Tests for ModBrowseResponse model (browse endpoint response)."""

    @pytest.mark.parametrize("game_version", ["1.22.7", None])
    def test_game_version_round_trip(self, game_version: str | None) -> None:
        """game_version defaults to None and survives model_dump(mode="json") (Story 18.3)."""
        pagination = PaginationMeta(
            page=1,
            page_size=20,
            total_items=0,
            total_pages=0,
            has_next=False,
            has_prev=False,
        )
        assert ModBrowseResponse(mods=[], pagination=pagination).game_version is None

        response = ModBrowseResponse(mods=[], pagination=pagination, game_version=game_version)
        data = response.model_dump(mode="json")
        assert data["game_version"] == game_version
        assert ModBrowseResponse.model_validate(data).game_version == game_version

    def test_serialization_for_api_response(self) -> None:
        """ModBrowseResponse serializes correctly for API responses."""
        mods = [
            ModBrowseItem(
                slug="smithingplus",
                asset_id=15312,
                name="Smithing Plus",
                author="jayu",
                summary="Expanded smithing",
                downloads=204656,
                follows=2348,
                trending_points=1853,
                side="both",
                mod_type="mod",
                logo_url="https://example.com/logo.png",
                tags=["Crafting"],
                last_released="2025-10-09 21:28:57",
            )
        ]
        pagination = PaginationMeta(
            page=1,
            page_size=20,
            total_items=550,
            total_pages=28,
            has_next=True,
            has_prev=False,
        )
        response = ModBrowseResponse(mods=mods, pagination=pagination)

        data = response.model_dump(mode="json")

        assert "mods" in data
        assert "pagination" in data
        assert len(data["mods"]) == 1
        assert data["mods"][0]["slug"] == "smithingplus"
        assert data["pagination"]["page"] == 1
        assert data["pagination"]["total_items"] == 550
