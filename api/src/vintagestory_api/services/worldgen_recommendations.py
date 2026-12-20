"""Worldgen mods' recommended world settings (Epic 33 ADR-2).

Story 33.2: The API Serves Worldgen Mods' Recommended Settings (FR427 to FR430)

A recommendation is what a worldgen mod's page asks for: a height (`map_size_y`) and world
options, as the game writes them. The mods say so only in prose on their pages, so the
manager ships what it knows (`templates/worldgen-recommendations.json`, decision 2).
Nothing here is applied: create and reset take only what a request sends (decision 7).
"""

from __future__ import annotations

import json
import os
import stat
from collections.abc import Mapping
from functools import cache
from pathlib import Path
from typing import Literal, cast
from urllib.parse import urlsplit

import structlog
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    StrictStr,
    ValidationError,
    field_validator,
    model_validator,
)

from vintagestory_api.config import Settings
from vintagestory_api.services.mod_copy import SourceMod, mod_key, read_world_mods
from vintagestory_api.services.world_generation import (
    MAP_SIZE_Y_FIELD,
    WorldOptionInvalidError,
    check_map_size_y,
    option_value,
)
from vintagestory_api.services.world_options import WorldOptionsCatalogue, read_catalogue
from vintagestory_api.services.worlds import world_for

logger = structlog.get_logger()

SHIPPED_PATH = Path(__file__).parent.parent / "templates" / "worldgen-recommendations.json"
"""The recommendations that ship with the manager (ADR-2 decision 2)."""

OPERATOR_FILENAME = "worldgen-recommendations.json"
"""The operator's own file, in the manager's state folder (`/data/vsmanager/`)."""

OPERATOR_MAX_BYTES = 1 << 20
"""The operator's file is read on every request: a larger one is refused, not read."""

MAX_SHOWN_KEY = 64
"""The most of an operator's key (a modid, an option code) `override_error` shows."""
MAX_SHOWN_DETAIL = 200
"""The most of one entry's schema error `override_error` shows."""
MAX_SHOWN_PROBLEMS = 5
"""The most problems `override_error` names; the rest are counted."""

type OptionValue = str | bool
"""A world option's value as the game writes it: a dropdown's as a string, a bool's as a
boolean (Story 32.1's research)."""

type Origin = Literal["shipped", "operator"]


class RecommendationEntry(BaseModel):
    """One mod's recommendation as the files hold it, keyed by modid (ADR-2 decision 1).

    This model is the files' schema: the shipped file is checked against it by a test.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    name: str
    """The mod's display name."""
    source_url: str
    """The mod page the recommendation was read from."""
    checked_version: str
    """The mod version the recommendation was checked against: mods change their advice."""
    map_size_y: StrictInt | None = None
    """The recommended world height."""
    world_options: dict[str, StrictStr | StrictBool] = Field(
        default_factory=dict[str, StrictStr | StrictBool]
    )
    """Option code to value, as the game writes it."""
    note: str | None = None
    """Anything an administrator should know, in a sentence."""

    @field_validator("name", "checked_version")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("must not be empty or blank")
        return value

    @field_validator("source_url")
    @classmethod
    def _http_url(cls, value: str) -> str:
        # The web renders it as a link, so only a web page will do (no `javascript:`).
        # `urlsplit` drops tabs and line breaks without a word, so they are refused
        # first: the URL served is the one checked.
        if any(c.isspace() or not c.isprintable() for c in value):
            raise ValueError("source_url must not hold whitespace or control characters")
        parts = urlsplit(value)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise ValueError("source_url must be an http or https URL")
        if parts.username is not None or parts.password is not None:
            raise ValueError("source_url must not hold a user name or password")
        return value

    @model_validator(mode="after")
    def _recommends_something(self) -> RecommendationEntry:
        if self.map_size_y is None and not self.world_options:
            raise ValueError("an entry recommends map_size_y, world_options or both")
        return self


class IgnoredSetting(BaseModel):
    """A recommended setting the installed game would not take, and why (ADR-2 decision 3)."""

    model_config = ConfigDict(frozen=True)

    code: str
    """`map_size_y` for the height, otherwise the option code."""
    reason: str


class Recommendation(BaseModel):
    """One mod's recommendation as the API answers it."""

    model_config = ConfigDict(frozen=True)

    modid: str
    name: str
    source_url: str
    checked_version: str
    map_size_y: int | None
    world_options: dict[str, OptionValue]
    note: str | None
    origin: Origin
    """Where it came from: the manager's own file or the operator's."""
    installed_version: str | None = None
    """The world's installed version of the mod; null without `?world`."""
    enabled: bool | None = None
    """Whether the mod is enabled in the world; null without `?world`."""
    ignored: list[IgnoredSetting] = Field(default_factory=list[IgnoredSetting])
    """Settings left out of this answer because the installed game would not take them."""


