"""Open-Meteo parser against the recorded responses (weather/tests/fixtures/open_meteo)."""

import copy
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from weather.forecast_lookup import conditions_at
from weather.open_meteo_parse import (
    OpenMeteoParseError,
    error_reason,
    hour_values,
    parse_forecast,
    series_from_hours,
)

FIXTURES = Path(__file__).parent / "fixtures" / "open_meteo"
FIRST_HOUR = int(datetime(2026, 12, 3, 13, tzinfo=UTC).timestamp())
DENVER = 11  # index of (39.7, -105.0) in woodridge-denver.request.json


def _load(name: str) -> Any:
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def test_a_batch_parses_to_one_series_per_location_in_request_order():
    body = _load("woodridge-denver.json")
    series = parse_forecast(body, expected_locations=12)

    assert len(series) == 12
    for s, raw in zip(series, body, strict=True):
        assert s.provider == "open-meteo"
        assert s.times[0] == FIRST_HOUR
        assert len(s.times) == 30
        assert all(b - a == 3600 for a, b in zip(s.times, s.times[1:], strict=False))
        assert s.wind_mph == raw["hourly"]["wind_speed_10m"]
        assert s.gust_mph == raw["hourly"]["wind_gusts_10m"]
        assert s.rain_in == raw["hourly"]["rain"]
        assert s.showers_in == raw["hourly"]["showers"]
        assert s.snowfall_in == raw["hourly"]["snowfall"]
    # The recording holds rain on the Illinois end and snow at Denver.
    assert sum(series[0].rain_in) > 0.1  # type: ignore[arg-type]
    assert max(series[DENVER].snowfall_in) == pytest.approx(1.02)  # type: ignore[type-var]


def test_a_single_location_is_an_object_not_a_list():
    body = _load("vail-pass-single.json")
    assert isinstance(body, dict)

    [series] = parse_forecast(body, expected_locations=1)

    assert series.times[0] == FIRST_HOUR
    assert series.snowfall_in == body["hourly"]["snowfall"]


def test_conditions_at_reads_the_end_of_hour_stamp():
    """An ETA inside [H, H+1) takes rain and snow stamped H+1 and wind between H and H+1."""
    [series] = parse_forecast(_load("woodridge-denver.json")[DENVER : DENVER + 1], 1)
    eta = datetime.fromtimestamp(FIRST_HOUR + 30 * 60, UTC)  # 13:30 UTC

    values = conditions_at(series, eta)

    assert values is not None
    assert values.snow_in == series.snowfall_in[1]
    assert values.rain_in == pytest.approx(series.rain_in[1] + series.showers_in[1])  # type: ignore[operator]
    assert values.gust_mph == series.gust_mph[1]
    assert values.wind_mph == pytest.approx((series.wind_mph[0] + series.wind_mph[1]) / 2)  # type: ignore[operator]


def test_null_values_stay_none():
    body = copy.deepcopy(_load("vail-pass-single.json"))
    body["hourly"]["snowfall"][3] = None

    [series] = parse_forecast(body, 1)

    assert series.snowfall_in[3] is None


@pytest.mark.parametrize(
    ("variable", "unit"),
    [("snowfall", "cm"), ("rain", "mm"), ("wind_speed_10m", "km/h"), ("time", "iso8601")],
)
def test_unexpected_units_are_rejected(variable, unit):
    body = copy.deepcopy(_load("vail-pass-single.json"))
    body["hourly_units"][variable] = unit

    with pytest.raises(OpenMeteoParseError, match=variable):
        parse_forecast(body, 1)


def test_a_location_count_mismatch_is_rejected():
    with pytest.raises(OpenMeteoParseError, match="expected 3 locations, got 12"):
        parse_forecast(_load("woodridge-denver.json"), 3)


def test_mismatched_lengths_are_rejected():
    body = copy.deepcopy(_load("vail-pass-single.json"))
    body["hourly"]["rain"].pop()

    with pytest.raises(OpenMeteoParseError, match="rain has 29 values for 30 hours"):
        parse_forecast(body, 1)


def test_the_error_body_gives_its_reason():
    body = _load("error-end-hour-out-of-range.json")

    assert error_reason(body) == (
        "Parameter 'end_hour' is out of allowed range from 2026-08-31 to 2026-12-17"
    )
    assert error_reason(_load("vail-pass-single.json")) is None


def test_hour_values_round_trip_into_a_series():
    [series] = parse_forecast(_load("vail-pass-single.json"), 1)
    hours = hour_values(series)

    rebuilt = series_from_hours(series.times, hours)
    assert rebuilt == series

    # An hour with no entry becomes all None.
    gap = series_from_hours([*series.times, series.times[-1] + 3600], hours)
    assert gap.wind_mph[-1] is None and gap.snowfall_in[-1] is None
