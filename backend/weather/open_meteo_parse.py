"""Open-Meteo forecast responses to HourlySeries (pure; ADR-0002, ADR-0004).

The live provider asks `/v1/forecast` for these hourly variables, with
`wind_speed_unit=mph`, `precipitation_unit=inch` and `timeformat=unixtime`:

- `wind_speed_10m`: sustained 10 m wind, an instant reading at its timestamp (mph).
- `wind_gusts_10m`: the maximum of the preceding hour (mph).
- `rain`, `showers`: sums of the preceding hour (inch).
- `snowfall`: snow depth of the preceding hour. Open-Meteo gives centimetres of snow and
  divides by 2.54 under `precipitation_unit=inch`, so the value is inches of snow, not water
  equivalent.

Open-Meteo stamps the preceding-hour values at the END of the hour, which is the
convention `HourlySeries` and `weather.forecast_lookup.conditions_at` expect, so the values
are copied as they are.

A response for one location is a JSON object; for several it is a list in request order.
"""

from collections.abc import Mapping, Sequence
from itertools import pairwise
from typing import Any

from weather.schemas import HourlySeries

PROVIDER_NAME = "open-meteo"

# Open-Meteo variable -> HourlySeries field.
HOURLY_VARIABLES: dict[str, str] = {
    "wind_speed_10m": "wind_mph",
    "wind_gusts_10m": "gust_mph",
    "rain": "rain_in",
    "showers": "showers_in",
    "snowfall": "snowfall_in",
}

# What `hourly_units` must say for each variable under mph and inch.
EXPECTED_UNITS: dict[str, str] = {
    "time": "unixtime",
    "wind_speed_10m": "mp/h",
    "wind_gusts_10m": "mp/h",
    "rain": "inch",
    "showers": "inch",
    "snowfall": "inch",
}

# One cached forecast hour: the values in HOURLY_VARIABLES order.
HourValues = tuple[float | None, ...]
EMPTY_HOUR: HourValues = (None,) * len(HOURLY_VARIABLES)


class OpenMeteoParseError(ValueError):
    """The body is not a forecast the app can read."""


def parse_forecast(body: Any, expected_locations: int) -> list[HourlySeries]:
    """One HourlySeries per requested location, in request order."""
    items = [body] if isinstance(body, dict) else body
    if not isinstance(items, list):
        raise OpenMeteoParseError("the forecast is neither an object nor a list")
    if len(items) != expected_locations:
        raise OpenMeteoParseError(f"expected {expected_locations} locations, got {len(items)}")
    return [_parse_location(item) for item in items]


def error_reason(body: Any) -> str | None:
    """Open-Meteo's `{"error": true, "reason": ...}` message, or None."""
    if isinstance(body, dict) and body.get("error"):
        reason = body.get("reason")
        if isinstance(reason, str) and reason:
            return reason
    return None


def hour_values(series: HourlySeries) -> dict[int, HourValues]:
    """Split a series into per-hour values keyed by Unix time (the cache entries)."""
    columns = [getattr(series, field) for field in HOURLY_VARIABLES.values()]
    return {t: tuple(col[i] for col in columns) for i, t in enumerate(series.times)}


def series_from_hours(
    times: Sequence[int], hours: Mapping[int, Sequence[float | None]]
) -> HourlySeries:
    """Rebuild a series for `times` from per-hour values; an absent hour is all None."""
    rows = [tuple(hours.get(t, EMPTY_HOUR)) for t in times]
    fields = list(HOURLY_VARIABLES.values())
    columns = {field: [row[i] for row in rows] for i, field in enumerate(fields)}
    return HourlySeries(
        times=list(times),
        wind_mph=columns["wind_mph"],
        gust_mph=columns["gust_mph"],
        rain_in=columns["rain_in"],
        showers_in=columns["showers_in"],
        snowfall_in=columns["snowfall_in"],
        provider=PROVIDER_NAME,
    )


def _parse_location(item: Any) -> HourlySeries:
    if not isinstance(item, dict):
        raise OpenMeteoParseError("a location is not an object")
    hourly = item.get("hourly")
    units = item.get("hourly_units")
    if not isinstance(hourly, dict) or not isinstance(units, dict):
        raise OpenMeteoParseError("a location has no hourly data")
    for variable, unit in EXPECTED_UNITS.items():
        if units.get(variable) != unit:
            raise OpenMeteoParseError(
                f"{variable} is in {units.get(variable)!r}, expected {unit!r}"
            )

    times = _times(hourly.get("time"))
    columns: dict[str, list[float | None]] = {}
    for variable, field in HOURLY_VARIABLES.items():
        values = _values(hourly.get(variable), variable)
        if len(values) != len(times):
            raise OpenMeteoParseError(f"{variable} has {len(values)} values for {len(times)} hours")
        columns[field] = values
    return HourlySeries(
        times=times,
        wind_mph=columns["wind_mph"],
        gust_mph=columns["gust_mph"],
        rain_in=columns["rain_in"],
        showers_in=columns["showers_in"],
        snowfall_in=columns["snowfall_in"],
        provider=PROVIDER_NAME,
    )


def _times(raw: Any) -> list[int]:
    if not isinstance(raw, list) or not all(
        isinstance(t, int) and not isinstance(t, bool) for t in raw
    ):
        raise OpenMeteoParseError("hourly.time is not a list of Unix seconds")
    if any(b <= a for a, b in pairwise(raw)):
        raise OpenMeteoParseError("hourly.time is not ascending")
    return list(raw)


def _values(raw: Any, variable: str) -> list[float | None]:
    if not isinstance(raw, list):
        raise OpenMeteoParseError(f"hourly.{variable} is missing")
    out: list[float | None] = []
    for v in raw:
        if v is None:
            out.append(None)
        elif isinstance(v, int | float) and not isinstance(v, bool):
            out.append(float(v))
        else:
            raise OpenMeteoParseError(f"hourly.{variable} holds a non-number")
    return out
