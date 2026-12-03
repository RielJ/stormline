"""Live NWS WeatherProvider, driven through `hourly()` by the recorded responses.

Values are checked through the provider interface (and `conditions_at`, which grades
Checkpoints), not by calling the parser on raw HTTP bodies.
"""

import asyncio
import logging
from datetime import UTC, datetime, timedelta

import httpx
import pytest
import time_machine

from core import cache
from core.http import plan_context
from routing.schemas import LatLon
from weather.forecast_lookup import conditions_at
from weather.providers.nws import DEFAULT_BASE_URL, USER_AGENT, NwsWeatherProvider
from weather.schemas import HourlySeries
from weather.tests.nws_replay import NWS_BASE_URL, NWS_RECORDED_AT, NwsReplay

WOODRIDGE = LatLon(lat=41.747, lon=-88.0503)
NORTH_PLATTE = LatLon(lat=41.1239, lon=-100.7654)
DENVER = LatLon(lat=39.7392, lon=-104.9903)
TORONTO = LatLon(lat=43.6532, lon=-79.3832)

MPH_PER_KMH = 1 / 1.609344
IN_PER_MM = 1 / 25.4


@pytest.fixture(autouse=True)
def frozen_clean_cache():
    with time_machine.travel(NWS_RECORDED_AT, tick=False):
        cache.clear()
        yield
        cache.clear()


def hourly(provider: NwsWeatherProvider, points: list[LatLon]) -> list[HourlySeries | None]:
    return asyncio.run(provider.hourly(points))


def utc(iso: str) -> datetime:
    return datetime.fromisoformat(iso).replace(tzinfo=UTC)


def at(series: HourlySeries | None, field: str, iso: str) -> float | None:
    """The value of `field` stamped at `iso` (UTC)."""
    assert series is not None
    i = series.times.index(int(utc(iso).timestamp()))
    value: float | None = getattr(series, field)[i]
    return value


# ---------------------------------------------------------------- requests


def test_requests_send_the_identifying_user_agent_and_geojson_accept():
    replay = NwsReplay()
    hourly(replay.provider(), [WOODRIDGE])

    assert replay.paths == ["/points/41.747,-88.0503", "/gridpoints/LOT/62,66"]
    for request in replay.requests:
        assert request.headers["user-agent"] == USER_AGENT
        assert request.headers["accept"] == "application/geo+json"
        assert request.url.host == "nws.example.test"


def test_the_defaults_are_api_weather_gov_and_the_project_user_agent():
    provider = NwsWeatherProvider()
    assert provider.base_url == DEFAULT_BASE_URL == "https://api.weather.gov"
    assert USER_AGENT == "(spotter-truck-routing, https://github.com/RielJ/spotter-truck-routing)"


def test_the_user_agent_comes_from_the_nws_user_agent_setting(settings):
    """NWS asks for a contact in the User-Agent; a deploy can set its own (ticket 15)."""
    settings.NWS_USER_AGENT = "(truck-routing-staging, ops@example.com)"
    replay = NwsReplay()
    hourly(replay.provider(), [WOODRIDGE])

    assert {r.headers["user-agent"] for r in replay.requests} == {
        "(truck-routing-staging, ops@example.com)"
    }


def test_points_are_sent_with_at_most_4_decimals():
    replay = NwsReplay()
    hourly(replay.provider(), [LatLon(lat=41.123912345, lon=-100.765449999)])

    assert replay.points_paths() == ["/points/41.1239,-100.7654"]


def test_checkpoints_sharing_a_grid_cell_are_fetched_once():
    replay = NwsReplay()
    # Five points around Woodridge and three around Denver: two grid cells.
    near_woodridge = [LatLon(lat=41.7 + i * 0.01, lon=-88.0) for i in range(5)]
    near_denver = [LatLon(lat=39.7, lon=-105.0 + i * 0.01) for i in range(3)]
    series = hourly(replay.provider(), [*near_woodridge, *near_denver, near_woodridge[0]])

    assert len(replay.points_paths()) == 8  # the repeated point is asked once
    assert sorted(replay.grid_paths()) == ["/gridpoints/BOU/63,62", "/gridpoints/LOT/62,66"]
    assert all(s == series[0] for s in series[:5])
    assert all(s == series[5] for s in series[5:8])
    assert series[0] != series[5]
    assert series[8] == series[0]


