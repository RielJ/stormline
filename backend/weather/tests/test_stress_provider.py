"""The Stress scenario's WeatherProvider: the recorded storm, shifted onto the Trip."""

import asyncio
import json
from datetime import UTC, datetime, timedelta

import pytest
from django.test import override_settings

from core.testing import use_providers, weather_fixture
from routing.schemas import LatLon
from weather.forecast import weather_source
from weather.forecast_lookup import conditions_at
from weather.providers.stress import (
    STORM,
    STORM_ANCHOR_UTC,
    STORMS_DIR,
    StressWeatherProvider,
    load_storm,
)
from weather.schemas import HourlySeries
from weather.stress_shift import shift_series, storm_offset_s

STERLING_CO = LatLon(lat=40.62, lon=-103.21)  # on I-76, in the storm
HONOLULU = LatLon(lat=21.31, lon=-157.86)  # far outside the recording


def series(times: list[int]) -> HourlySeries:
    n = len(times)
    return HourlySeries(
        times=times,
        wind_mph=[float(i) for i in range(n)],
        gust_mph=[None] * n,
        rain_in=[0.1] * n,
        showers_in=[0.0] * n,
        snowfall_in=[0.0] * n,
        provider="open-meteo",
    )


def hourly(provider: StressWeatherProvider, points: list[LatLon]) -> list[HourlySeries | None]:
    return asyncio.run(provider.hourly(points))


# ---------------------------------------------------------------- pure shift


def test_offset_lands_the_anchor_on_the_departure_to_the_second():
    anchor = datetime(2019, 3, 12, 14, 30, tzinfo=UTC)
    depart = datetime(2026, 12, 3, 14, 7, 30, tzinfo=UTC)

    offset = storm_offset_s(depart, anchor)

    assert anchor + timedelta(seconds=offset) == depart


def test_shift_moves_every_time_and_keeps_the_values():
    original = series([0, 3600, 7200])

    shifted = shift_series(original, 90, provider="stress")

    assert shifted.times == [90, 3690, 7290]
    assert shifted.wind_mph == original.wind_mph
    assert shifted.rain_in == original.rain_in
    assert shifted.provider == "stress"
    assert original.times == [0, 3600, 7200]


# ---------------------------------------------------------------- the recording


def test_the_recording_is_raw_hrrr_historical_forecasts():
    request = json.loads((STORMS_DIR / f"{STORM}.request.json").read_text())

    assert request["url"].startswith("https://historical-forecast-api.open-meteo.com/")
    assert request["query"]["models"] == "gfs_hrrr"
    assert request["query"]["wind_speed_unit"] == "mph"
    assert request["query"]["precipitation_unit"] == "inch"
    assert request["query"]["timeformat"] == "unixtime"
    # Every location parsed through the live provider's parser.
    assert len(load_storm().series) == len(request["locations"])


def test_the_storm_peak_falls_within_departure_plus_48_hours():
    recording = load_storm()
    peak_wind, peak_at = max(
        (wind, t)
        for s in recording.series.values()
        for t, wind in zip(s.times, s.wind_mph, strict=True)
        if wind is not None
    )

    assert peak_wind >= 45  # No Travel for a load over 30,000 lb (ADR-0005)
    after_departure = datetime.fromtimestamp(peak_at, UTC) - STORM_ANCHOR_UTC
    assert timedelta(0) <= after_departure <= timedelta(hours=48)


# ---------------------------------------------------------------- replay


def test_replays_the_recorded_cell_shifted_onto_the_departure():
    depart = datetime(2026, 12, 3, 14, 0, tzinfo=UTC)
    provider = StressWeatherProvider(depart_utc=depart)

    [got] = hourly(provider, [STERLING_CO])

    recorded = load_storm().series_at(STERLING_CO)
    assert got is not None and recorded is not None
    assert got.provider == "stress"
    assert got.wind_mph == recorded.wind_mph
    offset = int((depart - STORM_ANCHOR_UTC).total_seconds())
    assert got.times == [t + offset for t in recorded.times]
    assert provider.calls == [[STERLING_CO]]


def test_a_point_outside_the_recording_is_unknown():
    provider = StressWeatherProvider(depart_utc=datetime(2026, 12, 3, 14, 0, tzinfo=UTC))

    assert hourly(provider, [HONOLULU, STERLING_CO])[0] is None


@pytest.mark.parametrize(
    "depart",
    [
        datetime(2026, 12, 3, 14, 0, tzinfo=UTC),
        datetime(2027, 7, 19, 3, 37, tzinfo=UTC),
        datetime(2025, 1, 1, 0, 0, 59, tzinfo=UTC),
    ],
)
def test_the_same_trip_hour_reads_the_same_storm_for_any_departure(depart):
    [got] = hourly(StressWeatherProvider(depart_utc=depart), [STERLING_CO])
    recorded = load_storm().series_at(STERLING_CO)

    for after in (timedelta(hours=20), timedelta(hours=22, minutes=40), timedelta(hours=30)):
        assert conditions_at(got, depart + after) == conditions_at(
            recorded, STORM_ANCHOR_UTC + after
        )
        assert conditions_at(got, depart + after) is not None


# ---------------------------------------------------------------- registry


@override_settings(WEATHER_PROVIDER="live")
def test_the_stress_scenario_ignores_the_live_setting_and_test_overrides():
    depart = datetime(2026, 12, 3, 14, 0, tzinfo=UTC)

    with use_providers(weather=weather_fixture()):
        stress = weather_source("checkpoints", "stress", depart)
        heatmap = weather_source("heatmap", "stress", depart)

    assert isinstance(stress, StressWeatherProvider)
    assert isinstance(heatmap, StressWeatherProvider)
    assert stress.depart_utc == depart


def test_the_stress_scenario_needs_the_departure():
    with pytest.raises(ValueError, match="Departure"):
        weather_source("checkpoints", "stress")
