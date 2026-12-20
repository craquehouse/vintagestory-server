"""The steps of a Stratum install in staging (Story 33.4, Epic 33 ADR-3 decisions 3 and 4).

The whole install is tested in `tests/server/test_install_stratum.py`; these are the edges
of each step.
"""

import hashlib
import io
import struct
import zipfile
from pathlib import Path

import httpx
import pytest
import respx

from vintagestory_api.services import stratum_install
from vintagestory_api.services.install_errors import StratumChecksumError, StratumInstallError
from vintagestory_api.services.mod_releases import ReleaseAsset
from vintagestory_api.services.stratum_install import (
    ASSET_FILE_NAME,
    STRATUM_LAUNCHER,
    copy_bounded,
    download_asset,
    tidy,
    unpack,
    verify_digest,
)

SHA = hashlib.sha256(b"zip").hexdigest()


class TestVerifyDigest:
    @pytest.mark.parametrize("digest", [f"sha256:{SHA}", f"SHA256:{SHA.upper()}"])
    def test_a_match(self, digest: str) -> None:
        verify_digest(SHA, digest)

    @pytest.mark.parametrize("digest", [None, "", "sha256:", "sha512:" + SHA, "sha256:00"])
    def test_anything_else(self, digest: str | None) -> None:
        with pytest.raises(StratumChecksumError):
            verify_digest(SHA, digest or None)


def write_zip(path: Path, members: dict[str, bytes]) -> Path:
    with zipfile.ZipFile(path, "w") as archive:
        for name, content in members.items():
            archive.writestr(name, content)
    return path


