"""Log file service for streaming VintageStory server logs."""

import asyncio
import io
from pathlib import Path

import structlog

logger = structlog.get_logger()


class LogFileNotFoundError(Exception):
    """Raised when a requested log file does not exist."""

    pass


class LogFileAccessError(Exception):
    """Raised when a log file cannot be accessed (permissions, etc.)."""

    pass


def validate_log_filename(filename: str) -> bool:
    """Validate that a log filename is safe and allowed.

    Prevents path traversal attacks and restricts to expected log file types.

    Args:
        filename: The filename to validate.

    Returns:
        True if the filename is valid, False otherwise.
    """
    # Reject empty or whitespace-only filenames
    if not filename or not filename.strip():
        return False

    # Reject path traversal attempts
    if "/" in filename or "\\" in filename or ".." in filename:
        return False

    # Must have a valid log extension
    path = Path(filename)
    if path.suffix not in (".log", ".txt"):
        return False

    # Reject hidden files
    if filename.startswith("."):
        return False

    return True


LOG_CHUNK_SIZE = 1024 * 1024
"""Most bytes of new log content read at once, to bound the memory used."""


def find_complete_end(file_path: Path) -> tuple[int, int]:
    """Find where the last complete line of a log file ends.

    What follows it can be half of a line that is still being written.

    Returns:
        The byte position after the last newline (0 when the file has none), and the file's
        size. The position is the size when the unfinished end is longer than a chunk.
    """
    with open(file_path, "rb") as f:
        size = f.seek(0, io.SEEK_END)
        start = max(0, size - LOG_CHUNK_SIZE)
        f.seek(start)
        newline = f.read(size - start).rfind(b"\n")
    if newline < 0 and start > 0:
        return size, size
    return start + newline + 1, size


def read_new_lines(file_path: Path, position: int, *, is_finished: bool) -> tuple[list[str], int]:
    """Read the lines written to a log file after a position, at most a chunk of them.

    Args:
        file_path: The log file.
        position: Byte position to read from.
        is_finished: The file has stopped growing, so an end without a newline is a line too.

    Returns:
        The complete lines, and the byte position after them. Half a line at the end is left
        for the next read, so that it arrives whole (unless it is longer than a chunk).
    """
    with open(file_path, "rb") as f:
        f.seek(position)
        content = f.read(LOG_CHUNK_SIZE)
    newline = content.rfind(b"\n")
    if newline >= 0:
        content = content[: newline + 1]
    elif not is_finished and len(content) < LOG_CHUNK_SIZE:
        content = b""
    return _split_lines(content), position + len(content)


def _split_lines(content: bytes) -> list[str]:
    """Decode log content and split it at line endings only.

    `str.splitlines` would also split at control characters such as a form feed.
    """
    with io.TextIOWrapper(io.BytesIO(content), encoding="utf-8", errors="replace") as text:
        return [line.rstrip("\n\r") for line in text]


async def tail_log_file(
    logs_dir: Path,
    filename: str,
    lines: int = 100,
    end_position: int | None = None,
) -> list[str]:
    """Read the last N lines from a log file.

    Args:
        logs_dir: Path to the logs directory.
        filename: Name of the log file (validated, no path traversal).
        lines: Number of lines to return from the end.
        end_position: Byte position to stop reading at, so that a caller can go on from there
            (None reads to the end of the file).

    Returns:
        List of lines from the end of the file.

    Raises:
        LogFileNotFoundError: If the file doesn't exist.
        LogFileAccessError: If the file can't be read.
    """
    if not validate_log_filename(filename):
        raise LogFileAccessError(f"Invalid log filename: {filename}")

    file_path = logs_dir / filename

    # Resolve the path and verify it's still within logs_dir (prevents symlink attacks)
    resolved_path: Path | None = None
    try:
        resolved_path = file_path.resolve()
        resolved_logs_dir = logs_dir.resolve()
        resolved_path.relative_to(resolved_logs_dir)
    except (ValueError, OSError) as e:
        logger.warning(
            "path_traversal_attempt",
            filename=filename,
            resolved_path=str(resolved_path) if resolved_path else "unknown",
            logs_dir=str(logs_dir),
        )
        raise LogFileAccessError(f"Path traversal attempt detected: {filename}") from e

    if not file_path.exists():
        raise LogFileNotFoundError(f"Log file not found: {filename}")

    if not file_path.is_file():
        raise LogFileAccessError(f"Not a file: {filename}")

    # Check file size before reading (limit to 100MB to prevent memory exhaustion)
    max_file_size = 100 * 1024 * 1024  # 100MB
    try:
        file_size = file_path.stat().st_size
        if file_size > max_file_size:
            logger.warning(
                "log_file_too_large",
                filename=filename,
                size_bytes=file_size,
                max_size_bytes=max_file_size,
            )
            size_mb = file_size // (1024 * 1024)
            max_mb = max_file_size // (1024 * 1024)
            raise LogFileAccessError(f"Log file too large ({size_mb}MB > {max_mb}MB limit)")
    except OSError as e:
        raise LogFileAccessError(f"Cannot stat file: {e}") from e

    try:
        # Read file in a thread pool to avoid blocking
        def read_tail() -> list[str]:
            with open(resolved_path, "rb") as f:
                content = f.read(-1 if end_position is None else end_position)
            return _split_lines(content)[-lines:]

        loop = asyncio.get_event_loop()
        return await loop.run_in_executor(None, read_tail)

    except PermissionError as e:
        raise LogFileAccessError(f"Permission denied: {filename}") from e
    except OSError as e:
        raise LogFileAccessError(f"Error reading file: {e}") from e
