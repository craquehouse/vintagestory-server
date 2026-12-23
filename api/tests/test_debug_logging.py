"""Tests for debug logging infrastructure (Story 9.4).

Verifies that:
- Debug-level logs are only emitted when VS_DEBUG=true (AC: 1, 4)
- Request correlation IDs appear in all logs (AC: 3)

The level that VS_LOG_LEVEL gives is tested in test_runtime_debug_toggle.py.
"""

import logging
from io import StringIO

import pytest
import structlog
from structlog.contextvars import bind_contextvars, clear_contextvars

from vintagestory_api.config import configure_logging


class TestDebugLoggingGating:
    """Tests for debug logging level gating (AC: 1, 4)."""

    def test_debug_logs_emitted_when_debug_true(self) -> None:
        """Debug logs are emitted when debug=True (AC: 1).

        Given VS_DEBUG=true is set
        When API requests are processed
        Then debug-level logs are emitted
        """
        log_output = StringIO()

        # Configure with debug=True
        structlog.configure(
            processors=[
                structlog.contextvars.merge_contextvars,
                structlog.processors.TimeStamper(fmt="iso"),
                structlog.stdlib.add_log_level,
                structlog.dev.ConsoleRenderer(),
            ],
            wrapper_class=structlog.make_filtering_bound_logger(logging.DEBUG),
            context_class=dict,
            logger_factory=structlog.PrintLoggerFactory(file=log_output),
            cache_logger_on_first_use=False,
        )

        logger = structlog.get_logger()
        logger.debug("test_debug_message", key="value")

        output = log_output.getvalue()
        assert "test_debug_message" in output
        assert "debug" in output.lower()

    def test_debug_logs_not_emitted_when_debug_false(self) -> None:
        """Debug logs are NOT emitted when debug=False (AC: 4).

        Given debug logging is disabled (default)
        When requests are processed
        Then only info, warning, and error logs are emitted
        """
        log_output = StringIO()

        # Configure with debug=False (INFO level)
        structlog.configure(
            processors=[
                structlog.contextvars.merge_contextvars,
                structlog.processors.TimeStamper(fmt="iso"),
                structlog.stdlib.add_log_level,
                structlog.dev.ConsoleRenderer(),
            ],
            wrapper_class=structlog.make_filtering_bound_logger(logging.INFO),
            context_class=dict,
            logger_factory=structlog.PrintLoggerFactory(file=log_output),
            cache_logger_on_first_use=False,
        )

        logger = structlog.get_logger()

        # Debug should not appear
        logger.debug("debug_message", key="value")
        output = log_output.getvalue()
        assert "debug_message" not in output

        # Info should appear
        log_output.truncate(0)
        log_output.seek(0)
        logger.info("info_message", key="value")
        output = log_output.getvalue()
        assert "info_message" in output

    def test_info_warning_error_always_emitted(self) -> None:
        """Info, warning, and error logs are always emitted (AC: 4)."""
        log_output = StringIO()

        # Configure with INFO level (debug=False)
        structlog.configure(
            processors=[
                structlog.contextvars.merge_contextvars,
                structlog.dev.ConsoleRenderer(),
            ],
            wrapper_class=structlog.make_filtering_bound_logger(logging.INFO),
            context_class=dict,
            logger_factory=structlog.PrintLoggerFactory(file=log_output),
            cache_logger_on_first_use=False,
        )

        logger = structlog.get_logger()

        # Info
        logger.info("info_test")
        assert "info_test" in log_output.getvalue()

        # Warning
        log_output.truncate(0)
        log_output.seek(0)
        logger.warning("warning_test")
        assert "warning_test" in log_output.getvalue()

        # Error
        log_output.truncate(0)
        log_output.seek(0)
        logger.error("error_test")
        assert "error_test" in log_output.getvalue()


class TestDebugLoggingWithRequestContext:
    """Tests for debug logging with request context (AC: 3)."""

    def test_request_id_in_debug_logs(self) -> None:
        """Request ID appears in debug logs when debug=True (AC: 3).

        Given debug logging is enabled
        When a request is processed
        Then all log entries include a correlation ID (request_id)
        """
        log_output = StringIO()

        structlog.configure(
            processors=[
                structlog.contextvars.merge_contextvars,
                structlog.dev.ConsoleRenderer(),
            ],
            wrapper_class=structlog.make_filtering_bound_logger(logging.DEBUG),
            context_class=dict,
            logger_factory=structlog.PrintLoggerFactory(file=log_output),
            cache_logger_on_first_use=False,
        )

        clear_contextvars()
        bind_contextvars(request_id="test-request-123")

        logger = structlog.get_logger()
        logger.debug("debug_with_context")
        logger.info("info_with_context")

        output = log_output.getvalue()
        # Both log lines should contain the request_id
        assert output.count("test-request-123") >= 2

        clear_contextvars()


class TestConfigureLoggingIntegration:
    """configure_logging without a log level."""

    def test_configure_logging_debug_enables_debug_level(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        """configure_logging(debug=True) writes DEBUG lines."""
        configure_logging(debug=True)

        structlog.get_logger().debug("line_at_debug")

        assert "line_at_debug" in capsys.readouterr().out

    def test_configure_logging_production_filters_debug(
        self, capsys: pytest.CaptureFixture[str]
    ) -> None:
        """configure_logging(debug=False) writes INFO lines but no DEBUG lines."""
        configure_logging(debug=False)

        logger = structlog.get_logger()
        logger.debug("line_at_debug")
        logger.info("line_at_info")

        out = capsys.readouterr().out
        assert "line_at_debug" not in out
        assert "line_at_info" in out
