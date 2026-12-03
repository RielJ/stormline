"""Stress scenario WeatherProvider: replays a recorded storm, moved to the Trip's dates.

The storm is the 13-14 March 2019 bomb cyclone over the Plains, as forecast by NOAA's HRRR
model and recorded from Open-Meteo's Historical Forecast API (`weather/storms/`). The raw
responses are replayed through the live provider's parser, so the Stress scenario reads
the same variables, units and hour stamps as a live forecast.

The recording covers every 0.25° cell within 50 miles of the Woodridge -> Denver Routes. A
point reads the recorded cell that contains it; a point outside the recording is None
(Unknown). The whole recording is shifted so that `STORM_ANCHOR_UTC` lands on the Trip's
Departure time (`weather.stress_shift`).
"""

import gzip
import json
import math
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import cache
from pathlib import Path

from routing.schemas import LatLon
from weather.open_meteo_parse import parse_forecast
from weather.schemas import HourlySeries
from weather.stress_shift import shift_series, storm_offset_s

STORMS_DIR = Path(__file__).resolve().parents[1] / "storms"
STORM = "storm-2019-03-bomb-cyclone"

STORM_ANCHOR_UTC = datetime(2019, 3, 12, 14, 30, tzinfo=UTC)
"""The recorded instant a Trip's Departure time maps to. The truck leaving Woodridge then
reaches the Plains on 13 March, during the storm's peak (decided in ticket 13)."""

PROVIDER_NAME = "stress"

CellIndex = tuple[int, int]


@dataclass(frozen=True)
class StormRecording:
    cell_deg: float
    series: dict[CellIndex, HourlySeries]

    def series_at(self, point: LatLon) -> HourlySeries | None:
        return self.series.get(_cell(point.lat, point.lon, self.cell_deg))


@cache
def load_storm(name: str = STORM) -> StormRecording:
    """The recording, parsed once per process."""
    request = json.loads((STORMS_DIR / f"{name}.request.json").read_text(encoding="utf-8"))
    with gzip.open(STORMS_DIR / f"{name}.json.gz", "rt", encoding="utf-8") as f:
        bodies = json.load(f)
    locations: list[list[float]] = request["locations"]
    cell_deg = float(request["cell_deg"])
    parsed = parse_forecast(bodies, expected_locations=len(locations))
    return StormRecording(
        cell_deg=cell_deg,
        series={
            _cell(lat, lon, cell_deg): s for (lat, lon), s in zip(locations, parsed, strict=True)
        },
    )


class StressWeatherProvider:
    name = PROVIDER_NAME

    def __init__(
        self,
        depart_utc: datetime,
        recording: StormRecording | None = None,
        anchor_utc: datetime = STORM_ANCHOR_UTC,
    ) -> None:
        self.depart_utc = depart_utc
        self.anchor_utc = anchor_utc
        self._recording = recording
        self.calls: list[list[LatLon]] = []

    async def hourly(
        self,
        points: list[LatLon],
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
    ) -> list[HourlySeries | None]:
        """The whole shifted recording for each point; the window is not needed, because
        the lookup returns None for any moment outside the recording."""
        self.calls.append(points)
        recording = self._recording or load_storm()
        offset = storm_offset_s(self.depart_utc, self.anchor_utc)
        out: list[HourlySeries | None] = []
        for point in points:
            series = recording.series_at(point)
            out.append(None if series is None else shift_series(series, offset, provider=self.name))
        return out


def _cell(lat: float, lon: float, cell_deg: float) -> CellIndex:
    return math.floor(lat / cell_deg), math.floor(lon / cell_deg)
