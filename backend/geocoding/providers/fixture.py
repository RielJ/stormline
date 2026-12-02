"""Fixture GeocodeProvider: replays recorded geocoding responses.

`suggest(q)` reads `<slug(q)>.json` from the fixture dir (slug: lowercase, runs of
non-alphanumerics as "-"). A missing file means no suggestions. The file is turned into
Suggestions by `parse`; the default expects a JSON list of `{label, lat, lon, country}`.
Ticket 08 passes its Photon / TomTom Search parsers to replay raw recordings.
"""

import json
import re
from collections.abc import Callable
from pathlib import Path
from typing import Any

from pydantic import TypeAdapter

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
    ) -> None:
        self.fixture_dir = fixture_dir
        self.parse = parse
        self.calls: list[str] = []

    async def suggest(self, q: str, limit: int = 5) -> list[Suggestion]:
        self.calls.append(q)
        path = self.fixture_dir / f"{slug(q)}.json"
        if not path.is_file():
            return []
        body = json.loads(path.read_text(encoding="utf-8"))
        return self.parse(body)[:limit]
