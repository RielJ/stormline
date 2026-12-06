"""API seam: POST /api/plan grades each Checkpoint from fixture weather and the Load weight.

The fixture (`weather/tests/fixtures/woodridge-denver.json`) holds steady weather per
region, so these checks do not depend on exact ETAs:

- central Nebraska on I-80 (near 40.75, -99.0): sustained Wind 47 mph, gust 62 mph;
- western Nebraska on I-80 (near 41.1, -101.6): sustained Wind 38 mph;
- everywhere else on Route r0 except Iowa: calm.
"""

from pathlib import Path
from typing import Any

import pytest
import time_machine

from core.testing import (
    RECORDED_NOW,
    plan_request,
    routing_fixture,
    use_providers,
    weather_fixture,
)
from risk.schemas import RISK_SCORE

FIXTURE = Path(__file__).resolve().parents[2] / "weather" / "tests" / "fixtures"
WEATHER = FIXTURE / "woodridge-denver.json"


@pytest.fixture
def plan(client):
    def post(**overrides):
        with use_providers(routing=routing_fixture(), weather=weather_fixture(WEATHER)):
            response = client.post(
                "/api/plan", plan_request(**overrides), content_type="application/json"
            )
        assert response.status_code == 200, response.content
        return response.json()

    with time_machine.travel(RECORDED_NOW, tick=False):
        yield post


def route(body: Any, route_id: str) -> Any:
    return next(r for r in body["routes"] if r["id"] == route_id)


def near(cp: Any, lat: float, lon: float, radius_deg: float = 1.0) -> bool:
    cp_lon, cp_lat = cp["position"]
    return bool(max(abs(cp_lat - lat), abs(cp_lon - lon)) <= radius_deg)


# The two Nebraska regions are 2.6 degrees apart, so their 1 degree radii never overlap.
def central_nebraska(body: Any) -> list[Any]:
    return [cp for cp in route(body, "r0")["checkpoints"] if near(cp, 40.75, -99.0)]


def western_nebraska(body: Any) -> list[Any]:
    return [cp for cp in route(body, "r0")["checkpoints"] if near(cp, 41.1, -101.6)]


def test_every_checkpoint_is_graded_with_raw_values(plan):
    body = plan()

    for r in body["routes"]:
        for cp in r["checkpoints"]:
            assert cp["wind_mph"] >= 0
            assert cp["rain_in"] >= 0
            assert cp["snow_in"] >= 0
            levels = cp["levels"]
            assert set(levels) == {"wind", "rain", "snow"}
            # A Checkpoint takes its worst condition's level, named by deciding_condition.
            assert cp["risk_level"] == levels[cp["deciding_condition"]]
            assert RISK_SCORE[cp["risk_level"]] == max(RISK_SCORE[v] for v in levels.values())


def test_calm_origin_is_low(plan):
    origin = route(plan(), "r0")["checkpoints"][0]

    assert origin["risk_level"] == "low"
    assert origin["wind_mph"] == pytest.approx(8.0)
    assert origin["gust_mph"] == pytest.approx(15.0)
    assert origin["load_rule"] is None


def test_47_mph_over_30000_lb_is_no_travel_by_the_load_rule(plan):
    cps = central_nebraska(plan(load_lb=30_001))

    assert cps
    for cp in cps:
        assert cp["wind_mph"] == pytest.approx(47.0)
        assert cp["gust_mph"] == pytest.approx(62.0)
        assert cp["levels"] == {"wind": "no_travel", "rain": "low", "snow": "low"}
        assert cp["risk_level"] == "no_travel"
        assert cp["deciding_condition"] == "wind"
        assert cp["load_rule"] == "wind_45_over_30000_lb"


def test_47_mph_at_30000_lb_stays_severe(plan):
    cps = central_nebraska(plan(load_lb=30_000))

    assert cps
    for cp in cps:
        assert cp["risk_level"] == "severe"
        assert cp["load_rule"] is None


@pytest.mark.parametrize(
    ("load_lb", "risk_level", "load_rule"),
    [
        (25_000, "high", None),
        (40_000, "high", None),
        (40_001, "severe", "wind_35_over_40000_lb"),
        (45_000, "severe", "wind_35_over_40000_lb"),
    ],
)
def test_38_mph_turns_severe_over_40000_lb(plan, load_lb, risk_level, load_rule):
    cps = western_nebraska(plan(load_lb=load_lb))

    assert cps
    for cp in cps:
        assert cp["wind_mph"] == pytest.approx(38.0)
        assert cp["risk_level"] == risk_level
        assert cp["load_rule"] == load_rule


def test_without_weather_every_checkpoint_is_unknown(client):
    with (
        time_machine.travel(RECORDED_NOW, tick=False),
        use_providers(routing=routing_fixture(), weather=weather_fixture()),
    ):
        body = client.post("/api/plan", plan_request(), content_type="application/json").json()

    cps = route(body, "r0")["checkpoints"]
    assert {cp["risk_level"] for cp in cps} == {"unknown"}
    assert all(cp["levels"] is None and cp["load_rule"] is None for cp in cps)
