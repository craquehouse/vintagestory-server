"""The whitelist mode as a live choice setting (Story 27.3, FR374, Epic 27 ADR-6)."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock

import pytest

from vintagestory_api.config import Settings
from vintagestory_api.models.server import ServerState
from vintagestory_api.services.config_init import ENV_VAR_MAP, parse_env_value
from vintagestory_api.services.config_init_service import ConfigInitService
from vintagestory_api.services.console_replies import ConsoleReplyWatcher
from vintagestory_api.services.game_config import (
    LIVE_SETTINGS,
    GameConfigService,
    SettingEnvManagedError,
    SettingNeedsRunningServerError,
    SettingNoReplyError,
    SettingUpdateFailedError,
    SettingValueInvalidError,
)
from vintagestory_api.services.worlds import active_world

NOTE = "29.11.2026 18:50:54 [Server Notification] "
ENV_VAR = "VS_CFG_WHITELIST_MODE"


class Game:
    """A ServerService stand-in whose game echoes each command and answers (or not)."""

    def __init__(self, settings: Settings, *, running: bool, ready: bool, answers: bool) -> None:
        self.settings = settings
        self.answers = answers
        self.commands: list[str] = []
        self.replies = ConsoleReplyWatcher()
        self.service = MagicMock()
        self.service.settings = settings
        self.service.game_server_pid = 4242 if running else None
        self.service.game_ready = running and ready
        self.service.console_replies = self.replies
        self.service.send_command = self.send
        status = MagicMock()
        status.state = ServerState.RUNNING if running else ServerState.INSTALLED
        self.service.get_server_status.return_value = status

    async def send(self, command: str) -> bool:
        self.commands.append(command)
        loop = asyncio.get_running_loop()
        loop.call_soon(self.replies.observe, f"{NOTE}Handling Console Command {command}")
        if self.answers:
            word = command.rsplit(" ", 1)[1].capitalize()
            loop.call_soon(self.replies.observe, f"{NOTE}WhitelistMode set to {word}")
        return True

    def config_service(self) -> GameConfigService:
        return GameConfigService(settings=self.settings, server_service=self.service)


@pytest.fixture(autouse=True)
def no_env_var(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(ENV_VAR, raising=False)


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    settings = Settings(data_dir=tmp_path, api_key_admin="admin-key", debug=True)
    active_world(settings).data_dir.mkdir(parents=True)
    write_config(settings, {"ServerName": "Test", "WhitelistMode": 0})
    return settings


def write_config(settings: Settings, config: dict[str, Any]) -> None:
    (active_world(settings).data_dir / "serverconfig.json").write_text(json.dumps(config, indent=2))


def read_config(settings: Settings) -> dict[str, Any]:
    return json.loads((active_world(settings).data_dir / "serverconfig.json").read_text())


def whitelist_mode(service: GameConfigService) -> dict[str, Any]:
    listed = service.get_settings("admin").to_dict()["settings"]
    return next(s for s in listed if s["key"] == "WhitelistMode")


def stopped(settings: Settings) -> GameConfigService:
    return Game(settings, running=False, ready=False, answers=False).config_service()


class TestReading:
    @pytest.mark.parametrize(("stored", "word"), [(0, "default"), (1, "off"), (2, "on")])
    def test_the_stored_number_reads_as_its_word(
        self, settings: Settings, stored: int, word: str
    ) -> None:
        write_config(settings, {"WhitelistMode": stored})

        assert whitelist_mode(stopped(settings))["value"] == word

    @pytest.mark.parametrize("config", [{}, {"WhitelistMode": 7}, {"WhitelistMode": "on"}])
    def test_no_value_or_an_unknown_one_reads_as_none(
        self, settings: Settings, config: dict[str, Any]
    ) -> None:
        write_config(settings, config)

        setting = whitelist_mode(stopped(settings))

        assert setting["value"] is None
        assert setting["default"] == "default"

    def test_the_choices_say_what_they_mean(self, settings: Settings) -> None:
        setting = whitelist_mode(stopped(settings))

        assert setting["type"] == "choice"
        assert setting["live_update"] is True
        assert [c["value"] for c in setting["choices"]] == ["default", "off", "on"]
        meanings = {c["value"]: c["description"] for c in setting["choices"]}
        assert "only whitelisted players can join" in meanings["default"]
        assert meanings["on"] == "Only whitelisted players can join"
        assert meanings["off"].startswith("Anyone")


@pytest.mark.asyncio
class TestSetting:
    async def test_while_stopped_the_file_gets_the_number(self, settings: Settings) -> None:
        game = Game(settings, running=False, ready=False, answers=False)

        result = await game.config_service().update_setting("WhitelistMode", "ON")

        assert (result.method, result.value, result.pending_restart) == ("file_update", "on", False)
        assert read_config(settings)["WhitelistMode"] == 2
        assert game.commands == []

    async def test_while_running_the_game_confirms_it(self, settings: Settings) -> None:
        game = Game(settings, running=True, ready=True, answers=True)

        result = await game.config_service().update_setting("WhitelistMode", "off")

        assert game.commands == ["/serverconfig whitelistmode off"]
        assert (result.method, result.value) == ("console_command", "off")
        # The game writes the file itself; the manager does not
        assert read_config(settings)["WhitelistMode"] == 0

    async def test_no_confirmation_is_a_failure(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(
            "vintagestory_api.services.game_config.SETTING_REPLY_TIMEOUT_SECONDS", 0.05
        )
        game = Game(settings, running=True, ready=True, answers=False)

        with pytest.raises(SettingNoReplyError):
            await game.config_service().update_setting("WhitelistMode", "on")

    async def test_the_value_is_the_one_the_game_confirmed(self, settings: Settings) -> None:
        """Review L3: the result carries the game's word, not the one sent."""
        game = Game(settings, running=True, ready=True, answers=False)
        service = game.config_service()

        async def answers_on(command: str) -> bool:
            game.commands.append(command)
            loop = asyncio.get_running_loop()
            loop.call_soon(game.replies.observe, f"{NOTE}Handling Console Command {command}")
            loop.call_soon(game.replies.observe, f"{NOTE}WhitelistMode set to On")
            return True

        game.service.send_command = answers_on

        result = await service.update_setting("WhitelistMode", "off")

        assert result.value == "on"

    async def test_the_game_stopping_meanwhile_is_a_failure(self, settings: Settings) -> None:
        """Review L3: a reset while waiting answers like no reply (502)."""
        game = Game(settings, running=True, ready=True, answers=False)
        service = game.config_service()

        async def stops(command: str) -> bool:
            asyncio.get_running_loop().call_soon(game.replies.reset)
            return True

        game.service.send_command = stops

        with pytest.raises(SettingNoReplyError):
            await service.update_setting("WhitelistMode", "on")

    async def test_a_command_that_cannot_be_sent_is_a_failure(self, settings: Settings) -> None:
        """Review L3: the game ended between the ready check and the send (500)."""
        game = Game(settings, running=True, ready=True, answers=False)
        service = game.config_service()

        async def not_sent(command: str) -> bool:
            return False

        game.service.send_command = not_sent

        with pytest.raises(SettingUpdateFailedError):
            await service.update_setting("WhitelistMode", "on")

    async def test_a_game_still_starting_is_refused(self, settings: Settings) -> None:
        game = Game(settings, running=True, ready=False, answers=True)

        with pytest.raises(SettingNeedsRunningServerError):
            await game.config_service().update_setting("WhitelistMode", "on")
        assert game.commands == []

    @pytest.mark.parametrize("value", ["yes", 2, True, None, "", "on; /stop"])
    async def test_only_a_listed_word_is_accepted(self, settings: Settings, value: Any) -> None:
        game = Game(settings, running=True, ready=True, answers=True)

        with pytest.raises(SettingValueInvalidError, match="default, off, on"):
            await game.config_service().update_setting("WhitelistMode", value)
        assert game.commands == []

    async def test_the_env_var_manages_it(
        self, settings: Settings, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setenv(ENV_VAR, "on")
        service = stopped(settings)

        assert whitelist_mode(service)["env_managed"] is True
        with pytest.raises(SettingEnvManagedError):
            await service.update_setting("WhitelistMode", "off")


class TestEnvVar:
    def test_it_maps_to_the_setting(self) -> None:
        assert ENV_VAR_MAP[ENV_VAR] == ("WhitelistMode", "whitelist_mode")
        assert "WhitelistMode" in LIVE_SETTINGS

    @pytest.mark.parametrize(
        ("raw", "stored"),
        [("default", 0), ("off", 1), ("on", 2), ("ON", 2), (" off ", 1), ("0", 0), ("2", 2)],
    )
    def test_words_and_numbers(self, raw: str, stored: int) -> None:
        assert parse_env_value(raw, "whitelist_mode") == stored

    @pytest.mark.parametrize("raw", ["3", "yes", "", "true"])
    def test_anything_else_is_refused(self, raw: str) -> None:
        with pytest.raises(ValueError, match="default, off or on"):
            parse_env_value(raw, "whitelist_mode")


@pytest.mark.parametrize(("raw", "stored"), [("on", 2), ("off", 1), ("0", 0)])
def test_a_first_start_writes_the_number(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, raw: str, stored: int
) -> None:
    """The env var is applied when serverconfig.json is first created, as every VS_CFG_* is."""
    monkeypatch.setenv(ENV_VAR, raw)
    settings = Settings(data_dir=tmp_path, api_key_admin="admin-key")
    service = ConfigInitService(settings)
    assert service.needs_initialization()

    service.initialize_config()

    assert read_config(settings)["WhitelistMode"] == stored