def test_at_most_4_requests_run_at_once():
    replay = NwsReplay(delay_s=0.01)
    points = [LatLon(lat=40.0 + i * 0.01, lon=-95.0) for i in range(20)]
    hourly(replay.provider(), points)

    assert len(replay.points_paths()) == 20
    assert replay.peak_in_flight == 4


def test_no_points_makes_no_request():
    replay = NwsReplay()
    assert hourly(replay.provider(), []) == []
    assert replay.requests == []


# ---------------------------------------------------------------- conversion


def test_held_wind_is_expanded_to_hours_and_converted_from_km_h_to_mph():
    [series] = hourly(NwsReplay().provider(), [NORTH_PLATTE])

    assert series is not None and series.provider == "nws"
    # windSpeed 2026-12-03T13:00/PT3H = 22.224 km/h: held at 13:00, 14:00 and 15:00.
    for hour in ("13", "14", "15"):
        assert at(series, "wind_mph", f"2026-12-03T{hour}:00") == pytest.approx(
            22.224 * MPH_PER_KMH
        )
    # 2026-12-03T16:00/PT1H = 24.076 km/h.
    assert at(series, "wind_mph", "2026-12-03T16:00") == pytest.approx(24.076 * MPH_PER_KMH)


def test_gust_is_held_and_stamped_at_the_end_of_each_hour():
    [series] = hourly(NwsReplay().provider(), [NORTH_PLATTE])

    # windGust 2026-12-02T17:00/PT3H = 11.112 km/h covers the hours ending 18:00-20:00.
    assert at(series, "gust_mph", "2026-12-02T17:00") is None
    for hour in ("18", "19", "20"):
        assert at(series, "gust_mph", f"2026-12-02T{hour}:00") == pytest.approx(
            11.112 * MPH_PER_KMH
        )


def test_an_amount_spreads_evenly_over_its_interval_as_an_hourly_rate_in_inches():
    [series] = hourly(NwsReplay().provider(), [NORTH_PLATTE])

    # quantitativePrecipitation 2026-12-03T12:00/PT6H = 8.382 mm, no snow: 1.397 mm/h of
    # rain in each hour, stamped at the hours' ends, 13:00 to 18:00.
    rate = 8.382 / 6 * IN_PER_MM
    for hour in ("13", "14", "15", "16", "17", "18"):
        assert at(series, "rain_in", f"2026-12-03T{hour}:00") == pytest.approx(rate)
        assert at(series, "showers_in", f"2026-12-03T{hour}:00") == 0.0
        assert at(series, "snowfall_in", f"2026-12-03T{hour}:00") == 0.0
    assert at(series, "rain_in", "2026-12-03T19:00") == pytest.approx(3.556 / 6 * IN_PER_MM)

    values = conditions_at(series, utc("2026-12-03T14:30"))
    assert values is not None
    assert values.rain_in == pytest.approx(rate)
    assert values.wind_mph == pytest.approx(22.224 * MPH_PER_KMH)
    assert values.snow_in == 0.0


def test_rain_is_liquid_precipitation_minus_melted_snow_at_10_to_1():
    [series] = hourly(NwsReplay().provider(), [DENVER])

    # 2026-12-06T00:00/PT6H: QPF 4.826 mm, snowfall 35.56 mm (3.556 mm of water).
    for hour in ("01", "06"):
        stamp = f"2026-12-06T{hour}:00"
        assert at(series, "snowfall_in", stamp) == pytest.approx(35.56 / 6 * IN_PER_MM)
        assert at(series, "rain_in", stamp) == pytest.approx((4.826 - 3.556) / 6 * IN_PER_MM)
    # 2026-12-06T06:00/PT6H: QPF 5.08 mm, snowfall 68.58 mm: all of it snow, no rain.
    for hour in ("07", "12"):
        stamp = f"2026-12-06T{hour}:00"
        assert at(series, "snowfall_in", stamp) == pytest.approx(68.58 / 6 * IN_PER_MM)
        assert at(series, "rain_in", stamp) == 0.0

    values = conditions_at(series, utc("2026-12-06T08:15"))
    assert values is not None
    assert values.snow_in == pytest.approx(0.45)
    assert values.rain_in == 0.0


