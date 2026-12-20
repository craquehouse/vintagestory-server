"""The steps of a Stratum install in staging (Story 33.4, Epic 33 ADR-3 decisions 3 and 4).

The whole install is tested in `tests/server/test_install_stratum.py`; these are the edges
of each step.
"""

import hashlib
import io
import zipfile
from pathlib import Path

import pytest

from vintagestory_api.services.install_errors import StratumChecksumError, StratumInstallError
from vintagestory_api.services.stratum_install import (
    STRATUM_LAUNCHER,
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
