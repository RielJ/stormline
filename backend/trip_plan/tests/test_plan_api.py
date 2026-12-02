"""API seam: POST /api/plan with the fixture RoutingProvider."""

import pytest
import time_machine

from core.testing import (
    RECORDED_NOW,
    plan_request,
    routing_fixture,
    use_providers,
    weather_fixture,
)
from trip_plan.plan_id import decode_plan_id


@pytest.fixture
def plan(client):
    def post(**overrides):
        with use_providers(routing=routing_fixture(), weather=weather_fixture()):
            return client.post(
                "/api/plan", plan_request(**overrides), content_type="application/json"
            )

    with time_machine.travel(RECORDED_NOW, tick=False):
        yield post


def test_woodridge_to_denver_returns_the_recorded_route(plan):
    response = plan()

    assert response.status_code == 200, response.content
    body = response.json()
    assert body["timezone"] == "America/Chicago"
    assert decode_plan_id(body["plan_id"]).destination.label == "Denver, CO"

    # The recording holds TomTom's route plus 2 alternatives.
    assert [r["id"] for r in body["routes"]] == ["r0", "r1", "r2"]
    route = body["routes"][0]
    # Woodridge, IL -> Denver, CO is roughly 1,000 road miles and 15 hours of driving.
    assert 950 < route["distance_mi"] < 1100
    assert 12 * 3600 < route["drive_time_s"] < 19 * 3600
    # Polyline is [lon, lat] from the origin to the destination.
    start_lon, start_lat = route["polyline"][0]
    end_lon, end_lat = route["polyline"][-1]
    assert abs(start_lat - 41.747) < 0.1 and abs(start_lon - -88.05) < 0.1
    assert abs(end_lat - 39.739) < 0.2 and abs(end_lon - -104.99) < 0.2
    # Profile runs from the origin to the destination.
    assert route["profile"][0] == {"distance_mi": 0.0, "drive_time_s": 0.0}
    assert route["profile"][-1]["distance_mi"] == pytest.approx(route["distance_mi"])
    assert body["recommendation"]["route_id"] == body["routes"][0]["id"]


def test_departure_is_read_in_the_origin_time_zone(plan):
    body = plan(departure_local="2026-12-03T08:00").json()

    first = body["routes"][0]["checkpoints"][0]
    assert first["eta_utc"] in {"2026-12-03T14:00:00Z", "2026-12-03T14:00:00+00:00"}


def test_trip_with_no_recording_is_a_routing_error(plan):
    response = plan(destination={"label": "Miami, FL", "lat": 25.76, "lon": -80.19})

    assert response.status_code == 502
    assert response.json()["code"] == "no_route"
