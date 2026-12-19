"""Fake game assemblies for the world options tests (Story 32.1, AC 5).

The tests never read the game's files: an assembly is junk bytes around the `WorldConfig`
named property argument, encoded here as ECMA-335 II.23.3 describes it.
"""

from __future__ import annotations

import json
from typing import Any

PROPERTY = b"\x54\x0e\x0bWorldConfig"


def compressed_length(n: int) -> bytes:
    """An ECMA-335 compressed unsigned integer (II.23.2)."""
    if n < 0x80:
        return bytes([n])
    if n < 0x4000:
        return bytes([0x80 | (n >> 8), n & 0xFF])
    return bytes([0xC0 | (n >> 24), (n >> 16) & 0xFF, (n >> 8) & 0xFF, n & 0xFF])


def ser_string(text: str) -> bytes:
    """A SerString: compressed length and UTF-8 bytes."""
    data = text.encode("utf-8")
    return compressed_length(len(data)) + data


def fake_assembly(*world_configs: str | dict[str, Any], junk: bytes = b"MZ\x90\x00") -> bytes:
    """Junk, then each world config as a `WorldConfig` property, with junk between."""
    parts = [junk * 16]
    for config in world_configs:
        text = config if isinstance(config, str) else json.dumps(config)
        parts.append(b"\x01\x00\x01\x00" + PROPERTY + ser_string(text))
        parts.append(b"WorldConfig" + junk * 8)
    return b"".join(parts)


def option(
    code: str,
    category: str,
    values: list[str] | None = None,
    names: list[str | None] | None = None,
    default: str = "a",
    **extra: Any,
) -> dict[str, Any]:
    """An option as the game declares it: a dropdown with values, else a bool."""
    data: dict[str, Any] = {
        "category": category,
        "code": code,
        "dataType": "dropdown" if values is not None else "bool",
        "default": default,
    }
    if values is not None:
        data["values"] = values
        data["names"] = names if names is not None else [v.upper() for v in values]
    data.update(extra)
    return data


def play_style(code: str, list_order: int, **extra: Any) -> dict[str, Any]:
    """A play style as the game declares it."""
    data: dict[str, Any] = {
        "code": code,
        "playListCode": "survival",
        "langCode": f"preset-{code}",
        "mods": ["game", "survival"],
        "listOrder": list_order,
        "worldType": "standard",
        "worldConfig": {"gameMode": "survival"},
    }
    data.update(extra)
    return data


SURVIVAL = {
    "playstyles": [
        play_style("surviveandbuild", 5, worldConfig={"worldClimate": "realistic"}),
        play_style("exploration", 6),
        play_style("wilderness", 7),
    ],
    "worldConfigAttributes": [
        option(
            "gameMode",
            "spawnndeath",
            ["survival", "creative"],
            ["Survival", "Creative"],
            default="survival",
        ),
        option("allowFallingBlocks", "survivalchallenges", default="true"),
        option(
            "worldClimate",
            "worldgen",
            ["realistic", "patchy"],
            ["Realistic", "Patchy"],
            default="realistic",
            onlyDuringWorldCreate=True,
        ),
        option("playerlives", "spawnndeath", ["1", "-1"], ["1", "infinite"], default="-1"),
    ],
}
"""A small survival mod: three play styles, four options in three categories."""

CREATIVE = {
    "playstyles": [
        play_style("creativebuilding", 10, langCode="creativebuilding", worldType="superflat")
    ],
    "worldConfigAttributes": [],
}
"""A small creative mod: one play style, no options."""
