"""`HourlySeries.updated_at`: how old each provider's forecast is (ticket 11).

- NWS: the gridpoint's issue time (`properties.updateTime`), never the fetch time.
- Open-Meteo and the fixture: the time this backend fetched the series. A cache hit keeps
  the original fetch time, and entries cached before fetch times were stored are not read.
"""

import asyncio
import copy
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
import time_machine

from core import cache
from core.testing import RECORDED_NOW
from routing.schemas import LatLon
from weather.nws_parse import parse_gridpoints
from weather.providers.fixture import FixtureWeatherProvider
from weather.providers.nws import GRID_NAMESPACE
from weather.providers.open_meteo import CACHE_NAMESPACE
from weather.schemas import HourlySeries
from weather.tests.nws_replay import GRIDPOINTS, NWS_RECORDED_AT, NwsReplay
from weather.tests.open_meteo_replay import END, RECORDED_CELLS, START, Replay

WOODRIDGE = LatLon(lat=41.747, lon=-88.0503)
DENVER = LatLon(lat=39.7392, lon=-104.9903)
# properties.updateTime in fixtures/nws/gridpoints-*.json.
WOODRIDGE_ISSUED = datetime(2026, 12, 2, 21, 35, 58, tzinfo=UTC)
DENVER_ISSUED = datetime(2026, 12, 2, 19, 38, 38, tzinfo=UTC)


@pytest.fixture(autouse=True)
def clean_cache():
    cache.clear()
    yield
    cache.clear()


def route_points() -> list[LatLon]:
    return [LatLon(lat=lat, lon=lon) for lat, lon in RECORDED_CELLS]


def updated(series: list[HourlySeries | None]) -> list[datetime | None]:
    return [s.updated_at if s else None for s in series]


# ---------------------------------------------------------------- NWS


def test_an_nws_series_reports_its_update_time_not_its_fetch_time():
    with time_machine.travel(NWS_RECORDED_AT, tick=False):
        series = asyncio.run(NwsReplay().provider().hourly([WOODRIDGE, DENVER]))

    assert updated(series) == [WOODRIDGE_ISSUED, DENVER_ISSUED]
    assert NWS_RECORDED_AT not in updated(series)


def test_a_cached_nws_series_keeps_its_update_time():
    replay = NwsReplay()
    provider = replay.provider()
    with time_machine.travel(NWS_RECORDED_AT, tick=False):
        asyncio.run(provider.hourly([WOODRIDGE]))
    with time_machine.travel(NWS_RECORDED_AT + timedelta(minutes=30), tick=False):
        [series] = asyncio.run(provider.hourly([WOODRIDGE]))

    assert len(replay.grid_paths()) == 1, "the second call was a cache hit"
    assert series is not None and series.updated_at == WOODRIDGE_ISSUED


def test_an_nws_gridpoint_without_an_update_time_reports_its_fetch_time():
    body = copy.deepcopy(GRIDPOINTS["woodridge"])
    del body["properties"]["updateTime"]
    assert parse_gridpoints(body).updated_at is None

    class NoUpdateTime(NwsReplay):
        def answer(self, path: str) -> httpx.Response:
            if path.startswith("/gridpoints/"):
                return httpx.Response(200, json=body)
            return super().answer(path)

    with time_machine.travel(NWS_RECORDED_AT, tick=False):
        [series] = asyncio.run(NoUpdateTime().provider().hourly([WOODRIDGE]))
    assert series is not None and series.updated_at == NWS_RECORDED_AT


def test_nws_grid_entries_cached_without_an_update_time_are_never_read():
    old_key = cache.cache_key("nws-grid", "LOT", 62, 66)
    assert GRID_NAMESPACE != "nws-grid"
    assert not cache.cache_key(GRID_NAMESPACE, "LOT", 62, 66).startswith("nws-grid:")

    replay = NwsReplay()
    with time_machine.travel(NWS_RECORDED_AT, tick=False):
        stale = parse_gridpoints(GRIDPOINTS["woodridge"]).model_dump(exclude={"updated_at"})
        asyncio.run(cache.set_many({old_key: stale}, 3600))
        [series] = asyncio.run(replay.provider().hourly([WOODRIDGE]))

    assert replay.grid_paths() == ["/gridpoints/LOT/62,66"]
    assert series is not None and series.updated_at == WOODRIDGE_ISSUED


