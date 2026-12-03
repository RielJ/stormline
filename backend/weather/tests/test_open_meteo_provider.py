"""Live Open-Meteo WeatherProvider, driven through `hourly()` by httpx.MockTransport.

No test calls Open-Meteo. `Replay` answers each POST from the recording in
weather/tests/fixtures/open_meteo/woodridge-denver.json: every requested location gets the
recorded location nearest to it, cut to the requested hours, the way Open-Meteo would.
"""

import asyncio
import json
import logging
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
import time_machine

from core import cache
from core.http import plan_context
from core.testing import RECORDED_NOW, plan_request, routing_fixture, use_providers
from routing.schemas import LatLon
from trip_plan.schemas import PlanRequest
from trip_plan.service import build_trip_plan
from weather.providers.base import WeatherError
from weather.providers.open_meteo import OpenMeteoWeatherProvider

FIXTURES = Path(__file__).parent / "fixtures" / "open_meteo"
RECORDING = json.loads((FIXTURES / "woodridge-denver.json").read_text(encoding="utf-8"))
RECORDED_REQUEST = json.loads((FIXTURES / "woodridge-denver.request.json").read_text("utf-8"))
RECORDED_CELLS = list(zip(RECORDED_REQUEST["latitude"], RECORDED_REQUEST["longitude"], strict=True))
START = datetime(2026, 12, 3, 13, tzinfo=UTC)
END = datetime(2026, 12, 4, 18, tzinfo=UTC)
WINDOW_HOURS = 30
BASE_URL = "https://open-meteo.example.test"


def _unix(iso_hour: str) -> int:
    return int(datetime.fromisoformat(iso_hour).replace(tzinfo=UTC).timestamp())


def recorded_answer(body: dict[str, Any]) -> Any:
    """What Open-Meteo would answer, built from the recording."""
    first, last = _unix(body["start_hour"][0]), _unix(body["end_hour"][0])
    out = []
    for lat, lon in zip(body["latitude"], body["longitude"], strict=True):
        i = min(
            range(len(RECORDED_CELLS)),
            key=lambda k: max(abs(RECORDED_CELLS[k][0] - lat), abs(RECORDED_CELLS[k][1] - lon)),
        )
        item = json.loads(json.dumps(RECORDING[i]))
        hourly = item["hourly"]
        keep = [j for j, t in enumerate(hourly["time"]) if first <= t <= last]
        item["hourly"] = {name: [values[j] for j in keep] for name, values in hourly.items()}
        item["latitude"], item["longitude"] = lat, lon
        out.append(item)
    return out[0] if len(out) == 1 else out


class Replay:
    """MockTransport handler: keeps every request; answers from the recording unless the
    next scripted status says otherwise."""

    def __init__(self, statuses: list[int] | None = None) -> None:
        self.requests: list[httpx.Request] = []
        self.statuses = list(statuses or [])

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        if self.statuses:
            status = self.statuses.pop(0)
            if status != 200:
                return httpx.Response(status, json={"error": True, "reason": f"scripted {status}"})
        return httpx.Response(200, json=recorded_answer(json.loads(request.content)))

    @property
    def bodies(self) -> list[dict[str, Any]]:
        return [json.loads(r.content) for r in self.requests]

    def provider(self, **kwargs: Any) -> OpenMeteoWeatherProvider:
        return OpenMeteoWeatherProvider(BASE_URL, transport=httpx.MockTransport(self), **kwargs)


class Sleeps:
    def __init__(self) -> None:
        self.delays: list[float] = []

    async def __call__(self, delay: float) -> None:
        self.delays.append(delay)


@pytest.fixture(autouse=True)
def frozen_clean_cache():
    with time_machine.travel(RECORDED_NOW, tick=False):
        cache.clear()
        yield
        cache.clear()


def hourly(provider: OpenMeteoWeatherProvider, points: list[LatLon], start=START, end=END):
    return asyncio.run(provider.hourly(points, start, end))


def route_points() -> list[LatLon]:
    return [LatLon(lat=lat, lon=lon) for lat, lon in RECORDED_CELLS]