class TestUnpack:
    def test_folders_and_files(self, tmp_path: Path) -> None:
        archive = write_zip(
            tmp_path / "a.zip",
            {"docs/": b"", "docs/README.md": b"r", STRATUM_LAUNCHER: b"#!/bin/sh\n"},
        )

        unpack(archive, tmp_path / "server")

        assert (tmp_path / "server" / "docs" / "README.md").read_bytes() == b"r"
        assert (tmp_path / "server" / STRATUM_LAUNCHER).stat().st_mode & 0o100
        assert not archive.exists()

    def test_a_zip_too_large_unpacked(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr("vintagestory_api.services.stratum_install.MAX_UNPACKED_BYTES", 10)
        archive = write_zip(tmp_path / "a.zip", {STRATUM_LAUNCHER: b"x" * 11})

        with pytest.raises(StratumInstallError, match="damaged"):
            unpack(archive, tmp_path / "server")

        assert not (tmp_path / "server" / STRATUM_LAUNCHER).exists()

    def test_a_truncated_zip(self, tmp_path: Path) -> None:
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w") as archive:
            archive.writestr(STRATUM_LAUNCHER, b"x" * 1000)
        (tmp_path / "a.zip").write_bytes(buffer.getvalue()[:-30])

        with pytest.raises(StratumInstallError, match="damaged"):
            unpack(tmp_path / "a.zip", tmp_path / "server")

    def test_a_backslash_name_cannot_escape(self, tmp_path: Path) -> None:
        archive = write_zip(tmp_path / "a.zip", {"..\\escape": b"x", STRATUM_LAUNCHER: b""})

        with pytest.raises(StratumInstallError):
            unpack(archive, tmp_path / "server")

        assert not (tmp_path / "escape").exists()

    def test_a_zip_that_declares_less_than_it_holds(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Its headers pass the declared-size check; what it unpacks does not get past it."""
        monkeypatch.setattr("vintagestory_api.services.stratum_install.MAX_UNPACKED_BYTES", 100)
        data = deflated_zip(b"x" * 5000)
        _patch_member(data, local_offset=22, central_offset=24, value=50)
        (tmp_path / "a.zip").write_bytes(data)

        with pytest.raises(StratumInstallError, match="damaged"):
            unpack(tmp_path / "a.zip", tmp_path / "server")

        launcher = tmp_path / "server" / STRATUM_LAUNCHER
        assert not launcher.exists() or launcher.stat().st_size <= 100

    def test_the_bytes_written_are_counted_across_members(
        self, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Each member is within the limit, together they are not: refused, no further
        member written."""
        archive = write_zip(
            tmp_path / "a.zip", {"one": b"1" * 60, "two": b"2" * 60, STRATUM_LAUNCHER: b"x"}
        )
        # The limit drops once the declared sizes are checked, so only the count of the bytes
        # written can stop it
        real_target = stratum_install._member_target

        def lower_the_limit(member: zipfile.ZipInfo, root: Path) -> Path | None:
            monkeypatch.setattr(stratum_install, "MAX_UNPACKED_BYTES", 100)
            return real_target(member, root)

        monkeypatch.setattr(stratum_install, "_member_target", lower_the_limit)

        with pytest.raises(StratumInstallError, match="damaged"):
            unpack(archive, tmp_path / "server")

        assert (tmp_path / "server" / "one").stat().st_size == 60
        assert (tmp_path / "server" / "two").stat().st_size <= 40
        assert not (tmp_path / "server" / STRATUM_LAUNCHER).exists()

    def test_an_encrypted_member(self, tmp_path: Path) -> None:
        data = deflated_zip(b"#!/bin/sh\n")
        _set_flag(data, 0x1)
        (tmp_path / "a.zip").write_bytes(data)

        with pytest.raises(StratumInstallError, match="damaged"):
            unpack(tmp_path / "a.zip", tmp_path / "server")

    def test_a_damaged_compressed_stream(self, tmp_path: Path) -> None:
        data = deflated_zip(b"x" * 2000)
        (start,) = struct.unpack_from("<H", data, 26)
        (extra,) = struct.unpack_from("<H", data, 28)
        data[30 + start + extra] = 0xFF  # an invalid deflate block type
        (tmp_path / "a.zip").write_bytes(data)

        with pytest.raises(StratumInstallError, match="damaged"):
            unpack(tmp_path / "a.zip", tmp_path / "server")


class TestCopyBounded:
    def test_stops_at_the_limit(self) -> None:
        out = io.BytesIO()

        copied = copy_bounded(io.BytesIO(b"x" * (3 * 1024 * 1024)), out, 1000)

        assert copied > 1000
        assert len(out.getvalue()) <= 1000

    def test_copies_what_fits(self) -> None:
        out = io.BytesIO()

        assert copy_bounded(io.BytesIO(b"abc"), out, 3) == 3
        assert out.getvalue() == b"abc"


def deflated_zip(launcher: bytes) -> bytearray:
    """A zip holding only the launcher, compressed; as bytes to change."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(STRATUM_LAUNCHER, launcher)
    return bytearray(buffer.getvalue())


def _patch_member(data: bytearray, *, local_offset: int, central_offset: int, value: int) -> None:
    """Write a 4-byte field of the one member in its local and its central header."""
    struct.pack_into("<I", data, data.index(b"PK\x03\x04") + local_offset, value)
    struct.pack_into("<I", data, data.index(b"PK\x01\x02") + central_offset, value)


def _set_flag(data: bytearray, flag: int) -> None:
    """Set a general purpose flag of the one member in both of its headers."""
    for signature, offset in ((b"PK\x03\x04", 6), (b"PK\x01\x02", 8)):
        at = data.index(signature) + offset
        (flags,) = struct.unpack_from("<H", data, at)
        struct.pack_into("<H", data, at, flags | flag)


ASSET = ReleaseAsset(
    name="stratum-1.22.7-stratum.3-linux-x64.zip",
    download_url="https://github.com/StratumServer/Stratum/releases/download/x/stratum.zip",
)


class TestDownloadAsset:
    @pytest.mark.parametrize(
        "length", ["abc", "-5", "", "1.5"], ids=["text", "negative", "empty", "decimal"]
    )
    @respx.mock
    async def test_a_malformed_length_leaves_the_progress_unknown(
        self, tmp_path: Path, length: str
    ) -> None:
        respx.get(ASSET.download_url).mock(
            return_value=httpx.Response(200, content=b"zip", headers={"content-length": length})
        )
        progress: list[int] = []

        async with httpx.AsyncClient() as client:
            path, sha256 = await download_asset(
                client, ASSET, tmp_path, httpx.Timeout(5.0), progress.append
            )

        assert path == tmp_path / ASSET_FILE_NAME
        assert path.read_bytes() == b"zip"
        assert sha256 == SHA
        assert progress == []

    @respx.mock
    async def test_a_length_reports_progress(self, tmp_path: Path) -> None:
        respx.get(ASSET.download_url).mock(
            return_value=httpx.Response(200, content=b"zip", headers={"content-length": "3"})
        )
        progress: list[int] = []

        async with httpx.AsyncClient() as client:
            await download_asset(client, ASSET, tmp_path, httpx.Timeout(5.0), progress.append)

        assert progress == [100]


class TestTidy:
    def test_the_cache_and_an_empty_data_folder_go(self, tmp_path: Path) -> None:
        (tmp_path / ".vanilla-cache" / "deep").mkdir(parents=True)
        (tmp_path / ".vanilla-cache" / "deep" / "a.tar.gz").write_bytes(b"x")
        (tmp_path / "Data").mkdir()

        tidy(tmp_path)

        assert not (tmp_path / ".vanilla-cache").exists()
        assert not (tmp_path / "Data").exists()

    def test_a_link_in_place_of_the_cache_is_removed_not_followed(self, tmp_path: Path) -> None:
        elsewhere = tmp_path / "elsewhere"
        elsewhere.mkdir()
        (elsewhere / "keep").write_text("k")
        server = tmp_path / "server"
        server.mkdir()
        (server / ".vanilla-cache").symlink_to(elsewhere)

        tidy(server)

        assert not (server / ".vanilla-cache").exists()
        assert (elsewhere / "keep").read_text() == "k"

    def test_nothing_to_tidy(self, tmp_path: Path) -> None:
        tidy(tmp_path)