# ---------------------------------------------------------------- Open-Meteo


def test_an_open_meteo_series_reports_its_fetch_time():
    with time_machine.travel(RECORDED_NOW, tick=False):
        series = asyncio.run(Replay().provider().hourly(route_points(), START, END))

    assert series and set(updated(series)) == {RECORDED_NOW}


def test_an_open_meteo_cache_hit_reports_the_original_fetch_time():
    replay = Replay()
    provider = replay.provider()
    with time_machine.travel(RECORDED_NOW, tick=False):
        asyncio.run(provider.hourly(route_points(), START, END))
    later = RECORDED_NOW + timedelta(minutes=40)
    with time_machine.travel(later, tick=False):
        series = asyncio.run(provider.hourly(route_points(), START, END))

    assert len(replay.requests) == 1, "the second call was a cache hit"
    assert set(updated(series)) == {RECORDED_NOW}


def test_a_series_built_from_hours_fetched_at_different_times_reports_the_oldest():
    replay = Replay()
    provider = replay.provider()
    [cell] = route_points()[:1]
    # START's UTC day (12-03) is fetched first, then 12-04 twenty minutes later.
    next_day = datetime(2026, 12, 4, 2, tzinfo=UTC)
    with time_machine.travel(RECORDED_NOW, tick=False):
        asyncio.run(provider.hourly([cell], START, START + timedelta(hours=3)))
    later = RECORDED_NOW + timedelta(minutes=20)
    with time_machine.travel(later, tick=False):
        [second] = asyncio.run(provider.hourly([cell], next_day, next_day + timedelta(hours=3)))
    assert second is not None and second.updated_at == later

    with time_machine.travel(later + timedelta(minutes=5), tick=False):
        [mixed] = asyncio.run(provider.hourly([cell], START, next_day + timedelta(hours=3)))
    assert len(replay.requests) == 2, "every hour of the last call was cached"
    assert mixed is not None and mixed.updated_at == RECORDED_NOW


def test_open_meteo_entries_in_older_cache_layouts_are_never_read():
    # v1: an hour's values without a fetch time. v2: one hour with its fetch time.
    replay = Replay()
    provider = replay.provider()
    [cell] = route_points()[:1]
    rounded = (round(cell.lat, 1) + 0.0, round(cell.lon, 1) + 0.0)
    hour = int(START.timestamp())
    day = hour // 86400 * 86400
    v1 = cache.cache_key("weather-hour", provider.name, rounded[0], rounded[1], hour)
    v2 = cache.cache_key("weather-hour-v2", provider.name, rounded[0], rounded[1], hour)
    assert CACHE_NAMESPACE not in ("weather-hour", "weather-hour-v2")
    assert provider._key(rounded, day) not in (v1, v2)

    with time_machine.travel(RECORDED_NOW, tick=False):
        old = {v1: [1.0, 2.0, 0.0, 0.0, 0.0], v2: {"at": 0, "v": [1.0, 2.0, 0.0, 0.0, 0.0]}}
        asyncio.run(cache.set_many(old, 3600))
        [series] = asyncio.run(provider.hourly([cell], START, START + timedelta(hours=1)))

    assert len(replay.requests) == 1
    assert series is not None and series.updated_at == RECORDED_NOW


# ---------------------------------------------------------------- fixture


def test_a_fixture_series_reports_the_time_it_was_read(tmp_path: Path):
    path = tmp_path / "weather.json"
    path.write_text(
        json.dumps(
            {
                "default": {
                    "times": [0, 3600],
                    "wind_mph": [1, 1],
                    "gust_mph": [1, 1],
                    "rain_in": [0, 0],
                    "showers_in": [0, 0],
                    "snowfall_in": [0, 0],
                    "provider": "fixture",
                }
            }
        )
    )
    provider = FixtureWeatherProvider(path=path)
    with time_machine.travel(RECORDED_NOW, tick=False):
        [first] = asyncio.run(provider.hourly([WOODRIDGE]))
    later = RECORDED_NOW + timedelta(minutes=10)
    with time_machine.travel(later, tick=False):
        [second] = asyncio.run(provider.hourly([WOODRIDGE]))

    assert first is not None and first.updated_at == RECORDED_NOW
    assert second is not None and second.updated_at == later
