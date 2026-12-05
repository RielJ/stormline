"""NWS `api.weather.gov` responses to HourlySeries (pure; ADR-0002, ADR-0004).

Two responses matter:

- `GET /points/{lat},{lon}` names the forecast grid cell holding the point
  (`properties.gridId`, `gridX`, `gridY`): `parse_point`.
- `GET /gridpoints/{gridId}/{gridX},{gridY}` holds the forecast layers: `parse_gridpoints`.

Each layer is `{"uom": "wmoUnit:...", "values": [{"validTime": "<start>/<ISO duration>",
"value": ...}]}`. The intervals are whole hours (`PT1H` to `PT12H`, sometimes days), and a
layer's unit is converted on its own (`wmoUnit:km_h-1` to mph, `wmoUnit:mm` to inches):

- `windSpeed` (sustained 10 m wind) is held over its interval, so it is the reading at
  every hour stamp inside it, and at the interval's end when no interval starts there.
- `windGust` is held over its interval too; the peak of the hour [H, H+1) is stamped H+1.
- `quantitativePrecipitation` and `snowfallAmount` are amounts for the whole interval,
  spread evenly into hourly rates (an amount over `PT3H` is a third per hour), stamped at
  the end of each hour.
- QPF is the liquid equivalent of all precipitation, melted snow included, so Rain is
  QPF minus the snow's water at a 10:1 ratio, never below zero. NWS has no showers layer;
  Showers is 0 wherever Rain is known.

Stamping at the end of the hour is the convention `HourlySeries` and
`weather.forecast_lookup.conditions_at` expect, so a Checkpoint graded from NWS reads its
values exactly as one graded from Open-Meteo. All layers share one time axis: past a
layer's last interval its values are None, so the Forecast horizon is where the shortest
graded layer ends (the precipitation layers, in the recordings).

The series' `updated_at` is the gridpoint's `properties.updateTime`, the time NWS issued
the forecast: how old an NWS forecast is counts from its issue, not from when it was
fetched.
"""

import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime

from weather.schemas import HourlySeries

PROVIDER_NAME = "nws"
HOUR_S = 3600
SNOW_TO_LIQUID_RATIO = 10.0
"""Inches of snow per inch of water, to take melted snow out of QPF."""

# Unit -> factor to mph.
SPEED_TO_MPH: dict[str, float] = {
    "wmoUnit:km_h-1": 1 / 1.609344,
    "wmoUnit:m_s-1": 3600 / 1609.344,
    "wmoUnit:kn": 1852 / 1609.344,
}
# Unit -> factor to inches.
LENGTH_TO_IN: dict[str, float] = {
    "wmoUnit:mm": 1 / 25.4,
    "wmoUnit:cm": 1 / 2.54,
    "wmoUnit:m": 1 / 0.0254,
}

_DURATION = re.compile(r"^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$")


class NwsParseError(ValueError):
    """The body is not a response the app can read."""


@dataclass(frozen=True)
class GridCell:
    """An NWS forecast grid cell: the forecast office and the cell's x/y."""

    office: str
    x: int
    y: int

    @property
    def path(self) -> str:
        return f"/gridpoints/{self.office}/{self.x},{self.y}"


@dataclass(frozen=True)
class Interval:
    """`hours` whole hours from Unix time `start` (on the hour)."""

    start: int
    hours: int

    def hour_starts(self) -> range:
        return range(self.start, self.start + self.hours * HOUR_S, HOUR_S)

    @property
    def end(self) -> int:
        return self.start + self.hours * HOUR_S


def parse_point(body: object) -> GridCell:
    """The grid cell named by a `/points` response."""
    props = _object(_object(body, "the response").get("properties"), "properties")
    office, x, y = props.get("gridId"), props.get("gridX"), props.get("gridY")
    if not isinstance(office, str) or not office:
        raise NwsParseError("properties.gridId is missing")
    if (
        not isinstance(x, int)
        or isinstance(x, bool)
        or not isinstance(y, int)
        or isinstance(y, bool)
    ):
        raise NwsParseError("properties.gridX/gridY are not integers")
    return GridCell(office=office, x=x, y=y)


