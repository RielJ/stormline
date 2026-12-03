"""Edge cases of the NWS parser the recordings do not hold. The recorded values are
checked through the provider in test_nws_provider.py."""

from datetime import UTC, datetime
from typing import Any

import pytest

from weather.nws_parse import NwsParseError, parse_gridpoints, parse_valid_time, rain_rate

T0 = int(datetime(2026, 12, 3, 12, tzinfo=UTC).timestamp())
H = 3600


@pytest.mark.parametrize(
    ("raw", "hours"),
    [
        ("2026-12-03T12:00:00+00:00/PT1H", 1),
        ("2026-12-03T12:00:00+00:00/PT12H", 12),
        ("2026-12-03T12:00:00+00:00/P1D", 24),
        ("2026-12-03T12:00:00+00:00/P1DT6H", 30),
        ("2026-12-03T06:00:00-06:00/PT90M", None),
        ("2026-12-03T12:30:00+00:00/PT1H", None),
        ("2026-12-03T12:00:00/PT1H", None),
        ("2026-12-03T12:00:00+00:00/P", None),
        ("2026-12-03T12:00:00+00:00", None),
    ],
)
def test_valid_times_must_be_whole_hours(raw, hours):
    if hours is None:
        with pytest.raises(NwsParseError):
            parse_valid_time(raw)
    else:
        interval = parse_valid_time(raw)
        assert (interval.start, interval.hours) == (T0, hours)


def _grid(**layers: tuple[str, list[tuple[str, float | None]]]) -> dict[str, Any]:
    base: dict[str, tuple[str, list[tuple[str, float | None]]]] = {
        "windSpeed": ("wmoUnit:km_h-1", [("2026-12-03T12:00:00+00:00/PT2H", 16.09344)]),
        "windGust": ("wmoUnit:km_h-1", [("2026-12-03T12:00:00+00:00/PT2H", 32.18688)]),
        "quantitativePrecipitation": ("wmoUnit:mm", [("2026-12-03T12:00:00+00:00/PT2H", 5.08)]),
        "snowfallAmount": ("wmoUnit:mm", [("2026-12-03T12:00:00+00:00/PT2H", 0)]),
    }
    base.update(layers)
    return {
        "properties": {
            name: {"uom": uom, "values": [{"validTime": t, "value": v} for t, v in values]}
            for name, (uom, values) in base.items()
        }
    }


def test_other_wmo_units_are_converted():
    series = parse_gridpoints(
        _grid(
            windSpeed=("wmoUnit:m_s-1", [("2026-12-03T12:00:00+00:00/PT2H", 10)]),
            windGust=("wmoUnit:kn", [("2026-12-03T12:00:00+00:00/PT2H", 10)]),
            quantitativePrecipitation=("wmoUnit:cm", [("2026-12-03T12:00:00+00:00/PT2H", 2.54)]),
        )
    )
    assert series.times == [T0, T0 + H, T0 + 2 * H]
    assert series.wind_mph == pytest.approx([22.369, 22.369, 22.369], abs=1e-3)
    assert series.gust_mph[1:] == pytest.approx([11.508, 11.508], abs=1e-3)
    assert series.rain_in[1:] == pytest.approx([0.5, 0.5])


def test_an_unknown_unit_is_an_error():
    with pytest.raises(NwsParseError, match="furlong"):
        parse_gridpoints(_grid(windSpeed=("wmoUnit:furlong", [])))


def test_null_values_leave_their_hours_unknown():
    series = parse_gridpoints(
        _grid(quantitativePrecipitation=("wmoUnit:mm", [("2026-12-03T12:00:00+00:00/PT2H", None)]))
    )
    assert series.rain_in == [None, None, None]
    assert series.showers_in == [None, None, None]
    assert series.snowfall_in == [None, 0.0, 0.0]


def test_rain_never_goes_below_zero():
    assert rain_rate(0.1, 0.5) == pytest.approx(0.05)
    assert rain_rate(0.1, 2.0) == 0.0
