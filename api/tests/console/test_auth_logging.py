"""A rejected WebSocket key leaves no trace of itself in the logs."""

import pytest
from fastapi.testclient import TestClient
from structlog.testing import capture_logs

REJECTED_KEY = "invalid-key-12345"


@pytest.mark.parametrize(
    ("path", "event"),
    [
        ("/api/v1alpha1/console/ws?", "websocket_auth_failed"),
        ("/api/v1alpha1/console/logs/ws?file=server-main.log&", "logs_websocket_auth_failed"),
    ],
)
@pytest.mark.parametrize(
    ("query", "reason"),
    [(f"api_key={REJECTED_KEY}", "invalid_key"), ("", "missing_key")],
)
def test_rejected_key_is_not_logged(
    ws_client: TestClient, path: str, event: str, query: str, reason: str
) -> None:
    """The log says why the key was rejected, without any part of the key."""
    with capture_logs() as logs, ws_client.websocket_connect(path + query) as websocket:
        assert websocket.receive()["code"] == 4001

    entries = [entry for entry in logs if entry["event"] == event]
    assert [entry["reason"] for entry in entries] == [reason]
    assert REJECTED_KEY[:4] not in str({k: v for k, v in entries[0].items() if k != "reason"})