def parse_valid_time(raw: object) -> Interval:
    """`2026-12-02T15:00:00+00:00/PT3H` -> Interval(start, 3)."""
    if not isinstance(raw, str) or "/" not in raw:
        raise NwsParseError(f"validTime {raw!r} is not <start>/<duration>")
    start_raw, duration_raw = raw.split("/", 1)
    try:
        start = datetime.fromisoformat(start_raw)
    except ValueError as exc:
        raise NwsParseError(f"validTime start {start_raw!r} is not ISO 8601") from exc
    if start.tzinfo is None:
        raise NwsParseError(f"validTime start {start_raw!r} has no UTC offset")
    start_s = int(start.timestamp())
    if start_s % HOUR_S:
        raise NwsParseError(f"validTime start {start_raw!r} is not on the hour")

    match = _DURATION.match(duration_raw)
    if match is None or duration_raw in {"P", "PT"}:
        raise NwsParseError(f"validTime duration {duration_raw!r} is not ISO 8601")
    days, hours, minutes, seconds = (int(g) if g else 0 for g in match.groups())
    total_s = ((days * 24 + hours) * 60 + minutes) * 60 + seconds
    if total_s <= 0 or total_s % HOUR_S:
        raise NwsParseError(f"validTime duration {duration_raw!r} is not whole hours")
    return Interval(start=start_s, hours=total_s // HOUR_S)


def held_hours(values: list[tuple[Interval, float]]) -> dict[int, float]:
    """A held layer (wind, gust) as {hour start: value}. A value holds for every hour of
    its interval; later intervals win where they overlap."""
    out: dict[int, float] = {}
    for interval, value in values:
        for hour in interval.hour_starts():
            out[hour] = value
    return out


def amount_rates(values: list[tuple[Interval, float]]) -> dict[int, float]:
    """An amount layer (QPF, snowfall) as {hour start: amount per hour}."""
    out: dict[int, float] = {}
    for interval, value in values:
        rate = value / interval.hours
        for hour in interval.hour_starts():
            out[hour] = rate
    return out


def rain_rate(qpf_in: float, snow_in: float) -> float:
    """Rain (in/hr) from liquid-equivalent QPF and snowfall depth, both in/hr."""
    return max(0.0, qpf_in - snow_in / SNOW_TO_LIQUID_RATIO)


def parse_gridpoints(body: object) -> HourlySeries:
    """A `/gridpoints` response as an hourly series stamped like Open-Meteo's."""
    props = _object(_object(body, "the response").get("properties"), "properties")
    wind_values = layer_values(props, "windSpeed", SPEED_TO_MPH)
    wind = held_hours(wind_values)
    gust = held_hours(layer_values(props, "windGust", SPEED_TO_MPH))
    qpf = amount_rates(layer_values(props, "quantitativePrecipitation", LENGTH_TO_IN))
    snow = amount_rates(layer_values(props, "snowfallAmount", LENGTH_TO_IN))

    # The wind reading at the end of the last interval of a run is that interval's value.
    for interval, value in wind_values:
        wind.setdefault(interval.end, value)

    # Hour-start keys of end-stamped layers move to the hour's end.
    stamps = {*wind, *(h + HOUR_S for h in (*gust, *qpf, *snow))}
    if not stamps:
        raise NwsParseError("the forecast has no values")
    first, last = min(stamps), max(stamps)
    times = list(range(first, last + HOUR_S, HOUR_S))

    rain: list[float | None] = []
    showers: list[float | None] = []
    snowfall: list[float | None] = []
    for t in times:
        hour = t - HOUR_S  # the hour [t - 1 h, t) the end-stamped values cover
        q, s = qpf.get(hour), snow.get(hour)
        r = rain_rate(q, s) if q is not None and s is not None else None
        rain.append(r)
        showers.append(0.0 if r is not None else None)
        snowfall.append(s)
    return HourlySeries(
        times=times,
        wind_mph=[wind.get(t) for t in times],
        gust_mph=[gust.get(t - HOUR_S) for t in times],
        rain_in=rain,
        showers_in=showers,
        snowfall_in=snowfall,
        provider=PROVIDER_NAME,
        updated_at=update_time(props),
    )


def update_time(props: Mapping[str, object]) -> datetime | None:
    """The forecast's issue time, `properties.updateTime`, in UTC. None when it is absent
    or unreadable: the provider then uses its fetch time, and the forecast is still graded.
    """
    raw = props.get("updateTime")
    if not isinstance(raw, str):
        return None
    try:
        issued = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if issued.tzinfo is None:
        return None
    return issued.astimezone(UTC)


def layer_values(
    props: Mapping[str, object], name: str, factors: Mapping[str, float]
) -> list[tuple[Interval, float]]:
    """(interval, value converted by its `uom`) for every non-null value of a layer."""
    obj = _object(props.get(name), f"properties.{name}")
    uom = obj.get("uom")
    if not isinstance(uom, str) or uom not in factors:
        raise NwsParseError(f"{name} is in {uom!r}, expected one of {sorted(factors)}")
    factor = factors[uom]
    values = obj.get("values")
    if not isinstance(values, list):
        raise NwsParseError(f"{name}.values is not a list")
    out: list[tuple[Interval, float]] = []
    for entry in values:
        item = _object(entry, f"a {name} value")
        value = item.get("value")
        if value is None:
            continue
        if not isinstance(value, int | float) or isinstance(value, bool):
            raise NwsParseError(f"{name} holds a non-number")
        out.append((parse_valid_time(item.get("validTime")), float(value) * factor))
    return out


def _object(raw: object, what: str) -> dict[str, object]:
    if not isinstance(raw, dict):
        raise NwsParseError(f"{what} is not an object")
    return {str(k): v for k, v in raw.items()}