def test_the_forecast_horizon_follows_the_precipitation_layers():
    [woodridge, denver] = hourly(NwsReplay().provider(), [WOODRIDGE, DENVER])

    # LOT's QPF and snowfall end at 2026-12-06T00:00 (last interval 2026-12-05T18:00/PT6H);
    # its wind runs to 2026-12-10.
    assert conditions_at(woodridge, utc("2026-12-05T23:30")) is not None
    assert conditions_at(woodridge, utc("2026-12-06T00:30")) is None
    assert at(woodridge, "wind_mph", "2026-12-06T01:00") is not None
    assert at(woodridge, "rain_in", "2026-12-06T01:00") is None
    # BOU's precipitation runs to 2026-12-10.
    assert conditions_at(denver, utc("2026-12-08T12:30")) is not None
    assert conditions_at(woodridge, utc("2026-12-08T12:30")) is None


# ---------------------------------------------------------------- Unknown


def test_a_point_nws_does_not_cover_is_none_and_the_rest_still_get_forecasts():
    replay = NwsReplay()
    toronto, woodridge = hourly(replay.provider(), [TORONTO, WOODRIDGE])

    assert toronto is None
    assert woodridge is not None
    assert "/points/43.6532,-79.3832" in replay.paths


def test_a_failed_grid_fetch_is_none_for_its_points_only():
    replay = NwsReplay(failing_grids={"LOT/62,66"})
    woodridge, denver = hourly(replay.provider(), [WOODRIDGE, DENVER])

    assert woodridge is None
    assert denver is not None


@pytest.mark.parametrize(
    ("points_body", "grid_body"),
    [
        ({"properties": {}}, None),
        (None, {"properties": {"windSpeed": {"uom": "wmoUnit:furlong", "values": []}}}),
    ],
)
def test_a_response_the_app_cannot_read_is_none(points_body, grid_body):
    replay = NwsReplay()

    def respond(request: httpx.Request) -> httpx.Response:
        is_points = request.url.path.startswith("/points/")
        body = points_body if is_points else grid_body
        if body is None:
            return replay.answer(request.url.path)
        return httpx.Response(200, json=body)

    provider = NwsWeatherProvider(NWS_BASE_URL, transport=httpx.MockTransport(respond))
    assert hourly(provider, [DENVER]) == [None]


# ---------------------------------------------------------------- cache


def test_a_repeated_call_makes_no_request():
    replay = NwsReplay()
    first = hourly(replay.provider(), [WOODRIDGE, TORONTO, DENVER])
    count = len(replay.requests)
    second = hourly(replay.provider(), [WOODRIDGE, TORONTO, DENVER])

    assert len(replay.requests) == count
    assert second == first


def test_the_point_to_grid_mapping_outlives_the_forecast_cache():
    replay = NwsReplay()
    hourly(replay.provider(), [WOODRIDGE])
    replay.requests.clear()

    with time_machine.travel(NWS_RECORDED_AT + timedelta(hours=2), tick=False):
        hourly(replay.provider(), [WOODRIDGE])

    assert replay.paths == ["/gridpoints/LOT/62,66"]


# ---------------------------------------------------------------- logging


def test_each_call_logs_provider_status_cache_hit_and_plan_id(caplog):
    replay = NwsReplay()
    with caplog.at_level(logging.INFO, logger="providers"), plan_context("plan-nws"):
        hourly(replay.provider(), [WOODRIDGE, TORONTO])
        hourly(replay.provider(), [WOODRIDGE])

    records = [r for r in caplog.records if r.name == "providers"]
    summary = [(r.provider, r.status, r.cache_hit, r.plan_id) for r in records]
    assert ("nws", 200, False, "plan-nws") in summary
    assert ("nws", 404, False, "plan-nws") in summary
    assert summary[-1] == ("nws", "cached", True, "plan-nws")
    assert all(isinstance(r.latency_ms, float) for r in records)
