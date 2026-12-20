"""Writing RiftLauncher modpacks (Story 34.1 Task 3).

Epic 34 ADR-1 decisions 1, 3 and 4; AC 5 and 6. The writer must produce what RiftLauncher
v1.7.0-beta.16 writes: `tests/fixtures/riftlauncher/export/` holds two packs made by
RiftLauncher's own export code from `export/inputs.json` (see the folder's README), and
the manager's writer must reproduce them byte for byte from the same inputs. What it
writes must read back as the same manifest, and it refuses what RiftLauncher's export
refuses.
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
    MAX_MODPACK_ENTRIES,
    MAX_SETTING_TEXT_LENGTH,
    ModpackManifest,
    ModpackMod,
    ModpackServer,
    ModpackSetting,
    sha256_of_text,
)
from vintagestory_api.services.modpack_format import (
    ModpackInvalidError,
    ModpackSettingMismatchError,
    ModpackTooLargeError,
    SettingNotTextError,
    build_modpack_json,
    clamp_modpack_mod_name,
    read_modpack,
    setting_from_bytes,
    validate_setting_bytes,
)

EXPORT = Path(__file__).parent / "fixtures" / "riftlauncher" / "export"
INPUTS: dict[str, Any] = json.loads((EXPORT / "inputs.json").read_text())
EMOJI = "\U0001f600"


def is_server_mod(side: str | None) -> bool:
    """RiftLauncher's `isServerMod` (`ManageModsActionBar.tsx:20-23`)."""
    return not side or not side.lower().startswith("client")


def manifest_from_inputs(*, server_variant: bool) -> ModpackManifest:
    """What `toModpackManifest` and `EXPORT_MODPACK` build from the inputs, with the
    manager's model: enabled mods with clamped names, the servers with `lastLaunched: -1`
    (normal export only, as generated), the configs from their bytes."""
    installation = INPUTS["installation"]
    mods = [m for m in INPUTS["installedMods"] if m["enabled"]]
    if server_variant:
        mods = [m for m in mods if is_server_mod(m.get("side"))]
    return ModpackManifest(
        name=installation["name"] + (" (Server)" if server_variant else ""),
        game_version=installation["version"],
        mods=[
            ModpackMod(
                modid=m["modid"], version=m["version"], name=clamp_modpack_mod_name(m["name"])
            )
            for m in mods
        ],
        servers=[]
        if server_variant
        else [
            ModpackServer(
                id=s["id"], name=s["name"], host=s["host"], port=s["port"], last_launched=-1
            )
            for s in installation["servers"]
        ],
        settings={}
        if server_variant
        else {c["name"]: setting_from_bytes(c["text"].encode()) for c in INPUTS["configs"]},
    )


def pack(**overrides: Any) -> ModpackManifest:
    fields: dict[str, Any] = {
        "name": "Pack",
        "game_version": "1.22.7",
        "mods": [ModpackMod(modid="a", version="1.0.0")],
        **overrides,
    }
    return ModpackManifest(**fields)


class TestRiftLauncherExport:
    @pytest.mark.parametrize(
        ("fixture", "server_variant"), [("export-all", False), ("export-server", True)]
    )
    def test_the_writer_reproduces_riftlaunchers_export_byte_for_byte(
        self, fixture: str, server_variant: bool
    ) -> None:
        expected = (EXPORT / f"{fixture}.json").read_bytes()
        written = build_modpack_json(manifest_from_inputs(server_variant=server_variant))
        assert written.encode() == expected

    @pytest.mark.parametrize("fixture", ["export-all", "export-server"])
    def test_riftlaunchers_export_reads_and_writes_back_unchanged(self, fixture: str) -> None:
        raw = (EXPORT / f"{fixture}.json").read_bytes()
        result = read_modpack(raw)
        assert not result.report.dropped_anything
        assert build_modpack_json(result.manifest).encode() == raw

    def test_the_export_keeps_what_riftlauncher_keeps(self) -> None:
        manifest = read_modpack((EXPORT / "export-all.json").read_bytes()).manifest
        names = {m.modid: m.name for m in manifest.mods}
        # The 255 "L" and an emoji: the clamp drops the emoji's high surrogate (256 units).
        assert names["longname"] == "L" * 255
        assert manifest.servers[1].host == "fd00::12"
        assert all(s.last_launched == -1 for s in manifest.servers)
        room = manifest.settings["ConfigureEverything/Client/RoomSize.json"]
        assert room.text.startswith("﻿") and "\r\n" in room.text and room.digest_matches()
        assert manifest.settings["Empty.json"].text == ""


