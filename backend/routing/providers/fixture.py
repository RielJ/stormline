"""Fixture RoutingProvider: replays recorded TomTom response bodies.

A call is matched to a recorded preset by its origin and destination (nearest preset
within `MATCH_TOLERANCE_DEG` at both ends). Calls with a via waypoint are keyed by the
waypoint's `side` (`left`/`right`/`near`), not by its coordinates, so ticket 09 can move
the offset without re-recording.

File names under the fixture dir:
- `<preset>.json` for the direct call, e.g. `woodridge-denver.json`;
- `via-<preset>-<side>.json`, falling back to `via-<side>.json`, for via calls.
"""

import json
from collections.abc import Mapping
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

from routing.providers.base import RoutingError
from routing.schemas import LatLon, Route, Waypoint
from routing.tomtom_parse import parse_tomtom_routes

MATCH_TOLERANCE_DEG = 0.5

# Recorded presets: slug -> (origin, destination).
RECORDED_TRIPS: dict[str, tuple[LatLon, LatLon]] = {
    "woodridge-denver": (LatLon(lat=41.7470, lon=-88.0503), LatLon(lat=39.7392, lon=-104.9903)),
    "chicago-minneapolis": (
        LatLon(lat=41.8781, lon=-87.6298),
        LatLon(lat=44.9778, lon=-93.2650),
    ),
    "chicago-dallas": (LatLon(lat=41.8781, lon=-87.6298), LatLon(lat=32.7767, lon=-96.7970)),
    "chicago-toronto": (LatLon(lat=41.8781, lon=-87.6298), LatLon(lat=43.6532, lon=-79.3832)),
}


@lru_cache(maxsize=32)
def _load(path: Path) -> Mapping[str, Any]:
    with path.open(encoding="utf-8") as f:
        body: Mapping[str, Any] = json.load(f)
    return body


class FixtureRoutingProvider:
    name = "fixture"

    def __init__(
        self,
        fixture_dir: Path,
        trips: Mapping[str, tuple[LatLon, LatLon]] = RECORDED_TRIPS,
    ) -> None:
        self.fixture_dir = fixture_dir
        self.trips = trips
        self.calls: list[dict[str, Any]] = []

    async def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        depart_utc: datetime,
        gvw_kg: float,
        via: list[Waypoint] | None = None,
        max_alternatives: int = 2,
    ) -> list[Route]:
        self.calls.append(
            {
                "origin": origin,
                "destination": destination,
                "depart_utc": depart_utc,
                "gvw_kg": gvw_kg,
                "via": via,
                "max_alternatives": max_alternatives,
            }
        )
        slug = self.match(origin, destination)
        if slug is None:
            # The message reaches the failure card, so it names no setting. Developers:
            # only the recorded Demo presets plan here; ROUTING_PROVIDER=live plans any Trip.
            raise RoutingError("No recorded route for this trip.", no_route=True)
        if via:
            side = via[0].side or "near"
            path = self._first_existing(f"via-{slug}-{side}.json", f"via-{side}.json")
            id_prefix = f"via-{side}-"
        else:
            path = self._first_existing(f"{slug}.json")
            id_prefix = "r"
        if path is None:
            raise RoutingError(f"Missing routing fixture for {slug!r}", no_route=True)
        routes = parse_tomtom_routes(_load(path), id_prefix=id_prefix)
        return routes[: 1 + max_alternatives]

    def match(self, origin: LatLon, destination: LatLon) -> str | None:
        best: tuple[float, str] | None = None
        for slug, (o, d) in self.trips.items():
            do = max(abs(o.lat - origin.lat), abs(o.lon - origin.lon))
            dd = max(abs(d.lat - destination.lat), abs(d.lon - destination.lon))
            if do <= MATCH_TOLERANCE_DEG and dd <= MATCH_TOLERANCE_DEG:
                score = do + dd
                if best is None or score < best[0]:
                    best = (score, slug)
        return None if best is None else best[1]

    def _first_existing(self, *names: str) -> Path | None:
        for name in names:
            path = self.fixture_dir / name
            if path.is_file():
                return path
        return None
