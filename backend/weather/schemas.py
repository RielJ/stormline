"""Weather shapes (ADR-0002, ADR-0004)."""

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class ConditionValues(BaseModel):
    """Forecast values at one Checkpoint's ETA, in mph and in/hr (ADR-0004)."""

    model_config = ConfigDict(frozen=True)

    wind_mph: float = Field(description="Sustained 10 m wind")
    rain_in: float = Field(description="Rain + showers per hour")
    snow_in: float = Field(description="Snowfall depth per hour")
    gust_mph: float | None = Field(default=None, description="Information only")


class HourlySeries(BaseModel):
    """Hourly forecast for one location. Each value list is aligned with `times`; a value
    may be None when the provider has no data for that hour.

    Open-Meteo stamps accumulated values (rain, showers, snowfall) at the END of the hour,
    so the value stamped H+1 covers [H, H+1) (ADR-0004)."""

    times: list[int] = Field(description="Unix seconds (UTC), hourly, ascending")
    wind_mph: list[float | None]
    gust_mph: list[float | None]
    rain_in: list[float | None]
    showers_in: list[float | None]
    snowfall_in: list[float | None]
    provider: str = Field(default="unknown", description="e.g. open-meteo, nws, fixture")
    updated_at: datetime | None = Field(
        default=None,
        description="How old the forecast is: NWS's issue time (`updateTime`); for Open-Meteo "
        "and the fixture, when this backend fetched it (the oldest hour, for a series built "
        "from cached hours). Set by every provider; None only before a provider sets it.",
    )
