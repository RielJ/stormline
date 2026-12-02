"""Forecast-hour lookup at an ETA (pure; ADR-0004).

For an ETA inside the forecast hour [H, H+1):

- rain, showers, snowfall and gust use the value stamped H+1, because Open-Meteo stamps
  each hour's totals and peak at the end of that hour;
- sustained wind is a reading at its timestamp, so it is interpolated linearly between
  the values stamped H and H+1.

H and H+1 are consecutive entries of `series.times`, which are Unix seconds. Unix time has
no daylight-saving jumps, so a trip across a DST change reads the right hours without any
time zone arithmetic, and series aligned to half-hour offsets work the same way.

The result is None (the Checkpoint is Unknown) when the ETA is outside the series, past
the Forecast horizon, or when a value needed for grading is missing. A missing gust is
allowed: gust is information only.
"""

from bisect import bisect_right
from datetime import datetime

from weather.schemas import ConditionValues, HourlySeries


def conditions_at(series: HourlySeries | None, eta_utc: datetime) -> ConditionValues | None:
    if series is None:
        return None
    times = series.times
    n = min(
        len(times),
        len(series.wind_mph),
        len(series.gust_mph),
        len(series.rain_in),
        len(series.showers_in),
        len(series.snowfall_in),
    )
    eta = eta_utc.timestamp()
    # h: the last timestamp at or before the ETA; the hour [times[h], times[h + 1]).
    h = bisect_right(times, eta, 0, n) - 1
    if h < 0 or h + 1 >= n:
        return None
    end = h + 1

    wind = _wind_between(series.wind_mph[h], series.wind_mph[end], times[h], times[end], eta)
    rain, showers = series.rain_in[end], series.showers_in[end]
    snow = series.snowfall_in[end]
    if wind is None or rain is None or showers is None or snow is None:
        return None
    return ConditionValues(
        wind_mph=wind,
        rain_in=rain + showers,
        snow_in=snow,
        gust_mph=series.gust_mph[end],
    )


def _wind_between(
    start: float | None, end: float | None, t_start: int, t_end: int, eta: float
) -> float | None:
    """Sustained wind interpolated at `eta`; an ETA exactly on H needs only H's value."""
    if start is None:
        return None
    if eta == t_start:
        return start
    if end is None:
        return None
    share = (eta - t_start) / (t_end - t_start)
    return start + (end - start) * share
