"""API seam: Hours of Service Rest stops on POST /api/plan (ADR-0007).

A long fake Route checks the exact schedule, positions and ETAs; the recorded TomTom trips check
the invariants on real Routes.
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
HOUR = 3600.0


def _utc(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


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


def _route(body: dict[str, Any], route_id: str = "r0") -> dict[str, Any]:
    return next(r for r in body["routes"] if r["id"] == route_id)


# ------------------------------------------------------------------ a known long Route

# 1,450 Route miles due north along the -100 meridian: the first 100 miles take 2.5 h
# (40 mph), the remaining 1,350 miles take 22.5 h (60 mph). 25 h of driving in all.
LONG = Route(
    id="r0",
    polyline=[(-100.0, 30.0), (-100.0, 40.0), (-100.0, 50.0)],
    distance_mi=1450.0,
    drive_time_s=25 * HOUR,
    profile=[
        ProfilePoint(distance_mi=0.0, drive_time_s=0.0),
        ProfilePoint(distance_mi=100.0, drive_time_s=2.5 * HOUR),
        ProfilePoint(distance_mi=1450.0, drive_time_s=25 * HOUR),
    ],
)

# Driving hours 8, 11, 19, 22 fall at mile 100 + (h - 2.5) x 60.
EXPECTED_LONG = [
    # (kind, Route mile, start, end)
    ("break", 430.0, DEPART_UTC + timedelta(hours=8), DEPART_UTC + timedelta(hours=8.5)),
    ("off_duty", 610.0, DEPART_UTC + timedelta(hours=11.5), DEPART_UTC + timedelta(hours=21.5)),
    ("break", 1090.0, DEPART_UTC + timedelta(hours=29.5), DEPART_UTC + timedelta(hours=30)),
    ("off_duty", 1270.0, DEPART_UTC + timedelta(hours=33), DEPART_UTC + timedelta(hours=43)),
]


def test_break_at_8h_off_duty_at_11h_then_counts_start_again(plan):
    route = _route(plan(routing=OneRouteProvider(LONG)))

    stops = route["rest_stops"]
    assert [s["kind"] for s in stops] == [kind for kind, *_ in EXPECTED_LONG]
    assert [_utc(s["start_utc"]) for s in stops] == [start for _, _, start, _ in EXPECTED_LONG]
    assert [_utc(s["end_utc"]) for s in stops] == [end for *_, end in EXPECTED_LONG]
    assert set(stops[0]) == {"position", "start_utc", "end_utc", "kind"}


def test_rest_stops_sit_at_the_route_position_reached_then(plan):
    route = _route(plan(routing=OneRouteProvider(LONG)))

    for stop, (_, mile, _, _) in zip(route["rest_stops"], EXPECTED_LONG, strict=True):
        lon, lat = stop["position"]
        # The polyline runs 20 degrees of latitude over the Route's 1,450 miles.
        assert lon == pytest.approx(-100.0)
        assert lat == pytest.approx(30.0 + 20.0 * mile / 1450.0)


def test_total_time_and_arrival_include_every_rest_stop(plan):
    route = _route(plan(routing=OneRouteProvider(LONG)))

    rest_s = 2 * 0.5 * HOUR + 2 * 10 * HOUR
    assert route["drive_time_s"] == pytest.approx(25 * HOUR)
    assert route["total_time_s"] == pytest.approx(25 * HOUR + rest_s)
    assert _utc(route["eta_utc"]) == DEPART_UTC + timedelta(hours=46)
    assert _utc(route["checkpoints"][-1]["eta_utc"]) == DEPART_UTC + timedelta(hours=46)


def test_eta_adds_every_rest_stop_before_it(plan):
    route = _route(plan(routing=OneRouteProvider(LONG), interval_mi=10))
    eta_by_mile = {cp["distance_mi"]: _utc(cp["eta_utc"]) for cp in route["checkpoints"]}

    # At a Rest stop's mile the truck arrives: the ETA is the Rest stop's start.
    assert eta_by_mile[430.0] == DEPART_UTC + timedelta(hours=8)
    # 10 miles on, 10 minutes of driving after the 30-minute Break.
    assert eta_by_mile[440.0] == DEPART_UTC + timedelta(hours=8, minutes=40)
    # Past the first Off-duty period: 11 h + 10 min driving, Break and Off-duty taken.
    assert eta_by_mile[620.0] == DEPART_UTC + timedelta(hours=11 + 1 / 6 + 0.5 + 10)
    # Past all four Rest stops.
    assert eta_by_mile[1280.0] == DEPART_UTC + timedelta(hours=22 + 1 / 6 + 21)


def test_hos_off_adds_no_rest_stops(plan):
    route = _route(plan(routing=OneRouteProvider(LONG), hos=False))

    assert route["rest_stops"] == []
    assert route["total_time_s"] == pytest.approx(route["drive_time_s"])
    assert _utc(route["eta_utc"]) == DEPART_UTC + timedelta(hours=25)


def test_hos_is_on_by_default(client):
    request = plan_request()
    del request["hos"]
    with (
        time_machine.travel(RECORDED_NOW, tick=False),
        use_providers(routing=OneRouteProvider(LONG), weather=weather_fixture()),
    ):
        response = client.post("/api/plan", request, content_type="application/json")
    assert response.status_code == 200, response.content

    assert len(_route(response.json())["rest_stops"]) == 4


@pytest.mark.parametrize("hours", [7.5, 8.0])
def test_no_rest_stop_at_or_after_the_destination(plan, hours):
    short = Route(
        id="r0",
        polyline=[(-100.0, 30.0), (-100.0, 40.0)],
        distance_mi=60 * hours,
        drive_time_s=hours * HOUR,
        profile=[
            ProfilePoint(distance_mi=0.0, drive_time_s=0.0),
            ProfilePoint(distance_mi=60 * hours, drive_time_s=hours * HOUR),
        ],
    )
    route = _route(plan(routing=OneRouteProvider(short)))

    assert route["rest_stops"] == []
    assert route["total_time_s"] == pytest.approx(hours * HOUR)


# ------------------------------------------------------------------ recorded Routes


def test_recorded_woodridge_denver_has_a_break_and_an_off_duty_period(plan):
    body = plan()

    for route in body["routes"]:
        # Each recorded Woodridge -> Denver Route drives between 11 and 19 hours.
        assert 11 * HOUR < route["drive_time_s"] < 19 * HOUR
        stops = route["rest_stops"]
        assert [s["kind"] for s in stops] == ["break", "off_duty"]
        brk, off = stops
        assert _utc(brk["start_utc"]) == DEPART_UTC + timedelta(hours=8)
        assert _utc(brk["end_utc"]) == DEPART_UTC + timedelta(hours=8.5)
        assert _utc(off["start_utc"]) == DEPART_UTC + timedelta(hours=11.5)
        assert _utc(off["end_utc"]) == DEPART_UTC + timedelta(hours=21.5)
        assert route["total_time_s"] == pytest.approx(route["drive_time_s"] + 10.5 * HOUR)


@pytest.mark.parametrize("slug", RECORDED_TRIPS)
@pytest.mark.parametrize("hos", [True, False])
def test_etas_never_decrease(plan, slug, hos):
    origin, destination = RECORDED_TRIPS[slug]
    body = plan(
        origin={"label": "Origin", "lat": origin.lat, "lon": origin.lon},
        destination={"label": "Destination", "lat": destination.lat, "lon": destination.lon},
        interval_mi=10,
        hos=hos,
    )

    for route in body["routes"]:
        etas = [_utc(cp["eta_utc"]) for cp in route["checkpoints"]]
        assert all(a <= b for a, b in itertools.pairwise(etas))
        assert etas[-1] == _utc(route["eta_utc"])
        elapsed_s = (etas[-1] - etas[0]).total_seconds()
        assert elapsed_s == pytest.approx(route["total_time_s"], abs=1e-3)
        for stop in route["rest_stops"]:
            assert _utc(stop["start_utc"]) < _utc(stop["end_utc"]) <= etas[-1]
        if not hos:
            assert route["rest_stops"] == []
