"""API seam: Checkpoints and ETAs on POST /api/plan.

The recorded TomTom trips check the invariants on real Routes; a small fake Route checks the
exact placement, Owned miles and ETAs.
"""

import itertools
from datetime import UTC, datetime, timedelta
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
from routing.providers.fixture import RECORDED_TRIPS
from routing.schemas import LatLon, ProfilePoint, Route, Waypoint

DEPART_UTC = datetime(2026, 12, 3, 14, 0, tzinfo=UTC)  # 08:00 America/Chicago


def _place(point: LatLon, label: str) -> dict[str, Any]:
    return {"label": label, "lat": point.lat, "lon": point.lon}


def _eta(cp: dict[str, Any]) -> datetime:
    return datetime.fromisoformat(cp["eta_utc"].replace("Z", "+00:00"))


@pytest.fixture
def plan(client):
    def post(routing=None, **overrides):
        with use_providers(routing=routing or routing_fixture(), weather=weather_fixture()):
            response = client.post(
                "/api/plan", plan_request(**overrides), content_type="application/json"
            )
        assert response.status_code == 200, response.content
        return response.json()

    with time_machine.travel(RECORDED_NOW, tick=False):
        yield post


# ------------------------------------------------------------------ recorded Routes


RECORDED_CASES = [
    pytest.param(slug, interval, id=f"{slug}-{interval}mi")
    for slug in RECORDED_TRIPS
    for interval in (10, 25, 50)
]


@pytest.mark.parametrize(("slug", "interval"), RECORDED_CASES)
def test_checkpoints_on_recorded_routes(plan, slug, interval):
    origin, destination = RECORDED_TRIPS[slug]
    body = plan(
        origin=_place(origin, "origin"),
        destination=_place(destination, "destination"),
        interval_mi=interval,
        hos=False,
    )

    assert len(body["routes"]) >= 1
    for route in body["routes"]:
        cps = route["checkpoints"]
        distances = [cp["distance_mi"] for cp in cps]
        length = route["distance_mi"]

        # Origin, every Sampling interval, destination.
        assert distances[0] == 0.0
        assert distances[-1] == pytest.approx(length)
        assert distances[1:-1] == [pytest.approx(interval * k) for k in range(1, len(cps) - 1)]
        final_segment = distances[-1] - distances[-2]
        assert 0 < final_segment <= interval + 1e-6

        # Ends sit on the polyline's ends.
        assert cps[0]["position"] == route["polyline"][0]
        assert cps[-1]["position"] == route["polyline"][-1]

        # Owned miles add up to the Route length; the ends own half segments.
        assert sum(cp["owned_mi"] for cp in cps) == pytest.approx(length, abs=0.01)
        assert cps[0]["owned_mi"] == pytest.approx((distances[1] - distances[0]) / 2)
        assert cps[-1]["owned_mi"] == pytest.approx(final_segment / 2)
        for prev, cp, nxt in zip(cps, cps[1:], cps[2:], strict=False):
            expected = (nxt["distance_mi"] - prev["distance_mi"]) / 2
            assert cp["owned_mi"] == pytest.approx(expected)

        # ETAs start at departure, never decrease and end at the Route's arrival.
        etas = [_eta(cp) for cp in cps]
        assert etas[0] == DEPART_UTC
        assert all(a <= b for a, b in itertools.pairwise(etas))
        assert etas[-1] == pytest.approx(
            DEPART_UTC + timedelta(seconds=route["drive_time_s"]), abs=timedelta(seconds=1)
        )
        assert etas[-1] == datetime.fromisoformat(route["eta_utc"].replace("Z", "+00:00"))


def test_default_interval_is_25_miles(client):
    request = plan_request()
    del request["interval_mi"]
    with (
        time_machine.travel(RECORDED_NOW, tick=False),
        use_providers(routing=routing_fixture(), weather=weather_fixture()),
    ):
        response = client.post("/api/plan", request, content_type="application/json")
    assert response.status_code == 200, response.content
    body = response.json()

    distances = [cp["distance_mi"] for cp in body["routes"][0]["checkpoints"]]
    assert distances[1] == pytest.approx(25)
    assert distances[2] == pytest.approx(50)


