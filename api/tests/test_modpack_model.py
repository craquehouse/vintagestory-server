"""The RiftLauncher modpack model and its rules (Story 34.1 Task 1).

Epic 34 ADR-1 decision 1; AC 6. Each rule is RiftLauncher's at `0938cdb7`; the cases from
RiftLauncher's own tests are checked against its recorded answers in
`tests/fixtures/riftlauncher/cases/` (test_modpack_read.py). Here: each rule at its edge
(at the limit passes, one over fails) and the models' own checks.
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.modpack import (
    MAX_SETTING_TEXT_LENGTH,
    NEVER_LAUNCHED,
    ModpackManifest,
    ModpackMod,
    ModpackRuleError,
    ModpackServer,
    ModpackSetting,
    as_js_number,
    check_required_string,
    check_server_port,
    check_setting_key,
    check_sha256,
    find_case_collision,
    js_length,
    js_trim,
    normalize_server_host,
    normalize_server_name,
    read_last_launched,
    sha256_of_text,
    text_utf8_bytes,
)

EMOJI = "\U0001f600"  # two UTF-16 code units
DIGEST = sha256_of_text("{}")


def mod(**overrides: object) -> dict[str, object]:
    return {"modid": "a", "version": "1.0.0", **overrides}


def server(**overrides: object) -> dict[str, object]:
    return {"id": "s-1", "name": "Home", "host": "play.example.com", "port": 42420, **overrides}


class TestJavaScriptSemantics:
    def test_length_counts_utf16_code_units(self) -> None:
        assert js_length("abc") == 3
        assert js_length(EMOJI) == 2
        assert js_length("é") == 1
        assert js_length("\ud800") == 1

    def test_trim_is_javascripts(self) -> None:
        assert js_trim("﻿ Home　 ") == "Home"
        # Python's strip() would remove these; JavaScript's trim() does not.
        assert js_trim("\x1cHome\x85") == "\x1cHome\x85"

    def test_utf8_bytes_replace_a_lone_surrogate_and_join_a_pair(self) -> None:
        assert text_utf8_bytes("\ud800") == "�".encode()
        assert text_utf8_bytes("😀") == EMOJI.encode()
        assert (
            sha256_of_text("") == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        )

    @pytest.mark.parametrize(
        ("value", "expected"),
        [
            (42, 42),
            (42.0, 42),
            (-0.0, 0),
            (1.5, 1.5),
            (2**53, 2**53),
            (2**53 + 1, 2**53),
            (2.0**60, 2.0**60),
            (10**400, float("inf")),
            (-(10**400), float("-inf")),
        ],
    )
    def test_numbers_are_doubles(self, value: int | float, expected: int | float) -> None:
        result = as_js_number(value)
        assert result == expected
        assert type(result) is type(expected)


class TestRequiredStrings:
    @pytest.mark.parametrize("limit", [128, 256])
    def test_at_the_limit_passes_and_one_over_fails(self, limit: int) -> None:
        assert check_required_string("x" * limit, "field", limit) == "x" * limit
        with pytest.raises(ModpackRuleError) as raised:
            check_required_string("x" * (limit + 1), "field", limit)
        assert raised.value.reason == "too-long"

    def test_an_emoji_counts_two(self) -> None:
        check_required_string(EMOJI * 128, "field", 256)
        with pytest.raises(ModpackRuleError):
            check_required_string(EMOJI * 128 + "x", "field", 256)

    @pytest.mark.parametrize(
        ("value", "reason"),
        [("", "empty"), (7, "not-a-string"), (None, "not-a-string"), ("a\0b", "nul-character")],
    )
    def test_refusals(self, value: object, reason: str) -> None:
        with pytest.raises(ModpackRuleError) as raised:
            check_required_string(value, "field", 256)
        assert raised.value.reason == reason


class TestBookmarkRules:
    def test_name_is_trimmed_then_bounded(self) -> None:
        assert normalize_server_name("  Home \n") == "Home"
        assert normalize_server_name(" " + "n" * 64 + " ") == "n" * 64
        assert normalize_server_name(EMOJI * 32) == EMOJI * 32

    @pytest.mark.parametrize(
        ("name", "reason"),
        [
            ("", "empty-name"),
            ("   ", "empty-name"),
            ("n" * 65, "name-too-long"),
            (EMOJI * 32 + "x", "name-too-long"),
            ("Ho\nme", "control-character"),
            ("a\x9fb", "control-character"),
        ],
    )
    def test_name_refusals(self, name: str, reason: str) -> None:
        with pytest.raises(ModpackRuleError) as raised:
            normalize_server_name(name)
        assert raised.value.reason == reason

    @pytest.mark.parametrize(
        ("host", "stored"),
        [
            ("play.example.com", "play.example.com"),
            ("  nas  ", "nas"),
            ("[2001:db8::1]", "2001:db8::1"),
            ("::1", "::1"),
            ("a" * 253, "a" * 253),
            ("[play.example.com]", "play.example.com"),
        ],
    )
    def test_hosts_kept(self, host: str, stored: str) -> None:
        assert normalize_server_host(host) == stored

    @pytest.mark.parametrize(
        "host",
        [
            "",
            "a" * 254,
            "play.example.com:42420",
            "abcd:42420",
            "a..b",
            "-a.b",
            "a.b-",
            "é.example",
        ],
    )
    def test_hosts_refused(self, host: str) -> None:
        with pytest.raises(ModpackRuleError) as raised:
            normalize_server_host(host)
        assert raised.value.reason == "invalid-host"

    @pytest.mark.parametrize(("port", "stored"), [(1, 1), (65535, 65535), (42420.0, 42420)])
    def test_ports_kept(self, port: object, stored: int) -> None:
        result = check_server_port(port)
        assert result == stored
        assert type(result) is int

    @pytest.mark.parametrize("port", [0, 65536, -1, 42420.5, True, "42420", None, float("inf")])
    def test_ports_refused(self, port: object) -> None:
        with pytest.raises(ModpackRuleError) as raised:
            check_server_port(port)
        assert raised.value.reason == "invalid-port"

    @pytest.mark.parametrize(
        ("value", "read"),
        [(5, 5), (1.5, 1.5), ("yesterday", -1), (None, -1), (True, -1), (10**400, -1)],
    )
    def test_last_launched(self, value: object, read: int | float) -> None:
        assert read_last_launched(value) == read


class TestSettingKeys:
    def test_whole_key_limit_is_512(self) -> None:
        check_setting_key("a" * 255 + "/" + "b" * 249 + "/.json")  # 511
        check_setting_key("a" * 255 + "/" + "b" * 250 + "/.json")  # 512
        with pytest.raises(ModpackRuleError) as raised:
            check_setting_key("a" * 255 + "/" + "b" * 251 + "/.json")  # 513
        assert raised.value.reason == "bad-key"

    def test_segment_limit_is_255(self) -> None:
        check_setting_key("a" * 250 + ".json")
        with pytest.raises(ModpackRuleError):
            check_setting_key("a" * 251 + ".json")
        check_setting_key(EMOJI * 125 + ".json")
        with pytest.raises(ModpackRuleError):
            check_setting_key(EMOJI * 126 + ".json")

    @pytest.mark.parametrize(
        "key", ["RoomSize.json", "A/B/c.JSON", ".json", "conx/a.json", "aK.json", "com.json"]
    )
    def test_accepted(self, key: str) -> None:
        assert check_setting_key(key) == key

    @pytest.mark.parametrize(
        ("key", "reason"),
        [
            ("", "bad-key"),
            ("a.txt", "not-json"),
            ("a//b.json", "bad-segment"),
            ("../a.json", "bad-segment"),
            ("a\\b.json", "bad-segment"),
            ("a:b.json", "forbidden-character"),
            ("a\x7fb.json", "forbidden-character"),
            ("a‮b.json", "hidden-character"),
            ("a\U000e0100b.json", "hidden-character"),
            ("nul.json", "reserved-name"),
            ("COM¹.json", "reserved-name"),
            ("Client/aux/a.json", "reserved-name"),
            ("con.d/a.json", "reserved-name"),
            ("lpt0.json", "reserved-name"),
            ("trailing .json", "trailing-dot-or-space"),
            ("dir./a.json", "trailing-dot-or-space"),
        ],
    )
    def test_refused(self, key: str, reason: str) -> None:
        with pytest.raises(ModpackRuleError) as raised:
            check_setting_key(key)
        assert raised.value.reason == reason

    def test_case_collision_names_the_second_key(self) -> None:
        assert find_case_collision(["Config.json", "other.json", "config.json"]) == "config.json"
        assert find_case_collision(["a.json", "b.json"]) is None

    def test_digest_shape(self) -> None:
        assert check_sha256(DIGEST) == DIGEST
        for bad in (DIGEST.upper(), DIGEST[:-1], DIGEST + "0", "z" * 64, 7):
            with pytest.raises(ModpackRuleError):
                check_sha256(bad)


class TestModels:
    def test_mod_name_is_optional(self) -> None:
        assert ModpackMod(modid="a", version="1").name is None
        assert ModpackMod(modid="a", version="1", name="A" * 256).name == "A" * 256
        with pytest.raises(ValidationError):
            ModpackMod(modid="a", version="1", name="A" * 257)

    def test_models_are_strict(self) -> None:
        with pytest.raises(ValidationError):
            ModpackMod.model_validate(mod(modid=7))
        with pytest.raises(ValidationError):
            ModpackServer.model_validate(server(port=True))
        with pytest.raises(ValidationError):
            ModpackMod.model_validate(mod(side="Server"))

    def test_server_is_normalized_as_riftlauncher_stores_it(self) -> None:
        stored = ModpackServer.model_validate(server(name=" Home ", host=" [::1] "))
        assert (stored.name, stored.host, stored.last_launched) == ("Home", "::1", NEVER_LAUNCHED)

    def test_server_last_launched_must_be_finite(self) -> None:
        with pytest.raises(ValidationError):
            ModpackServer.model_validate(server(last_launched=float("nan")))

    def test_setting_text_bounds(self) -> None:
        assert ModpackSetting.for_text("").text == ""
        ModpackSetting(sha256=DIGEST, text="x" * MAX_SETTING_TEXT_LENGTH)
        with pytest.raises(ValidationError):
            ModpackSetting(sha256=DIGEST, text="x" * (MAX_SETTING_TEXT_LENGTH + 1))
        with pytest.raises(ValidationError):
            ModpackSetting(sha256=DIGEST, text="a\0b")

    def test_digest_matches(self) -> None:
        assert ModpackSetting.for_text("{}").digest_matches()
        assert not ModpackSetting(sha256=DIGEST, text="{ }").digest_matches()

    def manifest(self, **overrides: object) -> ModpackManifest:
        fields: dict[str, object] = {
            "name": "Pack",
            "game_version": "1.22.7",
            "mods": [],
            **overrides,
        }
        return ModpackManifest.model_validate(fields)

    def test_optional_fields_default_to_empty(self) -> None:
        manifest = self.manifest()
        assert (manifest.servers, manifest.settings, manifest.entry_count) == ([], {}, 0)

    def test_required_fields_are_bounded(self) -> None:
        self.manifest(name="n" * 256, game_version="v" * 128)
        with pytest.raises(ValidationError):
            self.manifest(name="n" * 257)
        with pytest.raises(ValidationError):
            self.manifest(game_version="v" * 129)

    def test_at_most_50_servers(self) -> None:
        servers = [server(id=f"s-{i}", host=f"h{i}.example.com") for i in range(51)]
        assert len(self.manifest(servers=servers[:50]).servers) == 50
        with pytest.raises(ValidationError, match="at most 50"):
            self.manifest(servers=servers)

    def test_server_ids_and_addresses_are_unique(self) -> None:
        with pytest.raises(ValidationError, match="used twice"):
            self.manifest(servers=[server(), server(host="other.example.com")])
        with pytest.raises(ValidationError, match="listed twice"):
            self.manifest(servers=[server(), server(id="s-2", host="PLAY.example.com")])
        self.manifest(servers=[server(), server(id="s-2", port=42421)])

    def test_settings_keys_are_checked_and_case_folded(self) -> None:
        entry = ModpackSetting.for_text("{}")
        self.manifest(settings={"a.json": entry, "A/b.json": entry})
        with pytest.raises(ValidationError, match=".json"):
            self.manifest(settings={"a.txt": entry})
        with pytest.raises(ValidationError, match="letter case"):
            self.manifest(settings={"A.json": entry, "a.json": entry})

    def test_entry_count(self) -> None:
        manifest = self.manifest(
            mods=[mod()], servers=[server()], settings={"a.json": ModpackSetting.for_text("")}
        )
        assert manifest.entry_count == 3

    def test_serialization_aliases_are_the_files_names(self) -> None:
        dumped = self.manifest(servers=[server()]).model_dump(by_alias=True)
        assert "gameVersion" in dumped
        assert "lastLaunched" in dumped["servers"][0]


def test_error_codes_exist() -> None:
    assert ErrorCode.MODPACK_INVALID == "MODPACK_INVALID"
    assert ErrorCode.MODPACK_TOO_LARGE == "MODPACK_TOO_LARGE"
    assert ErrorCode.MODPACK_SETTING_MISMATCH == "MODPACK_SETTING_MISMATCH"
