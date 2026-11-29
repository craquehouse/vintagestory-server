"""The config listings carry modification times and a case-insensitive order (Story 29.1)."""

import os
from datetime import UTC, datetime
from pathlib import Path
from unittest.mock import MagicMock

import pytest

from vintagestory_api.services.config_files import ConfigFilesService

T1 = datetime(2026, 11, 1, 12, 0, tzinfo=UTC).timestamp()
T2 = datetime(2026, 11, 20, 8, 30, tzinfo=UTC).timestamp()


@pytest.fixture
def serverdata(tmp_path: Path) -> Path:
    path = tmp_path / "serverdata"
    path.mkdir()
    return path


@pytest.fixture
def service(serverdata: Path) -> ConfigFilesService:
    settings = MagicMock()
    settings.serverdata_dir = serverdata
    return ConfigFilesService(settings=settings)


def touch(path: Path, when: float, text: str = "{}") -> None:
    path.write_text(text)
    os.utime(path, (when, when))


class TestTimes:
    def test_each_file_has_its_time(self, service: ConfigFilesService, serverdata: Path) -> None:
        touch(serverdata / "serverconfig.json", T1)
        touch(serverdata / "Other.json", T2)

        files = service.list_files(role="admin")

        assert service.modified_times(files, role="admin") == {
            "Other.json": "2026-11-20T08:30:00+00:00",
            "serverconfig.json": "2026-11-01T12:00:00+00:00",
        }

    def test_directories_and_subdirectories(
        self, service: ConfigFilesService, serverdata: Path
    ) -> None:
        (serverdata / "ModConfig" / "Inner").mkdir(parents=True)
        os.utime(serverdata / "ModConfig" / "Inner", (T2, T2))
        touch(serverdata / "ModConfig" / "a.json", T1)

        inner = service.list_directories("ModConfig", role="admin")
        files = service.list_files("ModConfig", role="admin")

        assert service.modified_times(inner, "ModConfig", role="admin") == {
            "Inner": "2026-11-20T08:30:00+00:00"
        }
        assert service.modified_times(files, "ModConfig", role="admin") == {
            "a.json": "2026-11-01T12:00:00+00:00"
        }

    def test_an_entry_without_a_time_is_left_out_of_the_times_only(
        self, service: ConfigFilesService, serverdata: Path
    ) -> None:
        touch(serverdata / "a.json", T1)

        assert service.modified_times(["a.json", "gone.json"], role="admin") == {
            "a.json": "2026-11-01T12:00:00+00:00"
        }

    def test_no_server_data_is_no_times(self, tmp_path: Path) -> None:
        settings = MagicMock()
        settings.serverdata_dir = tmp_path / "missing"

        assert ConfigFilesService(settings=settings).modified_times(["a.json"]) == {}


class TestOrder:
    def test_names_in_any_letter_case_sort_together(
        self, service: ConfigFilesService, serverdata: Path
    ) -> None:
        for name in ("zeta.json", "Alpha.json", "beta.json", "ALPHA2.json"):
            touch(serverdata / name, T1)
        for name in ("mods", "Logs", "Cache"):
            (serverdata / name).mkdir()

        assert service.list_files(role="admin") == [
            "Alpha.json",
            "ALPHA2.json",
            "beta.json",
            "zeta.json",
        ]
        assert service.list_directories(role="admin") == ["Cache", "Logs", "mods"]
