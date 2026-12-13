"""Player names and credentials kept out of uvicorn's logs.

Player names (Epic 27 ADR-4 decision 4, FR379).

Story 27.2: `DELETE /players/whitelist/{name}` (and 27.4's unban) carries a player's
name in the path, and uvicorn's access log writes every request line at INFO:

    INFO:     172.17.0.1:62054 - "DELETE /api/v1alpha1/players/whitelist/craquehead HTTP/1.1" 200

The filter replaces the path segment after `/players/<list>/` with `<name>`, so the log
still shows the route and the status without the name.

Credentials. The console and log stream WebSockets take `?token=` or `?api_key=`, and
uvicorn writes their whole URL at INFO, to `uvicorn.error` and not to the access log:

    INFO:     172.17.0.1:62054 - "WebSocket /api/v1alpha1/console/ws?api_key=..." [accepted]

A second filter, on both loggers, replaces those values with `<redacted>`.
"""

from __future__ import annotations

import logging
import re
from urllib.parse import unquote_plus

ACCESS_LOGGER = "uvicorn.access"
ERROR_LOGGER = "uvicorn.error"

CREDENTIAL_PARAMETERS = frozenset({"api_key", "token"})

_QUERY_PARAMETER = re.compile(r"([?&])([^=&\s]+)=([^&\s]*)")
_PLAYER_PATH = re.compile(r"(/players/[^/?#\s]+/)[^/?#\s]+")


def redact_player_path(path: str) -> str:
    """The path with the segment after `/players/<list>/` replaced by `<name>`."""
    return _PLAYER_PATH.sub(r"\1<name>", path)


class PlayerNameFilter(logging.Filter):
    """Rewrites the path argument of uvicorn's access log records; drops nothing."""

    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args
        # uvicorn's format: '%s - "%s %s HTTP/%s" %d', with (client, method, path, ...)
        if isinstance(args, tuple) and len(args) >= 3 and isinstance(args[2], str):
            redacted = redact_player_path(args[2])
            if redacted != args[2]:
                record.args = (*args[:2], redacted, *args[3:])
        return True


def install_player_name_filter() -> None:
    """Add the filter to uvicorn's access logger, once."""
    access = logging.getLogger(ACCESS_LOGGER)
    if not any(isinstance(f, PlayerNameFilter) for f in access.filters):
        access.addFilter(PlayerNameFilter())


def _redact_parameter(match: re.Match[str]) -> str:
    separator, name, _ = match.groups()
    # The server decodes names, so `api%5Fkey` is `api_key` too
    if unquote_plus(name) in CREDENTIAL_PARAMETERS:
        return f"{separator}{name}=<redacted>"
    return match.group()


def redact_credentials(text: str) -> str:
    """The text with the values of credential query parameters replaced."""
    return _QUERY_PARAMETER.sub(_redact_parameter, text)


class CredentialFilter(logging.Filter):
    """Redacts credentials in the arguments of uvicorn's log records; drops nothing."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.args, tuple):
            record.args = tuple(
                redact_credentials(arg) if isinstance(arg, str) else arg for arg in record.args
            )
        return True


def install_credential_filter() -> None:
    """Add the filter to both of uvicorn's loggers, once each."""
    for name in (ACCESS_LOGGER, ERROR_LOGGER):
        logger = logging.getLogger(name)
        if not any(isinstance(f, CredentialFilter) for f in logger.filters):
            logger.addFilter(CredentialFilter())