class ConflictValue(BaseModel):
    """One mod's value for a setting on which the world's mods disagree."""

    model_config = ConfigDict(frozen=True)

    modid: str
    name: str
    value: int | OptionValue


class Conflict(BaseModel):
    """A setting on which two or more of a world's mods disagree (ADR-2 decision 5)."""

    model_config = ConfigDict(frozen=True)

    code: str
    """`map_size_y` for the height, otherwise the option code."""
    values: list[ConflictValue]


class WorldgenRecommendations(BaseModel):
    """The answer of `GET /worldgen-recommendations`."""

    model_config = ConfigDict(frozen=True)

    world: str | None
    """The world asked for with `?world`, or null for the whole list."""
    game_version: str | None
    """The installed game the entries were checked against."""
    recommendations: list[Recommendation]
    conflicts: list[Conflict]
    override_error: str | None
    """What is wrong with the operator's file, or null."""


def recommendation_key(modid: str) -> str:
    """Mod IDs match ignoring case, as the mod list compares them (`mod_copy.mod_key`)."""
    return mod_key(modid)


def parse_entries(data: object) -> dict[str, RecommendationEntry]:
    """A whole recommendations file's JSON, every entry valid, or ValueError.

    Raises:
        ValueError: It is not an object, or an entry does not fit the schema
            (pydantic's ValidationError is a ValueError).
    """
    if not isinstance(data, dict):
        raise ValueError("the file is not a JSON object of modid to recommendation")
    return {
        modid: RecommendationEntry.model_validate(entry)
        for modid, entry in cast(dict[str, object], data).items()
    }


def _refuse_constant(name: str) -> object:
    """`NaN` and `Infinity` are not JSON."""
    raise ValueError(f"not a JSON value: {name}")


def load_json(text: str) -> object:
    """Strict JSON, refusing `NaN` and `Infinity`."""
    return json.loads(text, parse_constant=_refuse_constant)


@cache
def load_shipped() -> Mapping[str, RecommendationEntry]:
    """The shipped recommendations, read once per process.

    A test checks the file, so a failure here is a packaging error and is raised.
    """
    return parse_entries(load_json(SHIPPED_PATH.read_text(encoding="utf-8")))


def operator_path(settings: Settings) -> Path:
    """`/data/vsmanager/worldgen-recommendations.json` (ADR-2 decision 2)."""
    return settings.vsmanager_dir / OPERATOR_FILENAME


def _clip(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit] + "…"


def _shown(key: str) -> str:
    """An operator's key as a problem shows it: cut short, a control character escaped.
    The file is the operator's, so the answer and the log hold only so much of it."""
    return "".join(
        c if c.isprintable() else c.encode("unicode_escape").decode("ascii")
        for c in _clip(key, MAX_SHOWN_KEY)
    )


def _label(key: str) -> str:
    """An operator's modid as a problem names it: quoted, cut short, escaped."""
    return repr(_clip(key, MAX_SHOWN_KEY))


def _counted(items: list[str], limit: int) -> list[str]:
    """The first `limit` items, then "and N more" for the rest."""
    rest = len(items) - limit
    return items if rest <= 0 else [*items[:limit], f"and {rest} more"]


def _first_error(error: ValidationError) -> str:
    first = error.errors()[0]
    # A location may hold the operator's keys (an unknown field, an option code)
    where = ".".join(_shown(part) if isinstance(part, str) else str(part) for part in first["loc"])
    return _clip(f"{where}: {first['msg']}" if where else first["msg"], MAX_SHOWN_DETAIL)


class _FileRefusedError(Exception):
    """The operator's file is not one the manager reads; the message says why."""


