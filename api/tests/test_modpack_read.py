"""Reading RiftLauncher modpacks with RiftLauncher's tolerance (Story 34.1 Task 2).

Epic 34 ADR-1 decisions 2 to 4; AC 6 (and Story 34.2 AC 1 and 5, which use this reader).

`tests/fixtures/riftlauncher/` holds packs from RiftLauncher's own tests at `0938cdb7` and
packs generated for this story, each with RiftLauncher's own reading of it, recorded by
running its reader (see the folder's README). Each test here reads the same bytes and
checks the manager reads them the same way: accepted or refused, the same manifest, the
same server rows kept and the same settings refusal.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import pytest

from vintagestory_api.models.errors import ErrorCode
from vintagestory_api.models.modpack import (
    MAX_MODPACK_BYTES,
    MAX_REPORTED_SERVER_DROPS,
    ModpackManifest,
    as_js_number,
    check_setting_key,
)
from vintagestory_api.services import modpack_format
from vintagestory_api.services.modpack_format import (
    ModpackError,
    ModpackInvalidError,
    ModpackTooLargeError,
    parse_modpack,
    read_modpack,
)

FIXTURES = Path(__file__).parent / "fixtures" / "riftlauncher"
PACKS: list[dict[str, str]] = json.loads((FIXTURES / "packs.json").read_text())


def load_recorded(path: Path) -> Any:
    """A recorded answer, its numbers read as JavaScript doubles (it wrote them from one)."""
    return json.loads(path.read_text(), parse_int=lambda digits: as_js_number(int(digits)))


def riftlauncher_shape(manifest: ModpackManifest) -> dict[str, Any]:
    """The manifest as RiftLauncher's reader returns it: optional fields only when present."""
    shape: dict[str, Any] = {"name": manifest.name, "gameVersion": manifest.game_version}
    if manifest.servers:
        shape["servers"] = [
            {
                "id": s.id,
                "name": s.name,
                "host": s.host,
                "port": s.port,
                "lastLaunched": s.last_launched,
            }
            for s in manifest.servers
        ]
    if manifest.settings:
        shape["settings"] = {
            key: {"sha256": e.sha256, "text": e.text} for key, e in manifest.settings.items()
        }
    shape["mods"] = [
        {"modid": m.modid, "version": m.version, **({} if m.name is None else {"name": m.name})}
        for m in manifest.mods
    ]
    return shape


def minimal(**fields: object) -> dict[str, object]:
    return {
        "name": "My Modpack",
        "gameVersion": "1.20.0",
        "mods": [{"modid": "a", "version": "1.0.0"}],
        **fields,
    }


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


@pytest.mark.parametrize("pack", PACKS, ids=[pack["name"] for pack in PACKS])
def test_each_fixture_is_read_as_riftlauncher_reads_it(pack: dict[str, str]) -> None:
    raw = (FIXTURES / "packs" / f"{pack['name']}.json").read_bytes()
    expected = load_recorded(FIXTURES / "expected" / f"{pack['name']}.json")

    if not expected["accepted"]:
        with pytest.raises(ModpackError) as raised:
            read_modpack(raw)
        assert raised.value.code == pack["code"]
        return

    result = read_modpack(raw)
    assert riftlauncher_shape(result.manifest) == expected["manifest"]
    refused = result.report.settings_refused
    if "settingsRefused" in expected:
        assert refused is not None
        assert refused.reason == expected["settingsRefused"]["reason"]
        assert refused.key == expected["settingsRefused"].get("name")
    else:
        assert refused is None


def test_every_refused_fixture_names_its_code() -> None:
    for pack in PACKS:
        expected = json.loads((FIXTURES / "expected" / f"{pack['name']}.json").read_text())
        assert ("code" in pack) == (not expected["accepted"]), pack["name"]


SETTING_KEYS: list[dict[str, Any]] = json.loads(
    (FIXTURES / "cases" / "setting-keys.json").read_text()
)


@pytest.mark.parametrize(
    "case", SETTING_KEYS, ids=[ascii(case["key"])[:60] for case in SETTING_KEYS]
)
def test_each_settings_key_is_judged_as_riftlauncher_judges_it(case: dict[str, Any]) -> None:
    try:
        check_setting_key(case["key"])
        accepted = True
    except ValueError:
        accepted = False
    assert accepted is case["riftlauncherAccepts"]


