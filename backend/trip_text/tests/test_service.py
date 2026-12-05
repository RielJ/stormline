"""The interpretation service: providers in order, places from the geocoding service only,
values resolved against the request and checked with the Trip validation rules."""

import asyncio
import logging
from datetime import datetime
from pathlib import Path
from typing import Any

import pytest

from core.errors import ApiError
from core.testing import RECORDED_NOW, use_providers
from geocoding.providers.fixture import FixtureGeocodeProvider
from geocoding.schemas import Suggestion
from geocoding.tests.test_failover import FakeProvider
from trip_text.providers import RuleProvider
from trip_text.providers.base import TripTextError
from trip_text.schemas import Extraction, InterpretRequest, InterpretResponse, ProviderSource
from trip_text.service import interpret_trip

GEOCODE = Path(__file__).parent / "fixtures" / "geocode"
USER_NOW = "2026-12-03T06:00:00-06:00"  # RECORDED_NOW on a Chicago clock
ADVANCED = {"interval_mi": 25, "hos": True, "hos_driven_h": 2.0, "hos_since_break_h": 1.0}


def request(text: str, **overrides: Any) -> InterpretRequest:
    body: dict[str, Any] = {"text": text, "now": USER_NOW, "units": "us", "advanced": ADVANCED}
    body.update(overrides)
    return InterpretRequest.model_validate(body)


def interpret(text: str, *, geocode: Any = None, providers: Any = None, **overrides: Any):
    geocoder = geocode or FixtureGeocodeProvider(GEOCODE)
    with use_providers(geocode=geocoder):
        return asyncio.run(
            interpret_trip(
                request(text, **overrides),
                request_id="req-1",
                providers=providers,
                now=RECORDED_NOW,
            )
        )


def invalid(response: InterpretResponse) -> dict[str, str]:
    return {item.field: item.message for item in response.invalid}


# ---------------------------------------------------------------- core values


def test_a_complete_description_becomes_a_valid_proposal():
    response = interpret("Haul 42,000 lb from Woodridge, IL to Denver, CO tomorrow at 6 AM")
    proposal = response.proposal

    assert response.source == "rules"
    assert response.origin.status == response.destination.status == "matched"
    assert proposal.origin is not None and proposal.origin.label == "Woodridge, IL"
    assert proposal.destination is not None and proposal.destination.label == "Denver, CO"
    assert proposal.departure_local == "2026-12-04T06:00"
    assert proposal.load_lb == 42000
    assert proposal.load_display is not None
    assert (proposal.load_display.value, proposal.load_display.unit) == (42000, "lb")
    assert response.missing == []
    assert response.invalid == []
    assert set(response.from_text) == {"origin", "destination", "departure_local", "load_lb"}


def test_springfield_returns_candidates_not_a_chosen_point():
    response = interpret("Springfield to St. Louis, MO tonight at 8")

    assert response.origin.status == "ambiguous"
    assert response.proposal.origin is None
    labels = [c.label for c in response.origin.candidates]
    assert len(labels) == 5  # the sixth recorded match is dropped
    assert labels[:2] == ["Springfield, IL", "Springfield, MO"]
    # The Departure time depends on the origin chosen: each candidate carries its own.
    assert response.proposal.departure_local is None
    by_label = {c.label: c for c in response.origin.candidates}
    assert by_label["Springfield, IL"].timezone == "America/Chicago"
    assert by_label["Springfield, IL"].departure_local == "2026-12-03T20:00"
    assert by_label["Springfield, OR"].timezone == "America/Los_Angeles"
    assert by_label["Springfield, OR"].departure_local == "2026-12-03T20:00"
    assert response.destination.status == "matched"
    assert response.destination.candidates[0].departure_local is None


def test_relative_departures_are_read_in_each_origin_candidates_zone():
    response = interpret("Springfield to Denver in 2 hours, 30000 lb")
    by_label = {c.label: c.departure_local for c in response.origin.candidates}

    assert by_label["Springfield, IL"] == "2026-12-03T08:00"
    assert by_label["Springfield, MA"] == "2026-12-03T09:00"
    assert by_label["Springfield, OR"] == "2026-12-03T06:00"


def test_a_geocoding_failure_leaves_the_place_unresolved():
    response = interpret(
        "Woodridge to Denver, 42000 lb, now", geocode=FakeProvider("photon", error="down")
    )

    for place in (response.origin, response.destination):
        assert place.status == "unavailable"
        assert place.candidates == []
    assert response.proposal.origin is None
    assert response.proposal.destination is None
    assert response.proposal.departure_local is None  # "now" needs the origin's zone
    assert set(invalid(response)) == {"origin", "destination"}
    assert response.proposal.load_lb == 42000  # the rest of the proposal survives


def test_an_unknown_place_is_not_found_and_invalid():
    response = interpret("Atlantis to Denver")

    assert response.origin.status == "not_found"
    assert response.origin.candidates == []
    assert response.proposal.origin is None
    assert "Atlantis" in invalid(response)["origin"]


def test_a_place_outside_the_us_and_canada_is_invalid():
    response = interpret("Woodridge to Denver", geocode=_OneHit("Mexico City", 19.43, -99.13))

    assert response.origin.status == "matched"
    assert "outside the US and Canada" in invalid(response)["origin"]


# ---------------------------------------------------------------- missing and invalid


