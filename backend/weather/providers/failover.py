"""A WeatherProvider that asks a fallback only when the primary gives up (ADR-0002).

For Checkpoints the primary is Open-Meteo, which has already retried (0.5 s, 1 s, 2 s)
before it raises `WeatherError`, and the fallback is NWS. The fallback is not asked to fill
the primary's gaps: a None from the primary stays None (Unknown). If the fallback raises
too, the error reaches the Trip plan service, which marks every Checkpoint Unknown.
"""

import logging
from datetime import datetime

from routing.schemas import LatLon
from weather.providers.base import WeatherError, WeatherProvider
from weather.schemas import HourlySeries

logger = logging.getLogger("providers")


class FailoverWeatherProvider:
    def __init__(self, primary: WeatherProvider, fallback: WeatherProvider) -> None:
        self.primary = primary
        self.fallback = fallback
        self.name = f"{primary.name}+{fallback.name}"

    async def hourly(
        self,
        points: list[LatLon],
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
    ) -> list[HourlySeries | None]:
        try:
            return await self.primary.hourly(points, start_utc, end_utc)
        except WeatherError as exc:
            logger.warning(
                "weather fallback: %s failed (%s); asking %s for %d points",
                self.primary.name,
                exc,
                self.fallback.name,
                len(points),
            )
        return await self.fallback.hourly(points, start_utc, end_utc)
