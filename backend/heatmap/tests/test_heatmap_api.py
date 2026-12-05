"""API seam: GET /api/heatmap/{plan_id} with fixture providers.

`fixtures/steady-wind-hourly-rain.json` gives every point the same series: 38 mph wind
every hour and rain that changes each hour. Checkpoints and cells therefore always read
the same series, whatever the cell size, and only the forecast-hour lookup and the Risk
and Load rules decide whether they agree.
"""

import asyncio
import json
from collections.abc import Iterable
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import pytest
import time_machine
from ninja.responses import NinjaJSONEncoder

from core import cache
from core.providers import overrides
from core.testing import (
    RECORDED_NOW,
    plan_request,
    routing_fixture,
    use_providers,
    weather_fixture,
)
from heatmap.grid import Cell, Grid, corridor_grid
from heatmap.schemas import HeatmapResponse
from risk.schemas import RISK_SCORE
from routing.tomtom_parse import parse_tomtom_routes
from trip_plan.service import rebuild_trip_plan
from weather.providers.base import WeatherError
from weather.providers.open_meteo import MINUTELY_WAIT_S, OpenMeteoWeatherProvider
from weather.tests import open_meteo_replay

WEATHER = Path(__file__).parent / "fixtures" / "steady-wind-hourly-rain.json"
HOUR = 3600


@pytest.fixture
def frozen():
    with time_machine.travel(RECORDED_NOW, tick=False) as traveller:
        yield traveller


def post_plan(client: Any, **overrides: Any) -> Any:
    response = client.post("/api/plan", plan_request(**overrides), content_type="application/json")
    assert response.status_code == 200, response.content
    return response.json()


def get_heatmap(client: Any, plan_id: str) -> Any:
    return client.get(f"/api/heatmap/{plan_id}")


def plan_and_heatmap(client: Any, **overrides: Any) -> tuple[Any, Any]:
    with use_providers(routing=routing_fixture(), weather=weather_fixture(WEATHER)):
        plan = post_plan(client, **overrides)
        response = get_heatmap(client, plan["plan_id"])
    assert response.status_code == 200, response.content
    return plan, response.json()


def grid_of(heatmap: Any) -> Grid:
    cells = heatmap["cells"]
    return Grid(
        cell_deg=heatmap["cell_deg"],
        cells=[Cell(lat=c["lat"], lon=c["lon"]) for c in cells],
        bbox=tuple(heatmap["bbox"]),
    )


def test_heatmap_has_49_hours_and_at_most_400_cells(client, frozen):
    plan, heatmap = plan_and_heatmap(client)

    HeatmapResponse.model_validate(heatmap)
    assert len(heatmap["hours"]) == 49
    depart = int(datetime.fromisoformat("2026-12-03T14:00:00+00:00").timestamp())
    assert heatmap["hours"] == [depart + h * HOUR for h in range(49)]
    assert 0 < len(heatmap["cells"]) <= 400
    assert len(heatmap["risk"]) == 49
    assert all(len(row) == len(heatmap["cells"]) for row in heatmap["risk"])
    assert {v for row in heatmap["risk"] for v in row} <= {-1, 0, 1, 2, 3, 4}
    assert heatmap["provider"] == "fixture"
    # The demo trip's three Routes need more than 400 quarter-degree cells.
    assert heatmap["cell_deg"] > 0.25
    west, south, east, north = heatmap["bbox"]
    assert all(west < c["lon"] < east and south < c["lat"] < north for c in heatmap["cells"])
    # Every Checkpoint of every Route lies in a Corridor cell.
    grid = grid_of(heatmap)
    for route in plan["routes"]:
        for cp in route["checkpoints"]:
            lon, lat = cp["position"]
            assert grid.cell_index_of(lat, lon) is not None


@pytest.mark.parametrize(
    "departure_local",
    [
        "2026-12-01T08:00",  # fully past
        "2026-12-03T05:00",  # starts 1 h ago, runs on past now
        "2026-11-05T08:00",  # 28 days ago
    ],
)
def test_heatmap_for_a_past_departure_covers_49_hours_from_it(client, frozen, departure_local):
    plan, heatmap = plan_and_heatmap(client, departure_local=departure_local)

    HeatmapResponse.model_validate(heatmap)
    assert plan["forecast"]["replay"] is True
    depart = int(
        datetime.fromisoformat(departure_local)
        .replace(tzinfo=ZoneInfo("America/Chicago"))
        .timestamp()
    )
    assert heatmap["hours"] == [depart + h * HOUR for h in range(49)]
    assert 0 < len(heatmap["cells"]) <= 400
    assert all(len(row) == len(heatmap["cells"]) for row in heatmap["risk"])