def _read_operator(path: Path) -> str:
    """The operator's file's text, when it is a regular file of at most
    `OPERATOR_MAX_BYTES`. A symlink is never read through, as no other path of the
    manager's state is (`mod_copy`), and a FIFO or device is never opened for reading.

    Raises:
        FileNotFoundError: There is no file.
        _FileRefusedError: It is a symlink, not a regular file, or too large.
        OSError: It cannot be read.
        UnicodeDecodeError: It is not UTF-8.
    """
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode):
        raise _FileRefusedError("is a symlink")
    if not stat.S_ISREG(info.st_mode):
        raise _FileRefusedError("is not a regular file")
    too_large = f"is larger than {OPERATOR_MAX_BYTES >> 20} MiB"
    if info.st_size > OPERATOR_MAX_BYTES:
        raise _FileRefusedError(too_large)
    # The file may change between the check and the read: no following a symlink put
    # there since, no waiting on a FIFO, and no more than the limit read
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        if not stat.S_ISREG(os.fstat(f.fileno()).st_mode):
            raise _FileRefusedError("is not a regular file")
        data = f.read(OPERATOR_MAX_BYTES + 1)
    if len(data) > OPERATOR_MAX_BYTES:
        raise _FileRefusedError(too_large)
    return data.decode("utf-8-sig")


def load_operator(path: Path) -> tuple[dict[str, RecommendationEntry], str | None]:
    """The operator's entries that fit the schema, and what is wrong with the file.

    A missing file is no error. A file that is a symlink, not a regular file, larger
    than `OPERATOR_MAX_BYTES`, cannot be read or is not a JSON object gives no entries.
    An entry that does not fit is left out and named, and the others are still used:
    one bad entry hides nothing else (ADR-2 decision 3). Entries whose modids differ
    only in case name one mod (`recommendation_key`), so none of them is used, whatever
    their order, and they are named: a shipped entry for that mod then stands.
    """
    try:
        text = _read_operator(path)
    except FileNotFoundError:
        return {}, None
    except _FileRefusedError as e:
        return {}, _report(f"{OPERATOR_FILENAME} {e}, so it is not read")
    except (OSError, UnicodeDecodeError) as e:
        return {}, _report(f"{OPERATOR_FILENAME} cannot be read ({type(e).__name__})")
    try:
        data = load_json(text)
    except ValueError as e:
        return {}, _report(f"{OPERATOR_FILENAME} is not valid JSON ({e})")
    if not isinstance(data, dict):
        return {}, _report(f"{OPERATOR_FILENAME} is not a JSON object of modid to recommendation")
    items = cast(dict[str, object], data)
    same_mod: dict[str, list[str]] = {}
    for modid in items:
        same_mod.setdefault(recommendation_key(modid), []).append(modid)
    entries: dict[str, RecommendationEntry] = {}
    problems: list[str] = []
    for modid, value in items.items():
        if not modid.strip():
            problems.append("an entry has an empty or blank modid")
            continue
        modids = same_mod[recommendation_key(modid)]
        if len(modids) > 1:
            if modid == modids[0]:
                problems.append(
                    f"entries {', '.join(_counted([_label(m) for m in modids], 3))} name one mod"
                    " (modids match ignoring case), so none of them is used"
                )
            continue
        try:
            entries[modid] = RecommendationEntry.model_validate(value)
        except ValidationError as e:
            problems.append(
                f"entry {_label(modid)} is not a valid recommendation ({_first_error(e)})"
            )
    if not problems:
        return entries, None
    return entries, _report(
        f"{OPERATOR_FILENAME}: " + "; ".join(_counted(problems, MAX_SHOWN_PROBLEMS))
    )


def _report(problem: str) -> str:
    logger.warning("worldgen_recommendations_override_invalid", reason=problem)
    return problem


type _Merged = dict[str, tuple[str, RecommendationEntry, Origin]]


def merge(
    shipped: Mapping[str, RecommendationEntry], operator: Mapping[str, RecommendationEntry]
) -> _Merged:
    """The shipped entries, with the operator's added; an operator entry for a shipped
    modid (ignoring case) replaces that entry whole (ADR-2 decision 2). Keyed by
    `recommendation_key`."""
    merged: _Merged = {
        recommendation_key(modid): (modid, entry, "shipped") for modid, entry in shipped.items()
    }
    for modid, entry in operator.items():
        merged[recommendation_key(modid)] = (modid, entry, "operator")
    return merged


def _unavailable_reason(catalogue: WorldOptionsCatalogue) -> str:
    return (
        "The installed game's world options are not known"
        + (f" ({catalogue.reason})" if catalogue.reason else "")
        + ", so no option can be set"
    )


