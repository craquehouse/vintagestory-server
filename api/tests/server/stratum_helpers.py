"""A fake Stratum release for tests (Story 33.4): a zip built in the test holding a
`StratumServer` shell script, and GitHub's answers about it, served by respx.

The script does what Stratum's prepare does to its folder (Story 33.0): the game's required
files, `.stratum-base`, `.vanilla-cache/` and an empty `Data/`. Started without the prepare
flag it acts as a game server: it prints the lines the manager reads and answers commands.
"""

import hashlib
import io
import stat
import zipfile
from dataclasses import dataclass

import httpx
import respx

from vintagestory_api.services.stratum_releases import STRATUM_RELEASES_API

STRATUM_VERSION = "1.22.7-stratum.3"
BASE_VERSION = "1.22.7"
ASSET_URL = (
    "https://github.com/StratumServer/Stratum/releases/download/"
    f"v{STRATUM_VERSION}/stratum-{STRATUM_VERSION}-linux-x64.zip"
)

PREPARE_OK = """
mkdir -p .vanilla-cache Data Mods
echo cache > .vanilla-cache/vs_server_linux-x64_{base}.tar.gz
echo server > VintagestoryServer.dll
echo lib > VintagestoryLib.dll
printf '{base}' > .stratum-base
pwd > .prepared-in
echo "$@" > .prepared-with
echo "Stratum: prepare complete"
exit 0
"""

GAME = """
echo "$@" > .stratum-started-with
echo "20.12.2026 15:48:26 [Server Notification] [Stratum] runtime ready"
echo "20.12.2026 15:48:26 [Server Event] Dedicated Server now running on Port 42420 and all ips!"
echo "20.12.2026 15:48:27 [Server Event] Steve 172.17.0.1:50000 joins."
trap 'echo "[Server Event] Shutting down"; exit 0' TERM
while read -r line; do
  echo "20.12.2026 15:48:30 [Server Notification] Handling Console Command $line"
  if [ "$line" = "/stratum" ]; then
    echo "20.12.2026 15:48:30 [Server Notification] Stratum {version} (Vintage Story {base})"
  fi
  if [ "$line" = "/leave" ]; then
    echo "20.12.2026 15:48:31 [Server Event] Player Steve left."
  fi
done
"""


def launcher_script(prepare: str = PREPARE_OK, game: str = GAME) -> str:
    """A `StratumServer` that prepares with `--stratum-prepare-only`, else runs the game."""
    body = (
        "#!/bin/sh\n"
        "echo 'Stratum: starting'\n"
        'if [ "$1" = "--stratum-prepare-only" ]; then\n'
        f"{prepare}\n"
        "fi\n"
        f"{game}\n"
    )
    return body.replace("{base}", BASE_VERSION).replace("{version}", STRATUM_VERSION)


def build_zip(
    script: str | None = None, extra: dict[str, bytes] | None = None, *, link: str | None = None
) -> bytes:
    """Stratum's linux-x64 zip: LICENSE, NOTICE.md, README.md and the launcher."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name in ("LICENSE", "NOTICE.md", "README.md"):
            archive.writestr(name, f"{name}\n")
        if script is not None:
            info = zipfile.ZipInfo("StratumServer")
            info.external_attr = (stat.S_IFREG | 0o644) << 16
            archive.writestr(info, script)
        for name, content in (extra or {}).items():
            archive.writestr(name, content)
        if link is not None:
            info = zipfile.ZipInfo(link)
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
            archive.writestr(info, "/etc/passwd")
    return buffer.getvalue()


def sha256_digest(content: bytes) -> str:
    return "sha256:" + hashlib.sha256(content).hexdigest()


def github_release(
    version: str = STRATUM_VERSION,
    *,
    digest: str | None = None,
    prerelease: bool = False,
    asset_url: str = ASSET_URL,
) -> dict[str, object]:
    asset: dict[str, object] = {
        "name": f"stratum-{version}-linux-x64.zip",
        "browser_download_url": asset_url,
    }
    if digest is not None:
        asset["digest"] = digest
    return {
        "tag_name": f"v{version}",
        "draft": False,
        "prerelease": prerelease,
        "published_at": "2026-11-21T11:13:00Z",
        "assets": [asset],
    }


@dataclass
class FakeStratumRelease:
    """The routes of one fake release; `zip_route.called` says whether it was downloaded."""

    tag_route: respx.Route
    latest_route: respx.Route
    list_route: respx.Route
    zip_route: respx.Route


def serve_release(
    zip_bytes: bytes | None = None, *, digest: str | None | bool = True
) -> FakeStratumRelease:
    """Serve one release under its tag, as latest and in the list. Call inside respx.mock.

    `digest`: True for the zip's own sha256, None for none, or a digest string.
    """
    content = zip_bytes if zip_bytes is not None else build_zip(launcher_script())
    given = sha256_digest(content) if digest is True else (digest or None)
    release = github_release(digest=given)
    return FakeStratumRelease(
        tag_route=respx.get(f"{STRATUM_RELEASES_API}/tags/v{STRATUM_VERSION}").mock(
            return_value=httpx.Response(200, json=release)
        ),
        latest_route=respx.get(f"{STRATUM_RELEASES_API}/latest").mock(
            return_value=httpx.Response(200, json=release)
        ),
        list_route=respx.get(f"{STRATUM_RELEASES_API}?per_page=30").mock(
            return_value=httpx.Response(200, json=[release])
        ),
        zip_route=respx.get(ASSET_URL).mock(
            return_value=httpx.Response(
                200, content=content, headers={"content-length": str(len(content))}
            )
        ),
    )


def listed_release(
    version: str,
    published_at: str | None,
    *,
    prerelease: bool = False,
    draft: bool = False,
    linux: bool = True,
) -> dict[str, object]:
    """One release as GitHub lists it, for Story 33.5's version list; `linux=False` gives it
    only a win-x64 asset, as some old Stratum releases have."""
    platforms = ("linux-x64", "win-x64") if linux else ("win-x64",)
    return {
        "tag_name": f"v{version}",
        "draft": draft,
        "prerelease": prerelease,
        "published_at": published_at,
        "assets": [
            {
                "name": f"stratum-{version}-{platform}.zip",
                "browser_download_url": f"https://example.invalid/{version}-{platform}.zip",
                "digest": "sha256:00",
            }
            for platform in platforms
        ],
    }


GITHUB_LIST = [
    # As GitHub listed them on 2026-12-20 (a part), in GitHub's order
    listed_release("1.22.7-stratum.3", "2026-11-21T11:13:03Z"),
    listed_release("1.22.7-stratum.3-indev.1", "2026-11-04T09:19:33Z", prerelease=True),
    listed_release("1.22.7-stratum.2-indev.2", "2026-10-15T14:30:20Z", prerelease=True),
    listed_release("1.22.7-stratum.2", "2026-09-06T15:32:45Z"),
    listed_release("1.22.3-stratum.10", "2026-06-28T00:40:33Z"),
    listed_release("1.22.1-stratum.1", "2026-06-29T00:54:32Z", prerelease=True),
    listed_release("1.22.3-stratum.5", "2026-06-05T15:43:55Z", linux=False),
    listed_release("1.21.6-stratum.1", "2026-05-01T00:00:00Z"),
    listed_release("1.22.8-stratum.1-indev.1", None, prerelease=True, draft=True),
]
"""Stratum's releases as GitHub lists them, newest published first, plus an unsupported base
(1.21.6) and a draft, for Story 33.5."""
