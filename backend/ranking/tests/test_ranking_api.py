"""API seam: POST /api/plan ranks the Routes and recommends one (ADR-0006).

Woodridge -> Denver with the fixture weather (`weather/tests/fixtures/woodridge-denver.json`):
Route r0 (I-80, the fastest) crosses windy central and western Nebraska, so its Severe and
No Travel miles depend on the Load weight; r1 avoids both and is recommended.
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

WEATHER = Path(__file__).resolve().parents[2] / "weather" / "tests" / "fixtures"
WOODRIDGE_DENVER = WEATHER / "woodridge-denver.json"


@pytest.fixture
def plan(client):
    def post(weather: Path | None = WOODRIDGE_DENVER, **overrides: Any) -> Any:
        with use_providers(routing=routing_fixture(), weather=weather_fixture(weather)):
            response = client.post(
                "/api/plan", plan_request(**overrides), content_type="application/json"
            )
        assert response.status_code == 200, response.content
        return response.json()

    with time_machine.travel(RECORDED_NOW, tick=False):
        yield post


def summary(body: Any, route_id: str) -> Any:
    return next(r for r in body["routes"] if r["id"] == route_id)["summary"]


def test_every_route_has_a_summary_whose_level_miles_add_up_to_its_length(plan):
    body = plan()

    assert len(body["routes"]) == 3
    for r in body["routes"]:
        s = r["summary"]
        assert set(s["level_miles"]) == {
            "low",
            "moderate",
            "high",
            "severe",
            "no_travel",
            "unknown",
        }
        assert sum(s["level_miles"].values()) == pytest.approx(r["distance_mi"], abs=0.5)
        assert all(round(mi, 1) == mi for mi in s["level_miles"].values())
        assert 0 <= s["avg_risk"] <= 4
        assert s["eligible"] is True


def test_recommended_route_comes_first_and_the_reason_names_the_deciding_tier(plan):
    body = plan(load_lb=42_000)

    rec = body["recommendation"]
    assert [r["id"] for r in body["routes"]] == ["r1", "r2", "r0"]
    assert rec["route_id"] == body["routes"][0]["id"] == "r1"
    assert rec["deciding_tier"] == "no_travel_mi"
    assert rec["why"] == [
        "Route A: 100.0 fewer No Travel miles than Route B",
        "Route A: 125.0 fewer No Travel miles than Route C",
    ]
    assert rec["all_no_travel"] is False


def test_raising_the_load_from_25000_to_45000_lb_updates_the_summaries(plan):
    light = summary(plan(load_lb=25_000), "r0")
    heavy = summary(plan(load_lb=45_000), "r0")

    # Western Nebraska's 38 mph Wind: High at 25,000 lb, Severe over 40,000 lb.
    # Central Nebraska's 47 mph Wind: Severe at 25,000 lb, No Travel over 30,000 lb.
    assert light["level_miles"]["high"] == 100.0
    assert light["level_miles"]["severe"] == 125.0
    assert light["level_miles"]["no_travel"] == 0.0
    assert heavy["level_miles"]["high"] == 0.0
    assert heavy["level_miles"]["severe"] == 100.0
    assert heavy["level_miles"]["no_travel"] == 125.0
    assert heavy["avg_risk"] > light["avg_risk"]


def test_light_load_puts_r0_second_by_severe_miles(plan):
    body = plan(load_lb=25_000)

    assert [r["id"] for r in body["routes"]] == ["r1", "r0", "r2"]
    assert body["recommendation"]["deciding_tier"] == "severe_mi"
    assert body["recommendation"]["why"][0] == "Route A: 125.0 fewer Severe miles than Route B"


def test_without_weather_every_route_is_unknown_and_time_decides(plan):
    body = plan(weather=None)

    rec = body["recommendation"]
    for r in body["routes"]:
        assert r["summary"]["level_miles"]["unknown"] == pytest.approx(r["distance_mi"], abs=0.1)
        assert r["summary"]["avg_risk"] is None
        # Every Route exceeds 20% Unknown, so every Route stays eligible.
        assert r["summary"]["eligible"] is True
    times = [r["total_time_s"] for r in body["routes"]]
    assert times == sorted(times)
    assert rec["deciding_tier"] == "total_time"
    assert rec["all_no_travel"] is False
