"""Third-Route retry (ticket 09): offset waypoint geometry and Route overlap."""

import asyncio
import math

import pytest

from core.testing import RECORDED_NOW, routing_fixture
from routing.alternates import (
    OFFSET_FRACTION,
    great_circle_midpoint,
    haversine_m,
    initial_bearing_deg,
    offset_waypoints,
    overlap_fraction,
)
from routing.providers.fixture import RECORDED_TRIPS
from routing.schemas import Route, ViaSide, Waypoint

WOODRIDGE, DENVER = RECORDED_TRIPS["woodridge-denver"]


# --- Offset waypoints ------------------------------------------------------------------


@pytest.mark.parametrize("trip", sorted(RECORDED_TRIPS))
def test_waypoints_sit_15_percent_of_the_trip_to_each_side_of_the_midpoint(trip):
    origin, destination = RECORDED_TRIPS[trip]
    mid = great_circle_midpoint(origin, destination)
    length = haversine_m(origin, destination)
    heading = initial_bearing_deg(mid, destination)

    left, right = offset_waypoints(origin, destination)

    assert (left.side, right.side) == ("left", "right")
    for waypoint, turn in ((left, -90.0), (right, 90.0)):
        assert haversine_m(mid, waypoint) == pytest.approx(OFFSET_FRACTION * length, rel=1e-6)
        angle = (initial_bearing_deg(mid, waypoint) - heading - turn + 180.0) % 360.0 - 180.0
        assert angle == pytest.approx(0.0, abs=1e-6)
    # Midpoint is equidistant from both ends.
    assert haversine_m(origin, mid) == pytest.approx(haversine_m(mid, destination), rel=1e-6)


def test_left_is_the_drivers_left():
    # Woodridge -> Denver heads west, so the driver's left is south.
    left, right = offset_waypoints(WOODRIDGE, DENVER)
    assert left.lat < right.lat
    # About 15% of ~1,440 km, so ~216 km (~1.9 degrees of latitude) off the trip line.
    assert math.isclose(haversine_m(left, right), 2 * 0.15 * haversine_m(WOODRIDGE, DENVER))


# --- Overlap ---------------------------------------------------------------------------


def test_overlap_of_a_route_with_itself_is_total():
    line = [(-90.0, 40.0), (-91.0, 40.0), (-92.0, 40.5)]
    assert overlap_fraction(line, line) == pytest.approx(1.0)


def test_overlap_of_a_parallel_road_a_kilometre_away_is_none():
    a = [(-90.0, 40.0), (-92.0, 40.0)]
    b = [(-90.0, 40.01), (-92.0, 40.01)]  # ~1.1 km north
    assert overlap_fraction(b, a) == 0.0


def test_overlap_is_the_shared_share_of_the_candidate():
    accepted = [(-90.0, 40.0), (-92.0, 40.0)]
    # Shares the first half of its length with `accepted`, then turns north.
    candidate = [(-90.0, 40.0), (-91.0, 40.0), (-91.0, 40.0 + 1.0 * math.cos(math.radians(40)))]
    assert overlap_fraction(candidate, accepted) == pytest.approx(0.5, abs=0.01)
    # `accepted` is half covered too: the shared stretch is half of its 2 degrees.
    assert overlap_fraction(accepted, candidate) == pytest.approx(0.5, abs=0.01)


def test_recorded_via_near_is_a_near_duplicate_and_the_sides_are_not():
    fixture = routing_fixture()

    def get(side: ViaSide | None) -> Route:
        via = [Waypoint(lat=0, lon=0, side=side)] if side else None
        return asyncio.run(fixture.routes(WOODRIDGE, DENVER, RECORDED_NOW, 34_927, via, 2))[0]

    r0 = get(None)
    assert overlap_fraction(get("near").polyline, r0.polyline) > 0.9
    assert overlap_fraction(get("left").polyline, r0.polyline) < 0.9
    assert overlap_fraction(get("right").polyline, r0.polyline) < 0.9