class TestRoundTrip:
    @pytest.mark.parametrize(
        "manifest",
        [
            pack(),
            pack(mods=[]),
            pack(mods=[ModpackMod(modid="a", version="1", name="A" * 256)]),
            pack(
                name=EMOJI * 128,
                servers=[
                    ModpackServer(
                        id="x", name="Home", host="::1", port=1, last_launched=1734430000000
                    ),
                    ModpackServer(
                        id="y", name="Away", host="a.example.com", port=65535, last_launched=1.5
                    ),
                ],
                settings={
                    "a.json": ModpackSetting.for_text('{"x": "\\u001b\t\r\n"}'),
                    "B/c d/é.JSON": ModpackSetting.for_text("\x1b\x7f  \ud800 😀"),
                    "Empty.json": ModpackSetting.for_text(""),
                },
            ),
        ],
        ids=["minimal", "no-mods", "named", "everything"],
    )
    def test_what_the_writer_writes_reads_back_identically(self, manifest: ModpackManifest) -> None:
        written = build_modpack_json(manifest)
        result = read_modpack(written.encode())
        assert result.manifest == manifest
        assert not result.report.dropped_anything
        assert build_modpack_json(result.manifest) == written


class TestLayout:
    def test_optional_fields_are_left_out_when_empty(self) -> None:
        document = json.loads(build_modpack_json(pack()))
        assert list(document) == ["name", "gameVersion", "mods"]
        assert document["mods"] == [{"modid": "a", "version": "1.0.0"}]

    def test_key_order_is_riftlaunchers(self) -> None:
        manifest = pack(
            mods=[ModpackMod(modid="a", version="1", name="A")],
            servers=[ModpackServer(id="x", name="H", host="h.example.com", port=1)],
            settings={"a.json": ModpackSetting.for_text("")},
        )
        document = json.loads(build_modpack_json(manifest))
        assert list(document) == ["name", "gameVersion", "servers", "mods", "settings"]
        assert list(document["servers"][0]) == ["id", "name", "host", "port", "lastLaunched"]
        assert list(document["mods"][0]) == ["modid", "version", "name"]
        assert list(document["settings"]["a.json"]) == ["sha256", "text"]

    def test_two_space_indent_and_no_trailing_newline(self) -> None:
        text = build_modpack_json(pack())
        assert text == (
            '{\n  "name": "Pack",\n  "gameVersion": "1.22.7",\n  "mods": [\n    {\n'
            '      "modid": "a",\n      "version": "1.0.0"\n    }\n  ]\n}'
        )
        assert build_modpack_json(pack(mods=[])).endswith('"mods": []\n}')

    def test_strings_are_escaped_as_json_stringify_escapes_them(self) -> None:
        text = build_modpack_json(pack(name='q" \\ \x1b\x7f é 😀 \ud800 \u2028'))
        assert '"name": "q\\" \\\\ \\u001b\x7f é 😀 \\ud800 \u2028"' in text


class TestRefusals:
    def test_2000_entries_together_are_written_and_2001_are_too_large(self) -> None:
        # tests/ipc/modsHandlers.test.ts:451 "refuses a pack whose Mods and configs together
        # pass the entry ceiling": 2000 mods and one config.
        mods = [ModpackMod(modid=f"m{i}", version="1.0.0") for i in range(MAX_MODPACK_ENTRIES)]
        build_modpack_json(pack(mods=mods))
        build_modpack_json(
            pack(
                mods=mods[:-2],
                servers=[ModpackServer(id="x", name="H", host="h.example.com", port=1)],
                settings={"RoomSize.json": ModpackSetting.for_text("{}")},
            )
        )
        with pytest.raises(ModpackTooLargeError) as raised:
            build_modpack_json(
                pack(mods=mods, settings={"RoomSize.json": ModpackSetting.for_text("{}")})
            )
        assert raised.value.code == ErrorCode.MODPACK_TOO_LARGE

    def test_a_pack_past_8_mib_is_too_large(self) -> None:
        # tests/ipc/modsHandlers.test.ts:468 "refuses a pack past the byte ceiling": two
        # files of 4 MiB of "x".
        big = ModpackSetting.for_text("x" * (4 * 1024 * 1024))
        with pytest.raises(ModpackTooLargeError):
            build_modpack_json(pack(settings={"Big.json": big, "Bigger.json": big}))

    def test_exactly_8_mib_is_written_and_one_byte_more_is_not(self) -> None:
        empty = build_modpack_json(pack(settings={"a.json": ModpackSetting.for_text("")}))
        room = MAX_MODPACK_BYTES - len(empty.encode())
        at_limit = pack(settings={"a.json": ModpackSetting.for_text("x" * room)})
        assert len(build_modpack_json(at_limit).encode()) == MAX_MODPACK_BYTES
        over = pack(settings={"a.json": ModpackSetting.for_text("x" * (room + 1))})
        with pytest.raises(ModpackTooLargeError):
            build_modpack_json(over)

    def test_a_digest_that_does_not_match_its_text_is_refused(self) -> None:
        entry = ModpackSetting(sha256=sha256_of_text("other"), text="{}")
        with pytest.raises(ModpackSettingMismatchError) as raised:
            build_modpack_json(pack(settings={"a.json": entry}))
        assert raised.value.code == ErrorCode.MODPACK_SETTING_MISMATCH
        assert raised.value.field == 'settings["a.json"]'

    def test_a_manifest_built_past_the_rules_is_refused_naming_the_field(self) -> None:
        bad_mod = ModpackMod.model_construct(modid="a", version="v" * 129, name=None)
        with pytest.raises(ModpackInvalidError) as raised:
            build_modpack_json(pack(mods=[ModpackMod(modid="b", version="1"), bad_mod]))
        assert raised.value.field == "mods[1].version"

        servers = [
            ModpackServer(id=f"s{i}", name="S", host=f"h{i}.example.com", port=1) for i in range(51)
        ]
        too_many = ModpackManifest.model_construct(
            name="P", game_version="1", mods=[], servers=servers, settings={}
        )
        with pytest.raises(ModpackInvalidError, match="at most 50"):
            build_modpack_json(too_many)

        bad_key = ModpackManifest.model_construct(
            name="P",
            game_version="1",
            mods=[],
            servers=[],
            settings={"nul.json": ModpackSetting.for_text("")},
        )
        with pytest.raises(ModpackInvalidError) as raised:
            build_modpack_json(bad_key)
        assert raised.value.field == "settings"


