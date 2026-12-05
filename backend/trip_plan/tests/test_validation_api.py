"""API seam: POST /api/plan refuses invalid Trips (validate_trip)."""

from datetime import datetime

import pytest
import time_machine

from core.testing import RECORDED_NOW, plan_request, routing_fixture, use_providers, weather_fixture

# RECORDED_NOW is 2026-12-03T12:00Z, 06:00 in Chicago (the Woodridge origin's zone).
MEXICO_CITY = {"label": "Mexico City", "lat": 19.4326, "lon": -99.1332}
TORONTO = {"label": "Toronto, ON", "lat": 43.6532, "lon": -79.3832}


@pytest.fixture
def plan(client):
    def post(**overrides):
        with use_providers(routing=routing_fixture(), weather=weather_fixture()):
            return client.post(
                "/api/plan", plan_request(**overrides), content_type="application/json"
            )

    with time_machine.travel(RECORDED_NOW, tick=False):
        yield post


def assert_invalid(response, field: str, *phrases: str) -> None:
    assert response.status_code == 400, response.content
    body = response.json()
    assert body["code"] == "invalid_trip"
    assert body["field"] == field
    for phrase in phrases:
        assert phrase in body["message"]


@pytest.mark.parametrize("field", ["origin", "destination"])
def test_place_outside_us_and_canada_is_refused(plan, field):
    assert_invalid(plan(**{field: MEXICO_CITY}), field, "Mexico City is outside the US and Canada")


def test_place_at_sea_is_refused(plan):
    at_sea = {"label": "Mid-Atlantic", "lat": 35.0, "lon": -50.0}
    assert_invalid(plan(destination=at_sea), "destination", "outside the US and Canada")


def test_canadian_destination_is_accepted(plan):
    # Chicago -> Toronto is a recorded Demo preset.
    response = plan(
        origin={"label": "Chicago, IL", "lat": 41.8781, "lon": -87.6298}, destination=TORONTO
    )
    assert response.status_code == 200, response.content


@pytest.mark.parametrize("load_lb", [-1, 45_001])
def test_load_weight_outside_0_to_45000_lb_is_refused(plan, load_lb):
    assert_invalid(plan(load_lb=load_lb), "load_lb", "between 0 and 45,000 lb")


@pytest.mark.parametrize(
    "departure_local",
    [
        "2026-12-03T06:00",  # exactly now in Chicago
        "2026-12-03T05:30",  # half an hour ago: a Replay
        "2026-11-04T06:00",  # 29 days ago
        "2026-11-03T06:00",  # exactly 30 days ago
        "2026-12-10T06:00",  # exactly 7 days ahead
    ],
)
def test_departure_inside_the_window_is_accepted(plan, departure_local):
    response = plan(departure_local=departure_local)
    assert response.status_code == 200, response.content


def test_departure_more_than_30_days_ago_is_refused(plan):
    assert_invalid(
        plan(departure_local="2026-11-02T06:00"),  # 31 days ago
        "departure_local",
        "Departure time is more than 30 days ago",
        "no earlier than Tue, Nov 3, 6:00 AM CST",
    )


def test_departure_just_over_30_days_ago_is_refused(plan):
    assert_invalid(
        plan(departure_local="2026-11-03T05:59"),
        "departure_local",
        "more than 30 days ago",
    )


def test_departure_more_than_7_days_ahead_is_refused(plan):
    assert_invalid(
        plan(departure_local="2026-12-10T06:01"),
        "departure_local",
        "more than 7 days ahead",
        "Thu, Dec 10, 6:00 AM CST",
    )


def test_departure_is_read_in_the_origin_zone_not_utc(plan):
    # 06:30 on 2026-11-03 is 12:30Z in Chicago (inside the 30-day window) but 11:30Z in
    # Toronto (UTC-5), half an hour before the limit: refused, and the limit is shown in EST.
    response = plan(
        origin=TORONTO,
        destination={"label": "Chicago, IL", "lat": 41.8781, "lon": -87.6298},
        departure_local="2026-11-03T06:30",
    )
    assert_invalid(response, "departure_local", "more than 30 days ago", "EST")


def test_departure_with_an_offset_keeps_its_offset(plan):
    # 12:00Z exactly, written with an explicit UTC offset.
    response = plan(departure_local="2026-12-03T12:00:00+00:00")
    assert response.status_code == 200, response.content


@pytest.mark.parametrize(
    ("overrides", "field", "phrase"),
    [
        ({"hos_driven_h": 11.5}, "hos_driven_h", "between 0 and 11 h"),
        ({"hos_driven_h": -1}, "hos_driven_h", "between 0 and 11 h"),
        ({"hos_driven_h": 9, "hos_since_break_h": 8.5}, "hos_since_break_h", "between 0 and 8 h"),
        ({"hos_driven_h": 2, "hos_since_break_h": 3}, "hos_since_break_h", "more than"),
    ],
)
def test_hours_already_driven_out_of_range_are_refused(plan, overrides, field, phrase):
    assert_invalid(plan(**overrides), field, phrase)


def test_hours_already_driven_bring_the_first_rest_stop_forward(plan):
    rested = plan().json()["routes"][0]["rest_stops"][0]
    tired = plan(hos_driven_h=7, hos_since_break_h=7).json()["routes"][0]["rest_stops"][0]

    # Same departure, so the Break due after 1 more hour starts well before the rested one.
    assert tired["kind"] == "break"
    assert datetime.fromisoformat(tired["start_utc"]) < datetime.fromisoformat(rested["start_utc"])


def test_a_plan_id_from_before_hours_driven_still_decodes():
    from trip_plan.plan_id import decode_plan_id, encode_plan_id
    from trip_plan.schemas import PlanRequest

    old = PlanRequest.model_validate(plan_request())
    assert decode_plan_id(encode_plan_id(old)).hos_driven_h == 0
