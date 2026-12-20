"""Whether a newer release of the installed server is out (Story 33.5, Epic 33 ADR-4 decision 3).

Read by `GET /server/status` from what the `server_versions_check` job cached:

- **Vanilla:** an update is the latest stable Vintage Story when it is newer than the
  installed version (the rule the web has applied since Story 21.5).
- **Stratum:** an update is a newer Stratum release on the installed channel, prereleases
  only for `unstable`, whatever its base game version. The installed channel is the cached
  release's (a prerelease is `unstable`); for a release no longer listed, `-indev.` in its
  version means `unstable`. Newer is by the list's order: base game version, then date
  (`stratum_releases.parse_releases`); a release no longer listed is compared by base game
  version, then by its Stratum numbers. A stable Vintage Story newer than the newest base
  on the channel is information (`newer_game_version`), never an update: Stratum has not
  caught up yet.
"""

import re
from dataclasses import dataclass

from vintagestory_api.models.server import ServerBuild
from vintagestory_api.models.versions import StratumVersionInfo
from vintagestory_api.services.install_recovery import InstalledBuild
from vintagestory_api.services.mod_compatibility import compare_game_versions
from vintagestory_api.services.stratum_releases import base_version_key

_STRATUM_PARTS = re.compile(
    r"^(?P<base>\d+\.\d+\.\d+)-stratum\.(?P<rev>\d+)(?:\.(?P<sub>\d+))?"
    r"(?:-indev\.(?P<indev>\d+))?$"
)

type _StratumKey = tuple[tuple[int, ...], int, int, int, int]


@dataclass(frozen=True)
class ServerUpdate:
    """What the status reports about newer releases."""

    update_version: str | None = None
    """The installed build's newer release an update would install, or None."""
    newer_game_version: str | None = None
    """With Stratum: a stable Vintage Story newer than Stratum's newest base, or None."""


def server_update(
    installed: InstalledBuild | None,
    game_version: str | None,
    latest_stable_game: str | None,
    stratum_versions: list[StratumVersionInfo],
) -> ServerUpdate:
    """The update and newer game version for the installed server.

    Args:
        installed: The installed build and its own version; None when nothing is installed.
        game_version: The installed base game version (`current_version`).
        latest_stable_game: The latest stable Vintage Story from the version cache.
        stratum_versions: Stratum's releases from the version cache, newest first.
    """
    if installed is None:
        return ServerUpdate()
    if installed.build == ServerBuild.STRATUM:
        return _stratum_update(installed.version, stratum_versions, latest_stable_game)
    return ServerUpdate(update_version=_vanilla_update(game_version, latest_stable_game))


def _vanilla_update(installed: str | None, latest_stable: str | None) -> str | None:
    if installed is None or latest_stable is None:
        return None
    newer = compare_game_versions(latest_stable, installed)
    return latest_stable if newer is not None and newer > 0 else None


def _stratum_update(
    installed: str | None,
    versions: list[StratumVersionInfo],
    latest_stable_game: str | None,
) -> ServerUpdate:
    if installed is None:
        return ServerUpdate()
    position = next((i for i, v in enumerate(versions) if v.version == installed), None)
    if position is not None:
        channel = versions[position].channel
    else:
        channel = "unstable" if "-indev." in installed else "stable"
    candidates = [
        (i, v) for i, v in enumerate(versions) if channel == "unstable" or v.channel == "stable"
    ]
    if not candidates:
        return ServerUpdate()
    newest_position, newest = candidates[0]

    if position is not None:
        is_newer = newest_position < position
    else:
        is_newer = _is_newer_than_unlisted(newest.version, installed)

    newer_game = None
    if latest_stable_game is not None:
        ahead = compare_game_versions(latest_stable_game, newest.base_version)
        if ahead is not None and ahead > 0:
            newer_game = latest_stable_game
    return ServerUpdate(
        update_version=newest.version if is_newer else None, newer_game_version=newer_game
    )


def _stratum_key(version: str) -> _StratumKey | None:
    """Base game version, rev, sub-rev, then a release above its indev builds."""
    match = _STRATUM_PARTS.match(version)
    if match is None:
        return None
    indev = match.group("indev")
    return (
        base_version_key(match.group("base")),
        int(match.group("rev")),
        int(match.group("sub") or 0),
        0 if indev is not None else 1,
        int(indev or 0),
    )


def _is_newer_than_unlisted(candidate: str, installed: str) -> bool:
    """Whether a listed release is newer than an installed one the list no longer holds."""
    candidate_key, installed_key = _stratum_key(candidate), _stratum_key(installed)
    if candidate_key is None or installed_key is None:
        return False
    return candidate_key > installed_key