class TestHelpers:
    @pytest.mark.parametrize(
        ("name", "clamped"),
        [
            ("Traders Expansion", "Traders Expansion"),
            ("A" * 256, "A" * 256),
            ("A" * 456, "A" * 256),
            ("L" * 255 + EMOJI + "tail", "L" * 255),
            ("L" * 254 + EMOJI + "tail", "L" * 254 + EMOJI),
        ],
    )
    def test_clamp_modpack_mod_name(self, name: str, clamped: str) -> None:
        # tests/renderer/importModpackAdapter.test.ts:46 "clamps a mod name over the
        # manifest reader's cap instead of failing the export on it".
        assert clamp_modpack_mod_name(name) == clamped

    def test_setting_from_bytes_digests_the_bytes(self) -> None:
        raw = "﻿{ a: 'é' }\r\n".encode()
        entry = setting_from_bytes(raw)
        assert entry.text == "﻿{ a: 'é' }\r\n"
        assert entry.sha256 == hashlib.sha256(raw).hexdigest()

    @pytest.mark.parametrize(
        ("raw", "problem"),
        [
            # tests/ipc/modsHandlers.test.ts:356 "refuses a config a pack cannot carry":
            # latin-1 e-acute, not UTF-8.
            (bytes([0x7B, 0x22, 0x61, 0x22, 0x3A, 0xE7, 0x7D]), "not-utf8"),
            (b"\xef\xbf", "not-utf8"),
            (b'{"a":"\x00"}', "nul-character"),
        ],
    )
    def test_setting_from_bytes_refuses_what_a_pack_cannot_carry(
        self, raw: bytes, problem: str
    ) -> None:
        with pytest.raises(SettingNotTextError) as raised:
            setting_from_bytes(raw)
        assert raised.value.problem == problem

    @pytest.mark.parametrize(
        "raw",
        [
            b"",
            b"{}",
            "﻿{ a: 'é' }\r\n".encode(),
            EMOJI.encode() * 3,
            bytes([0x7B, 0x22, 0x61, 0x22, 0x3A, 0xE7, 0x7D]),
            b"\xef\xbf",
            b"\xed\xa0\x80",
            b'{"a":"\x00"}',
            b"a" * MAX_SETTING_TEXT_LENGTH,
            b"a" * (MAX_SETTING_TEXT_LENGTH + 1),
        ],
        ids=lambda raw: f"{len(raw)}-bytes",
    )
    def test_validate_setting_bytes_agrees_with_setting_from_bytes(self, raw: bytes) -> None:
        # The preview lists files with validate_setting_bytes and the export reads them
        # with setting_from_bytes: a listed file must be one the export accepts
        try:
            entry = setting_from_bytes(raw)
        except SettingNotTextError as refused:
            with pytest.raises(SettingNotTextError) as raised:
                validate_setting_bytes(raw)
            assert raised.value.problem == refused.problem
            assert raised.value.message == refused.message
        else:
            assert validate_setting_bytes(raw) == len(raw)
            assert len(entry.text.encode("utf-8")) == len(raw)
