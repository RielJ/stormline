"""Fixture WeatherProvider: replays hourly series from a JSON file.

File format (all keys optional):

    {
      "default": <HourlySeries>,                 # used for any point with no nearer entry
      "points": [{"lat": 41.7, "lon": -88.0, "series": <HourlySeries>}, ...]
    }

Each point gets the series of the nearest entry within `radius_deg` (max of |dlat|,
|dlon|), else `default`, else None (Unknown). Without a path every point is None.

A series' `updated_at` is the time of the `hourly()` call (when this backend "fetched" it),
unless the file sets one.
"""

import json
from datetime import UTC, datetime
from pathlib import Path

from pydantic import BaseModel

from routing.schemas import LatLon
from weather.schemas import HourlySeries


class _PointSeries(BaseModel):
    lat: float
    lon: float
    series: HourlySeries


class _WeatherFixture(BaseModel):
    default: HourlySeries | None = None
    points: list[_PointSeries] = []


class FixtureWeatherProvider:
    name = "fixture"

    def __init__(self, path: Path | None = None, radius_deg: float = 1.0) -> None:
        self.path = path
        self.radius_deg = radius_deg
        self._fixture: _WeatherFixture | None = None
        self.calls: list[list[LatLon]] = []

    def _load(self) -> _WeatherFixture:
        if self._fixture is None:
            if self.path is None:
                self._fixture = _WeatherFixture()
            else:
                raw = json.loads(self.path.read_text(encoding="utf-8"))
                self._fixture = _WeatherFixture.model_validate(raw)
        return self._fixture

    async def hourly(
        self,
        points: list[LatLon],
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
    ) -> list[HourlySeries | None]:
        self.calls.append(points)
        fixture = self._load()
        fetched_at = datetime.now(UTC)
        out: list[HourlySeries | None] = []
        for point in points:
            series = self._series_for(point, fixture)
            if series is not None and series.updated_at is None:
                series = series.model_copy(update={"updated_at": fetched_at})
            out.append(series)
        return out

    def _series_for(self, point: LatLon, fixture: _WeatherFixture) -> HourlySeries | None:
        best: tuple[float, HourlySeries] | None = None
        for entry in fixture.points:
            d = max(abs(entry.lat - point.lat), abs(entry.lon - point.lon))
            if d <= self.radius_deg and (best is None or d < best[0]):
                best = (d, entry.series)
        return best[1] if best else fixture.default
