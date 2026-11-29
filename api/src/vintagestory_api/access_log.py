"""Player names kept out of uvicorn's access log (Epic 27 ADR-4 decision 4, FR379).

Story 27.2: `DELETE /players/whitelist/{name}` (and 27.4's unban) carries a player's
name in the path, and uvicorn's access log writes every request line at INFO:

    INFO:     172.17.0.1:62054 - "DELETE /api/v1alpha1/players/whitelist/craquehead HTTP/1.1" 200

The filter replaces the path segment after `/players/<list>/` with `<name>`, so the log
still shows the route and the status without the name.
"""

from __future__ import annotations

import logging
import re

ACCESS_LOGGER = "uvicorn.access"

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
