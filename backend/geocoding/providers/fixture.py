"""Fixture GeocodeProvider: replays recorded geocoding responses.

`suggest(q)` reads `<slug(q)>.json` from the fixture dir (slug: lowercase, runs of
non-alphanumerics as "-"). A missing file means no suggestions. The file is turned into
Suggestions by `parse`; the default expects a JSON list of `{label, lat, lon, country}`.
Ticket 08 passes its Photon / TomTom Search parsers to replay raw recordings.

`reverse(lat, lon)` reads `reverse/<lat>,<lon>.json` (both rounded to 2 decimals) and
turns it into a place with `parse_reverse`; a missing file or no parser means no street.
"""

import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

from pydantic import TypeAdapter

from geocoding.providers.base import GeocodeError, NotRecorded
from geocoding.schemas import Suggestion

_suggestions = TypeAdapter(list[Suggestion])


def slug(q: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", q.lower()).strip("-")


def parse_suggestion_list(body: Any) -> list[Suggestion]:
    return _suggestions.validate_python(body)


class FixtureGeocodeProvider:
    name = "fixture"

    def __init__(
        self,
        fixture_dir: Path,
        parse: Callable[[Any], list[Suggestion]] = parse_suggestion_list,
        parse_reverse: Callable[[Any], Suggestion | None] | None = None,
    ) -> None:
        self.fixture_dir = fixture_dir
        self.parse = parse
        self.parse_reverse = parse_reverse
        self.calls: list[str] = []

    async def suggest(self, q: str, limit: int = 5) -> list[Suggestion]:
        self.calls.append(q)
        path = self.fixture_dir / f"{slug(q)}.json"
        if not path.is_file():
            return []
        try:
            body = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise GeocodeError(f"Unreadable fixture {path.name}.") from exc
        return self.parse(body)[:limit]

    async def reverse(self, lat: float, lon: float) -> Suggestion | None:
        self.calls.append(f"{lat:.2f},{lon:.2f}")
        path = self.fixture_dir / "reverse" / f"{lat:.2f},{lon:.2f}.json"
        if self.parse_reverse is None or not path.is_file():
            raise NotRecorded(f"No recorded reverse geocode at {lat:.2f},{lon:.2f}.")
        try:
            body = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise GeocodeError(f"Unreadable reverse fixture {path.name}.") from exc
        return self.parse_reverse(body)
