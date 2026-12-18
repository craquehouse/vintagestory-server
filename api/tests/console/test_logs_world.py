"""The game's logs are the active world's (Story 31.1, AC 4; Epic 31 ADR-2 decision 4)."""

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from vintagestory_api.config import Settings
from vintagestory_api.services.worlds import set_active_world_id

from .ws_helpers import receive_text_within


@pytest.fixture
def world_logs(test_settings: Settings) -> tuple[Path, Path]:
    """Logs in main and in the active world "test", with different files and text."""
    main_logs = test_settings.data_dir / "serverdata" / "Logs"
    test_logs = test_settings.data_dir / "worlds" / "test" / "Logs"
    for folder, world in ((main_logs, "main"), (test_logs, "test")):
        folder.mkdir(parents=True)
        (folder / "server-main.log").write_text(f"{world} line\n")
        (folder / f"server-{world}-only.log").write_text("x\n")
    set_active_world_id("test")
    return main_logs, test_logs


def test_the_listing_is_of_the_active_worlds_logs(
    client: TestClient, admin_headers: dict[str, str], world_logs: tuple[Path, Path]
) -> None:
    response = client.get("/api/v1alpha1/console/logs", headers=admin_headers)

    assert response.status_code == 200
    names = sorted(f["name"] for f in response.json()["data"]["files"])
    assert names == ["server-main.log", "server-test-only.log"]


def test_the_stream_is_of_the_active_worlds_log(
    ws_client: TestClient, test_settings: Settings, world_logs: tuple[Path, Path]
) -> None:
    with ws_client.websocket_connect(
        "/api/v1alpha1/console/logs/ws?file=server-main.log"
        f"&api_key={test_settings.api_key_admin}&history_lines=1"
    ) as websocket:
        assert receive_text_within(websocket) == "test line"
