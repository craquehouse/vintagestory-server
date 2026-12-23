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
            # Read all lines and return last N
            with io.TextIOWrapper(io.BytesIO(content), encoding="utf-8", errors="replace") as text:
                all_lines = text.readlines()
                return [line.rstrip("\n\r") for line in all_lines[-lines:]]

        loop = asyncio.get_event_loop()
        return await loop.run_in_executor(None, read_tail)

    except PermissionError as e:
        raise LogFileAccessError(f"Permission denied: {filename}") from e
    except OSError as e:
        raise LogFileAccessError(f"Error reading file: {e}") from e