def grid(n: int) -> list[LatLon]:
    """n points in distinct 0.1° cells around the recorded route."""
    return [LatLon(lat=40.0 + (i // 40) * 0.1, lon=-100.0 + (i % 40) * 0.1) for i in range(n)]


# ---------------------------------------------------------------- request


def test_one_post_asks_for_mph_inch_and_unix_time_at_the_base_url():
    replay = Replay()
    hourly(replay.provider(), route_points())

    [request] = replay.requests
    assert request.method == "POST"
    assert str(request.url) == f"{BASE_URL}/v1/forecast"
    assert json.loads(request.content) == RECORDED_REQUEST


def test_the_base_url_comes_from_settings(settings):
    from core.providers import heatmap_weather_provider

    settings.WEATHER_PROVIDER = "live"
    settings.OPEN_METEO_BASE_URL = "https://proxy.example.test/"
    # The Heatmap's provider is Open-Meteo alone; Checkpoints wrap it with the NWS fallback
    # (test_failover_provider.py).
    provider = heatmap_weather_provider("live")

    assert isinstance(provider, OpenMeteoWeatherProvider)
    assert provider.base_url == "https://proxy.example.test"


def test_points_are_rounded_to_cells_and_deduplicated():
    replay = Replay()
    points = [
        LatLon(lat=41.74, lon=-88.08),  # -> (41.7, -88.1)
        LatLon(lat=41.66, lon=-88.12),  # same cell
        LatLon(lat=39.74, lon=-104.99),  # -> (39.7, -105.0)
    ]
    series = hourly(replay.provider(), points)

    [body] = replay.bodies
    assert body["latitude"] == [41.7, 39.7]
    assert body["longitude"] == [-88.1, -105.0]
    assert series[0] == series[1]
    assert series[0] != series[2]


def test_series_cover_the_window_and_match_the_recording():
    series = hourly(Replay().provider(), route_points())

    assert len(series) == 12
    for s, raw in zip(series, RECORDING, strict=True):
        assert s is not None
        assert s.provider == "open-meteo"
        assert s.times == raw["hourly"]["time"]
        assert len(s.times) == WINDOW_HOURS
        assert s.snowfall_in == raw["hourly"]["snowfall"]
        assert s.wind_mph == raw["hourly"]["wind_speed_10m"]


def test_the_window_is_widened_to_whole_hours():
    replay = Replay()
    hourly(
        replay.provider(),
        route_points()[:1],
        start=START + timedelta(minutes=40),
        end=START + timedelta(hours=2, minutes=5),
    )

    [body] = replay.bodies
    assert body["start_hour"] == ["2026-12-03T13:00"]
    assert body["end_hour"] == ["2026-12-03T16:00"]


def test_the_window_is_clamped_to_the_forecast_range():
    replay = Replay()
    # Now is 2026-12-03T12:00Z, so the last hour Open-Meteo serves is 2026-12-18T23:00Z.
    hourly(
        replay.provider(),
        route_points()[:1],
        start=datetime(2026, 12, 18, 20, tzinfo=UTC),
        end=datetime(2026, 12, 25, tzinfo=UTC),
    )

    [body] = replay.bodies
    assert body["end_hour"] == ["2026-12-18T23:00"]


def test_a_window_past_the_forecast_range_makes_no_request():
    replay = Replay()
    series = hourly(
        replay.provider(),
        route_points()[:2],
        start=datetime(2026, 12, 20, tzinfo=UTC),
        end=datetime(2026, 12, 21, tzinfo=UTC),
    )

    assert series == [None, None]
    assert replay.requests == []


def test_no_points_makes_no_request():
    replay = Replay()
    assert hourly(replay.provider(), []) == []
    assert replay.requests == []


# ---------------------------------------------------------------- batching


def test_many_points_are_split_into_batches():
    replay = Replay()
    points = grid(250)
    series = hourly(replay.provider(batch_size=100), points)

    assert [len(b["latitude"]) for b in replay.bodies] == [100, 100, 50]
    sent = [
        (lat, lon)
        for b in replay.bodies
        for lat, lon in zip(b["latitude"], b["longitude"], strict=True)
    ]
    assert sent == [(round(p.lat, 1), round(p.lon, 1)) for p in points]
    assert all(s is not None and len(s.times) == WINDOW_HOURS for s in series)


def test_a_heatmap_sized_batch_of_400_cells_over_49_hours_takes_4_posts():
    replay = Replay()
    series = hourly(replay.provider(), grid(400), start=START, end=START + timedelta(hours=48))

    assert [len(b["latitude"]) for b in replay.bodies] == [100, 100, 100, 100]
    # The recording ends at 2026-12-04T18:00, so the replay answers 30 of the 49 hours;
    # the rest are None (Unknown), as when Open-Meteo leaves hours out.
    assert all(s is not None and len(s.times) == 49 for s in series)
    assert series[0] is not None and series[0].wind_mph[29] is not None
    assert series[0].wind_mph[30] is None


# ---------------------------------------------------------------- cache


def test_a_repeated_call_makes_no_request():
    replay = Replay()
    first = hourly(replay.provider(), route_points())
    second = hourly(replay.provider(), route_points())  # a new provider, as per request

    assert len(replay.requests) == 1
    assert second == first


def test_a_narrower_window_and_nearby_points_are_served_from_the_cache():
    replay = Replay()
    hourly(replay.provider(), route_points())
    nearby = [LatLon(lat=p.lat + 0.04, lon=p.lon - 0.04) for p in route_points()]
    series = hourly(replay.provider(), nearby, start=START + timedelta(hours=5), end=END)

    assert len(replay.requests) == 1
    assert series[0] is not None and len(series[0].times) == WINDOW_HOURS - 5


def test_only_cells_missing_an_hour_are_fetched():
    replay = Replay()
    points = route_points()
    hourly(replay.provider(), points[:6])
    hourly(replay.provider(), points)

    assert [len(b["latitude"]) for b in replay.bodies] == [6, 6]
    assert replay.bodies[1]["latitude"] == RECORDED_REQUEST["latitude"][6:]


def test_entries_expire_after_an_hour():
    replay = Replay()
    provider = replay.provider()
    hourly(provider, route_points()[:1])
    with time_machine.travel(RECORDED_NOW + timedelta(minutes=59), tick=False):
        hourly(provider, route_points()[:1])
    assert len(replay.requests) == 1
    with time_machine.travel(RECORDED_NOW + timedelta(minutes=61), tick=False):
        hourly(provider, route_points()[:1])
    assert len(replay.requests) == 2


def test_the_cache_key_holds_the_provider_cell_and_hour():
    provider = Replay().provider()
    key = provider._key((41.7, -88.1), 1796302800)

    assert key == cache.cache_key("weather-hour", "open-meteo", 41.7, -88.1, 1796302800)
    assert key != provider._key((41.7, -88.1), 1796302800 + 3600)
    assert key != provider._key((41.8, -88.1), 1796302800)


# ---------------------------------------------------------------- retries


@pytest.mark.parametrize("failures", [[429], [503], [500, 502], [429, 503, 500]])
def test_429_and_5xx_are_retried_with_backoff(failures):
    replay = Replay(statuses=failures)
    sleeps = Sleeps()
    series = hourly(replay.provider(sleep=sleeps), route_points())

    assert len(replay.requests) == len(failures) + 1
    assert sleeps.delays == [0.5, 1.0, 2.0][: len(failures)]
    assert all(s is not None for s in series)


def test_it_gives_up_after_three_retries():
    replay = Replay(statuses=[503, 429, 500, 503])
    sleeps = Sleeps()

    with pytest.raises(WeatherError, match=r"HTTP 503\): scripted 503"):
        hourly(replay.provider(sleep=sleeps), route_points())

    assert len(replay.requests) == 4
    assert sleeps.delays == [0.5, 1.0, 2.0]


def test_a_400_is_not_retried():
    body = json.loads((FIXTURES / "error-end-hour-out-of-range.json").read_text("utf-8"))
    requests: list[httpx.Request] = []

    def respond(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(400, json=body)

    provider = OpenMeteoWeatherProvider(BASE_URL, transport=httpx.MockTransport(respond))
    with pytest.raises(WeatherError, match="end_hour' is out of allowed range"):
        hourly(provider, route_points())
    assert len(requests) == 1


def test_connection_errors_are_retried_but_timeouts_are_not():
    calls: list[str] = []

    def failing(exc: Callable[[httpx.Request], Exception]):
        def respond(request: httpx.Request) -> httpx.Response:
            calls.append(request.url.path)
            raise exc(request)

        return respond

    sleeps = Sleeps()
    provider = OpenMeteoWeatherProvider(
        BASE_URL,
        transport=httpx.MockTransport(failing(lambda r: httpx.ConnectError("down", request=r))),
        sleep=sleeps,
    )
    with pytest.raises(WeatherError, match="Could not reach Open-Meteo"):
        hourly(provider, route_points())
    assert len(calls) == 4 and sleeps.delays == [0.5, 1.0, 2.0]

    calls.clear()
    provider = OpenMeteoWeatherProvider(
        BASE_URL,
        transport=httpx.MockTransport(failing(lambda r: httpx.ReadTimeout("slow", request=r))),
        sleep=Sleeps(),
    )
    with pytest.raises(WeatherError, match="did not answer in time"):
        hourly(provider, route_points())
    assert len(calls) == 1


def test_an_unreadable_forecast_is_a_weather_error():
    def respond(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=[{"hourly": {}}])

    provider = OpenMeteoWeatherProvider(BASE_URL, transport=httpx.MockTransport(respond))
    with pytest.raises(WeatherError, match="could not read"):
        hourly(provider, route_points()[:1])


def test_a_failed_batch_fails_the_call_but_good_batches_stay_cached():
    replay = Replay(statuses=[200, 503, 503, 503, 503])
    with pytest.raises(WeatherError):
        hourly(replay.provider(batch_size=6, sleep=Sleeps()), route_points())

    replay.statuses = []
    replay.requests.clear()
    hourly(replay.provider(batch_size=6), route_points())
    assert [len(b["latitude"]) for b in replay.bodies] == [6]


# ---------------------------------------------------------------- logging


def _provider_records(caplog) -> list[logging.LogRecord]:
    return [r for r in caplog.records if r.name == "providers"]


def test_each_call_logs_provider_latency_status_cache_hit_and_plan_id(caplog):
    replay = Replay(statuses=[429])
    with caplog.at_level(logging.INFO, logger="providers"), plan_context("plan-abc"):
        hourly(replay.provider(sleep=Sleeps()), route_points())
        hourly(replay.provider(), route_points())

    records = _provider_records(caplog)
    assert [(r.provider, r.status, r.cache_hit, r.plan_id) for r in records] == [  # type: ignore[attr-defined]
        ("open_meteo", 429, False, "plan-abc"),
        ("open_meteo", 200, False, "plan-abc"),
        ("open_meteo", "cached", True, "plan-abc"),
    ]
    assert all(isinstance(r.latency_ms, float) for r in records)  # type: ignore[attr-defined]
    messages = [r.getMessage() for r in records]
    assert "locations=12 attempt=1" in messages[0]
    assert "locations=12 attempt=2" in messages[1]
    assert "cells=12/12" in messages[2]
    assert all("plan_id=plan-abc" in m for m in messages)


def test_httpx_stays_quiet_at_info():
    assert logging.getLogger("httpx").getEffectiveLevel() == logging.WARNING


# ---------------------------------------------------------------- Trip plan


def test_a_trip_plan_grades_checkpoints_from_the_live_provider():
    replay = Replay()
    req = PlanRequest.model_validate(plan_request())
    with use_providers(routing=routing_fixture(), weather=replay.provider()):
        plan = asyncio.run(build_trip_plan(req, now=RECORDED_NOW))

    checkpoints = [cp for route in plan.routes for cp in route.checkpoints]
    # One hourly() call: every Checkpoint of every Route, deduplicated into 0.1° cells and
    # split into POSTs of at most 100 cells, all for the same window.
    sent = [len(b["latitude"]) for b in replay.bodies]
    assert len(sent) == -(-sum(sent) // 100)
    assert sum(sent) < len(checkpoints)
    assert len({(b["start_hour"][0], b["end_hour"][0]) for b in replay.bodies}) == 1
    graded = [cp for cp in checkpoints if cp.risk_level != "unknown"]
    assert len(graded) > len(checkpoints) // 2
    # Rain is forecast along the route on the recorded day. (Denver's snow ends before the
    # truck arrives the next morning.)
    assert any(cp.rain_in and cp.rain_in > 0 for cp in graded)
