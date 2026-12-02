"""API seam: POST /api/plan refuses invalid Trips (validate_trip)."""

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
        "2026-12-03T05:56",  # within the 5-minute grace
        "2026-12-10T06:00",  # exactly 7 days ahead
    ],
)
def test_departure_inside_the_window_is_accepted(plan, departure_local):
    response = plan(departure_local=departure_local)
    assert response.status_code == 200, response.content


def test_departure_in_the_past_is_refused(plan):
    assert_invalid(
        plan(departure_local="2026-12-03T05:30"),
        "departure_local",
        "Departure time is in the past",
        "Thu, Dec 10, 6:00 AM CST",
    )


def test_departure_more_than_7_days_ahead_is_refused(plan):
    assert_invalid(
        plan(departure_local="2026-12-10T06:01"),
        "departure_local",
        "more than 7 days ahead",
        "Thu, Dec 10, 6:00 AM CST",
    )


def test_departure_is_read_in_the_origin_zone_not_utc(plan):
    # 06:30 would be fine in Chicago (12:30Z), but in Toronto (UTC-5) it is 11:30Z, half an
    # hour before RECORDED_NOW: refused.
    response = plan(
        origin=TORONTO,
        destination={"label": "Chicago, IL", "lat": 41.8781, "lon": -87.6298},
        departure_local="2026-12-03T06:30",
    )
    assert_invalid(response, "departure_local", "in the past", "EST")


def test_departure_with_an_offset_keeps_its_offset(plan):
    # 12:00Z exactly, written with an explicit UTC offset.
    response = plan(departure_local="2026-12-03T12:00:00+00:00")
    assert response.status_code == 200, response.content
