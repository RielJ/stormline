"""WeatherProvider interface (ADR-0002)."""

from datetime import datetime
from typing import Protocol

from routing.schemas import LatLon
from weather.schemas import HourlySeries


class WeatherError(Exception):
    """A weather source gave up. `weather.forecast` decides what that means for each use."""


class WeatherProvider(Protocol):
    name: str

    async def hourly(
        self,
        points: list[LatLon],
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
    ) -> list[HourlySeries | None]:
        """Hourly series for each point, aligned with `points`. None where no provider has
        data (the Checkpoint becomes Unknown). `start_utc`/`end_utc` bound the hours needed.
        """
        ...