SERVER_LISTS: list[dict[str, Any]] = load_recorded(FIXTURES / "cases" / "server-lists.json")


@pytest.mark.parametrize("case", SERVER_LISTS, ids=[f"list-{i}" for i in range(len(SERVER_LISTS))])
def test_each_server_list_keeps_what_riftlauncher_keeps(case: dict[str, Any]) -> None:
    result = parse_modpack(minimal(servers=case["servers"]))
    kept = riftlauncher_shape(result.manifest).get("servers", [])
    assert kept == case["riftlauncherKeeps"]
    report = result.report
    rows = case["servers"]
    assert len(kept) + report.dropped_server_count + report.servers_past_limit == len(rows)


class TestRefusals:
    def test_a_file_over_8_mib_is_too_large(self) -> None:
        # tests/ipc/modsHandlers.test.ts:645 "returns success: false when the picked file
        # exceeds the size cap": MAX_MODPACK_BYTES + 1 bytes of "x".
        with pytest.raises(ModpackTooLargeError) as raised:
            read_modpack(b"x" * (MAX_MODPACK_BYTES + 1))
        assert raised.value.code == ErrorCode.MODPACK_TOO_LARGE

    def test_a_file_of_exactly_8_mib_is_read(self) -> None:
        body = json.dumps(minimal(note="")).encode()
        padded = body[:-1] + b" " * (MAX_MODPACK_BYTES - len(body)) + b"}"
        assert len(padded) == MAX_MODPACK_BYTES
        assert read_modpack(padded).manifest.name == "My Modpack"

    def test_2000_mods_are_read_and_2001_are_too_large(self) -> None:
        mods = [{"modid": f"m{i}", "version": "1"} for i in range(2001)]
        assert len(parse_modpack(minimal(mods=mods[:2000])).manifest.mods) == 2000
        with pytest.raises(ModpackTooLargeError) as raised:
            parse_modpack(minimal(mods=mods))
        assert raised.value.field == "mods"

    @pytest.mark.parametrize(
        ("document", "field"),
        [
            (minimal(name=7), "name"),
            (minimal(name=""), "name"),
            (minimal(name="n" * 257), "name"),
            (minimal(gameVersion=None), "gameVersion"),
            (minimal(gameVersion="v" * 129), "gameVersion"),
            (minimal(mods=[{"modid": "a", "version": "1"}, "x"]), "mods[1]"),
            (minimal(mods=[{"version": "1"}]), "mods[0].modid"),
            (minimal(mods=[{"modid": "a", "version": ""}]), "mods[0].version"),
            (minimal(mods=[{"modid": "a", "version": "1", "name": None}]), "mods[0].name"),
            (minimal(mods={"a": "1"}), "mods"),
        ],
    )
    def test_a_bad_required_field_refuses_the_file_naming_it(
        self, document: object, field: str
    ) -> None:
        with pytest.raises(ModpackInvalidError) as raised:
            parse_modpack(document)
        assert raised.value.field == field
        assert field in raised.value.message
        assert raised.value.detail()["code"] == ErrorCode.MODPACK_INVALID

    def test_fields_are_checked_in_riftlaunchers_order(self) -> None:
        # name before gameVersion before the mods (modsHandlers.ts:81-93).
        with pytest.raises(ModpackInvalidError) as raised:
            parse_modpack({"name": 1, "gameVersion": 1, "mods": [1]})
        assert raised.value.field == "name"
        with pytest.raises(ModpackInvalidError) as raised:
            parse_modpack({"name": "N", "gameVersion": 1, "mods": [1]})
        assert raised.value.field == "gameVersion"

    @pytest.mark.parametrize("value", [[], "pack", 7, None])
    def test_a_document_that_is_not_an_object(self, value: object) -> None:
        with pytest.raises(ModpackInvalidError):
            parse_modpack(value)

    @pytest.mark.parametrize("raw", [b"", b"{", b'{"a": Infinity}', b"[1] x", "﻿{}".encode()])
    def test_bytes_that_are_not_json(self, raw: bytes) -> None:
        with pytest.raises(ModpackInvalidError, match="not valid JSON"):
            read_modpack(raw)

    def test_deep_nesting_is_read_or_refused_never_raised(self) -> None:
        # Whether Python's parser reaches its recursion limit at this depth depends on the
        # platform's C stack: macOS raises RecursionError, Linux parses it as JSON.parse does.
        # Either way the reader answers with a manifest (the unknown field is ignored) or a
        # refusal, never another exception.
        raw = (
            b'{"name":"N","gameVersion":"1","mods":[],"x":' + b"[" * 100_000 + b"]" * 100_000 + b"}"
        )
        try:
            result = read_modpack(raw)
        except ModpackInvalidError:
            return
        assert result.manifest.name == "N"

    def test_a_recursion_error_while_parsing_is_refused_not_raised(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        def too_deep(_text: str) -> object:
            raise RecursionError("maximum recursion depth exceeded")

        monkeypatch.setattr(modpack_format, "_load_json", too_deep)
        with pytest.raises(ModpackInvalidError, match="not valid JSON"):
            read_modpack(json.dumps(minimal()).encode())

    def test_a_huge_integer_is_a_double_not_a_refusal(self) -> None:
        raw = minimal(servers=[{"id": "a", "name": "A", "host": "a.b", "port": 1}])
        text = json.dumps(raw).replace(
            '"port": 1}', '"port": 1, "lastLaunched": ' + "9" * 5000 + "}"
        )
        result = read_modpack(text.encode())
        assert result.manifest.servers[0].last_launched == -1


class TestDrops:
    def test_bad_server_rows_are_dropped_one_by_one_and_reported(self) -> None:
        # tests/ipc/modsHandlers.test.ts:592 "drops a malformed server entry ..."
        good = {
            "id": "s-1",
            "name": "Stratum",
            "host": "play.example.com",
            "port": 42420,
            "lastLaunched": -1,
        }
        bad = {"id": "s-2", "name": "Broken", "host": "not a host", "port": 1}
        result = parse_modpack(minimal(servers=[bad, good, "a string"]))
        assert [s.id for s in result.manifest.servers] == ["s-1"]
        drops = [(d.index, d.id, d.reason) for d in result.report.dropped_servers]
        assert drops == [(0, "s-2", "invalid-host"), (2, None, "not-an-object")]
        assert result.report.dropped_server_count == 2
        assert result.report.dropped_anything

    @pytest.mark.parametrize(
        ("row", "reason"),
        [
            ([1, 2], "not-an-object"),
            ({"id": "", "name": "A", "host": "a.b", "port": 1}, "bad-id"),
            ({"id": "x" * 129, "name": "A", "host": "a.b", "port": 1}, "bad-id"),
            ({"id": "s", "name": 5, "host": "a.b", "port": 1}, "bad-field-type"),
            ({"id": "s", "name": "A", "host": "a.b", "port": "1"}, "bad-field-type"),
            ({"id": "s", "name": "A", "host": "a.b", "port": True}, "bad-field-type"),
            ({"id": "s", "name": " ", "host": "a.b", "port": 1}, "empty-name"),
            ({"id": "s", "name": "n" * 65, "host": "a.b", "port": 1}, "name-too-long"),
            ({"id": "s", "name": "a\x07", "host": "a.b", "port": 1}, "control-character"),
            ({"id": "s", "name": "A", "host": "a b", "port": 1}, "invalid-host"),
            ({"id": "s", "name": "A", "host": "a.b", "port": 0}, "invalid-port"),
        ],
    )
    def test_each_drop_reason(self, row: object, reason: str) -> None:
        result = parse_modpack(minimal(servers=[row]))
        assert result.manifest.servers == []
        assert [d.reason for d in result.report.dropped_servers] == [reason]

    def test_duplicates_are_dropped(self) -> None:
        row = {"id": "s", "name": "A", "host": "a.example.com", "port": 1}
        result = parse_modpack(
            minimal(
                servers=[
                    row,
                    {**row, "host": "b.example.com"},
                    {**row, "id": "t", "host": "A.EXAMPLE.COM"},
                ]
            )
        )
        assert [s.host for s in result.manifest.servers] == ["a.example.com"]
        assert [d.reason for d in result.report.dropped_servers] == ["duplicate-id", "duplicate"]

    def test_reading_stops_once_50_are_kept(self) -> None:
        # tests/ipc/modsHandlers.test.ts:621 "caps what one pack can contribute ..."
        rows = [
            {"id": f"s-{i}", "name": "S", "host": f"h{i}.example.com", "port": 1} for i in range(60)
        ]
        result = parse_modpack(minimal(servers=["junk", *rows]))
        assert len(result.manifest.servers) == 50
        assert result.report.servers_past_limit == 10
        assert result.report.dropped_server_count == 1

    def test_the_drop_list_is_bounded_and_the_count_is_not(self) -> None:
        result = parse_modpack(minimal(servers=["junk"] * 250))
        assert len(result.report.dropped_servers) == MAX_REPORTED_SERVER_DROPS
        assert result.report.dropped_server_count == 250

    def test_servers_that_are_not_a_list_are_ignored(self) -> None:
        # tests/ipc/modsHandlers.test.ts:602 "refuses nothing and carries no field ..."
        result = parse_modpack(minimal(servers="play.example.com"))
        assert result.manifest.servers == []
        assert result.report.servers_ignored
        assert parse_modpack(minimal(servers=None)).report.servers_ignored
        assert not parse_modpack(minimal()).report.dropped_anything

    def test_a_bad_settings_block_is_dropped_whole_and_the_mods_still_read(self) -> None:
        # tests/ipc/modsHandlers.test.ts:661 "imports the Mods of a pack whose mod configs ..."
        settings = {
            "good.json": {"text": "{}", "sha256": digest("{}")},
            "../clientsettings.json": {"text": "{}", "sha256": "0" * 64},
        }
        result = parse_modpack(minimal(settings=settings))
        assert result.manifest.settings == {}
        assert len(result.manifest.mods) == 1
        refused = result.report.settings_refused
        assert refused is not None
        assert (refused.reason, refused.key) == ("bad-key", "../clientsettings.json")

    @pytest.mark.parametrize(
        ("settings", "reason", "key"),
        [
            (None, "bad-value", None),
            ([], "bad-value", None),
            ({"a.json": "{}"}, "bad-value", "a.json"),
            ({"a.json": {"text": "{}", "sha256": "NOTHEX"}}, "bad-value", "a.json"),
            ({"a.json": {"text": 7, "sha256": "0" * 64}}, "bad-value", "a.json"),
            ({"a.json": {"sha256": "0" * 64}}, "bad-value", "a.json"),
            ({"notjson.txt": {"text": "{}", "sha256": "0" * 64}}, "bad-key", "notjson.txt"),
            (
                {
                    "Config.json": {"text": "", "sha256": "0" * 64},
                    "config.json": {"text": "", "sha256": "0" * 64},
                },
                "bad-key",
                "config.json",
            ),
        ],
    )
    def test_each_settings_refusal(self, settings: object, reason: str, key: str | None) -> None:
        refused = parse_modpack(minimal(settings=settings)).report.settings_refused
        assert refused is not None
        assert (refused.reason, refused.key) == (reason, key)

    def test_more_than_2000_settings_drop_the_block(self) -> None:
        # tests/ipc/modConfigs.test.ts:294 "refuses a block larger than the pack's own ceiling"
        settings = {f"file{i}.json": {"text": "{}", "sha256": digest("{}")} for i in range(2001)}
        refused = parse_modpack(minimal(settings=settings)).report.settings_refused
        assert refused is not None
        assert refused.reason == "too-many"
        settings.pop("file2000.json")
        assert len(parse_modpack(minimal(settings=settings)).manifest.settings) == 2000

    def test_a_digest_that_does_not_match_its_text_still_reads(self) -> None:
        settings = {"a.json": {"text": "{}", "sha256": digest("other")}}
        entry = parse_modpack(minimal(settings=settings)).manifest.settings["a.json"]
        assert not entry.digest_matches()

    def test_unknown_fields_are_ignored(self) -> None:
        document = minimal(author="x", mods=[{"modid": "a", "version": "1", "side": "Server"}])
        assert parse_modpack(document).manifest.mods[0].model_dump() == {
            "modid": "a",
            "version": "1",
            "name": None,
        }


def test_the_result_serializes_for_an_api_response() -> None:
    raw = (FIXTURES / "packs" / "mixed-servers.json").read_bytes()
    dumped = read_modpack(raw).model_dump(mode="json")
    assert dumped["manifest"]["game_version"] == "1.20.0"
    assert dumped["report"]["dropped_servers"][0]["reason"] == "invalid-host"
    json.dumps(dumped)