def test_missing_values_stay_null_and_are_listed():
    response = interpret("Plan a trip")
    proposal = response.proposal

    assert response.missing == ["origin", "destination", "departure_local", "load_lb"]
    assert response.origin.status == response.destination.status == "missing"
    assert proposal.origin is proposal.destination is None
    assert proposal.departure_local is None
    assert proposal.load_lb is None
    assert proposal.load_display is None
    assert response.from_text == []


def test_unmentioned_trip_details_keep_the_request_settings():
    response = interpret("Woodridge to Denver", units="metric")
    proposal = response.proposal

    assert proposal.interval_mi == 25
    assert proposal.hos is True
    assert (proposal.hos_driven_h, proposal.hos_since_break_h) == (2.0, 1.0)
    assert proposal.units == "metric"


def test_mentioned_trip_details_replace_the_settings():
    response = interpret(
        "Woodridge IL to Denver CO, 42k lb, leave tomorrow 8am, every 50 miles, "
        "3 hours driven, 1.5 since break, HOS on, metric"
    )
    proposal = response.proposal

    assert proposal.interval_mi == 50
    assert proposal.hos is True
    assert (proposal.hos_driven_h, proposal.hos_since_break_h) == (3.0, 1.5)
    assert proposal.units == "metric"
    assert {"interval_mi", "hos", "hos_driven_h", "hos_since_break_h", "units"} <= set(
        response.from_text
    )
    assert response.invalid == []


def test_hos_off_is_read():
    assert interpret("Chicago to Dallas, no HOS").proposal.hos is False


def test_a_load_over_the_limit_is_invalid_and_not_proposed():
    response = interpret("Chicago to Dallas 90000 lb now")

    assert response.proposal.load_lb is None
    assert response.proposal.load_display is not None
    assert response.proposal.load_display.value == 90000
    assert invalid(response)["load_lb"] == "Load weight must be between 0 and 45,000 lb."


def test_a_load_in_kg_converts_to_pounds_and_keeps_kg():
    response = interpret("Chicago to Dallas 9000 kg now")

    assert response.proposal.load_lb == 19842
    assert response.proposal.load_display is not None
    assert (response.proposal.load_display.value, response.proposal.load_display.unit) == (
        9000,
        "kg",
    )


def test_a_bare_load_number_is_in_the_users_units():
    us = interpret("Chicago to Dallas, load 12000").proposal
    metric = interpret("Chicago to Dallas, load 12000", units="metric").proposal

    assert us.load_lb == 12000
    assert metric.load_lb == 26455
    assert metric.load_display is not None and metric.load_display.unit == "kg"


def test_an_unsupported_sampling_interval_is_invalid():
    response = interpret("Chicago to Dallas, checkpoints every 30 mi")

    assert response.proposal.interval_mi is None
    assert invalid(response)["interval_mi"] == "Sampling interval must be 10, 25 or 50 mi."


def test_hours_driven_beyond_a_shift_are_invalid():
    response = interpret("Chicago to Dallas, driven 12 hours")

    assert response.proposal.hos_driven_h is None
    assert response.proposal.hos_since_break_h == 1.0
    assert "hos_driven_h" in invalid(response)


def test_a_departure_more_than_a_week_ahead_is_invalid():
    response = interpret("Woodridge to Denver on Dec 25 at 8:00, 1000 lb")

    assert response.proposal.departure_local == "2026-12-25T08:00"
    assert "more than 7 days ahead" in invalid(response)["departure_local"]


def test_a_day_without_a_time_is_named_as_invalid():
    response = interpret("Woodridge to Denver tomorrow, 1000 lb")

    assert response.proposal.departure_local is None
    assert "departure_local" not in response.missing
    assert invalid(response)["departure_local"].startswith("Add a departure time")


# ---------------------------------------------------------------- providers


class _OneHit(FakeProvider):
    def __init__(self, label: str, lat: float, lon: float) -> None:
        super().__init__("photon", [Suggestion(label=label, lat=lat, lon=lon, country="US")])


class FailingProvider:
    def __init__(self, name: ProviderSource, error: Exception) -> None:
        self.name = name
        self.error = error
        self.calls = 0

    async def extract(self, text: str, *, now: datetime) -> Extraction:
        self.calls += 1
        raise self.error


def test_the_service_falls_through_to_the_next_provider():
    first = FailingProvider("groq", TripTextError("timeout"))
    second = FailingProvider("workers_ai", ValueError("malformed reply"))

    response = interpret("Woodridge to Denver", providers=[first, second, RuleProvider()])

    assert (first.calls, second.calls) == (1, 1)
    assert response.source == "rules"


def test_when_every_provider_fails_the_service_answers_502():
    with pytest.raises(ApiError) as caught:
        interpret("Woodridge to Denver", providers=[FailingProvider("groq", TripTextError("x"))])
    assert caught.value.status == 502


def test_logs_carry_the_request_and_never_the_text_or_values(caplog):
    text = "Haul 42,000 lb from Woodridge, IL to Denver, CO tomorrow at 6 AM"
    failing = FailingProvider("groq", TripTextError(f"echo: {text}"))
    with caplog.at_level(logging.INFO, logger="trip_text"):
        interpret(text, providers=[failing, RuleProvider()])

    records = [r for r in caplog.records if r.name == "trip_text"]
    assert [(r.provider, r.outcome) for r in records] == [
        ("groq", "error:TripTextError"),
        ("rules", "ok"),
        ("rules", "interpreted"),
    ]
    for record in records:
        assert record.request_id == "req-1"
        assert record.latency_ms >= 0
        message = record.getMessage()
        for secret in ("Woodridge", "Denver", "42,000", "42000", "06:00", "Haul"):
            assert secret not in message