def test_smaller_interval_gives_more_checkpoints(plan):
    counts = [len(plan(interval_mi=i)["routes"][0]["checkpoints"]) for i in (50, 25, 10)]

    assert counts[0] < counts[1] < counts[2]


# ------------------------------------------------------------------ a known Route


class OneRouteProvider:
    """Returns one fixed Route for any trip."""

    name = "fake"

    def __init__(self, route: Route) -> None:
        self.route = route

    async def routes(
        self,
        origin: LatLon,
        destination: LatLon,
        depart_utc: datetime,
        gvw_kg: float,
        via: list[Waypoint] | None = None,
        max_alternatives: int = 2,
    ) -> list[Route]:
        return [self.route]


# 60 Route miles due north along a meridian from Woodridge. The first 20 miles take an hour
# (city), the remaining 40 miles take 40 minutes (highway).
STRAIGHT = Route(
    id="r0",
    polyline=[(-88.0503, 41.747), (-88.0503, 42.0), (-88.0503, 42.5)],
    distance_mi=60.0,
    drive_time_s=6000.0,
    profile=[
        ProfilePoint(distance_mi=0.0, drive_time_s=0.0),
        ProfilePoint(distance_mi=20.0, drive_time_s=3600.0),
        ProfilePoint(distance_mi=60.0, drive_time_s=6000.0),
    ],
)


def test_known_route_placement_owned_miles_and_etas(plan):
    body = plan(routing=OneRouteProvider(STRAIGHT), interval_mi=25)
    cps = body["routes"][0]["checkpoints"]

    assert [cp["distance_mi"] for cp in cps] == [0.0, 25.0, 50.0, 60.0]
    # The final segment is short (10 mi); the ends own half segments.
    assert [cp["owned_mi"] for cp in cps] == [12.5, 25.0, 17.5, 5.0]
    # ETA: departure + drive time interpolated by distance between profile points.
    # 25 mi = 3600 s + 5 mi at 60 s/mi; 50 mi = 3600 s + 30 mi at 60 s/mi.
    assert [_eta(cp) - DEPART_UTC for cp in cps] == [
        timedelta(0),
        timedelta(seconds=3900),
        timedelta(seconds=5400),
        timedelta(seconds=6000),
    ]
    # Positions follow the polyline by share of its length (due north, so lon is fixed).
    lats = [cp["position"][1] for cp in cps]
    assert all(cp["position"][0] == pytest.approx(-88.0503) for cp in cps)
    assert lats[0] == pytest.approx(41.747)
    assert lats[1] == pytest.approx(41.747 + (42.5 - 41.747) * 25 / 60, abs=1e-6)
    assert lats[2] == pytest.approx(41.747 + (42.5 - 41.747) * 50 / 60, abs=1e-6)
    assert lats[3] == pytest.approx(42.5)


def test_route_an_exact_multiple_of_the_interval_has_no_zero_segment(plan):
    route = STRAIGHT.model_copy(
        update={
            "distance_mi": 50.0,
            "drive_time_s": 3000.0,
            "profile": [
                ProfilePoint(distance_mi=0.0, drive_time_s=0.0),
                ProfilePoint(distance_mi=50.0, drive_time_s=3000.0),
            ],
        }
    )
    cps = plan(routing=OneRouteProvider(route), interval_mi=25)["routes"][0]["checkpoints"]

    assert [cp["distance_mi"] for cp in cps] == [0.0, 25.0, 50.0]
    assert [cp["owned_mi"] for cp in cps] == [12.5, 25.0, 12.5]


def test_route_shorter_than_the_interval_has_two_checkpoints(plan):
    route = STRAIGHT.model_copy(
        update={
            "distance_mi": 8.0,
            "drive_time_s": 600.0,
            "profile": [
                ProfilePoint(distance_mi=0.0, drive_time_s=0.0),
                ProfilePoint(distance_mi=8.0, drive_time_s=600.0),
            ],
        }
    )
    cps = plan(routing=OneRouteProvider(route), interval_mi=10)["routes"][0]["checkpoints"]

    assert [cp["distance_mi"] for cp in cps] == [0.0, 8.0]
    assert [cp["owned_mi"] for cp in cps] == [4.0, 4.0]
