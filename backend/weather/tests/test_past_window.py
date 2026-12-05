"""Open-Meteo for a Replay: windows that start in the past, or span past and future.

The provider never clamps the start of a window to "now": `forecast_hours` and
`fetch_window` only clamp the end to the 16-day forecast range, so past hours (served by
Open-Meteo for about 92 days) are asked for as they are.
"""

import asyncio
import json
from datetime import UTC, datetime, timedelta

import pytest
import time_machine

from core import cache
from core.testing import RECORDED_NOW
from routing.schemas import LatLon
from weather.providers.open_meteo import HOUR_S, fetch_window, forecast_hours
from weather.tests.open_meteo_replay import Replay

NOW = RECORDED_NOW  # 2026-12-03T12:00Z


def unix(moment: datetime) -> int:
    return int(moment.timestamp())


def test_a_fully_past_window_is_not_clamped():
    start = NOW - timedelta(days=29, hours=3)
    hours = forecast_hours(start, start + timedelta(hours=6), NOW)

    assert hours[0] == unix(start) // HOUR_S * HOUR_S
    assert hours[-1] == unix(start + timedelta(hours=6))
    assert len(hours) == 7


def test_a_window_spanning_now_keeps_its_past_and_future_hours():
    hours = forecast_hours(NOW - timedelta(hours=5), NOW + timedelta(hours=5), NOW)

    assert hours[0] == unix(NOW - timedelta(hours=5))
    assert hours[-1] == unix(NOW + timedelta(hours=5))
    assert unix(NOW) in hours


def test_the_fetch_window_covers_the_whole_past_days():
    start = datetime(2026, 11, 10, 15, 0, tzinfo=UTC)
    hours = forecast_hours(start, start + timedelta(hours=30), NOW)

    first, last = fetch_window(hours, NOW)
    assert datetime.fromtimestamp(first, UTC) == datetime(2026, 11, 10, 0, 0, tzinfo=UTC)
    assert datetime.fromtimestamp(last, UTC) == datetime(2026, 11, 11, 23, 0, tzinfo=UTC)


@pytest.mark.parametrize("days_back", [1, 29])
def test_a_past_window_is_requested_as_is(days_back):
    cache.clear()
    start = NOW - timedelta(days=days_back)
    replay = Replay()
    point = LatLon(lat=41.7, lon=-88.0)
    with time_machine.travel(NOW, tick=False):
        # The recording holds no hours this far back, so the series is empty; what is under
        # test is the request, which must start on the past day.
        asyncio.run(replay.provider().hourly([point], start, start + timedelta(hours=6)))
    cache.clear()

    [request] = replay.requests
    body = json.loads(request.content)
    assert body["start_hour"] == [start.strftime("%Y-%m-%dT00:00")]
    assert body["end_hour"] == [start.strftime("%Y-%m-%dT23:00")]