def test_grid_matches_the_recorded_routes(client, frozen):
    _, heatmap = plan_and_heatmap(client)

    body = (routing_fixture().fixture_dir / "woodridge-denver.json").read_text()
    routes = parse_tomtom_routes(json.loads(body))
    expected = corridor_grid([r.polyline for r in routes])
    assert heatmap["cell_deg"] == expected.cell_deg
    assert len(heatmap["cells"]) == len(expected.cells)


@pytest.mark.parametrize("load_lb", [42000, 20000])
@pytest.mark.parametrize("departure_local", ["2026-12-03T08:00", "2026-12-03T08:30"])
def test_checkpoint_and_the_cell_under_it_agree_for_the_same_hour(
    client, frozen, load_lb, departure_local
):
    plan, heatmap = plan_and_heatmap(client, load_lb=load_lb, departure_local=departure_local)
    grid = grid_of(heatmap)
    hours = heatmap["hours"]

    compared = set()
    for route in plan["routes"]:
        for cp in route["checkpoints"]:
            eta = int(datetime.fromisoformat(cp["eta_utc"]).timestamp())
            # The Slider hour whose moment falls in the same forecast hour as the ETA.
            h = next((h for h, t in enumerate(hours) if t // HOUR == eta // HOUR), None)
            if h is None:
                continue
            lon, lat = cp["position"]
            cell = grid.cell_index_of(lat, lon)
            assert cp["risk_level"] != "unknown"
            assert heatmap["risk"][h][cell] == RISK_SCORE[cp["risk_level"]], (cp, h)
            compared.add(cp["risk_level"])

    # The fixture's hourly rain makes several levels appear, so the check is not trivial.
    assert len(compared) >= 2
    # The Load rule applies to cells too: 38 mph is Severe only above 40,000 lb.
    flat = {v for row in heatmap["risk"] for v in row}
    if load_lb > 40000:
        assert RISK_SCORE["high"] not in flat
    else:
        assert RISK_SCORE["high"] in flat


def test_plan_id_rebuilds_on_an_instance_with_an_empty_cache(client, frozen):
    plan, first = plan_and_heatmap(client)

    # A fresh "instance": new provider objects and nothing cached.
    routing = routing_fixture()
    with use_providers(routing=routing, weather=weather_fixture(WEATHER)):
        cache.clear()
        response = get_heatmap(client, plan["plan_id"])
        assert routing.calls, "the Routes were rebuilt from the plan_id"
        cache.clear()
        rebuilt = asyncio.run(rebuild_trip_plan(plan["plan_id"]))

    assert response.status_code == 200
    assert response.json() == first
    # Through the API's JSON encoder, which writes datetimes to the millisecond.
    assert json.loads(json.dumps(rebuilt.model_dump(), cls=NinjaJSONEncoder)) == plan


def test_plan_id_still_works_after_the_departure(client, frozen):
    plan, _ = plan_and_heatmap(client)

    frozen.shift(timedelta(days=2))
    with use_providers(routing=routing_fixture(), weather=weather_fixture(WEATHER)):
        response = get_heatmap(client, plan["plan_id"])

    assert response.status_code == 200, response.content


@pytest.mark.parametrize("plan_id", ["nonsense", "abc:def:ghi"])
def test_invalid_plan_id_is_400(client, frozen, plan_id):
    with use_providers(routing=routing_fixture(), weather=weather_fixture(WEATHER)):
        response = get_heatmap(client, plan_id)

    assert response.status_code == 400
    assert response.json()["code"] == "invalid_plan_id"


def test_tampered_plan_id_is_400(client, frozen):
    with use_providers(routing=routing_fixture(), weather=weather_fixture(WEATHER)):
        plan_id = post_plan(client)["plan_id"]
        tampered = plan_id[:-2] + ("AA" if not plan_id.endswith("AA") else "BB")
        response = get_heatmap(client, tampered)

    assert response.status_code == 400
    assert response.json()["code"] == "invalid_plan_id"


class FailingBatches:
    """Fixture weather where the batches at `fail` (call order) raise WeatherError."""

    name = "flaky"

    def __init__(self, fail: Iterable[int]) -> None:
        self.inner = weather_fixture(WEATHER)
        self.fail = set(fail)
        self.calls = 0

    async def hourly(self, points, start_utc=None, end_utc=None):
        index = self.calls
        self.calls += 1
        if index in self.fail:
            raise WeatherError("down")
        return await self.inner.hourly(points, start_utc, end_utc)


def test_a_failed_batch_leaves_its_cells_unknown_and_is_not_cached(client, frozen):
    with use_providers(routing=routing_fixture(), weather=weather_fixture(WEATHER)):
        plan_id = post_plan(client)["plan_id"]

    flaky = FailingBatches(fail={1})
    with use_providers(routing=routing_fixture(), weather=flaky):
        response = get_heatmap(client, plan_id)
        heatmap = response.json()
        assert response.status_code == 200
        n = len(heatmap["cells"])
        assert n > 100 and flaky.calls == -(-n // 100)
        for row in heatmap["risk"]:
            assert all(v == -1 for v in row[100:200])
            assert all(v >= 0 for v in row[:100])

        # Not cached: the next request asks the weather source again.
        again = get_heatmap(client, plan_id)
        assert again.status_code == 200
        assert flaky.calls == 2 * -(-n // 100)


def test_every_batch_failing_is_502(client, frozen):
    with use_providers(routing=routing_fixture(), weather=weather_fixture(WEATHER)):
        plan_id = post_plan(client)["plan_id"]

    with use_providers(routing=routing_fixture(), weather=FailingBatches(fail=range(100))):
        response = get_heatmap(client, plan_id)

    assert response.status_code == 502
    assert response.json()["code"] == "provider_failed"


def test_complete_heatmap_is_cached(client, frozen):
    with use_providers(routing=routing_fixture(), weather=weather_fixture(WEATHER)):
        plan_id = post_plan(client)["plan_id"]
        first = get_heatmap(client, plan_id).json()
        # Weather now fails and Routes are gone, but the cached answer is served.
        overrides.weather = FailingBatches(fail=range(100))
        overrides.routing = routing_fixture(Path("/nonexistent"))
        second = get_heatmap(client, plan_id)

    assert second.status_code == 200
    assert second.json() == first


def test_heatmap_is_rate_limited_per_ip(client, frozen):
    with use_providers(routing=routing_fixture(), weather=weather_fixture(WEATHER)):
        plan_id = post_plan(client)["plan_id"]
        statuses = [get_heatmap(client, plan_id).status_code for _ in range(61)]

    assert statuses[:60] == [200] * 60
    assert statuses[60] == 429


# ---------------------------------------------------------------- Open-Meteo limits (ticket 15)

MINUTELY_429 = {
    "error": True,
    "reason": "Minutely API request limit exceeded. Please try again in one minute.",
}


class OpenMeteoLimitingShortBatches:
    """Open-Meteo through a fake transport: while `limited`, it answers 429 (minutely) to
    every POST of fewer than 100 locations, the corridor's last batch; all else is replayed."""

    def __init__(self) -> None:
        self.limited = True
        self.statuses: list[int] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        if self.limited and len(body["latitude"]) < 100:
            self.statuses.append(429)
            return httpx.Response(429, json=MINUTELY_429)
        self.statuses.append(200)
        return httpx.Response(200, json=open_meteo_replay.recorded_answer(body))

    def provider(self, sleeps: open_meteo_replay.Sleeps) -> OpenMeteoWeatherProvider:
        return OpenMeteoWeatherProvider(
            open_meteo_replay.BASE_URL,
            transport=httpx.MockTransport(self),
            sleep=sleeps,
            rate_limit_wait_s=MINUTELY_WAIT_S,
            jitter=lambda: 1.0,
        )


def test_a_rate_limited_batch_is_unknown_never_low_and_is_not_cached(client):
    with time_machine.travel(RECORDED_NOW, tick=False):
        with use_providers(routing=routing_fixture(), weather=weather_fixture(WEATHER)):
            plan_id = post_plan(client)["plan_id"]

        open_meteo = OpenMeteoLimitingShortBatches()
        sleeps = open_meteo_replay.Sleeps()
        with use_providers(routing=routing_fixture(), weather=open_meteo.provider(sleeps)):
            limited = get_heatmap(client, plan_id)

            # One wait for the minute to reset, one retry, still 429: Unknown (-1), not Low.
            assert limited.status_code == 200, limited.content
            assert sleeps.delays == [MINUTELY_WAIT_S + 1.0]
            assert open_meteo.statuses.count(429) == 2
            first = limited.json()
            n = len(first["cells"])
            short = n - n % 100  # the last batch, the one Open-Meteo refused
            assert n % 100 and open_meteo.statuses.count(200) == n // 100
            for row in first["risk"]:
                assert all(v == -1 for v in row[short:])
            # The recording covers about 30 of the 48 hours; compare those.
            recorded = [
                h for h, row in enumerate(first["risk"]) if all(v >= 0 for v in row[:short])
            ]
            assert len(recorded) >= 24

            # Nothing was cached for the failed cells: a clean run gets real values.
            open_meteo.limited = False
            clean = get_heatmap(client, plan_id).json()

    assert clean["cells"] == first["cells"]
    for hour in recorded:
        assert all(v >= 0 for v in clean["risk"][hour])
