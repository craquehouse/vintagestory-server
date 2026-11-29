"""Player names kept out of uvicorn's access log (Story 27.2, FR379)."""

import logging

import pytest

from vintagestory_api.access_log import (
    ACCESS_LOGGER,
    PlayerNameFilter,
    install_player_name_filter,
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
