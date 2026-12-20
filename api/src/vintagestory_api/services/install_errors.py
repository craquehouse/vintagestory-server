"""Why a game server installation failed, in words a user can act on.

The texts never hold a path, and are never empty: `str()` of an httpx timeout is, and that
of an OSError names the file. The log has the details.
"""

import errno
import gzip
import tarfile
import zlib

import httpx


class DownloadServerError(Exception):
    """The VintageStory servers gave no usable answer about a version (VSS-rx8q).

    The message is readable and safe to show.
    """


class ServerNotPutBackError(Exception):
    """An install failed, and the server it was replacing could not be put back."""


class InstallRecordsMismatchError(Exception):
    """An install failed, and the version on record may not match the server's files.

    The files are back as they were but the version could not be put back on record, or
    there was no previous server and the new one could not be moved out again. The staging
    directory is kept, so the recovery at the next start records the live server's version
    and build from its markers.
    """


_DISK_FULL = (errno.ENOSPC, errno.EDQUOT)
_NOT_WRITABLE = (errno.EACCES, errno.EPERM, errno.EROFS)


def install_failure_reason(error: Exception) -> str:
    """The reason to show for an exception that ended an installation."""
    match error:
        case DownloadServerError() | StratumInstallError():
            return str(error)
        case ServerNotPutBackError():
            return (
                "The new version could not be put in place, and the previous server could not "
                "be put back. Its files are kept: restart the manager to recover it."
            )
        case InstallRecordsMismatchError():
            return (
                "The new version could not be put in place, and the version on record could "
                "not be corrected. Restart the manager to correct it."
            )
        case httpx.ConnectTimeout() | httpx.ConnectError():
            return (
                "The download server could not be reached. Check the network connection and "
                "try again."
            )
        case httpx.TimeoutException():
            return (
                "The download server stopped sending data. Check the network connection and "
                "try again."
            )
        case httpx.HTTPStatusError():
            return f"The download server answered with HTTP {error.response.status_code}."
        case httpx.HTTPError():
            return "The connection to the download server was lost. Try again."
        # Before OSError, which gzip's error for a damaged file is too
        case tarfile.TarError() | gzip.BadGzipFile() | EOFError() | zlib.error():
            return "The downloaded server archive is damaged. Try again."
        case OSError():
            return _file_error_reason(error)
        case _:
            return f"An unexpected error occurred ({type(error).__name__}). See the manager's log."


def _file_error_reason(error: OSError) -> str:
    if error.errno in _DISK_FULL:
        return "There is not enough free disk space to install the server."
    if error.errno in _NOT_WRITABLE:
        return "The manager is not allowed to write to its data directory."
    # strerror is the system's text alone, without the file name str() adds
    detail = error.strerror or type(error).__name__
    return f"The server files could not be written ({detail})."


class StratumInstallError(Exception):
    """A Stratum install step failed (Story 33.4, Epic 33 ADR-3 decisions 3 and 4).

    The message is readable and safe to show; the install answers `INSTALLATION_FAILED`.
    """


class StratumChecksumError(StratumInstallError):
    """The Stratum download has no sha256 digest, or does not match it: `CHECKSUM_MISMATCH`."""
