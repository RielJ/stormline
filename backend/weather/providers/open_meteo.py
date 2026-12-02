"""Live Open-Meteo provider with NWS fallback (ADR-0002). Filled by ticket 05 (wave 2)."""

from datetime import datetime

import httpx

from routing.schemas import LatLon
from weather.schemas import HourlySeries


class OpenMeteoWeatherProvider:
    name = "open-meteo"

    def __init__(self, base_url: str, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.base_url = base_url
        self.transport = transport

    async def hourly(
        self,
        points: list[LatLon],
        start_utc: datetime | None = None,
        end_utc: datetime | None = None,
    ) -> list[HourlySeries | None]:
        raise NotImplementedError("Live Open-Meteo forecasts arrive with ticket 05")
