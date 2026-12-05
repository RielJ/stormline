"""Forecast: how Checkpoints and the Heatmap get their hourly forecasts (ADR-0002).

One call takes points, a time window and the use (`checkpoints` or `heatmap`). It returns
a series per point (None = Unknown) and a report of the batches that failed. The
WeatherProvider classes are adapters behind it; this module alone decides which of them a
caller gets and what their failures mean.

Every Trip plan asks the operator-configured source for the latest forecast at each
Checkpoint's ETA, and the Heatmap for its timeline. A driver cannot pick another source.
Missing data is Unknown, never recorded or made-up weather.

Source (`weather_source`), in order:

1. A test override (`core.testing.use_providers(weather=...)`), as is, for either use.
2. WEATHER_PROVIDER=live: Open-Meteo.
   - Checkpoints fall over to NWS for the whole call once Open-Meteo has given up and
     raised WeatherError. They never wait out a 429, so POST /api/plan stays fast.
   - The Heatmap uses Open-Meteo alone, never NWS: a fallback for 400 cells would spend
     NWS's quota on a map layer (decided with the user, ticket 11). It waits out
     Open-Meteo's per-minute limit once (ticket 15): the Heatmap loads in the background,
     so a minute's wait beats grey cells.
3. Otherwise the fixture (WEATHER_FIXTURE_PATH).

Failure (`forecast`):

- Checkpoints are one batch, the whole call. If the source raises WeatherError (both
  Open-Meteo and NWS failed), every point is Unknown.
- Heatmap points go out `HEATMAP_BATCH` at a time, concurrently. A batch that raises
  WeatherError leaves only its own points Unknown; the report says how many failed, so
  the Heatmap service can answer 502 when all did and skip caching when any did.

Any other exception reaches the caller.
"""

import asyncio
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Literal

from django.conf import settings

from core.providers import overrides
from routing.schemas import LatLon
from weather.providers.base import WeatherError, WeatherProvider
from weather.providers.failover import FailoverWeatherProvider
from weather.providers.fixture import FixtureWeatherProvider
from weather.providers.nws import NwsWeatherProvider
from weather.providers.open_meteo import MINUTELY_WAIT_S, OpenMeteoWeatherProvider
from weather.schemas import HourlySeries

Use = Literal["checkpoints", "heatmap"]

HEATMAP_BATCH = 100
"""Heatmap points per `hourly()` call: the unit of partial failure."""


@dataclass(frozen=True)
class FailureReport:
    batches: int
    failed: int

    @property
    def complete(self) -> bool:
        """No batch failed: the answer may be cached."""
        return self.failed == 0

    @property
    def all_failed(self) -> bool:
        """There was at least one batch and every one failed."""
        return self.batches > 0 and self.failed == self.batches


@dataclass(frozen=True)
class Forecast:
    series: list[HourlySeries | None]
    """Aligned with the points; None where the point is Unknown."""
    source: str
    """The name of the source that was asked."""
    report: FailureReport


async def forecast(
    points: Sequence[LatLon],
    *,
    use: Use,
    start_utc: datetime,
    end_utc: datetime,
) -> Forecast:
    weather = weather_source(use)
    batches = _batches(list(points), use)
    results = await asyncio.gather(
        *(weather.hourly(batch, start_utc=start_utc, end_utc=end_utc) for batch in batches),
        return_exceptions=True,
    )
    series: list[HourlySeries | None] = []
    failed = 0
    for batch, result in zip(batches, results, strict=True):
        if isinstance(result, WeatherError):
            failed += 1
            series.extend([None] * len(batch))
        elif isinstance(result, BaseException):
            raise result
        else:
            series.extend(result)
    return Forecast(
        series=series,
        source=weather.name,
        report=FailureReport(batches=len(batches), failed=failed),
    )


def _batches(points: list[LatLon], use: Use) -> list[list[LatLon]]:
    if use == "checkpoints":
        return [points]
    return [points[i : i + HEATMAP_BATCH] for i in range(0, len(points), HEATMAP_BATCH)]


def weather_source(use: Use) -> WeatherProvider:
    """The WeatherProvider for a use (see the module docstring)."""
    if overrides.weather is not None:
        return overrides.weather
    if settings.WEATHER_PROVIDER == "live":
        open_meteo = OpenMeteoWeatherProvider(
            base_url=settings.OPEN_METEO_BASE_URL,
            proxy_token=settings.OPEN_METEO_PROXY_TOKEN,
            rate_limit_wait_s=MINUTELY_WAIT_S if use == "heatmap" else None,
        )
        if use == "checkpoints":
            return FailoverWeatherProvider(open_meteo, NwsWeatherProvider())
        return open_meteo
    path = settings.WEATHER_FIXTURE_PATH
    return FixtureWeatherProvider(path=Path(path) if path else None)
