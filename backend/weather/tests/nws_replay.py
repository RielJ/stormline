"""Replays the recorded NWS responses through httpx.MockTransport (no test calls NWS).

`NwsReplay` answers `GET /points/{lat},{lon}` with the recorded points response nearest to
the requested point (so every point maps to one of three grid cells: LOT/62,66, LBF/68,39
or BOU/63,62), and `GET /gridpoints/{office}/{x},{y}` with that cell's recorded forecast.
Toronto, and any point `outside` says is outside the US, get the recorded 404.

Freeze the clock at `NWS_RECORDED_AT` when replaying (fixtures/nws/README.md).
"""

import asyncio
import json
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from weather.providers.nws import NwsWeatherProvider

NWS_FIXTURES = Path(__file__).parent / "fixtures" / "nws"
NWS_RECORDED_AT = datetime(2026, 12, 3, 2, 27, 23, tzinfo=UTC)
NWS_BASE_URL = "https://nws.example.test"

# Recorded point -> fixture name.
RECORDED_POINTS: dict[tuple[float, float], str] = {
    (41.747, -88.0503): "woodridge",
    (41.1239, -100.7654): "north-platte",
    (39.7392, -104.9903): "denver",
}
GRID_FIXTURES: dict[str, str] = {
    "LOT/62,66": "woodridge",
    "LBF/68,39": "north-platte",
    "BOU/63,62": "denver",
}
TORONTO = (43.6532, -79.3832)


def _load(name: str) -> Any:
    return json.loads((NWS_FIXTURES / name).read_text(encoding="utf-8"))


POINTS = {name: _load(f"points-{name}.json") for name in RECORDED_POINTS.values()}
GRIDPOINTS = {name: _load(f"gridpoints-{name}.json") for name in GRID_FIXTURES.values()}
NOT_FOUND = _load("points-toronto-404.json")


def nearest_recording(lat: float, lon: float) -> str:
    return min(
        RECORDED_POINTS.items(),
        key=lambda item: (item[0][0] - lat) ** 2 + (item[0][1] - lon) ** 2,
    )[1]


class NwsReplay:
    """MockTransport handler. Keeps every request and the peak number in flight."""

    def __init__(
        self,
        *,
        outside: Callable[[float, float], bool] = lambda lat, lon: False,
        failing_grids: set[str] | None = None,
        delay_s: float = 0.0,
    ) -> None:
        self.outside = outside
        self.failing_grids = failing_grids or set()
        self.delay_s = delay_s
        self.requests: list[httpx.Request] = []
        self.in_flight = 0
        self.peak_in_flight = 0

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        self.in_flight += 1
        self.peak_in_flight = max(self.peak_in_flight, self.in_flight)
        try:
            if self.delay_s:
                await asyncio.sleep(self.delay_s)
            return self.answer(request.url.path)
        finally:
            self.in_flight -= 1

    def answer(self, path: str) -> httpx.Response:
        """The recorded response for a request path."""
        headers = {"content-type": "application/geo+json"}
        if path.startswith("/points/"):
            lat, lon = (float(v) for v in path.removeprefix("/points/").split(","))
            is_toronto = abs(lat - TORONTO[0]) < 0.5 and abs(lon - TORONTO[1]) < 0.5
            if is_toronto or self.outside(lat, lon):
                return httpx.Response(
                    404, json=NOT_FOUND, headers={"content-type": "application/problem+json"}
                )
            return httpx.Response(200, json=POINTS[nearest_recording(lat, lon)], headers=headers)
        if path.startswith("/gridpoints/"):
            grid = path.removeprefix("/gridpoints/")
            if grid in self.failing_grids:
                return httpx.Response(503, json={"title": "Unexpected Problem", "status": 503})
            return httpx.Response(200, json=GRIDPOINTS[GRID_FIXTURES[grid]], headers=headers)
        return httpx.Response(404, json={"title": "Not Found", "status": 404})

    @property
    def paths(self) -> list[str]:
        return [r.url.path for r in self.requests]

    def points_paths(self) -> list[str]:
        return [p for p in self.paths if p.startswith("/points/")]

    def grid_paths(self) -> list[str]:
        return [p for p in self.paths if p.startswith("/gridpoints/")]

    def provider(self, **kwargs: Any) -> NwsWeatherProvider:
        return NwsWeatherProvider(NWS_BASE_URL, transport=httpx.MockTransport(self), **kwargs)
