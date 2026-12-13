"""Player names (Story 27.2, FR379) and credentials kept out of uvicorn's logs."""

import asyncio
import logging

import pytest
import uvicorn
from fastapi import FastAPI, WebSocket
from websockets.asyncio.client import connect

from vintagestory_api.access_log import (
    ACCESS_LOGGER,
    ERROR_LOGGER,
    CredentialFilter,
    PlayerNameFilter,
    install_credential_filter,
    install_player_name_filter,
    redact_credentials,
    redact_player_path,
)


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("/api/v1alpha1/players/whitelist/craquehead", "/api/v1alpha1/players/whitelist/<name>"),
        ("/api/v1alpha1/players/bans/Some_One?x=1", "/api/v1alpha1/players/bans/<name>?x=1"),
        ("/api/v1alpha1/players/whitelist", "/api/v1alpha1/players/whitelist"),
        ("/api/v1alpha1/players", "/api/v1alpha1/players"),
        ("/api/v1alpha1/mods/carryon", "/api/v1alpha1/mods/carryon"),
    ],
)
def test_redact_player_path(path: str, expected: str) -> None:
    assert redact_player_path(path) == expected


def access_record(path: str) -> logging.LogRecord:
    return logging.LogRecord(
        ACCESS_LOGGER,
        logging.INFO,
        __file__,
        1,
        '%s - "%s %s HTTP/%s" %d',
        ("172.17.0.1:1", "DELETE", path, "1.1", 200),
        None,
    )


def test_the_filter_rewrites_the_access_line() -> None:
    record = access_record("/api/v1alpha1/players/whitelist/craquehead")

    assert PlayerNameFilter().filter(record) is True

    message = record.getMessage()
    assert "craquehead" not in message
    assert '"DELETE /api/v1alpha1/players/whitelist/<name> HTTP/1.1" 200' in message


def test_other_records_are_untouched() -> None:
    record = access_record("/api/v1alpha1/mods")
    other = logging.LogRecord("x", logging.INFO, __file__, 1, "plain %s", ("a",), None)

    assert PlayerNameFilter().filter(record) and PlayerNameFilter().filter(other)
    assert record.args == ("172.17.0.1:1", "DELETE", "/api/v1alpha1/mods", "1.1", 200)
    assert other.getMessage() == "plain a"


def test_installed_once() -> None:
    access = logging.getLogger(ACCESS_LOGGER)
    before = [f for f in access.filters if not isinstance(f, PlayerNameFilter)]
    try:
        install_player_name_filter()
        install_player_name_filter()
        assert sum(isinstance(f, PlayerNameFilter) for f in access.filters) == 1
    finally:
        access.filters = before


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("/ws?api_key=SECRET", "/ws?api_key=<redacted>"),
        ("/ws?token=SECRET&history_lines=5", "/ws?token=<redacted>&history_lines=5"),
        ("/ws?file=a.log&api_key=SECRET", "/ws?file=a.log&api_key=<redacted>"),
        ("/ws?api%5Fkey=SECRET", "/ws?api%5Fkey=<redacted>"),
        ("/ws?api_key=SEC=RET", "/ws?api_key=<redacted>"),
        ("/ws?history_lines=5", "/ws?history_lines=5"),
        ("/ws", "/ws"),
    ],
)
def test_redact_credentials(text: str, expected: str) -> None:
    assert redact_credentials(text) == expected


def test_credential_filter_installed_once_on_both_loggers() -> None:
    loggers = [logging.getLogger(name) for name in (ACCESS_LOGGER, ERROR_LOGGER)]
    before = [[f for f in x.filters if not isinstance(f, CredentialFilter)] for x in loggers]
    try:
        install_credential_filter()
        install_credential_filter()
        for logger in loggers:
            assert sum(isinstance(f, CredentialFilter) for f in logger.filters) == 1
    finally:
        for logger, filters in zip(loggers, before, strict=True):
            logger.filters = filters


async def test_uvicorn_logs_a_websocket_without_its_key(caplog: pytest.LogCaptureFixture) -> None:
    """A real uvicorn server, so a change in how it logs WebSocket URLs fails here."""
    app = FastAPI()

    async def endpoint(websocket: WebSocket) -> None:
        await websocket.accept()
        await websocket.close()

    app.add_api_websocket_route("/ws", endpoint)

    error_logger = logging.getLogger(ERROR_LOGGER)
    before = [f for f in error_logger.filters if not isinstance(f, CredentialFilter)]
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_config=None))
    caplog.set_level(logging.INFO, logger=ERROR_LOGGER)
    install_credential_filter()
    serving = asyncio.create_task(server.serve())
    try:
        async with asyncio.timeout(10):
            while not server.started:
                await asyncio.sleep(0.01)
            port = server.servers[0].sockets[0].getsockname()[1]
            async with connect(f"ws://127.0.0.1:{port}/ws?api_key=SECRET") as client:
                await client.wait_closed()
    finally:
        server.should_exit = True
        await serving
        error_logger.filters = before

    assert "WebSocket /ws?api_key=<redacted>" in caplog.text
    assert "SECRET" not in caplog.text
