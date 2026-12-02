"""POST /api/plan with the live TomTom provider on a replaying transport.

Covers what the driver sees: GVW and Departure time reach TomTom, Routes come back,
and failures become a 502 with TomTom's message and never the API key.
"""

import logging

import httpx
import pytest
import time_machine

from core.testing import RECORDED_NOW, plan_request, use_providers, weather_fixture
from routing.tests.test_tomtom_provider import API_KEY, Replay, _timeout


@pytest.fixture
def plan_with(client):
    """POST /api/plan with the live provider on a replaying transport."""

    def post(replay: Replay, **overrides):
        with use_providers(routing=replay.provider(), weather=weather_fixture()):
            return client.post(
                "/api/plan", plan_request(**overrides), content_type="application/json"
            )

    with time_machine.travel(RECORDED_NOW, tick=False):
        yield post


@pytest.mark.parametrize(
    ("load_lb", "gvw_kg"),
    [
        (0, round(35_000 * 0.45359237)),
        (42_000, round(77_000 * 0.45359237)),
        (45_000, round(80_000 * 0.45359237)),  # 80,000 lb cap
    ],
)
def test_plan_sends_gvw_in_kg_and_departure_in_utc(plan_with, load_lb, gvw_kg):
    replay = Replay()
    response = plan_with(replay, load_lb=load_lb, departure_local="2026-12-03T08:00")

    assert response.status_code == 200, response.content
    [request] = replay.requests
    assert request.url.params["vehicleWeight"] == str(gvw_kg)
    assert request.url.params["departAt"] == "2026-12-03T14:00:00Z"
    assert [r["id"] for r in response.json()["routes"]] == ["r0", "r1", "r2"]


@pytest.mark.parametrize(
    ("respond", "status"),
    [
        (None, 200),
        (
            lambda r: httpx.Response(
                400, json={"detailedError": {"code": "BAD_INPUT", "message": f"bad {r.url}"}}
            ),
            502,
        ),
        (lambda r: httpx.Response(503, text=f"<error>{r.url}</error>"), 502),
        (_timeout, 502),
    ],
    ids=["ok", "tomtom-error-echoing-url", "http-503", "timeout"],
)
def test_plan_never_exposes_the_key(plan_with, caplog, respond, status):
    with caplog.at_level(logging.DEBUG):
        response = plan_with(Replay(respond))

    assert response.status_code == status
    assert API_KEY not in response.content.decode()
    assert all(API_KEY not in record.getMessage() for record in caplog.records)


def test_plan_no_route_is_a_502_with_tomtoms_message(plan_with):
    replay = Replay(
        lambda _: httpx.Response(
            400, json={"detailedError": {"code": "NO_ROUTE_FOUND", "message": "No route."}}
        )
    )
    response = plan_with(replay)

    assert response.status_code == 502
    assert response.json() == {"code": "no_route", "message": "TomTom: No route.", "field": None}


def test_plan_provider_failure_is_a_502_routing_failed(plan_with):
    response = plan_with(Replay(lambda _: httpx.Response(500, text="oops")))

    assert response.status_code == 502
    body = response.json()
    assert body["code"] == "routing_failed"
    assert body["message"] == "TomTom routing failed (HTTP 500)."
