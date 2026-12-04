"""Unit checks of the pure Hours of Service planner (ADR-0007)."""

import itertools
from datetime import UTC, datetime, timedelta

import pytest

from checkpoints.drive_time import drive_time_at
from rest_stops.hos import plan_rest_stops, rest_offset_before
from rest_stops.schemas import RestStop
from routing.schemas import ProfilePoint, Route
from trip_plan.eta import eta_at

DEPART_UTC = datetime(2026, 12, 3, 14, 0, tzinfo=UTC)
HOUR = 3600.0

# Uneven speeds, with a long instruction spanning the 8 h and 11 h marks.
ROUTE = Route(
    id="r0",
    polyline=[(-90.0, 40.0), (-95.0, 40.5), (-100.0, 41.0)],
    distance_mi=1300.0,
    drive_time_s=23 * HOUR,
    profile=[
        ProfilePoint(distance_mi=0.0, drive_time_s=0.0),
        ProfilePoint(distance_mi=30.0, drive_time_s=1 * HOUR),
        ProfilePoint(distance_mi=35.0, drive_time_s=1 * HOUR),  # zero-time instruction
        ProfilePoint(distance_mi=700.0, drive_time_s=12 * HOUR),
        ProfilePoint(distance_mi=1300.0, drive_time_s=23 * HOUR),
    ],
)


def test_rest_stops_start_when_driving_time_reaches_8h_and_11h():
    stops = plan_rest_stops(ROUTE, DEPART_UTC, hos=True)

    assert [s.kind for s in stops] == ["break", "off_duty", "break", "off_duty"]
    driving_h = [8, 11, 19, 22]
    for stop, hours in zip(stops, driving_h, strict=True):
        assert drive_time_at(ROUTE.profile, stop.distance_mi) == pytest.approx(hours * HOUR)
        # The ETA at the Rest stop's own distance is its start.
        assert eta_at(DEPART_UTC, ROUTE.profile, stops, stop.distance_mi) == stop.start_utc
    assert [s.duration_s for s in stops] == [1800.0, 36000.0, 1800.0, 36000.0]


def test_rest_offset_counts_only_rest_stops_strictly_before():
    stops = plan_rest_stops(ROUTE, DEPART_UTC, hos=True)

    assert rest_offset_before(stops, 0.0) == 0.0
    assert rest_offset_before(stops, stops[0].distance_mi) == 0.0
    assert rest_offset_before(stops, stops[0].distance_mi + 1e-6) == 1800.0
    assert rest_offset_before(stops, ROUTE.distance_mi) == 2 * 1800.0 + 2 * 36000.0


def test_etas_never_decrease_and_jump_by_the_rest_at_each_stop():
    stops = plan_rest_stops(ROUTE, DEPART_UTC, hos=True)
    etas = [eta_at(DEPART_UTC, ROUTE.profile, stops, d / 10) for d in range(0, 13001)]

    assert all(a <= b for a, b in itertools.pairwise(etas))
    assert etas[-1] == DEPART_UTC + timedelta(hours=23 + 21)


def test_hos_off_or_short_route_has_no_rest_stops():
    assert plan_rest_stops(ROUTE, DEPART_UTC, hos=False) == []
    short = ROUTE.model_copy(
        update={
            "distance_mi": 30.0,
            "drive_time_s": HOUR,
            "profile": ROUTE.profile[:2],
        }
    )
    assert plan_rest_stops(short, DEPART_UTC, hos=True) == []


def test_route_without_profile_uses_its_totals():
    flat = ROUTE.model_copy(update={"profile": []})
    stops = plan_rest_stops(flat, DEPART_UTC, hos=True)

    # 1,300 mi over 23 h: the Break at 8 h sits 8/23 of the way.
    assert stops[0].distance_mi == pytest.approx(1300.0 * 8 / 23)


# ------------------------------------------------------------ hours already driven


def kinds_and_hours(stops: list[RestStop]) -> list[tuple[str, float]]:
    return [(s.kind, round(drive_time_at(ROUTE.profile, s.distance_mi) / HOUR, 3)) for s in stops]


def test_hours_already_driven_bring_the_first_shift_forward():
    # 5 h into the shift, 3 h since the last Break: Break after 5 more hours, Off-duty after 6.
    stops = plan_rest_stops(ROUTE, DEPART_UTC, hos=True, driven_h=5, since_break_h=3)

    assert kinds_and_hours(stops) == [
        ("break", 5.0),
        ("off_duty", 6.0),
        ("break", 14.0),
        ("off_duty", 17.0),
    ]


def test_a_break_due_after_the_off_duty_period_is_skipped():
    # 10 h into the shift and 2 h since a Break: the Off-duty period after 1 h comes first.
    stops = plan_rest_stops(ROUTE, DEPART_UTC, hos=True, driven_h=10, since_break_h=2)

    assert kinds_and_hours(stops)[:3] == [("off_duty", 1.0), ("break", 9.0), ("off_duty", 12.0)]


def test_a_spent_shift_starts_with_the_off_duty_period_at_the_origin():
    stops = plan_rest_stops(ROUTE, DEPART_UTC, hos=True, driven_h=11, since_break_h=3)

    assert stops[0].kind == "off_duty"
    assert stops[0].distance_mi == 0.0
    assert stops[0].start_utc == DEPART_UTC


def test_zero_hours_driven_is_the_rested_schedule():
    rested = plan_rest_stops(ROUTE, DEPART_UTC, hos=True)

    assert plan_rest_stops(ROUTE, DEPART_UTC, hos=True, driven_h=0, since_break_h=0) == rested
