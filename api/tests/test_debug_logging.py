"""Tests for debug logging infrastructure (Story 9.4).

Verifies that debug-level logs are only emitted when VS_DEBUG=true (AC: 1, 4).
The level that VS_LOG_LEVEL gives is tested in test_runtime_debug_toggle.py, and the request
ID in log lines (AC: 3) in test_config.py and test_request_context.py.
"""

import pytest
import structlog

from vintagestory_api.config import configure_logging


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
