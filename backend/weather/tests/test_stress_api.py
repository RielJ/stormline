"""API seam: the Woodridge -> Denver Demo preset under the Stress scenario.

The recorded routing replays the same Routes for any departure, so every Checkpoint's ETA
sits at the same time after departure, and the storm is shifted onto the departure to the
second. The preset (42,000 lb) must therefore always show High, Severe and No Travel
Checkpoints, and the Heatmap of the same plan must show the storm too.
"""

from typing import Any

import pytest
import time_machine

from core.testing import RECORDED_NOW, plan_request, routing_fixture, use_providers
from risk.schemas import RISK_SCORE

STORM_LEVELS = {"high", "severe", "no_travel"}

# Validation accepts departures from now to 7 days ahead, in the origin's time zone.
DEPARTURES = ["2026-12-03T08:00", "2026-12-05T23:37", "2026-12-09T13:05"]


def checkpoint_levels(plan: Any) -> list[str]:
    return [cp["risk_level"] for route in plan["routes"] for cp in route["checkpoints"]]


@pytest.fixture
def stress(client):
    def plan_and_heatmap(departure_local: str) -> tuple[Any, Any]:
        with use_providers(routing=routing_fixture()):
            response = client.post(
                "/api/plan",
                plan_request(scenario="stress", departure_local=departure_local),
                content_type="application/json",
            )
            assert response.status_code == 200, response.content
            plan = response.json()
            heatmap = client.get(f"/api/heatmap/{plan['plan_id']}")
            assert heatmap.status_code == 200, heatmap.content
        return plan, heatmap.json()

    with time_machine.travel(RECORDED_NOW, tick=False):
        yield plan_and_heatmap


@pytest.mark.parametrize("departure_local", DEPARTURES)
def test_the_preset_always_shows_high_severe_and_no_travel_checkpoints(stress, departure_local):
    plan, _ = stress(departure_local)

    levels = checkpoint_levels(plan)
    assert set(levels) >= STORM_LEVELS
    assert "unknown" not in levels


def test_the_preset_grades_the_same_for_any_departure(stress):
    first, *others = [checkpoint_levels(stress(d)[0]) for d in DEPARTURES]

    for levels in others:
        assert levels == first


def test_the_heatmap_of_the_same_plan_shows_the_storm(stress):
    _, heatmap = stress(DEPARTURES[0])

    assert heatmap["provider"] == "stress"
    scores = {score for hour in heatmap["risk"] for score in hour}
    assert {RISK_SCORE["high"], RISK_SCORE["severe"], RISK_SCORE["no_travel"]} <= scores
    # Every cell has a forecast at every Slider hour: the recording covers the Corridor.
    assert -1 not in scores


def test_the_live_scenario_is_unchanged(client):
    with (
        time_machine.travel(RECORDED_NOW, tick=False),
        use_providers(routing=routing_fixture()),
    ):
        response = client.post("/api/plan", plan_request(), content_type="application/json")

    assert response.status_code == 200, response.content
    # The default fixture weather has no data: the live scenario never reads the storm.
    assert set(checkpoint_levels(response.json())) == {"unknown"}