def check_entry(
    modid: str, entry: RecommendationEntry, origin: Origin, catalogue: WorldOptionsCatalogue
) -> Recommendation:
    """The entry as served, with what the installed game would not take left out and
    listed under `ignored` (ADR-2 decision 3), one setting at a time, so one bad value
    hides nothing else.

    The rules are a create's: the height is checked with `check_map_size_y` (it needs no
    game), each option with `option_value` against the catalogue, and its value served
    as a create would write it (`"true"` as `true` for a bool). Without a catalogue every
    option is ignored, since a create refuses options then.
    """
    ignored: list[IgnoredSetting] = []
    height = entry.map_size_y
    if height is not None:
        try:
            check_map_size_y(height)
        except WorldOptionInvalidError as e:
            ignored.append(IgnoredSetting(code=MAP_SIZE_Y_FIELD, reason=str(e)))
            height = None
    options = {o.code: o for o in catalogue.options()}
    values: dict[str, OptionValue] = {}
    for code, value in entry.world_options.items():
        option = options.get(code)
        if not catalogue.available:
            ignored.append(IgnoredSetting(code=code, reason=_unavailable_reason(catalogue)))
        elif option is None:
            ignored.append(
                IgnoredSetting(
                    code=code, reason=f"World option {code!r} is not one the installed game offers"
                )
            )
        else:
            try:
                values[code] = option_value(option, value)
            except WorldOptionInvalidError as e:
                ignored.append(IgnoredSetting(code=code, reason=str(e)))
    return Recommendation(
        modid=modid,
        name=entry.name,
        source_url=entry.source_url,
        checked_version=entry.checked_version,
        map_size_y=height,
        world_options=values,
        note=entry.note,
        origin=origin,
        ignored=ignored,
    )


def find_conflicts(answered: list[Recommendation]) -> list[Conflict]:
    """Every setting on which two or more of the recommendations disagree, sorted by code,
    each value with its mod, in the recommendations' order (ADR-2 decision 5).

    Only what is served counts: a setting left out under `ignored` takes no part. None is
    picked, and every recommendation stays whole.
    """
    by_code: dict[str, list[ConflictValue]] = {}
    for r in answered:
        settings: list[tuple[str, int | OptionValue]] = []
        if r.map_size_y is not None:
            settings.append((MAP_SIZE_Y_FIELD, r.map_size_y))
        settings.extend(r.world_options.items())
        for code, value in settings:
            by_code.setdefault(code, []).append(
                ConflictValue(modid=r.modid, name=r.name, value=value)
            )
    return [
        Conflict(code=code, values=values)
        for code, values in sorted(by_code.items())
        # By type too: a bool is an int in Python, and true is not 1 here
        if len({(type(v.value), v.value) for v in values}) > 1
    ]


def installed_mods(settings: Settings, world_id: str) -> dict[str, SourceMod]:
    """The world's mods, enabled or not, by `recommendation_key`: what a rescan would list
    (its `mods.json` and its `Mods/` folder), read without writing anything, for the
    active world or any other. `world_id` must be a known world: it names a folder.

    Raises:
        SourceModsUnreadableError: Its `mods.json` cannot be used, or its `Mods/` folder
            cannot be listed; never read as "no mods".
    """
    world = world_for(settings, world_id)
    mods = read_world_mods(world_id, world.data_dir, world.state_dir)
    return {recommendation_key(m.entry.slug): m for m in mods}


def recommendations(settings: Settings, world_id: str | None = None) -> WorldgenRecommendations:
    """The recommendations, the operator's file merged over the shipped one, sorted by
    name, then modid. The operator's file is read on every call, so an edit shows at once.

    With `world_id`, only those for the world's installed mods, enabled or not, each with
    the mod's installed version and whether it is enabled (ADR-2 decision 4), and the
    settings on which they disagree (`conflicts`, decision 5); without it, no conflicts,
    since the whole list is not one world's mods. Each is
    checked against the installed game (`check_entry`). Blocking: it may parse the game's
    assemblies and open mod archives.

    Raises:
        SourceModsUnreadableError: With `world_id`, the world's mod list cannot be read.
    """
    operator, override_error = load_operator(operator_path(settings))
    merged = merge(load_shipped(), operator)
    mods = installed_mods(settings, world_id) if world_id is not None else None
    catalogue = read_catalogue(settings)
    answered: list[Recommendation] = []
    for key, (modid, entry, origin) in merged.items():
        if mods is None:
            answered.append(check_entry(modid, entry, origin, catalogue))
            continue
        mod = mods.get(key)
        if mod is not None:
            answered.append(
                check_entry(modid, entry, origin, catalogue).model_copy(
                    update={"installed_version": mod.entry.version, "enabled": mod.entry.enabled}
                )
            )
    answered.sort(key=lambda r: (r.name.casefold(), recommendation_key(r.modid)))
    return WorldgenRecommendations(
        world=world_id,
        game_version=catalogue.game_version,
        recommendations=answered,
        conflicts=find_conflicts(answered) if world_id is not None else [],
        override_error=override_error,
    )
